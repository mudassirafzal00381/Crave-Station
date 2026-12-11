// Local storage on the device (IndexedDB through Dexie).
// * snapshots: last menu / brand loaded, so screens open while the network is slow.
// * drafts: the cart being built, so a reload or idle logout does not lose it.
// Offline order taking (outbox queue) is Phase "Offline mode", not here.
import Dexie, { type Table } from 'dexie';

export interface Snapshot { key: string; value: unknown; savedAt: number }
export interface Draft { key: string; value: unknown; savedAt: number }

class LocalDb extends Dexie {
  snapshots!: Table<Snapshot, string>;
  drafts!: Table<Draft, string>;
  constructor() {
    super('crave-station-app');
    this.version(1).stores({ snapshots: 'key', drafts: 'key' });
  }
}

export const localDb = new LocalDb();

export async function saveSnapshot(key: string, value: unknown): Promise<void> {
  try { await localDb.snapshots.put({ key, value, savedAt: Date.now() }); } catch { /* storage blocked */ }
}

export async function loadSnapshot<T>(key: string): Promise<T | undefined> {
  try { return (await localDb.snapshots.get(key))?.value as T | undefined; } catch { return undefined; }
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
