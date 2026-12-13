// The owner app at phone width (380 px), on five weeks of made-up trading.
// SHOTS=<folder> keeps pictures of the screens.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import ExcelJS from 'exceljs';
import { MANUAL_CHECK } from '../db/manualCheck';
import { CASHIER, KITCHEN, MANAGER, MockSupabase, OWNER } from './mockSupabase';
import { ownerCode, signIn } from './steps';

test.use({ viewport: { width: 380, height: 800 }, hasTouch: true, acceptDownloads: true });
test.setTimeout(180_000);

async function ownerApp(page: Page) {
  await page.goto('/owner');
  await expect(page).toHaveURL(/\/owner\/login$/);
  await page.getByLabel(/e-?mail/i).fill(OWNER.email);
  await page.getByLabel(/password/i).fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await ownerCode(page);
  await expect(page).toHaveURL(/\/owner$/);
  await expect(page.getByTestId('live')).toHaveText('Live');
}
const shot = (page: Page, name: string, fullPage = true) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage }) : undefined);
const rs = (n: unknown) => `Rs. ${Number(n).toLocaleString('en-US', Number(n) % 1 ? { minimumFractionDigits: 2 } : {})}`.replace('Rs. -', '-Rs. ');

/** Nothing sticks out sideways and everything to tap is large enough. */
async function fitsPhone(page: Page, where: string) {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push(`page is ${document.documentElement.scrollWidth}px wide`);
    for (const e of document.querySelectorAll<HTMLElement>('.owner *')) {
      const r = e.getBoundingClientRect();
      if (!r.width || e.closest('.report-table')) continue;
      if (r.right > innerWidth + 1 || r.left < -1) out.push(`${e.tagName}.${e.className} ${Math.round(r.left)}–${Math.round(r.right)}`);
      if (e.matches('a, button, summary, input') && r.height < 43.5) out.push(`${e.textContent?.slice(0, 30)} is only ${Math.round(r.height)}px high`);
    }
    return out;
  });
  expect(bad, where).toEqual([]);
}

test('dashboard: same numbers as the manual SQL, for every date filter, at phone width', async ({ page }) => {
  const mock = await MockSupabase.start(page, { months: true });
  await ownerApp(page);
  const check = async () => {
    const box = page.locator('[data-testid=dashboard]:not(.stale)');
    const [from, to] = [await box.getAttribute('data-from'), await box.getAttribute('data-to')];
    const [m] = await mock.sql(MANUAL_CHECK, [from, to]);
    for (const [id, v] of [['sales', m!.sales], ['average', m!.average], ['profit', m!.profit], ['expenses', m!.expenses], ['drawer', m!.drawer_cash], ['online', m!.online]] as const) {
      await expect(page.getByTestId(id), `${id} ${from}`).toHaveText(rs(v));
    }
    await expect(page.getByTestId('orders')).toHaveText(String(m!.orders));
    await fitsPhone(page, `${from} to ${to}`);
    return [from!, to!] as const;
  };
  const [today, same] = await check();
  expect(today).toBe(same);
  await shot(page, 'today');
  await shot(page, 'today-top', false);
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page.getByTestId('dashboard')).not.toHaveClass(/stale/);
  expect(new Date((await check())[0] + 'T00:00Z').getUTCDay()).toBe(1);
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.getByTestId('dashboard')).toHaveAttribute('data-from', today.slice(0, 8) + '01');
  await check();
  await shot(page, 'month');
  const before = new Date(Date.parse(today + 'T00:00Z') - 20 * 864e5).toISOString().slice(0, 10);
  await page.getByRole('button', { name: 'Custom', exact: true }).click();
  await page.getByLabel('From', { exact: true }).fill(before);
  await page.getByLabel('To', { exact: true }).fill(before);
  await expect(page.getByTestId('dashboard')).toHaveAttribute('data-to', before);
  await check();

  // A bar tells its exact value.
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  const bar = page.getByRole('region', { name: 'Sales by day' }).locator('.chart-col').last();
  await bar.click();
  await expect(page.getByRole('region', { name: 'Sales by day' }).getByRole('status')).toContainText(await page.getByTestId('sales').innerText());
  await fitsPhone(page, 'tooltip');
  await page.setViewportSize({ width: 320, height: 640 });
  await fitsPhone(page, '320 px');
});

test('a bill and an expense at the till appear by themselves', async ({ page }) => {
  const mock = await MockSupabase.start(page, { months: true });
  await ownerApp(page);
  const before = await page.getByTestId('sales').innerText();
  const loads: number[] = [];
  page.on('request', r => { if (r.url().endsWith('/rpc/owner_dashboard') && r.method() === 'POST') loads.push(Date.now()); });

  const start = Date.now();
  const [s] = await mock.sql<{ by: string }>("select p.username as by from cash_sessions c join profiles p on p.user_id = c.opened_by where c.status = 'open'");
  const order = await mock.as<{ id: string } | string>(s!.by, 'create_order', { p_key: crypto.randomUUID(), p_order: { order_type: 'Takeaway', lines: [{ itemId: 9201, name: 'x', qty: 2, price: 550 }] }, p_device: 'Counter PC' });
  const [o] = await mock.sql<{ id: string }>('select id from orders order by created_at desc limit 1');
  expect(order).toBeTruthy();
  await mock.as(s!.by, 'create_bill', { p_key: crypto.randomUUID(), p_bill: { order_ids: [o!.id] }, p_payments: null, p_device: 'Counter PC' });
  const after = Number(before.replace(/[^\d]/g, '')) + 1100;
  await expect(page.getByTestId('sales')).toHaveText(`Rs. ${after.toLocaleString('en-US')}`, { timeout: 5000 });
  expect(Date.now() - start).toBeLessThan(5000);   // the clock only asks once a minute
  expect(loads.length).toBeGreaterThan(0);

  const expenses = await page.getByTestId('expenses').innerText();
  await mock.as(s!.by, 'add_cash_movement', { p_key: crypto.randomUUID(), p_movement: { kind: 'expense', amount: 250, category: 'Gas', reason: 'Cylinder' }, p_device: 'Counter PC' });
  await expect(page.getByTestId('expenses')).not.toHaveText(expenses, { timeout: 5000 });
  await expect(page.getByRole('region', { name: 'Staff activity' }).getByRole('listitem').first()).toContainText(/expense|cash/);
});

test('alerts: the owner marks one as seen', async ({ page }) => {
  await MockSupabase.start(page, { months: true });
  await ownerApp(page);
  const fresh = page.getByTestId('alert').filter({ has: page.getByRole('button', { name: 'Mark as seen' }) });
  const n = await fresh.count();
  expect(n).toBeGreaterThan(0);
  await fresh.first().getByRole('button').click();
  await expect(fresh).toHaveCount(n - 1);
});

test('every report shows, fits a phone, and gives a PDF and an Excel file that open', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await MockSupabase.start(page, { months: true });
  await ownerApp(page);
  await page.getByRole('link', { name: 'Reports' }).click();
  await fitsPhone(page, 'list');
  await shot(page, 'reports');
  const names = await page.getByRole('navigation', { name: 'Reports' }).getByRole('link').evaluateAll(a => a.map(x => (x as HTMLAnchorElement).pathname.split('/').pop()!));
  expect(names.pop()).toBe('data');   // the files with plain data: security.spec.ts
  expect(names).toHaveLength(14);
  for (const name of names) {
    await page.locator(`a[href="/owner/reports/${name}"]`).click();
    await expect(page.locator(`[data-report=${name}]`)).toBeVisible();
    await fitsPhone(page, name);
    await shot(page, `report-${name}`, false);
    const save = async (button: string) => {
      const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
      return { file: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
    };
    const pdf = await save('Save PDF');
    expect(pdf.file).toMatch(/^Crave Station - .*\.pdf$/);
    expect((await PDFDocument.load(pdf.bytes)).getPageCount()).toBeGreaterThan(0);
    const xlsx = await save('Save Excel');
    expect(xlsx.file).toMatch(/\.xlsx$/);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(xlsx.bytes as unknown as ArrayBuffer);
    expect(book.worksheets[0]!.getCell('A1').value).toBe('Crave Station');
    await page.getByRole('link', { name: 'All reports' }).click();
  }
  expect(errors).toEqual([]);
});

test('only owner and manager get in; a manager has no say over alerts', async ({ page }) => {
  await MockSupabase.start(page, { months: true });
  await signIn(page, CASHIER);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Dashboard' })).toHaveCount(0);
  await page.evaluate(() => { history.pushState({}, '', '/owner'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page).not.toHaveURL(/\/owner/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, MANAGER);
  await page.goto('/owner/login');
  await expect(page).toHaveURL(/\/owner$/);
  await expect(page.getByTestId('sales')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark as seen' })).toHaveCount(0);
  expect(KITCHEN.username).toBeTruthy();
});

test('it can be installed as an app of its own', async ({ page }) => {
  await MockSupabase.start(page, { months: true });
  await ownerApp(page);
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  expect(href).toBe('/owner.webmanifest');
  const m = await page.evaluate(async h => (await fetch(h)).json(), href!);
  expect(m).toMatchObject({ id: '/owner', start_url: '/owner', scope: '/owner', display: 'standalone' });
});
