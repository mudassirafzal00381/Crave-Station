// @vitest-environment node
// The check files for the live project (tests/sql) are run here too, against
// the migrations they were written for and against all of them, so that they
// still fit on the day they are needed. They end with an exception on purpose.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb } from './harness';

const file = (f: string) => readFileSync(fileURLToPath(new URL(`../../tests/sql/${f}`, import.meta.url)), 'utf8');
const AUTH_COLUMNS = `alter table auth.users add column instance_id uuid, add column aud text, add column role text, add column if not exists encrypted_password text,
  add column email_confirmed_at timestamptz, add column created_at timestamptz, add column updated_at timestamptz, add column raw_app_meta_data jsonb, add column raw_user_meta_data jsonb`;

async function run(last: number, files: string[]) {
  const db = await createDb(last);
  await db.exec(AUTH_COLUMNS);
  for (const f of files) {
    const message = await db.exec(file(f)).then(() => 'no exception', (e: Error) => e.message);
    expect(`${f}: ${message}`).toMatch(/RESULT: PASS/);
    await db.exec('rollback').catch(() => undefined);
    expect((await db.query<{ n: number }>('select count(*)::int n from auth.users')).rows[0]!.n).toBe(0);
  }
}

const P5 = 'phase5-billing-check.sql', P6A = 'phase6a-inventory-check.sql', P6B = 'phase6b-purchasing-check.sql', P7 = 'phase7-staff-cash-check.sql',
  P8 = 'phase8-kitchen-check.sql', P9 = 'phase9-dashboard-check.sql', P10 = 'phase10-offline-check.sql', P11 = 'phase11-security-check.sql';
it('before the shifts exist and the kitchen (0013 to 0019)', async () => {
  await run(13, [P5]);
  await run(15, [P5, P6A]);
  await run(17, [P5, P6A, P6B]);
  await run(19, [P5, P6A, P6B, P7]);
}, 120_000);
it('before the owner dashboard (0021)', () => run(21, [P5, P6A, P6B, P7, P8]), 120_000);
it('before working without internet (0023)', () => run(23, [P5, P6A, P6B, P7, P8, P9]), 120_000);
it('before the second step (0025)', () => run(25, [P5, P6A, P6B, P7, P8, P9, P10]), 120_000);
it('with all migrations', () => run(Infinity, [P5, P6A, P6B, P7, P8, P9, P10, P11]), 120_000);
