// Phase 11 "done when": the app runs on a database restored from a backup. The
// shop with five weeks of trading is backed up, encrypted, decrypted and
// restored into an empty Postgres by the code GitHub runs (backup/lib.mjs).
import { expect, test } from '@playwright/test';
import { CASHIER, MockSupabase, totp } from './mockSupabase';
import { nav, ownerPassword, signIn, takeawayOrder } from './steps';

test.setTimeout(240_000);

test('the app runs on a restored backup: owner, old bills, and a new sale', async ({ page }) => {
  const mock = await MockSupabase.start(page, { restored: true });
  const [old] = await mock.sql<{ n: number; last: string; seq: number }>('select count(*)::int as n, (select invoice_no from bills order by created_at desc limit 1) as last, (select max(day_seq) from bills where business_date = private.business_date(now())) as seq from bills');
  expect(old!.n).toBeGreaterThan(200);

  // The authenticator app is not in a backup: the owner sets it up again and gets nothing before that.
  await ownerPassword(page);
  await expect(page.getByRole('heading', { name: 'Set up two-step sign-in' })).toBeVisible();
  await page.getByLabel('Code from the app').fill(totp((await page.getByTestId('totp-secret').textContent())!));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.getByTestId('recovery-codes').getByRole('checkbox').check();
  await page.getByTestId('recovery-codes').getByRole('button', { name: 'Continue' }).click();
  await nav(page, 'Bills');
  await expect(page.getByText(old!.last).first()).toBeVisible();
  await page.goto('/owner');
  await expect(page.getByTestId('sales')).toHaveText(/Rs\. [1-9]/);
  await page.getByRole('button', { name: 'Sign out' }).click();

  // The same PIN, and the next bill gets the next number.
  await page.goto('/login');
  await signIn(page, CASHIER);
  await takeawayOrder(page);
  await nav(page, 'Billing');
  await page.getByTestId('open-bill').last().click();
  await page.getByRole('button', { name: 'Settle & show receipt' }).click();
  await expect(page).toHaveURL(/\/receipt\//);
  await expect.poll(async () => (await mock.sql<{ n: number }>('select count(*)::int as n from bills'))[0]!.n).toBe(old!.n + 1);
  const [sale] = await mock.sql<{ seq: number; total: number }>('select day_seq as seq, total::float as total from bills order by created_at desc limit 1');
  expect(sale!.seq).toBe(old!.seq + 1);
  expect(sale!.total).toBeGreaterThan(0);
});
