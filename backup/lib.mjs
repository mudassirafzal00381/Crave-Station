// Shared parts of the backup and the restore: encryption, the storage, what
// belongs in a backup, and the proof that a restored database is the same one.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

/** Everything of ours. From Supabase's own schemas only the accounts are taken. */
export const SCHEMAS = ['public', 'private', 'supabase_migrations'];
export const AUTH_TABLES = ['users', 'identities'];

// ── Encryption ─────────────────────────────────────────────────────────────
// File = "CRAVEBK1" | salt (16) | nonce (12) | AES-256-GCM of the zipped text | tag (16).
// The key is made from the passphrase with scrypt (N 2^17, r 8, p 1). GCM also
// notices every changed byte and a wrong passphrase.
const MAGIC = Buffer.from('CRAVEBK1');
const MIN_PASSPHRASE = 20;
const keyOf = (passphrase, salt) => scryptSync(passphrase.normalize('NFKC'), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });

export function checkPassphrase(p) {
  if (!p || p.trim().length < MIN_PASSPHRASE) throw new Error(`BACKUP_PASSPHRASE must have at least ${MIN_PASSPHRASE} characters`);
  return p.trim();
}

export function encrypt(bundle, passphrase) {
  const salt = randomBytes(16), nonce = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(checkPassphrase(passphrase), salt), nonce);
  c.setAAD(MAGIC);
  const body = Buffer.concat([c.update(gzipSync(JSON.stringify(bundle), { level: 9 })), c.final()]);
  return Buffer.concat([MAGIC, salt, nonce, body, c.getAuthTag()]);
}

export function decrypt(file, passphrase) {
  if (file.length < 60 || !file.subarray(0, 8).equals(MAGIC)) throw new Error('This is not a backup file of this system');
  const d = createDecipheriv('aes-256-gcm', keyOf(checkPassphrase(passphrase), file.subarray(8, 24)), file.subarray(24, 36));
  d.setAAD(MAGIC);
  d.setAuthTag(file.subarray(-16));
  let zipped;
  try { zipped = Buffer.concat([d.update(file.subarray(36, -16)), d.final()]); } catch { throw new Error('Wrong passphrase, or the file was damaged or changed'); }
  return JSON.parse(gunzipSync(zipped).toString('utf8'));
}
export const sha256 = data => createHash('sha256').update(data).digest('hex');

// ── Names and how long files are kept ──────────────────────────────────────
export const KEEP_DAYS = 30;
/** However old they are: if the backup stops working, the last ones stay. */
const KEEP_AT_LEAST = 7;
const NAME = /^crave-station-(\d{4})-(\d\d)-(\d\d)T(\d\d)(\d\d)(\d\d)Z\.backup$/;
export const backupName = (at = new Date()) => `crave-station-${at.toISOString().slice(0, 19).replace(/:/g, '')}Z.backup`;
export function backupTime(name) {
  const m = NAME.exec(name);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}
/** Which of these files may go. Anything with another name is never touched. */
export function tooOld(names, now = Date.now()) {
  const ours = names.filter(n => backupTime(n) !== null).sort((a, b) => backupTime(b) - backupTime(a));
  return ours.slice(KEEP_AT_LEAST).filter(n => backupTime(n) < now - KEEP_DAYS * 86_400_000);
}

// ── Looking at a database ──────────────────────────────────────────────────
const q = name => '"' + name.replace(/"/g, '""') + '"';

/** Same session settings everywhere, so the same data gives the same text. */
export const STEADY = `set timezone = 'UTC'; set datestyle = 'ISO, YMD'; set intervalstyle = 'postgres'; set bytea_output = 'hex'; set extra_float_digits = 1; set search_path = pg_catalog`;

/** Number of rows and a checksum (whatever their order) of every table. */
export async function tableStats(db) {
  const { rows } = await db.query(`select n.nspname as s, c.relname as t from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and (n.nspname in (${SCHEMAS.map(s => `'${s}'`).join(', ')}) or (n.nspname = 'auth' and c.relname in (${AUTH_TABLES.map(t => `'${t}'`).join(', ')}))) order by 1, 2`);
  const out = {};
  for (const { s, t } of rows) {
    // Supabase adds columns to its own tables now and then: there only what matters is compared.
    const text = s !== 'auth' ? 'x::text' : t === 'users' ? `concat_ws('|', x.id, x.email, x.encrypted_password, x.banned_until)` : `concat_ws('|', x.user_id, x.provider, x.provider_id)`;
    const r = (await db.query(`select count(*)::text as n, coalesce(sum(('x' || substr(md5(${text}), 1, 15))::bit(60)::bigint), 0)::text as h from ${q(s)}.${q(t)} x`)).rows[0];
    out[`${s}.${t}`] = [Number(r.n), r.h];
  }
  return out;
}

const OURS = `('public', 'private')`;
const acl = (column, kind, owner) => `(select pg_catalog.string_agg(a.grantee::regrole::text || ':' || a.privilege_type, ',' order by a.grantee::regrole::text collate "C", a.privilege_type collate "C")
  from pg_catalog.aclexplode(coalesce(${column}, pg_catalog.acldefault('${kind}', ${owner}))) a)`;
/** Rules, rights and structure: one line each (a restored view writes "'x'::text AS text" for "'x'::text"). These decide who may do what, so they must survive. */
const RULES = `
  select 'function ' || p.oid::regprocedure || ' ' || md5(p.prosrc) || ' definer=' || p.prosecdef || ' ' || coalesce(p.proconfig::text, '') || ' ' || ${acl('p.proacl', 'f', 'p.proowner')} as line
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname in ${OURS}
  union all select 'table ' || c.oid::regclass || ' ' || c.relkind::text || ' rls=' || c.relrowsecurity || ' ' || coalesce(c.reloptions::text, '') || ' ' || ${acl('c.relacl', 'r', 'c.relowner')}
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${OURS} and c.relkind in ('r', 'v', 'm')
  union all select 'view ' || c.oid::regclass || ' ' || md5(pg_catalog.regexp_replace(pg_catalog.pg_get_viewdef(c.oid), '::text AS text\\M', '::text', 'g'))
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${OURS} and c.relkind = 'v'
  union all select 'column ' || a.attrelid::regclass || '.' || a.attname || ' ' || pg_catalog.format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' ' || a.attidentity::text || a.attgenerated::text || ' ' || coalesce(pg_catalog.pg_get_expr(d.adbin, d.adrelid), '') || ' ' || coalesce(a.attacl::text, '')
    from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where n.nspname in ${OURS} and c.relkind in ('r', 'v') and a.attnum > 0 and not a.attisdropped
  union all select 'policy ' || schemaname || '.' || tablename || ' ' || policyname || ' ' || permissive || ' ' || roles::text || ' ' || cmd || ' ' || coalesce(qual, '') || ' | ' || coalesce(with_check, '') from pg_catalog.pg_policies where schemaname in ${OURS}
  union all select 'trigger ' || pg_catalog.pg_get_triggerdef(t.oid) || ' ' || t.tgenabled::text from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${OURS} and not t.tgisinternal
  union all select 'constraint ' || k.conrelid::regclass || ' ' || k.conname || ' ' || pg_catalog.pg_get_constraintdef(k.oid) from pg_catalog.pg_constraint k join pg_catalog.pg_namespace n on n.oid = k.connamespace where n.nspname in ${OURS} and k.conrelid <> 0 and k.contype <> 'n'
  union all select 'index ' || indexdef from pg_catalog.pg_indexes where schemaname in ${OURS}
  union all select 'realtime ' || schemaname || '.' || tablename from pg_catalog.pg_publication_tables where pubname = 'supabase_realtime' and schemaname in ${OURS}`;
export const rules = async db => (await db.query(RULES)).rows.map(r => r.line).sort();
/** Identity columns go on with the next number. */
async function sequences(db) {
  const { rows } = await db.query(`select schemaname || '.' || sequencename as s, coalesce(last_value::text, '') as v from pg_catalog.pg_sequences where schemaname in ${OURS} order by 1`);
  return Object.fromEntries(rows.map(r => [r.s, r.v]));
}

/** What the database is, for the comparison after a restore. */
export async function describe(db) {
  await db.query(STEADY);
  return { tables: await tableStats(db), rules: await rules(db), sequences: await sequences(db) };
}
const colsOf = async (db, table) => (await db.query(`select a.attname as name, pg_catalog.format_type(a.atttypid, a.atttypmod) as type from pg_catalog.pg_attribute a
  where a.attrelid = 'auth.${table}'::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' order by a.attnum`)).rows;

/** The plain content of a backup. dump(args) runs pg_dump with these arguments on the same snapshot. */
export async function collect(db, dump, source) {
  const is = await describe(db);
  const authColumns = {};
  for (const t of AUTH_TABLES) authColumns[t] = await colsOf(db, t);
  const inserts = ['--no-owner', '--column-inserts', '--rows-per-insert=200'];
  // Structure before the data, the data, and what comes after it (triggers, rules, rights).
  const part = section => dump([...inserts, `--section=${section}`, ...SCHEMAS.map(s => `--schema=${s}`)]);
  const before = await part('pre-data'), data = await part('data'), after = await part('post-data');
  const accounts = await dump([...inserts, '--data-only', ...AUTH_TABLES.map(t => `--table=auth.${t}`)]);
  if (!before.includes('CREATE TABLE public.bills') || !/INSERT INTO public\.business_settings/.test(data) || !after.includes('CREATE POLICY') || !/INSERT INTO auth\.users/.test(accounts)) throw new Error('pg_dump returned an incomplete backup');
  const tables = Object.values(is.tables);
  return {
    manifest: { version: 1, madeAt: new Date().toISOString(), source, tableCount: tables.length, rowCount: tables.reduce((n, t) => n + t[0], 0), authColumns, ...is },
    before, data, after, accounts,
  };
}

// ── Restore ────────────────────────────────────────────────────────────────
/** Takes out what only psql understands: its first and last command, with a random word that is new in every dump. */
export function plain(sql) {
  const word = /^\\restrict ([A-Za-z0-9]+)$/m.exec(sql)?.[1];
  return word ? sql.split('\n').filter(l => l !== `\\restrict ${word}` && l !== `\\unrestrict ${word}`).join('\n') : sql;
}
/** Takes out what a new Supabase project has already. Only for the structure, never for the data. */
const usable = sql => plain(sql).split('\n').filter(l => !/^CREATE SCHEMA public;$/.test(l) && !/^COMMENT ON SCHEMA public IS /.test(l)
  && !/^ALTER DEFAULT PRIVILEGES FOR ROLE (?!postgres )/.test(l)).join('\n');

/** Nothing of ours may be there yet. */
export async function checkBlank(db) {
  const { rows: [r] } = await db.query(`select
    (select count(*) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm'))::int as tables,
    (select count(*) from pg_catalog.pg_namespace where nspname in ('private', 'supabase_migrations'))::int as schemas,
    (to_regclass('auth.users') is not null) as auth`);
  if (!r.auth) throw new Error('The target is not a Supabase project (no table auth.users)');
  const { rows: [u] } = await db.query('select count(*)::int as n from auth.users');
  if (r.tables || r.schemas || u.n) throw new Error(`The target is not blank: ${r.tables} tables in public, ${r.schemas} of our schemas, ${u.n} accounts. Nothing was changed. Use a new project.`);
}

/** Puts the backup into a blank database, all or nothing, and compares the result with the original. */
export async function restore(db, bundle) {
  const m = bundle.manifest;
  if (m?.version !== 1) throw new Error('This backup was made by another version');
  await checkBlank(db);
  await db.query('begin');
  try {
    await db.query(`create extension if not exists pgcrypto with schema extensions`);
    // A new project gives everybody rights on every new function and table. The
    // backup brings its own rights; these would come on top of them.
    await db.query(`alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
      alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
      alter default privileges in schema public revoke all on functions from anon, authenticated, service_role`);
    await db.query(plain(bundle.accounts));
    await db.query(usable(bundle.before));
    await db.query(plain(bundle.data));
    await db.query(usable(bundle.after));
    const live = m.rules.filter(l => l.startsWith('realtime ')).map(l => l.slice(9));
    for (const t of live) await db.query(`alter publication supabase_realtime add table ${t.split('.').map(q).join('.')}`);
    const is = await describe(db);
    const wrong = differences(m, is);
    if (wrong.length) throw new Error(`The restored database is not the same as the original, so it was not kept:\n  ${wrong.slice(0, 20).join('\n  ')}`);
    await db.query('commit');
  } catch (e) {
    await db.query('rollback').catch(() => undefined);
    throw e;
  }
  await db.query(`reset all`);
  await db.query(`notify pgrst, 'reload schema'`);
  return m;
}

export function differences(a, b) {
  const out = [];
  for (const part of ['tables', 'sequences']) {
    for (const k of new Set([...Object.keys(a[part]), ...Object.keys(b[part])])) {
      if (String(a[part][k]) !== String(b[part][k])) out.push(`${part} ${k}: ${a[part][k] ?? 'missing'} became ${b[part][k] ?? 'missing'}`);
    }
  }
  const before = new Set(a.rules), after = new Set(b.rules);
  for (const l of before) if (!after.has(l)) out.push(`lost: ${l.slice(0, 300)}`);
  for (const l of after) if (!before.has(l)) out.push(`new: ${l.slice(0, 300)}`);
  return out;
}

/** Makes an empty Postgres look like a new Supabase project, as far as a restore needs it (only for the daily test). */
export async function imitateSupabase(db, manifest) {
  const cols = t => manifest.authColumns[t].map(c => `${q(c.name)} ${/^[a-z0-9 ()]+(\[\])?$/.test(c.type) ? c.type : 'text'}${c.name === 'id' ? ' primary key' : ''}`).join(', ');
  await db.query(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema extensions; create extension pgcrypto with schema extensions;
    create schema auth;
    create table auth.users (${cols('users')});
    create table auth.identities (${cols('identities')});
    create function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
    create publication supabase_realtime;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role`);
}

// ── Storage: anything that speaks S3 (Backblaze B2, Cloudflare R2, Amazon) ──
export async function storage(env) {
  const { AwsClient } = await import('aws4fetch');
  const endpoint = need(env, 'BACKUP_S3_ENDPOINT').replace(/\/+$/, '').replace(/^(?!https?:)/, 'https://');
  if (!endpoint.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(endpoint)) throw new Error('BACKUP_S3_ENDPOINT must start with https://');
  const region = /s3[.-]([a-z]{2}-[a-z0-9-]+)\./.exec(endpoint)?.[1] ?? 'auto';
  const aws = new AwsClient({ accessKeyId: need(env, 'BACKUP_S3_KEY_ID'), secretAccessKey: need(env, 'BACKUP_S3_SECRET'), service: 's3', region, retries: 4 });
  const root = `${endpoint}/${encodeURIComponent(need(env, 'BACKUP_S3_BUCKET'))}`;
  const ask = async (what, url, init) => {
    const r = await aws.fetch(url, init);
    if (!r.ok) throw new Error(`The storage refused to ${what}: ${r.status} ${/<Code>([^<]+)/.exec(await r.text())?.[1] ?? ''}`.trim());
    return r;
  };
  return {
    put: (name, body) => ask('save the file', `${root}/${name}`, { method: 'PUT', body, headers: { 'content-type': 'application/octet-stream', 'x-amz-content-sha256': sha256(body) } }),
    get: async name => Buffer.from(await (await ask('read the file', `${root}/${name}`)).arrayBuffer()),
    remove: name => ask('delete an old file', `${root}/${name}`, { method: 'DELETE' }),
    async list() {
      const names = [];
      for (let token = ''; ;) {
        const xml = await (await ask('list the files', `${root}?list-type=2&prefix=crave-station-${token && `&continuation-token=${encodeURIComponent(token)}`}`)).text();
        names.push(...[...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map(m => m[1]));
        token = /<NextContinuationToken>([^<]+)</.exec(xml)?.[1] ?? '';
        if (!token) return names;
      }
    },
  };
}

export function need(env, name) {
  const v = env[name]?.trim();
  if (!v) throw new Error(`The secret ${name} is missing`);
  return v;
}

/** The project a connection address belongs to: postgres.<ref>@pooler, or db.<ref>.supabase.co. */
export function projectOf(address) {
  const u = new URL(address);
  return /^[a-z]+\.([a-z0-9]{20})$/.exec(decodeURIComponent(u.username))?.[1] ?? /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(u.hostname)?.[1] ?? null;
}
