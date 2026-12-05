// A sign-in link to a Tracker, made by its host app (docs/API.md, "Signing in
// from the host app"). Node's own modules only: a host app copies this file as
// it is, and so do this repository's scripts and tests.
//
//   import { readPrivateKey, signInLink } from './sign-in-link.mjs';
//   const key = readPrivateKey(process.env.TRACKER_SIGNING_KEY);
//   // in the host's own route, for the person signed in to it:
//   res.redirect(signInLink({ appUrl: 'https://tracker.example.com', privateKey: key,
//     sub: user.id, name: user.name, email: user.email, role: 'team', next: '/week' }));
//
// `role` is `admin`, `team` or `client`: what this person may do in the
// Tracker is the host's to say, on every sign-in. Make the link when the
// person presses the host's "Tracker" link, never ahead of time: it lives a
// minute and opens once. `email` is optional: give it when the host has checked
// it, so the person is the same one who signs in by Google or an invite.
//
// The key is version 1 or version 2, and says the algorithm. Version 1 is one key, Ed25519 or ML-DSA-65:
// an Ed25519 key signs `EdDSA` (RFC 8037), an ML-DSA-65 key `ML-DSA-65` (RFC 9964: pure ML-DSA, the
// empty context). Version 2 is a key document, an ML-DSA-65 key and an Ed25519 key, and signs
// `ML-DSA-65-Ed25519`: RFC 10073's id-MLDSA65-Ed25519-SHA512 over the JWS signing input, both
// signatures in one, so a link opens only if both verify. `npm run keys` makes any of the three
// (`-- --alg ml-dsa-65-ed25519` for version 2); the Tracker's HOST_PUBLIC_KEY says which it takes.
// An ML-DSA-65 link is about 4,800 characters, a version 2 link about 4,900, to Ed25519's 500, as
// browsers and the Tracker take; a proxy in front of the host app must pass a redirect that long
// (nginx: `proxy_buffer_size 16k`). Version 2 needs Node 24.8 or later (ML-DSA's context).
import { KeyObject, createHash, createPrivateKey, randomBytes, sign, verify } from 'node:crypto';

/** Each key type a Tracker takes, and the JOSE `alg` a token signed with one says: the key's to decide, never a caller's. */
const ALGORITHMS = { ed25519: 'EdDSA', 'ml-dsa-65': 'ML-DSA-65' };
const algorithmOf = (key) => {
  const alg = Object.hasOwn(ALGORITHMS, key.asymmetricKeyType ?? '') ? ALGORITHMS[key.asymmetricKeyType] : null;
  if (!alg) throw new Error(`TRACKER_SIGNING_KEY is a ${key.asymmetricKeyType} key; the Tracker takes ML-DSA-65 or Ed25519 alone.`);
  return alg;
};

/** Version 2 (the Tracker's server/signIn.js has the same, and the tests hold the two to each other). */
const V2 = { alg: 'ML-DSA-65-Ed25519', label: 'COMPSIG-MLDSA65-Ed25519-SHA512', prefix: 'CompositeAlgorithmSignatures2025' };
const MEMBERS = ['v', 'alg', 'ml-dsa-65', 'ed25519'];
const TYPES = { 'ml-dsa-65': 'ML-DSA-65', ed25519: 'Ed25519' };

/** A version 2 private document, `{"v":2,"alg":"ML-DSA-65-Ed25519","ml-dsa-65":"<PKCS#8>","ed25519":"<PKCS#8>"}`, read. */
function readDocument(raw) {
  const not = (why) => new Error(`TRACKER_SIGNING_KEY isn’t a version 2 key document: ${why}.`);
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    throw not('it isn’t JSON');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw not('it isn’t a JSON object');
  if (doc.v !== 2) throw not(`its "v" is ${JSON.stringify(doc.v)}; version 2 is the one document`);
  const names = Object.keys(doc);
  // JSON.parse keeps the last of a name said twice; counting the names as written refuses it instead.
  const written = [...raw.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)].map((m) => JSON.parse(`"${m[1]}"`)).filter((n) => MEMBERS.includes(n));
  if (written.length !== new Set(written).size) throw not('a member is named twice');
  if (names.length !== MEMBERS.length || !MEMBERS.every((m) => names.includes(m))) throw not(`its members are ${MEMBERS.slice(0, -1).join(', ')} and ${MEMBERS.at(-1)}, each once`);
  if (doc.alg !== V2.alg) throw not(`its "alg" is ${JSON.stringify(doc.alg)}; version 2 is ${V2.alg}`);
  const keys = {};
  for (const [member, type] of Object.entries(TYPES)) {
    try {
      keys[member] = createPrivateKey({ key: Buffer.from(String(doc[member]), 'base64'), format: 'der', type: 'pkcs8' });
    } catch {
      keys[member] = null;
    }
    if (keys[member]?.asymmetricKeyType !== member) throw not(`its "${member}" isn’t an ${type} private key (one line of base64 PKCS#8)`);
  }
  // ML-DSA's context is Node 24.8's: an older Node would sign without it, and every link would be refused.
  const probe = sign(null, Buffer.from('x'), { key: keys['ml-dsa-65'], context: Buffer.from(V2.label) });
  if (verify(null, Buffer.from('x'), keys['ml-dsa-65'], probe)) throw new Error(`TRACKER_SIGNING_KEY is a version 2 key document, which needs Node 24.8 or later; this is Node ${process.versions.node}.`);
  return Object.freeze({ v: 2, alg: V2.alg, 'ml-dsa-65': keys['ml-dsa-65'], ed25519: keys.ed25519 });
}

/**
 * The host's private key from `TRACKER_SIGNING_KEY`. Version 1: the base64 of its PKCS#8 DER (one line, what `npm run
 * keys` prints), or a PEM, ML-DSA-65 or Ed25519 alone; a KeyObject. Version 2: the key document, one line of JSON
 * starting with `{`; a frozen `{ v: 2, alg, 'ml-dsa-65', ed25519 }`.
 */
export function readPrivateKey(text) {
  const raw = String(text ?? '').trim().replaceAll('\\n', '\n');
  if (!raw) throw new Error('TRACKER_SIGNING_KEY is missing: the private key npm run keys made with the Tracker’s HOST_PUBLIC_KEY.');
  if (raw.startsWith('{') || raw.startsWith('[')) return readDocument(raw);
  const key = raw.startsWith('-----BEGIN') ? createPrivateKey(raw) : createPrivateKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'pkcs8' });
  algorithmOf(key);
  return key;
}

/** Version 2's signature of the signing input: RFC 10073's ML-DSA-65 half (the label its context) then its Ed25519 half, both over the message representative. */
function signV2(doc, input) {
  const m = Buffer.concat([Buffer.from(V2.prefix), Buffer.from(V2.label), Buffer.from([0]), createHash('sha512').update(input).digest()]);
  return Buffer.concat([sign(null, m, { key: doc['ml-dsa-65'], context: Buffer.from(V2.label) }), sign(null, m, doc.ed25519)]);
}

/** The key a caller gave, read: a version 2 document as it is, a KeyObject as it is, text as TRACKER_SIGNING_KEY reads it. */
const keyOf = (privateKey) => {
  if (privateKey?.v === 2 && privateKey.alg === V2.alg) return privateKey;
  if (privateKey instanceof KeyObject) return privateKey;
  if (typeof privateKey === 'string' && /^\s*[{[]/.test(privateKey)) return readPrivateKey(privateKey);
  return createPrivateKey(privateKey);
};

const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * The token alone: a JWT for `appUrl`'s Tracker, its algorithm the key's (EdDSA, ML-DSA-65, or ML-DSA-65-Ed25519 for a
 * version 2 document), naming the person by
 * the host's id for them (`sub`), their `name`, `role` and, when the host has
 * checked it, `email`, living `ttlSeconds`
 * (at most 300) from `now` (milliseconds), with a fresh `jti`.
 */
export function signInToken({ appUrl, privateKey, sub, name, role, email, now = Date.now(), ttlSeconds = 60 }) {
  const key = keyOf(privateKey);
  const alg = key.v === 2 ? V2.alg : algorithmOf(key);
  const iat = Math.floor(now / 1000);
  const claims = { aud: new URL(appUrl).origin, sub: String(sub), name: String(name), role, ...(email ? { email: String(email) } : {}), iat, exp: iat + ttlSeconds, jti: randomBytes(18).toString('base64url') };
  const signed = `${part({ alg, typ: 'JWT' })}.${part(claims)}`;
  const signature = key.v === 2 ? signV2(key, Buffer.from(signed)) : sign(null, Buffer.from(signed), key);
  return `${signed}.${signature.toString('base64url')}`;
}

/** The link: `{appUrl}/sign-in?token=…`, and `&next=` a path on the Tracker to land on (`/week`, `/?task=t-abc`). */
export function signInLink({ next, ...rest }) {
  const url = new URL('/sign-in', new URL(rest.appUrl).origin);
  url.searchParams.set('token', signInToken(rest));
  if (next) url.searchParams.set('next', next);
  return url.toString();
}
