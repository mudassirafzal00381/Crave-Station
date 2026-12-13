// `npm run test:coverage`: all Vitest tests (units and database rules) with two
// summaries: lines of TypeScript, and functions of the database that ran.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const folder = 'node_modules/.sql-coverage';
rmSync(folder, { recursive: true, force: true });
const run = args => spawnSync(process.execPath, args, { stdio: 'inherit', env: { ...process.env, SQL_COVERAGE: folder } }).status ?? 1;
const failed = run(['node_modules/vitest/vitest.mjs', 'run', '--coverage']);
run(['scripts/sql-coverage.mjs', folder]);
process.exitCode = failed;
