// The host's link with each kind of key, over real HTTP against real Postgres:
// a Tracker whose HOST_PUBLIC_KEY is Ed25519 takes EdDSA links alone, one whose
// key is ML-DSA-65 takes ML-DSA-65 links alone, and one given HOST_PUBLIC_KEY_NEXT
// takes either key's, the same person whichever signed. The token's own checks
// are `tests/sign-in-keys.test.js`'s.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';

import { signInLink } from '../../host/sign-in-link.mjs';
import { startTracker } from './harness.js';

let ed;
let ml;
let both;
before(async () => {
  [ed, ml, both] = await Promise.all([
    startTracker('keys_ed25519'),
    startTracker('keys_mldsa', { hostKey: 'ml-dsa-65' }),
    // A host moving from its Ed25519 key to an ML-DSA-65 one: both keys, for a while.
    startTracker('keys_switch', { hostKey: 'ed25519', hostKeyNext: 'ml-dsa-65' }),
  ]);
});
after(() => Promise.all([ed.close(), ml.close(), both.close()]));
beforeEach(() => Promise.all([ed.reset(), ml.reset(), both.reset()]));

const stranger = { ed25519: generateKeyPairSync('ed25519'), 'ml-dsa-65': generateKeyPairSync('ml-dsa-65') };
const peopleOn = async (t) => (await t.db.pool.query('SELECT count(*)::int AS n FROM people')).rows[0].n;
const meOn = async (t, cookie) => (await t.ok(await t.call({ cookie }, '/api/me'))).person;
const failed = (opened) => [opened.status, opened.location, opened.cookie];
const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
/** A token for `t` over the header and claims a test names, signed by `key`, as a link to its /sign-in. */
const handMade = (t, header, claims, key) => {
  const signed = `${b64(header)}.${b64(claims)}`;
  return `${t.base}/sign-in?token=${signed}.${sign(null, Buffer.from(signed), key).toString('base64url')}`;
};
const claimsFor = (t, more = {}) => {
  const iat = Math.floor(Date.now() / 1000);
  return { aud: t.base, sub: 'x', name: 'Mallory', role: 'admin', iat, exp: iat + 60, jti: randomBytes(18).toString('base64url'), ...more };
};

for (const [label, type, t] of [['an Ed25519', 'ed25519', () => ed], ['an ML-DSA-65', 'ml-dsa-65', () => ml]]) {
  test(`${label} host key: its link signs a person in, once, where the link said to land`, async () => {
    const tracker = t();
    const href = tracker.link({ sub: 'host-42', name: 'Ari', role: 'team', email: 'ari@example.com', next: '/week' });
    assert.equal(new URL(href).searchParams.get('token').split('.').length, 3);
    const signed = await tracker.open(href);
    assert.deepEqual([signed.status, signed.location], [303, '/week']);
    const person = await meOn(tracker, signed.cookie);
    assert.deepEqual([person.name, person.role], ['Ari', 'team']);
    assert.deepEqual(failed(await tracker.open(href)), [303, '/sign-in-failed', null], 'a second use');
    const again = await tracker.open(tracker.link({ sub: 'host-42', name: 'Ari K', role: 'client' }));
    assert.equal((await meOn(tracker, again.cookie)).id, person.id, 'the same person by their host id');
    assert.equal(await peopleOn(tracker), 1);
    assert.equal(type, tracker.host.publicKey.asymmetricKeyType);
  });
}

test('an Ed25519 Tracker refuses ML-DSA-65 links, and an ML-DSA-65 Tracker refuses EdDSA links, making no one', async () => {
  const cross = [
    [ed, signInLink({ appUrl: ed.base, privateKey: stranger['ml-dsa-65'].privateKey, sub: 'x', name: 'Mallory', role: 'admin' })],
    [ed, handMade(ed, { alg: 'ML-DSA-65' }, claimsFor(ed), ed.host.privateKey)],
    [ml, signInLink({ appUrl: ml.base, privateKey: stranger.ed25519.privateKey, sub: 'x', name: 'Mallory', role: 'admin' })],
    [ml, handMade(ml, { alg: 'EdDSA' }, claimsFor(ml), stranger.ed25519.privateKey)],
  ];
  for (const [t, href] of cross) assert.deepEqual(failed(await t.open(href)), [303, '/sign-in-failed', null], href.slice(0, 80));
  assert.deepEqual([await peopleOn(ed), await peopleOn(ml)], [0, 0]);
});

test('an ML-DSA-65 Tracker refuses every link that fails a check: another key, a changed claim, another algorithm, alg none, too long', async () => {
  const good = new URL(ml.link({ sub: 'x', name: 'Mallory', role: 'client' }));
  const [h, , s] = good.searchParams.get('token').split('.');
  const tampered = `${ml.base}/sign-in?token=${h}.${b64(claimsFor(ml, { role: 'admin' }))}.${s}`;
  const bad = [
    signInLink({ appUrl: ml.base, privateKey: stranger['ml-dsa-65'].privateKey, sub: 'x', name: 'Mallory', role: 'admin' }),
    tampered,
    `${ml.base}/sign-in?token=${b64({ alg: 'none' })}.${b64(claimsFor(ml))}.`,
    handMade(ml, { alg: 'HS256' }, claimsFor(ml), stranger.ed25519.privateKey),
    handMade(ml, '{"alg":"ML-DSA-65","alg":"ML-DSA-65"}', claimsFor(ml), ml.host.privateKey),
    `${ml.base}/sign-in?token=${'x'.repeat(8423)}`,
    signInLink({ appUrl: 'https://tracker.other.example', privateKey: ml.host.privateKey, sub: 'x', name: 'Elsewhere', role: 'team' }).replace('https://tracker.other.example', ml.base),
  ];
  for (const href of bad) assert.deepEqual(failed(await ml.open(href)), [303, '/sign-in-failed', null], href.slice(0, 80));
  assert.equal(await peopleOn(ml), 0);
});

test('an ML-DSA-65 token at its cap, 8422 characters, comes through HTTP whole and signs in', async () => {
  const header = { alg: 'ML-DSA-65', typ: 'JWT' };
  let href = null;
  for (let n = 0; n < 5000 && !href; n += 1) {
    const claims = { ...claimsFor(ml, { role: 'team' }), pad: 'x'.repeat(n) };
    if (b64(header).length + 1 + b64(claims).length + 1 + 4412 === 8422) href = handMade(ml, header, claims, ml.host.privateKey);
  }
  assert.equal(new URL(href).searchParams.get('token').length, 8422);
  const signed = await ml.open(href);
  assert.deepEqual([signed.status, signed.location], [303, '/']);
  assert.equal((await meOn(ml, signed.cookie)).role, 'team');
});

test('during a switch of keys either key’s link signs in, the same person whichever signed, and no stranger’s', async () => {
  const viaOld = await both.open(both.link({ sub: 'host-7', name: 'Sam', role: 'team' }));
  const viaNew = await both.open(signInLink({ appUrl: both.base, privateKey: both.hostNext.privateKey, sub: 'host-7', name: 'Sam', role: 'team' }));
  assert.deepEqual([viaOld.status, viaNew.status, viaNew.location], [303, 303, '/']);
  assert.equal((await meOn(both, viaOld.cookie)).id, (await meOn(both, viaNew.cookie)).id);
  for (const type of ['ed25519', 'ml-dsa-65']) {
    const href = signInLink({ appUrl: both.base, privateKey: stranger[type].privateKey, sub: 'x', name: 'Mallory', role: 'admin' });
    assert.deepEqual(failed(await both.open(href)), [303, '/sign-in-failed', null], type);
  }
  assert.equal(await peopleOn(both), 1);
});

test('the switch done (the new key HOST_PUBLIC_KEY, no NEXT): the old key’s links stop and the new one’s still open', async () => {
  const { hostPublicKey, hostPublicKeyNext } = both.config;
  try {
    both.config.hostPublicKey = both.hostNext.publicKey;
    both.config.hostPublicKeyNext = null;
    assert.deepEqual(failed(await both.open(both.link({ sub: 'host-7', name: 'Sam', role: 'team' }))), [303, '/sign-in-failed', null]);
    const viaNew = await both.open(signInLink({ appUrl: both.base, privateKey: both.hostNext.privateKey, sub: 'host-7', name: 'Sam', role: 'team' }));
    assert.equal(viaNew.status, 303);
    assert.ok(viaNew.cookie);
  } finally {
    Object.assign(both.config, { hostPublicKey, hostPublicKeyNext });
  }
});
