// Phase 2 done-criteria (b) and (c) against the REAL Supabase project.
//
// Runs only when CRAVE_SUPABASE_URL and CRAVE_SUPABASE_PUBLISHABLE_KEY are set
// (the same values as .env). Uses only the public (publishable) key, exactly
// like an attacker who copied it from the web app would.
//
//   npm run test:live
//
// (c) uses a throw-away username that has no account ("p2-locktest-<random>"),
// so no real staff member is locked. It leaves its failed attempts in
// login_attempts and one 'login_locked' row in audit_log (append-only by
// design). Criterion (a) and the lockout of a real PIN are checked in SQL:
// tests/sql/phase2-rls-check.sql.
const test = require('node:test');
const assert = require('node:assert/strict');

const URL_ = process.env.CRAVE_SUPABASE_URL;
const KEY = process.env.CRAVE_SUPABASE_PUBLISHABLE_KEY;
const skip = !URL_ || !KEY ? 'CRAVE_SUPABASE_URL / CRAVE_SUPABASE_PUBLISHABLE_KEY not set' : false;
const anon = { apikey: KEY, 'Content-Type': 'application/json' };

// Every table the app has in the public schema.
const TABLES = [
  'menu_categories', 'menu_items', 'deals', 'settings', 'tables', 'orders', 'unpaid_bills',
  'sales_ledger', 'expense_ledger', 'cancelled_orders', 'daily_closeouts', 'inventory', 'employees',
  'petty_cash', 'app_users', 'profiles', 'audit_log', 'login_attempts', 'menu_sizes',
  'modifier_groups', 'modifier_options', 'modifier_option_prices', 'deal_components', 'business_settings',
];
// The only columns an anonymous visitor may see: the sign-in screen's brand.
const PUBLIC_BRAND_COLUMNS = ['id', 'name', 'tagline', 'logo_url', 'theme'];

test('(b) anonymous requests read no rows from any table', { skip }, async () => {
  const leaks = [];
  for (const t of TABLES) {
    const res = await fetch(`${URL_}/rest/v1/${t}?select=*&limit=5`, { headers: anon });
    const body = await res.text();
    if (t === 'business_settings') {
      // select=* must be refused; only the public brand columns are readable.
      if (res.ok) leaks.push(`${t}: select=* allowed`);
      const pub = await fetch(`${URL_}/rest/v1/${t}?select=${PUBLIC_BRAND_COLUMNS.join(',')}`, { headers: anon });
      assert.equal(pub.status, 200, 'brand columns stay public');
      for (const col of ['address', 'phone', 'tax_percent', 'receipt_footer']) {
        const r = await fetch(`${URL_}/rest/v1/${t}?select=${col}`, { headers: anon });
        if (r.ok) leaks.push(`${t}.${col} readable`);
      }
      continue;
    }
    if (res.ok) {
      const rows = JSON.parse(body);
      if (Array.isArray(rows) && rows.length) leaks.push(`${t}: ${rows.length} row(s)`);
    }
  }
  assert.deepEqual(leaks, [], 'anonymous data leaks');
});

test('(b) anonymous requests cannot write', { skip }, async () => {
  const id = 9_900_000_000 + Math.floor(Math.random() * 1_000_000);
  const ins = await fetch(`${URL_}/rest/v1/menu_items`, {
    method: 'POST', headers: { ...anon, Prefer: 'return=minimal' },
    body: JSON.stringify({ id, name: 'anon write test', cat: 'Pizzas', price: 1, updated_at: null }),
  });
  assert.ok(!ins.ok, `anonymous insert refused (got ${ins.status})`);
  const upd = await fetch(`${URL_}/rest/v1/menu_items?id=eq.103`, {
    method: 'PATCH', headers: { ...anon, Prefer: 'return=representation' }, body: JSON.stringify({ price: 1 }),
  });
  const changed = upd.ok ? JSON.parse(await upd.text()) : [];
  assert.deepEqual(changed, [], 'anonymous price update changes nothing');
  const del = await fetch(`${URL_}/rest/v1/tables?id=eq.1`, {
    method: 'DELETE', headers: { ...anon, Prefer: 'return=representation' },
  });
  const deleted = del.ok ? JSON.parse(await del.text()) : [];
  assert.deepEqual(deleted, [], 'anonymous delete removes nothing');
});

test('(b) anonymous RPC calls return no data', { skip }, async () => {
  for (const fn of ['staff_pin_check', 'hash_pin', 'complete_setup', 'write_audit', 'sync_table_versions']) {
    const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers: anon, body: '{}' });
    assert.ok(!res.ok, `rpc ${fn} refused for anonymous (got ${res.status})`);
  }
});

test('(c) the 6th wrong PIN is locked out (Edge Function)', { skip }, async () => {
  const username = `p2-locktest-${Math.random().toString(36).slice(2, 8)}`;
  const statuses = [];
  let last;
  for (let i = 1; i <= 6; i++) {
    const res = await fetch(`${URL_}/functions/v1/crave-auth`, {
      method: 'POST', headers: anon, body: JSON.stringify({ action: 'pin_login', username, pin: '0000' }),
    });
    statuses.push(res.status);
    last = await res.json();
  }
  // 1-4: wrong PIN (401). The 5th wrong PIN starts the 5-minute lock (429), so
  // the 6th is refused without even checking the PIN.
  assert.deepEqual(statuses, [401, 401, 401, 401, 429, 429]);
  assert.match(last.error, /Too many wrong PINs/);
  const until = new Date(last.lockedUntil).getTime() - Date.now();
  assert.ok(until > 4 * 60_000 && until <= 5 * 60_000 + 5_000, `locked for ~5 minutes (${Math.round(until / 1000)} s)`);
});
