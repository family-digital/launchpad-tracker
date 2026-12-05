#!/usr/bin/env node
/**
 * The version 2 sign-in link's test vectors (docs/API.md, "Signing in from the host app"): a key document made here,
 * fresh, its public text alone kept, and tokens signed for it, each with the verdict every implementation must give.
 * Another implementation of the check (a host's own, another language's) reads the file and must give each token's
 * verdict; ours does in tests/sign-in-v2-vectors.test.js.
 *
 *   node scripts/sign-in-v2-vectors.js > tests/fixtures/sign-in-v2-vectors.json
 *
 * Written once and committed: the keys are new on every run (ML-DSA signs with fresh randomness too), so a run makes
 * another file that holds the same verdicts. No private key is written.
 */
import { generateKeyPairSync, sign } from 'node:crypto';

import { readPrivateKey, signInToken } from '../host/sign-in-link.mjs';
import { HYBRID, messageRepresentative } from '../server/signIn.js';

const AUDIENCE = 'https://tracker.example.com';
const NOW = Date.parse('2026-12-05T12:00:00Z');
const b64 = (key, type) => key.export({ format: 'der', type }).toString('base64');
const part = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

const fresh = () => ({ 'ml-dsa-65': generateKeyPairSync('ml-dsa-65'), ed25519: generateKeyPairSync('ed25519') });
const documentOf = (parts, form, which) => JSON.stringify({ v: 2, alg: HYBRID.alg, 'ml-dsa-65': b64(parts['ml-dsa-65'][which], form), ed25519: b64(parts.ed25519[which], form) });
const own = fresh();
const other = fresh();
const privateKey = readPrivateKey(documentOf(own, 'pkcs8', 'privateKey'));
const claims = { aud: AUDIENCE, sub: 'host-42', name: 'Ari', role: 'team', email: 'ari@example.com', iat: NOW / 1000, exp: NOW / 1000 + 60, jti: 'vector-jti-0000000001' };

const label = Buffer.from(HYBRID.label);
const mlHalf = (parts, m) => sign(null, m, { key: parts['ml-dsa-65'].privateKey, context: label });
const edHalf = (parts, m) => sign(null, m, parts.ed25519.privateKey);
/** A token over `header` and `body` whose signature is the halves `halves` makes from the signing input and its representative. */
const token = (halves, { header = { alg: HYBRID.alg, typ: 'JWT' }, body = claims } = {}) => {
  const input = `${part(header)}.${part(body)}`;
  const representative = messageRepresentative(Buffer.from(input));
  return `${input}.${Buffer.concat(halves({ input: Buffer.from(input), representative })).toString('base64url')}`;
};
const good = ({ representative }) => [mlHalf(own, representative), edHalf(own, representative)];
const flipped = (bytes, at) => {
  const copy = Buffer.from(bytes);
  copy[at] ^= 1;
  return copy;
};

const valid = [
  { name: 'signed by the host function', token: signInToken({ appUrl: AUDIENCE, privateKey, sub: claims.sub, name: claims.name, role: claims.role, email: claims.email, now: NOW }) },
  { name: 'assembled from its two halves, ML-DSA-65 first', token: token(good) },
];
const invalid = [
  ['the ML-DSA-65 half missing', 'bad signature', token(({ representative }) => [edHalf(own, representative)])],
  ['the ML-DSA-65 half zeroed', 'bad signature', token(({ representative }) => [Buffer.alloc(HYBRID.mlDsaBytes), edHalf(own, representative)])],
  ['the ML-DSA-65 half with a bit flipped', 'bad signature', token(({ representative }) => [flipped(mlHalf(own, representative), 9), edHalf(own, representative)])],
  ['the ML-DSA-65 half by another key', 'bad signature', token(({ representative }) => [mlHalf(other, representative), edHalf(own, representative)])],
  ['the ML-DSA-65 half without the label as its context', 'bad signature', token(({ representative }) => [sign(null, representative, own['ml-dsa-65'].privateKey), edHalf(own, representative)])],
  ['the Ed25519 half missing', 'bad signature', token(({ representative }) => [mlHalf(own, representative)])],
  ['the Ed25519 half zeroed', 'bad signature', token(({ representative }) => [mlHalf(own, representative), Buffer.alloc(HYBRID.ed25519Bytes)])],
  ['the Ed25519 half by another key', 'bad signature', token(({ representative }) => [mlHalf(own, representative), edHalf(other, representative)])],
  ['the Ed25519 half over the signing input, not its representative', 'bad signature', token(({ input, representative }) => [mlHalf(own, representative), edHalf(own, input)])],
  ['the halves swapped', 'bad signature', token(({ representative }) => [edHalf(own, representative), mlHalf(own, representative)])],
  ['a claim changed after signing', 'bad signature', (() => {
    const [h, , s] = token(good).split('.');
    return `${h}.${part({ ...claims, role: 'admin' })}.${s}`;
  })()],
  ['version 1: EdDSA by the document’s own Ed25519 key', `not an ${HYBRID.alg} JWT`, signInToken({ appUrl: AUDIENCE, privateKey: own.ed25519.privateKey, sub: 'x', name: 'Mallory', role: 'admin', now: NOW })],
  ['version 1: ML-DSA-65 by the document’s own ML-DSA-65 key', `not an ${HYBRID.alg} JWT`, signInToken({ appUrl: AUDIENCE, privateKey: own['ml-dsa-65'].privateKey, sub: 'x', name: 'Mallory', role: 'admin', now: NOW })],
  ['both halves good, the header saying EdDSA', `not an ${HYBRID.alg} JWT`, token(good, { header: { alg: 'EdDSA', typ: 'JWT' } })],
  ['both halves good, the header saying ML-DSA-65', `not an ${HYBRID.alg} JWT`, token(good, { header: { alg: 'ML-DSA-65', typ: 'JWT' } })],
  ['alg none, no signature', 'not a JWT', `${part({ alg: 'none' })}.${part(claims)}.`],
  ['alg none, a signature', `not an ${HYBRID.alg} JWT`, `${part({ alg: 'none' })}.${part(claims)}.${Buffer.alloc(HYBRID.signatureBytes).toString('base64url')}`],
  ['alg said twice', `not an ${HYBRID.alg} JWT`, token(good, { header: `{"alg":"${HYBRID.alg}","alg":"${HYBRID.alg}"}` })],
  ['another audience', 'another audience', token(good, { body: { ...claims, aud: 'https://tracker.other.example' } })],
  ['expired', 'expired', token(good, { body: { ...claims, iat: NOW / 1000 - 120, exp: NOW / 1000 - 60 } })],
].map(([name, error, value]) => ({ name, error, token: value }));

process.stdout.write(
  `${JSON.stringify(
    {
      about: `Test vectors for a Tracker sign-in link of version 2 (docs/API.md, "Signing in from the host app"): alg ${HYBRID.alg}, RFC 10073's id-MLDSA65-Ed25519-SHA512 over the JWS signing input with the empty context, its signature the ML-DSA-65 half (${HYBRID.mlDsaBytes} bytes) then the Ed25519 half (${HYBRID.ed25519Bytes}). Check every token against key, audience and now; each valid one opens, each invalid one is refused with its error. Throwaway keys, made for this file; no private key is in it.`,
      alg: HYBRID.alg,
      key: documentOf(own, 'spki', 'publicKey'),
      audience: AUDIENCE,
      now: new Date(NOW).toISOString(),
      valid,
      invalid,
    },
    null,
    2,
  )}\n`,
);
