// The daily backup (.github/workflows/backup.yml):
//   read everything in one snapshot → encrypt → upload → read it back →
//   restore that file into an empty Postgres and compare → delete files older
//   than 30 days → tell the database, so the owner's dashboard knows.
// Nothing is written to the database except the one line in backup_log.
// Secrets: see .env.example and docs/RESTORE.md.
import { connect, pgDump } from './connect.mjs';
import { backupName, checkPassphrase, collect, decrypt, encrypt, imitateSupabase, need, projectOf, restore, sha256, storage, tooOld } from './lib.mjs';

const env = process.env;

/** Takes the backup. connections are passed in, so that the tests can use others. */
export async function run({ read, testTarget, store, passphrase, log = console.log }) {
  const bundle = await read();
  const m = bundle.manifest;
  const file = encrypt(bundle, passphrase);
  const name = backupName();
  log(`Read ${m.tableCount} tables with ${m.rowCount} rows; encrypted: ${file.length} bytes`);
  await store.put(name, file);
  const back = await store.get(name);
  if (sha256(back) !== sha256(file)) throw new Error('The uploaded file is not the one that was sent');
  log(`Uploaded and read back: ${name}`);
  let tested = false;
  if (testTarget) {
    const again = decrypt(back, passphrase);
    const db = await testTarget();
    try { await imitateSupabase(db, again.manifest); await restore(db, again); } finally { await db.end?.(); }
    tested = true;
    log('Restored into an empty database: every table, row, rule and right is the same');
  }
  const names = await store.list();
  const gone = tooOld(names);
  for (const n of gone) await store.remove(n);
  if (gone.length) log(`Deleted ${gone.length} file(s) older than 30 days`);
  return { name, size: file.length, sha: sha256(file), tables: m.tableCount, rows: m.rowCount, kept: names.length - gone.length, tested };
}

export async function report(db, r) {
  await db.query(`insert into public.backup_log (ok, file_name, size_bytes, sha256, tables_count, rows_count, kept, restore_tested, note) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [r.ok, r.name ?? '', r.size ?? null, r.sha ?? '', r.tables ?? null, r.rows ?? null, r.kept ?? null, r.tested ?? false, (r.note ?? '').slice(0, 500)]);
}

async function main() {
  const address = need(env, 'BACKUP_DB_URL');
  const tell = async r => {
    const db = await connect(address, 'BACKUP_DB_URL');
    try { await report(db, r); } catch (e) {
      if (e.code !== '42P01') throw e;
      console.log('::warning::The table backup_log is not there yet (migration 0026), so the dashboard does not know of this backup.');
    } finally { await db.end(); }
  };
  try {
    const passphrase = checkPassphrase(env.BACKUP_PASSPHRASE);
    const store = await storage(env);
    const r = await run({
      passphrase, store,
      read: async () => {
        const db = await connect(address, 'BACKUP_DB_URL');
        try {
          await db.query('begin isolation level repeatable read, read only');
          const { rows: [s] } = await db.query('select pg_export_snapshot() as id');
          return await collect(db, pgDump(address, 'BACKUP_DB_URL', s.id), projectOf(address));
        } finally { await db.end(); }
      },
      testTarget: env.BACKUP_TEST_DB_URL ? () => connect(env.BACKUP_TEST_DB_URL, 'BACKUP_TEST_DB_URL') : null,
    });
    await tell({ ok: true, ...r });
    console.log(`Done. ${r.kept} backups are kept.`);
  } catch (e) {
    const note = String(e?.message ?? e).split('\n')[0].replace(/\w+:\/\/\S+/g, '(address)');
    console.log(`::error::Backup failed: ${note}`);
    console.error(e?.message ?? e);
    await tell({ ok: false, note }).catch(x => console.error('The dashboard could not be told:', x.message));
    process.exitCode = 1;
  }
}
if (import.meta.main ?? process.argv[1]?.endsWith('backup.mjs')) await main();
