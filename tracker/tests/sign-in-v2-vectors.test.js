// The version 2 sign-in link's test vectors (tests/fixtures/sign-in-v2-vectors.json, made by
// scripts/sign-in-v2-vectors.js): every implementation of the check must give each token its verdict, and ours does.
// The file holds a key document's public text alone and tokens signed for it; its keys were throwaway.
import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { readPublicKey } from '../server/config.js';
import { HYBRID, verifySignInToken } from '../server/signIn.js';

const vectors = JSON.parse(readFileSync(new URL('./fixtures/sign-in-v2-vectors.json', import.meta.url), 'utf8'));
const key = readPublicKey(vectors.key);
const at = (token) => verifySignInToken(token, { publicKey: key.value, audience: vectors.audience, now: Date.parse(vectors.now) });

test('the vectors are version 2, for one key document, with no private key in them', () => {
  assert.equal(vectors.alg, HYBRID.alg);
  assert.equal(key.value?.v, 2, key.error);
  assert.deepEqual(Object.keys(JSON.parse(vectors.key)), ['v', 'alg', 'ml-dsa-65', 'ed25519']);
  assert.deepEqual(Object.keys(vectors), ['about', 'alg', 'key', 'audience', 'now', 'valid', 'invalid']);
  // Its key members are public keys (SPKI), none a private one (PKCS#8), and nothing else in the file is a key.
  for (const member of ['ml-dsa-65', 'ed25519']) {
    const der = Buffer.from(JSON.parse(vectors.key)[member], 'base64');
    assert.equal(createPublicKey({ key: der, format: 'der', type: 'spki' }).type, 'public', member);
    assert.throws(() => createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }), undefined, member);
  }
  assert.doesNotMatch(JSON.stringify(vectors), /PRIVATE KEY/);
  for (const v of [...vectors.valid, ...vectors.invalid]) assert.deepEqual(Object.keys(v).sort(), v.error ? ['error', 'name', 'token'] : ['name', 'token'], v.name);
  assert.ok(vectors.valid.length >= 2 && vectors.invalid.length >= 15);
});

test('every valid vector opens under the document, and every invalid one is refused with its own error', () => {
  for (const { name, token } of vectors.valid) assert.ok(at(token).value, `${name}: ${at(token).error}`);
  for (const { name, token, error } of vectors.invalid) assert.deepEqual(at(token), { error }, name);
  // The halves the file names: a v2 link whose ML-DSA-65 half or Ed25519 half is missing or wrong is refused.
  const names = vectors.invalid.map((v) => v.name);
  for (const half of ['ML-DSA-65', 'Ed25519']) {
    for (const how of ['missing', 'zeroed', 'by another key']) assert.ok(names.includes(`the ${half} half ${how}`), `${half} ${how}`);
  }
});
