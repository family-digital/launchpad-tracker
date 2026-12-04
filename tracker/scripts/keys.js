#!/usr/bin/env node
/**
 * A new key pair for one Tracker and its host app: Ed25519, or ML-DSA-65 when asked.
 *
 *   npm run keys
 *   npm run keys -- --alg ml-dsa-65
 *
 * HOST_PUBLIC_KEY goes in the Tracker's settings (it isn't a secret).
 * TRACKER_SIGNING_KEY goes in the host app's secrets, never in the Tracker or
 * in git: whoever holds it can sign anyone in. A new pair for every
 * deployment; a leaked private key is replaced by a new pair, the old public
 * key taken out of the Tracker. The key's type is the algorithm its links
 * carry (EdDSA or ML-DSA-65); to move a Tracker from one key to the next, the
 * new public key goes in HOST_PUBLIC_KEY_NEXT until the host signs with it.
 */
import { generateKeyPairSync } from 'node:crypto';
import { parseArgs } from 'node:util';

const TYPES = ['ed25519', 'ml-dsa-65'];
let type;
try {
  ({ alg: type } = parseArgs({ options: { alg: { type: 'string', default: 'ed25519' } } }).values);
  if (!TYPES.includes(type)) throw new Error(`--alg ${type}: the Tracker takes ${TYPES.join(' or ')}`);
} catch (err) {
  console.error(`${err.message}\nusage: npm run keys [-- --alg ${TYPES.join('|')}]`);
  process.exit(2);
}

const { publicKey, privateKey } = generateKeyPairSync(type);
const b64 = (key, form) => key.export({ format: 'der', type: form }).toString('base64');

console.log(`# The Tracker’s setting (not a secret; ${type === 'ed25519' ? 'Ed25519' : 'ML-DSA-65'}):`);
console.log(`HOST_PUBLIC_KEY=${b64(publicKey, 'spki')}`);
console.log('');
console.log('# The host app’s secret (keep it with its other secrets; never in the Tracker, never in git):');
console.log(`TRACKER_SIGNING_KEY=${b64(privateKey, 'pkcs8')}`);
