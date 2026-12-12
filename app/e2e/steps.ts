// Steps shared by the screen tests.
import { expect, type Page } from '@playwright/test';
import { MANAGER } from './mockSupabase';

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
