// Is there internet, and may this device send? Everything that talks to the
// server reports here (lib/supabase.ts); the screens and the outbox read it.
import { create } from 'zustand';

/** The request never got an answer. The entry may or may not have arrived: send it again with the same key. */
export class NoInternetError extends Error {
  constructor(message = 'No internet connection') { super(message); this.name = 'NoInternetError'; }
}
export const isNoInternet = (e: unknown): boolean => e instanceof NoInternetError || (e instanceof Error && e.message.includes('No internet connection'));

interface NetState {
  /** The server answered the last request. */
  reachable: boolean;
  /** Signed in with the PIN without internet: the server does not know this session yet. */
  needsSignIn: boolean;
}
export const useNet = create<NetState>(() => ({ reachable: typeof navigator === 'undefined' || navigator.onLine !== false, needsSignIn: false }));

/** Reads go to the server and writes are sent at once; otherwise the device works with its own copy. */
export const isOnline = () => { const s = useNet.getState(); return s.reachable && !s.needsSignIn; };
export const useOnline = () => useNet(s => s.reachable && !s.needsSignIn);

export const setReachable = (reachable: boolean) => { if (useNet.getState().reachable !== reachable) useNet.setState({ reachable }); };
export const setNeedsSignIn = (needsSignIn: boolean) => { if (useNet.getState().needsSignIn !== needsSignIn) useNet.setState({ needsSignIn }); };

/** The answer of `work`, or of `fallback` as soon as the server cannot be reached. */
export function unlessOffline<T>(work: Promise<T>, fallback: () => T): Promise<T> {
  let stop = () => {};
  const gone = new Promise<T>(resolve => {
    stop = useNet.subscribe(s => { if (!s.reachable) resolve(fallback()); });
    if (!useNet.getState().reachable) resolve(fallback());
  });
  return Promise.race([work, gone]).finally(stop);
}
