// Recipes and stock through the screens (Phase 6A), on the real database rules.
// Every recipe, quantity and cost here is made up.
import { expect, test, type Page } from '@playwright/test';
import { CASHIER, MANAGER, MockSupabase } from './mockSupabase';
import { managerApproves, nav, signIn } from './steps';

const csv = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const INGREDIENTS = `name,unit,category,min_level,average_cost,opening_stock
Dough,kg,Kitchen,1,150,10
Cheese,kg,Dairy,2,2000,2.1
Pizza box,pcs,Packaging,,30,50
`;
const RECIPES = `type,name,size,ingredient,quantity,unit
item,Chicken Tikka Pizza,M,Dough,220,g
item,Chicken Tikka Pizza,Medium,Cheese,110,g
item,Chicken Tikka Pizza,M,Pizza box,1,pcs
extra,Test extras: Extra Cheese,,Cheese,40,g
`;

/** An extra for the test pizza; the seed of the mock has none. */
const addExtra = (mock: MockSupabase) => mock.sql(`with g as (insert into public.modifier_groups (name, categories) values ('Test extras', '{"Test Pizza"}') returning id),
  o as (insert into public.modifier_options (group_id, name, price_tbd) select id, 'Extra Cheese', false from g returning id)
  insert into public.modifier_option_prices (option_id, size_code, price) select o.id, v.s, 100 from o, (values ('S'), ('M')) v(s)`);

async function importFile(page: Page, card: RegExp, name: string, text: string) {
  const box = page.getByRole('region', { name: card });
  await box.getByLabel('Choose the filled CSV file').setInputFiles(csv(name, text));
  return box;
}

async function loadChefData(page: Page) {
  await nav(page, 'Stock');
  await page.getByRole('tab', { name: 'Import' }).click();
  let box = await importFile(page, /Ingredients/, 'ingredients.csv', INGREDIENTS);
  await expect(box).toContainText('3 new');
  await box.getByRole('button', { name: 'Save this file' }).click();
  await expect(page.getByText('File saved ✓')).toBeVisible();
  box = await importFile(page, /Recipes/, 'recipes.csv', RECIPES);
  await expect(box).toContainText('2 recipe(s) will be saved');
  await box.getByRole('button', { name: 'Save this file' }).click();
  await expect(box.getByRole('button', { name: 'Save this file' })).toHaveCount(0);
}

const level = (page: Page, name: string) => page.getByTestId('ingredient-row').filter({ hasText: name });

test('import, sale, low-stock alert and refund', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await addExtra(mock);
  await signIn(page, MANAGER);
  await loadChefData(page);
  await page.getByRole('tab', { name: 'Stock', exact: true }).click();
  await expect(level(page, 'Cheese')).toContainText('2.1 kg');
  await expect(level(page, 'Cheese')).toContainText('OK');

  // Medium pizza with extra cheese: 220 g dough, 110 + 40 g cheese, one box.
  await nav(page, 'Tables');
  await page.getByRole('button', { name: '+ Takeaway' }).click();
  await page.getByRole('tab', { name: 'Test Pizza' }).click();
  await page.getByRole('button', { name: /Chicken Tikka Pizza/ }).click();
  const pick = page.getByRole('dialog');
  await pick.getByRole('button', { name: /Medium/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Extra Cheese/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Add/ }).click();
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page).toHaveURL(/\/tables$/);
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').click();
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await expect(page).toHaveURL(/\/receipt\//);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Stock/ }).click();
  await expect(level(page, 'Dough')).toContainText('9.78 kg');
  await expect(level(page, 'Cheese')).toContainText('1.95 kg');
  await expect(level(page, 'Cheese')).toContainText('Low');
  await expect(level(page, 'Pizza box')).toContainText('49 pcs');
  await expect(page.getByRole('status').filter({ hasText: 'running low' })).toContainText('1 ingredient(s)');
  await expect(page.getByTitle('Low or below zero')).toHaveText('1');

  // The whole bill is refunded and nothing was made: everything comes back.
  await nav(page, 'Bills');
  await page.getByTestId('bill-row').getByRole('link').click();
  await page.getByRole('button', { name: 'Refund' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Refund amount (Rs.)').fill('1300');
  await box.getByLabel('Reason').selectOption('wrong_items');
  await expect(box.getByText('Say whether the food was already made.')).toBeVisible();
  await box.getByLabel('Was the food already made?').selectOption('no');
  // A manager needs no PIN of their own for it.
  if (await box.getByLabel(/Manager PIN/).count()) await managerApproves(page, 'Refund Rs. 1,300');
  else await box.getByRole('button', { name: 'Refund Rs. 1,300' }).click();
  await expect(page.getByTestId('bill-status')).toHaveText('Refunded');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Stock/ }).click();
  await expect(level(page, 'Cheese')).toContainText('2.1 kg');
  await level(page, 'Cheese').getByRole('button', { name: 'History' }).click();
  await expect(page.getByTestId('stock-move')).toHaveCount(3);
  await expect(page.getByTestId('stock-move').first()).toContainText('Sale taken back');
});

test('ingredient, purchase, recipe and the margin in the menu', async ({ page }) => {
  await MockSupabase.start(page);
  await signIn(page, MANAGER);
  await nav(page, 'Stock');
  await page.getByRole('button', { name: '+ New ingredient' }).click();
  await page.getByLabel('Name (food or packaging)').fill('Potato');
  await page.getByLabel('Warn me at or below').fill('2');
  await page.getByRole('button', { name: 'Save ingredient' }).click();
  await expect(level(page, 'Potato')).toContainText('No cost');

  await level(page, 'Potato').getByRole('button', { name: 'Stock entry' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Quantity').fill('10');
  await box.getByLabel('Total price paid (optional)').fill('1500');
  await expect(box.getByTestId('stock-after')).toHaveText('10 kg');
  await box.getByRole('button', { name: 'Save entry' }).click();
  await expect(level(page, 'Potato')).toContainText('Rs. 150 / kg');
  await expect(level(page, 'Potato')).toContainText('2 kg');
  // Waste needs a reason and can take the stock below zero, which is shown.
  await level(page, 'Potato').getByRole('button', { name: 'Stock entry' }).click();
  await box.getByLabel('What happened').selectOption('wastage');
  await box.getByLabel('Quantity').fill('11');
  await expect(box.getByRole('button', { name: 'Save entry' })).toBeDisabled();
  await box.getByLabel('Reason').fill('rotten');
  await box.getByRole('button', { name: 'Save entry' }).click();
  await expect(level(page, 'Potato')).toContainText('Below zero');
  await expect(page.getByRole('alert')).toContainText('1 ingredient(s) below zero');

  await nav(page, 'Menu');
  const fries = page.getByTestId('menu-item').filter({ hasText: 'Fries' });
  await expect(fries).toContainText('No recipe');
  await fries.getByRole('button', { name: 'Recipe' }).click();
  await box.getByRole('button', { name: '+ Ingredient' }).click();
  await box.getByLabel('Ingredient 1').selectOption({ label: 'Potato' });
  await box.getByLabel('Quantity 1').fill('200');
  await expect(box.getByTestId('recipe-cost')).toHaveText('Rs. 30');
  await box.getByRole('button', { name: 'Save recipe' }).click();
  // 30 of 250 = 12%.
  await expect(fries).toContainText('cost Rs. 30 · food cost 12% · margin Rs. 220');
});

test('a CSV file with mistakes saves nothing and names the lines', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, MANAGER);
  await nav(page, 'Stock');
  await page.getByRole('tab', { name: 'Import' }).click();
  const box = await importFile(page, /Ingredients/, 'bad.csv', INGREDIENTS.replace('Cheese,kg', 'Cheese,bucket'));
  await expect(box.getByRole('alert')).toContainText('1 line(s) of bad.csv need correcting');
  await expect(box.getByRole('alert')).toContainText('Line 3');
  await expect(box.getByRole('button', { name: 'Save this file' })).toHaveCount(0);
  await importFile(page, /Ingredients/, 'wrong.csv', RECIPES);
  await expect(box.getByRole('alert')).toContainText('This is not the ingredients file');
  expect(await mock.sql('select 1 from ingredients')).toEqual([]);

  // Both templates come as files; the menu one has a line per item and size.
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download template with my menu' }).click()]);
  expect(file.suggestedFilename()).toBe('recipes-my-menu.csv');
  const chunks: Buffer[] = [];
  for await (const c of await file.createReadStream()) chunks.push(c as Buffer);
  expect(Buffer.concat(chunks).toString()).toContain('item,Chicken Tikka Pizza,M,,,');
});

test('a deal asks which item goes in, and the cashier sees no stock or cost', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await mock.sql(`insert into public.deals (id, name, category, price, available, items, updated_at) values (9302, 'Pizza Deal', 'Deals', 2000, true, '[]', null)`);
  await mock.sql(`insert into public.deal_components (deal_id, category, size_code, qty, label) values (9302, 'Test Pizza', 'M', 2, 'Medium Pizza')`);
  await signIn(page, CASHIER);
  await expect(page.getByRole('link', { name: /^Stock/ })).toHaveCount(0);
  await page.goto('/stock');
  await expect(page.getByRole('heading', { name: 'Stock', exact: true })).toHaveCount(0);

  await nav(page, 'Tables');
  await page.getByRole('button', { name: '+ Takeaway' }).click();
  await page.getByRole('tab', { name: 'Deals' }).click();
  await page.getByRole('button', { name: /Pizza Deal/ }).click();
  const box = page.getByRole('dialog');
  await expect(box.getByRole('button', { name: 'Add to order' })).toBeDisabled();
  await box.getByLabel('Medium Pizza (1 of 2)').selectOption({ label: 'Chicken Tikka Pizza' });
  await box.getByLabel('Medium Pizza (2 of 2)').selectOption({ label: 'Not in this list' });
  await box.getByRole('button', { name: 'Add to order' }).click();
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page).toHaveURL(/\/tables$/);
  const [row] = await mock.sql<{ components: { item_id: number | null; size: string }[] }>('select components from order_items');
  expect(row!.components.map(c => Number(c.item_id) || null).sort()).toEqual([9101, null]);
});
