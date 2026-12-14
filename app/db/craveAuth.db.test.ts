// @vitest-environment node
// Runs the real code of the Edge Function crave-auth against the migrated
// database. Only Supabase's own servers (Auth and the REST door) are imitated.
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { createClient } from '@supabase/supabase-js';
import ts from 'typescript';
import { addSession, addUser, createDb, type TestUser } from './harness';

const PASSWORD = 'made-up-password-1';
let db: PGlite, server: Server, owner: TestUser, cashier: TestUser, handler: (r: Request) => Promise<Response>;
const signedOut: string[] = [];

type Json = Record<string, unknown>;
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const tokenOf = (u: TestUser) => `${b64({ alg: 'none' })}.${b64({ sub: u.id, session_id: u.session, aal: u.aal, exp: 9999999999 })}.x`;
const claims = (token = '') => JSON.parse(Buffer.from(token.split('.')[1] ?? 'e30', 'base64url').toString()) as { sub?: string; session_id?: string };
const userBy = async (column: 'id' | 'email', value: unknown) =>
  (await db.query<{ id: string; email: string }>(`select id, email from auth.users where ${column} = $1`, [value])).rows[0];
async function newSession(id: string) {
  const s = await addSession(db, { id, username: '', role: '', pin: null }, 'aal1');
  return { access_token: tokenOf(s), refresh_token: 'r', token_type: 'bearer', expires_in: 3600, user: { id, email: 'x@test.invalid' } };
}

async function supabase(method: string, url: URL, body: Json, auth: string): Promise<[number, unknown]> {
  const path = url.pathname;
  if (path === '/auth/v1/token') {
    const u = await userBy('email', body.email);
    return u && body.password === PASSWORD ? [200, await newSession(u.id)] : [400, { code: 'invalid_credentials', msg: 'Invalid login credentials' }];
  }
  if (path === '/auth/v1/user') return [200, await userBy('id', claims(auth).sub)];
  if (path === '/auth/v1/logout') { signedOut.push(auth); return [200, {}]; }
  if (path === '/auth/v1/admin/generate_link') return [200, { ...await userBy('email', body.email), hashed_token: body.email }];
  if (path === '/auth/v1/verify') return [200, await newSession((await userBy('email', body.token_hash))!.id)];
  if (path === '/auth/v1/admin/users') {
    const id = crypto.randomUUID();
    await db.query('insert into auth.users (id, email) values ($1, $2)', [id, body.email]);
    return [200, await userBy('id', id)];
  }
  if (path.startsWith('/auth/v1/admin/users/')) return [200, await userBy('id', path.split('/').pop())];

  // The REST door, with the rights of the service key.
  return db.transaction(async (tx): Promise<[number, unknown]> => {
    await tx.exec('set local role service_role');
    const names = Object.keys(body), values = Object.values(body).map(v => (v && typeof v === 'object' ? JSON.stringify(v) : v));
    if (path.startsWith('/rest/v1/rpc/')) {
      const fn = path.split('/').pop()!;
      const isSet = (await tx.query<{ s: boolean }>(`select proretset as s from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [fn])).rows[0]!.s;
      const { rows } = await tx.query<Json>(`select ${isSet ? '*' : 'r'} from public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) r`, values);
      return [200, isSet ? rows : rows[0]!.r];
    }
    const where = [...url.searchParams].filter(([k]) => k !== 'select')
      .map(([k, v]) => `${k}::text ${v.startsWith('ilike.') ? 'ilike' : '='} '${v.slice(v.indexOf('.') + 1)}'`).join(' and ');
    if (method === 'GET') return [200, (await tx.query(`select ${url.searchParams.get('select')} from public.profiles where ${where}`)).rows];
    if (method === 'POST') await tx.query(`insert into public.profiles (${names.join()}) values (${names.map((_, i) => `$${i + 1}`).join()})`, values);
    else await tx.query(`update public.profiles set ${names.map((n, i) => `${n} = $${i + 1}`).join()} where ${where}`, values);
    return [201, null];
  });
}

interface Answer { status: number; error?: string; session?: { access_token: string }; user_id?: string; needsSetup?: boolean }
async function call(body: Json, user?: TestUser): Promise<Answer> {
  const r = await handler(new Request('http://fn/', { method: 'POST', body: JSON.stringify(body), headers: user ? { authorization: 'Bearer ' + tokenOf(user) } : {} }));
  return { ...(await r.json()) as object, status: r.status };
}

beforeAll(async () => {
  db = await createDb();
  owner = await addUser(db, 'owner1', 'owner', null);
  cashier = await addUser(db, 'cashier1', 'cashier', '4822');
  server = createServer((req, res) => {
    let text = '';
    req.on('data', d => { text += String(d); }).on('end', () => {
      void supabase(req.method!, new URL(req.url!, 'http://x'), text ? JSON.parse(text) as Json : {}, (req.headers.authorization ?? '').replace('Bearer ', ''))
        .catch((e: Error): [number, unknown] => [400, { message: e.message }])
        .then(([status, out]) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(out === null ? '' : JSON.stringify(out)); });
    });
  });
  await new Promise<void>(r => { server.listen(0, '127.0.0.1', r); });
  const env: Record<string, string> = { SUPABASE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}`, SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon' };
  const deno = { env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => { handler = h; } };
  // The file that gets deployed, without its types and with the package handed in.
  const source = readFileSync(fileURLToPath(new URL('../../supabase/functions/crave-auth/index.ts', import.meta.url)), 'utf8');
  const importLine = /^import .* from "npm:@supabase\/supabase-js@2";$/m;
  expect(source).toMatch(importLine);
  const js = ts.transpileModule(source.replace(importLine, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  new Function('Deno', 'createClient', js)(deno, createClient);
}, 120_000);
afterAll(async () => { server.close(); await db.close(); });

it('a cashier signs in with the PIN, a wrong one is refused', async () => {
  expect((await call({ action: 'pin_login', username: 'cashier1', pin: '0000' })).status).toBe(401);
  const r = await call({ action: 'pin_login', username: 'Cashier1', pin: '4822' });
  expect(r.status).toBe(200);
  expect(claims(r.session!.access_token).sub).toBe(cashier.id);
  expect((await call({ action: 'setup_status' })).status).toBe(200);
});

it('the owner signs in with username or e-mail and password; with two steps on, nothing works before the code', async () => {
  expect((await call({ action: 'owner_login', email: 'OWNER1@test.invalid', password: PASSWORD })).status).toBe(200);
  const r = await call({ action: 'owner_login', username: ' Owner1 ', password: PASSWORD });
  expect(r.status).toBe(200);
  expect(claims(r.session!.access_token).sub).toBe(owner.id);
  // A wrong name, a wrong password and the name of somebody else get the same answer.
  for (const [username, password] of [['nobody', PASSWORD], ['owner1', 'wrong'], ['cashier1', PASSWORD]]) {
    expect(await call({ action: 'owner_login', username, password })).toEqual({ status: 401, error: 'Wrong username or password' });
  }
  expect((await call({ action: 'owner_login', username: 'owner1' })).status).toBe(400);
  const staff = { action: 'create_staff', username: 'ali', name: 'Ali', role: 'cashier', pin: '7391' };
  const half = { ...owner, session: claims(r.session!.access_token).session_id!, aal: 'aal1' };
  expect(await call(staff, half)).toMatchObject({ status: 403, error: expect.stringContaining('authenticator') as string });
  const made = await call(staff, owner);
  expect(made.status).toBe(200);
  expect((await call({ action: 'pin_login', username: 'ali', pin: '7391' })).status).toBe(200);
  expect((await call({ action: 'reset_pin', user_id: made.user_id, pin: '6402' }, owner)).status).toBe(200);
  expect((await call({ action: 'pin_login', username: 'ali', pin: '6402' })).status).toBe(200);
  expect((await call({ action: 'set_active', user_id: made.user_id, active: false }, owner)).status).toBe(200);
  expect((await call({ action: 'pin_login', username: 'ali', pin: '6402' })).status).toBe(401);
});

it('a cashier makes no accounts, and nobody does without signing in', async () => {
  expect((await call({ action: 'create_staff', username: 'bob', name: 'B', role: 'cashier', pin: '7391' }, cashier)).status).toBe(403);
  expect((await call({ action: 'create_staff' })).status).toBe(401);
});

it('the owner changes the password; the sign-in used for the check is ended', async () => {
  const next = 'another-made-up-1';
  expect((await call({ action: 'change_own_password', current_password: 'wrong-password', new_password: next }, owner)).status).toBe(401);
  expect((await call({ action: 'change_own_password', current_password: PASSWORD, new_password: next }, owner)).status).toBe(200);
  expect(signedOut).toHaveLength(1);
});

it('five wrong passwords lock the sign-in, also for the right one', async () => {
  for (let i = 0; i < 5; i++) await call({ action: 'owner_login', ...(i % 2 ? { email: 'owner1@test.invalid' } : { username: 'owner1' }), password: `wrong-${i}` });
  // Username and e-mail count together.
  expect((await call({ action: 'owner_login', username: 'owner1', password: PASSWORD })).status).toBe(429);
  expect((await call({ action: 'owner_login', email: 'owner1@test.invalid', password: PASSWORD })).status).toBe(429);
});
