// Signing in from the host app (docs/API.md, "Signing in from the host app").
// The host signs a short JWT with its private key; the Tracker holds only the
// public key, so nothing it holds can make a link. The pinned key fixes the
// algorithm, never the token: version 1 is one key, whose type says it (an
// Ed25519 key takes EdDSA, an ML-DSA-65 key takes ML-DSA-65); version 2 is a
// key document, an ML-DSA-65 key and an Ed25519 key, and takes
// ML-DSA-65-Ed25519 alone, both signatures required. These are the checks,
// pure: the token's shape, its signature, its audience, its times and its
// claims. That a `jti` opens once is the store's (it remembers them).
import { createHash, verify } from 'node:crypto';

import { ROLES, emailOf } from './people.js';

/** The longest a link may live, `iat` to `exp`, and how far ahead of us a host's clock may run. */
export const SIGN_IN_MAX_SECONDS = 300;
export const CLOCK_SKEW_SECONDS = 60;

/**
 * Each type of host key the Tracker takes: the one JOSE `alg` its links carry, and that
 * algorithm's signature in bytes. Ed25519 is RFC 8037's EdDSA; ML-DSA-65 is RFC 9964's
 * (FIPS 204's ML-DSA.Sign, pure, with the empty context). Any other key is no host key.
 */
export const HOST_KEY_TYPES = Object.freeze({
  ed25519: Object.freeze({ alg: 'EdDSA', signatureBytes: 64 }),
  'ml-dsa-65': Object.freeze({ alg: 'ML-DSA-65', signatureBytes: 3309 }),
});

/** The algorithm a host key verifies, by the key's type alone (`{ alg, signatureBytes }`), or null for a key the Tracker doesn't take. */
export const algorithmOf = (key) => (Object.hasOwn(HOST_KEY_TYPES, key?.asymmetricKeyType ?? '') ? HOST_KEY_TYPES[key.asymmetricKeyType] : null);

/**
 * Version 2's one algorithm: RFC 10073's id-MLDSA65-Ed25519-SHA512 (Composite ML-DSA) over the JWS signing input,
 * with the empty application context, as draft-ietf-jose-pq-composite-sigs puts its composites in a JWS (its
 * ML-DSA-44-Ed25519 is this one's pattern; the name ML-DSA-65-Ed25519 is ours, registered nowhere). The signature is
 * the ML-DSA-65 half then the Ed25519 half, each over the message representative; both must verify.
 */
export const HYBRID = Object.freeze({ alg: 'ML-DSA-65-Ed25519', label: 'COMPSIG-MLDSA65-Ed25519-SHA512', mlDsaBytes: 3309, ed25519Bytes: 64, signatureBytes: 3373 });
const PREFIX = Buffer.from('CompositeAlgorithmSignatures2025', 'ascii');

/** RFC 10073's message representative M' of `input` with the empty context: Prefix || Label || 0x00 || SHA-512(input). */
export const messageRepresentative = (input, label = HYBRID.label) =>
  Buffer.concat([PREFIX, Buffer.from(label, 'ascii'), Buffer.from([0]), createHash('sha512').update(input).digest()]);

const verifies = (input, key, signature) => {
  try {
    return verify(null, input, key, signature);
  } catch {
    return false;
  }
};

/**
 * Whether `signature` is a version 2 signature of `input` under a document's two public keys (`{ 'ml-dsa-65', ed25519 }`):
 * exactly 3373 bytes, its first 3309 an ML-DSA-65 signature of the representative with the label as ML-DSA's context, its
 * last 64 a pure Ed25519 signature of the representative. Either half failing fails it.
 */
export function verifyHybrid(input, keys, signature) {
  if (signature.length !== HYBRID.signatureBytes) return false;
  const m = messageRepresentative(input);
  const mlDsa = verifies(m, { key: keys['ml-dsa-65'], context: Buffer.from(HYBRID.label, 'ascii') }, signature.subarray(0, HYBRID.mlDsaBytes));
  const ed25519 = verifies(m, keys.ed25519, signature.subarray(HYBRID.mlDsaBytes));
  return mlDsa && ed25519;
}

/** Whether `doc` is a version 2 key document as server/config.js reads one: version 2, its alg, and a key of each type. */
const isDocument = (doc) =>
  doc?.v === 2 && doc.alg === HYBRID.alg && doc['ml-dsa-65']?.asymmetricKeyType === 'ml-dsa-65' && doc.ed25519?.asymmetricKeyType === 'ed25519';

/**
 * What a pinned host key checks: `{ alg, signatureBytes, check(input, signature) }`, from a version 1 key (a KeyObject,
 * its type's algorithm) or a version 2 document (the hybrid), or null for anything the Tracker doesn't take.
 */
export function hostKeyOf(key) {
  if (isDocument(key)) return { alg: HYBRID.alg, signatureBytes: HYBRID.signatureBytes, check: (input, signature) => verifyHybrid(input, key, signature) };
  const algorithm = algorithmOf(key);
  return algorithm ? { ...algorithm, check: (input, signature) => verifies(input, key, signature) } : null;
}

/** Characters of unpadded base64url for `bytes` bytes. */
const b64urlLength = (bytes) => Math.ceil((bytes * 4) / 3);

/**
 * The most a token's header and claims may take (`header.claims`, base64url): what the 4096
 * characters an EdDSA token always had leave beside its 86-character signature. The claims at
 * their limits (`aud` an origin of 267 characters, `sub`, `name` and `jti` 200 each, `email` 254,
 * every character three bytes of UTF-8) and our signer's header take 3,934 (3,944 under version 2's
 * longer `alg`), so every link a host makes fits, with room for a `kid`. One budget for every
 * algorithm: a host's claims that fit under one key fit under the next.
 */
export const HEADER_AND_CLAIMS_MAX = 4096 - 1 - b64urlLength(64);

/** The longest token a key of this algorithm takes: the header and claims, a dot, and its signature exactly (EdDSA 4096, ML-DSA-65 8422, version 2's ML-DSA-65-Ed25519 8508). */
export const tokenMaxFor = ({ signatureBytes }) => HEADER_AND_CLAIMS_MAX + 1 + b64urlLength(signatureBytes);

const B64URL = /^[A-Za-z0-9_-]+$/;
const textOf = (part) => Buffer.from(part, 'base64url').toString('utf8');
const json = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};
const AFTER_NAME = /\s*:/y;
/**
 * Whether an object's JSON text, one JSON.parse took, names each of its own members once (a JOSE
 * header's names are unique, RFC 7515 4). JSON.parse keeps the last of two quietly, so a header
 * saying `alg` twice could be read one way here and another way elsewhere: it is refused instead.
 */
export function namesOnce(text) {
  const names = new Set();
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '{' || c === '[') depth += 1;
    else if (c === '}' || c === ']') depth -= 1;
    else if (c === '"') {
      const start = i;
      for (i += 1; text[i] !== '"'; i += text[i] === '\\' ? 2 : 1);
      AFTER_NAME.lastIndex = i + 1;
      if (depth === 1 && AFTER_NAME.test(text)) {
        const name = JSON.parse(text.slice(start, i + 1));
        if (names.has(name)) return false;
        names.add(name);
      }
    }
  }
  return true;
}
const text = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
const seconds = (v) => Number.isInteger(v) && v > 0;

/**
 * A sign-in token's claims, if it is one the host signed for this Tracker and
 * it may open now: `{ value: { sub, name, role, email, jti, exp } }`, or `{ error }`
 * naming why not (for the log; a person is told the same whatever it is).
 * `publicKey` is the host's, as server/config.js reads HOST_PUBLIC_KEY (a version 1
 * KeyObject or a version 2 document); `publicKeyNext`, when there is one, a
 * second (`HOST_PUBLIC_KEY_NEXT`, for a switch of keys). Each checks only the
 * algorithm it fixes. `audience` is this Tracker's `APP_URL`, `now`
 * milliseconds.
 */
export function verifySignInToken(token, { publicKey, publicKeyNext = null, audience, now = Date.now() }) {
  const keys = [publicKey, publicKeyNext].filter(Boolean).flatMap((key) => {
    const hostKey = hostKeyOf(key);
    return hostKey ? [hostKey] : [];
  });
  if (!keys.length) return { error: 'no host key' };
  if (typeof token !== 'string') return { error: 'no token' };
  // Nothing longer than this Tracker's keys could take is even split.
  if (token.length > Math.max(...keys.map(tokenMaxFor))) return { error: 'too long' };
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every((p) => B64URL.test(p))) return { error: 'not a JWT' };
  const [h, p, s] = parts;
  const headerText = textOf(h);
  const header = json(headerText);
  // The algorithm is the key's, never the token's to choose: the header names, once, the algorithm
  // of a key this Tracker holds, or the token is refused before any signature is checked.
  const named = header ? keys.filter((k) => k.alg === header.alg) : [];
  if (!named.length || !namesOnce(headerText) || (header.typ !== undefined && header.typ !== 'JWT') || header.crit !== undefined) {
    return { error: `not an ${[...new Set(keys.map((k) => k.alg))].join(' or ')} JWT` };
  }
  if (token.length > tokenMaxFor(named[0])) return { error: 'too long' };
  // Exactly the algorithm's signature: its base64url is this long only when it is that many bytes.
  if (s.length !== b64urlLength(named[0].signatureBytes)) return { error: 'bad signature' };
  const input = Buffer.from(`${h}.${p}`);
  const signature = Buffer.from(s, 'base64url');
  if (!named.some((k) => k.check(input, signature))) return { error: 'bad signature' };
  const claims = json(textOf(p));
  if (!claims) return { error: 'bad claims' };
  if (claims.aud !== audience) return { error: 'another audience' };
  const nowS = Math.floor(now / 1000);
  if (!seconds(claims.iat) || !seconds(claims.exp)) return { error: 'no iat or exp' };
  if (claims.exp <= nowS) return { error: 'expired' };
  if (claims.iat > nowS + CLOCK_SKEW_SECONDS) return { error: 'issued in the future' };
  if (claims.exp - claims.iat > SIGN_IN_MAX_SECONDS) return { error: 'lives too long' };
  if (!text(claims.sub, 1, 200)) return { error: 'bad sub' };
  if (!text(claims.name, 1, 200)) return { error: 'bad name' };
  if (!ROLES.includes(claims.role)) return { error: 'bad role' };
  if (typeof claims.jti !== 'string' || claims.jti.length < 16 || claims.jti.length > 200) return { error: 'bad jti' };
  // The person's email, when the host vouches for it: how one person stays one across every way in.
  const email = claims.email === undefined || claims.email === null ? null : emailOf(claims.email);
  if (email === null && claims.email !== undefined && claims.email !== null) return { error: 'bad email' };
  return { value: { sub: claims.sub.trim(), name: claims.name.trim(), role: claims.role, email, jti: claims.jti, exp: claims.exp } };
}

/**
 * Where a sign-in lands: `next` if it is a path on this Tracker (`/week`,
 * `/?task=t-abc`), else `/`. Never another site, however it is written
 * (`//evil.example`, `/\evil.example`, `https://…`).
 */
export function safeNext(next) {
  if (typeof next !== 'string' || !next.startsWith('/') || next.length > 500 || /[\\\u0000-\u001f\u007f]/.test(next)) return '/';
  try {
    const url = new URL(next, 'https://tracker.invalid');
    return url.origin === 'https://tracker.invalid' ? `${url.pathname}${url.search}${url.hash}` : '/';
  } catch {
    return '/';
  }
}

/** A session token as the cookie carries it: 64 hex characters. A key for the agent never looks like one. */
export const SESSION_TOKEN_RE = /^[0-9a-f]{64}$/;
export const SESSION_COOKIE = 'pm_session';

/**
 * The session cookie's name. Over HTTPS it is `__Host-pm_session`, which a
 * browser accepts only from this exact host, Secure, for every path, with no
 * Domain: a Tracker lives at `tracker.<client domain>`, and a sibling site on
 * that domain could otherwise plant a `pm_session` of its own choosing. Over
 * plain HTTP (a machine of our own) browsers refuse the prefix, so it is plain.
 */
export const sessionCookieName = (secure) => (secure ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE);

/** The session token in a request's `Cookie` header, by this Tracker's cookie name alone, or null. */
export function sessionTokenOf(cookieHeader, { secure = false } = {}) {
  const name = sessionCookieName(secure);
  for (const part of String(cookieHeader ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    if (part.slice(0, at).trim() === name) {
      const value = part.slice(at + 1).trim();
      return SESSION_TOKEN_RE.test(value) ? value : null;
    }
  }
  return null;
}

/** The session cookie's settings: a script can't read it, it rides on our own site's requests, over HTTPS where we're served over it. */
export const sessionCookie = (token, { maxAgeMs, secure }) =>
  [`${sessionCookieName(secure)}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}`, ...(secure ? ['Secure'] : [])].join('; ');
