// @vitest-environment node
// The Edge Function push-alerts (its own code, without Deno): the encryption
// against the worked example of RFC 8291, the signature, and who may send.
import { createECDH, createDecipheriv, hkdfSync } from 'node:crypto';
import { handle, type Deps } from '../../supabase/functions/push-alerts/handler.ts';
import { encrypt, fromBase64Url, toBase64Url, vapidHeader } from '../../supabase/functions/push-alerts/webpush.ts';

const RFC = {
  message: 'When I grow up, I want to be a watermelon',
  serverPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  serverPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  phone: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg', salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
const curve = { name: 'ECDH', namedCurve: 'P-256' };
const jwk = (pub: string, d?: string): JsonWebKey => {
  const p = fromBase64Url(pub);
  return { kty: 'EC', crv: 'P-256', x: toBase64Url(p.slice(1, 33)), y: toBase64Url(p.slice(33)), ...(d && { d }) };
};

/** A phone: makes its keys and can read what was sent to it. */
function phone(endpoint: string) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const open = (body: Uint8Array) => {
    const b = Buffer.from(body), salt = b.subarray(0, 16), server = b.subarray(21, 86), data = b.subarray(86);
    const ikm = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(server), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), server]), 32));
    const key = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
    const aes = createDecipheriv('aes-128-gcm', key, Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12)));
    aes.setAuthTag(data.subarray(-16));
    return Buffer.concat([aes.update(data.subarray(0, -16)), aes.final()]).subarray(0, -1).toString();
  };
  return { target: { endpoint, p256dh: ecdh.getPublicKey('base64url'), auth: toBase64Url(auth) }, open };
}
const vapidPair = createECDH('prime256v1');
vapidPair.generateKeys();
const vapid = { publicKey: vapidPair.getPublicKey('base64url'), privateKey: vapidPair.getPrivateKey('base64url'), subject: 'mailto:test@test.invalid' };

it('encrypts exactly like the example in RFC 8291', async () => {
  const pair = {
    privateKey: await crypto.subtle.importKey('jwk', jwk(RFC.serverPublic, RFC.serverPrivate), curve, true, ['deriveBits']),
    publicKey: await crypto.subtle.importKey('jwk', jwk(RFC.serverPublic), curve, true, []),
  };
  expect(toBase64Url(await encrypt(RFC.message, { endpoint: '', p256dh: RFC.phone, auth: RFC.auth }, { pair, salt: fromBase64Url(RFC.salt) }))).toBe(RFC.body);
});

it('signs for the push service of the phone, with a signature that checks', async () => {
  const [, token, key] = /^vapid t=(\S+), k=(\S+)$/.exec(await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', vapid))!;
  expect(key).toBe(vapid.publicKey);
  const [h, p, s] = token!.split('.') as [string, string, string];
  expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: vapid.subject });
  const pub = await crypto.subtle.importKey('jwk', jwk(vapid.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromBase64Url(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
});

describe('the function', () => {
  const a = phone('https://fcm.googleapis.com/fcm/send/a'), b = phone('https://web.push.apple.com/b');
  const setup = (over: Partial<Deps> = {}) => {
    const sent: { url: string; body: Uint8Array }[] = [], gone: string[] = [], jobs: unknown[] = [];
    const deps: Deps = {
      vapid, hookSecret: 'hook-test-value', userOf: async t => (t === 'owner-token' ? 'owner-id' : null),
      job: async (id, user) => { jobs.push([id, user]); return { kind: id ? 'void' : 'test', message: 'Bill 12 voided', business: 'Crave Station', targets: [a.target, b.target] }; },
      gone: async e => { gone.push(...e); },
      send: (async (url: string, init: RequestInit) => { sent.push({ url, body: init.body as Uint8Array }); return new Response(null, { status: url.includes('apple') ? 410 : 201 }); }) as typeof fetch,
      ...over,
    };
    const post = async (body: unknown, headers: Record<string, string> = {}) => {
      const r = await handle(new Request('https://x.test/push-alerts', { method: 'POST', body: JSON.stringify(body), headers }), deps);
      return { status: r.status, body: await r.json() };
    };
    return { sent, gone, jobs, post };
  };
  const hook = { type: 'INSERT', table: 'owner_alerts', record: { id: 7, message: 'forged text' } };

  it('sends a new alert to every phone, readable only there, and forgets phones that are gone', async () => {
    const t = setup();
    expect(await t.post(hook, { 'x-push-secret': 'hook-test-value' })).toEqual({ status: 200, body: { sent: 1 } });
    expect(t.jobs).toEqual([[7, null]]);
    const toA = t.sent.find(x => x.url === a.target.endpoint)!;   // they are sent at the same time, in any order
    expect(JSON.parse(a.open(toA.body))).toEqual({ title: 'Bill voided - Crave Station', body: 'Bill 12 voided', tag: 'alert-7' });
    expect(() => b.open(toA.body)).toThrow();
    expect(t.gone).toEqual([b.target.endpoint]);
  });
  it('refuses a wrong secret, also when none was set on the server', async () => {
    const t = setup();
    expect((await t.post(hook, { 'x-push-secret': 'guess' })).status).toBe(401);
    expect((await setup({ hookSecret: '' }).post(hook, { 'x-push-secret': '' })).status).toBe(401);
    expect((await t.post(hook)).status).toBe(401);
    expect(t.sent).toHaveLength(0);
  });
  it('gives the key and a test message only to somebody signed in', async () => {
    const t = setup(), me = { authorization: 'Bearer owner-token' };
    expect((await t.post({ action: 'key' })).status).toBe(401);
    expect(await t.post({ action: 'key' }, me)).toEqual({ status: 200, body: { key: vapid.publicKey } });
    expect((await t.post({ action: 'test' }, me)).body).toEqual({ sent: 1 });
    expect(t.jobs).toEqual([[null, 'owner-id']]);
    expect(await setup({ vapid: null }).post({ action: 'key' }, me)).toEqual({ status: 200, body: { key: null } });
  });
});
