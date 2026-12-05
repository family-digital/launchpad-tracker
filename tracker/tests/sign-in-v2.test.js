// Signing in from the host app with a version 2 key document: an ML-DSA-65 key and an Ed25519 key, and every link
// signed by both (RFC 10073's id-MLDSA65-Ed25519-SHA512 in a JWS, `alg` ML-DSA-65-Ed25519). Both halves are required;
// the version is the pinned document's, read from HOST_PUBLIC_KEY, never the token's; a document's own keys alone open
// nothing. Version 1 (one Ed25519 or ML-DSA-65 key) is `sign-in-keys.test.js`'s, unchanged. Every key is made here,
// in the test; the RFC's and the JOSE draft's examples are their public parts alone.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { readPrivateKey, signInLink, signInToken } from '../host/sign-in-link.mjs';
import { readConfig, readPublicKey } from '../server/config.js';
import { HEADER_AND_CLAIMS_MAX, HYBRID, hostKeyOf, messageRepresentative, tokenMaxFor, verifyHybrid, verifySignInToken } from '../server/signIn.js';
import { V2, V2_ALG, documentOf, hostPair } from './fixtures/host-keys.js';

const APP = 'https://tracker.example.com';
const NOW = Date.parse('2026-12-05T12:00:00Z');
const LABEL = 'COMPSIG-MLDSA65-Ed25519-SHA512';
const ML_BYTES = 3309;
const ED_BYTES = 64;
const pair = hostPair(V2);
const stranger = hostPair(V2);
const v1 = { ed25519: hostPair('ed25519'), 'ml-dsa-65': hostPair('ml-dsa-65') };
const person = (privateKey, more = {}) => ({ appUrl: APP, privateKey, sub: 'u-42', name: 'Ari', role: 'team', now: NOW, ...more });
const check = (token, publicKey, { publicKeyNext = null, audience = APP } = {}) => verifySignInToken(token, { publicKey, publicKeyNext, audience, now: NOW });
const claims = { aud: APP, sub: 'u-42', name: 'Ari', role: 'team', iat: NOW / 1000, exp: NOW / 1000 + 60, jti: 'j'.repeat(24) };
const b64 = (text) => Buffer.from(text).toString('base64url');
const headerOf = (token) => JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
const spki = (key) => key.export({ format: 'der', type: 'spki' }).toString('base64');
const flip = (bytes, at) => {
  const copy = Buffer.from(bytes);
  copy[at] ^= 1;
  return copy;
};

/** A v2 token whose signature a test assembles from halves it makes itself, over a header and claims it names. */
const assembled = (halves, { header = { alg: V2_ALG, typ: 'JWT' }, body = claims } = {}) => {
  const input = Buffer.from(`${b64(JSON.stringify(header))}.${b64(JSON.stringify(body))}`);
  const representative = messageRepresentative(input);
  const signature = Buffer.concat(halves({ input, representative }));
  return `${input}.${signature.toString('base64url')}`;
};
/** The two halves as the host makes them, from a pair's parts. */
const mlHalf = (parts, m) => sign(null, m, { key: parts['ml-dsa-65'].privateKey, context: Buffer.from(LABEL) });
const edHalf = (parts, m) => sign(null, m, parts.ed25519.privateKey);

test('RFC 10073 id-MLDSA65-Ed25519-SHA512: its own vector verifies under the Tracker check, and fails with either half changed', () => {
  const vector = JSON.parse(readFileSync(new URL('./fixtures/rfc10073-mldsa65-ed25519.json', import.meta.url), 'utf8'));
  assert.equal(vector.tcId, 'id-MLDSA65-Ed25519-SHA512');
  const pk = Buffer.from(vector.pk, 'base64');
  assert.equal(pk.length, 1952 + 32, 'mldsaPK || tradPK');
  const keys = {
    'ml-dsa-65': createPublicKey({ key: { kty: 'AKP', alg: 'ML-DSA-65', pub: pk.subarray(0, 1952).toString('base64url') }, format: 'jwk' }),
    ed25519: createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: pk.subarray(1952).toString('base64url') }, format: 'jwk' }),
  };
  const m = Buffer.from(vector.m, 'base64');
  const s = Buffer.from(vector.s, 'base64');
  assert.equal(s.length, HYBRID.signatureBytes);
  assert.equal(verifyHybrid(m, keys, s), true, 'the RFC’s signature over its message, the empty context');
  assert.equal(verifyHybrid(m, keys, flip(s, 100)), false, 'its ML-DSA-65 half changed');
  assert.equal(verifyHybrid(m, keys, flip(s, ML_BYTES + 10)), false, 'its Ed25519 half changed');
  assert.equal(verifyHybrid(Buffer.concat([m, Buffer.from('!')]), keys, s), false, 'another message');
  // The RFC's second signature was made with an application context; the Tracker's links take the empty one alone.
  assert.equal(verifyHybrid(m, keys, Buffer.from(vector.sWithContext, 'base64')), false, 'a signature made under another context');
});

test('the JOSE draft example (ML-DSA-44-Ed25519): its message representative is ours byte for byte, over the JWS signing input', () => {
  const example = JSON.parse(readFileSync(new URL('./fixtures/jose-ml-dsa-44-ed25519.json', import.meta.url), 'utf8'));
  const [h, p, s] = example.jws.split('.');
  const input = Buffer.from(`${h}.${p}`);
  assert.deepEqual(input, Buffer.from(example.raw_to_be_signed, 'hex'), 'the draft signs the JWS signing input, as RFC 7515 says');
  const representative = messageRepresentative(input, example.label);
  assert.deepEqual(representative, Buffer.from(example.raw_message_representative, 'hex'), 'prefix, label, an empty context and SHA-512 of the input');
  // And its signature: the ML-DSA half (ML-DSA-44, 2420 bytes) with the label as its context, then Ed25519, both over it.
  const pub = Buffer.from(example.jwk.pub, 'base64url');
  const ml = createPublicKey({ key: { kty: 'AKP', alg: 'ML-DSA-44', pub: pub.subarray(0, 1312).toString('base64url') }, format: 'jwk' });
  const ed = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: pub.subarray(1312).toString('base64url') }, format: 'jwk' });
  const signature = Buffer.from(s, 'base64url');
  assert.equal(signature.length, 2420 + 64);
  assert.equal(verify(null, representative, { key: ml, context: Buffer.from(example.label) }, signature.subarray(0, 2420)), true);
  assert.equal(verify(null, representative, ed, signature.subarray(2420)), true);
});

test('a v2 link the host function signs opens under its key document: alg ML-DSA-65-Ed25519, 3373 bytes, ML-DSA-65 first', () => {
  assert.deepEqual({ ...HYBRID }, { alg: V2_ALG, label: LABEL, mlDsaBytes: ML_BYTES, ed25519Bytes: ED_BYTES, signatureBytes: 3373 });
  const token = signInToken(person(pair.privateKey));
  assert.deepEqual(headerOf(token), { alg: V2_ALG, typ: 'JWT' });
  const [h, p, s] = token.split('.');
  const signature = Buffer.from(s, 'base64url');
  assert.equal(signature.length, 3373);
  const representative = messageRepresentative(Buffer.from(`${h}.${p}`));
  assert.equal(verify(null, representative, { key: pair.parts['ml-dsa-65'].publicKey, context: Buffer.from(LABEL) }, signature.subarray(0, ML_BYTES)), true, 'ML-DSA-65 first, the label its context');
  assert.equal(verify(null, representative, pair.parts.ed25519.publicKey, signature.subarray(ML_BYTES)), true, 'then Ed25519, pure');
  const checked = check(token, pair.publicKey);
  assert.deepEqual({ ...checked.value, jti: typeof checked.value.jti }, { sub: 'u-42', name: 'Ari', role: 'team', email: null, jti: 'string', exp: NOW / 1000 + 60 });
  // The private document's text signs as its read form does, and a link carries the token whole.
  assert.ok(check(signInToken(person(pair.privateText)), pair.publicKey).value);
  const link = new URL(signInLink({ ...person(pair.privateKey), next: '/week' }));
  assert.ok(check(link.searchParams.get('token'), pair.publicKey).value);
  assert.ok(link.href.length > 4600 && link.href.length < 5200, String(link.href.length));
});

test('a v2 link whose ML-DSA-65 half is missing, zeroed, flipped, another key, unlabelled or over the bare input is refused', () => {
  const own = pair.parts;
  const cases = {
    'missing (the Ed25519 half alone)': ({ representative }) => [edHalf(own, representative)],
    'zeroed': ({ representative }) => [Buffer.alloc(ML_BYTES), edHalf(own, representative)],
    'a bit flipped': ({ representative }) => [flip(mlHalf(own, representative), 7), edHalf(own, representative)],
    'another key': ({ representative }) => [mlHalf(stranger.parts, representative), edHalf(own, representative)],
    'without the label as its context': ({ representative }) => [sign(null, representative, own['ml-dsa-65'].privateKey), edHalf(own, representative)],
    'over the signing input rather than its representative': ({ input, representative }) => [mlHalf(own, input), edHalf(own, representative)],
    'a version 1 ML-DSA-65 signature of the signing input': ({ input, representative }) => [sign(null, input, own['ml-dsa-65'].privateKey), edHalf(own, representative)],
  };
  for (const [why, halves] of Object.entries(cases)) assert.deepEqual(check(assembled(halves), pair.publicKey), { error: 'bad signature' }, why);
  // The good halves, assembled the same way, open: what refuses each case above is its ML-DSA-65 half.
  assert.ok(check(assembled(({ representative }) => [mlHalf(own, representative), edHalf(own, representative)]), pair.publicKey).value);
});

test('a v2 link whose Ed25519 half is missing, zeroed, flipped, another key or over the bare input is refused', () => {
  const own = pair.parts;
  const cases = {
    'missing (the ML-DSA-65 half alone)': ({ representative }) => [mlHalf(own, representative)],
    'zeroed': ({ representative }) => [mlHalf(own, representative), Buffer.alloc(ED_BYTES)],
    'a bit flipped': ({ representative }) => [mlHalf(own, representative), flip(edHalf(own, representative), 3)],
    'another key': ({ representative }) => [mlHalf(own, representative), edHalf(stranger.parts, representative)],
    'over the signing input rather than its representative': ({ input, representative }) => [mlHalf(own, representative), edHalf(own, input)],
  };
  for (const [why, halves] of Object.entries(cases)) assert.deepEqual(check(assembled(halves), pair.publicKey), { error: 'bad signature' }, why);
});

test('a v2 signature with its halves swapped, a byte more or a byte less, or no signature at all is refused', () => {
  const [h, p, s] = signInToken(person(pair.privateKey)).split('.');
  const bytes = Buffer.from(s, 'base64url');
  const cases = {
    'halves swapped': Buffer.concat([bytes.subarray(ML_BYTES), bytes.subarray(0, ML_BYTES)]),
    'one byte more': Buffer.concat([bytes, Buffer.from([0])]),
    'one byte less': bytes.subarray(0, -1),
    'all zeros': Buffer.alloc(3373),
  };
  for (const [why, sig] of Object.entries(cases)) assert.deepEqual(check(`${h}.${p}.${sig.toString('base64url')}`, pair.publicKey), { error: 'bad signature' }, why);
  assert.deepEqual(check(`${h}.${p}.`, pair.publicKey), { error: 'not a JWT' });
});

test('a v2 key document takes ML-DSA-65-Ed25519 alone: an EdDSA or ML-DSA-65 link its own component keys signed is refused', () => {
  const refused = { error: `not an ${V2_ALG} JWT` };
  // Each of the document's own keys, signing a version 1 link on its own: the downgrade an attacker who broke one would try.
  assert.deepEqual(check(signInToken(person(pair.parts.ed25519.privateKey)), pair.publicKey), refused, 'EdDSA by its Ed25519 key');
  assert.deepEqual(check(signInToken(person(pair.parts['ml-dsa-65'].privateKey)), pair.publicKey), refused, 'ML-DSA-65 by its ML-DSA-65 key');
  // A real composite signature under a header naming another algorithm, or another spelling of this one.
  const good = ({ representative }) => [mlHalf(pair.parts, representative), edHalf(pair.parts, representative)];
  for (const alg of ['EdDSA', 'ML-DSA-65', 'ml-dsa-65-ed25519', 'ML-DSA-65-ES256', 'ML-DSA-44-Ed25519', 'Ed25519-ML-DSA-65', 'none', 'HS256']) {
    assert.deepEqual(check(assembled(good, { header: { alg, typ: 'JWT' } }), pair.publicKey), refused, alg);
  }
  for (const header of [`{"alg":"${V2_ALG}","alg":"${V2_ALG}"}`, `{"alg":"EdDSA","alg":"${V2_ALG}"}`, '{"typ":"JWT"}', `{"alg":["${V2_ALG}"]}`, `{"alg":"${V2_ALG}","crit":["b64"]}`]) {
    const signed = `${b64(header)}.${b64(JSON.stringify(claims))}`;
    const representative = messageRepresentative(Buffer.from(signed));
    const sig = Buffer.concat([mlHalf(pair.parts, representative), edHalf(pair.parts, representative)]).toString('base64url');
    assert.deepEqual(check(`${signed}.${sig}`, pair.publicKey), refused, header);
  }
});

test('the version is the pinned document, never the token: under a v1 key a v2 link is refused, and under a v2 document a v1 link is', () => {
  const v2Token = signInToken(person(pair.privateKey));
  assert.deepEqual(check(v2Token, v1.ed25519.publicKey), { error: 'too long' }, 'past what an Ed25519 key takes: not even split');
  assert.deepEqual(check(v2Token, v1['ml-dsa-65'].publicKey), { error: 'not an ML-DSA-65 JWT' });
  for (const type of ['ed25519', 'ml-dsa-65']) {
    assert.deepEqual(check(signInToken(person(v1[type].privateKey)), pair.publicKey), { error: `not an ${V2_ALG} JWT` }, type);
  }
  // Another document's link: the same algorithm, other keys.
  assert.deepEqual(check(signInToken(person(stranger.privateKey)), pair.publicKey), { error: 'bad signature' });
  // A token changed after signing: a client can't make themselves an admin.
  const [h, , s] = v2Token.split('.');
  assert.deepEqual(check(`${h}.${b64(JSON.stringify({ ...claims, role: 'admin' }))}.${s}`, pair.publicKey), { error: 'bad signature' });
});

test('during the switch (a v1 key, the v2 document next) each opens its own links alone; the document keys alone open nothing', () => {
  for (const [publicKey, publicKeyNext] of [[v1.ed25519.publicKey, pair.publicKey], [pair.publicKey, v1.ed25519.publicKey]]) {
    const both = { publicKeyNext };
    assert.ok(check(signInToken(person(v1.ed25519.privateKey)), publicKey, both).value, 'a v1 link');
    assert.ok(check(signInToken(person(pair.privateKey)), publicKey, both).value, 'a v2 link');
    // The document's Ed25519 key signing EdDSA is checked against the v1 key, whose algorithm EdDSA is, and fails there.
    assert.deepEqual(check(signInToken(person(pair.parts.ed25519.privateKey)), publicKey, both), { error: 'bad signature' });
    const named = (a, b) => ({ error: `not an ${publicKey === pair.publicKey ? `${b} or ${a}` : `${a} or ${b}`} JWT` });
    assert.deepEqual(check(signInToken(person(pair.parts['ml-dsa-65'].privateKey)), publicKey, both), named('EdDSA', V2_ALG));
    assert.deepEqual(check(signInToken(person(stranger.privateKey)), publicKey, both), { error: 'bad signature' });
    // An EdDSA token keeps its own cap beside the document's.
    const edOver = `${b64('{"alg":"EdDSA"}')}.${b64(JSON.stringify({ ...claims, pad: 'x'.repeat(3000) }))}.${'A'.repeat(86)}`;
    assert.ok(edOver.length > 4096 && edOver.length < 8508);
    assert.deepEqual(check(edOver, publicKey, both), { error: 'too long' });
  }
  // And the switch done: the document alone takes its own links and no v1 link, as the test above says.
  assert.deepEqual(check(signInToken(person(v1.ed25519.privateKey)), pair.publicKey), { error: `not an ${V2_ALG} JWT` });
});

const env = {
  APP_URL: 'https://tracker.example.com/',
  HOST_URL: 'https://app.example.com/office',
  HOST_NAME: 'Meridian',
  DATABASE_URL: 'postgres://tracker@db/tracker',
  HOST_PUBLIC_KEY: v1.ed25519.publicText,
};

test('a component of a v2 document set again as the other setting v1 key is refused at start: RFC 10073 forbids reusing its keys', () => {
  const shared = 'HOST_PUBLIC_KEY and HOST_PUBLIC_KEY_NEXT share a key: a version 2 document’s two keys are its own alone (RFC 10073), never a version 1 key or another document’s too.';
  for (const type of ['ed25519', 'ml-dsa-65']) {
    const component = spki(pair.parts[type].publicKey);
    assert.deepEqual(readConfig({ ...env, HOST_PUBLIC_KEY: component, HOST_PUBLIC_KEY_NEXT: pair.publicText }).errors, [shared], `${type} as the key, the document next`);
    assert.deepEqual(readConfig({ ...env, HOST_PUBLIC_KEY: pair.publicText, HOST_PUBLIC_KEY_NEXT: component }).errors, [shared], `the document, ${type} next`);
  }
  const half = documentOf('spki', pair.parts['ml-dsa-65'].publicKey, stranger.parts.ed25519.publicKey);
  assert.deepEqual(readConfig({ ...env, HOST_PUBLIC_KEY: pair.publicText, HOST_PUBLIC_KEY_NEXT: half }).errors, [shared], 'two documents sharing one key');
  // Keys of their own: the switch's settings, either way round, and two v1 keys as before.
  assert.equal(readConfig({ ...env, HOST_PUBLIC_KEY_NEXT: pair.publicText }).value.hostPublicKeyNext.alg, V2_ALG);
  assert.equal(readConfig({ ...env, HOST_PUBLIC_KEY: pair.publicText, HOST_PUBLIC_KEY_NEXT: v1.ed25519.publicText }).value.hostPublicKey.alg, V2_ALG);
  assert.equal(readConfig({ ...env, HOST_PUBLIC_KEY_NEXT: v1['ml-dsa-65'].publicText }).value.hostPublicKeyNext.asymmetricKeyType, 'ml-dsa-65');
});

test('HOST_PUBLIC_KEY takes a v2 key document as one line of JSON; another version, alg, member, a name twice or a wrong key is refused, named', () => {
  const read = readPublicKey(pair.publicText);
  assert.ok(Object.isFrozen(read.value));
  assert.deepEqual(Object.keys(read.value), ['v', 'alg', 'ml-dsa-65', 'ed25519']);
  assert.deepEqual([read.value.v, read.value.alg, read.value['ml-dsa-65'].asymmetricKeyType, read.value.ed25519.asymmetricKeyType], [2, V2_ALG, 'ml-dsa-65', 'ed25519']);
  assert.ok(read.value['ml-dsa-65'].equals(pair.parts['ml-dsa-65'].publicKey) && read.value.ed25519.equals(pair.parts.ed25519.publicKey));
  assert.equal(readPublicKey(`  ${pair.publicText}\n`).value.alg, V2_ALG, 'the space around it is not the document’s');
  assert.equal(readPublicKey(documentOf('spki', pair.parts['ml-dsa-65'].publicKey, pair.parts.ed25519.publicKey).replace(/^\{/, '{ ')).value.alg, V2_ALG, 'JSON’s own space inside');
  const doc = JSON.parse(pair.publicText);
  const ml = doc['ml-dsa-65'];
  const ed = doc.ed25519;
  const not = (why, name = 'HOST_PUBLIC_KEY') => `${name} isn’t a version 2 key document: ${why}.`;
  const bad = [
    [{ ...doc, v: 1 }, not('its "v" is 1; the Tracker takes 2 (a version 1 key is one key, not a document)')],
    [{ ...doc, v: 3 }, not('its "v" is 3; the Tracker takes 2 (a version 1 key is one key, not a document)')],
    [{ ...doc, v: '2' }, not('its "v" is "2"; the Tracker takes 2 (a version 1 key is one key, not a document)')],
    [{ alg: doc.alg, 'ml-dsa-65': ml, ed25519: ed }, not('its members are v, alg, ml-dsa-65 and ed25519, each once')],
    [{ ...doc, alg: 'ML-DSA-65-ES256' }, not(`its "alg" is "ML-DSA-65-ES256"; version 2 is ${V2_ALG}`)],
    [{ ...doc, kid: 'x' }, not('its members are v, alg, ml-dsa-65 and ed25519, each once')],
    [{ v: 2, alg: doc.alg, 'ml-dsa-65': ml }, not('its members are v, alg, ml-dsa-65 and ed25519, each once')],
    [{ ...doc, 'ml-dsa-65': ed }, not('its "ml-dsa-65" isn’t an ML-DSA-65 public key (one line of base64 SPKI)')],
    [{ ...doc, ed25519: ml }, not('its "ed25519" isn’t an Ed25519 public key (one line of base64 SPKI)')],
    [{ ...doc, ed25519: spki(generateKeyPairSync('ml-dsa-44').publicKey) }, not('its "ed25519" isn’t an Ed25519 public key (one line of base64 SPKI)')],
    [{ ...doc, 'ml-dsa-65': 'not base64 at all!' }, not('its "ml-dsa-65" isn’t an ML-DSA-65 public key (one line of base64 SPKI)')],
    [{ ...doc, 'ml-dsa-65': JSON.parse(stranger.privateText)['ml-dsa-65'] }, not('its "ml-dsa-65" isn’t an ML-DSA-65 public key (one line of base64 SPKI)')],
  ];
  for (const [value, error] of bad) assert.deepEqual(readPublicKey(JSON.stringify(value)), { error }, JSON.stringify(value).slice(0, 80));
  assert.deepEqual(readPublicKey(pair.publicText.replace('{', '{"v":2,')), { error: not('a member is named twice') });
  for (const text of ['{', '{"v":2', '{}x', '[]', '{"v":2}x']) assert.match(readPublicKey(text).error ?? '', /^HOST_PUBLIC_KEY isn’t a version 2 key document: /, text);
  assert.deepEqual(readPublicKey(JSON.stringify({ ...doc, v: 9 }), 'HOST_PUBLIC_KEY_NEXT'), { error: not('its "v" is 9; the Tracker takes 2 (a version 1 key is one key, not a document)', 'HOST_PUBLIC_KEY_NEXT') });
  // The setting, through the config as a deployment gives it.
  assert.equal(readConfig({ ...env, HOST_PUBLIC_KEY: pair.publicText }).value.hostPublicKey.alg, V2_ALG);
  assert.deepEqual(readConfig({ ...env, HOST_PUBLIC_KEY: JSON.stringify({ ...doc, v: 3 }) }).errors, [not('its "v" is 3; the Tracker takes 2 (a version 1 key is one key, not a document)')]);
});

test('hostKeyOf: a v2 document handed in whole is the hybrid algorithm; with a key of the wrong type, another alg or version, it is no host key', () => {
  const read = readPublicKey(pair.publicText).value;
  assert.equal(hostKeyOf(read).alg, V2_ALG);
  assert.equal(hostKeyOf(read).signatureBytes, 3373);
  assert.equal(hostKeyOf(v1.ed25519.publicKey).alg, 'EdDSA');
  for (const doc of [
    { ...read, v: 3 },
    { ...read, v: '2' },
    { ...read, alg: 'EdDSA' },
    { ...read, 'ml-dsa-65': v1.ed25519.publicKey },
    { ...read, ed25519: v1['ml-dsa-65'].publicKey },
    { ...read, ed25519: undefined },
    { v: 2, alg: V2_ALG },
  ]) {
    assert.equal(hostKeyOf(doc), null, JSON.stringify(Object.keys(doc)));
    assert.deepEqual(check(signInToken(person(pair.privateKey)), doc), { error: 'no host key' });
  }
});

test('TRACKER_SIGNING_KEY takes a v2 private document and signs both halves; a public key in it, a wrong member or version is refused', () => {
  const read = readPrivateKey(pair.privateText);
  assert.deepEqual([read.v, read.alg, read['ml-dsa-65'].asymmetricKeyType, read.ed25519.asymmetricKeyType, read['ml-dsa-65'].type], [2, V2_ALG, 'ml-dsa-65', 'ed25519', 'private']);
  assert.ok(check(signInToken(person(read)), pair.publicKey).value);
  const doc = JSON.parse(pair.privateText);
  const not = (why) => new RegExp(`^TRACKER_SIGNING_KEY isn’t a version 2 key document: ${why.replace(/[()]/g, '\\$&')}\\.$`);
  const bad = [
    [{ ...doc, v: 1 }, not('its "v" is 1; version 2 is the one document')],
    [{ ...doc, alg: 'EdDSA' }, not(`its "alg" is "EdDSA"; version 2 is ${V2_ALG}`)],
    [{ v: 2, alg: V2_ALG, ed25519: doc.ed25519 }, not('its members are v, alg, ml-dsa-65 and ed25519, each once')],
    [{ ...doc, extra: 1 }, not('its members are v, alg, ml-dsa-65 and ed25519, each once')],
    [{ ...doc, 'ml-dsa-65': JSON.parse(pair.publicText)['ml-dsa-65'] }, not('its "ml-dsa-65" isn’t an ML-DSA-65 private key (one line of base64 PKCS#8)')],
    [{ ...doc, ed25519: doc['ml-dsa-65'] }, not('its "ed25519" isn’t an Ed25519 private key (one line of base64 PKCS#8)')],
  ];
  for (const [value, message] of bad) assert.throws(() => readPrivateKey(JSON.stringify(value)), { message }, JSON.stringify(value).slice(0, 60));
  assert.throws(() => readPrivateKey(pair.privateText.replace('{', '{"v":2,')), { message: not('a member is named twice') });
  assert.throws(() => readPrivateKey('{"v":2'), { message: /^TRACKER_SIGNING_KEY isn’t a version 2 key document: it isn’t JSON\.$/ });
});

// The longest token a host could make (sign-in-keys.test.js's, under the v2 header): every claim at its limit.
const longest = (() => {
  const host = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(53)}.example`;
  const audience = `https://${host}:65535`;
  const email = `${'€'.repeat(120)}@${'€'.repeat(129)}.com`;
  return { audience, claims: { aud: audience, sub: '€'.repeat(200), name: '€'.repeat(200), role: 'client', iat: NOW / 1000, exp: NOW / 1000 + 300, jti: '€'.repeat(200), email } };
})();
const ofLength = (length) => {
  for (let n = 0; n < 6000; n += 1) {
    const body = { ...claims, pad: 'x'.repeat(n) };
    const size = b64(JSON.stringify({ alg: V2_ALG, typ: 'JWT' })).length + 1 + b64(JSON.stringify(body)).length + 1 + 4498;
    if (size === length) return assembled(({ representative }) => [mlHalf(pair.parts, representative), edHalf(pair.parts, representative)], { body });
    if (size > length) return null;
  }
  return null;
};

test('the v2 cap is the header and claims budget, a dot and 3373 bytes of signature (8508); the longest link opens, one character over is refused', () => {
  assert.equal(tokenMaxFor(HYBRID), HEADER_AND_CLAIMS_MAX + 1 + 4498);
  assert.equal(tokenMaxFor(HYBRID), 8508);
  const token = assembled(({ representative }) => [mlHalf(pair.parts, representative), edHalf(pair.parts, representative)], { body: longest.claims });
  const [h, p] = token.split('.');
  assert.ok(`${h}.${p}`.length <= HEADER_AND_CLAIMS_MAX, String(h.length + 1 + p.length));
  assert.equal(check(token, pair.publicKey, { audience: longest.audience }).value?.email, longest.claims.email);
  const at = ofLength(8508);
  assert.equal(at.length, 8508);
  assert.ok(check(at, pair.publicKey).value);
  const over = ofLength(8509) ?? ofLength(8510);
  assert.deepEqual(check(over, pair.publicKey), { error: 'too long' });
  assert.deepEqual(check('x'.repeat(8509), pair.publicKey), { error: 'too long' });
});

const keysScript = new URL('../scripts/keys.js', import.meta.url).pathname;
const run = (args) => {
  const out = execFileSync(process.execPath, [keysScript, ...args], { encoding: 'utf8' });
  const at = (name) => out.match(new RegExp(`^${name}=(\\S+)$`, 'm'))[1];
  return { out, publicText: at('HOST_PUBLIC_KEY'), privateText: at('TRACKER_SIGNING_KEY') };
};

test('npm run keys -- --alg ml-dsa-65-ed25519 makes a fresh v2 pair whose links open; its default is still Ed25519: issuing stays v1', () => {
  const made = [run(['--alg', 'ml-dsa-65-ed25519']), run(['--alg', 'ml-dsa-65-ed25519'])];
  for (const { publicText, privateText } of made) {
    assert.ok(publicText.startsWith('{"v":2,"alg":"ML-DSA-65-Ed25519","ml-dsa-65":"'), publicText.slice(0, 60));
    const publicKey = readPublicKey(publicText).value;
    assert.ok(check(signInToken(person(readPrivateKey(privateText))), publicKey).value);
    assert.deepEqual(check(signInToken(person(readPrivateKey(privateText))), pair.publicKey), { error: 'bad signature' }, 'another pair’s');
  }
  // Fresh: no key of one run is in the other (RFC 10073: a composite's keys are made for it alone).
  const [a, b] = made.map(({ publicText }) => JSON.parse(publicText));
  assert.notEqual(a['ml-dsa-65'], b['ml-dsa-65']);
  assert.notEqual(a.ed25519, b.ed25519);
  assert.match(made[0].out, /version 2/);
  // No choice made: Ed25519, version 1, as every Tracker's host signs today.
  assert.equal(readPublicKey(run([]).publicText).value.asymmetricKeyType, 'ed25519');
  for (const args of [['--alg', 'ml-dsa-65+ed25519'], ['--alg', 'v2']]) {
    const bad = spawnSync(process.execPath, [keysScript, ...args], { encoding: 'utf8' });
    assert.deepEqual([bad.status, bad.stdout], [2, ''], args.join(' '));
    assert.match(bad.stderr, /usage: npm run keys \[-- --alg ed25519\|ml-dsa-65\|ml-dsa-65-ed25519\]/);
  }
});

test('the host file and the server agree on the v2 constants: its prefix, its label and its sizes (a host copies that file alone)', () => {
  const host = readFileSync(new URL('../host/sign-in-link.mjs', import.meta.url), 'utf8');
  assert.match(host, /'CompositeAlgorithmSignatures2025'/);
  assert.match(host, new RegExp(`'${LABEL}'`));
  assert.match(host, new RegExp(`'${V2_ALG}'`));
  assert.deepEqual(messageRepresentative(Buffer.from('a.b')).subarray(0, 32 + LABEL.length + 1), Buffer.concat([Buffer.from('CompositeAlgorithmSignatures2025'), Buffer.from(LABEL), Buffer.from([0])]));
  assert.deepEqual(messageRepresentative(Buffer.from('a.b')).subarray(-64), createHash('sha512').update('a.b').digest());
});
