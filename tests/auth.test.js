// Phase 2 — renderer/auth.js: role → table access (must match migration
// 0003), idle auto-logout timer, PIN format, staff management rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../renderer/auth.js');

test('cashier may not write menu, prices, stock or back-office tables', () => {
  for (const t of ['menu_items', 'menu_categories', 'deals', 'settings', 'inventory', 'employees',
                   'petty_cash', 'expense_ledger', 'daily_closeouts']) {
    assert.equal(A.canWrite('cashier', t), false, t);
  }
  for (const t of ['orders', 'tables', 'unpaid_bills', 'sales_ledger', 'cancelled_orders']) {
    assert.equal(A.canWrite('cashier', t), true, t);
  }
});

test('kitchen writes orders only; manager and owner write everything listed', () => {
  assert.deepEqual(A.writableTables('kitchen'), ['orders']);
  assert.deepEqual(A.writableTables('owner'), Object.keys(A.TABLE_ACCESS));
  assert.deepEqual(A.writableTables('manager'), Object.keys(A.TABLE_ACCESS));
  assert.equal(A.canRead('kitchen', 'employees'), false);
  assert.equal(A.canRead('cashier', 'employees'), false);
  assert.deepEqual(A.readableTables('nobody'), []);
});

test('TABLE_ACCESS write roles match the INSERT policies in migration 0003', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../supabase/migrations/0003_auth_roles_rls.sql'), 'utf8');
  // Groups as written in the migration.
  const groups = {
    MGR: ['menu_categories', 'menu_items', 'deals', 'settings', 'inventory', 'employees', 'petty_cash', 'expense_ledger', 'daily_closeouts'],
    FOH: ['tables', 'unpaid_bills', 'sales_ledger', 'cancelled_orders'],
  };
  for (const t of groups.MGR) assert.deepEqual(A.TABLE_ACCESS[t].write, ['owner', 'manager'], t);
  for (const t of groups.FOH) assert.deepEqual(A.TABLE_ACCESS[t].write, ['owner', 'manager', 'cashier'], t);
  for (const t of [...groups.MGR, ...groups.FOH, 'orders']) assert.ok(sql.includes(`'${t}'`), `${t} has policies in 0003`);
  assert.ok(!/for delete/i.test(sql), 'migration 0003 creates no DELETE policy');
});

test('screen roles: owner sees admin screens, cashier the order taker screen', () => {
  assert.equal(A.screenRole('owner'), 'Admin');
  assert.equal(A.screenRole('manager'), 'Manager');
  assert.equal(A.screenRole('cashier'), 'Order Taker');
  assert.equal(A.screenRole('kitchen'), 'Kitchen');
  assert.equal(A.screenRole('hacker'), '');
});

test('who may manage whom', () => {
  assert.deepEqual(A.manageableRoles('owner'), ['manager', 'cashier', 'kitchen']);
  assert.deepEqual(A.manageableRoles('manager'), ['cashier', 'kitchen']);
  assert.deepEqual(A.manageableRoles('cashier'), []);
  assert.deepEqual(A.manageableRoles('kitchen'), []);
});

test('PIN must be 4 to 8 digits', () => {
  for (const ok of ['1357', '00000000', '24680']) assert.equal(A.isValidPin(ok), true, ok);
  for (const bad of ['', '123', '123456789', '12a4', ' 1234', null, undefined]) assert.equal(A.isValidPin(bad), false, String(bad));
});

test('idle minutes: cashier 15 by default, settings can override', () => {
  assert.equal(A.idleMinutesFor('cashier', null), 15);
  assert.equal(A.idleMinutesFor('owner', null), 30);
  assert.equal(A.idleMinutesFor('cashier', { idleMinutes: { cashier: 5 } }), 5);
  assert.equal(A.idleMinutesFor('manager', { idleMinutes: { cashier: 5 } }), 30);
});

function fakeClock() {
  let now = 0, seq = 0;
  const timers = new Map();
  return {
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); }
    },
  };
}

test('idle timer logs out after the timeout without activity', () => {
  const clock = fakeClock();
  let fired = 0;
  const t = A.createIdleTimer({ timeoutMs: 15 * 60000, onIdle: () => fired++, ...clock });
  clock.advance(14 * 60000);
  assert.equal(fired, 0);
  clock.advance(60000);
  assert.equal(fired, 1);
  clock.advance(60 * 60000);
  assert.equal(fired, 1, 'fires once');
  assert.equal(t.isRunning(), false);
});

test('activity restarts the countdown; stop() cancels it', () => {
  const clock = fakeClock();
  let fired = 0;
  const t = A.createIdleTimer({ timeoutMs: 1000, onIdle: () => fired++, ...clock });
  clock.advance(900); t.activity();
  clock.advance(900); t.activity();
  clock.advance(900);
  assert.equal(fired, 0);
  t.stop();
  clock.advance(5000);
  assert.equal(fired, 0);
});

test('callAuthFunction returns the function error text', async () => {
  const client = { functions: { invoke: async () => ({
    data: null,
    error: { message: 'non-2xx', context: { status: 429, json: async () => ({ error: 'Too many wrong PINs. Try again later.' }) } },
  }) } };
  await assert.rejects(A.callAuthFunction(client, 'pin_login', {}), (err) => {
    assert.equal(err.message, 'Too many wrong PINs. Try again later.');
    assert.equal(err.status, 429);
    return true;
  });
  const ok = { functions: { invoke: async (name, opts) => ({ data: { name, body: opts.body }, error: null }) } };
  assert.deepEqual(await A.callAuthFunction(ok, 'setup_status'), { name: 'crave-auth', body: { action: 'setup_status' } });
});
