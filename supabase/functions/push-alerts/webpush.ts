// Web push with WebCrypto only: encrypts one message for one phone (RFC 8291,
// aes128gcm) and signs the request with the VAPID key (RFC 8292). No package, so
// the same file runs in the Edge Function and in the tests of app/.
const text = (s: string) => new TextEncoder().encode(s);

export function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
export function toBase64Url(b: Uint8Array): string {
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, secret: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

export interface Target { endpoint: string; p256dh: string; auth: string }

/** fixed: key pair and salt of the RFC example (tests only); normally new for every message. */
export async function encrypt(message: string, to: Target, fixed?: { pair: CryptoKeyPair; salt: Uint8Array<ArrayBuffer> }): Promise<Uint8Array<ArrayBuffer>> {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const pair = fixed?.pair ?? (await crypto.subtle.generateKey(curve, true, ["deriveBits"])) as CryptoKeyPair;
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const theirs = fromBase64Url(to.p256dh);
  const ours = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, curve, false, []) }, pair.privateKey, 256));
  const secret = await hkdf(fromBase64Url(to.auth), shared, join(text("WebPush: info\0"), theirs, ours), 32);
  const key = await hkdf(salt, secret, text("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, secret, text("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, join(text(message), new Uint8Array([2]))));
  // salt, record size 4096, length of the key, key, encrypted message
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, body);
}

export interface Vapid { publicKey: string; privateKey: string; subject: string }

export async function vapidHeader(endpoint: string, v: Vapid, now = Date.now()): Promise<string> {
  const pub = fromBase64Url(v.publicKey);
  const key = await crypto.subtle.importKey("jwk",
    { kty: "EC", crv: "P-256", d: v.privateKey, x: toBase64Url(pub.slice(1, 33)), y: toBase64Url(pub.slice(33, 65)) },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = (o: unknown) => toBase64Url(text(JSON.stringify(o)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: v.subject })}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, text(unsigned)));
  return `vapid t=${unsigned}.${toBase64Url(sig)}, k=${v.publicKey}`;
}

/** 'gone': the phone switched messages off or the app was removed. */
export async function sendPush(message: string, to: Target, v: Vapid, send: typeof fetch = fetch): Promise<"sent" | "gone" | "failed"> {
  try {
    const r = await send(to.endpoint, {
      method: "POST",
      headers: { Authorization: await vapidHeader(to.endpoint, v), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high" },
      body: await encrypt(message, to),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    await r.body?.cancel();
    return r.ok ? "sent" : r.status === 404 || r.status === 410 ? "gone" : "failed";
  } catch {
    return "failed";
  }
}
