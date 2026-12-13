// Phase 10 "done when", on a production build with its service worker: the
// network is off, 20 bills are made, the page dies in the middle of sending
// them, and afterwards the database has exactly 20 bills, one stock deduction
// each and a complete audit log. The database is a real Postgres in memory
// with this repo's migrations. Printers are replaced by a list.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { CASHIER, MANAGER, MockSupabase } from './mockSupabase';
import { nav, pinLogin, signIn, signOut } from './steps';

const BURGER = 9201, BURGER_PRICE = 550;

/** Instead of a printer: what came out, as text. Also works after a reload. */
const fakePrinter = (c: BrowserContext) => c.addInitScript(() => {
  const w = window as unknown as Record<string, unknown>;
  w.api = { getPrinters: async () => [], printReceipt: async (html: string) => {
    const papers = JSON.parse(localStorage.getItem('e2e-papers') ?? '[]') as string[];
    localStorage.setItem('e2e-papers', JSON.stringify([...papers, new DOMParser().parseFromString(html, 'text/html').body.innerText.replace(/\s+/g, ' ')]));
    return { ok: true };
  } };
});
const papers = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('e2e-papers') ?? '[]') as string[]);

async function recipe(mock: MockSupabase) {
  await mock.sql(`insert into public.ingredients (id, name, unit, avg_cost) overriding system value values (9901, 'Test bun', 'pcs', 20)`);
  await mock.sql(`insert into public.recipes (menu_item_id, size_code, ingredient_id, qty) values ($1, '', 9901, 1)`, [BURGER]);
}
/** The app is on the device: the service worker has everything and answers. */
async function installed(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => {
    const names = await caches.keys();
    return (await Promise.all(names.map(async n => (await (await caches.open(n)).keys()).length))).reduce((a, b) => a + b, 0);
  })).toBeGreaterThan(20);
  // The copy of the menu, the orders and the shift has been made, and the PIN is remembered (a slow hash: 1 to 2 seconds).
  await expect.poll(() => keysOf(page, 'staff')).toHaveLength(1);
  await expect.poll(() => keysOf(page, 'snapshots')).toEqual(expect.arrayContaining(['menu', expect.stringMatching(/^movements:/), 'orders', 'settings', 'shift', 'stations', 'tables', 'unpaid']));
}
const keysOf = (page: Page, store: string) => page.evaluate(name => new Promise<string[]>((ok, bad) => {
  const open = indexedDB.open('crave-station-app');
  open.onerror = () => bad(open.error);
  open.onsuccess = () => {
    const r = open.result.transaction(name).objectStore(name).getAllKeys();
    r.onsuccess = () => { open.result.close(); ok(r.result as string[]); };
  };
}), store);
async function internet(mock: MockSupabase, context: BrowserContext, on: boolean) {
  mock.down = !on;
  await context.setOffline(!on);
}

/** Takeaway, paid in cash, with the kitchen ticket printed on this device. */
async function sell(page: Page, qty: number) {
  await nav(page, 'Tables');
  await page.getByRole('button', { name: '+ Takeaway' }).click();
  await page.getByRole('tab', { name: 'Test Burgers' }).click();
  for (let i = 0; i < qty; i++) await page.getByRole('button', { name: /Zinger Burger/ }).first().click();
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await page.getByRole('button', { name: 'Print kitchen ticket' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  await expect(page.getByTestId('bill-total')).toHaveText(`Rs. ${(qty * BURGER_PRICE).toLocaleString('en-US')}`);
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await expect(page).toHaveURL(/\/receipt\//);
  await page.getByRole('button', { name: 'Print receipt' }).click();
}
const count = async (mock: MockSupabase, from: string) => (await mock.sql<{ n: number }>(`select count(*)::int n from ${from}`))[0]!.n;

test('20 bills without internet, the page dies while they are sent: exactly 20 bills, one deduction each', async ({ page, context }) => {
  test.setTimeout(300_000);
  await fakePrinter(context);
  const mock = await MockSupabase.start(page);
  await recipe(mock);
  await signIn(page, CASHIER);
  await installed(page);
  await expect(page.getByTestId('net')).toHaveText('Online');

  await internet(mock, context, false);
  await page.reload(); // the app itself comes from the device, and the cashier is still signed in
  await expect(page.getByTestId('who')).toContainText(CASHIER.name);
  await expect(page.getByTestId('net')).toHaveText('Offline');

  const qty = (i: number) => (i % 3) + 1;
  for (let i = 1; i <= 20; i++) {
    await sell(page, qty(i));
    await expect(page.getByRole('heading', { name: `Receipt A-${String(i).padStart(4, '0')}` })).toBeVisible();
  }
  await nav(page, 'Shift');
  await page.getByRole('button', { name: 'Cash expense' }).click();
  await page.getByLabel('Amount (Rs.)').fill('300');
  await page.getByLabel('Category').selectOption('Gas');
  await page.getByLabel('Reason').fill('Cylinder');
  await page.getByRole('button', { name: 'Save expense' }).click();
  await expect(page.getByTestId('movement')).toContainText('Cylinder');

  // Every paper came out on this device, with its number.
  const out = await papers(page);
  expect(out).toHaveLength(40);
  expect(out[0]).toContain('KITCHEN ORDER TICKET #A1');
  expect(out[39]).toMatch(/SALES RECEIPT Invoice # ?A-0020 .*Order no\. ?A20 /);
  await expect(page.getByTestId('pending')).toHaveText('Waiting 41');
  expect(await count(mock, 'bills')).toBe(0);

  // The tab is closed and opened again, still without internet: nothing is lost.
  await page.close();
  page = await context.newPage();
  await mock.attach(page);
  await page.goto('/bills');
  await expect(page.getByTestId('bill-row')).toHaveCount(20);
  await expect(page.getByTestId('pending')).toHaveText('Waiting 41');

  // The internet comes back. Number 17 is carried out, but the page dies before the answer.
  const dead = mock.hangAfter('sync_push', 17);
  await internet(mock, context, true);
  await dead;
  await page.close();
  expect(await count(mock, 'sync_log')).toBe(17);

  page = await context.newPage();
  await mock.attach(page);
  await page.goto('/bills');
  await expect(page.getByTestId('pending')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByTestId('failed')).toHaveCount(0);
  await expect(page.getByTestId('net')).toHaveText('Online');
  await expect(page.getByTestId('bill-row')).toHaveCount(20);
  await expect(page.getByTestId('bill-row').first()).toContainText(/\d{8}-0020.*A-0020/);

  // The truth is in the database.
  const bills = await mock.sql<Record<string, unknown>>(`
    select b.device_no, b.total::float as total, b.synced_at is not null as offline, l.status,
           (select count(*)::int from payments p where p.bill_id = b.id) as payments,
           (select jsonb_agg(s.qty_delta::float) from stock_ledger s where s.ref_id = b.id::text) as stock,
           (select count(*)::int from audit_log a where a.action = 'bill_created' and a.record_id = b.id::text) as made,
           (select count(*)::int from audit_log a where a.action = 'offline_entry' and a.record_id = b.id::text) as logged,
           (select count(*)::int from audit_log a where a.action = 'payment' and a.new_data ->> 'bill_id' = b.id::text) as paid
      from bills b join bill_list l on l.id = b.id order by b.device_no`);
  expect(bills).toEqual(Array.from({ length: 20 }, (_, i) => ({
    device_no: `A-${String(i + 1).padStart(4, '0')}`, total: qty(i + 1) * BURGER_PRICE, offline: true, status: 'paid', payments: 1, stock: [-qty(i + 1)], made: 1, logged: 1, paid: 1,
  })));
  expect(await count(mock, 'orders')).toBe(20);
  expect(await count(mock, 'cash_movements')).toBe(1);
  expect(await count(mock, 'sync_log')).toBe(41);
  expect(await count(mock, 'kitchen_prints where printed_at is null')).toBe(0); // the kitchen printer prints nothing twice
  expect(await count(mock, "owner_alerts where kind like 'offline%'")).toBe(0);
  expect(await mock.as('sara', 'list_devices', {})).toMatchObject([{ series: 'A', last_no: 20, bills: 20, missing: [] }]);

  await nav(page, 'Shift');
  await expect(page.getByRole('button', { name: 'Close shift' })).toBeEnabled();
});

test('the browser crashes: after the restart the bill is still there and is sent once', async ({ baseURL, channel }) => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'crave-e2e-'));
  const launch = async () => {
    const c = await chromium.launchPersistentContext(dir, { channel, baseURL, viewport: { width: 1280, height: 800 } });
    await fakePrinter(c);
    return c;
  };
  let context = await launch();
  let page = await context.newPage();
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await installed(page);
  await internet(mock, context, false);
  await expect(page.getByTestId('net')).toHaveText('Offline');
  await sell(page, 2);
  const gone = new Promise(r => context.once('close', r));
  await (await context.newCDPSession(page)).send('Browser.crash' as 'Browser.close').catch(() => undefined);
  await gone;
  await new Promise(r => setTimeout(r, 2000)); // the old browser still holds its files for a moment

  context = await launch();
  page = await context.newPage();
  await internet(mock, context, false);
  await mock.attach(page);
  await page.goto('/sync');
  await expect(page.getByTestId('pending')).toHaveText('Waiting 2');
  await expect(page.getByTestId('entry-waiting').last()).toContainText('A-0001');
  await internet(mock, context, true);
  await expect(page.getByTestId('all-sent')).toBeVisible({ timeout: 30_000 });
  expect(await mock.sql('select device_no, total::float from bills')).toEqual([{ device_no: 'A-0001', total: 1100 }]);
  expect(await count(mock, 'payments')).toBe(1);
  await context.close();
});

test('signing in without internet: only with a PIN used here today; sent when the internet is back', async ({ page, context }) => {
  await fakePrinter(context);
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await installed(page);
  await signOut(page);
  await internet(mock, context, false);

  await pinLogin(page, MANAGER, MANAGER.pin); // never signed in on this device
  await expect(page.getByRole('alert')).toContainText('in the last 24 hours');
  await pinLogin(page, CASHIER, '0000');
  await expect(page.getByRole('alert')).toContainText('Wrong username or PIN');
  await signIn(page, CASHIER);
  await sell(page, 1);
  // After a reload the PIN is no longer in memory: it is asked once.
  await page.reload();
  await expect(page.getByTestId('pending')).toHaveText('Waiting 2');
  await mock.sql('update menu_items set price = 600 where id = $1', [BURGER]);
  await internet(mock, context, true);
  await expect(page.getByTestId('pin-banner')).toBeVisible({ timeout: 20_000 });
  expect(await count(mock, 'bills')).toBe(0);
  await page.getByLabel('Your PIN').fill(CASHIER.pin);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByTestId('pending')).toHaveCount(0, { timeout: 20_000 });
  expect(await mock.sql('select cashier_name, total::float from bills')).toEqual([{ cashier_name: CASHIER.name, total: 550 }]);
  // The owner hears about the old price, and this device now has the new one.
  expect(await mock.sql("select amount::float from owner_alerts where kind = 'offline_price'")).toEqual([{ amount: -50 }]);
  await nav(page, 'Take Order');
  await page.getByRole('tab', { name: 'Test Burgers' }).click();
  await expect(page.getByRole('button', { name: /Zinger Burger/ })).toContainText('600');
});

test('refused entries: the reason is shown, they can be sent again, and a manager can remove one', async ({ page, context }) => {
  await fakePrinter(context);
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await installed(page);
  await internet(mock, context, false);
  await sell(page, 1);
  await sell(page, 2);
  // Somebody closes the shift on another device.
  const [s] = await mock.sql<{ id: number }>("select id from cash_sessions where status = 'open'");
  await mock.as(CASHIER.username, 'close_shift', { p_id: s!.id, p_counted: 0 });
  await internet(mock, context, true);
  await expect(page.getByTestId('failed')).toHaveText('Not accepted 2', { timeout: 20_000 });
  await page.getByTestId('net').click();
  await expect(page.getByTestId('entry-failed').first()).toContainText('No shift is open');
  await expect(page.getByTestId('entry-waiting').first()).toContainText('Waits for Order A1');
  await expect(page.getByRole('button', { name: 'Remove this entry' })).toHaveCount(0);
  await page.getByText('Details').first().click();
  await expect(page.getByTestId('entry-failed').first()).toContainText('1× Zinger Burger: Rs. 550');

  // A manager takes the second order out, with its bill; the first is sent after a shift is open.
  await signOut(page);
  await signIn(page, MANAGER);
  await page.getByTestId('net').click();
  await page.getByTestId('entry-failed').nth(1).getByRole('button', { name: 'Remove this entry' }).click();
  await page.getByLabel('Reason').fill('Test order');
  await page.getByRole('button', { name: 'Remove for good' }).click();
  await expect(page.getByTestId('entry-failed')).toHaveCount(1);
  await page.getByRole('link', { name: 'Open shift' }).first().click();
  await page.getByLabel('Opening cash (Rs.)').fill('0');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await expect(page.getByRole('button', { name: 'Cash expense' })).toBeVisible();
  await page.getByTestId('net').click();
  await page.getByRole('button', { name: 'Try again now' }).click();
  await expect(page.getByTestId('entry-sent').last()).toContainText('Order A1');
  expect(await mock.sql('select device_no, cashier_name from bills')).toEqual([{ device_no: 'A-0001', cashier_name: CASHIER.name }]);
  expect(await count(mock, "audit_log where action = 'offline_entry_removed'")).toBe(2);
});
