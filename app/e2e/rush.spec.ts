// The order screen in the rush hour, on a production build: how many taps an
// order takes, how fast the screen answers, 20 orders in a row, 300 items, no
// internet, and no work lost. Times are printed; they are of this computer.
import { expect, test, type Page } from '@playwright/test';
import { CASHIER, MANAGER, MockSupabase } from './mockSupabase';
import { confirm, group, managerApproves, nav, openPay, paid, papers, payCash, send, signIn, table, tap } from './steps';

/** Counts real taps and measures how long the order on the screen takes to change after one. */
const watch = (page: Page) => page.addInitScript(() => {
  const w = window as unknown as { taps: string[]; lags: number[]; busy: number[] };
  w.taps = []; w.lags = []; w.busy = [];
  const order = () => [...document.querySelectorAll('[data-testid=cart-total], [data-testid=bar-total]')].map(e => e.textContent).join();
  addEventListener('click', e => {
    if (!e.isTrusted) return;
    const b = (e.target as HTMLElement).closest('button, a');
    w.taps.push((b?.getAttribute('aria-label') ?? b?.textContent ?? '?').slice(0, 30));
    if (!b?.closest('.menu-grid, .size-buttons')) return;
    const before = order(), from = e.timeStamp;
    const look = () => {
      if (order() !== before) w.lags.push(performance.now() - from);
      else if (performance.now() - from < 2000 && !document.querySelector('[role=dialog]')) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, true);
  try { new PerformanceObserver(l => { for (const x of l.getEntries()) w.busy.push(x.duration); }).observe({ type: 'longtask' }); } catch { /* not in this browser */ }
});
const read = (page: Page, what: 'taps' | 'lags' | 'busy') => page.evaluate(k => (window as unknown as Record<string, (string | number)[]>)[k]!, what);
const taps = async (page: Page, job: () => Promise<void>) => {
  const before = (await read(page, 'taps')).length;
  await job();
  return (await read(page, 'taps')).slice(before);
};
/** A till is slower than this computer: CPU=4 makes the browser four times slower. */
const cpu = Number(process.env.CPU ?? 1);
const slower = async (page: Page) => { if (cpu > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: cpu }); };
const ms = (n: number[]) => ({ average: Math.round(n.reduce((a, b) => a + b, 0) / n.length), longest: Math.round(Math.max(...n)) });

async function shop(page: Page) {
  await watch(page);
  const mock = await MockSupabase.start(page, { menuOnSale: true });
  await mock.sql(`update menu_items set favourite = true where name in ('Zinger Burger', 'Chicken Tikka Pizza') and deleted_at is null`);
  await signIn(page, CASHIER);
  await expect(page.locator('.menu-tile')).toHaveCount(2);
  return mock;
}
/** A burger and a large pizza with extra cheese. */
async function twoItems(page: Page) {
  await tap(page, /Zinger Burger/);
  await tap(page, /Chicken Tikka Pizza/);
  const box = page.getByRole('dialog');
  await box.getByRole('button', { name: /Extra Cheese/ }).click();
  await box.getByRole('button', { name: /^Large/ }).click();
  await expect(page.getByTestId('cart-line')).toHaveCount(2);
}

test('tap count: takeaway in 5 to the kitchen and 7 in all, dine-in in 11, one more item in 3', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const mock = await shop(page);
  const before = await papers(page);

  const pay = async () => {
    await openPay(page);
    await page.getByRole('button', { name: '5,000' }).click();
    await confirm(page);
    await paid(page);
  };
  const openTable = (no: number) => page.getByTestId('open-now').filter({ hasText: `Table ${no}` }).click();

  const toKitchen = await taps(page, async () => { await twoItems(page); await send(page); });
  await payCash(page);
  const all = await taps(page, async () => { await twoItems(page); await pay(); });
  await expect.poll(async () => (await papers(page)).length).toBe(before.length + 2);   // printed by itself

  const dineIn = await taps(page, async () => {
    await table(page, 'Table 3, free');
    await twoItems(page);
    await send(page);
    await openTable(3);
    await pay();
  });
  await table(page, 'Table 4, free');
  await tap(page, /Zinger Burger/);
  await send(page);
  const addOn = await taps(page, async () => {
    await openTable(4);
    await tap(page, /Zinger Burger/);
    await send(page);
  });
  console.log(`taps: takeaway to the kitchen ${toKitchen.length}, takeaway with payment and receipt ${all.length}, dine-in ${dineIn.length}, add-on ${addOn.length}\n${all.join(' > ')}`);
  expect([toKitchen.length, all.length, dineIn.length, addOn.length]).toEqual([5, 7, 11, 3]);
  expect((await mock.sql('select status, total::float from bill_list order by created_at')).map(b => b.status)).toEqual(['paid', 'paid', 'paid']);
});

test('20 orders in a row: every one right, and the screen always answers within 100 ms', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const mock = await shop(page);
  await slower(page);
  const times: number[] = [], empty: number[] = [];
  for (let i = 0; i < 20; i++) {
    const from = Date.now();
    await twoItems(page);
    if (i % 2) await send(page);   // half of them wait for their food before they pay
    await openPay(page);
    const confirmed = Date.now();
    await confirm(page);
    await paid(page);
    await expect(page.getByTestId('cart-line')).toHaveCount(0);
    empty.push(Date.now() - confirmed);
    times.push(Date.now() - from);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  const lag = ms(await read(page, 'lags') as number[]), busy = await read(page, 'busy') as number[];
  console.log(`20 orders by a robot: ${JSON.stringify(ms(times))} ms each; confirm → empty screen ${JSON.stringify(ms(empty))} ms; tap → order ${JSON.stringify(lag)} ms; busy over 50 ms: ${busy.length} times, longest ${Math.round(Math.max(0, ...busy))} ms`);
  expect(lag.longest).toBeLessThan(100);
  expect(ms(empty).longest).toBeLessThan(1000);
  await expect(page.getByTestId('pending')).toHaveCount(0, { timeout: 20_000 });
  const [n] = await mock.sql(`select (select count(*)::int from bills) bills, (select count(*)::int from orders) orders, (select count(*)::int from payments) payments, (select count(distinct total)::int from bills) totals`);
  expect(n).toEqual({ bills: 20, orders: 20, payments: 20, totals: 1 });
  expect(await papers(page)).toHaveLength(20);
});

test('300 items on the menu: the groups, the search and the order stay fast', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await watch(page);
  const mock = await MockSupabase.start(page);
  await mock.sql(`insert into menu_items (id, name, cat, price, available, updated_at) select 20000 + n, 'Test Dish ' || n, 'Test Burgers', 100 + n, true, null from generate_series(1, 300) n`);
  await signIn(page, CASHIER);
  await slower(page);
  await group(page, 'Test Burgers');
  expect(await page.locator('.menu-tile').count()).toBeGreaterThan(299);
  for (const n of [5, 150, 299]) await tap(page, new RegExp(`Test Dish ${n} `));
  await page.getByLabel('Search menu').fill('dish 277');
  await expect(page.locator('.menu-tile')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('cart-line')).toHaveCount(4);
  // Frames while the list is scrolled from top to bottom.
  await page.getByLabel('Search menu').fill('');
  const frames = await page.locator('.menu-grid').evaluate(async grid => {
    const gaps: number[] = [];
    let last = performance.now();
    for (let i = 0; i < 60; i++) {
      grid.scrollTop += grid.scrollHeight / 60;
      await new Promise(requestAnimationFrame);
      gaps.push(performance.now() - last);
      last = performance.now();
    }
    return gaps;
  });
  const lag = ms(await read(page, 'lags') as number[]);
  console.log(`300 items: tap → order ${JSON.stringify(lag)} ms, frames while scrolling ${JSON.stringify(ms(frames))} ms`);
  expect(lag.longest).toBeLessThan(100);
  expect(ms(frames).average).toBeLessThan(35);
});

test('first start under 3 seconds on 4G; afterwards the screen starts and sells without internet', async ({ page, context }) => {
  test.setTimeout(120_000);
  await watch(page);
  const mock = await MockSupabase.start(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 70, downloadThroughput: 9e6 / 8, uploadThroughput: 3e6 / 8 });
  let from = Date.now();
  await page.goto('/login');
  await expect(page.getByLabel('Username')).toBeVisible();
  const first = Date.now() - from;
  await signIn(page, CASHIER);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => (await Promise.all((await caches.keys()).map(async n => (await (await caches.open(n)).keys()).length))).reduce((a, b) => a + b, 0))).toBeGreaterThan(20);
  await expect(page.getByRole('tab', { name: 'Test Burgers' })).toBeVisible();
  await page.waitForTimeout(3000);   // the copies of the menu and the shift are written

  mock.down = true;
  await context.setOffline(true);
  from = Date.now();
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Test Burgers' })).toBeVisible();
  const offline = Date.now() - from;
  await group(page, 'Test Burgers');
  await tap(page, /Zinger Burger/);
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await page.getByRole('button', { name: 'Print kitchen ticket' }).click();
  await payCash(page);
  const lag = ms(await read(page, 'lags') as number[]);
  console.log(`first start ${first} ms, start without internet ${offline} ms, tap → order without internet ${JSON.stringify(lag)} ms`);
  expect(first).toBeLessThan(3000);
  expect(offline).toBeLessThan(3000);
  expect(lag.longest).toBeLessThan(100);
  expect(await mock.sql('select 1 from bills')).toEqual([]);
  mock.down = false;
  await context.setOffline(false);
  await expect(page.getByTestId('pending')).toHaveCount(0, { timeout: 30_000 });
  expect(await mock.sql('select count(*)::int n from bills')).toEqual([{ n: 1 }]);
});

test('nothing typed is lost: reload, undo, another table, repeat last', async ({ page }) => {
  const mock = await shop(page);
  const lines = page.getByTestId('cart-line');
  await twoItems(page);
  await page.reload();
  await expect(lines).toHaveCount(2);

  await page.getByRole('button', { name: 'Remove Zinger Burger' }).click();
  await expect(lines).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(lines).toHaveCount(2);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(lines).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(lines).toHaveCount(2);

  // An order started without a table simply goes to the free table that is chosen.
  await table(page, 'Table 5, free');
  await expect(page.getByTestId('cart').getByRole('heading', { name: 'Table 5' })).toBeVisible();
  await expect(lines).toHaveCount(2);
  // From one table to another the till asks; what is kept waits there, also after a reload.
  await table(page, 'Table 6, free');
  await page.getByRole('button', { name: 'Keep them for Table 5' }).click();
  await expect(lines).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: /^Tables/ }).click();
  await expect(page.getByRole('button', { name: 'Table 5, free' })).toContainText('2 not sent');
  await page.getByRole('button', { name: 'Table 5, free' }).click();
  await expect(lines).toHaveCount(2);
  await send(page);

  // The same order for the next customer, and the same again for a table.
  await page.getByRole('button', { name: '↻ Repeat last order' }).click();
  await expect(lines).toHaveCount(2);
  await payCash(page);
  await table(page, 'Table 5, occupied');
  await page.getByRole('button', { name: 'Same again' }).click();
  await expect(lines).toHaveCount(2);
  await send(page);
  await expect.poll(() => mock.sql('select order_type, table_id::int, count(*)::int n, count(distinct total)::int same from orders group by 1, 2 order by 1')).toEqual([
    { order_type: 'Dine-in', table_id: 5, n: 2, same: 1 }, { order_type: 'Takeaway', table_id: null, n: 1, same: 1 }]);
});

test('a whole sale with the keyboard only', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await expect(page.getByLabel('Search menu')).toBeFocused();
  const key = (k: string) => page.keyboard.press(k);
  await page.keyboard.type('zing');
  await key('Enter');
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await expect(page.getByLabel('Search menu')).toHaveValue('');
  await key('3');
  await expect(page.getByLabel('Quantity')).toHaveText('3');
  await key('F8');
  await expect(page.getByTestId('last-done')).toContainText('Sent');
  await key('F4');
  await expect(page.getByLabel('Cash received (Rs.)')).toBeFocused();
  await page.keyboard.type('2000');
  await key('Enter');
  await paid(page);
  await expect(page.getByTestId('last-change')).toHaveText('Rs. 350');
  // Every window opens with its key and Escape closes only the one on top.
  for (const [k, name] of [['F3', 'Tables'], ['F6', 'Takeaway and delivery'], ['F9', 'Kitchen'], ['?', /keys/i]] as const) {
    await key(k);
    await expect(page.getByRole('dialog', { name })).toBeVisible();
    await key('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect(await mock.sql('select status, total::float from bill_list')).toEqual([{ status: 'paid', total: 1650 }]);
});

test('phone: the same order with the sheet from below, and a star set by the manager', async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 800 });
  await watch(page);
  const mock = await MockSupabase.start(page);
  await signIn(page, MANAGER);
  await group(page, 'Test Burgers');
  await nav(page, 'Menu');
  await page.getByRole('button', { name: 'Favourite: Zinger Burger' }).click();
  await expect(page.getByRole('button', { name: 'Favourite: Zinger Burger' })).toContainText('★');
  expect(await mock.sql('select name from menu_items where favourite')).toEqual([{ name: 'Zinger Burger' }]);
  await page.getByRole('link', { name: '← Orders' }).click();
  await tap(page, /Zinger Burger/);
  await expect(page.getByTestId('bar-total')).toHaveText('Rs. 550');
  await page.getByRole('button', { name: /^Open the order/ }).click();
  await page.getByRole('button', { name: 'More Zinger Burger' }).click();
  await expect(page.getByTestId('cart-total')).toHaveText('Rs. 1,100');
  await page.getByRole('button', { name: /^Close/ }).click();
  await openPay(page);
  await page.getByRole('button', { name: '% Discount' }).click();
  await page.getByLabel('Discount (Rs.)').fill('550');
  await page.getByLabel('Reason').selectOption('promotion');
  await confirm(page);
  if (await page.getByLabel(/Manager PIN/).count()) await managerApproves(page, 'Approve and make bill');
  await expect(page.getByRole('button', { name: /^Open the order: Paid ✓/ })).toBeVisible();
  await expect.poll(() => mock.sql('select total::float from bills')).toEqual([{ total: 550 }]);
});

test('Pay pressed at once after Send, while the list of open orders is still loading', async ({ page }) => {
  await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await group(page, 'Test Burgers');
  await tap(page, /Zinger Burger/);
  await page.route(/\/rest\/v1\/orders/, async route => {   // a slow line
    await new Promise(r => setTimeout(r, 1500));
    await route.fallback();
  });
  await page.keyboard.press('F8');
  await expect(page.getByTestId('last-done')).toContainText('Sent');
  await page.keyboard.press('F4');
  await expect(page.getByRole('dialog', { name: /^Pay/ })).toBeVisible();
  await expect(page.getByText('not open any more')).toHaveCount(0);
});

test('an add-on sent and paid at once is on the bill, also on a slow line', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await group(page, 'Test Burgers');
  await table(page, 'Table 4, free');
  await tap(page, /Zinger Burger/);
  await send(page);
  await expect(page.getByTestId('open-now')).toHaveCount(1);
  await page.route(/\/rest\/v1\/orders/, async route => {
    await new Promise(r => setTimeout(r, 1500));
    await route.fallback();
  });
  await page.getByTestId('open-now').click();
  await tap(page, /Fries/);
  await page.keyboard.press('F8');
  await expect(page.getByTestId('last-done')).toContainText('Sent');
  await page.keyboard.press('F4');
  await expect(page.getByRole('dialog', { name: /^Pay/ })).toContainText('Fries');
  await confirm(page);
  await paid(page);
  expect(await mock.sql('select status, total::float from bill_list')).toEqual([{ status: 'paid', total: 800 }]);
});
