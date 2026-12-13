// What this device keeps itself (IndexedDB through Dexie). It survives a closed
// tab, a crash and a restart.
// * snapshots: the last menu, tables, open orders, settings … that were loaded.
// * drafts: the order being built.
// * outbox: every order, bill, payment, expense and shift made here (data/outbox.ts).
// * device: the number and series of this device and its counters.
// * staff: who signed in here with a PIN, for signing in without internet (auth/offlineLogin.ts).
import Dexie, { type Table } from 'dexie';
import type { Entry } from '../data/outbox';
import type { Profile } from '../data/types';

export interface Snapshot { key: string; value: unknown; /** When it was asked for. */ savedAt: number }
export interface Draft { key: string; value: unknown; savedAt: number }
export interface DeviceRow {
  key: 'me';
  id: string;
  /** A, B, … given by the server at the first sign-in; null until then. */
  series: string | null;
  lastBillNo: number;
  lastOrderMs: number;
  /** Order numbers for the kitchen while there is no internet, from 1 every day. */
  paperDay: string;
  paperNo: number;
  /** Server clock minus the clock of this device. */
  clockOffset: number;
}
export interface StaffRow {
  userId: string; username: string; profile: Profile;
  /** Last sign-in with the PIN that the server checked; null = signed in some other way. */
  pinAt: number | null; salt: string; hash: string;
  wrong: number; lockedUntil: number;
}

class LocalDb extends Dexie {
  snapshots!: Table<Snapshot, string>;
  drafts!: Table<Draft, string>;
  outbox!: Table<Entry, number>;
  device!: Table<DeviceRow, string>;
  staff!: Table<StaffRow, string>;
  constructor() {
    // 'strict': written to the disk before the bill counts as made, so a power cut loses nothing.
    super('crave-station-app', { chromeTransactionDurability: 'strict' });
    this.version(1).stores({ snapshots: 'key', drafts: 'key' });
    this.version(2).stores({ snapshots: 'key', drafts: 'key', outbox: '++seq, &key, status', device: 'key', staff: 'userId, username' });
  }
}

export const localDb = new LocalDb();

export async function saveSnapshot(key: string, value: unknown, savedAt = Date.now()): Promise<void> {
  try { await localDb.snapshots.put({ key, value, savedAt }); } catch { /* storage blocked */ }
}

export async function loadSnapshot<T>(key: string): Promise<{ value: T; savedAt: number } | undefined> {
  try { return (await localDb.snapshots.get(key)) as { value: T; savedAt: number } | undefined; } catch { return undefined; }
}

export async function saveDraft(key: string, value: unknown): Promise<void> {
  try { await localDb.drafts.put({ key, value, savedAt: Date.now() }); } catch { /* storage blocked */ }
}

export async function loadDraft<T>(key: string): Promise<T | undefined> {
  try { return (await localDb.drafts.get(key))?.value as T | undefined; } catch { return undefined; }
}

export async function clearDraft(key: string): Promise<void> {
  try { await localDb.drafts.delete(key); } catch { /* ignore */ }
}
