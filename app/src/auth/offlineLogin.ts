// Signing in without internet: only with a PIN, only on a device where the
// server checked that PIN within the last 24 hours. The PIN itself is never
// stored: a slow salted hash is, and it is deleted after the 24 hours.
// What such a session makes waits on this device until the server has checked
// the PIN again (AuthProvider).
import { localDb } from '../lib/localdb';
import type { Profile } from '../data/types';

export const OFFLINE_LOGIN_MS = 24 * 3_600_000;
const ITERATIONS = 600_000;
const MAX_WRONG = 5, LOCK_MS = 5 * 60_000;
const SESSION = 'crave-offline-user';

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
async function hashPin(pin: string, salt: string, userId: string): Promise<string> {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', text.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: text.encode(`${salt}:${userId}`) }, key, 256)));
}

/** The server has just accepted this PIN. */
export async function rememberPin(profile: Profile, pin: string, now = Date.now()): Promise<void> {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  await localDb.staff.put({ userId: profile.userId, username: profile.username, profile, pinAt: now, salt, hash: await hashPin(pin, salt, profile.userId), wrong: 0, lockedUntil: 0 });
}
/** New rights or a new name; keeps the time of the last sign-in. */
export const updateStaff = (profile: Profile) => localDb.staff.update(profile.userId, { profile, username: profile.username });

/** This person needs a code from now on: no sign-in without internet any more. */
export const forgetStaff = (userId: string) => localDb.staff.delete(userId);

/** Deletes what is older than 24 hours, or from a future that a changed clock has made. */
export async function cleanStaff(now = Date.now()): Promise<void> {
  await localDb.staff.filter(s => !fresh(s.pinAt, now)).delete();
}
const fresh = (at: number | null, now: number) => at != null && at <= now + 60_000 && now - at < OFFLINE_LOGIN_MS;

const NOT_HERE = 'No internet connection. Without internet only staff can sign in who used this device with their PIN in the last 24 hours.';
const LOCKED = 'Too many wrong PINs. Wait 5 minutes and try again.';

export async function checkPin(username: string, pin: string, now = Date.now()): Promise<Profile> {
  await cleanStaff(now);
  const s = await localDb.staff.where('username').equals(username).first();
  if (!s || !s.profile.active) throw new Error(NOT_HERE);
  if (s.lockedUntil > now) throw new Error(LOCKED);
  if (await hashPin(pin, s.salt, s.userId) !== s.hash) {
    const wrong = s.wrong + 1, locked = wrong >= MAX_WRONG;
    await localDb.staff.update(s.userId, { wrong: locked ? 0 : wrong, lockedUntil: locked ? now + LOCK_MS : 0 });
    throw new Error(locked ? LOCKED : 'Wrong username or PIN');
  }
  await localDb.staff.update(s.userId, { wrong: 0, lockedUntil: 0 });
  return s.profile;
}

// A session without internet lives as long as the tab, also through a reload.
export const offlineSession = {
  get(): Profile | null {
    try { return JSON.parse(sessionStorage.getItem(SESSION) ?? 'null') as Profile | null; } catch { return null; }
  },
  set(p: Profile | null) {
    try { if (p) sessionStorage.setItem(SESSION, JSON.stringify(p)); else sessionStorage.removeItem(SESSION); } catch { /* storage blocked */ }
  },
};
