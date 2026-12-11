// Phase 2 — server.js protection: JWT on every /api route, CORS limited to
// the app's origins, 127.0.0.1 by default, /api/save-all and /api/app-users
// gone. Uses the real jwt-verify with a locally generated signing key.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

let saved = null;
const fakeDb = {
  initDatabase() {},
  isDbEmpty: () => false,
  getAllData: () => ({ orders: [] }),
  saveAllData: (d) => { saved = d; },
  getOrders: () => [],
  saveOrders: () => {},
  getMenuItems: () => [{ id: 1, name: 'Pizza', price: 999 }],
  saveMenuItems: (rows) => { saved = rows; },
};
require.cache[path.resolve(__dirname, '../database.js')] = { id: 'database', filename: path.resolve(__dirname, '../database.js'), loaded: true, exports: fakeDb };
const { startServer, stopServer } = require('../server.js');
const { createVerifier } = require('../jwt-verify.js');

const PORT = 48592;
const SUPA = 'https://example-ref.supabase.co';
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'ES256' };
function token(over = {}) {
  const h = Buffer.from(JSON.stringify({ alg: 'ES256', kid: 'test' })).toString('base64url');
  const p = Buffer.from(JSON.stringify({ iss: SUPA + '/auth/v1', aud: 'authenticated', role: 'authenticated',
    sub: 'user-1', exp: Math.floor(Date.now() / 1000) + 600, ...over })).toString('base64url');
  const s = crypto.sign('sha256', Buffer.from(h + '.' + p), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${s.toString('base64url')}`;
}

const call = async (method, url, { auth, origin, body } = {}) => {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) headers.Authorization = 'Bearer ' + auth;
  if (origin) headers.Origin = origin;
  const res = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, headers: res.headers, text: await res.text() };
};

test.before(async () => {
  const verifyToken = createVerifier({ supabaseUrl: SUPA, keys: [jwk] });
  assert.equal(await startServer(PORT, { verifyToken }), true);
});
test.after(async () => { await stopServer(); });

test('requests without a token get 401 and no data', async () => {
  for (const [m, u] of [['GET', '/api/data'], ['GET', '/api/menu-items'], ['POST', '/api/menu-items'],
                        ['GET', '/api/status'], ['POST', '/api/print'], ['GET', '/api/printers']]) {
    const r = await call(m, u, { body: m === 'POST' ? [{ id: 1, price: 1 }] : undefined });
    assert.equal(r.status, 401, `${m} ${u}`);
    assert.ok(!r.text.includes('Pizza'));
  }
  assert.equal(saved, null, 'nothing was written');
});

test('forged, expired and anon-key tokens get 401', async () => {
  const forged = token().slice(0, -4) + 'AAAA';
  for (const t of [forged, token({ exp: 1 }), token({ role: 'anon' }), 'not-a-jwt']) {
    assert.equal((await call('GET', '/api/menu-items', { auth: t })).status, 401);
  }
});

test('a valid signed-in token is accepted', async () => {
  const r = await call('GET', '/api/menu-items', { auth: token() });
  assert.equal(r.status, 200);
  assert.ok(r.text.includes('Pizza'));
});

test('/api/save-all and /api/app-users no longer exist', async () => {
  assert.equal((await call('POST', '/api/save-all', { auth: token(), body: { orders: [] } })).status, 404);
  assert.equal((await call('GET', '/api/app-users', { auth: token() })).status, 404);
  assert.equal(saved, null);
});

test('CORS: only the app origin is allowed, never *', async () => {
  const evil = await call('OPTIONS', '/api/data', { origin: 'https://evil.example' });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  const app = await call('OPTIONS', '/api/data', { origin: `http://localhost:${PORT}` });
  assert.equal(app.headers.get('access-control-allow-origin'), `http://localhost:${PORT}`);
});

test('listens on 127.0.0.1 only by default', async () => {
  const nets = require('node:os').networkInterfaces();
  const lan = Object.values(nets).flat().find(n => n && n.family === 'IPv4' && !n.internal);
  if (!lan) return; // no network card to test against
  await assert.rejects(fetch(`http://${lan.address}:${PORT}/api/status`, { signal: AbortSignal.timeout(2000) }));
});

test('static files outside renderer/ are not served', async () => {
  const r = await call('GET', '/renderer/../server.js');
  assert.ok(!r.text.includes('createServer'), 'server source not exposed');
  const r2 = await call('GET', '/..%2f.env');
  assert.ok(!/CRAVE_SUPABASE/.test(r2.text));
});
