// Puts a backup into a new, blank Supabase project. docs/RESTORE.md explains
// every step. It refuses a project that is not blank, and the project the
// backup came from.
//   node restore.mjs list                     the backups in the storage
//   node restore.mjs check  <file or name>    opens it and says what is in it
//   node restore.mjs restore <file or name>   into RESTORE_DB_URL
// "latest" is the newest one. Values are read from backup/.env, or the environment.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connect } from './connect.mjs';
import { backupTime, decrypt, need, projectOf, restore, storage } from './lib.mjs';

const file = fileURLToPath(new URL('./.env', import.meta.url));
if (existsSync(file)) process.loadEnvFile(file);
const env = process.env;
const [what, which] = process.argv.slice(2);

async function newestFirst() {
  const names = (await (await storage(env)).list()).filter(n => backupTime(n) !== null);
  return names.sort((a, b) => backupTime(b) - backupTime(a));
}
async function open() {
  if (!which) throw new Error('Which backup? Give a file, a name from the list, or "latest".');
  let data;
  if (existsSync(which)) data = readFileSync(which);
  else {
    const name = which === 'latest' ? (await newestFirst())[0] : which;
    if (!name || backupTime(name) === null) throw new Error(`No such backup: ${which}`);
    console.log(`Downloading ${name}`);
    data = await (await storage(env)).get(name);
  }
  const bundle = decrypt(data, need(env, 'BACKUP_PASSPHRASE'));
  const m = bundle.manifest;
  console.log(`Backup of ${m.madeAt}, project ${m.source}: ${m.tableCount} tables, ${m.rowCount} rows`);
  return bundle;
}

try {
  if (what === 'list') {
    for (const n of await newestFirst()) console.log(`${n}   ${new Date(backupTime(n)).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })} (Pakistan)`);
  } else if (what === 'check') {
    const { manifest } = await open();
    for (const [t, [n]] of Object.entries(manifest.tables)) if (n) console.log(`  ${String(n).padStart(8)}  ${t}`);
  } else if (what === 'restore') {
    const address = need(env, 'RESTORE_DB_URL');
    const bundle = await open();
    if (projectOf(address) && projectOf(address) === bundle.manifest.source) throw new Error('RESTORE_DB_URL is the project this backup came from. Use a new, blank project.');
    const db = await connect(address, 'RESTORE_DB_URL');
    try { await restore(db, bundle); } finally { await db.end(); }
    console.log('RESTORED. Every table, row, rule and right was compared with the original: all the same.');
    console.log('Next: the other steps of docs/RESTORE.md (functions, addresses, keys, two-step sign-in).');
  } else {
    console.log('Use: node restore.mjs list | check <file or name> | restore <file or name>');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`NOT DONE: ${e.message}`);
  process.exitCode = 1;
}
