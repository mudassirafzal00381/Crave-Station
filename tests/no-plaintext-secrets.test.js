// Phase 2 done-criterion (d): no plain-text password exists anywhere in the
// app code, schema or migrations; no default accounts; no key in git.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { buildConfig, looksLikeSecretKey } = require('../scripts/write-env-config.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);

test('login page: no 1234 bypass, no default accounts, no prefilled password', () => {
  const html = read('renderer/index.html');
  assert.ok(!/1234/.test(html.replace(/0312-1234567|3520212345678/g, '')), 'no 1234 anywhere in index.html');
  for (const gone of ['ADMIN_CREDENTIALS', 'appUsers', 'selectQuickUser', "'order1'", "'order2'", 'Default PIN']) {
    assert.ok(!html.includes(gone), `${gone} removed`);
  }
  const inputs = html.match(/<input[^>]*type="password"[^>]*>/g) || [];
  assert.ok(inputs.length > 0);
  for (const i of inputs) assert.ok(!/\svalue="/.test(i), 'password inputs are never prefilled: ' + i);
});

test('code, schema and migrations seed no account and store no password', () => {
  const files = ['database.js', 'server.js', 'ipc.js', 'preload.js', 'supabase_schema.sql',
    ...tracked.filter(f => f.startsWith('supabase/'))];
  for (const f of files) {
    const text = read(f);
    assert.ok(!/['"]1234['"]/.test(text), `${f}: no '1234' literal`);
    assert.ok(!/INSERT INTO (public\.)?app_users/i.test(text), `${f}: no app_users seed`);
    assert.ok(!/USING \(true\)/i.test(text.replace(/--.*$/gm, '')), `${f}: no open USING (true) policy`);
  }
});

test('no Supabase key or JWT is committed', () => {
  for (const f of tracked) {
    if (/\.(png|jpe?g|ico|doc|ipynb)$/i.test(f) || f === 'renderer/supabase.min.js' || f === 'package-lock.json') continue;
    const text = read(f);
    assert.ok(!/sb_(publishable|secret)_[A-Za-z0-9_-]{10,}/.test(text), `${f}: no sb_ key`);
    assert.ok(!/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(text), `${f}: no JWT`);
  }
  assert.ok(!tracked.includes('.env'), '.env is not tracked');
  assert.ok(!tracked.includes('renderer/env-config.js'), 'generated config is not tracked');
});

test('env-config refuses a service-role or secret key', () => {
  const fakeServiceJwt = 'x.' + Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url') + '.y';
  assert.equal(looksLikeSecretKey(fakeServiceJwt), true);
  assert.equal(looksLikeSecretKey('sb_secret_abc'), true);
  assert.equal(looksLikeSecretKey('sb_publishable_abc'), false);
  assert.throws(() => buildConfig({ CRAVE_SUPABASE_URL: 'https://abc.supabase.co', CRAVE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abc' }), /secret/);
  assert.throws(() => buildConfig({ CRAVE_SUPABASE_URL: 'http://evil.example', CRAVE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc' }), /URL/);
  assert.match(buildConfig({ CRAVE_SUPABASE_URL: 'https://abc.supabase.co/', CRAVE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc' }),
    /window\.CRAVE_ENV = \{"SUPABASE_URL":"https:\/\/abc\.supabase\.co","SUPABASE_PUBLISHABLE_KEY":"sb_publishable_abc"\}/);
});

test('vercel.json sends CSP and other security headers', () => {
  const v = JSON.parse(read('vercel.json'));
  const all = v.headers.find(h => h.source === '/(.*)').headers;
  const get = (k) => (all.find(h => h.key === k) || {}).value || '';
  assert.match(get('Content-Security-Policy'), /default-src 'self'/);
  // Same origin only: the app prints receipts through its own frames; other sites cannot frame it.
  assert.match(get('Content-Security-Policy'), /frame-ancestors 'self'/);
  assert.match(get('Content-Security-Policy'), /object-src 'none'/);
  assert.equal(get('X-Content-Type-Options'), 'nosniff');
  assert.equal(get('X-Frame-Options'), 'SAMEORIGIN');
  assert.match(get('Strict-Transport-Security'), /max-age=\d+/);
  assert.equal(v.outputDirectory, 'app/dist', 'only the app folder is published');
});
