// Phase 11 "done when": the app runs on a database restored from a backup. The
// shop with five weeks of trading is backed up, encrypted, decrypted and
// restored into an empty Postgres by the code GitHub runs (backup/lib.mjs).
import { expect, test } from '@playwright/test';
import { CASHIER, MockSupabase } from './mockSupabase';
import { nav, ownerPassword, payCash, signIn, takeawayOrder } from './steps';

test.setTimeout(240_000);

test('the app runs on a restored backup: owner, old bills, and a new sale', async ({ page }) => {
  const mock = await MockSupabase.start(page, { restored: true });
  const [old] = await mock.sql<{ n: number; last: string; seq: number }>('select count(*)::int as n, (select invoice_no from bills order by created_at desc limit 1) as last, (select max(day_seq) from bills where business_date = private.business_date(now())) as seq from bills');
  expect(old!.n).toBeGreaterThan(200);

  await ownerPassword(page);
  await nav(page, 'Bills');
  await expect(page.getByText(old!.last).first()).toBeVisible();
  await page.goto('/owner');
  await expect(page.getByTestId('sales')).toHaveText(/Rs\. [1-9]/);
  await page.getByRole('button', { name: 'Sign out' }).click();

  // The same PIN, and the next bill gets the next number.
  await page.goto('/login');
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  await payCash(page);
  await expect.poll(async () => (await mock.sql<{ n: number }>('select count(*)::int as n from bills'))[0]!.n).toBe(old!.n + 1);
  const [sale] = await mock.sql<{ seq: number; total: number }>('select day_seq as seq, total::float as total from bills order by created_at desc limit 1');
  expect(sale!.seq).toBe(old!.seq + 1);
  expect(sale!.total).toBeGreaterThan(0);
});
