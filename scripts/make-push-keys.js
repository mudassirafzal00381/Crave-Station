// Makes the keys for messages to the owner's phone (docs/OWNER-DASHBOARD.md).
// Run it on your own computer: `node scripts/make-push-keys.js`. Copy the lines
// into Supabase → Edge Functions → Secrets. Never put them into a file or chat.
const { generateKeyPairSync, randomBytes } = require('node:crypto');

const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
console.log(`PUSH_VAPID_PUBLIC_KEY=${pub}
PUSH_VAPID_PRIVATE_KEY=${jwk.d}
PUSH_HOOK_SECRET=${randomBytes(32).toString('base64url')}
PUSH_CONTACT=mailto:<an e-mail address of the business>`);
