// Phase 8: the kitchen screen next to the cashier screen, in two separate
// browser sessions on one database (see mockSupabase.ts).
import { expect, test, type Browser, type Page } from '@playwright/test';
import { CASHIER, KITCHEN, MANAGER, MockSupabase } from './mockSupabase';
import { managerApproves, nav, ownerSignIn, pinLogin, signIn, takeawayOrder } from './steps';

/** Counts the sounds instead of playing them. */
const countSounds = (page: Page) => page.addInitScript(() => {
  const w = window as unknown as { sounds: number };
  w.sounds = 0;
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...a) { w.sounds++; return start.apply(this, a); };
});
const sounds = (page: Page) => page.evaluate(() => (window as unknown as { sounds: number }).sounds);

async function second(browser: Browser, mock: MockSupabase): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
  await countSounds(page);
  await mock.attach(page);
  return page;
}

async function dineIn(page: Page, table: number, note = '') {
  await nav(page, 'Tables');
  await page.getByRole('button', { name: `Table ${table}, free` }).click();
  await page.getByRole('tab', { name: 'Test Pizza' }).click();
  await page.getByRole('button', { name: /Chicken Tikka Pizza/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Medium/ }).click();
  await page.getByRole('tab', { name: 'Test Burgers' }).click();
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: /Fries/ }).first().click();
  if (note) await page.getByLabel('Kitchen note').fill(note);
  const sent = Date.now();
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page).toHaveURL(/\/tables$/);
  return sent;
}

async function cancelFries(page: Page, table: number) {
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').filter({ hasText: `Table ${table}` }).click();
  await page.getByRole('button', { name: /Cancel/ }).first().click();
  const box = page.getByRole('dialog');
  await box.getByRole('button', { name: 'Cancel Fries' }).click();
  await box.getByLabel('Reason').selectOption({ index: 1 });
  await managerApproves(page, 'Cancel these items');
  await expect(box).toHaveCount(0);
}

test('two browsers: the order is in the kitchen within 2 seconds, and every status comes back', async ({ page, browser }) => {
  await countSounds(page);
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  const kitchen = await second(browser, mock);
  await pinLogin(kitchen, KITCHEN, KITCHEN.pin);
  await expect(kitchen.getByText('No open tickets ✓')).toBeVisible();
  await kitchen.getByRole('button', { name: 'Test the sound' }).or(kitchen.getByRole('button', { name: 'Turn the sound on' })).click();
  await expect(kitchen.getByRole('button', { name: 'Test the sound' })).toBeVisible();
  const before = await sounds(kitchen);

  const sent = await dineIn(page, 2, 'less spicy');
  const ticket = kitchen.getByTestId('kitchen-ticket');
  await expect(ticket).toBeVisible({ timeout: 2000 });
  const arrived = Date.now() - sent;
  expect(arrived).toBeLessThan(2000);
  for (const t of ['TABLE 2', '#1', 'New', '1× Chicken Tikka Pizza (Medium)', '2× Fries', 'less spicy', 'ALI']) await expect(ticket).toContainText(t);
  await expect(ticket.getByLabel('Waiting time')).toHaveText(/^0:0\d$/);
  await expect.poll(() => sounds(kitchen)).toBeGreaterThan(before);

  await ticket.getByRole('button', { name: 'Start preparing' }).click();
  await expect.poll(async () => (await mock.sql('select status from orders'))[0]?.status).toBe('preparing');
  await expect(page.getByTestId('ready-order')).toHaveCount(0);
  const done = Date.now();
  await ticket.getByRole('button', { name: 'Mark ready ✓' }).click();
  const ready = page.getByTestId('ready-order');
  await expect(ready).toContainText('#1 · Table 2', { timeout: 2000 });
  console.log(`order → kitchen ${arrived} ms, ready → cashier ${Date.now() - done} ms`);
  await expect(page.getByText('#1 · Table 2 is ready')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Table 2, occupied' })).toContainText('Food ready');
  expect(await sounds(page)).toBeGreaterThan(0);

  // The cashier hands it out: gone from both screens, still to be paid.
  await ready.getByRole('button', { name: /Served/ }).click();
  await expect(ready).toHaveCount(0);
  await expect(kitchen.getByText('No open tickets ✓')).toBeVisible({ timeout: 2000 });
  expect((await mock.sql('select status, deleted_at from orders'))[0]).toEqual({ status: 'ready', deleted_at: null });
});

test('without the live channel the screens still follow by asking every few seconds', async ({ page, browser }) => {
  const mock = await MockSupabase.start(page, { realtime: false });
  await signIn(page, CASHIER);
  const kitchen = await second(browser, mock);
  await pinLogin(kitchen, KITCHEN, KITCHEN.pin);
  await expect(kitchen.getByText('No open tickets ✓')).toBeVisible();
  await takeawayOrder(page);
  await expect(kitchen.getByTestId('kitchen-ticket')).toContainText('TAKEAWAY', { timeout: 8000 });
});

test('a cancelled item: marked in the kitchen at once, with a CANCEL ticket to look at', async ({ page, browser }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  const kitchen = await second(browser, mock);
  await pinLogin(kitchen, KITCHEN, KITCHEN.pin);
  await dineIn(page, 3);
  const ticket = kitchen.getByTestId('kitchen-ticket');
  await expect(ticket).toContainText('2× Fries');
  await cancelFries(page, 3);
  await expect(ticket).toContainText('1× Fries CANCELLED', { timeout: 2000 });

  await kitchen.getByRole('link', { name: 'Paper tickets' }).click();
  const paper = kitchen.getByTestId('paper-ticket').filter({ hasText: 'CANCEL' });
  await expect(paper).toContainText('1× Fries');
  await paper.getByRole('button', { name: 'Show' }).click();
  const sheet = kitchen.frameLocator('[data-testid="ticket-frame"]').locator('body');
  for (const t of ['*** CANCEL ***', 'DO NOT MAKE THESE ITEMS', 'TABLE 3', 'Fries', 'Cancelled by', 'ALI']) await expect(sheet).toContainText(t);
  await expect(sheet).not.toContainText('Pizza');
  await expect(sheet).not.toContainText('Rs');
  await kitchen.getByRole('button', { name: 'Print again in the kitchen' }).click();
  await expect(kitchen.getByTestId('paper-ticket').filter({ hasText: 'DUPLICATE' })).toContainText('1× Fries');
  expect((await mock.sql("select action from audit_log where action in ('item_cancelled', 'cancel_ticket', 'kitchen_reprint') order by id")).map(r => r.action).sort())
    .toEqual(['cancel_ticket', 'item_cancelled', 'kitchen_reprint']);
});

test('a paid takeaway stays in the kitchen; the receipt has the same number', async ({ page, browser }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await nav(page, 'Take Order');
  await page.getByRole('button', { name: 'Takeaway', exact: true }).click();
  await page.getByLabel('Customer phone (optional)').fill('0300-0000000');
  await page.getByRole('tab', { name: 'Test Burgers' }).click();
  await page.getByRole('button', { name: /Zinger Burger/ }).click();
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  await page.getByLabel('Cash received (Rs.)').fill('550');
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await expect(page.frameLocator('[data-testid="receipt-frame"]').locator('body')).toContainText('Order no.1');
  const kitchen = await second(browser, mock);
  await pinLogin(kitchen, KITCHEN, KITCHEN.pin);
  const ticket = kitchen.getByTestId('kitchen-ticket');
  await expect(ticket).toContainText('0300-0000000');
  await ticket.getByRole('button', { name: 'Start preparing' }).click();
  await ticket.getByRole('button', { name: 'Mark ready ✓' }).click();
  await expect(page.getByTestId('ready-order')).toContainText('#1 · Takeaway 0300-0000000');
  await page.getByRole('button', { name: /Handed over/ }).click();
  await expect(ticket).toHaveCount(0);
});

test('delivery needs phone and address, and the kitchen gets both', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, MANAGER);
  await nav(page, 'Take Order');
  await page.getByRole('button', { name: 'Delivery', exact: true }).click();
  await page.getByRole('tab', { name: 'Test Burgers' }).click();
  await page.getByRole('button', { name: /Fries/ }).click();
  const send = page.getByRole('button', { name: 'Send to kitchen' });
  await page.getByLabel('Customer phone').fill('0300-0000000');
  await expect(page.getByText('Enter the delivery address')).toBeVisible();
  await expect(send).toBeDisabled();
  await page.getByLabel('Address').fill('House 1, Test Street');
  await send.click();
  await nav(page, 'Kitchen');
  await expect(page.getByTestId('kitchen-ticket')).toContainText('0300-0000000 · House 1, Test Street');
  // Late after the minutes the manager chose.
  await expect(page.getByTestId('kitchen-ticket')).toHaveAttribute('data-late', '');
  await nav(page, 'Business');
  await page.getByLabel('Kitchen ticket turns red after (minutes)').fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Business settings saved ✓')).toBeVisible();
  await mock.sql("update kitchen_tickets set created_at = now() - interval '5 minutes'");
  await nav(page, 'Kitchen');
  await expect(page.getByTestId('kitchen-ticket')).toHaveAttribute('data-late', 'late');
  await expect(page.getByTestId('kitchen-ticket')).toContainText('LATE');
});

test('stations: the owner routes categories, each station has its own ticket and screen', async ({ page, browser }) => {
  const mock = await MockSupabase.start(page);
  await ownerSignIn(page);
  await nav(page, 'Business');
  const card = page.getByRole('region', { name: 'Kitchen stations' });
  for (const [name, cat] of [['Oven', 'Test Pizza'], ['Fryer', 'Test Burgers']] as const) {
    await card.getByLabel('New station').fill(name);
    await card.getByRole('button', { name: 'Add station' }).click();
    const group = card.getByRole('group', { name: `Station ${name}` });
    await group.getByRole('button', { name: cat }).click();
    await expect(group.getByRole('button', { name: cat })).toHaveAttribute('aria-pressed', 'true');
  }
  await dineIn(page, 4);
  const kitchen = await second(browser, mock);
  await pinLogin(kitchen, KITCHEN, KITCHEN.pin);
  await expect(kitchen.getByTestId('kitchen-ticket')).toHaveCount(2);
  await kitchen.getByRole('group', { name: 'Station' }).getByRole('button', { name: 'Fryer' }).click();
  const fryer = kitchen.getByTestId('kitchen-ticket');
  await expect(fryer).toHaveCount(1);
  await expect(fryer).toContainText('2× Fries');
  await expect(fryer).not.toContainText('Pizza');
  await fryer.getByRole('button', { name: 'Start preparing' }).click();
  await fryer.getByRole('button', { name: 'Mark ready ✓' }).click();
  await expect(fryer.getByText('Ready', { exact: true })).toBeVisible();
  await expect(page.getByTestId('ready-order')).toHaveCount(0); // the oven is not done
  await kitchen.getByRole('group', { name: 'Station' }).getByRole('button', { name: 'Oven' }).click();
  await kitchen.getByRole('button', { name: 'Start preparing' }).click();
  await kitchen.getByRole('button', { name: 'Mark ready ✓' }).click();
  await expect(page.getByTestId('ready-order')).toContainText('#1 · Table 4');
});

test('the desktop program prints each ticket by itself, once, and says when it cannot', async ({ page, browser }) => {
  test.slow();
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await takeawayOrder(page); // before printing was switched on: must not come out
  const pc = await second(browser, mock);
  // The bridge of desktop/preload.js, with paper that can run out.
  await pc.addInitScript(() => {
    const w = window as unknown as { api: unknown; papers: { text: string; printer?: string }[]; broken: boolean };
    w.papers = [];
    w.broken = false;
    w.api = {
      getPrinters: async () => [{ name: 'Kitchen-80' }, { name: 'Counter-80' }],
      printReceipt: async (html: string, o: { deviceName?: string }) => {
        if (w.broken) return { ok: false, error: 'out of paper' };
        w.papers.push({ text: new DOMParser().parseFromString(html, 'text/html').body.textContent!, printer: o.deviceName });
        return { ok: true };
      },
    };
  });
  const papers = () => pc.evaluate(() => (window as unknown as { papers: { text: string; printer?: string }[] }).papers);
  await pinLogin(pc, KITCHEN, KITCHEN.pin);
  await pc.getByRole('link', { name: 'Paper tickets' }).click();
  await pc.getByLabel(/This PC prints the kitchen tickets/).click();
  await pc.getByRole('combobox', { name: 'Kitchen printer' }).selectOption('Kitchen-80');
  expect(await papers()).toEqual([]);

  await dineIn(page, 5);
  await expect.poll(async () => (await papers()).length).toBe(1);
  expect((await papers())[0]).toMatchObject({ printer: 'Kitchen-80' });
  expect((await papers())[0]!.text).toMatch(/KITCHEN ORDER TICKET[^]*#2[^]*TABLE 5[^]*Chicken Tikka Pizza/);
  expect((await papers())[0]!.text).not.toContain('DUPLICATE');
  await cancelFries(page, 5);
  await expect.poll(async () => (await papers()).length).toBe(2);
  expect((await papers())[1]!.text).toContain('*** CANCEL ***');
  await pc.getByRole('link', { name: 'Orders' }).click();
  await pc.getByTestId('kitchen-ticket').filter({ hasText: 'TABLE 5' }).getByRole('button', { name: 'Print again' }).click();
  await expect.poll(async () => (await papers()).length).toBe(3);
  expect((await papers())[2]!.text).toMatch(/DUPLICATE[^]*1×Fries/);

  // Printed at this PC on request: the queue does not print it a second time.
  await pc.getByRole('link', { name: 'Paper tickets' }).click();
  await pc.getByTestId('paper-ticket').filter({ hasText: 'CANCEL' }).getByRole('button', { name: 'Show' }).click();
  await pc.getByRole('button', { name: 'Print on this device' }).click();
  await expect.poll(async () => (await papers()).length).toBe(4);
  expect((await papers())[3]!.text).toMatch(/DUPLICATE[^]*CANCEL/);
  await expect.poll(() => mock.sql('select count(*)::int n from kitchen_prints where printed_at is null and claimed_at is not null')).toEqual([{ n: 0 }]);

  // Out of paper: the cashier is told, and the ticket is printed once there is paper again.
  await pc.evaluate(() => { (window as unknown as { broken: boolean }).broken = true; });
  await dineIn(page, 6);
  await expect(page.getByTestId('print-problem')).toContainText('1 kitchen ticket not printed');
  await pc.evaluate(() => { (window as unknown as { broken: boolean }).broken = false; });
  await mock.sql("update kitchen_prints set claimed_at = now() - interval '2 minutes' where printed_at is null and error <> ''");
  await expect.poll(async () => (await papers()).length, { timeout: 8000 }).toBe(5);
  expect((await papers())[4]!.text).not.toContain('DUPLICATE');
  await expect(page.getByTestId('print-problem')).toHaveCount(0);
});

test('the kitchen account sees only the kitchen: no other screen, no price in any answer', async ({ page }) => {
  test.slow(); // nine full page loads
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await dineIn(page, 7);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  const answers: string[] = [];
  page.on('response', async r => { if (r.url().includes('/rest/v1/')) answers.push(`${new URL(r.url()).pathname} ${await r.text().catch(() => '')}`); });
  await pinLogin(page, KITCHEN, KITCHEN.pin);
  await expect(page).toHaveURL(/\/kitchen$/);
  await expect(page.getByTestId('kitchen-ticket')).toContainText('TABLE 7');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText(['Kitchen']);
  await expect(page.locator('body')).not.toContainText('Rs');
  for (const path of ['/tables', '/order', '/billing', '/bills', '/menu', '/reports', '/losses', '/settings', '/shift']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Kitchen', exact: true })).toBeVisible();
  }
  expect(answers.length).toBeGreaterThan(5);
  expect(answers.filter(a => /"(unit_)?price"|"total"|"amount"|1200|1700/.test(a))).toEqual([]);
  expect(await mock.sql('select count(*)::int n from orders')).toEqual([{ n: 1 }]);
});
