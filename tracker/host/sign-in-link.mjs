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
// The key is Ed25519 or ML-DSA-65 (`npm run keys` makes either), and its type
// says the algorithm: an Ed25519 key signs `EdDSA` (RFC 8037), an ML-DSA-65
// key `ML-DSA-65` (RFC 9964: pure ML-DSA, the empty context). An ML-DSA-65 link
// is longer, about 4,800 characters to Ed25519's 500, as browsers and the Tracker take.
import { KeyObject, createPrivateKey, randomBytes, sign } from 'node:crypto';

/** Each key type a Tracker takes, and the JOSE `alg` a token signed with one says: the key's to decide, never a caller's. */
const ALGORITHMS = { ed25519: 'EdDSA', 'ml-dsa-65': 'ML-DSA-65' };
const algorithmOf = (key) => {
  const alg = Object.hasOwn(ALGORITHMS, key.asymmetricKeyType ?? '') ? ALGORITHMS[key.asymmetricKeyType] : null;
  if (!alg) throw new Error(`TRACKER_SIGNING_KEY is a ${key.asymmetricKeyType} key; the Tracker takes ML-DSA-65 or Ed25519 alone.`);
  return alg;
};

/** The host's private key from `TRACKER_SIGNING_KEY`: the base64 of its PKCS#8 DER (one line, what `npm run keys` prints), or a PEM. ML-DSA-65 or Ed25519 alone. */
export function readPrivateKey(text) {
  const raw = String(text ?? '').trim().replaceAll('\\n', '\n');
  if (!raw) throw new Error('TRACKER_SIGNING_KEY is missing: the private key npm run keys made with the Tracker’s HOST_PUBLIC_KEY.');
  const key = raw.startsWith('-----BEGIN') ? createPrivateKey(raw) : createPrivateKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'pkcs8' });
  algorithmOf(key);
  return key;
}

const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * The token alone: a JWT for `appUrl`'s Tracker, its algorithm the key's (EdDSA or ML-DSA-65), naming the person by
 * the host's id for them (`sub`), their `name`, `role` and, when the host has
 * checked it, `email`, living `ttlSeconds`
 * (at most 300) from `now` (milliseconds), with a fresh `jti`.
 */
export function signInToken({ appUrl, privateKey, sub, name, role, email, now = Date.now(), ttlSeconds = 60 }) {
  const key = privateKey instanceof KeyObject ? privateKey : createPrivateKey(privateKey);
  const alg = algorithmOf(key);
  const iat = Math.floor(now / 1000);
  const claims = { aud: new URL(appUrl).origin, sub: String(sub), name: String(name), role, ...(email ? { email: String(email) } : {}), iat, exp: iat + ttlSeconds, jti: randomBytes(18).toString('base64url') };
  const signed = `${part({ alg, typ: 'JWT' })}.${part(claims)}`;
  return `${signed}.${sign(null, Buffer.from(signed), key).toString('base64url')}`;
}

/** The link: `{appUrl}/sign-in?token=…`, and `&next=` a path on the Tracker to land on (`/week`, `/?task=t-abc`). */
export function signInLink({ next, ...rest }) {
  const url = new URL('/sign-in', new URL(rest.appUrl).origin);
  url.searchParams.set('token', signInToken(rest));
  if (next) url.searchParams.set('next', next);
  return url.toString();
}
