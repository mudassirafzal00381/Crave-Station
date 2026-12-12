// Phase 4 "done when": a cashier logs in, takes a dine-in and a takeaway
// order, sends them to the kitchen list, bills one with a discount and sees
// the receipt — all in the new app. Supabase is replaced by MockSupabase.
import { expect, test, type Page } from '@playwright/test';
import { CASHIER, MockSupabase } from './mockSupabase';

async function pinLogin(page: Page, username: string, pin: string) {
  await page.goto('/login');
  await expect(page.getByTestId('brand-name')).toHaveText('Crave Station');
  await page.getByLabel('Username').fill(username);
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
}

const nav = (page: Page, label: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: label, exact: true }).click();

test('wrong PIN is refused', async ({ page }) => {
  const mock = new MockSupabase();
  await mock.attach(page);
  await pinLogin(page, CASHIER.username, '1111');
  await expect(page.getByText('Wrong username or PIN')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('sign out ends the session on this device only', async ({ page }) => {
  const mock = new MockSupabase();
  await mock.attach(page);
  await pinLogin(page, CASHIER.username, CASHIER.pin);
  await expect(page).toHaveURL(/\/tables$/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(mock.logoutScopes).toEqual(['local']);
});

test('a session ended by the server returns to the login screen', async ({ page }) => {
  const mock = new MockSupabase();
  mock.db.profiles![0]!.role = 'manager';
  await mock.attach(page);
  await pinLogin(page, CASHIER.username, CASHIER.pin);
  await expect(page).toHaveURL(/\/tables$/);
  await nav(page, 'Staff');
  await page.getByLabel('Username (for sign-in)').fill('newcashier');
  await page.getByLabel('Full name').fill('New Cashier');
  await page.getByLabel(/^PIN/).fill('4821');
  mock.sessionEnded = true;
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('Your sign-in has ended. Please sign in again.')).toBeVisible();
});

test('cashier: dine-in + takeaway → kitchen → bill with discount → receipt', async ({ page }) => {
  const mock = new MockSupabase();
  await mock.attach(page);

  await pinLogin(page, CASHIER.username, CASHIER.pin);
  await expect(page).toHaveURL(/\/tables$/);
  await expect(page.getByRole('heading', { name: 'Tables' })).toBeVisible();
  // A cashier does not see the manager screens.
  await expect(page.getByRole('link', { name: 'Menu', exact: true })).toHaveCount(0);

  // ── Dine-in order on table 2: a sized pizza and a burger ──
  await page.getByRole('button', { name: 'Table 2, free' }).click();
  await expect(page).toHaveURL(/\/order$/);
  await expect(page.getByLabel('Table')).toHaveValue('2');
  await page.getByRole('tab', { name: 'Pizza' }).click();
  await page.getByRole('button', { name: /Chicken Tikka Pizza/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Medium/ }).click();
  await page.getByRole('tab', { name: 'Burgers' }).click();
  await page.getByRole('button', { name: /Zinger Burger/ }).click();
  await expect(page.getByTestId('cart-line')).toHaveCount(2);
  await expect(page.getByTestId('cart-subtotal')).toHaveText('Rs. 1,750');
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page).toHaveURL(/\/tables$/);
  await expect(page.getByRole('button', { name: 'Table 2, occupied' })).toBeVisible();

  // ── Takeaway order: a deal and fries ──
  await page.getByRole('button', { name: '+ Takeaway' }).click();
  await expect(page).toHaveURL(/\/order$/);
  await page.getByRole('tab', { name: 'Deals' }).click();
  await page.getByRole('button', { name: /Burger Deal/ }).click();
  await page.getByRole('tab', { name: 'Burgers' }).click();
  await page.getByRole('button', { name: /Fries/ }).click();
  await expect(page.getByTestId('cart-subtotal')).toHaveText('Rs. 1,000');
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page).toHaveURL(/\/tables$/);

  expect(mock.db.orders).toHaveLength(2);
  expect(mock.db.unpaid_bills.map(b => b.bill_key)).toContain('2');

  // ── Kitchen list: both tickets, move the dine-in one to ready ──
  await nav(page, 'Kitchen');
  const tickets = page.getByTestId('kitchen-ticket');
  await expect(tickets).toHaveCount(2);
  const dineIn = tickets.filter({ hasText: 'TABLE 2' });
  await dineIn.getByRole('button', { name: 'Start preparing' }).click();
  await expect(dineIn.getByRole('button', { name: 'Mark ready ✓' })).toBeVisible();
  await dineIn.getByRole('button', { name: 'Mark ready ✓' }).click();
  await expect.poll(() => mock.db.orders.find(o => o.table_id === 2)?.status).toBe('ready');

  // ── Bill table 2 with a Rs 250 discount, cash 2,000 ──
  await nav(page, 'Billing');
  await expect(page.getByTestId('open-bill')).toHaveCount(2);
  await page.getByTestId('open-bill').filter({ hasText: 'Table 2' }).click();
  await expect(page.getByTestId('bill-sub')).toHaveText('Rs. 1,750');
  await page.getByLabel('Discount (Rs.)').fill('250');
  await expect(page.getByTestId('bill-discount')).toHaveText('−Rs. 250');
  await expect(page.getByTestId('bill-total')).toHaveText('Rs. 1,500');
  await page.getByLabel('Cash received (Rs.)').fill('2000');
  await expect(page.getByTestId('bill-change')).toHaveText('Rs. 500');
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();

  // ── Receipt ──
  await expect(page).toHaveURL(/\/receipt\//);
  const receipt = page.frameLocator('[data-testid="receipt-frame"]');
  await expect(receipt.locator('body')).toContainText('Crave Station');
  await expect(receipt.locator('body')).toContainText('Discount');
  await expect(receipt.locator('body')).toContainText('1,500');
  await expect(receipt.locator('body')).not.toContainText('DUPLICATE');

  // What was written to the (mock) database.
  expect(mock.db.sales_ledger).toHaveLength(1);
  const sale = mock.db.sales_ledger[0]!;
  expect(sale).toMatchObject({ order_type: 'Dine-in', table_id: 2, total: 1500, discount: 250, payment: 'Cash' });
  expect(mock.db.tables.find(t => t.id === 2)?.status).toBe('available');
  expect(mock.db.unpaid_bills.find(b => b.bill_key === '2')?.deleted_at).not.toBeNull();
  // Nothing was hard-deleted.
  expect(mock.writes.some(([m]) => m === 'DELETE')).toBe(false);

  // The takeaway bill is still open.
  await nav(page, 'Billing');
  await expect(page.getByTestId('open-bill')).toHaveCount(1);
});
