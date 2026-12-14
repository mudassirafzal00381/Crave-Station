// The owner signs in with username and password (0031). Whoever has switched on
// two-step sign-in gets nothing without a valid code. Plus recovery codes, managers, remote sign-out, the age of the
// backup and the data exports. The database decides (migrations 0027 and 0031), so the
// tests also ask it directly with the token the browser got.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { CASHIER, MANAGER, MOCK_SUPABASE_URL, MockSupabase, OWNER, totp } from './mockSupabase';
import { group, nav, ownerCode, ownerPassword, ownerSignIn, ownerTwoStep, pinLogin, signIn, signOut } from './steps';

/** Somebody with the token of this browser, but without the app. */
const ask = (page: Page, path: string, body?: unknown) => page.evaluate(async ([url, b]) => {
  const key = Object.keys(localStorage).find(k => /auth-token$/.test(k) || k.includes('auth'));
  const token = (JSON.parse(localStorage.getItem(key!)!) as { access_token: string }).access_token;
  const r = await fetch(url!, { method: b ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: b ?? undefined });
  return { status: r.status, body: await r.text() };
}, [MOCK_SUPABASE_URL + path, body ? JSON.stringify(body) : null] as const);

/** The way to every screen: only there for somebody who is in. */
const main = (page: Page) => page.getByRole('button', { name: /^☰ More/ });
async function keepCodes(page: Page) {
  const box = page.getByTestId('recovery-codes');
  await expect(box.locator('code')).toHaveCount(10);
  const codes = await box.locator('code').allTextContents();
  await expect(box.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await box.getByRole('checkbox').check();
  await box.getByRole('button', { name: 'Continue' }).click();
  return codes;
}
async function setUp(page: Page) {
  await expect(page.getByRole('img', { name: 'QR code for the authenticator app' })).toBeVisible();
  const secret = (await page.getByTestId('totp-secret').textContent())!;
  await page.getByLabel('Code from the app').fill(totp(secret));
  await page.getByRole('button', { name: 'Confirm' }).click();
  return { secret, codes: await keepCodes(page) };
}

test('owner with two steps switched on: the password alone opens nothing, a wrong code neither, the right code does', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await ownerTwoStep(mock);
  await ownerPassword(page);
  await expect(page.getByRole('heading', { name: 'Enter the code' })).toBeVisible();

  // No address leads around it, also after a reload.
  for (const path of ['/pos', '/owner', '/owner/data', '/settings', '/security', '/staff', '/bills']) {
    await page.goto(path);
    await expect(page.getByTestId('two-step'), path).toBeVisible();
    await expect(main(page)).toHaveCount(0);
  }
  // The token of this half sign-in is worth nothing at the database either.
  for (const table of ['bills', 'menu_items', 'audit_log', 'business_settings', 'role_permissions']) {
    expect(await ask(page, `/rest/v1/${table}?select=*`), table).toEqual({ status: 200, body: '[]' });
  }
  for (const [fn, args] of [['owner_dashboard', {}], ['owner_export', { p_what: 'bills', p_from: '2026-01-01', p_to: '2026-12-31' }], ['new_recovery_codes', {}], ['list_sessions', {}]] as const) {
    const r = await ask(page, `/rest/v1/rpc/${fn}`, args);
    expect(r.status, fn).toBe(403);
    expect(r.body, fn).toContain('authenticator app');
  }
  expect((await ask(page, '/functions/v1/crave-auth', { action: 'create_staff', username: 'thief', name: 'T', role: 'manager', pin: '1234' })).status).toBe(403);
  // Nor can it set up an authenticator of its own.
  expect((await ask(page, '/auth/v1/factors', { friendly_name: 'x', factor_type: 'totp', issuer: 'x' })).status).toBe(403);

  const right = totp(OWNER.totp);
  for (let i = 0; i < 5; i++) {
    await ownerCode(page, String((Number(right) + 123456 + i) % 1_000_000).padStart(6, '0'));
    await expect(page.getByRole('alert')).toContainText('Wrong code');
  }
  const [alert] = await mock.sql<{ message: string }>(`select message from owner_alerts where kind = 'failed_login'`);
  expect(alert!.message).toContain('5 wrong');

  await ownerCode(page);
  await expect(main(page)).toBeVisible();
  await page.reload();
  await expect(main(page)).toBeVisible();
  await expect(page.getByTestId('two-step')).toHaveCount(0);
});

test('owner: username and password are enough; with two steps on, a recovery code replaces a lost phone', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await ownerSignIn(page);
  await expect(page.getByTestId('two-step')).toHaveCount(0);
  await nav(page, 'Security');
  await page.getByRole('button', { name: 'Switch on' }).click();
  const first = await setUp(page);
  await expect(page.getByTestId('codes-left')).toContainText('10 of 10');
  // Not one code in plain text in the database.
  const [kept] = await mock.sql<{ t: string }>('select string_agg(r::text, $1) as t from private.recovery_codes r', ['|']);
  for (const c of first.codes) expect(kept!.t).not.toContain(c.replace('-', ''));

  await signOut(page);
  await ownerPassword(page);
  await page.getByRole('button', { name: 'I do not have my phone' }).click();
  await page.getByLabel('Recovery code').fill('AAAAA-AAAAA');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toContainText('wrong or was used before');
  await page.getByLabel('Recovery code').fill(first.codes[3]!.toLowerCase());
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(main(page)).toBeVisible();
  // The code of the lost phone is gone; a new phone gets a new one.
  await nav(page, 'Security');
  await page.getByRole('button', { name: 'Switch on' }).click();
  const second = await setUp(page);
  expect(second.secret).not.toBe(first.secret);

  // The lost phone and the old codes are worthless now.
  await signOut(page);
  await ownerPassword(page);
  await ownerCode(page, totp(first.secret));
  await expect(page.getByRole('alert')).toContainText('Wrong code');
  await page.getByRole('button', { name: 'I do not have my phone' }).click();
  await page.getByLabel('Recovery code').fill(first.codes[4]!);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toContainText('wrong or was used before');
  expect((await mock.sql(`select 1 from owner_alerts where kind = 'recovery_code'`)).length).toBe(1);

  // Switched off again by the owner: the password is enough.
  await page.getByRole('button', { name: 'Use the authenticator app' }).click();
  await ownerCode(page, totp(second.secret));
  await expect(main(page)).toBeVisible();
  await nav(page, 'Security');
  await page.getByRole('button', { name: 'Switch off' }).click();
  await page.getByRole('button', { name: 'Yes, switch off' }).click();
  await expect(page.getByRole('button', { name: 'Switch on' })).toBeVisible();
  await signOut(page);
  await ownerSignIn(page);
});

test('wrong passwords are locked after five and reported to the owner', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  await ownerPassword(page, 'not-the-password');
  await expect(page.getByRole('alert')).toContainText('Wrong username or password');
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect.poll(async () => (await mock.sql(`select 1 from login_attempts where reason = 'wrong_password'`)).length).toBe(i + 2);
  }
  await page.getByLabel(/password/i).fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Too many wrong passwords');
  expect((await mock.sql(`select 1 from owner_alerts where kind = 'failed_login'`)).length).toBe(1);
});

test('a manager switches it on and off; the owner helps when the phone is lost', async ({ page, browser }) => {
  const mock = await MockSupabase.start(page);
  await signIn(page, MANAGER);
  await nav(page, 'Security');
  await expect(page.getByTestId('device').first()).toContainText(MANAGER.name);
  await expect(page.getByRole('region', { name: 'Managers' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Switch on' }).click();
  const { secret } = await setUp(page);
  await expect(page.getByTestId('codes-left')).toContainText('10 of 10');
  await signOut(page);

  await pinLogin(page, MANAGER, MANAGER.pin);
  await expect(page.getByRole('heading', { name: 'Enter the code' })).toBeVisible();
  await ownerCode(page, totp(secret));
  await expect(main(page)).toBeVisible();

  const boss = await (await browser.newContext()).newPage();
  await mock.attach(boss);
  await ownerSignIn(boss);
  await nav(boss, 'Security');
  const managers = boss.getByRole('region', { name: 'Managers' });
  await expect(managers).toContainText('Two steps');
  await managers.getByRole('button', { name: 'Phone lost' }).click();
  await boss.getByRole('dialog').getByRole('button', { name: /Switch off/ }).click();
  await expect(managers).toContainText('PIN only');
  await boss.context().close();
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await signIn(page, MANAGER);
  expect((await mock.sql(`select 1 from audit_log where action = 'two_factor_off'`)).length).toBe(1);
});

test('the owner sees every device and signs one out from afar', async ({ page, browser }) => {
  const mock = await MockSupabase.start(page);
  const till = await (await browser.newContext()).newPage();
  await mock.attach(till);
  await till.addInitScript(() => localStorage.setItem('crave.device', 'Counter 2'));
  await signIn(till, CASHIER);
  await ownerSignIn(page);
  await nav(page, 'Security');
  const row = page.getByTestId('device').filter({ hasText: 'Counter 2' });
  await expect(row).toContainText(CASHIER.name);
  await expect(page.getByTestId('device').filter({ hasText: 'This device' })).toHaveCount(1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/security.png`, fullPage: true });
  await row.getByRole('button', { name: /Sign out/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, sign out' }).click();
  await expect(row).toHaveCount(0);
  // The till is out at its next step, not only when its token runs out.
  await group(till, 'Test Burgers');
  await till.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(till).toHaveURL(/\/login$/);
  await expect(till.getByText(/signed out/i)).toBeVisible();
  await till.context().close();
});

test('owner app: backup red when older than 26 hours, and data as CSV and Excel', async ({ page }) => {
  test.setTimeout(180_000);   // the five weeks of trading take a while to make
  await page.setViewportSize({ width: 380, height: 800 });
  const mock = await MockSupabase.start(page, { months: true });
  await page.goto('/owner');
  await page.getByLabel('Username').fill(OWNER.username);
  await page.getByLabel(/password/i).fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const card = page.getByTestId('backup');
  await expect(card).toContainText('No backup has been made yet');
  await expect(card).toHaveAttribute('data-late', 'true');
  const run = (hours: number) => mock.sql(`insert into public.backup_log (finished_at, ok, file_name, size_bytes, sha256, tables_count, rows_count, kept, restore_tested)
    values (now() - make_interval(hours => $1), true, 'x-' || $1, 1234567, repeat('a', 64), 60, 5000, 3, true)`, [hours]);
  await run(27);
  await page.reload();
  await expect(card).toContainText('Too old');
  await expect(card).toHaveClass(/error-box/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/backup-late.png`, fullPage: false });
  await run(25);
  await page.reload();
  await expect(card).toHaveAttribute('data-late', 'false');
  await expect(card).toContainText('1.2 MB, tested by restoring it');

  await page.goto('/owner/reports');
  await page.getByRole('link', { name: /Download data/ }).click();
  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Bills: CSV' }).click();
  const text = readFileSync(await (await csv).path(), 'utf8');
  expect(text.split('\r\n')[0]).toContain('Total');
  expect(text.split('\r\n').length).toBeGreaterThan(20);
  const xlsx = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Everything: Excel' }).click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await xlsx).path());
  expect(book.worksheets.length).toBe(12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/exports.png`, fullPage: true });
  expect((await mock.sql(`select 1 from audit_log where action = 'data_exported'`)).length).toBe(13);
});
