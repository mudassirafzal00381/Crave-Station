// Practice mode: `npm run demo`. Opens the real app in three windows (till,
// kitchen, owner's phone) on a made-up shop that exists only in the memory of
// this program. Nothing is sent to the internet and nothing is kept: closing
// the windows ends the practice, the next start is fresh.
import { chromium } from '@playwright/test';
import { build, preview, runnerImport } from 'vite';

const PORT = 5176, outDir = 'node_modules/.demo-build';
const headless = process.argv.includes('--check');   // starts, signs in once, stops
console.log('Preparing the practice shop (about a minute)...');
const { module: m } = await runnerImport('./e2e/mockSupabase.ts', { logLevel: 'error' });
Object.assign(process.env, { CRAVE_SUPABASE_URL: m.MOCK_SUPABASE_URL, CRAVE_SUPABASE_PUBLISHABLE_KEY: 'practice-only' });
await build({ build: { outDir, emptyOutDir: true }, logLevel: 'error' });
const server = await preview({ build: { outDir }, preview: { port: PORT, strictPort: true }, logLevel: 'error' });

let browser;
for (const channel of process.platform === 'win32' ? ['msedge', 'chrome'] : [undefined, 'chrome']) {
  try { browser = await chromium.launch({ headless, channel }); break; } catch (e) { if (channel === 'chrome') throw e; }
}
const open = async viewport => (await browser.newContext({ viewport })).newPage();
const till = await open({ width: 1280, height: 800 });
const mock = await m.MockSupabase.start(till, { demo: true });
const kitchen = await open({ width: 1024, height: 768 });
const owner = await open({ width: 390, height: 844 });
for (const p of [kitchen, owner]) await mock.attach(p);
const address = `http://localhost:${PORT}`;
await Promise.all([till.goto(`${address}/login`), kitchen.goto(`${address}/login`), owner.goto(`${address}/owner/login`)]);

const stop = async () => { await browser.close().catch(() => undefined); await server.close(); process.exit(0); };
if (headless) {
  await till.getByLabel('Username').fill(m.CASHIER.username);
  for (const d of m.CASHIER.pin) await till.getByRole('button', { name: d, exact: true }).click();
  await till.getByRole('button', { name: 'Sign in' }).click();
  await till.getByRole('button', { name: /Table 3, occupied/ }).waitFor();
  console.log('PRACTICE MODE WORKS: the cashier is signed in and table 3 has an order.');
  await stop();
}
console.log(`
PRACTICE ONLY - made-up accounts, made-up numbers.
  Cashier   ${m.CASHIER.username} / PIN ${m.CASHIER.pin}
  Manager   ${m.MANAGER.username} / PIN ${m.MANAGER.pin}   (also approves discounts and refunds)
  Kitchen   ${m.KITCHEN.username} / PIN ${m.KITCHEN.pin}
  Owner     ${m.OWNER.email} / ${m.OWNER.password}

Type "off" + Enter: the internet is gone. "on" + Enter: it is back.
Close all windows or press Ctrl+C to end.
`);
const code = () => process.stdout.write(`\rCode of the owner's authenticator app now: ${m.totp(m.OWNER.totp)}   `);
code(); setInterval(code, 5000);
process.stdin.on('data', async d => {
  const word = String(d).trim().toLowerCase();
  if (word !== 'off' && word !== 'on') return;
  mock.down = word === 'off';
  for (const p of [till, kitchen, owner]) if (!p.isClosed()) await p.context().setOffline(mock.down);
  console.log(mock.down ? 'Internet OFF' : 'Internet ON');
});
browser.on('disconnected', stop);
for (const p of [till, kitchen, owner]) p.on('close', () => { if ([till, kitchen, owner].every(x => x.isClosed())) void stop(); });
process.on('SIGINT', stop);
