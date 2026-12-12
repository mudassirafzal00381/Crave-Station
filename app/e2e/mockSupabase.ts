// In-memory stand-in for the Supabase project, used only by the Playwright
// tests. It answers the PostgREST (/rest/v1), Auth (/auth/v1) and Edge
// Function (/functions/v1/crave-auth) calls the app makes, so the end-to-end
// flow runs without touching the real database or creating real accounts.
import type { Page, Route } from '@playwright/test';

export const MOCK_SUPABASE_URL = 'https://e2e-mock.supabase.test';

type Row = Record<string, unknown>;

const PRIMARY_KEY: Record<string, string> = {
  unpaid_bills: 'bill_key', menu_sizes: 'code', settings: 'key', profiles: 'user_id',
};
const pk = (table: string) => PRIMARY_KEY[table] ?? 'id';

export interface MockUser { userId: string; username: string; pin: string; name: string; role: string }

export const CASHIER: MockUser = { userId: '00000000-0000-4000-8000-000000000001', username: 'ali', pin: '4826', name: 'Ali Cashier', role: 'cashier' };

function seed(now: string): Record<string, Row[]> {
  const stamp = { updated_at: now };
  return {
    business_settings: [{
      id: 1, name: 'Crave Station', tagline: 'Pizza & Fast Food', logo_url: 'assets/brand/logo.svg',
      address: 'Sohail Petrol Pump, Opposite Liberty Plaza', phone: '0300-0000000', currency: 'PKR', currency_symbol: 'Rs.',
      tax_percent: 0, service_charge_percent: 0, business_day_cutoff_hour: 5, timezone: 'Asia/Karachi',
      receipt_footer: 'Thank you!', table_count: 4, theme: {}, ...stamp,
    }],
    settings: [],
    profiles: [{ user_id: CASHIER.userId, username: CASHIER.username, name: CASHIER.name, role: CASHIER.role, active: true, created_at: now, pin_hash: null, ...stamp }],
    tables: [1, 2, 3, 4].map(id => ({ id, seats: 4, status: 'available', persons: 0, reserved_for: '', reserved_time: '', deleted_at: null, ...stamp })),
    menu_categories: [
      { id: 1, name: 'Pizza', deleted_at: null, ...stamp },
      { id: 2, name: 'Burgers', deleted_at: null, ...stamp },
    ],
    menu_items: [
      { id: 101, name: 'Chicken Tikka Pizza', cat: 'Pizza', price: 0, discount: 0, available: true, price_tbd: false, desc_text: '', img: '', deleted_at: null,
        variants: [{ code: 'S', label: 'Small', price: 700 }, { code: 'M', label: 'Medium', price: 1200 }], ...stamp },
      { id: 201, name: 'Zinger Burger', cat: 'Burgers', price: 550, discount: 0, available: true, price_tbd: false, desc_text: '', img: '', deleted_at: null, variants: [], ...stamp },
      { id: 202, name: 'Fries', cat: 'Burgers', price: 250, discount: 0, available: true, price_tbd: false, desc_text: '', img: '', deleted_at: null, variants: [], ...stamp },
    ],
    deals: [{ id: 301, name: 'Burger Deal', category: 'Deals', price: 750, price_tbd: false, available: true, items: ['Zinger Burger', 'Fries'], deleted_at: null, ...stamp }],
    menu_sizes: [
      { code: 'S', label: 'Small', inches: 7, sort: 1, active: true, ...stamp },
      { code: 'M', label: 'Medium', inches: 10, sort: 2, active: true, ...stamp },
    ],
    modifier_groups: [],
    modifier_options: [],
    modifier_option_prices: [],
    deal_components: [],
    orders: [],
    unpaid_bills: [],
    sales_ledger: [],
  };
}

function b64url(s: string) {
  return Buffer.from(s).toString('base64url');
}

function fakeJwt(sub: string) {
  const now = Math.floor(Date.now() / 1000);
  return [
    b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    b64url(JSON.stringify({ sub, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 })),
    b64url('e2e-signature'),
  ].join('.');
}

function parseList(v: string): string[] {
  const inner = v.replace(/^\(/, '').replace(/\)$/, '');
  return inner.split(',').map(x => x.trim().replace(/^"(.*)"$/, '$1'));
}

const loose = (a: unknown, b: string) => (a === null || a === undefined ? b === 'null' : String(a) === b);

function matches(row: Row, filters: [string, string][]): boolean {
  return filters.every(([col, expr]) => {
    const dot = expr.indexOf('.');
    const op = expr.slice(0, dot);
    const val = expr.slice(dot + 1);
    const cell = row[col];
    switch (op) {
      case 'eq': return loose(cell, val);
      case 'neq': return !loose(cell, val);
      case 'is': return val === 'null' ? cell === null || cell === undefined : String(cell) === val;
      case 'in': return parseList(val).some(v => loose(cell, v));
      case 'gte': return String(cell) >= val;
      case 'lte': return String(cell) <= val;
      default: throw new Error(`mock: unsupported filter ${op}`);
    }
  });
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);

export class MockSupabase {
  db: Record<string, Row[]>;
  /** Every write the app made, for assertions: [method, table, body]. */
  writes: [string, string, unknown][] = [];
  /** Scope of every sign-out request ('local' = this device only). */
  logoutScopes: (string | null)[] = [];
  /** True: the server has ended the session (signed-in auth actions answer 401). */
  sessionEnded = false;
  private clock = Date.parse('2026-12-12T09:00:00Z');

  constructor() {
    this.db = seed(new Date(this.clock).toISOString());
  }

  private stamp() {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  async attach(page: Page) {
    await page.route(`${MOCK_SUPABASE_URL}/**`, route => this.handle(route));
  }

  private async handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });

    try {
      if (url.pathname.startsWith('/functions/v1/crave-auth')) return this.authFunction(req.postDataJSON() ?? {}, json);
      if (url.pathname === '/auth/v1/user') {
        const sub = this.subFromAuth(req.headers()['authorization']);
        return sub ? json(200, this.user(sub)) : json(401, { message: 'invalid token' });
      }
      if (url.pathname === '/auth/v1/logout') {
        this.logoutScopes.push(url.searchParams.get('scope'));
        return route.fulfill({ status: 204, headers: cors });
      }
      if (url.pathname.startsWith('/rest/v1/')) return this.rest(method, url, req.headers(), req.postData(), json);
      return json(404, { message: `mock: no handler for ${method} ${url.pathname}` });
    } catch (e) {
      return json(500, { message: e instanceof Error ? e.message : String(e) });
    }
  }

  private subFromAuth(header?: string): string | null {
    const token = header?.replace(/^Bearer /, '') ?? '';
    const part = token.split('.')[1];
    if (!part) return null;
    try {
      const sub = JSON.parse(Buffer.from(part, 'base64url').toString()).sub;
      return typeof sub === 'string' ? sub : null;
    } catch { return null; }
  }

  private user(sub: string) {
    return { id: sub, aud: 'authenticated', role: 'authenticated', email: '', app_metadata: {}, user_metadata: {}, created_at: new Date(this.clock).toISOString() };
  }

  private authFunction(body: Row, json: (s: number, b: unknown) => Promise<void>) {
    if (body.action === 'setup_status') return json(200, { needsSetup: false });
    if (body.action === 'pin_login') {
      if (body.username !== CASHIER.username || body.pin !== CASHIER.pin) return json(401, { error: 'Wrong username or PIN' });
      const token = fakeJwt(CASHIER.userId);
      return json(200, {
        session: { access_token: token, refresh_token: 'e2e-refresh', token_type: 'bearer', expires_in: 3600 },
        profile: { username: CASHIER.username, name: CASHIER.name, role: CASHIER.role },
      });
    }
    if (this.sessionEnded) return json(401, { error: 'Session expired, please sign in again' });
    return json(400, { error: `mock: action ${String(body.action)} not supported` });
  }

  private rest(method: string, url: URL, headers: Record<string, string>, raw: string | null, json: (s: number, b: unknown) => Promise<void>) {
    const table = url.pathname.slice('/rest/v1/'.length);
    const rows = this.db[table];
    if (!rows) return json(404, { code: '42P01', message: `mock: unknown table ${table}` });
    const filters: [string, string][] = [];
    for (const [k, v] of url.searchParams) if (!RESERVED.has(k)) filters.push([k, v]);
    const single = (headers['accept'] ?? '').includes('vnd.pgrst.object');
    const respond = (list: Row[]) => {
      if (!single) return json(200, list);
      if (list.length !== 1) return json(406, { code: 'PGRST116', message: `JSON object requested, ${list.length} rows returned` });
      return json(200, list[0]);
    };

    if (method === 'GET' || method === 'HEAD') {
      let out = rows.filter(r => matches(r, filters));
      const order = url.searchParams.get('order');
      if (order) {
        const [col, dir] = order.split(',')[0]!.split('.');
        out = [...out].sort((a, b) => {
          const x = a[col!] as string | number; const y = b[col!] as string | number;
          const c = x < y ? -1 : x > y ? 1 : 0;
          return dir === 'desc' ? -c : c;
        });
      }
      const limit = url.searchParams.get('limit');
      if (limit) out = out.slice(0, Number(limit));
      return respond(out.map(r => ({ ...r })));
    }

    const body = raw ? JSON.parse(raw) : null;
    this.writes.push([method, table, body]);
    const key = pk(table);

    if (method === 'POST') {
      const upsert = (headers['prefer'] ?? '').includes('resolution=merge-duplicates');
      const conflictCols = (url.searchParams.get('on_conflict') ?? key).split(',');
      const items: Row[] = Array.isArray(body) ? body : [body];
      const out: Row[] = [];
      for (const item of items) {
        const existing = rows.find(r => conflictCols.every(c => r[c] === item[c]));
        if (existing && !upsert) return json(409, { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"` });
        const now = this.stamp();
        if (existing) {
          Object.assign(existing, item, { updated_at: now });
          out.push({ ...existing });
        } else {
          const row: Row = { deleted_at: null, created_at: now, ...item, updated_at: now };
          if (row[key] === undefined) row[key] = Math.max(0, ...rows.map(r => Number(r[key]) || 0)) + 1;
          rows.push(row);
          out.push({ ...row });
        }
      }
      return respond(out);
    }

    if (method === 'PATCH') {
      // sync_guard: an UPDATE that carries updated_at only applies when it still matches.
      const lock = body && 'updated_at' in body ? body.updated_at : undefined;
      const out: Row[] = [];
      for (const r of rows.filter(r => matches(r, filters))) {
        if (lock !== undefined && lock !== r.updated_at) continue;
        Object.assign(r, body, { updated_at: this.stamp() });
        out.push({ ...r });
      }
      return respond(out);
    }

    if (method === 'DELETE') return json(403, { code: '42501', message: 'mock: deletes are not allowed' });
    return json(405, { message: `mock: ${method} not supported` });
  }
}
