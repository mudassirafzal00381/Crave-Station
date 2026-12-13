// The menu of the owner's price list (migration 0028) on the till.
// SHOTS=<folder> keeps pictures of the screens.
import { expect, test, type Page } from '@playwright/test';
import { CASHIER, MockSupabase } from './mockSupabase';
import { nav, signIn } from './steps';

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };

test('every group of the new menu, a pizza with extra cheese and a deal', async ({ page }) => {
  const mock = await MockSupabase.start(page, { menuOnSale: true });
  await signIn(page, CASHIER);
  await nav(page, 'Tables');
  await page.getByRole('button', { name: '+ Takeaway' }).click();
  await expect(page.getByRole('tab', { name: 'Special Pizzas' })).toBeVisible();
  const tabs = await page.getByRole('tab').allTextContents();
  for (const t of tabs) {
    await page.getByRole('tab', { name: t, exact: true }).click();
    await expect(page.locator('.menu-tile').first()).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/7th|street/i);
    await shot(page, `menu-${t.replace(/\W+/g, '-')}`);
  }
  expect(tabs).not.toContain('Wings');
  expect(tabs.length).toBeGreaterThan(9);
  await expect(page.getByText('PRICE_TBD')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);   // the order stays on the screen

  await page.getByRole('tab', { name: 'Special Pizzas' }).click();
  await page.getByRole('button', { name: /Crave Station Special Pizza/ }).click();
  let box = page.getByRole('dialog');
  await expect(box.getByRole('button', { name: /^Small/ })).toHaveCount(0);
  await box.getByRole('button', { name: /^Large/ }).click();
  await box.getByRole('button', { name: /Extra Cheese/ }).click();
  await shot(page, 'pizza');
  await box.getByRole('button', { name: 'Add to order' }).click();

  await page.getByRole('tab', { name: 'Deals' }).click();
  await expect(page.getByRole('button', { name: /^Deal 2 / })).toContainText('2× Zinger Burger');
  await page.getByRole('button', { name: /^Deal 22/ }).click();
  box = page.getByRole('dialog');
  await box.getByLabel(/1 of 2/).selectOption({ label: 'Chicken Tikka Pizza' });
  await box.getByLabel(/2 of 2/).selectOption({ label: 'Chicken Fajita Pizza' });
  await shot(page, 'deal');
  await box.getByRole('button', { name: 'Add to order' }).click();
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page).toHaveURL(/\/tables$/);
  const [o] = await mock.sql<{ total: number }>('select total::float as total from orders order by created_at desc limit 1');
  expect(o!.total).toBe(1650 + 150 + 1150);
});
