// @vitest-environment node
// The daily backup from beginning to end, without any account: five weeks of
// made-up trading → pg_dump → encryption → an S3 server on this PC → restore
// into an empty Postgres → the app's own functions work on the result.
// The code is the one GitHub runs (backup/*.mjs).
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { pgDump } from '@electric-sql/pglite-tools/pg_dump';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { addUser, as, createDb, type TestUser } from './harness';
import { seedMonths } from './seedMonths';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const load = (name: string): Promise<Any> => import(/* @vite-ignore */ new URL(`../../backup/${name}`, import.meta.url).href);
const PASS = 'made-up passphrase for tests only';

let lib: Any, backup: Any, db: PGlite, owner: TestUser, ali: TestUser, s3: Server, env: Record<string, string>;
const files = new Map<string, Buffer>();

/** The pg driver sends a text with several statements as it is; PGlite has a function of its own for that. */
const client = (pg: PGlite) => ({ pg, query: async (sql: string, params?: unknown[]) => (params ? pg.query<Any>(sql, params) : (await pg.exec(sql)).at(-1) ?? { rows: [] }) });
const blank = async () => client(await PGlite.create({ extensions: { pgcrypto } }));
/** This pg_dump shares our only connection and leaves its transaction open. */
const dumpOf = (pg: PGlite) => async (args: string[]) => { const f = await pgDump({ pg, args }); await pg.exec('rollback; reset all'); return f.text(); };
const read = () => lib.collect(client(db), dumpOf(db), 'abcdefghijklmnopqrst');
const target = async (m: Any) => { const t = await blank(); await lib.imitateSupabase(t, m); return t; };

beforeAll(async () => {
  lib = await load('lib.mjs'); backup = await load('backup.mjs');
  db = await createDb();
  owner = await addUser(db, 'boss', 'owner', null);
  const sara = await addUser(db, 'sara', 'manager', '7391');
  ali = await addUser(db, 'ali', 'cashier', '4826');
  await db.query(`insert into auth.identities (id, user_id, provider, provider_id) select gen_random_uuid(), id, 'email', id::text from auth.users`);
  await seedMonths(db, { owner, manager: sara, cashiers: [ali, await addUser(db, 'sana', 'cashier', '6402')] }, { days: 34, billsPerDay: 7, billsToday: 12 });
  // (The pg_dump of this test drops every line that begins with \restrict, also inside a text; the real one does not.)
  await db.query(`update public.business_settings set address = E'Line 1\\n-- ''x''; \\\\restrict abc\\nلاہور 🍕' where id = 1`);

  // As much of S3 as the backup uses; it checks the key and the checksum.
  s3 = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', d => parts.push(d as Buffer));
    req.on('end', () => {
      const body = Buffer.concat(parts), url = new URL(req.url!, 'http://x'), name = url.pathname.split('/')[2] ?? '';
      if (!req.headers.authorization?.includes('Credential=key-id/')) return res.writeHead(403).end('<Code>InvalidAccessKeyId</Code>');
      if (req.method === 'PUT') {
        if (req.headers['x-amz-content-sha256'] !== createHash('sha256').update(body).digest('hex')) return res.writeHead(400).end('<Code>XAmzContentSHA256Mismatch</Code>');
        files.set(name, body); return res.end();
      }
      if (req.method === 'DELETE') { files.delete(name); return res.writeHead(204).end(); }
      if (name) return files.has(name) ? res.end(files.get(name)) : res.writeHead(404).end('<Code>NoSuchKey</Code>');
      // Two pages, to see that all are read.
      const all = [...files.keys()].sort(), page = url.searchParams.get('continuation-token') ? all.slice(3) : all.slice(0, 3);
      res.end(page.map(k => `<Contents><Key>${k}</Key></Contents>`).join('') + (page.length && all.length > 3 && !url.searchParams.get('continuation-token') ? '<NextContinuationToken>a+b/c=</NextContinuationToken>' : ''));
    });
  });
  await new Promise<void>(ok => s3.listen(0, '127.0.0.1', ok));
  env = { BACKUP_S3_ENDPOINT: `http://127.0.0.1:${(s3.address() as AddressInfo).port}`, BACKUP_S3_BUCKET: 'bucket', BACKUP_S3_KEY_ID: 'key-id', BACKUP_S3_SECRET: 'made-up' };
}, 300_000);
afterAll(async () => { s3?.close(); await db?.close(); });

describe('the daily backup', () => {
  it('saves, reads back, restores for a test, deletes what is older than 30 days and reports', async () => {
    const day = (n: number) => lib.backupName(new Date(Date.now() - n * 86_400_000)) as string;
    const old = [31, 32, 45, 90].map(day), fresh = [1, 2, 3, 4, 5, 6, 7, 29].map(day);
    for (const n of [...old, ...fresh, 'crave-station-notes.txt']) files.set(n, Buffer.from('x'));
    const r = await backup.run({ read, passphrase: PASS, store: await lib.storage(env), testTarget: blank, log: () => undefined });
    expect(r).toMatchObject({ tested: true, kept: 10 });
    expect([...files.keys()].sort()).toEqual([...fresh, 'crave-station-notes.txt', r.name].sort());
    expect(r.rows).toBeGreaterThan(3000);

    await backup.report(client(db), { ok: true, ...r });
    const s = async () => (await as<{ r: Any }>(db, owner, 'select public.backup_status() as r'))[0]!.r;
    expect(await s()).toMatchObject({ late: false, restore_tested: true, kept: 10, size_bytes: r.size });
    await backup.report(client(db), { ok: false, note: 'The storage refused to save the file: 403' });
    expect((await s()).failed.note).toContain('403');
  }, 240_000);

  it('cannot be read without the passphrase, nor changed unnoticed', async () => {
    const file = [...files].find(([n, b]) => lib.backupTime(n) && b.length > 1000)![1];
    for (const plain of ['public', 'ali', 'CREATE TABLE', 'boss@test']) expect(file.includes(plain)).toBe(false);
    expect(lib.decrypt(file, PASS).manifest.tables['public.bills'][0]).toBeGreaterThan(200);
    expect(() => lib.decrypt(file, PASS + '!')).toThrow('Wrong passphrase');
    const bad = Buffer.from(file); bad[5000] = bad[5000]! ^ 1;
    expect(() => lib.decrypt(bad, PASS)).toThrow('damaged or changed');
    expect(() => lib.decrypt(file.subarray(0, -50), PASS)).toThrow('damaged or changed');
    expect(() => lib.encrypt({}, 'short')).toThrow('at least 20');
  });

  it('a failing upload is an error and deletes nothing', async () => {
    const before = files.size;
    await expect(backup.run({ read, passphrase: PASS, store: await lib.storage({ ...env, BACKUP_S3_KEY_ID: 'other' }), log: () => undefined })).rejects.toThrow('refused to save the file: 403 InvalidAccessKeyId');
    expect(files.size).toBe(before);
    await expect(lib.storage({ ...env, BACKUP_S3_SECRET: ' ' })).rejects.toThrow('BACKUP_S3_SECRET is missing');
  }, 60_000);

  it('takes out only the two commands for psql, not a line of somebody\'s text', () => {
    const sql = "\\restrict a1B\n\nINSERT INTO t VALUES ('x\n\\restrict other\n\\unrestrict\n');\n\\unrestrict a1B\n";
    expect(lib.plain(sql)).toBe("\nINSERT INTO t VALUES ('x\n\\restrict other\n\\unrestrict\n');\n");
  });

  it('keeps the last ones however old they are', () => {
    const names = Array.from({ length: 10 }, (_, i) => lib.backupName(new Date(Date.UTC(2025, 0, 1 + i))));
    expect(lib.tooOld(names, Date.UTC(2026, 0, 1))).toEqual([names[2], names[1], names[0]]);
  });
});

describe('the restored database', () => {
  let bundle: Any, t: Any;
  beforeAll(async () => {
    bundle = await read();
    t = await target(bundle.manifest);
    await lib.restore(t, bundle);
    // The parts of Supabase Auth that a new project has anyway and the accounts sign in with.
    await t.query(`create type auth.aal_level as enum ('aal1', 'aal2', 'aal3'); create type auth.factor_status as enum ('unverified', 'verified');
      create table auth.sessions (id uuid primary key, user_id uuid, created_at timestamptz default now(), updated_at timestamptz default now(), factor_id uuid, aal auth.aal_level, not_after timestamptz, refreshed_at timestamp, user_agent text, ip inet);
      create table auth.mfa_factors (id uuid primary key, user_id uuid, friendly_name text, factor_type text default 'totp', status auth.factor_status, secret text);
      grant usage on schema auth to authenticated`);
  }, 240_000);

  it('works: same dashboard, same rights, and the next bill gets the next number', async () => {
    const pg = t.pg as PGlite;
    const inNew = async (u: TestUser, aal: string) => { await pg.query('insert into auth.sessions (id, user_id, aal) values ($1, $2, $3)', [u.session, u.id, aal]); };
    await inNew(owner, 'aal1');
    await inNew(ali, 'aal1');
    // The authenticator is not in a backup: the owner sets it up again, and sees nothing before that.
    expect((await as<Any>(pg, { ...owner, aal: 'aal1' }, 'select public.my_session() as r'))[0].r.state).toBe('setup_needed');
    expect(await as(pg, { ...owner, aal: 'aal1' }, 'select * from public.bills')).toEqual([]);
    await pg.exec(`update auth.sessions set aal = 'aal2' where user_id = '${owner.id}'; insert into auth.mfa_factors (id, user_id, status) values (gen_random_uuid(), '${owner.id}', 'verified')`);
    const board = async (x: PGlite) => { const r = (await as<Any>(x, owner, 'select public.owner_dashboard() as r'))[0].r; delete r.generated_at; return r; };
    expect(await board(pg)).toEqual(await board(db));
    expect((await pg.query<Any>(`select * from public.staff_pin_check('ali', '4826')`)).rows[0].status).toBe('ok');
    // Strangers have no more rights than in the original.
    const open = (x: PGlite) => x.query<Any>(`select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect((await open(pg)).rows).toEqual((await open(db)).rows);
    expect((await pg.query<Any>('select address from public.business_settings')).rows[0].address).toBe('Line 1\n-- \'x\'; \\restrict abc\nلاہور 🍕');
    const next = async (x: PGlite) => (await x.query<Any>(`select nextval(pg_get_serial_sequence('public.audit_log', 'id'))::text as n`)).rows[0].n;
    expect(await next(pg)).toBe(await next(db));
  }, 120_000);

  it('goes only into a blank project, all or nothing', async () => {
    await expect(lib.restore(t, bundle)).rejects.toThrow('not blank');
    const other = await target(bundle.manifest);
    const damaged = { ...bundle, data: bundle.data.replace(/INSERT INTO public\.audit_log/, 'INSERT INTO public.audit_log_x') };
    await expect(lib.restore(other, damaged)).rejects.toThrow();
    const short = { ...bundle, manifest: { ...bundle.manifest, tables: { ...bundle.manifest.tables, 'public.bills': [1, '1'] } } };
    await expect(lib.restore(other, short)).rejects.toThrow('not the same as the original');
    await lib.checkBlank(other);
  }, 240_000);

  it('knows which project an address belongs to', () => {
    expect(lib.projectOf('postgresql://postgres.abcdefghijklmnopqrst:x@aws-1-ap-south-1.pooler.supabase.com:5432/postgres')).toBe('abcdefghijklmnopqrst');
    expect(lib.projectOf('postgresql://postgres:x@db.abcdefghijklmnopqrst.supabase.co:5432/postgres')).toBe('abcdefghijklmnopqrst');
    expect(lib.projectOf('postgresql://postgres@127.0.0.1:5432/postgres')).toBeNull();
  });
});
