// Typed Supabase client. URL and publishable key come from the build
// (CRAVE_SUPABASE_URL / CRAVE_SUPABASE_PUBLISHABLE_KEY, see vite.config.ts).
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { isNoInternet, isOnline, NoInternetError, setReachable, unlessOffline, useNet } from './net';

export type Db = SupabaseClient<Database>;

export const supabaseConfigured = Boolean(__SUPABASE_URL__ && __SUPABASE_KEY__);

const URL_BASE = __SUPABASE_URL__ || 'https://not-configured.invalid';
const KEY = __SUPABASE_KEY__ || 'not-configured';
const STORAGE_KEY = 'crave-app-auth';

// A gateway that answers for a server that does not: the same as no internet.
const NO_SERVER = new Set([408, 502, 503, 504, 520, 521, 522, 523, 524]);
/** The cashier waits for this one; without an answer the entry stays on the device. */
const SEND_MS = 8_000, READ_MS = 20_000;
/** While there is no internet: is it back? */
const PROBE_MS = 5_000;

/** Every request of the app. No answer = NoInternetError, and the device works with its own copy. */
async function netFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  // Sign-in and the probe always try; data waits until one of them got through.
  if (url.includes('/rest/v1/') && !isOnline()) throw new NoInternetError();
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), !useNet.getState().reachable ? PROBE_MS : url.includes('/rpc/sync_push') ? SEND_MS : READ_MS);
  const outer = init?.signal;
  outer?.addEventListener('abort', () => stop.abort(), { once: true });
  try {
    const res = await fetch(input, { ...init, signal: stop.signal });
    if (NO_SERVER.has(res.status)) throw new NoInternetError();
    setReachable(true);
    return res;
  } catch (e) {
    if (outer?.aborted) throw e;
    setReachable(false);
    throw new NoInternetError();
  } finally { clearTimeout(timer); }
}

/** Asks the server for a sign of life. */
export async function probe(): Promise<boolean> {
  if (navigator.onLine === false) { setReachable(false); return false; }
  try { await netFetch(`${URL_BASE}/auth/v1/health`, { headers: { apikey: KEY } }); return true; } catch { return false; }
}

export const supabase: Db = createClient<Database>(URL_BASE, KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: STORAGE_KEY }, global: { fetch: netFetch },
});

/** The session as it is kept on this device, also when its token has run out. */
export function storedSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Session | null;
    return s?.user?.id ? s : null;
  } catch { return null; }
}
/** Without internet Supabase cannot be told; the session is simply forgotten here. */
export const forgetSession = () => { try { localStorage.removeItem(STORAGE_KEY); } catch { /* storage blocked */ } };

/** The number of the session inside an access token. */
function sessionId(s: Session | null): string {
  try { return String((JSON.parse(atob(s!.access_token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { session_id?: string }).session_id ?? ''); } catch { return ''; }
}
const FULL_KEY = 'crave-full-session';
/** Remembers on this device that a session has passed every step, for a start without internet. */
export const fullSession = {
  remember: (s: Session) => { try { localStorage.setItem(FULL_KEY, sessionId(s)); } catch { /* storage blocked */ } },
  is: (s: Session) => { try { const id = sessionId(s); return id !== '' && localStorage.getItem(FULL_KEY) === id; } catch { return false; } },
  forget: () => { try { localStorage.removeItem(FULL_KEY); } catch { /* storage blocked */ } },
};

// Supabase first renews an old token, and without internet it keeps trying for
// half a minute. Nobody waits for that: the device goes on with what it has.
const getSession = supabase.auth.getSession.bind(supabase.auth);
supabase.auth.getSession = (async () => {
  const stored = () => ({ data: { session: storedSession() }, error: null });
  if (!useNet.getState().reachable) return stored();
  return unlessOffline<Awaited<ReturnType<typeof getSession>>>(getSession(), stored as () => Awaited<ReturnType<typeof getSession>>);
}) as typeof supabase.auth.getSession;

type PgError = { message: string; code?: string } | null;

/** What the database says (0027) when the session was ended elsewhere, or the code is missing. */
const SESSION_REFUSED = ['You were signed out', 'The code from your authenticator app is needed'];
export const isSessionRefused = (e: unknown) => e instanceof Error && SESSION_REFUSED.some(t => e.message.startsWith(t));

function raise(error: NonNullable<PgError>): never {
  if (error.message.includes('No internet connection')) throw new NoInternetError();
  const e = new Error(error.message) as Error & { code?: string };
  e.code = error.code;
  if (e.message.startsWith(SESSION_REFUSED[0]!)) sessionEndedHandler?.('remote');
  throw e;
}

/** Throws the PostgREST error so React Query shows it; returns the data. */
export function check<R extends { data: unknown; error: PgError }>(res: R): NonNullable<R['data']> {
  if (res.error) raise(res.error);
  if (res.data === null || res.data === undefined) throw new Error('No data returned');
  return res.data as NonNullable<R['data']>;
}

/** Like check(), for maybeSingle(): no row is null, not an error. */
export function checkMaybe<R extends { data: unknown; error: PgError }>(res: R): R['data'] | null {
  if (res.error) raise(res.error);
  return res.data ?? null;
}

// The exact 401 texts crave-auth uses for an ended session. Other 401s (wrong
// PIN, wrong current password) must not sign the user out.
const SESSION_ENDED = new Set(['Not signed in', 'Session expired, please sign in again', 'You were signed out. Please sign in again.']);
let sessionEndedHandler: ((reason: 'expired' | 'remote') => void) | null = null;
/** AuthProvider registers what to do when the server says the session is over. */
export function onSessionEnded(fn: typeof sessionEndedHandler) { sessionEndedHandler = fn; }

/** POST to the crave-auth Edge Function; rejects with its error text. */
export async function callAuthFunction<T = Record<string, unknown>>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const res = await supabase.functions.invoke('crave-auth', { body: { action, ...payload } });
  if (!res.error) return res.data as T;
  let message = 'Request failed';
  let status = 0;
  try {
    const ctx = (res.error as { context?: Response | Error }).context;
    if (ctx instanceof Error) throw ctx; // no answer at all
    if (ctx && 'json' in ctx && typeof ctx.json === 'function') {
      status = ctx.status || 0;
      const body = await ctx.json();
      if (body?.error) message = String(body.error);
    } else if (res.error.message) {
      message = res.error.message;
    }
  } catch (e) { if (isNoInternet(e)) throw new NoInternetError(); /* otherwise keep the generic message */ }
  const err = new Error(message) as Error & { status?: number };
  err.status = status;
  if (status === 401 && SESSION_ENDED.has(message)) sessionEndedHandler?.('expired');
  throw err;
}
