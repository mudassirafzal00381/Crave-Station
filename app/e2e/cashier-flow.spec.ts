// The screens against the real billing rules: the app in a browser, the
// database of db/harness.ts behind it (see mockSupabase.ts).
import { expect, test } from '@playwright/test';
import { CASHIER, MANAGER, MockSupabase, OWNER } from './mockSupabase';
import { confirm, discount, group, managerApproves, nav, openPay, ownerSignIn, paid, papers, payCash, pinLogin, screens, send, signIn, signOut, table, takeawayOrder, tap } from './steps';

test('wrong PIN is refused', async ({ page }) => {
  await MockSupabase.start(page);
  await pinLogin(page, CASHIER, '1111');
  await expect(page.getByText('Wrong username or PIN')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('sign out ends the session on this device only', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await signOut(page);
  expect(mock.logoutScopes).toEqual(['local']);
});

test('a session ended by the server returns to the login screen', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, MANAGER);
  await nav(page, 'Staff');
  await page.getByLabel('Username (for sign-in)').fill('newcashier');
  await page.getByLabel('Full name').fill('New Cashier');
  await page.getByLabel(/^PIN/).fill('4821');
  mock.sessionEnded = true;
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('Your sign-in has ended. Please sign in again.')).toBeVisible();
});

test('dine-in → kitchen → bill with a big discount approved by the manager → receipt', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  // A cashier does not see the manager screens.
  expect(await screens(page)).toEqual(['Order screen', 'Bills', 'Shift', 'Losses']);

  await table(page, 'Table 2, free');
  await expect(page.getByTestId('cart').getByRole('heading', { name: 'Table 2' })).toBeVisible();
  await group(page, 'Test Pizza');
  await tap(page, /Chicken Tikka Pizza/);
  await page.getByRole('dialog').getByRole('button', { name: /Medium/ }).click();
  await group(page, 'Test Burgers');
  await tap(page, /Zinger Burger/);
  await expect(page.getByTestId('cart-subtotal')).toHaveText('Rs. 1,750');
  await send(page);

  await page.getByRole('button', { name: /^Kitchen/ }).click();
  const ticket = page.getByTestId('kitchen-ticket').filter({ hasText: 'TABLE 2' });
  await ticket.getByRole('button', { name: 'Start preparing' }).click();
  await ticket.getByRole('button', { name: 'Mark ready ✓' }).click();
  await expect.poll(async () => (await mock.sql('select status from orders'))[0]?.status).toBe('ready');

  // 250 of 1,750 is above the 10% limit: reason and manager PIN.
  await page.keyboard.press('Escape');
  await table(page, 'Table 2, occupied');
  await openPay(page);
  await page.getByRole('button', { name: '% Discount' }).click();
  await page.getByLabel('Discount (Rs.)').fill('250');
  await expect(page.getByTestId('bill-total')).toHaveText('Rs. 1,500');
  const settle = page.getByRole('button', { name: 'Confirm ✓' });
  await expect(settle).toBeDisabled();
  await page.getByLabel('Reason').selectOption('regular_customer');
  await page.getByLabel('Cash received (Rs.)').fill('2000');
  await expect(page.getByTestId('bill-change')).toHaveText('Rs. 500');
  await settle.click();
  await managerApproves(page, 'Approve and make bill', '0000');
  await expect(page.getByRole('dialog').getByText('Wrong PIN')).toBeVisible();
  expect(await mock.sql('select id from bills')).toHaveLength(0);
  await managerApproves(page, 'Approve and make bill');

  // Back on the empty order screen with the change to give, and the receipt is printed by itself.
  await paid(page);
  await expect(page.getByTestId('last-change')).toHaveText('Rs. 500');
  await expect(page.getByTestId('cart-line')).toHaveCount(0);
  await expect.poll(async () => (await papers(page)).length).toBe(1);
  const receipt = (await papers(page))[0]!;
  for (const text of ['Crave Station', 'Discount', '1,500', 'Payment status', 'PAID', 'Payment method', 'Paid amount', 'Change', 'INV-000001']) expect(receipt).toContain(text);
  expect(receipt).not.toContain('DUPLICATE');

  const [bill] = await mock.sql('select invoice_no, total::float, discount::float, status, cashier_name, table_id::int from bill_list');
  expect(bill).toMatchObject({ total: 1500, discount: 250, status: 'paid', cashier_name: CASHIER.name, table_id: 2 });
  expect(bill!.invoice_no).toBe('INV-000001');
  expect((await mock.sql('select approved_by_name, reason_code from bill_adjustments'))[0]).toEqual({ approved_by_name: MANAGER.name, reason_code: 'regular_customer' });
  expect((await mock.sql('select status from tables where id = 2'))[0]!.status).toBe('available');
});

test('cancel an item, split payment, then a refund in the bill history', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  await table(page, /Takeaway/);

  // The fries are cancelled with the manager's PIN; the record stays.
  await page.getByRole('button', { name: 'Cancel items' }).click();
  await page.getByRole('button', { name: 'Cancel Fries' }).click();
  await page.getByRole('dialog').getByLabel('Reason').selectOption('customer_changed_mind');
  await managerApproves(page, 'Cancel these items');
  await expect(page.getByTestId('cart-total')).toHaveText('Rs. 750');
  await openPay(page);
  await expect(page.getByTestId('bill-total')).toHaveText('Rs. 750');

  await page.getByRole('button', { name: 'Split payment' }).click();
  await page.getByLabel('Amount 1').fill('500');
  await page.getByLabel('Method 2', { exact: true }).selectOption('easypaisa');
  await expect(page.getByTestId('split-left')).toHaveText('Left: Rs. 250');
  await page.getByLabel('Amount 2').fill('250');
  await confirm(page);
  await paid(page);
  await expect.poll(async () => (await papers(page)).join()).toMatch(/Payment method.*Easypaisa/);

  await nav(page, 'Bills');
  await page.getByTestId('bill-row').getByRole('link').click();
  await expect(page.getByTestId('bill-status')).toHaveText('Paid');
  await expect(page.getByRole('region', { name: 'Cancelled items' })).toContainText('Fries');
  // No way to delete or edit a bill.
  await expect(page.getByRole('button', { name: /delete|edit|remove/i })).toHaveCount(0);

  await page.getByRole('button', { name: 'Refund' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Refund amount (Rs.)').fill('900');
  await expect(box.getByText('Only Rs. 750 is left to refund.')).toBeVisible();
  await box.getByLabel('Refund amount (Rs.)').fill('200');
  await box.getByLabel('Reason').selectOption('other');
  await box.getByLabel(/Manager PIN/).fill(MANAGER.pin);
  await expect(box.getByRole('button', { name: 'Refund Rs. 200' })).toBeDisabled(); // "Other" needs text
  await box.getByLabel('Details (required)').fill('cold food');
  await managerApproves(page, 'Refund Rs. 200');
  await expect(page.getByTestId('bill-status')).toHaveText('Part refunded');
  await expect(page.getByTestId('adjustment')).toContainText('cold food');
  await expect(page.getByTestId('adjustment')).toContainText(`approved by ${MANAGER.name}`);
  expect(await mock.sql('select method, amount::float from payments order by created_at, line_no')).toEqual([
    { method: 'cash', amount: 500 }, { method: 'easypaisa', amount: 250 }, { method: 'cash', amount: -200 },
  ]);

  // Opened again, the receipt is a copy.
  await page.getByRole('button', { name: 'Receipt copy' }).click();
  const receipt = page.frameLocator('[data-testid="receipt-frame"]').locator('body');
  await expect(receipt).toContainText('DUPLICATE');
  await expect(receipt).toContainText('Refunded');
});

test('bill made first and paid later; a void bill stays in the history', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  await openPay(page);
  await page.getByRole('button', { name: 'Print bill, pay later' }).click();
  await expect(page.getByTestId('last-done')).toContainText('0001 printed');
  await nav(page, 'Bills');
  await page.getByTestId('bill-row').getByRole('link').click();
  await expect(page.getByTestId('bill-status')).toHaveText('Not paid');

  await page.getByRole('button', { name: 'Void' }).click();
  await page.getByRole('dialog').getByLabel('Reason').selectOption('wrong_items');
  await page.getByRole('dialog').getByLabel(/Keep the order open/).check();
  await managerApproves(page, 'Void this bill');
  await expect(page.getByTestId('bill-status')).toHaveText('Void');
  await expect(page.getByRole('button', { name: 'Take payment' })).toHaveCount(0);

  // The corrected bill gets the next number; this time it is paid from the table map.
  await nav(page, 'Order screen');
  await table(page, /Takeaway/);
  await openPay(page);
  await page.getByRole('button', { name: 'Print bill, pay later' }).click();
  await expect(page.getByTestId('last-done')).toContainText('0002 printed');
  await table(page, /not paid/);
  await page.getByRole('button', { name: 'JazzCash' }).click();
  await confirm(page);
  await paid(page);
  expect(await mock.sql(`select right(invoice_no, 4) n, status from bill_list order by day_seq`)).toEqual([{ n: '0001', status: 'void' }, { n: '0002', status: 'paid' }]);
  await nav(page, 'Bills');
  await expect(page.getByTestId('bill-row')).toHaveCount(2);
});

test('a part now and the rest later: PARTIAL on the receipt, then PAID', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  await openPay(page);
  await page.getByRole('button', { name: 'Pay a part' }).click();
  await page.getByLabel('Paid now (Rs.)').fill('1000');
  await expect(page.getByRole('button', { name: 'Confirm part ✓' })).toBeDisabled();
  await page.getByLabel('Paid now (Rs.)').fill('400');
  await expect(page.getByTestId('bill-balance')).toHaveText('Rs. 600');
  await page.getByRole('button', { name: '500', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm part ✓' }).click();
  await expect(page.getByTestId('last-done')).toContainText('partly paid');
  await expect(page.getByTestId('last-done')).toContainText('Rs. 600 — not paid yet');
  await expect(page.getByTestId('last-change')).toHaveText('Rs. 100');
  await expect.poll(async () => (await papers(page)).join()).toMatch(/Payment status PARTIAL.*Balance to pay Rs. 600/);

  await table(page, /Partly paid/);
  await expect(page.getByTestId('bill-total')).toHaveText('Rs. 600');
  await page.getByRole('button', { name: 'Bank transfer' }).click();
  await confirm(page);
  await paid(page);
  await expect.poll(async () => (await papers(page)).at(-1)).toMatch(/Payment status PAID.*Payment method Cash \+ Bank transfer/);
  expect(await mock.sql('select method, amount::float, tendered::float from payments order by created_at')).toEqual([
    { method: 'cash', amount: 400, tendered: 500 }, { method: 'online', amount: 600, tendered: null }]);
  expect((await mock.sql('select status from bill_list'))[0]).toEqual({ status: 'paid' });
});

test('connection lost while settling: the cashier goes on, and it stays one bill', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  mock.loseAnswerOf = 'sync_push';
  await payCash(page);
  // The bill did arrive, only its answer got lost: the receipt has the number of the device, and the same key is sent again.
  await expect(page.getByTestId('pending')).toHaveCount(0, { timeout: 20_000 });
  expect((await mock.sql('select (select count(*)::int from bills) b, (select count(*)::int from payments) p'))[0]).toEqual({ b: 1, p: 1 });
});

test('manager: report per cashier and day close', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, MANAGER);
  await takeawayOrder(page);
  await openPay(page);
  await discount(page, '100', 'promotion');
  await confirm(page);
  await paid(page);

  await nav(page, 'Reports');
  await expect(page.getByTestId('day-sales')).toHaveText('Rs. 900');
  await expect(page.getByTestId('day-cash')).toHaveText('Rs. 900');
  await expect(page.getByTestId('cashier-row')).toContainText('1 (Rs. 100)');
  await page.getByRole('button', { name: 'Close this day' }).click();
  await page.getByLabel('Note (optional)').fill('All good');
  await page.getByRole('button', { name: 'Close the day' }).click();
  // The cashier's shift is still open: count the drawer first.
  await expect(page.getByText(/Close the open shift first/).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await nav(page, 'Shift');
  await page.getByRole('button', { name: 'Close shift' }).click();
  await page.getByRole('button', { name: 'Type the total' }).click();
  await page.getByLabel('Counted cash (Rs.)').fill('900');
  await page.getByRole('dialog').getByRole('button', { name: 'Close shift' }).click();
  await page.getByRole('button', { name: /close now/ }).click();
  await expect(page.getByTestId('difference')).toHaveText('Exact');
  await nav(page, 'Reports');
  await page.getByRole('button', { name: 'Close this day' }).click();
  await page.getByLabel('Note (optional)').fill('All good');
  await page.getByRole('button', { name: 'Close the day' }).click();
  await expect(page.getByRole('region', { name: 'Closed days' })).toContainText('All good');
  expect(await mock.sql('select net_sales::float, expected_cash::float, closed_by_name from day_closes')).toEqual([{ net_sales: 900, expected_cash: 900, closed_by_name: MANAGER.name }]);
  // The running day is now the next one, still empty.
  await expect(page.getByTestId('day-bills')).toHaveText('0');
});

test('owner sets an approval PIN and the discount limit', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await ownerSignIn(page);

  await nav(page, 'Business');
  await page.getByLabel('Discounts above this % need a manager').fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Business settings saved ✓')).toBeVisible();
  expect((await mock.sql('select discount_approval_percent::float p from business_settings'))[0]!.p).toBe(5);
  expect((await mock.sql("select old_data, new_data from audit_log where action = 'settings_change' order by id desc limit 1"))[0])
    .toMatchObject({ old_data: { discount_approval_percent: 10 }, new_data: { discount_approval_percent: 5 } });

  const pin = page.getByRole('region', { name: 'Approval PIN' });
  await pin.getByLabel('New PIN (4–8 digits)').fill('6402');
  await pin.getByLabel('New PIN again').fill('6402');
  await pin.getByRole('button', { name: 'Set PIN' }).click();
  await expect(pin.getByLabel('Current PIN')).toBeVisible();

  // From now on the owner can approve with it: 100 of 1,000 is above the new 5% limit.
  await takeawayOrder(page);
  await openPay(page);
  await discount(page, '100', 'promotion');
  await confirm(page);
  await page.getByLabel('Approved by').selectOption({ label: 'BOSS (Owner)' });
  await managerApproves(page, 'Approve and make bill', '6402');
  await paid(page);
  expect((await mock.sql('select approved_by_name from bill_adjustments'))[0]!.approved_by_name).toBe(OWNER.name);
});

test('more tables: the manager types the number; a table in use stays', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, MANAGER);
  const before = Number((await mock.sql('select count(*)::int n from tables where deleted_at is null'))[0]!.n);
  const save = async (n: number) => {
    await nav(page, 'Business');
    await page.getByLabel('Number of dine-in tables').fill(String(n));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
  };
  await save(before + 5);
  await expect(page.getByText('Business settings saved ✓')).toBeVisible();
  await nav(page, 'Order screen');
  await table(page, `Table ${before + 5}, free`);
  await group(page, 'Test Burgers');
  await tap(page, /Fries/);
  await send(page);
  await save(before);
  await expect(page.getByText(`Table ${before + 5} is in use`)).toBeVisible();
  await nav(page, 'Order screen');
  await table(page, `Table ${before + 5}, occupied`);
  await payCash(page);
  await save(before);
  await expect(page.getByText('Business settings saved ✓')).toBeVisible();
  await expect.poll(() => mock.sql('select count(*)::int n, max(id)::int m from tables where deleted_at is null')).toEqual([{ n: before, m: before }]);
});
