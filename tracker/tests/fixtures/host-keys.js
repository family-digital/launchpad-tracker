// Host key pairs for the tests, made fresh in each test run, of either version (docs/API.md, "Signing in from the
// host app"). Version 1 is one key, Ed25519 or ML-DSA-65. Version 2 is a key document: an ML-DSA-65 key and an
// Ed25519 key, both required on every link, made fresh together (RFC 10073 forbids reusing either elsewhere).
// `hostPair(type)` gives `{ publicKey, privateKey, publicText, privateText }`: the keys as the Tracker and the host hold
// them, and the one-line texts HOST_PUBLIC_KEY and TRACKER_SIGNING_KEY take; a version 2 pair also gives its `parts`.
import { generateKeyPairSync } from 'node:crypto';

import { readPrivateKey } from '../../host/sign-in-link.mjs';
import { readPublicKey } from '../../server/config.js';

/** The name the tests give a version 2 pair, beside Node's names for the version 1 key types. */
export const V2 = 'v2';
export const V2_ALG = 'ML-DSA-65-Ed25519';

const b64 = (key, type) => key.export({ format: 'der', type }).toString('base64');

/** A version 2 document's text from its two keys (public or private, as `form` says), members in the given order. */
export const documentOf = (form, ml, ed, more = {}) => JSON.stringify({ v: 2, alg: V2_ALG, 'ml-dsa-65': b64(ml, form), ed25519: b64(ed, form), ...more });

export function hostPair(type = 'ed25519') {
  if (type !== V2) {
    const { publicKey, privateKey } = generateKeyPairSync(type);
    return { publicKey, privateKey, publicText: b64(publicKey, 'spki'), privateText: b64(privateKey, 'pkcs8') };
  }
  const parts = { 'ml-dsa-65': generateKeyPairSync('ml-dsa-65'), ed25519: generateKeyPairSync('ed25519') };
  const publicText = documentOf('spki', parts['ml-dsa-65'].publicKey, parts.ed25519.publicKey);
  const privateText = documentOf('pkcs8', parts['ml-dsa-65'].privateKey, parts.ed25519.privateKey);
  const publicKey = readPublicKey(publicText);
  if (publicKey.error) throw new Error(publicKey.error);
  return { publicKey: publicKey.value, privateKey: readPrivateKey(privateText), publicText, privateText, parts };
}
