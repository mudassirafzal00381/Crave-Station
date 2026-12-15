// The UI rules of CLAUDE.md on every screen at the five sizes of the shop:
// nothing scrolls sideways or is cut off, the window itself never scrolls,
// buttons are at least 48 x 48 and text is at least 16 px.
// SHOTS=<folder> keeps a picture of every screen.
import { expect, test, type Page } from '@playwright/test';
import { CASHIER, KITCHEN, MockSupabase } from './mockSupabase';
import { ownerPassword, ownerSignIn, ownerTwoStep, pinLogin, signIn } from './steps';

const SIZES = [[1366, 768], [1920, 1080], [1024, 768], [768, 1024], [380, 800]] as const;
const SHOTS = process.env.SHOTS;

/** What breaks a rule on the screen as it is now. */
const problems = (page: Page) => page.evaluate(() => {
  const d = document.documentElement, w = d.clientWidth, out: string[] = [];
  const name = (e: Element) => `${e.tagName.toLowerCase()}${typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).join('.') : ''} "${(e.textContent ?? '').trim().slice(0, 25)}"`;
  if (d.scrollWidth > w) out.push(`the page is ${d.scrollWidth - w} px too wide`);
  if (d.scrollHeight > innerHeight || document.body.scrollHeight > innerHeight) out.push(`the window scrolls down by ${d.scrollHeight - innerHeight} px`);
  for (const e of document.querySelectorAll<HTMLElement>('body *')) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === 'hidden' || e.closest('svg, iframe, .sr-only, .chart, [aria-hidden="true"]')) continue;
    // The row of menu groups on a phone is the one thing that may go sideways.
    const inRail = !!e.closest('.rail') && w < 900;
    if (e.clientWidth && e.scrollWidth > e.clientWidth + 1 && s.overflowX !== 'visible' && !inRail && !e.matches('input, select, textarea')) out.push(`too wide inside: ${name(e)} ${e.scrollWidth} > ${e.clientWidth}`);
    if ((r.right > w + 1 || r.left < -1) && !inRail) out.push(`outside the screen: ${name(e)} ${Math.round(r.left)}–${Math.round(r.right)}`);
    if (e.matches('button, a, select, summary, input:not([type=checkbox], [type=radio], [type=file])')) {
      if (r.height < 47.5 || r.width < 47.5) out.push(`small to tap: ${name(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      if (e.matches('button') && e.scrollHeight > e.clientHeight + 2) out.push(`text cut off: ${name(e)} ${e.scrollHeight} > ${e.clientHeight}`);
    }
    if ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(s.fontSize) < 15.9) out.push(`small text: ${name(e)} ${s.fontSize}`);
  }
  return [...new Set(out)].slice(0, 8);
});

async function check(page: Page, screen: string, found: string[]) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
    for (const p of await problems(page)) found.push(`${screen} ${width}x${height}: ${p}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${screen.replace(/\W+/g, '-')}-${width}.png` });
  }
}

/** Opens a page inside the running app, without loading it again. */
const open = async (page: Page, path: string) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }, path);
  await expect(page.locator('.skeleton, .spinner')).toHaveCount(0);
  await page.waitForTimeout(400);
};
async function scan(page: Page, role: string, paths: string[]) {
  const found: string[] = [];
  for (const path of paths) { await open(page, path); await check(page, `${role} ${path}`, found); }
  expect(found).toEqual([]);
}

test('the sign-in page never scrolls, with the logo on it', async ({ page }) => {
  const mock = await MockSupabase.start(page);
  const found: string[] = [];
  // Also small laptops and phones with the bars of the browser.
  const low = [...SIZES, [1280, 600], [800, 600], [1024, 560], [380, 640], [360, 600]] as const;
  const fits = async (screen: string) => {
    for (const [width, height] of low) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(120);
      for (const p of await problems(page)) found.push(`${screen} ${width}x${height}: ${p}`);
      const over = await page.locator('.login-wrap').evaluate(e => e.scrollHeight - e.clientHeight);
      if (over > 0) found.push(`${screen} ${width}x${height}: scrolls by ${over} px`);
      if (!await page.locator('.login-brand img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0 && i.getBoundingClientRect().height >= 40)) found.push(`${screen} ${width}x${height}: no logo`);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/login-${screen}-${width}x${height}.png` });
    }
  };
  await page.goto('/login');
  await fits('staff');
  await page.getByLabel('Username').fill('ali');
  for (const d of '0000') await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Wrong username or PIN');
  await fits('staff wrong PIN');
  await page.getByRole('button', { name: 'Owner' }).click();
  await fits('owner');
  await ownerTwoStep(mock);
  await ownerPassword(page);
  await expect(page.getByTestId('two-step')).toBeVisible();
  await fits('code');
  mock.needsSetup = true;
  await page.evaluate(() => localStorage.clear());
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'First-time setup' })).toBeVisible();
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    const over = await page.locator('.login-wrap').evaluate(e => e.scrollHeight - e.clientHeight);
    if (over > 0) found.push(`setup ${width}x${height}: scrolls by ${over} px`);
    for (const p of await problems(page)) found.push(`setup ${width}x${height}: ${p}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/login-setup-${width}x${height}.png` });
  }
  expect(found).toEqual([]);
});

test('the screens of the cashier fit every size', async ({ page }) => {
  test.setTimeout(240_000);
  await MockSupabase.start(page, { demo: true });
  await signIn(page, CASHIER);
  await scan(page, 'cashier', ['/pos', '/bills', '/shift', '/losses', '/sync']);
  await open(page, '/bills');
  await page.getByTestId('bill-row').getByRole('link').first().click();
  const found: string[] = [];
  await expect(page.getByTestId('bill-total')).toBeVisible();
  await check(page, 'cashier one bill', found);
  expect(found).toEqual([]);
});

test('tables have a window, takeaway and delivery have their own with what was ordered', async ({ page }) => {
  await MockSupabase.start(page, { demo: true });
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, CASHIER);
  const found: string[] = [];
  const box = page.getByRole('dialog');
  await page.getByRole('button', { name: /^Takeaway & Delivery/ }).click();
  await expect(box.getByRole('region', { name: 'Takeaway orders' }).getByTestId('open-order').first()).toContainText(/Takeaway #\d+.*Rs.*\d× /s);
  await expect(box.getByRole('region', { name: 'Delivery orders' }).getByTestId('open-order').first()).toContainText(/Delivery #\d+.*Phone: 0300.*Address: .*\d× /s);
  await expect(box.getByRole('button', { name: /^Table / })).toHaveCount(0);
  await check(page, 'takeaway and delivery', found);
  // On a phone one tap brings the deliveries into view.
  await page.setViewportSize({ width: 380, height: 800 });
  await box.getByRole('button', { name: /^Show Delivery/ }).click();
  await expect(box.getByRole('heading', { name: /^Delivery/ })).toBeInViewport();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Dine-in' }).click();
  await expect(box.getByRole('button', { name: /^Table 3, occupied/ })).toBeVisible();
  await expect(box.getByTestId('open-order')).toHaveCount(0);
  await check(page, 'tables', found);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Delivery', exact: true }).click();
  await page.getByLabel('Search menu').fill('Zinger Burger');
  await page.locator('.menu-tile:enabled').first().click();
  await page.keyboard.press('F8');
  await expect(box.getByLabel('Address')).toBeVisible();
  await check(page, 'delivery customer', found);
  expect(found).toEqual([]);
});

test('the kitchen screen fits every size', async ({ page }) => {
  test.setTimeout(240_000);
  await MockSupabase.start(page, { demo: true });
  await pinLogin(page, KITCHEN, KITCHEN.pin);
  await expect(page).toHaveURL(/\/kitchen$/);
  await scan(page, 'kitchen', ['/kitchen', '/kitchen/tickets']);
});

test('the screens of the owner fit every size', async ({ page }) => {
  test.setTimeout(400_000);
  await MockSupabase.start(page, { demo: true });
  await ownerSignIn(page);
  await scan(page, 'owner', ['/reports', '/menu', '/stock', '/stock/purchases', '/stock/stocktake', '/losses', '/staff', '/staff/employees', '/staff/attendance', '/staff/permissions',
    '/shift/summary', '/settings', '/security', '/owner', '/owner/reports', '/owner/data', '/owner/security']);
});

test('every window of the order screen fits every size, with the buttons in view', async ({ page }) => {
  test.setTimeout(240_000);
  await MockSupabase.start(page, { menuOnSale: true });
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, CASHIER);
  const found: string[] = [];
  const box = page.getByRole('dialog');
  const step = async (screen: string, buttons: string[]) => {
    await check(page, `pos ${screen}`, found);
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      for (const b of buttons) await expect(page.getByRole('button', { name: b, exact: true }).last(), `${b} on ${screen} at ${width}`).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 1366, height: 768 });
  };
  for (const b of ['Zinger Burger', 'Tower Burger', 'Grilled Burger', 'Pizza Burger', 'Chicken Burger', 'Beef Burger']) {
    await page.getByLabel('Search menu').fill(b);
    const tile = page.locator('.menu-tile:enabled').first();
    if (await tile.count()) await tile.click();
  }
  await page.getByLabel('Search menu').fill('');
  await step('with an order', ['Send to kitchen', 'Pay']);

  await page.getByRole('tab', { name: 'Pizzas', exact: true }).click();
  await page.getByRole('button', { name: /Chicken Tikka Pizza/ }).click();
  await step('pizza window', []);
  await box.getByRole('button', { name: /^Large/ }).click();
  await page.getByRole('tab', { name: 'Deals' }).click();
  await page.getByRole('button', { name: /^Deal 22/ }).click();
  await step('deal window', []);
  await page.keyboard.press('Escape');
  await page.keyboard.press('F4');
  await box.getByRole('button', { name: '% Discount' }).click();
  await box.getByLabel(/^Discount/).fill('10');
  await box.getByRole('button', { name: 'Pay a part' }).click();
  await box.getByLabel(/^Paid now/).fill('100');
  await step('pay window', ['Confirm part ✓']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('F3');
  await step('tables', []);
  await page.keyboard.press('Escape');
  await page.keyboard.press('F8');
  await expect(page.getByTestId('last-done')).toBeVisible();
  await page.keyboard.press('F9');
  await step('kitchen', []);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '? Keys' }).click();
  await step('keys', []);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /More$/ }).click();
  await step('more', ['Sign out']);
  await page.keyboard.press('Escape');
  // The order as a sheet from below.
  await page.setViewportSize({ width: 380, height: 800 });
  await page.getByRole('button', { name: /^Open the order/ }).click();
  for (const p of await problems(page)) found.push(`sheet 380: ${p}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pos-sheet-380.png` });
  expect(found).toEqual([]);
});

