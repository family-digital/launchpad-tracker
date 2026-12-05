// The host's link with a version 2 key document, over real HTTP against real Postgres: a Tracker whose HOST_PUBLIC_KEY
// is a v2 document takes links signed by both its keys alone; one in the middle of a switch (its v1 key, the document
// next) takes either; the switch done and the way back each change which links open, and no one signed in is signed
// out by any step. The token's own checks are `tests/sign-in-v2.test.js`'s.
import assert from 'node:assert/strict';
import { randomBytes, sign } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';

import { signInLink } from '../../host/sign-in-link.mjs';
import { HYBRID, messageRepresentative } from '../../server/signIn.js';
import { V2, hostPair } from '../fixtures/host-keys.js';
import { startTracker } from './harness.js';

let v2;
let switching;
before(async () => {
  [v2, switching] = await Promise.all([
    startTracker('keys_v2', { hostKey: V2 }),
    // A host moving from its Ed25519 key to a version 2 document: both, for a while.
    startTracker('keys_v1_to_v2', { hostKey: 'ed25519', hostKeyNext: V2 }),
  ]);
});
after(() => Promise.all([v2.close(), switching.close()]));
beforeEach(() => Promise.all([v2.reset(), switching.reset()]));

const stranger = { v2: hostPair(V2), ed25519: hostPair('ed25519'), 'ml-dsa-65': hostPair('ml-dsa-65') };
const peopleOn = async (t) => (await t.db.pool.query('SELECT count(*)::int AS n FROM people')).rows[0].n;
const meOn = async (t, cookie) => (await t.ok(await t.call({ cookie }, '/api/me'))).person;
const failed = (opened) => [opened.status, opened.location, opened.cookie];
const refused = [303, '/sign-in-failed', null];
const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const claimsFor = (t, more = {}) => {
  const iat = Math.floor(Date.now() / 1000);
  return { aud: t.base, sub: 'x', name: 'Mallory', role: 'admin', iat, exp: iat + 60, jti: randomBytes(18).toString('base64url'), ...more };
};
/** A v2 link for `t` whose signature is the halves `halves` makes from the signing input's representative. */
const assembled = (t, halves, claims = claimsFor(t)) => {
  const input = `${b64({ alg: HYBRID.alg, typ: 'JWT' })}.${b64(claims)}`;
  const m = messageRepresentative(Buffer.from(input));
  return `${t.base}/sign-in?token=${input}.${Buffer.concat(halves(m)).toString('base64url')}`;
};
const ml = (parts, m) => sign(null, m, { key: parts['ml-dsa-65'].privateKey, context: Buffer.from(HYBRID.label) });
const ed = (parts, m) => sign(null, m, parts.ed25519.privateKey);
const linkBy = (t, privateKey, who = { sub: 'host-7', name: 'Sam', role: 'team' }) => signInLink({ appUrl: t.base, privateKey, ...who });

test('a v2 host key: its link signs a person in, once, where the link said to land, the same person by their host id', async () => {
  const href = v2.link({ sub: 'host-42', name: 'Ari', role: 'team', email: 'ari@example.com', next: '/week' });
  const signed = await v2.open(href);
  assert.deepEqual([signed.status, signed.location], [303, '/week']);
  const person = await meOn(v2, signed.cookie);
  assert.deepEqual([person.name, person.role], ['Ari', 'team']);
  assert.deepEqual(failed(await v2.open(href)), refused, 'a second use');
  const again = await v2.open(v2.link({ sub: 'host-42', name: 'Ari K', role: 'client' }));
  assert.equal((await meOn(v2, again.cookie)).id, person.id);
  assert.equal(await peopleOn(v2), 1);
  assert.equal(v2.host.publicKey.alg, HYBRID.alg);
});

test('a v2 Tracker refuses a link with either half missing or wrong, a version 1 link by its own keys, and another document’s, making no one', async () => {
  const own = v2.host.parts;
  const other = stranger.v2.parts;
  const bad = {
    'ML-DSA-65 half missing': assembled(v2, (m) => [ed(own, m)]),
    'ML-DSA-65 half zeroed': assembled(v2, (m) => [Buffer.alloc(HYBRID.mlDsaBytes), ed(own, m)]),
    'ML-DSA-65 half another key’s': assembled(v2, (m) => [ml(other, m), ed(own, m)]),
    'Ed25519 half missing': assembled(v2, (m) => [ml(own, m)]),
    'Ed25519 half zeroed': assembled(v2, (m) => [ml(own, m), Buffer.alloc(HYBRID.ed25519Bytes)]),
    'Ed25519 half another key’s': assembled(v2, (m) => [ml(own, m), ed(other, m)]),
    'EdDSA by its own Ed25519 key': linkBy(v2, own.ed25519.privateKey, { sub: 'x', name: 'Mallory', role: 'admin' }),
    'ML-DSA-65 by its own ML-DSA-65 key': linkBy(v2, own['ml-dsa-65'].privateKey, { sub: 'x', name: 'Mallory', role: 'admin' }),
    'another document': linkBy(v2, stranger.v2.privateKey, { sub: 'x', name: 'Mallory', role: 'admin' }),
    'too long': `${v2.base}/sign-in?token=${'x'.repeat(8509)}`,
  };
  for (const [why, href] of Object.entries(bad)) assert.deepEqual(failed(await v2.open(href)), refused, why);
  assert.equal(await peopleOn(v2), 0);
  // The same halves, assembled the same way, sign in: what refused each above was the half it named.
  const fine = await v2.open(assembled(v2, (m) => [ml(own, m), ed(own, m)], claimsFor(v2, { role: 'team' })));
  assert.deepEqual([fine.status, fine.location], [303, '/']);
});

test('a v2 token at its cap, 8508 characters, comes through HTTP whole and signs in', async () => {
  let href = null;
  for (let n = 0; n < 5000 && !href; n += 1) {
    const claims = { ...claimsFor(v2, { role: 'team' }), pad: 'x'.repeat(n) };
    if (b64({ alg: HYBRID.alg, typ: 'JWT' }).length + 1 + b64(claims).length + 1 + 4498 === 8508) href = assembled(v2, (m) => [ml(v2.host.parts, m), ed(v2.host.parts, m)], claims);
  }
  assert.equal(new URL(href).searchParams.get('token').length, 8508);
  const signed = await v2.open(href);
  assert.deepEqual([signed.status, signed.location], [303, '/']);
  assert.equal((await meOn(v2, signed.cookie)).role, 'team');
});

test('the switch, step by step: v1 alone, both, v2 alone, and back; each step opens its own links alone and signs no one out', async () => {
  const { hostPublicKey, hostPublicKeyNext } = switching.config;
  const oldLink = () => linkBy(switching, switching.host.privateKey);
  const newLink = () => linkBy(switching, switching.hostNext.privateKey);
  const pin = (key, next) => Object.assign(switching.config, { hostPublicKey: key, hostPublicKeyNext: next });
  try {
    // Before: v1 alone, as every Tracker is today. Sam signs in; that session is held through every step.
    pin(hostPublicKey, null);
    const before = await switching.open(oldLink());
    const sam = await meOn(switching, before.cookie);
    assert.deepEqual(failed(await switching.open(newLink())), refused, 'v1 alone: a v2 link');
    // Step 1: the document next. Both open, as one person.
    pin(hostPublicKey, hostPublicKeyNext);
    const viaOld = await switching.open(oldLink());
    const viaNew = await switching.open(newLink());
    assert.deepEqual([viaOld.status, viaNew.status], [303, 303]);
    assert.equal((await meOn(switching, viaNew.cookie)).id, sam.id);
    for (const key of [stranger.v2.privateKey, stranger.ed25519.privateKey, switching.hostNext.parts.ed25519.privateKey]) {
      assert.deepEqual(failed(await switching.open(linkBy(switching, key, { sub: 'x', name: 'Mallory', role: 'admin' }))), refused);
    }
    // Step 3: the document alone (step 2, the host signing v2, is the host's). v1 links stop.
    pin(hostPublicKeyNext, null);
    assert.deepEqual(failed(await switching.open(oldLink())), refused, 'v2 alone: a v1 link');
    assert.equal((await switching.open(newLink())).status, 303);
    // The way back: v1 alone again.
    pin(hostPublicKey, null);
    assert.deepEqual(failed(await switching.open(newLink())), refused, 'back to v1: a v2 link');
    assert.equal((await switching.open(oldLink())).status, 303);
    // Signed out by none of it: the session from before step 1 is still Sam's.
    assert.equal((await meOn(switching, before.cookie))?.id, sam.id);
    assert.equal(await peopleOn(switching), 1);
  } finally {
    pin(hostPublicKey, hostPublicKeyNext);
  }
});
