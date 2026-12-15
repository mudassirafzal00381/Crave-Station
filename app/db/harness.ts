// A real Postgres (PGlite, in memory) with the base schema and every migration
// of this repo, plus small stand-ins for what Supabase adds (auth, roles).
// Lets CI prove the billing rules without touching the live database.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pgDump } from '@electric-sql/pglite-tools/pg_dump';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const MIGRATIONS = repo + 'supabase/migrations/';

/** The parts of Supabase Auth that a new project has anyway and that are not in a backup. */
const SIGN_IN = `create type auth.aal_level as enum ('aal1', 'aal2', 'aal3'); create type auth.factor_status as enum ('unverified', 'verified');
  create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz default now(),
    factor_id uuid, aal auth.aal_level default 'aal1', not_after timestamptz, refreshed_at timestamp, user_agent text, ip inet);
  create table auth.mfa_factors (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, friendly_name text, factor_type text not null default 'totp',
    status auth.factor_status not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), secret text);
`;

const SUPABASE_STUBS = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema extensions; create extension pgcrypto with schema extensions;
  create schema auth;
  create table auth.users (id uuid primary key, email text, encrypted_password text, banned_until timestamptz);
  create table auth.identities (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, provider text, provider_id text);
  ${SIGN_IN}  create function auth.uid() returns uuid language sql stable as $$
    select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
  grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
  create publication supabase_realtime;`;

export const migrationFiles = () => readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();
export const migrationSql = (file: string) => readFileSync(MIGRATIONS + file, 'utf8');

/** The files with the menu and brand of this client; a new client leaves them out (docs/NEW_CLIENT_SETUP.md). */
export const CLIENT_ONLY = [6, 8, 9, 28, 29, 33];
/** The tests were written with the menu of 0008. The menu on sale (0028, 0029) and its recipes (0033) have their own tests, newMenu and menuRecipes.db.test.ts. */
const MENU_ON_SALE = [28, 29, 33];

/** All migrations up to and including `last` (a number such as 12), or all of them, without those in `skip`. */
export async function createDb(last = Infinity, skip: number[] = MENU_ON_SALE): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUBS);
  await db.exec(readFileSync(repo + 'supabase_schema.sql', 'utf8'));
  for (const f of migrationFiles()) {
    if (Number(f.slice(0, 4)) > last) break;
    if (skip.includes(Number(f.slice(0, 4)))) continue;
    try {
      await db.exec(migrationSql(f));
    } catch (e) {
      throw new Error(`${f}: ${(e as Error).message}`, { cause: e });
    }
  }
  if (process.env.SQL_COVERAGE) await countCalls(db, process.env.SQL_COVERAGE);
  return db;
}

/** SQL_COVERAGE=<folder>: how often each database function ran; scripts/sql-coverage.mjs adds the files up. */
async function countCalls(db: PGlite, folder: string) {
  await db.exec(`alter database postgres set track_functions = 'all'; set track_functions = 'all'`);
  const close = db.close.bind(db);
  db.close = async () => {
    await db.exec('rollback; select pg_stat_force_next_flush()').catch(() => undefined);
    const { rows } = await db.query(`select n.nspname || '.' || p.proname as name, p.prorettype = 'trigger'::regtype as is_trigger, coalesce(s.calls, 0)::int as calls
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace left join pg_stat_user_functions s on s.funcid = p.oid
      where n.nspname in ('public', 'private')`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${folder}/${crypto.randomUUID()}.json`, JSON.stringify(rows));
    await close();
  };
}

/** The code of the daily backup, as GitHub runs it (backup/lib.mjs). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BackupLib = any;
export const backupLib = (name = 'lib.mjs'): Promise<BackupLib> => import(/* @vite-ignore */ pathToFileURL(repo + 'backup/' + name).href);
/** What backup/*.mjs expects of a connection. The pg driver sends several statements at once as they are; PGlite has a function of its own for that. */
export const pgClient = (pg: PGlite) => ({ pg, query: async (sql: string, params?: unknown[]) => (params ? pg.query<Record<string, unknown>>(sql, params) : (await pg.exec(sql)).at(-1) ?? { rows: [] }) });
/** This pg_dump shares our only connection and leaves its transaction open. */
export async function readBackup(db: PGlite): Promise<BackupLib> {
  return (await backupLib()).collect(pgClient(db), async (args: string[]) => {
    const f = await pgDump({ pg: db, args });
    await db.exec('rollback; reset all');
    return f.text();
  }, 'abcdefghijklmnopqrst');
}
/** Encrypts and decrypts a backup of db and restores it into an empty Postgres. */
export async function restoredCopy(db: PGlite): Promise<PGlite> {
  const lib = await backupLib(), pass = 'made-up passphrase for tests only';
  const bundle = lib.decrypt(lib.encrypt(await readBackup(db), pass), pass);
  const t = pgClient(await PGlite.create({ extensions: { pgcrypto } }));
  await lib.imitateSupabase(t, bundle.manifest);
  await lib.restore(t, bundle);
  await t.pg.exec(SIGN_IN + 'grant usage on schema auth to authenticated');
  return t.pg;
}

/** session and aal: which sign-in as() uses; normally a finished one. */
export interface TestUser { id: string; username: string; role: string; pin: string | null; session?: string; aal?: string }

/** A sign-in of this user: aal1 = password or PIN only, aal2 = with a code from the authenticator app. */
export async function addSession(db: PGlite, user: TestUser, aal: 'aal1' | 'aal2', id: string = crypto.randomUUID()): Promise<TestUser> {
  await db.query('insert into auth.sessions (id, user_id, aal) values ($1, $2, $3::auth.aal_level)', [id, user.id, aal]);
  return { ...user, session: id, aal };
}
export async function addFactor(db: PGlite, userId: string, status = 'verified', id: string = crypto.randomUUID()): Promise<string> {
  await db.query('insert into auth.mfa_factors (id, user_id, status) values ($1, $2, $3::auth.factor_status)', [id, userId, status]);
  return id;
}

export async function addUser(db: PGlite, username: string, role: string, pin: string | null): Promise<TestUser> {
  const id = crypto.randomUUID();
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, username + '@test.invalid']);
  await db.query(
    `insert into public.profiles (user_id, username, name, role, pin_hash)
     values ($1, $2, $3, $4, case when $5::text is null then null else public.hash_pin($5) end)`,
    [id, username, username.toUpperCase(), role, pin]);
  // The owner of the tests has switched on the second step (optional since 0031), the stricter case.
  if (role === 'owner') await addFactor(db, id);
  return addSession(db, { id, username, role, pin }, role === 'owner' ? 'aal2' : 'aal1');
}

/** Runs SQL exactly as the app's database user does: role authenticated + JWT claims. */
export async function as<T = Record<string, unknown>>(db: PGlite, user: TestUser | null, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claims', $1, true), set_config('request.headers', $2, true)`,
      [user ? JSON.stringify({ sub: user.id, role: 'authenticated', session_id: user.session, aal: user.aal }) : '', JSON.stringify({ 'user-agent': 'vitest', 'x-forwarded-for': '10.0.0.7' })]);
    await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

/** Opens a shift, without which the database takes no order and no payment. */
export async function openShift(db: PGlite, user: TestUser, opening = 0, device = ''): Promise<number> {
  const [r] = await as<{ id: number }>(db, user, 'select public.open_shift(gen_random_uuid(), $1::numeric, $2, $3) as id', [opening, '', device]);
  return Number(r!.id);
}
/** Counts and closes it; without an amount, exactly what should be there. */
export async function closeShift(db: PGlite, user: TestUser, id: number, counted?: number): Promise<Record<string, unknown>> {
  const sum = counted ?? (await db.query<{ e: number }>('select expected_cash::float as e from private.shift_figures($1)', [id])).rows[0]!.e;
  return (await as<{ r: Record<string, unknown> }>(db, user, 'select public.close_shift($1, $2::numeric) as r', [id, sum]))[0]!.r;
}
