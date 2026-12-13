// Which database functions did the tests run? coverage.mjs writes one
// file per test database (db/harness.ts); this adds them up.
import { readdirSync, readFileSync } from 'node:fs';

const folder = process.argv[2];
const calls = new Map();
for (const f of readdirSync(folder)) for (const r of JSON.parse(readFileSync(`${folder}/${f}`, 'utf8'))) {
  const x = calls.get(r.name) ?? { n: 0, trigger: r.is_trigger };
  x.n += r.calls; calls.set(r.name, x);
}
const total = [...calls];
console.log('\nDatabase functions run by the tests (Postgres does not count one that ends in a refusal)');
for (const [label, pick] of [
  ['public (what the app may call)', ([n, x]) => n.startsWith('public.') && !x.trigger],
  ['private (the rules behind them)', ([n, x]) => n.startsWith('private.') && !x.trigger],
  ['triggers', ([, x]) => x.trigger],
]) {
  const list = total.filter(pick), run = list.filter(([, x]) => x.n > 0);
  console.log(`  ${label.padEnd(34)} ${String(run.length).padStart(3)} of ${String(list.length).padStart(3)}   ${(run.length * 100 / list.length).toFixed(1)}%`);
  const missing = list.filter(([, x]) => x.n === 0).map(([n]) => n.split('.')[1]).sort();
  if (missing.length) console.log(`    not run: ${missing.join(', ')}`);
}
