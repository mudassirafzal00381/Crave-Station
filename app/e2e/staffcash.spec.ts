// Shifts, staff, salaries and permissions through the screens (Phase 7), on
// the real database rules. Every name and amount here is made up.
import { expect, test, type Page } from '@playwright/test';
import { CASHIER, KITCHEN, MANAGER, MockSupabase } from './mockSupabase';
import { managerApproves, nav, ownerSignIn, pinLogin, signIn, signOut, takeawayOrder } from './steps';

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const staffTab = (page: Page, label: string) => page.getByRole('navigation', { name: 'Staff screens' }).getByRole('link', { name: label }).click();
const cashTab = (page: Page, label: string) => page.getByRole('navigation', { name: 'Cash screens' }).getByRole('link', { name: label }).click();

test('a whole shift: opening cash, sale, expense, withdrawal, a short count, owner alert, sign-off', async ({ page }) => {
  test.setTimeout(120_000);
  const mock = await MockSupabase.start(page, { shift: false });
  await signIn(page, CASHIER);
  const box = page.getByRole('dialog');

  // Without a shift nothing can be sent.
  await expect(page.getByTestId('no-shift')).toContainText('No shift is open on Main counter.');
  await page.getByRole('button', { name: '+ Takeaway' }).click();
  await page.getByRole('tab', { name: 'Test Burgers' }).click();
  await page.getByRole('button', { name: /Fries/ }).click();
  await expect(page.getByRole('button', { name: 'Send to kitchen' })).toBeDisabled();
  await page.getByRole('link', { name: 'Open shift' }).click();
  await expect(page.getByRole('button', { name: 'Open shift' })).toBeDisabled(); // the opening cash is needed
  await page.getByLabel('Opening cash (Rs.)').fill('1000');
  await shot(page, 'shift-open');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await expect(page.getByText(/opening cash Rs\. 1,000/)).toBeVisible();
  await expect(page.getByTestId('no-shift')).toHaveCount(0);

  await page.reload();
  await takeawayOrder(page);
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await expect(page).toHaveURL(/\/receipt\//);

  await nav(page, 'Shift');
  await page.getByRole('button', { name: 'Cash expense' }).click();
  await box.getByLabel('Amount (Rs.)').fill('200');
  await box.getByLabel('Category').selectOption('Gas');
  await box.getByLabel('Reason').fill('Cylinder refill');
  await box.getByRole('button', { name: 'Save expense' }).click();
  await expect(page.getByTestId('movement')).toContainText('Cylinder refill');

  await page.getByRole('button', { name: 'Take cash out' }).click();
  await box.getByLabel('Amount (Rs.)').fill('300');
  await box.getByRole('button', { name: 'To the safe or bank' }).click();
  await box.getByLabel('Reason').fill('Evening drop');
  await box.getByRole('button', { name: /manager approval/ }).click();
  await managerApproves(page, 'Approve and save', '0000');
  await expect(box.getByText('Wrong PIN')).toBeVisible();
  await managerApproves(page, 'Approve and save');
  await expect(page.getByTestId('movement').first()).toContainText(`approved: ${MANAGER.name}`);
  await shot(page, 'shift-running');

  // 1,000 + 1,000 − 200 − 300 = 1,500 should be there; the screen does not say so before the count.
  await expect(page.locator('main')).not.toContainText('1,500');
  await page.getByRole('button', { name: 'Close shift' }).click();
  await expect(box.getByRole('button', { name: 'Close shift' })).toBeDisabled(); // no closing without a count
  await box.getByLabel('Rs. 500 ×').fill('1');
  await box.getByLabel('Rs. 100 ×').fill('3');
  await expect(box.getByTestId('count-total')).toHaveText('Rs. 800');
  await expect(box).not.toContainText('1,500');
  await shot(page, 'shift-count');
  await box.getByRole('button', { name: 'Close shift' }).click();
  await box.getByRole('button', { name: /close now/ }).click();
  await expect(page.getByTestId('expected')).toHaveText('Rs. 1,500');
  await expect(page.getByTestId('difference')).toHaveText('Short Rs. 700');
  await expect(page.getByText('The owner has been told.')).toBeVisible();
  await shot(page, 'shift-closed');

  // The cashier has no summary; the manager signs off and needs a note for the shortage.
  await expect(page.getByRole('link', { name: 'Cash summary' })).toHaveCount(0);
  await signOut(page);
  await signIn(page, MANAGER);
  await expect(page.getByTestId('owner-alert')).toHaveCount(0);
  // A second shift is running: the day's expected cash covers both, the difference only the closed one.
  await nav(page, 'Shift');
  await page.getByLabel('Opening cash (Rs.)').fill('250');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await expect(page.getByText(/opening cash Rs\. 250/)).toBeVisible();
  await cashTab(page, 'Cash summary');
  await expect(page.getByRole('region', { name: 'All shifts' }).getByTestId('expected')).toHaveText('Rs. 1,750');
  await expect(page.getByRole('region', { name: 'All shifts' }).getByTestId('difference')).toHaveText('Short Rs. 700');
  const row = page.getByTestId('shift-row').filter({ hasText: CASHIER.name });
  await expect(row).toContainText('Short Rs. 700');
  await shot(page, 'cash-summary');
  await row.getByRole('button', { name: 'Review' }).click();
  await expect(box.getByText('× 3')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Sign off' })).toBeDisabled();
  await box.getByLabel(/found out/).fill('Change given twice');
  await shot(page, 'shift-review');
  await box.getByRole('button', { name: 'Sign off' }).click();
  await expect(row).toContainText('Signed off');
  await signOut(page);

  await ownerSignIn(page);
  const alert = page.getByTestId('owner-alert');
  await expect(alert).toContainText('700');
  await shot(page, 'owner-alert');
  await alert.getByRole('link', { name: 'Show the day' }).click();
  await expect(page.getByRole('region', { name: 'All shifts' }).getByTestId('difference')).toHaveText('Short Rs. 700');
  await alert.getByRole('button', { name: 'Seen' }).click();
  await expect(alert).toHaveCount(0);
  expect(await mock.sql('select status, expected_cash::float e, counted_cash::float c, difference::float d from cash_sessions where status = \'closed\'')).toEqual([{ status: 'closed', e: 1500, c: 800, d: -700 }]);
});

test('staff accounts: a new cashier signs in, gets a new role and is never deleted', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, MANAGER);
  await nav(page, 'Staff');
  await page.getByLabel('Username (for sign-in)').fill('bilal');
  await page.getByLabel('Full name').fill('Bilal Test');
  await page.getByLabel(/^PIN/).fill('5937');
  await page.getByRole('button', { name: 'Create' }).click();
  const row = page.getByRole('row', { name: /bilal/ });
  await expect(row).toContainText('Cashier');
  await shot(page, 'staff');
  // A manager cannot touch the owner or another manager, and there is no delete button.
  await expect(page.getByRole('row', { name: /boss/ }).getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /delete/i })).toHaveCount(0);
  await row.getByRole('button', { name: 'Change', exact: true }).click();
  await page.getByRole('dialog').getByLabel('New role').selectOption('kitchen');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(row).toContainText('Kitchen');
  expect((await mock.sql("select role from profiles where username = 'bilal'"))[0]).toEqual({ role: 'kitchen' });
  await signOut(page);
  await pinLogin(page, { username: 'bilal' }, '5937');
  await expect(page).toHaveURL(/\/kitchen$/);
});

test('employees: attendance, advance from the till, salary with the advance deducted, cancelled payment', async ({ page }) => {
  test.setTimeout(90_000);
  const mock = await MockSupabase.start(page);
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await expect(page).toHaveURL(/\/receipt\//);
  await signOut(page);

  await signIn(page, MANAGER);
  const box = page.getByRole('dialog');
  await nav(page, 'Staff');
  await staffTab(page, 'Employees and salary');
  await page.getByRole('button', { name: '+ Employee' }).click();
  await box.getByLabel('Name').fill('Rashid Test');
  await box.getByLabel(/^Job/).fill('Chef');
  await box.getByLabel('Monthly salary (Rs.)').fill('30000');
  await box.getByRole('button', { name: 'Save employee' }).click();
  const row = page.getByTestId('employee-row');
  await expect(row).toContainText('Rashid Test');

  await row.getByRole('button', { name: 'Advance' }).click();
  await box.getByLabel('Amount (Rs.)').fill('800');
  await box.getByLabel('Cash taken from the till').check();
  await box.getByLabel('Reason').fill('Medicine');
  await box.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row).toContainText('Rs. 800');
  await row.getByRole('button', { name: 'Pay salary' }).click();
  await expect(box.getByLabel('Paid out now (Rs.)')).toHaveValue('29200');
  await expect(box.getByLabel('Deducted for the advance (Rs.)')).toHaveValue('800');
  await box.getByLabel('Paid by').selectOption('bank');
  await shot(page, 'salary');
  await box.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row.getByText('Paid', { exact: true })).toBeVisible();
  await shot(page, 'employees');
  // Both payments are expenses; the deducted 800 is not counted twice.
  expect((await mock.sql('select sum(amount)::float s, count(*)::int n from expense_ledger'))[0]).toEqual({ s: 30000, n: 2 });
  expect((await mock.sql('select amount::float a from cash_movements'))).toEqual([{ a: 800 }]);

  await row.getByRole('button', { name: 'Payments' }).click();
  await box.getByTestId('staff-payment').first().getByRole('button', { name: 'Cancel' }).click();
  await box.getByLabel('Reason').fill('Wrong month');
  await box.getByRole('button', { name: 'Cancel the payment' }).click();
  await expect(box.getByTestId('staff-payment')).toHaveCount(3);
  await box.getByRole('button', { name: 'Close' }).click();
  await expect(row).toContainText('Rs. 800'); // the advance is open again

  await staffTab(page, 'Attendance');
  await page.getByRole('button', { name: 'Rashid Test: Late' }).click();
  await expect(page.getByTestId('attendance-row')).toContainText('1 late');
  await shot(page, 'attendance');
  expect(await mock.sql('select status from staff_attendance')).toEqual([{ status: 'late' }]);
});

test('the owner switches a permission off and the manager loses it, in the menu and in the database', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await ownerSignIn(page);
  await nav(page, 'Staff');
  await staffTab(page, 'Permissions');
  // What a cashier may never do is fixed.
  for (const t of ['Change the menu and prices', 'Change recipes', 'See stock, recipes, purchases and costs']) await expect(page.getByLabel(`Cashier: ${t}`)).toBeDisabled();
  await expect(page.getByLabel(/^Manager: Limits, tax/)).toBeDisabled();
  await page.getByLabel('Manager: Change the menu and prices').click();
  await expect(page.getByText('Saved ✓').first()).toBeVisible();
  await expect(page.getByLabel('Manager: Change the menu and prices')).not.toBeChecked();
  await shot(page, 'permissions');
  await signOut(page);

  await signIn(page, MANAGER);
  await expect(page.getByRole('link', { name: 'Stock', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Menu', exact: true })).toHaveCount(0);
  await page.goto('/menu');
  await expect(page).toHaveURL(/\/tables$/);
  await page.goto('/staff/permissions');
  await expect(page).toHaveURL(/\/tables$/);
  // Limits, tax and the business day belong to the owner.
  await nav(page, 'Business');
  await expect(page.getByLabel('Phone', { exact: false }).first()).toBeVisible();
  await expect(page.getByLabel('Tax %')).toHaveCount(0);
  await expect(page.getByLabel(/shift is short/)).toHaveCount(0);
  expect(await mock.sql("select allowed from role_permissions where role = 'manager' and permission = 'menu'")).toEqual([{ allowed: false }]);
});

test('the kitchen has no shift and sees no reminder; two tills have two shifts', async ({ page }) => {
  const mock = await MockSupabase.start(page, { shift: false });
  await pinLogin(page, KITCHEN, KITCHEN.pin);
  await expect(page).toHaveURL(/\/kitchen$/);
  await expect(page.getByRole('link', { name: 'Shift', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('no-shift')).toHaveCount(0);
  await signOut(page);

  await signIn(page, MANAGER);
  await nav(page, 'Business');
  const tills = page.getByRole('region', { name: 'Tills' });
  await tills.getByLabel('New till').fill('Second counter');
  await tills.getByRole('button', { name: 'Add till' }).click();
  await expect(tills).toContainText('Second counter');
  await nav(page, 'Shift');
  await page.getByLabel('This device works with').selectOption({ label: 'Second counter' });
  await expect(page.getByRole('heading', { name: 'Open the shift on Second counter' })).toBeVisible();
  await page.getByLabel('Opening cash (Rs.)').fill('0');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await expect(page.getByRole('heading', { name: /Second counter/ })).toBeVisible();
  await expect.poll(() => mock.sql('select t.name from cash_sessions s join tills t on t.id = s.till_id')).toEqual([{ name: 'Second counter' }]);
});
