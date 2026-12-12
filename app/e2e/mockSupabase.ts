// Stand-in for the Supabase project, used only by the Playwright tests. The
// database behind it is a real Postgres in memory with this repo's migrations
// (db/harness.ts), and every call runs as the signed-in user, so the screens
// are tested against the real billing rules without touching the live project.
import type { PGlite } from '@electric-sql/pglite';
import type { Page, Route } from '@playwright/test';
import { addUser, as, createDb, openShift, type TestUser } from '../db/harness';

export const MOCK_SUPABASE_URL = 'https://e2e-mock.supabase.test';

// Made-up accounts of the in-memory database.
export const CASHIER = { username: 'ali', pin: '4826', name: 'ALI' };
export const MANAGER = { username: 'sara', pin: '7391', name: 'SARA' };
export const KITCHEN = { username: 'kamran', pin: '5180', name: 'KAMRAN' };
/** Signs in with e-mail and password; has no PIN at first. */
export const OWNER = { username: 'boss', email: 'boss@test.invalid', password: 'e2e-only-password', name: 'BOSS' };

type Row = Record<string, unknown>;
type Json = (status: number, body: unknown) => Promise<void>;

const SEED = `
  update public.business_settings set name = 'Crave Station', currency_symbol = 'Rs.', tax_percent = 0, service_charge_percent = 0 where id = 1;
  update public.menu_categories set deleted_at = now();
  update public.menu_items set deleted_at = now();
  update public.deals set deleted_at = now();
  update public.modifier_groups set active = false;
  insert into public.menu_categories (name, updated_at) values ('Test Pizza', null), ('Test Burgers', null);
  insert into public.menu_items (id, name, cat, price, discount, available, variants, updated_at) values
    (9101, 'Chicken Tikka Pizza', 'Test Pizza', 0, 0, true, '[{"code":"S","label":"Small","price":700},{"code":"M","label":"Medium","price":1200}]', null),
    (9201, 'Zinger Burger', 'Test Burgers', 550, 0, true, '[]', null),
    (9202, 'Fries', 'Test Burgers', 250, 0, true, '[]', null);
  insert into public.deals (id, name, category, price, available, items, updated_at)
    values (9301, 'Burger Deal', 'Deals', 750, true, '["Zinger Burger", "Fries"]', null);`;

let base: Promise<{ db: PGlite; users: TestUser[] }> | null = null;
async function makeBase() {
  const db = await createDb();
  await db.exec(SEED);
  return { db, users: [await addUser(db, CASHIER.username, 'cashier', CASHIER.pin), await addUser(db, MANAGER.username, 'manager', MANAGER.pin),
    await addUser(db, OWNER.username, 'owner', null), await addUser(db, KITCHEN.username, 'kitchen', KITCHEN.pin)] };
}

const b64url = (s: string) => Buffer.from(s).toString('base64url');
function fakeJwt(sub: string) {
  const now = Math.floor(Date.now() / 1000);
  return [
    b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    b64url(JSON.stringify({ sub, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 })),
    b64url('e2e-signature'),
  ].join('.');
}

const ident = (s: string) => {
  if (!/^[a-z_]+$/.test(s)) throw new Error(`mock: bad name ${s}`);
  return `"${s}"`;
};
const RESERVED = new Set(['select', 'order', 'limit', 'offset']);

export class MockSupabase {
  /** Scope of every sign-out request ('local' = this device only). */
  logoutScopes: (string | null)[] = [];
  /** True: the server has ended the session (signed-in auth actions answer 401). */
  sessionEnded = false;
  /** The next call of this function is carried out, but its answer gets lost on the way. */
  loseAnswerOf: string | null = null;

  private db: PGlite;
  private users: TestUser[];
  private constructor(db: PGlite, users: TestUser[]) { this.db = db; this.users = users; }

  /** shift: false = the test opens the shift itself. */
  static async start(page: Page, opts: { shift?: boolean } = {}): Promise<MockSupabase> {
    base ??= makeBase();
    const { db, users } = await base;
    const mock = new MockSupabase(await db.clone() as PGlite, users);
    if (opts.shift !== false) await openShift(mock.db, users[0]!);
    await page.route(`${MOCK_SUPABASE_URL}/**`, route => mock.handle(route));
    return mock;
  }

  /** Looks into the database directly (as its administrator). */
  async sql<T = Row>(query: string, params: unknown[] = []): Promise<T[]> {
    return (await this.db.query<T>(query, params)).rows;
  }

  private async handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json: Json = (status, body) =>
      route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const user = this.userFrom(req.headers()['authorization']);
    try {
      if (url.pathname.startsWith('/functions/v1/crave-auth')) return await this.authFunction(user, req.postDataJSON() ?? {}, json);
      if (url.pathname === '/auth/v1/user') {
        return user ? await json(200, { id: user.id, aud: 'authenticated', role: 'authenticated', email: '', app_metadata: {}, user_metadata: {} })
          : await json(401, { message: 'invalid token' });
      }
      if (url.pathname === '/auth/v1/token') {
        const b = (req.postDataJSON() ?? {}) as Row;
        const boss = this.users.find(u => u.username === OWNER.username)!;
        if (b.email !== OWNER.email || b.password !== OWNER.password) return await json(400, { code: 'invalid_credentials', message: 'Invalid login credentials' });
        return await json(200, {
          access_token: fakeJwt(boss.id), refresh_token: 'e2e-refresh', token_type: 'bearer', expires_in: 3600,
          user: { id: boss.id, aud: 'authenticated', role: 'authenticated', email: OWNER.email, app_metadata: {}, user_metadata: {} },
        });
      }
      if (url.pathname === '/auth/v1/logout') {
        this.logoutScopes.push(url.searchParams.get('scope'));
        return await route.fulfill({ status: 204, headers: cors });
      }
      if (url.pathname.startsWith('/rest/v1/rpc/')) {
        const fn = url.pathname.slice('/rest/v1/rpc/'.length);
        const out = await this.rpc(user, fn, req.postDataJSON() ?? {});
        if (this.loseAnswerOf === fn) { this.loseAnswerOf = null; return await route.abort('connectionreset'); }
        return await json(200, out);
      }
      if (url.pathname.startsWith('/rest/v1/') && req.method() === 'GET') return await this.read(user, url, req.headers()['accept'] ?? '', json);
      if (url.pathname === '/rest/v1/business_settings' && req.method() === 'PATCH') {
        const body = (req.postDataJSON() ?? {}) as Row;
        const set = Object.keys(body).map(k => `${ident(k)} = r.${ident(k)}`).join(', ');
        return await json(200, await as(this.db, user, `update public.business_settings b set ${set}
          from jsonb_populate_record(null::public.business_settings, $1) r where b.id = 1 returning b.id`, [JSON.stringify(body)]));
      }
      return await json(404, { message: `mock: no handler for ${req.method()} ${url.pathname}` });
    } catch (e) {
      const err = e as Error & { code?: string };
      return json(err.code === '42501' ? 403 : 400, { code: err.code ?? 'MOCK', message: err.message });
    }
  }

  private userFrom(header?: string): TestUser | null {
    try {
      const sub = JSON.parse(Buffer.from(header!.split('.')[1]!, 'base64url').toString()).sub;
      return this.users.find(u => u.id === sub) ?? null;
    } catch { return null; }
  }

  private async authFunction(user: TestUser | null, body: Row, json: Json) {
    if (body.action === 'setup_status') return json(200, { needsSetup: false });
    if (body.action === 'pin_login') {
      const [r] = await this.sql<{ status: string; user_id: string }>('select * from public.staff_pin_check($1, $2)', [body.username, body.pin]);
      const u = this.users.find(x => x.id === r?.user_id);
      if (r?.status !== 'ok' || !u) return json(401, { error: 'Wrong username or PIN' });
      return json(200, {
        session: { access_token: fakeJwt(u.id), refresh_token: 'e2e-refresh', token_type: 'bearer', expires_in: 3600 },
        profile: { username: u.username, name: u.username, role: u.role },
      });
    }
    if (this.sessionEnded) return json(401, { error: 'Session expired, please sign in again' });
    if (body.action === 'create_staff') {
      if (user?.role !== 'owner' && user?.role !== 'manager') return json(403, { error: 'Not allowed for your role' });
      const u = await addUser(this.db, String(body.username), String(body.role), String(body.pin));
      await this.sql('update profiles set name = $2 where user_id = $1', [u.id, body.name]);
      this.users = [...this.users, u];
      return json(200, { ok: true });
    }
    if (body.action === 'update_staff') {
      await this.sql('update profiles set name = $2, role = $3 where user_id = $1', [body.user_id, body.name, body.role]);
      return json(200, { ok: true });
    }
    return json(400, { error: `mock: action ${String(body.action)} not supported` });
  }

  private async rpc(user: TestUser | null, fn: string, args: Row): Promise<unknown> {
    const names = Object.keys(args);
    const params = names.map(k => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
    const callSql = `public.${ident(fn)}(${names.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')})`;
    if (fn === 'list_approvers') return as(this.db, user, `select * from ${callSql}`, params);
    const [r] = await as<{ r: unknown }>(this.db, user, `select ${callSql} as r`, params);
    return r?.r || null;
  }

  /** The few PostgREST read features the app uses. */
  private async read(user: TestUser | null, url: URL, accept: string, json: Json) {
    const table = ident(url.pathname.slice('/rest/v1/'.length));
    const params: unknown[] = [];
    const where: string[] = [];
    for (const [col, expr] of url.searchParams) {
      if (RESERVED.has(col)) continue;
      const op = expr.slice(0, expr.indexOf('.'));
      const val = expr.slice(expr.indexOf('.') + 1);
      const c = `${ident(col)}::text`;
      if (op === 'is' && val === 'null') { where.push(`${c} is null`); continue; }
      const sign = { eq: '=', neq: '<>', gte: '>=', lte: '<=' }[op];
      if (op === 'in') params.push(val.replace(/^\(|\)$/g, '').split(',').filter(Boolean).map(x => x.replace(/^"(.*)"$/, '$1')));
      else if (sign) params.push(val);
      else throw new Error(`mock: unsupported filter ${op}`);
      where.push(op === 'in' ? `${c} = any($${params.length}::text[])` : `${c} ${sign} $${params.length}`);
    }
    const cols = (url.searchParams.get('select') ?? '*').split(',').map(c => (c.trim() === '*' ? '*' : ident(c.trim()))).join(', ');
    const order = (url.searchParams.get('order') ?? '').split(',').filter(Boolean).map(o => {
      const [c, dir] = o.split('.');
      return `${ident(c!)} ${dir === 'desc' ? 'desc' : 'asc'}`;
    }).join(', ');
    const limit = Number(url.searchParams.get('limit')) || 1000;
    const rows = await as<{ j: Row }>(this.db, user, `select to_jsonb(t) as j from (select ${cols} from public.${table}
      ${where.length ? 'where ' + where.join(' and ') : ''} ${order ? 'order by ' + order : ''} limit ${limit}) t`, params);
    const list = rows.map(r => r.j);
    if (!accept.includes('vnd.pgrst.object')) return json(200, list);
    if (list.length !== 1) return json(406, { code: 'PGRST116', message: `JSON object requested, ${list.length} rows returned`, details: `The result contains ${list.length} rows` });
    return json(200, list[0]);
  }
}
