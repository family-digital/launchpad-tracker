#!/usr/bin/env node
/**
 * A new key pair for one Tracker and its host app: Ed25519, or ML-DSA-65, or a version 2 key document (an ML-DSA-65
 * key and an Ed25519 key, both made fresh for it, every link signed by both) when asked.
 *
 *   npm run keys
 *   npm run keys -- --alg ml-dsa-65
 *   npm run keys -- --alg ml-dsa-65-ed25519
 *
 * HOST_PUBLIC_KEY goes in the Tracker's settings (it isn't a secret).
 * TRACKER_SIGNING_KEY goes in the host app's secrets, never in the Tracker or
 * in git: whoever holds it can sign anyone in. A new pair for every
 * deployment; a leaked private key is replaced by a new pair, the old public
 * key taken out of the Tracker. The key says the algorithm its links carry
 * (EdDSA, ML-DSA-65, or ML-DSA-65-Ed25519 for a version 2 document); to move a
 * Tracker from one key to the next, the new public key goes in
 * HOST_PUBLIC_KEY_NEXT until the host signs with it. With no --alg, Ed25519:
 * what every host signs with until its Tracker's switch.
 */
import { generateKeyPairSync } from 'node:crypto';
import { parseArgs } from 'node:util';

const TYPES = ['ed25519', 'ml-dsa-65', 'ml-dsa-65-ed25519'];
let type;
try {
  ({ alg: type } = parseArgs({ options: { alg: { type: 'string', default: 'ed25519' } } }).values);
  if (!TYPES.includes(type)) throw new Error(`--alg ${type}: the Tracker takes ${TYPES.join(', ')}`);
} catch (err) {
  console.error(`${err.message}\nusage: npm run keys [-- --alg ${TYPES.join('|')}]`);
  process.exit(2);
}

const b64 = (key, form) => key.export({ format: 'der', type: form }).toString('base64');

let publicText;
let privateText;
let says;
if (type === 'ml-dsa-65-ed25519') {
  // Two keys made for this document alone: RFC 10073 forbids using either anywhere else.
  const ml = generateKeyPairSync('ml-dsa-65');
  const ed = generateKeyPairSync('ed25519');
  const doc = (form, which) => JSON.stringify({ v: 2, alg: 'ML-DSA-65-Ed25519', 'ml-dsa-65': b64(ml[which], form), ed25519: b64(ed[which], form) });
  publicText = doc('spki', 'publicKey');
  privateText = doc('pkcs8', 'privateKey');
  says = 'version 2: ML-DSA-65 and Ed25519, both on every link';
} else {
  const { publicKey, privateKey } = generateKeyPairSync(type);
  publicText = b64(publicKey, 'spki');
  privateText = b64(privateKey, 'pkcs8');
  says = type === 'ed25519' ? 'Ed25519' : 'ML-DSA-65';
}

console.log(`# The Tracker’s setting (not a secret; ${says}):`);
console.log(`HOST_PUBLIC_KEY=${publicText}`);
console.log('');
console.log('# The host app’s secret (keep it with its other secrets; never in the Tracker, never in git):');
console.log(`TRACKER_SIGNING_KEY=${privateText}`);
