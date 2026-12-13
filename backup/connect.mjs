// Connections to Postgres: always encrypted, and only to a server that proves
// to be Supabase's (its public root certificate is in this folder).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const CA = fileURLToPath(new URL('./supabase-root-ca.crt', import.meta.url));

function parts(address, name) {
  let u;
  try { u = new URL(address); } catch { throw new Error(`${name} is not a connection address (postgresql://user:password@host:5432/postgres)`); }
  if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname || !u.username) throw new Error(`${name} is not a connection address (postgresql://user:password@host:5432/postgres)`);
  if (u.port === '6543') throw new Error(`${name} uses port 6543 (transaction pooler). Take the address of the "Session pooler" with port 5432.`);
  return {
    host: u.hostname, port: Number(u.port || 5432), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.slice(1) || 'postgres',
    local: ['localhost', '127.0.0.1'].includes(u.hostname),
  };
}

export async function connect(address, name) {
  const { local, ...p } = parts(address, name);
  const db = new pg.Client({ ...p, ssl: local ? false : { ca: readFileSync(CA, 'utf8'), rejectUnauthorized: true }, connectionTimeoutMillis: 30_000, application_name: 'crave-backup' });
  await db.connect();
  return db;
}

/** Runs pg_dump. The password goes through the environment, not the command line. */
export function pgDump(address, name, snapshot) {
  const { local, ...p } = parts(address, name);
  const env = { ...process.env, PGHOST: p.host, PGPORT: String(p.port), PGUSER: p.user, PGPASSWORD: p.password, PGDATABASE: p.database, ...(local ? { PGSSLMODE: 'disable' } : { PGSSLMODE: 'verify-full', PGSSLROOTCERT: CA }) };
  return args => new Promise((resolve, reject) => {
    const run = spawn(process.env.PG_DUMP || 'pg_dump', [...args, `--snapshot=${snapshot}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [], err = [];
    run.stdout.on('data', d => out.push(d));
    run.stderr.on('data', d => err.push(d));
    run.on('error', e => reject(new Error(`pg_dump could not be started: ${e.message}`)));
    run.on('close', code => (code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error(`pg_dump failed: ${Buffer.concat(err).toString('utf8').trim().slice(0, 400)}`))));
  });
}
