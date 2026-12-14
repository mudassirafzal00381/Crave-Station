// Stand-in for the Supabase project, used only by the Playwright tests. The
// database behind it is a real Postgres in memory with this repo's migrations
// (db/harness.ts), and every call runs as the signed-in user, so the screens
// are tested against the real billing rules without touching the live project.
import type { PGlite } from '@electric-sql/pglite';
import type { Page, Route, WebSocketRoute } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { addSession, addUser, as, createDb, openShift, restoredCopy, type TestUser } from '../db/harness';
import { seedDemo } from '../db/demo';
import { seedMonths } from '../db/seedMonths';

export const MOCK_SUPABASE_URL = 'https://e2e-mock.supabase.test';

// Made-up accounts of the in-memory database.
export const CASHIER = { username: 'ali', pin: '4826', name: 'ALI' };
export const MANAGER = { username: 'sara', pin: '7391', name: 'SARA' };
export const KITCHEN = { username: 'kamran', pin: '5180', name: 'KAMRAN' };
/** Signs in with e-mail and password; has no PIN at first. */
export const OWNER = { username: 'boss', email: 'boss@test.invalid', password: 'e2e-only-password', name: 'BOSS', totp: 'JBSWY3DPEHPK3PXP' };

/** The code an authenticator app shows for this key (RFC 6238); steps: so many half minutes later. */
export function totp(secret: string, steps = 0): string {
  let bits = '';
  for (const c of secret) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map(b => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + steps));
  const h = createHmac('sha1', key).update(counter).digest();
  return String((h.readUInt32BE(h[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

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
const REALTIME = `
  -- What Supabase Realtime reads from the write-ahead log.
  create function public.e2e_changed() returns trigger language plpgsql security definer as $$
    begin perform pg_notify('changes', tg_table_name || ' ' || tg_op || ' ' || new.id); return null; end $$;
  do $$ declare t record; begin
    for t in select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('kitchen_tickets', 'kitchen_prints', 'bills', 'payments', 'bill_adjustments',
        'cash_sessions', 'cash_movements', 'expense_ledger', 'owner_alerts', 'goods_receipts', 'supplier_payments', 'stock_losses') loop
      execute format('create trigger e2e_changed after insert or update on public.%I for each row execute function public.e2e_changed()', t.tablename);
    end loop; end $$;`;

/** A browser listening to table changes. */
interface Listener { ws: WebSocketRoute; topic: string; joinRef: string | null; user: TestUser | null; bindings: { id: number; table: string }[] }

let base: Promise<{ db: PGlite; users: TestUser[] }> | null = null;
async function makeBase(onSale = false) {
  const db = await (onSale ? createDb(Infinity, []) : createDb());
  await db.exec((onSale ? '' : SEED) + REALTIME);
  const users = [await addUser(db, CASHIER.username, 'cashier', CASHIER.pin), await addUser(db, MANAGER.username, 'manager', MANAGER.pin),
    await addUser(db, OWNER.username, 'owner', null), await addUser(db, KITCHEN.username, 'kitchen', KITCHEN.pin)];
  // Like the live shop: the owner has no authenticator app (0031). ownerTwoStep() in steps.ts switches it on.
  await db.query('delete from auth.mfa_factors');
  return { db, users };
}

/** The menu as it is really sold (migration 0028), without the test items. */
let onSale: ReturnType<typeof makeBase> | null = null;

/** Five weeks of made-up trading, for the owner's dashboard. */
let months: ReturnType<typeof makeBase> | null = null;
async function makeMonths() {
  const { db, users } = await makeBase();
  const [ali, sara, boss] = users as [TestUser, TestUser, TestUser];
  const sana = await addUser(db, 'sana', 'cashier', '6402');
  await seedMonths(db, { owner: boss, manager: sara, cashiers: [ali, sana] }, { days: 34, billsPerDay: 7, billsToday: 12 });
  return { db, users: [...users, sana] };
}

/** The practice shop: the menu of the client with made-up prices, a month of trading and open orders. */
let demo: ReturnType<typeof makeBase> | null = null;
async function makeDemo() {
  const db = await createDb();
  const ali = await addUser(db, CASHIER.username, 'cashier', CASHIER.pin), sara = await addUser(db, MANAGER.username, 'manager', MANAGER.pin);
  const boss = await addUser(db, OWNER.username, 'owner', null), kamran = await addUser(db, KITCHEN.username, 'kitchen', KITCHEN.pin);
  const sana = await addUser(db, 'sana', 'cashier', '6402');
  // Like the live shop: the owner has no authenticator app (0031). ownerTwoStep() in steps.ts switches it on.
  await db.query('delete from auth.mfa_factors');
  await db.exec(REALTIME);
  await seedDemo(db, { owner: boss, manager: sara, cashiers: [ali, sana], kitchen: kamran });
  return { db, users: [ali, sara, boss, kamran, sana] };
}

/** The same shop, but in a blank database into which a backup of it was restored. */
let restored: ReturnType<typeof makeBase> | null = null;
async function makeRestored() {
  const old = await (months ??= makeMonths());
  const db = await restoredCopy(old.db);
  // Sign-ins and authenticator apps are not in a backup.
  return { db, users: old.users.map(u => ({ ...u, session: undefined })) };
}

const b64url = (s: string) => Buffer.from(s).toString('base64url');
function fakeJwt(u: TestUser) {
  const now = Math.floor(Date.now() / 1000);
  return [
    b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    b64url(JSON.stringify({ sub: u.id, session_id: u.session, aal: u.aal, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 })),
    b64url('e2e-signature'),
  ].join('.');
}

const ident = (s: string) => {
  if (!/^[a-z_]+$/.test(s)) throw new Error(`mock: bad name ${s}`);
  return `"${s}"`;
};
/** Parameters that are Postgres arrays; every other array or object is jsonb. */
const ARRAYS = new Set(['p_categories', 'p_skip']);
const RESERVED = new Set(['select', 'order', 'limit', 'offset']);

/** No test may ever reach a printer of this PC: what would be printed is kept as text, see papers() in steps.ts. */
const noPrinter = () => {
  const real = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!.get!;
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { configurable: true, get(this: HTMLIFrameElement) {
    const w = real.call(this) as Window | null;
    const text = this.srcdoc;
    if (w && text) w.print = () => {
      const papers = JSON.parse(localStorage.getItem('e2e-prints') ?? '[]') as string[];
      localStorage.setItem('e2e-prints', JSON.stringify([...papers, new DOMParser().parseFromString(text, 'text/html').body.innerText.replace(/\s+/g, ' ')]));
    };
    return w;
  } });
  window.print = () => undefined;
};

export class MockSupabase {
  /** Scope of every sign-out request ('local' = this device only). */
  logoutScopes: (string | null)[] = [];
  /** A shop without an owner yet. */
  needsSetup = false;
  /** True: the server has ended the session (signed-in auth actions answer 401). */
  sessionEnded = false;
  /** The next call of this function is carried out, but its answer gets lost on the way. */
  loseAnswerOf: string | null = null;
  /** No internet: nothing gets through. */
  down = false;
  private hang: { fn: string; left: number; reached: () => void } | null = null;
  /** The nth call of this function from now on is carried out but never answered; resolves at that moment. */
  hangAfter(fn: string, n: number): Promise<void> {
    return new Promise(reached => { this.hang = { fn, left: n, reached }; });
  }

  private db: PGlite;
  private users: TestUser[];
  private constructor(db: PGlite, users: TestUser[]) { this.db = db; this.users = users; }

  /** shift: false = the test opens the shift itself. */
  static async start(page: Page, opts: { shift?: boolean; realtime?: boolean; months?: boolean; restored?: boolean; demo?: boolean; menuOnSale?: boolean } = {}): Promise<MockSupabase> {
    const { db, users } = await (opts.menuOnSale ? (onSale ??= makeBase(true)) : opts.demo ? (demo ??= makeDemo()) : opts.restored ? (restored ??= makeRestored()) : opts.months ? (months ??= makeMonths()) : (base ??= makeBase()));
    const mock = new MockSupabase(await db.clone() as PGlite, users);
    if (opts.shift !== false && !opts.months && !opts.restored && !opts.demo) await openShift(mock.db, users[0]!);
    if (opts.realtime !== false) await mock.db.listen('changes', msg => void mock.announce(msg));
    await mock.attach(page);
    return mock;
  }

  /** One more browser on the same database. */
  async attach(page: Page): Promise<void> {
    await page.addInitScript(noPrinter);
    await page.route(`${MOCK_SUPABASE_URL}/**`, route => this.handle(route));
    await page.routeWebSocket(/\/realtime\/v1\/websocket/, ws => this.socket(ws));
  }

  private listeners: Listener[] = [];
  /** The part of the Realtime protocol (version 2.0.0) that the app uses. */
  private socket(ws: WebSocketRoute) {
    ws.onMessage(raw => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(String(raw));
      const reply = (response: Row) => ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
      if (event !== 'phx_join') return reply({});
      const bindings = (payload.config.postgres_changes as Row[]).map((b, i) => ({ ...b, id: i + 1, table: String(b.table) }));
      this.listeners.push({ ws, topic, joinRef, bindings, user: this.userFrom(`Bearer ${payload.access_token}`) });
      reply({ postgres_changes: bindings });
    });
    ws.onClose(() => { this.listeners = this.listeners.filter(l => l.ws !== ws); });
  }

  /** Sends a change to everyone who may read the row, like Supabase does. */
  private async announce(message: string) {
    const [table, type, id] = message.split(' ');
    for (const l of this.listeners) {
      const ids = l.bindings.filter(b => b.table === table).map(b => b.id);
      const [row] = ids.length ? await as<{ j: Row }>(this.db, l.user, `select to_jsonb(t) as j from public.${ident(table!)} t where id = $1`, [id]).catch(() => []) : [];
      if (!row) continue;
      const data = { schema: 'public', table, type, commit_timestamp: new Date().toISOString(), columns: [], record: row.j, errors: null };
      l.ws.send(JSON.stringify([l.joinRef, null, l.topic, 'postgres_changes', { ids, data }]));
    }
  }

  /** Looks into the database directly (as its administrator). */
  async sql<T = Row>(query: string, params: unknown[] = []): Promise<T[]> {
    return (await this.db.query<T>(query, params)).rows;
  }

  /** Calls a database function as this user, like another till would. */
  async as<T = unknown>(username: string, fn: string, args: Row): Promise<T> {
    return await this.rpc(this.users.find(u => u.username === username)!, fn, args) as T;
  }

  private async handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    if (this.down) return route.abort('internetdisconnected');
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json: Json = (status, body) =>
      route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const user = this.userFrom(req.headers()['authorization']);
    try {
      if (url.pathname.startsWith('/functions/v1/crave-auth')) return await this.authFunction(user, req.postDataJSON() ?? {}, json);
      if (url.pathname === '/functions/v1/push-alerts') return await json(200, { key: null });
      if (url.pathname === '/auth/v1/user' || url.pathname.startsWith('/auth/v1/factors')) {
        const alive = user && (await this.sql('select 1 from auth.sessions where id = $1', [user.session])).length > 0;
        if (!alive) return await json(403, { code: 'session_not_found', message: 'Session from session_id claim in JWT does not exist' });
        return await (url.pathname === '/auth/v1/user' ? json(200, await this.authUser(user)) : this.factors(user, req.method(), url.pathname.split('/').slice(4), (req.postDataJSON() ?? {}) as Row, json));
      }
      if (url.pathname === '/auth/v1/health') return await json(200, { name: 'GoTrue' });
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') return await json(400, { code: 'refresh_token_not_found', message: 'mock: not supported' });
      if (url.pathname === '/auth/v1/logout') {
        this.logoutScopes.push(url.searchParams.get('scope'));
        if (user) await this.sql('delete from auth.sessions where id = $1', [user.session]);
        return await route.fulfill({ status: 204, headers: cors });
      }
      if (url.pathname.startsWith('/rest/v1/rpc/')) {
        const fn = url.pathname.slice('/rest/v1/rpc/'.length);
        const out = await this.rpc(user, fn, req.postDataJSON() ?? {});
        if (this.hang?.fn === fn && --this.hang.left === 0) { this.hang.reached(); this.hang = null; return; }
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
      if (url.pathname === '/rest/v1/tables' && (req.method() === 'POST' || req.method() === 'PATCH')) {
        const body = req.postDataJSON() as Row | Row[];
        const names = Object.keys(Array.isArray(body) ? body[0]! : body).map(ident);
        if (Array.isArray(body)) return await json(201, await as(this.db, user, `insert into public.tables (${names.join(', ')})
          select ${names.map(n => `r.${n}`).join(', ')} from jsonb_populate_recordset(null::public.tables, $1) r returning id`, [JSON.stringify(body)]));
        const ids = (url.searchParams.get('id') ?? '').match(/\d+/g) ?? [];
        return await json(200, await as(this.db, user, `update public.tables t set ${names.map(n => `${n} = r.${n}`).join(', ')}
          from jsonb_populate_record(null::public.tables, $1) r where t.id = any(string_to_array($2, ',')::bigint[]) returning t.id`, [JSON.stringify(body), ids.join(',')]));
      }
      if (/^\/rest\/v1\/(menu_items|deals)$/.test(url.pathname) && req.method() === 'PATCH') {
        const { favourite } = req.postDataJSON() as { favourite: boolean };
        return await json(200, await as(this.db, user, `update public.${ident(url.pathname.slice(9))} set favourite = $1 where id = $2 returning id`, [favourite, Number(url.searchParams.get('id')!.slice(3))]));
      }
      return await json(404, { message: `mock: no handler for ${req.method()} ${url.pathname}` });
    } catch (e) {
      const err = e as Error & { code?: string };
      return json(err.code === '42501' ? 403 : 400, { code: err.code ?? 'MOCK', message: err.message });
    }
  }

  private userFrom(header?: string): TestUser | null {
    try {
      const claims = JSON.parse(Buffer.from(header!.split('.')[1]!, 'base64url').toString());
      const u = this.users.find(x => x.id === claims.sub);
      return u ? { ...u, session: claims.session_id, aal: claims.aal } : null;
    } catch { return null; }
  }

  // ── The parts of Supabase Auth behind the second step ──
  private tokens(u: TestUser) {
    return { access_token: fakeJwt(u), refresh_token: 'e2e-refresh', token_type: 'bearer', expires_in: 3600 };
  }
  private async authUser(u: TestUser) {
    const factors = await this.sql(`select id, friendly_name, factor_type, status, created_at, updated_at from auth.mfa_factors where user_id = $1`, [u.id]);
    return { id: u.id, aud: 'authenticated', role: 'authenticated', email: '', app_metadata: {}, user_metadata: {}, factors };
  }
  private async factors(user: TestUser, method: string, [id, what]: string[], body: Row, json: Json) {
    if (method === 'POST' && !id) {
      const has = await this.sql(`select 1 from auth.mfa_factors where user_id = $1 and status = 'verified'`, [user.id]);
      if (has.length && user.aal !== 'aal2') return json(403, { code: 'insufficient_aal', message: 'AAL2 required to enroll a new factor' });
      const secret = Array.from({ length: 32 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[Math.floor(Math.random() * 32)]).join('');
      const fid = randomUUID();
      await this.sql(`insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values ($1, $2, $3, 'totp', 'unverified', now(), now(), $4)`, [fid, user.id, body.friendly_name, secret]);
      return json(200, { id: fid, type: 'totp', friendly_name: body.friendly_name, totp: {
        qr_code: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path fill="#000" d="M0 0h3v3H0zM5 0h3v3H5zM0 5h3v3H0zM4 4h2v2H4z"/></svg>',
        secret, uri: `otpauth://totp/${encodeURIComponent(String(body.issuer))}:owner?secret=${secret}&issuer=${encodeURIComponent(String(body.issuer))}` } });
    }
    const [f] = await this.sql<{ id: string; status: string; secret: string }>('select id, status::text, secret from auth.mfa_factors where id = $1 and user_id = $2', [id, user.id]);
    if (!f) return json(404, { code: 'mfa_factor_not_found', message: 'Factor not found' });
    if (method === 'DELETE') {
      if (f.status === 'verified' && user.aal !== 'aal2') return json(403, { code: 'insufficient_aal', message: 'AAL2 required to unenroll verified factor' });
      await this.sql('delete from auth.mfa_factors where id = $1', [id]);
      return json(200, { id });
    }
    if (what === 'challenge') return json(200, { id: randomUUID(), type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 });
    if (![-1, 0, 1].some(s => totp(f.secret, s) === body.code)) return json(422, { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' });
    await this.sql(`update auth.mfa_factors set status = 'verified' where id = $1`, [id]);
    await this.sql(`update auth.sessions set aal = 'aal2', factor_id = $2 where id = $1`, [user.session, id]);
    // Like Supabase: a new factor ends the sessions that have not passed it.
    if (f.status !== 'verified') await this.sql(`delete from auth.sessions where user_id = $1 and id <> $2 and aal = 'aal1'`, [user.id, user.session]);
    return json(200, { ...this.tokens({ ...user, aal: 'aal2' }), user: await this.authUser(user) });
  }

  private async authFunction(user: TestUser | null, body: Row, json: Json) {
    if (body.action === 'setup_status') return json(200, { needsSetup: this.needsSetup });
    if (body.action === 'pin_login') {
      const [r] = await this.sql<{ status: string; user_id: string }>('select * from public.staff_pin_check($1, $2)', [body.username, body.pin]);
      const u = this.users.find(x => x.id === r?.user_id);
      if (r?.status !== 'ok' || !u) return json(401, { error: 'Wrong username or PIN' });
      return json(200, {
        session: this.tokens(await addSession(this.db, u, 'aal1')),
        profile: { username: u.username, name: u.username, role: u.role },
      });
    }
    if (body.action === 'owner_login') {
      const email = body.username === OWNER.username ? OWNER.email : String(body.username);
      const [l] = await this.sql<{ until: string | null }>('select public.password_login_start($1, $2) as until', [email, '192.0.2.7']);
      if (l?.until) return json(429, { error: 'Too many wrong passwords. Try again in 15 minutes.' });
      const ok = email === OWNER.email && body.password === OWNER.password;
      await this.sql('select public.password_login_done($1, $2, $3)', [email, ok, '192.0.2.7']);
      if (!ok) return json(401, { error: 'Wrong username or password' });
      return json(200, { session: this.tokens(await addSession(this.db, this.users.find(u => u.username === OWNER.username)!, 'aal1')) });
    }
    if (this.sessionEnded) return json(401, { error: 'Session expired, please sign in again' });
    const [st] = await this.sql<{ s: string }>('select public.session_state_of($1, $2, $3) as s', [user?.id, user?.session, user?.aal]);
    if (st?.s !== 'ok') return json(st?.s === 'ended' ? 401 : 403, { error: st?.s === 'ended' ? 'You were signed out. Please sign in again.' : 'The code from your authenticator app is needed' });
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
    if (body.action === 'set_active' || body.action === 'reset_pin') {
      const them = this.users.find(u => u.id === body.user_id);
      if (!them || !(user?.role === 'owner' ? ['manager', 'cashier', 'kitchen'] : user?.role === 'manager' ? ['cashier', 'kitchen'] : []).includes(them.role)) return json(403, { error: 'Not allowed for your role' });
      if (body.action === 'set_active') await this.sql('update profiles set active = $2 where user_id = $1', [them.id, body.active]);
      else await this.sql('update profiles set pin_hash = public.hash_pin($2) where user_id = $1', [them.id, body.pin]);
      return json(200, { ok: true });
    }
    return json(400, { error: `mock: action ${String(body.action)} not supported` });
  }

  private async rpc(user: TestUser | null, fn: string, args: Row): Promise<unknown> {
    const names = Object.keys(args);
    const params = names.map(k => (args[k] !== null && typeof args[k] === 'object' && !ARRAYS.has(k) ? JSON.stringify(args[k]) : args[k]));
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
      // Dates and times are not compared as text.
      const c = op === 'gte' || op === 'lte' ? ident(col) : `${ident(col)}::text`;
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
