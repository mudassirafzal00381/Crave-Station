// Phase 2 — jwt-verify.js: Supabase access tokens are checked locally.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createVerifier, verifyWithKeys } = require('../jwt-verify.js');

const URL_ = 'https://example-ref.supabase.co';
const ISS = URL_ + '/auth/v1';

function makeKey(kid) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' };
  return { privateKey, jwk };
}

function sign(privateKey, kid, payload) {
  const h = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(h + '.' + p), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${sig.toString('base64url')}`;
}

const now = () => Math.floor(Date.now() / 1000);
const good = (over = {}) => ({ iss: ISS, aud: 'authenticated', role: 'authenticated', sub: 'u1', exp: now() + 3600, ...over });

const k1 = makeKey('k1');
const other = makeKey('k1'); // same kid, different key

test('a valid user token is accepted', () => {
  const payload = verifyWithKeys(sign(k1.privateKey, 'k1', good()), [k1.jwk], { issuer: ISS });
  assert.equal(payload.sub, 'u1');
});

test('expired, forged, anon and foreign tokens are refused', () => {
  const keys = [k1.jwk];
  const cases = {
    expired: sign(k1.privateKey, 'k1', good({ exp: now() - 3600 })),
    forged: sign(other.privateKey, 'k1', good()),
    anonKey: sign(k1.privateKey, 'k1', good({ role: 'anon' })),
    otherProject: sign(k1.privateKey, 'k1', good({ iss: 'https://evil.supabase.co/auth/v1' })),
    wrongAudience: sign(k1.privateKey, 'k1', good({ aud: 'something' })),
    unknownKey: sign(k1.privateKey, 'zz', good()),
    garbage: 'abc.def',
  };
  for (const [name, token] of Object.entries(cases)) {
    assert.throws(() => verifyWithKeys(token, keys, { issuer: ISS }), undefined, name);
  }
  const t = sign(k1.privateKey, 'k1', good());
  const [h, p, s] = t.split('.');
  const tampered = Buffer.from(JSON.stringify({ ...good(), sub: 'someone-else' })).toString('base64url');
  assert.throws(() => verifyWithKeys(`${h}.${tampered}.${s}`, keys, { issuer: ISS }), /bad signature/);
});

test('createVerifier fetches the JWKS once and uses it', async () => {
  let calls = 0;
  const fakeFetch = async (url) => {
    calls++;
    assert.equal(url, ISS + '/.well-known/jwks.json');
    return { ok: true, json: async () => ({ keys: [k1.jwk] }) };
  };
  const verify = createVerifier({ supabaseUrl: URL_, fetch: fakeFetch });
  assert.equal((await verify(sign(k1.privateKey, 'k1', good()))).sub, 'u1');
  assert.equal((await verify(sign(k1.privateKey, 'k1', good({ sub: 'u2' })))).sub, 'u2');
  assert.equal(calls, 1);
});

test('without a Supabase URL every token is refused (fail closed)', async () => {
  const verify = createVerifier({ supabaseUrl: '' });
  await assert.rejects(verify(sign(k1.privateKey, 'k1', good())), /no Supabase URL/);
});
