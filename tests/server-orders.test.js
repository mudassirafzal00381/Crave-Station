// Phase 1 #2 — PUT /api/orders/:id must update the requested order (404 if
// missing) and PUT /api/tables/:id must exist. better-sqlite3 cannot load on
// every machine, so server.js runs against an in-memory stand-in for
// ./database that has the same functions the routes use.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const store = {
  orders: [
    { id: 'A1', table: 1, status: 'pending', items: [], note: '' },
    { id: 'B2', table: 2, status: 'pending', items: [], note: '' }
  ],
  tables: [{ id: 1, status: 'occupied', persons: 3, seats: 6, reservedFor: '', reservedTime: '' }]
};
const fakeDb = {
  initDatabase() {},
  isDbEmpty: () => false,
  getOrders: () => store.orders.map(o => ({ ...o })),
  saveOrders: (rows) => { store.orders = rows.map(o => ({ ...o })); },
  getTables: () => store.tables.map(t => ({ ...t })),
  saveTables: (rows) => { store.tables = rows.map(t => ({ ...t })); },
};
require.cache[path.resolve(__dirname, '../database.js')] = { id: 'database', filename: path.resolve(__dirname, '../database.js'), loaded: true, exports: fakeDb };
const { startServer, stopServer } = require('../server.js');

const PORT = 48591;
// Phase 2: every /api route needs a verified token; the verifier is stubbed
// here (tests/server-auth.test.js covers the real check).
const verifyToken = async (t) => { if (t !== 'good-token') throw new Error('bad'); return { sub: 'u1' }; };
const call = async (method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${PORT}${url}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer good-token' },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, json: await res.json() };
};

test.before(async () => { assert.equal(await startServer(PORT, { verifyToken }), true); });
test.after(async () => { await stopServer(); });

test('PUT /api/orders/:id updates that order, not another one', async () => {
  const r = await call('PUT', '/api/orders/B2', { status: 'confirmed', note: 'no onions' });
  assert.equal(r.status, 200);
  const a = store.orders.find(o => o.id === 'A1'), b = store.orders.find(o => o.id === 'B2');
  assert.equal(b.status, 'confirmed'); assert.equal(b.note, 'no onions');
  assert.equal(a.status, 'pending', 'the other order is untouched'); assert.equal(a.note, '');
});

test('PUT /api/orders/:id returns 404 for an unknown order', async () => {
  const r = await call('PUT', '/api/orders/NOPE', { status: 'confirmed' });
  assert.equal(r.status, 404);
  assert.equal(store.orders.length, 2);
});

test('PUT /api/orders/:id with status completed removes only that order', async () => {
  const r = await call('PUT', '/api/orders/A1', { status: 'completed' });
  assert.equal(r.status, 200);
  assert.deepEqual(store.orders.map(o => o.id), ['B2']);
});

test('PUT /api/tables/:id exists and frees the table', async () => {
  const r = await call('PUT', '/api/tables/1', { status: 'available', persons: 0 });
  assert.equal(r.status, 200);
  assert.equal(store.tables[0].status, 'available'); assert.equal(store.tables[0].persons, 0);
  assert.equal(store.tables[0].seats, 6, 'seats are kept');
  assert.equal((await call('PUT', '/api/tables/99', { status: 'available' })).status, 404);
});
