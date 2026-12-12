// The screens against the real billing rules: the app in a browser, the
// database of db/harness.ts behind it (see mockSupabase.ts).
import { expect, test, type Page } from '@playwright/test';
import { CASHIER, MANAGER, MockSupabase, OWNER } from './mockSupabase';

async function pinLogin(page: Page, who: { username: string }, pin: string) {
  await page.goto('/login');
  await expect(page.getByTestId('brand-name')).toHaveText('Crave Station');
  await page.getByLabel('Username').fill(who.username);
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function signIn(page: Page, who: { username: string; pin: string }) {
  await pinLogin(page, who, who.pin);
  await expect(page).toHaveURL(/\/tables$/);
}

const nav = (page: Page, label: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: label, exact: true }).click();

/** Takeaway with a deal (750) and fries (250). */
async function takeawayOrder(page: Page) {
  await nav(page, 'Tables');
  await page.getByRole('button', { name: '+ Takeaway' }).click();
  await page.getByRole('tab', { name: 'Deals' }).click();
  await page.getByRole('button', { name: /Burger Deal/ }).click();
  await page.getByRole('tab', { name: 'Test Burgers' }).click();
  await page.getByRole('button', { name: /Fries/ }).click();
  await expect(page.getByTestId('cart-subtotal')).toHaveText('Rs. 1,000');
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page).toHaveURL(/\/tables$/);
}

async function managerApproves(page: Page, confirm: string, pin = MANAGER.pin) {
  const box = page.getByRole('dialog');
  await box.getByLabel(/Manager PIN/).fill(pin);
  await box.getByRole('button', { name: confirm }).click();
}

test('wrong PIN is refused', async ({ page }) => {
  await MockSupabase.start(page);
  await pinLogin(page, CASHIER, '1111');
  await expect(page.getByText('Wrong username or PIN')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('sign out ends the session on this device only', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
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
  for (const l of ['Menu', 'Staff', 'Reports']) await expect(page.getByRole('link', { name: l, exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Table 2, free' }).click();
  await expect(page.getByLabel('Table')).toHaveValue('2');
  await page.getByRole('tab', { name: 'Test Pizza' }).click();
  await page.getByRole('button', { name: /Chicken Tikka Pizza/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Medium/ }).click();
  await page.getByRole('tab', { name: 'Test Burgers' }).click();
  await page.getByRole('button', { name: /Zinger Burger/ }).click();
  await expect(page.getByTestId('cart-subtotal')).toHaveText('Rs. 1,750');
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page.getByRole('button', { name: 'Table 2, occupied' })).toBeVisible();

  await nav(page, 'Kitchen');
  const ticket = page.getByTestId('kitchen-ticket').filter({ hasText: 'TABLE 2' });
  await ticket.getByRole('button', { name: 'Start preparing' }).click();
  await ticket.getByRole('button', { name: 'Mark ready ✓' }).click();
  await expect.poll(async () => (await mock.sql('select status from orders'))[0]?.status).toBe('ready');

  // 250 of 1,750 is above the 10% limit: reason and manager PIN.
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').filter({ hasText: 'Table 2' }).click();
  await page.getByLabel('Discount (Rs.)').fill('250');
  await expect(page.getByTestId('bill-total')).toHaveText('Rs. 1,500');
  const settle = page.getByRole('button', { name: 'Settle & show receipt' });
  await expect(settle).toBeDisabled();
  await page.getByLabel('Reason').selectOption('regular_customer');
  await page.getByLabel('Cash received (Rs.)').fill('2000');
  await expect(page.getByTestId('bill-change')).toHaveText('Rs. 500');
  await settle.click();
  await managerApproves(page, 'Approve and make bill', '0000');
  await expect(page.getByRole('dialog').getByText('Wrong PIN')).toBeVisible();
  expect(await mock.sql('select id from bills')).toHaveLength(0);
  await managerApproves(page, 'Approve and make bill');

  await expect(page).toHaveURL(/\/receipt\//);
  const receipt = page.frameLocator('[data-testid="receipt-frame"]').locator('body');
  for (const text of ['Crave Station', 'Discount', '1,500', 'Paid by Cash', 'Change']) await expect(receipt).toContainText(text);
  await expect(receipt).not.toContainText('DUPLICATE');

  const [bill] = await mock.sql('select invoice_no, total::float, discount::float, status, cashier_name, table_id::int from bill_list');
  expect(bill).toMatchObject({ total: 1500, discount: 250, status: 'paid', cashier_name: CASHIER.name, table_id: 2 });
  expect(bill!.invoice_no).toMatch(/^\d{8}-0001$/);
  expect((await mock.sql('select approved_by_name, reason_code from bill_adjustments'))[0]).toEqual({ approved_by_name: MANAGER.name, reason_code: 'regular_customer' });
  expect((await mock.sql('select status from tables where id = 2'))[0]!.status).toBe('available');
});

test('cancel an item, split payment, then a refund in the bill history', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();

  // The fries are cancelled with the manager's PIN; the record stays.
  await page.getByRole('button', { name: 'Cancel items' }).click();
  await page.getByRole('button', { name: 'Cancel Fries' }).click();
  await page.getByRole('dialog').getByLabel('Reason').selectOption('customer_changed_mind');
  await managerApproves(page, 'Cancel these items');
  await expect(page.getByTestId('bill-total')).toHaveText('Rs. 750');

  await page.getByRole('button', { name: 'Split payment' }).click();
  await page.getByLabel('Amount 1').fill('500');
  await page.getByLabel('Method 2', { exact: true }).selectOption('easypaisa');
  await expect(page.getByTestId('split-left')).toHaveText('Left: Rs. 250');
  await page.getByLabel('Amount 2').fill('250');
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  const receipt = page.frameLocator('[data-testid="receipt-frame"]').locator('body');
  await expect(receipt).toContainText('Paid by Easypaisa');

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
  await page.getByRole('link', { name: 'Receipt copy' }).click();
  await expect(receipt).toContainText('DUPLICATE');
  await expect(receipt).toContainText('Refunded');
});

test('bill made first and paid later; a void bill stays in the history', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  await page.getByRole('button', { name: 'Make bill, take payment later' }).click();
  await expect(page.getByTestId('bill-status')).toHaveText('Not paid');

  await page.getByRole('button', { name: 'Void' }).click();
  await page.getByRole('dialog').getByLabel('Reason').selectOption('wrong_items');
  await page.getByRole('dialog').getByLabel(/Keep the order open/).check();
  await managerApproves(page, 'Void this bill');
  await expect(page.getByTestId('bill-status')).toHaveText('Void');
  await expect(page.getByRole('button', { name: 'Settle & show receipt' })).toHaveCount(0);

  // The corrected bill gets the next number; this time it is paid from the list.
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  await page.getByRole('button', { name: 'Make bill, take payment later' }).click();
  await expect(page.getByTestId('bill-status')).toHaveText('Not paid');
  await nav(page, 'Billing');
  await page.getByTestId('unpaid-bill').click();
  await page.getByRole('button', { name: 'JazzCash' }).click();
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await expect(page).toHaveURL(/\/receipt\//);
  expect(await mock.sql(`select right(invoice_no, 4) n, status from bill_list order by day_seq`)).toEqual([{ n: '0001', status: 'void' }, { n: '0002', status: 'paid' }]);
  await nav(page, 'Bills');
  await expect(page.getByTestId('bill-row')).toHaveCount(2);
});

test('connection lost while settling: pressing again makes one bill', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  mock.loseAnswerOf = 'create_bill';
  const settle = page.getByRole('button', { name: 'Settle & show receipt' });
  await settle.click();
  await expect(page.locator('.toast.error')).toBeVisible();
  await settle.click();
  await expect(page).toHaveURL(/\/receipt\//);
  expect((await mock.sql('select (select count(*)::int from bills) b, (select count(*)::int from payments) p'))[0]).toEqual({ b: 1, p: 1 });
});

test('manager: report per cashier and day close', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, MANAGER);
  await takeawayOrder(page);
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  await page.getByLabel('Discount (Rs.)').fill('100');
  await page.getByLabel('Reason').selectOption('promotion');
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await expect(page).toHaveURL(/\/receipt\//);

  await nav(page, 'Reports');
  await expect(page.getByTestId('day-sales')).toHaveText('Rs. 900');
  await expect(page.getByTestId('day-cash')).toHaveText('Rs. 900');
  await expect(page.getByTestId('cashier-row')).toContainText('1 (Rs. 100)');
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
  await page.goto('/login');
  await page.getByRole('button', { name: /owner/i }).click();
  await page.getByLabel(/e-?mail/i).fill(OWNER.email);
  await page.getByLabel(/password/i).fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/tables$/);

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
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  await page.getByLabel('Discount (Rs.)').fill('100');
  await page.getByLabel('Reason').selectOption('promotion');
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await page.getByLabel('Approved by').selectOption({ label: 'BOSS (Owner)' });
  await managerApproves(page, 'Approve and make bill', '6402');
  await expect(page).toHaveURL(/\/receipt\//);
  expect((await mock.sql('select approved_by_name from bill_adjustments'))[0]!.approved_by_name).toBe(OWNER.name);
});
