// Verifies Supabase access tokens (JWT) locally with the project's public
// signing keys (JWKS), using only Node's crypto — no extra packages.
//
// Supabase signs user sessions with an asymmetric key (ES256 here; RS256 is
// also accepted). The public keys come from
//   <SUPABASE_URL>/auth/v1/.well-known/jwks.json
// and are cached in memory and in a small file, so the LAN server keeps
// accepting still-valid tokens when the internet drops.
'use strict';
const crypto = require('crypto');
const fs = require('fs');

const ALGS = {
  ES256: { hash: 'sha256', dsaEncoding: 'ieee-p1363' },
  RS256: { hash: 'sha256' },
};

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

class TokenError extends Error {}

// Verify signature and claims. keys: array of JWKs. Returns the payload.
function verifyWithKeys(token, keys, opts) {
  const nowSec = Math.floor(((opts && opts.now) || Date.now()) / 1000);
  if (typeof token !== 'string') throw new TokenError('missing token');
  const parts = token.split('.');
  if (parts.length !== 3) throw new TokenError('malformed token');
  let header, payload;
  try {
    header = b64urlJson(parts[0]);
    payload = b64urlJson(parts[1]);
  } catch (e) {
    throw new TokenError('malformed token');
  }
  const alg = ALGS[header.alg];
  if (!alg) throw new TokenError('unsupported algorithm');
  const jwk = (keys || []).find(k => k.kid === header.kid && (!k.alg || k.alg === header.alg));
  if (!jwk) throw new TokenError('unknown signing key');
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const verifyOpts = { key };
  if (alg.dsaEncoding) verifyOpts.dsaEncoding = alg.dsaEncoding;
  const ok = crypto.verify(alg.hash, Buffer.from(parts[0] + '.' + parts[1]),
    verifyOpts, Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new TokenError('bad signature');

  const leeway = 30;
  if (typeof payload.exp !== 'number' || payload.exp + leeway < nowSec) throw new TokenError('token expired');
  if (typeof payload.nbf === 'number' && payload.nbf - leeway > nowSec) throw new TokenError('token not yet valid');
  if (opts && opts.issuer && payload.iss !== opts.issuer) throw new TokenError('wrong issuer');
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes('authenticated')) throw new TokenError('wrong audience');
  if (payload.role !== 'authenticated') throw new TokenError('not a signed-in user');
  if (!payload.sub) throw new TokenError('no subject');
  return payload;
}

// createVerifier({ supabaseUrl, cacheFile?, fetch? }) → async verify(token)
function createVerifier(options) {
  const base = String(options.supabaseUrl || '').replace(/\/+$/, '');
  const issuer = base ? base + '/auth/v1' : '';
  const jwksUrl = issuer + '/.well-known/jwks.json';
  const doFetch = options.fetch || (typeof fetch === 'function' ? fetch : null);
  const cacheFile = options.cacheFile || '';
  const refreshMs = 10 * 60 * 1000;
  let keys = Array.isArray(options.keys) ? options.keys : null;
  let fetchedAt = keys ? Date.now() : 0;
  let lastForcedAt = 0;

  if (!keys && cacheFile) {
    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (cached && cached.url === jwksUrl && Array.isArray(cached.keys)) keys = cached.keys;
    } catch (e) { /* no cache yet */ }
  }

  async function loadKeys(force) {
    if (!base || !doFetch) return keys || [];
    if (!force && keys && Date.now() - fetchedAt < refreshMs) return keys;
    try {
      const res = await doFetch(jwksUrl);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.json();
      if (Array.isArray(body.keys) && body.keys.length) {
        keys = body.keys;
        fetchedAt = Date.now();
        if (cacheFile) {
          try { fs.writeFileSync(cacheFile, JSON.stringify({ url: jwksUrl, keys })); } catch (e) { /* ignore */ }
        }
      }
    } catch (e) {
      // Offline: keep using the cached keys (if any).
    }
    return keys || [];
  }

  return async function verify(token) {
    if (!base) throw new TokenError('server has no Supabase URL configured');
    let k = await loadKeys(false);
    try {
      return verifyWithKeys(token, k, { issuer });
    } catch (err) {
      // A key rotation shows up as an unknown kid: refetch once.
      // Forced refetches are limited to one a minute.
      if (err.message === 'unknown signing key' && Date.now() - lastForcedAt > 60 * 1000) {
        lastForcedAt = Date.now();
        k = await loadKeys(true);
        return verifyWithKeys(token, k, { issuer });
      }
      throw err;
    }
  };
}

module.exports = { createVerifier, verifyWithKeys, TokenError };
