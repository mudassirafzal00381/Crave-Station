// Steps shared by the screen tests.
import { expect, type Page } from '@playwright/test';
import { MANAGER, OWNER, totp, type MockSupabase } from './mockSupabase';

export async function pinLogin(page: Page, who: { username: string }, pin: string) {
  await page.goto('/login');
  await expect(page.getByTestId('brand-name')).toContainText('Crave Station');
  await page.getByLabel('Username').fill(who.username);
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function signIn(page: Page, who: { username: string; pin: string }) {
  await pinLogin(page, who, who.pin);
  await expect(page).toHaveURL(/\/pos$/);
}

/** Another screen, through the More panel. */
export async function nav(page: Page, label: string) {
  await page.getByRole('button', { name: /^☰ More/ }).click();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: new RegExp(`^${label}`) }).click();
}

/** The names of the screens this person gets. */
export async function screens(page: Page): Promise<string[]> {
  await page.getByRole('button', { name: /^☰ More/ }).click();
  const names = await page.getByRole('navigation', { name: 'Main' }).getByRole('link').allTextContents();
  await page.keyboard.press('Escape');
  return names;
}

/** What came out of the printers, as text. */
export const papers = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('e2e-prints') ?? '[]') as string[]);

export async function managerApproves(page: Page, confirm: string, pin = MANAGER.pin) {
  const box = page.getByRole('dialog');
  await box.getByLabel(/Manager PIN/).fill(pin);
  await box.getByRole('button', { name: confirm }).click();
}

/** As if the owner had switched on two-step sign-in. */
export const ownerTwoStep = (mock: MockSupabase) => mock.sql(`insert into auth.mfa_factors (id, user_id, friendly_name, status, secret)
  select gen_random_uuid(), user_id, 'phone', 'verified', $1 from public.profiles where role = 'owner'`, [OWNER.totp]);

/** Username and password of the owner. */
export async function ownerPassword(page: Page, password = OWNER.password) {
  await page.goto('/login');
  await page.getByRole('button', { name: /owner/i }).click();
  await page.getByLabel('Username').fill(OWNER.username);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function ownerCode(page: Page, code = totp(OWNER.totp)) {
  await page.getByLabel('Code from the app').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
}

export async function ownerSignIn(page: Page) {
  await ownerPassword(page);
  await expect(page).toHaveURL(/\/pos$/);
}

export async function signOut(page: Page) {
  const more = page.getByRole('button', { name: /^☰ More/ });
  if (await more.count()) {
    await more.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Sign out', exact: true }).click();
  } else await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** A group of the menu. */
export const group = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
/** A tap on an item or deal. */
export const tap = (page: Page, name: string | RegExp) => page.locator('.menu-grid').getByRole('button', { name }).first().click();

export async function send(page: Page) {
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page.getByTestId('last-done')).toContainText('Sent');
}

/** Opens a table, or an open takeaway or delivery order, from its window. */
export async function table(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name: /^Table /.test(String(name)) ? /^Tables/ : /^Takeaway & Delivery/ }).click();
  await page.getByRole('dialog').getByRole('button', { name }).click();
}

export const openPay = (page: Page) => page.getByRole('button', { name: 'Pay', exact: true }).click();
export const confirm = (page: Page) => page.getByRole('button', { name: 'Confirm ✓' }).click();
export const paid = (page: Page) => expect(page.getByTestId('last-done')).toContainText('Paid');
export async function discount(page: Page, rupees: string, reason: string) {
  await page.getByRole('button', { name: '% Discount' }).click();
  await page.getByLabel('Discount (Rs.)').fill(rupees);
  await page.getByLabel('Reason').selectOption(reason);
}

/** Pays the order on the screen (or the one just sent) in cash, exact. */
export async function payCash(page: Page) {
  await openPay(page);
  await confirm(page);
  await paid(page);
}

/** Takeaway with a deal (750) and fries (250). */
export async function takeawayOrder(page: Page) {
  if (!/\/pos$/.test(page.url())) await nav(page, 'Order screen');
  await group(page, 'Deals');
  await tap(page, /Burger Deal/);
  await group(page, 'Test Burgers');
  await tap(page, /Fries/);
  await expect(page.getByTestId('cart-subtotal')).toHaveText('Rs. 1,000');
  await send(page);
}
