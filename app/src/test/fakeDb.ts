// Minimal fake of the supabase-js query builder: records every call and
// answers from a handler, so data-layer writes can be checked exactly.
import type { Db } from '../lib/supabase';

export interface Call {
  table: string;
  op: 'select' | 'insert' | 'update' | 'upsert' | 'rpc';
  payload?: unknown;
  filters: [string, string, unknown][];
  single?: 'single' | 'maybe';
}

export type Answer = { data: unknown; error: { message: string; code?: string } | null };
export type Handler = (c: Call) => Answer | undefined;

export function fakeDb(handler: Handler): { db: Db; calls: Call[] } {
  const calls: Call[] = [];
  const builder = (table: string) => {
    const call: Call = { table, op: 'select', filters: [] };
    let recorded = false;
    const run = (): Answer => {
      if (!recorded) { calls.push(call); recorded = true; }
      const a = handler(call);
      if (a) return a;
      if (call.single === 'maybe') return { data: null, error: null };
      if (call.single === 'single') return { data: {}, error: null };
      return { data: [], error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (p: unknown) => { call.op = 'insert'; call.payload = p; return b; },
      update: (p: unknown) => { call.op = 'update'; call.payload = p; return b; },
      upsert: (p: unknown) => { call.op = 'upsert'; call.payload = p; return b; },
      eq: (c: string, v: unknown) => { call.filters.push(['eq', c, v]); return b; },
      neq: (c: string, v: unknown) => { call.filters.push(['neq', c, v]); return b; },
      is: (c: string, v: unknown) => { call.filters.push(['is', c, v]); return b; },
      in: (c: string, v: unknown) => { call.filters.push(['in', c, v]); return b; },
      order: () => b,
      limit: () => b,
      maybeSingle: () => { call.single = 'maybe'; return b; },
      single: () => { call.single = 'single'; return b; },
      then: (ok: (a: Answer) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
    };
    return b;
  };
  const rpc = (fn: string, args: unknown) => {
    const call: Call = { table: fn, op: 'rpc', payload: args, filters: [] };
    calls.push(call);
    return Promise.resolve(handler(call) ?? { data: null, error: null });
  };
  return { db: { from: builder, rpc } as unknown as Db, calls };
}
