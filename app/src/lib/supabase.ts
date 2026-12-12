// Typed Supabase client. URL and publishable key come from the build
// (CRAVE_SUPABASE_URL / CRAVE_SUPABASE_PUBLISHABLE_KEY, see vite.config.ts).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';

export type Db = SupabaseClient<Database>;

export const supabaseConfigured = Boolean(__SUPABASE_URL__ && __SUPABASE_KEY__);

export const supabase: Db = createClient<Database>(
  __SUPABASE_URL__ || 'https://not-configured.invalid',
  __SUPABASE_KEY__ || 'not-configured',
  { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'crave-app-auth' } },
);

type PgError = { message: string; code?: string } | null;

function raise(error: NonNullable<PgError>): never {
  const e = new Error(error.message) as Error & { code?: string };
  e.code = error.code;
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
const SESSION_ENDED = new Set(['Not signed in', 'Session expired, please sign in again']);
let sessionEndedHandler: (() => void) | null = null;
/** AuthProvider registers what to do when the server says the session is over. */
export function onSessionEnded(fn: (() => void) | null) { sessionEndedHandler = fn; }

/** POST to the crave-auth Edge Function; rejects with its error text. */
export async function callAuthFunction<T = Record<string, unknown>>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const res = await supabase.functions.invoke('crave-auth', { body: { action, ...payload } });
  if (!res.error) return res.data as T;
  let message = 'Request failed';
  let status = 0;
  try {
    const ctx = (res.error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      status = ctx.status || 0;
      const body = await ctx.json();
      if (body?.error) message = String(body.error);
    } else if (res.error.message) {
      message = res.error.message;
    }
  } catch { /* keep the generic message */ }
  const err = new Error(message) as Error & { status?: number };
  err.status = status;
  if (status === 401 && SESSION_ENDED.has(message)) sessionEndedHandler?.();
  throw err;
}
