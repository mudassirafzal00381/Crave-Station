// Reads that also work without internet: the last answer is kept on the device.
import { loadSnapshot, saveSnapshot } from '../lib/localdb';
import { isNoInternet, isOnline, NoInternetError } from '../lib/net';

export interface Read<T> { value: T; /** When it was asked for: what happened here later is not in it. */ at: number }

export async function read<T>(key: string, fetcher: () => Promise<T>): Promise<Read<T>> {
  if (isOnline()) {
    const at = Date.now();
    try {
      const value = await fetcher();
      await saveSnapshot(key, value, at);
      return { value, at };
    } catch (e) { if (!isNoInternet(e)) throw e; }
  }
  const old = await loadSnapshot<T>(key);
  if (!old) throw new NoInternetError();
  return { value: old.value, at: old.savedAt };
}
export const cached = async <T>(key: string, fetcher: () => Promise<T>): Promise<T> => (await read(key, fetcher)).value;
