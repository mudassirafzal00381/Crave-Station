import { checkPin, cleanStaff, OFFLINE_LOGIN_MS, rememberPin, updateStaff } from './offlineLogin';
import { localDb } from '../lib/localdb';
import type { Profile } from '../data/types';

const ali: Profile = { userId: 'u1', username: 'ali', name: 'ALI', role: 'cashier', active: true, permissions: ['orders'] };
const T = Date.parse('2026-12-13T08:00:00Z');
const HOUR = 3_600_000;

beforeEach(() => localDb.staff.clear());

it('the right PIN works for 24 hours after the server accepted it, then never again', async () => {
  await rememberPin(ali, '4826', T);
  expect(await checkPin('ali', '4826', T + 23 * HOUR)).toEqual(ali);
  // Signing in without internet does not start a new 24 hours.
  await expect(checkPin('ali', '4826', T + OFFLINE_LOGIN_MS)).rejects.toThrow(/last 24 hours/);
  expect(await localDb.staff.count()).toBe(0);
});

it('nobody else, no wrong PIN, and no clock that was turned back', async () => {
  await rememberPin(ali, '4826', T);
  await expect(checkPin('sana', '4826', T)).rejects.toThrow(/last 24 hours/);
  await expect(checkPin('ali', '1111', T)).rejects.toThrow('Wrong username or PIN');
  await expect(checkPin('ali', '4826', T - HOUR)).rejects.toThrow(/last 24 hours/);
});

it('five wrong PINs lock it for five minutes', async () => {
  await rememberPin(ali, '4826', T);
  for (let i = 0; i < 4; i++) await expect(checkPin('ali', '0000', T)).rejects.toThrow('Wrong');
  await expect(checkPin('ali', '0000', T)).rejects.toThrow(/Too many/);
  await expect(checkPin('ali', '4826', T + HOUR / 20)).rejects.toThrow(/Too many/);
  expect(await checkPin('ali', '4826', T + 6 * 60_000)).toEqual(ali);
}, 30_000);

it('the PIN is not on the device, and changed rights are used', async () => {
  await rememberPin(ali, '4826', T);
  expect(JSON.stringify(await localDb.staff.toArray())).not.toContain('4826');
  await updateStaff({ ...ali, active: false });
  await expect(checkPin('ali', '4826', T)).rejects.toThrow(/last 24 hours/);
  await cleanStaff(T + 25 * HOUR);
  expect(await localDb.staff.count()).toBe(0);
});
