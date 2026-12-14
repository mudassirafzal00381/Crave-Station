// The menu of the owner's price list (migration 0028) on the till.
// SHOTS=<folder> keeps pictures of the screens.
import { expect, test, type Page } from '@playwright/test';
import { CASHIER, MockSupabase } from './mockSupabase';
import { group, send, signIn, tap } from './steps';

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };

test('every group of the new menu, a pizza with extra cheese and a deal', async ({ page }) => {
  const mock = await MockSupabase.start(page, { menuOnSale: true });
  await signIn(page, CASHIER);
  await expect(page.getByRole('tab', { name: 'Special Pizzas' })).toBeVisible();
  const tabs = (await page.getByRole('tab').allTextContents()).slice(1);   // the first one is Favourites, still empty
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

  await group(page, 'Special Pizzas');
  await tap(page, /Crave Station Special Pizza/);
  const box = page.getByRole('dialog');
  await expect(box.getByRole('button', { name: /^Small/ })).toHaveCount(0);
  await box.getByRole('button', { name: /Extra Cheese/ }).click();
  await shot(page, 'pizza');
  await box.getByRole('button', { name: /^Large/ }).click();

  await group(page, 'Deals');
  await expect(page.getByRole('button', { name: /^Deal 2 / })).toContainText('2× Zinger Burger');
  await tap(page, /^Deal 22/);
  await box.getByRole('group', { name: /1 of 2/ }).getByRole('button', { name: 'Chicken Tikka Pizza' }).click();
  await shot(page, 'deal');
  await box.getByRole('group', { name: /2 of 2/ }).getByRole('button', { name: 'Chicken Fajita Pizza' }).click();
  await send(page);
  const [o] = await mock.sql<{ total: number }>('select total::float as total from orders order by created_at desc limit 1');
  expect(o!.total).toBe(1650 + 150 + 1150);
});
