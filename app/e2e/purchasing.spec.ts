// Purchases, losses and stocktake through the screens (Phase 6B), on the real
// database rules. Every supplier, quantity and price here is made up.
import { expect, test, type Page } from '@playwright/test';
import { CASHIER, KITCHEN, MANAGER, MockSupabase } from './mockSupabase';
import { managerApproves, nav, pinLogin, signIn } from './steps';

/** Flour 10 kg at Rs. 100 / kg, Cheese 5 kg at Rs. 2,000 / kg, and Fries = 200 g flour. */
const seed = (mock: MockSupabase) => mock.sql(`with i as (
    insert into public.ingredients (name, unit, category, avg_cost) values ('Flour', 'g', 'Dry', 0.1), ('Cheese', 'g', 'Dairy', 2) returning id, name),
  l as (insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, business_date)
    select id, case name when 'Flour' then 10000 else 5000 end, 'adjustment', 'opening', id::text, current_date from i)
  insert into public.recipes (menu_item_id, size_code, ingredient_id, qty) select 9202, '', id, 200 from i where name = 'Flour'`);

const level = (page: Page, name: string) => page.getByTestId('ingredient-row').filter({ hasText: name });
const sub = (page: Page, label: string) => page.getByRole('navigation', { name: 'Stock screens' }).getByRole('link', { name: label, exact: true }).click();
const tab = (page: Page, name: RegExp | string) => page.getByRole('tab', { name }).click();

test('order, short delivery, payments and the supplier balance', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await seed(mock);
  await signIn(page, MANAGER);
  await nav(page, 'Stock');
  await sub(page, 'Purchases');
  const box = page.getByRole('dialog');

  await tab(page, 'Suppliers');
  await page.getByRole('button', { name: '+ New supplier' }).click();
  await box.getByLabel('Name').fill('Ali Traders');
  await box.getByLabel(/Already owed/).fill('500');
  await box.getByRole('button', { name: 'Save supplier' }).click();
  await expect(page.getByTestId('supplier-row')).toContainText('Rs. 500');

  await tab(page, 'Orders');
  await page.getByRole('button', { name: '+ New order' }).click();
  await box.getByLabel('Supplier').selectOption({ label: 'Ali Traders' });
  await box.getByLabel('Ingredient 1').selectOption({ label: 'Flour' });
  await box.getByLabel('Quantity 1').fill('50');
  await expect(box.getByLabel('Price 1')).toHaveValue('100'); // the usual price
  await box.getByRole('button', { name: '+ Ingredient' }).click();
  await box.getByLabel('Ingredient 2').selectOption({ label: 'Cheese' });
  await box.getByLabel('Quantity 2').fill('10');
  await expect(box.getByTestId('purchase-total')).toHaveText('Rs. 25,000');
  await box.getByRole('button', { name: 'Save order' }).click();
  const order = page.getByTestId('purchase-order');
  await expect(order).toContainText('Waiting');

  // 45 of 50 kg flour came, dearer than ordered; no cheese.
  await order.getByRole('button', { name: 'Open' }).click();
  await box.getByRole('button', { name: 'Receive goods' }).click();
  await box.getByLabel('Quantity 1').fill('45');
  await expect(box.getByTestId('purchase-line').first()).toContainText('5 kg short');
  await box.getByLabel('Price 1').fill('120');
  await box.getByLabel('Supplier invoice number').fill('A-17');
  await box.getByLabel('Amount paid (Rs.)').fill('1000');
  await box.getByRole('button', { name: 'Save delivery' }).click();
  await expect(order).toContainText('Short');
  await expect(order).toContainText('2 item(s) short');
  await order.getByRole('button', { name: 'Open' }).click();
  const flour = box.getByTestId('order-line').filter({ hasText: 'Flour' });
  await expect(flour).toContainText('50 kg');
  await expect(flour).toContainText('45 kg');
  await expect(flour).toContainText('5 kg short');
  await expect(flour).toContainText('Rs. 120 / kg');
  await expect(box.getByTestId('order-line').filter({ hasText: 'Cheese' })).toContainText('10 kg short');
  await box.getByRole('button', { name: 'Close, nothing more comes' }).click();
  await box.getByLabel('Reason').fill('not in stock');
  await box.getByRole('button', { name: 'Close the order' }).click();
  await expect(order).toContainText('Closed short');

  // Delivery 45 × 120 = 5,400, 1,000 paid; plus 500 from before.
  await tab(page, 'Deliveries');
  const receipt = page.getByTestId('receipt-row');
  await expect(receipt).toContainText('Part paid');
  await expect(receipt).toContainText('Rs. 4,400');
  await receipt.getByRole('button', { name: 'Open' }).click();
  await box.getByRole('button', { name: 'Pay', exact: true }).click();
  await box.getByLabel('Paid by').selectOption('bank');
  await box.getByRole('button', { name: 'Save payment' }).click();
  await expect(receipt).toContainText('Paid');
  await tab(page, 'Suppliers');
  await expect(page.getByTestId('supplier-row')).toContainText('Rs. 500');
  await page.getByRole('button', { name: 'Account' }).click();
  await expect(box.getByTestId('supplier-balance')).toHaveText('Rs. 500');
  await expect(box.getByTestId('statement-line')).toHaveCount(4);
  await box.getByTestId('statement-line').first().getByRole('button', { name: 'Take back' }).click();
  await box.getByLabel('Reason').fill('wrong supplier');
  await box.getByRole('button', { name: 'Take back the payment' }).click();
  await expect(page.getByTestId('supplier-row')).toContainText('Rs. 4,900');

  await sub(page, 'Stock list');
  await expect(level(page, 'Flour')).toContainText('55 kg');
  await expect(level(page, 'Flour')).toContainText('Rs. 116.36 / kg'); // (10 × 100 + 45 × 120) / 55

  await nav(page, 'Reports');
  await expect(page.getByRole('region', { name: 'Purchases by supplier' })).toContainText('Ali Traders1Rs. 5,400Rs. 1,000');
  await expect(page.getByRole('region', { name: 'Supplier dues today' })).toContainText('Rs. 4,900');
});

test('goods without an order, with an expiry date, and a delivery taken back', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await seed(mock);
  await mock.sql(`insert into public.suppliers (name) values ('Market')`);
  await signIn(page, MANAGER);
  await nav(page, 'Stock');
  await sub(page, 'Purchases');
  await tab(page, 'Deliveries');
  await page.getByRole('button', { name: '+ Bought without an order' }).click();
  const box = page.getByRole('dialog');
  await box.getByRole('combobox', { name: /^Supplier/ }).selectOption({ label: 'Market' });
  await box.getByLabel('Ingredient 1').selectOption({ label: 'Cheese' });
  await box.getByLabel('Quantity 1').fill('2');
  await box.getByLabel('Price 1').fill('2100');
  await box.getByLabel('Expiry 1').fill(new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));
  await box.getByLabel('Amount paid (Rs.)').fill('9999');
  await expect(box).toContainText('The delivery costs only Rs. 4,200.');
  await box.getByLabel('Amount paid (Rs.)').fill('');
  await box.getByRole('button', { name: 'Save delivery' }).click();
  const receipt = page.getByTestId('receipt-row');
  await expect(receipt).toContainText('Unpaid');

  await sub(page, 'Stock list');
  await expect(level(page, 'Cheese')).toContainText('7 kg');
  await tab(page, 'Expiring soon (1)');
  await expect(page.getByTestId('batch-row')).toContainText('Cheese');
  await expect(page.getByTestId('batch-row')).toContainText('2 kg');

  await sub(page, 'Purchases');
  await tab(page, 'Deliveries');
  await receipt.getByRole('button', { name: 'Open' }).click();
  await box.getByRole('button', { name: 'Cancel this delivery' }).click();
  await box.getByLabel('Reason').fill('sent back');
  await box.getByRole('button', { name: 'Cancel this delivery' }).click();
  await expect(receipt).toContainText('Cancelled');
  await sub(page, 'Stock list');
  await expect(level(page, 'Cheese')).toContainText('5 kg');
  await expect(level(page, 'Cheese')).toContainText('Rs. 2,000 / kg');
});

test('the cashier enters a staff meal; a big loss needs a manager; the manager sees the records', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await seed(mock);
  await signIn(page, CASHIER);
  await nav(page, 'Losses');
  await page.getByRole('link', { name: 'Staff meals' }).click();
  await page.getByLabel('Item 1').selectOption({ label: 'Fries' });
  await page.getByLabel('Quantity 1').fill('2');
  await expect(page.getByRole('button', { name: 'Save staff meals' })).toBeDisabled();
  await page.getByLabel('Reason').selectOption('duty_meal');
  await page.getByLabel('Who ate it').fill('Bilal');
  await page.getByRole('button', { name: 'Save staff meals' }).click();
  await expect(page.getByText('Saved ✓')).toBeVisible();
  await expect(page.getByLabel('Quantity 1')).toHaveValue('');
  // No list and no cost for the cashier.
  await expect(page.getByRole('region', { name: 'Records' })).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Rs.');

  await page.getByRole('link', { name: 'Wastage' }).click();
  await page.getByLabel('Item 1').selectOption({ label: 'Cheese' });
  await page.getByLabel('Quantity 1').fill('1'); // Rs. 2,000, the limit is 500
  await page.getByLabel('Reason').selectOption('spoiled');
  await page.getByRole('button', { name: 'Save wastage' }).click();
  await expect(page.getByRole('dialog')).toContainText('A manager has to approve it');
  expect(await mock.sql(`select 1 from stock_losses where kind = 'wastage'`)).toEqual([]);
  await managerApproves(page, 'Approve and save');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await mock.sql(`select i.name, l.type, l.qty_delta::float as qty from stock_ledger l join ingredients i on i.id = l.ingredient_id where l.ref_type = 'stock_loss' order by l.id`))
    .toEqual([{ name: 'Flour', type: 'staff_meal', qty: -400 }, { name: 'Cheese', type: 'wastage', qty: -1000 }]);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, MANAGER);
  await nav(page, 'Losses');
  const row = page.getByTestId('loss-row');
  await expect(row).toContainText('1 kg Cheese');
  await expect(row).toContainText('Rs. 2,000');
  await expect(row).toContainText('SARA');
  await page.getByRole('link', { name: 'Staff meals' }).click();
  await expect(row).toContainText('2× Fries');
  await expect(row).toContainText('Bilal');
  await nav(page, 'Reports');
  await expect(page.getByRole('region', { name: /Wastage and other losses/ })).toContainText('Staff mealsMeal on duty1Rs. 40');
});

test('a kitchen that the owner lets enter losses sees its orders and the loss entry, nothing else', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await seed(mock);
  await mock.sql("update role_permissions set allowed = true where role = 'kitchen' and permission = 'losses'");
  await pinLogin(page, KITCHEN, KITCHEN.pin);
  await expect(page).toHaveURL(/\/kitchen$/);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText(['Kitchen', 'Losses']);
  await nav(page, 'Losses');
  await page.getByRole('link', { name: 'Damaged' }).click();
  await page.getByLabel('Item 1').selectOption({ label: 'Cheese' });
  await page.getByLabel('Quantity 1').fill('900');
  await page.getByLabel('Unit 1').selectOption('g');
  await page.getByLabel('Reason').selectOption('dropped');
  await page.getByRole('button', { name: 'Save damaged' }).click();
  await managerApproves(page, 'Approve and save');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await mock.sql(`select qty_delta::float as q from stock_ledger where type = 'damaged'`)).toEqual([{ q: -900 }]);
  for (const path of ['/stock', '/stock/purchases', '/stock/stocktake']) {
    await page.goto(path);
    await expect(page.getByRole('navigation', { name: 'Stock screens' })).toHaveCount(0);
  }
});

test('stocktake: count, see the value, close once, never change again', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await seed(mock);
  await signIn(page, MANAGER);
  await nav(page, 'Stock');
  await sub(page, 'Stocktake');
  await page.getByRole('button', { name: '+ Start a stocktake' }).click();
  await page.getByRole('button', { name: 'Start counting' }).click();
  const row = (name: string) => page.getByTestId('count-row').filter({ hasText: name });
  await expect(row('Flour')).toContainText('not counted');
  await page.getByLabel('Counted Flour').fill('8.5');
  await page.getByLabel('Counted Flour').press('Enter');
  await expect(row('Flour')).toContainText('1.5 kg missing');
  await expect(row('Flour')).toContainText('-Rs. 150');
  await expect(page.getByTestId('missing-value')).toHaveText('Rs. 150');
  await page.getByRole('button', { name: 'Close the stocktake' }).click();
  const box = page.getByRole('dialog');
  await expect(box).toContainText('1 ingredient(s) were not counted');
  await box.getByLabel('Reason').selectOption('monthly_count');
  await managerApproves(page, 'Correct the stock and close');
  const old = page.getByTestId('stocktake-row');
  await expect(old).toContainText('Closed');
  await expect(old).toContainText('Rs. 150');
  expect(await mock.sql(`select type, qty_delta::float as qty from stock_ledger where ref_type = 'stocktake'`)).toEqual([{ type: 'count_correction', qty: -1500 }]);
  await old.getByRole('button', { name: 'Open' }).click();
  await expect(box).toContainText('approved by SARA');
  await expect(box.getByRole('textbox')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await sub(page, 'Stock list');
  await expect(level(page, 'Flour')).toContainText('8.5 kg');
  await nav(page, 'Reports');
  await expect(page.getByRole('region', { name: 'Stocktake differences' })).toContainText('Flour-1.5 kg');
});
