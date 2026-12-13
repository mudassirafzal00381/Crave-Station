// Steps shared by the screen tests.
import { expect, type Page } from '@playwright/test';
import { MANAGER, OWNER, totp } from './mockSupabase';

export async function pinLogin(page: Page, who: { username: string }, pin: string) {
  await page.goto('/login');
  await expect(page.getByTestId('brand-name')).toHaveText('Crave Station');
  await page.getByLabel('Username').fill(who.username);
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function signIn(page: Page, who: { username: string; pin: string }) {
  await pinLogin(page, who, who.pin);
  await expect(page).toHaveURL(/\/tables$/);
}

export const nav = (page: Page, label: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: label, exact: true }).click();

export async function managerApproves(page: Page, confirm: string, pin = MANAGER.pin) {
  const box = page.getByRole('dialog');
  await box.getByLabel(/Manager PIN/).fill(pin);
  await box.getByRole('button', { name: confirm }).click();
}

/** E-mail and password only: the second step is still missing. */
export async function ownerPassword(page: Page, password = OWNER.password) {
  await page.goto('/login');
  await page.getByRole('button', { name: /owner/i }).click();
  await page.getByLabel(/e-?mail/i).fill(OWNER.email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function ownerCode(page: Page, code = totp(OWNER.totp)) {
  await page.getByLabel('Code from the app').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
}

export async function ownerSignIn(page: Page) {
  await ownerPassword(page);
  await ownerCode(page);
  await expect(page).toHaveURL(/\/tables$/);
}

export async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** Takeaway with a deal (750) and fries (250). */
export async function takeawayOrder(page: Page) {
  await nav(page, 'Tables');
  await page.getByRole('button', { name: '+ Takeaway' }).click();
  await page.getByRole('tab', { name: 'Deals' }).click();
  await page.getByRole('button', { name: /Burger Deal/ }).click();
  await page.getByRole('tab', { name: 'Test Burgers' }).click();
  await page.getByRole('button', { name: /Fries/ }).click();
  await expect(page.getByTestId('cart-subtotal')).toHaveText('Rs. 1,000');
  await page.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(page).toHaveURL(/\/tables$/);
}
