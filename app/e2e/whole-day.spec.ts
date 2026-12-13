// One evening from the first sign-in to the counted drawer, on the practice
// shop of `npm run demo`: the real menu of the client (made-up prices), a month
// of sales behind it and orders already on their way. Till, kitchen and the
// owner's phone are three browsers on one database.
import { expect, test, type Page } from '@playwright/test';
import { MANUAL_CHECK } from '../db/manualCheck';
import { CASHIER, KITCHEN, MANAGER, MockSupabase, OWNER } from './mockSupabase';
import { managerApproves, nav, ownerCode, signOut } from './steps';

test.setTimeout(240_000);

async function pin(page: Page, who: { username: string; pin: string }) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(who.username);
  for (const d of who.pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('order, kitchen, bill, refund, stock, closed shift and the owner who sees it all', async ({ page, browser }) => {
  const mock = await MockSupabase.start(page, { demo: true });
  const stock = async (name: string) => (await mock.sql<{ s: number }>('select stock::float as s from stock_levels where name = $1', [name]))[0]!.s;
  const [shift] = await mock.sql<{ id: number; cash: number }>(`select c.id, f.expected_cash::float as cash from cash_sessions c, private.shift_figures(c.id) f where c.status = 'open'`);

  // The practice shop starts in the middle of a day.
  await pin(page, CASHIER);
  for (const t of [3, 5]) await expect(page.getByRole('button', { name: new RegExp(`^Table ${t}, occupied`) })).toBeVisible();
  await expect(page.getByTestId('ready-order')).toContainText('Table 3');

  // Order: a large pizza with extra cheese, and fries, for table 7.
  await page.getByRole('button', { name: 'Table 7, free' }).click();
  await page.getByRole('tab', { name: 'Pizzas' }).click();
  await page.getByRole('button', { name: /Chicken Fajita Pizza/ }).click();
  const box = page.getByRole('dialog');
  await box.getByRole('button', { name: /^Large/ }).click();
  await box.getByRole('button', { name: /Extra Cheese/ }).click();
  await box.getByRole('button', { name: 'Add to order' }).click();
  await page.getByRole('tab', { name: 'Fries and Sides' }).click();
  await page.getByRole('button', { name: /Loaded Fries/ }).click();
  await box.getByRole('button', { name: 'Add to order' }).click();   // sauces are offered, none is taken
  await expect(page.getByTestId('cart-subtotal')).toHaveText('Rs. 2,300');   // 1,700 + 200 + 400
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page.getByRole('button', { name: 'Table 7, occupied' })).toBeVisible();

  // Kitchen, on its own screen.
  const kitchen = await (await browser.newContext()).newPage();
  await mock.attach(kitchen);
  await pin(kitchen, KITCHEN);
  const ticket = kitchen.getByTestId('kitchen-ticket').filter({ hasText: 'TABLE 7' });
  await expect(kitchen.getByTestId('kitchen-ticket').filter({ hasText: 'New' })).toHaveCount(3);   // takeaway, delivery and ours; nothing old
  await expect(ticket).toContainText('Extra Cheese');
  await expect(ticket).not.toContainText('Rs.');
  await ticket.getByRole('button', { name: 'Start preparing' }).click();
  await ticket.getByRole('button', { name: 'Mark ready ✓' }).click();
  await expect(page.getByTestId('ready-order').filter({ hasText: 'Table 7' })).toBeVisible();

  // Bill in cash: the stock goes down by the recipe, once.
  const cheese = await stock('Pizza cheese'), flour = await stock('Flour');
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').filter({ hasText: 'Table 7' }).click();
  await page.getByLabel('Cash received (Rs.)').fill('2500');
  await expect(page.getByTestId('bill-change')).toHaveText('Rs. 200');
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await expect(page).toHaveURL(/\/receipt\//);
  await expect(page.frameLocator('[data-testid="receipt-frame"]').locator('body')).toContainText('PRACTICE - NOT A REAL BILL');
  expect([await stock('Pizza cheese'), await stock('Flour')]).toEqual([cheese - 190 - 60, flour - 320]);

  // The customer complains: 300 back, with the manager's PIN.
  await nav(page, 'Bills');
  await page.getByTestId('bill-row').first().getByRole('link').click();
  await page.getByRole('button', { name: 'Refund' }).click();
  await box.getByLabel('Refund amount (Rs.)').fill('300');
  await box.getByLabel('Reason').selectOption('wrong_items');
  await managerApproves(page, 'Refund Rs. 300');
  await expect(page.getByTestId('bill-status')).toHaveText('Part refunded');

  // Closing: 2,000 more than before has to be in the drawer.
  await nav(page, 'Shift');
  await page.getByRole('button', { name: 'Close shift' }).click();
  await page.getByRole('button', { name: 'Type the total' }).click();
  await page.getByLabel('Counted cash (Rs.)').fill(String(shift!.cash + 2000));
  await box.getByRole('button', { name: 'Close shift' }).click();
  await box.getByRole('button', { name: /close now/ }).click();
  await expect(page.getByTestId('difference')).toHaveText('Exact');

  // The owner, on the phone.
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await mock.attach(phone);
  await phone.goto('/owner/login');
  await phone.getByLabel(/e-?mail/i).fill(OWNER.email);
  await phone.getByLabel(/password/i).fill(OWNER.password);
  await phone.getByRole('button', { name: 'Sign in' }).click();
  await ownerCode(phone);
  const [today] = await mock.sql<{ d: string }>('select private.current_business_date()::text as d');
  const [sums] = await mock.sql(MANUAL_CHECK, [today!.d, today!.d]);
  expect(Number(sums!.sales)).toBeGreaterThan(2300);
  await expect(phone.getByTestId('sales')).toHaveText(`Rs. ${Number(sums!.sales).toLocaleString('en-US')}`);
  await expect(phone.getByRole('region', { name: 'Staff activity' })).toContainText('Ali');
});

test('a cashier who leaves: switched off, the PIN opens nothing, the old bills stay; a forgotten PIN is replaced', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await pin(page, MANAGER);
  await nav(page, 'Staff');
  const row = page.getByRole('row', { name: new RegExp(CASHIER.username) });
  await row.getByRole('button', { name: 'Switch off' }).click();
  await expect(row).toContainText('Off');
  await signOut(page);
  await pin(page, CASHIER);
  await expect(page.getByText(/Wrong username or PIN|switched off/)).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  expect(await mock.sql('select active from profiles where username = $1', [CASHIER.username])).toEqual([{ active: false }]);

  await pin(page, MANAGER);
  await nav(page, 'Staff');
  await row.getByRole('button', { name: 'Switch on' }).click();
  await row.getByRole('button', { name: 'Reset PIN' }).click();
  await page.getByLabel('New PIN (4–8 digits)').fill('9052');
  await page.getByRole('button', { name: 'Save PIN' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await signOut(page);
  await pin(page, { username: CASHIER.username, pin: '9052' });
  await expect(page).toHaveURL(/\/tables$/);
});
