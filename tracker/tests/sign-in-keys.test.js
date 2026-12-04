// Signing in from the host app with either kind of key: an Ed25519 key checks
// EdDSA links alone, an ML-DSA-65 key ML-DSA-65 links alone, and the token
// never chooses (`server/signIn.js`). Every key is made here, in the test.
// The Ed25519 checks that came first are `sign-in.test.js`'s, unchanged; the
// sign-in call with each kind of key is `integration/sign-in-keys.test.js`'s.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { readPrivateKey, signInLink, signInToken } from '../host/sign-in-link.mjs';
import { readConfig, readPublicKey } from '../server/config.js';
import { HEADER_AND_CLAIMS_MAX, HOST_KEY_TYPES, algorithmOf, tokenMaxFor, verifySignInToken } from '../server/signIn.js';

const APP = 'https://tracker.example.com';
const NOW = Date.parse('2026-12-03T12:00:00Z');
const TYPES = ['ed25519', 'ml-dsa-65'];
const ALG = { ed25519: 'EdDSA', 'ml-dsa-65': 'ML-DSA-65' };
const SIGNATURE = { ed25519: 64, 'ml-dsa-65': 3309 };
const keys = Object.fromEntries(TYPES.map((type) => [type, generateKeyPairSync(type)]));
const strangers = Object.fromEntries(TYPES.map((type) => [type, generateKeyPairSync(type)]));
const person = (type, more = {}) => ({ appUrl: APP, privateKey: keys[type].privateKey, sub: 'u-42', name: 'Ari', role: 'team', now: NOW, ...more });
const check = (token, publicKey, { publicKeyNext = null, audience = APP } = {}) => verifySignInToken(token, { publicKey, publicKeyNext, audience, now: NOW });
const claims = { aud: APP, sub: 'u-42', name: 'Ari', role: 'team', iat: NOW / 1000, exp: NOW / 1000 + 60, jti: 'j'.repeat(24) };
const b64 = (text) => Buffer.from(text).toString('base64url');

/** A token over a header written as text (so it may say a name twice) and any claims, signed by `key`. */
const handMade = (headerText, body, key) => {
  const signed = `${b64(headerText)}.${b64(JSON.stringify(body))}`;
  return `${signed}.${sign(null, Buffer.from(signed), key).toString('base64url')}`;
};
const headerOf = (token) => JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());

test('each key type fixes one algorithm and its signature length: Ed25519 EdDSA (64 bytes), ML-DSA-65 ML-DSA-65 (3309)', () => {
  assert.deepEqual(HOST_KEY_TYPES, { ed25519: { alg: 'EdDSA', signatureBytes: 64 }, 'ml-dsa-65': { alg: 'ML-DSA-65', signatureBytes: 3309 } });
  for (const type of TYPES) assert.deepEqual(algorithmOf(keys[type].publicKey), { alg: ALG[type], signatureBytes: SIGNATURE[type] });
  for (const type of ['ml-dsa-44', 'ml-dsa-87', 'ed448', 'x25519']) assert.equal(algorithmOf(generateKeyPairSync(type).publicKey), null, type);
  assert.equal(algorithmOf(generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey), null);
  for (const key of [undefined, null, {}, { asymmetricKeyType: 'constructor' }, { asymmetricKeyType: 'toString' }]) assert.equal(algorithmOf(key), null, JSON.stringify(key));
});

test('the host’s function signs with whatever key it is given, its header naming that key’s algorithm, and the matching key opens it', () => {
  for (const type of TYPES) {
    const token = signInToken(person(type));
    assert.deepEqual(headerOf(token), { alg: ALG[type], typ: 'JWT' }, type);
    assert.equal(Buffer.from(token.split('.')[2], 'base64url').length, SIGNATURE[type], type);
    const checked = check(token, keys[type].publicKey);
    assert.deepEqual({ ...checked.value, jti: typeof checked.value.jti }, { sub: 'u-42', name: 'Ari', role: 'team', email: null, jti: 'string', exp: NOW / 1000 + 60 }, type);
  }
});

test('a key given as PEM text signs as its KeyObject does', () => {
  for (const type of TYPES) {
    const pem = keys[type].privateKey.export({ format: 'pem', type: 'pkcs8' });
    assert.ok(check(signInToken(person(type, { privateKey: pem })), keys[type].publicKey).value, type);
  }
});

test('an EdDSA token is refused by an ML-DSA-65 key, and the reverse, before any signature is checked', () => {
  assert.deepEqual(check(signInToken(person('ed25519')), keys['ml-dsa-65'].publicKey), { error: 'not an ML-DSA-65 JWT' });
  // An ML-DSA-65 token is longer than any an Ed25519 key takes: it isn't even split.
  assert.deepEqual(check(signInToken(person('ml-dsa-65')), keys.ed25519.publicKey), { error: 'too long' });
  assert.deepEqual(check(handMade('{"alg":"ML-DSA-65","typ":"JWT"}', claims, keys.ed25519.privateKey), keys.ed25519.publicKey), { error: 'not an EdDSA JWT' });
  // A header naming the other key's algorithm over the right signature is refused for the header, not tried.
  const edToken = signInToken(person('ed25519'));
  const relabelled = `${b64(JSON.stringify({ alg: 'ML-DSA-65', typ: 'JWT' }))}.${edToken.split('.').slice(1).join('.')}`;
  assert.deepEqual(check(relabelled, keys.ed25519.publicKey), { error: 'not an EdDSA JWT' });
  // The same with a signature that isn't one at all: the header is what refuses it.
  const garbage = `${b64(JSON.stringify({ alg: 'EdDSA' }))}.${b64(JSON.stringify(claims))}.${'A'.repeat(4412)}`;
  assert.deepEqual(check(garbage, keys['ml-dsa-65'].publicKey), { error: 'not an ML-DSA-65 JWT' });
});

test('a header naming its key’s algorithm over the other algorithm’s signature is refused by its length', () => {
  const mlSig = sign(null, Buffer.from('x'), keys['ml-dsa-65'].privateKey).toString('base64url');
  const edSig = sign(null, Buffer.from('x'), keys.ed25519.privateKey).toString('base64url');
  const body = b64(JSON.stringify(claims));
  assert.deepEqual(check(`${b64('{"alg":"EdDSA"}')}.${body}.${mlSig}`, keys.ed25519.publicKey), { error: 'too long' });
  assert.deepEqual(check(`${b64('{"alg":"ML-DSA-65"}')}.${body}.${edSig}`, keys['ml-dsa-65'].publicKey), { error: 'bad signature' });
});

test('alg none, HS256, RS256, ES256, another ML-DSA, a missing alg, one not a string, or alg said twice: refused under either key', () => {
  const headers = [
    '{"alg":"none"}',
    '{"alg":"HS256","typ":"JWT"}',
    '{"alg":"RS256","typ":"JWT"}',
    '{"alg":"ES256"}',
    '{"alg":"ML-DSA-44"}',
    '{"alg":"ML-DSA-87"}',
    '{"alg":"eddsa"}',
    '{"alg":"ml-dsa-65"}',
    '{"typ":"JWT"}',
    '{}',
    '{"alg":["EdDSA","ML-DSA-65"]}',
    '{"alg":null}',
    '"EdDSA"',
    '["EdDSA"]',
    'not json',
  ];
  for (const type of TYPES) {
    const own = ALG[type];
    const twice = [
      `{"alg":"${own}","alg":"${own}"}`,
      `{"alg":"none","alg":"${own}"}`,
      `{"alg":"${own}","typ":"JWT","\\u0061lg":"${own}"}`,
      `{"alg":"${own}","typ":"JWT","typ":"JWT"}`,
      `{"alg" :"HS256", "alg"\n:"${own}"}`,
    ];
    for (const header of [...headers, ...twice]) {
      assert.deepEqual(check(handMade(header, claims, keys[type].privateKey), keys[type].publicKey), { error: `not an ${own} JWT` }, `${type}: ${header}`);
    }
    // A name inside a member's value is not one of the header's own, nor is a string that is a value.
    for (const header of [`{"alg":"${own}","jwk":{"alg":"none"}}`, `{"kid":"alg","alg":"${own}"}`, `{"alg":"${own}","x":["alg","alg"]}`, `{"alg":"${own}","kid":"a\\"lg\\\\"}`]) {
      assert.ok(check(handMade(header, claims, keys[type].privateKey), keys[type].publicKey).value, `${type}: ${header} opens`);
    }
  }
});

test('a signature of the wrong length, cut short, with a character added, or with a bit flipped is refused', () => {
  for (const type of TYPES) {
    const token = signInToken(person(type));
    const [h, p, s] = token.split('.');
    const bytes = Buffer.from(s, 'base64url');
    const flipped = Buffer.from(bytes);
    flipped[bytes.length >> 1] ^= 1;
    const cases = {
      'one byte short': bytes.subarray(1).toString('base64url'),
      'one byte long': Buffer.concat([bytes, Buffer.from([0])]).toString('base64url'),
      'a character cut': s.slice(0, -1),
      'a character added': `${s}A`,
      'half of it': s.slice(0, s.length >> 1),
      'bit flipped': flipped.toString('base64url'),
      'all zeros': Buffer.alloc(SIGNATURE[type]).toString('base64url'),
    };
    for (const [why, sig] of Object.entries(cases)) assert.deepEqual(check(`${h}.${p}.${sig}`, keys[type].publicKey), { error: 'bad signature' }, `${type}: ${why}`);
    assert.deepEqual(check(signInToken(person(type, { privateKey: strangers[type].privateKey })), keys[type].publicKey), { error: 'bad signature' }, `${type}: another key`);
  }
});

test('a token changed after signing is refused under ML-DSA-65 too: a client can’t make themselves an admin', () => {
  const [h, , s] = signInToken(person('ml-dsa-65')).split('.');
  assert.deepEqual(check(`${h}.${b64(JSON.stringify({ ...claims, role: 'admin' }))}.${s}`, keys['ml-dsa-65'].publicKey), { error: 'bad signature' });
});

// The longest token a host could make: every claim at its limit, every character three bytes of UTF-8 ('€'), an
// audience whose host is the longest a name may be, an email of 254 characters.
const longest = (() => {
  const host = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(53)}.example`;
  const audience = `https://${host}:65535`;
  const email = `${'€'.repeat(120)}@${'€'.repeat(129)}.com`;
  return { audience, claims: { aud: audience, sub: '€'.repeat(200), name: '€'.repeat(200), role: 'client', iat: NOW / 1000, exp: NOW / 1000 + 300, jti: '€'.repeat(200), email } };
})();

test('the cap is the claims’ limits’ bound: the longest token a host makes fits under it, with either key, and opens', () => {
  assert.equal(longest.audience.length, 267);
  assert.equal(new URL(longest.audience).hostname.length, 253);
  assert.equal(longest.claims.email.length, 254);
  for (const type of TYPES) {
    const token = handMade(JSON.stringify({ alg: ALG[type], typ: 'JWT' }), longest.claims, keys[type].privateKey);
    const [h, p] = token.split('.');
    assert.ok(`${h}.${p}`.length <= HEADER_AND_CLAIMS_MAX, `${type}: header and claims ${h.length + 1 + p.length}`);
    assert.ok(token.length <= tokenMaxFor(HOST_KEY_TYPES[type]), type);
    const opened = check(token, keys[type].publicKey, { audience: longest.audience });
    assert.equal(opened.value?.email, longest.claims.email, `${type}: ${opened.error}`);
  }
  // What the bound comes to (the comment on HEADER_AND_CLAIMS_MAX says it): header and claims 3,934 characters at most.
  const ml = handMade(JSON.stringify({ alg: 'ML-DSA-65', typ: 'JWT' }), longest.claims, keys['ml-dsa-65'].privateKey).split('.');
  assert.equal(ml[0].length + 1 + ml[1].length, 3934);
});

test('each algorithm’s cap is the header and claims’ budget, a dot and its own signature: EdDSA 4096 as always, ML-DSA-65 8422', () => {
  assert.equal(HEADER_AND_CLAIMS_MAX, 4009);
  assert.equal(tokenMaxFor(HOST_KEY_TYPES.ed25519), 4096);
  assert.equal(tokenMaxFor(HOST_KEY_TYPES['ml-dsa-65']), 8422);
});

/** A token of exactly `length` characters, its claims padded by a claim the Tracker ignores, or null where base64url can't come to that length. */
const ofLength = (type, length) => {
  const header = JSON.stringify({ alg: ALG[type], typ: 'JWT' });
  const signatureChars = Math.ceil((SIGNATURE[type] * 4) / 3);
  for (let n = 0; n < 6000; n += 1) {
    const body = { ...claims, pad: 'x'.repeat(n) };
    const size = b64(header).length + 1 + b64(JSON.stringify(body)).length + 1 + signatureChars;
    if (size === length) return handMade(header, body, keys[type].privateKey);
    if (size > length) return null;
  }
  return null;
};

test('a token at its algorithm’s cap opens; one character over is refused as too long, before its signature is checked', () => {
  for (const type of TYPES) {
    const cap = tokenMaxFor(HOST_KEY_TYPES[type]);
    const at = ofLength(type, cap);
    assert.equal(at.length, cap);
    assert.ok(check(at, keys[type].publicKey).value, `${type} at ${cap}`);
    const over = ofLength(type, cap + 1) ?? ofLength(type, cap + 2);
    assert.deepEqual(check(over, keys[type].publicKey), { error: 'too long' }, `${type} over ${cap}`);
  }
  // Text that isn't a token at all: over the longest a key could take, it isn't split.
  assert.deepEqual(check('x'.repeat(4097), keys.ed25519.publicKey), { error: 'too long' });
  assert.deepEqual(check('x'.repeat(8423), keys['ml-dsa-65'].publicKey), { error: 'too long' });
  assert.deepEqual(check('x'.repeat(4097), keys['ml-dsa-65'].publicKey), { error: 'not a JWT' });
});

test('with a second key, each key’s own links open and nothing else does; an EdDSA token keeps its own cap beside ML-DSA-65’s', () => {
  const both = { publicKeyNext: keys['ml-dsa-65'].publicKey };
  for (const type of TYPES) {
    assert.ok(check(signInToken(person(type)), keys.ed25519.publicKey, both).value, `${type} opens`);
    assert.deepEqual(check(signInToken(person(type, { privateKey: strangers[type].privateKey })), keys.ed25519.publicKey, both), { error: 'bad signature' }, `another ${type} key`);
  }
  for (const header of ['{"alg":"none"}', '{"alg":"HS256"}', '{"alg":"RS256"}', '{}', '{"alg":"EdDSA","alg":"EdDSA"}']) {
    assert.deepEqual(check(handMade(header, claims, keys.ed25519.privateKey), keys.ed25519.publicKey, both), { error: 'not an EdDSA or ML-DSA-65 JWT' }, header);
  }
  const edOver = ofLength('ed25519', 4097) ?? ofLength('ed25519', 4098);
  assert.deepEqual(check(edOver, keys.ed25519.publicKey, both), { error: 'too long' }, 'an EdDSA token past 4096, though ML-DSA-65 takes 8422');
  // Two keys of one type (a new Ed25519 pair, say): either opens its own links.
  const next = generateKeyPairSync('ed25519');
  assert.ok(check(signInToken(person('ed25519', { privateKey: next.privateKey })), keys.ed25519.publicKey, { publicKeyNext: next.publicKey }).value);
  assert.ok(check(signInToken(person('ed25519')), keys.ed25519.publicKey, { publicKeyNext: next.publicKey }).value);
});

test('with no second key the checks are the first key’s alone, as before there was one', () => {
  const ml = handMade('{"alg":"ML-DSA-65"}', claims, keys.ed25519.privateKey);
  assert.deepEqual(check(ml, keys.ed25519.publicKey), { error: 'not an EdDSA JWT' });
  assert.deepEqual(verifySignInToken(ml, { publicKey: keys.ed25519.publicKey, audience: APP, now: NOW }), { error: 'not an EdDSA JWT' }, 'left out is none');
  assert.deepEqual(check(signInToken(person('ml-dsa-65')), keys.ed25519.publicKey), { error: 'too long' });
});

test('a key of a type no link is checked with is no host key at all', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  for (const publicKey of [undefined, null, rsa.publicKey, generateKeyPairSync('ml-dsa-44').publicKey]) {
    assert.deepEqual(check(signInToken(person('ed25519')), publicKey), { error: 'no host key' }, String(publicKey?.asymmetricKeyType));
  }
  // A second key the Tracker can't use is left out, the first checked alone.
  assert.ok(check(signInToken(person('ed25519')), keys.ed25519.publicKey, { publicKeyNext: rsa.publicKey }).value);
});

test('RFC 9964’s own ML-DSA-65 example verifies under its key: the signing input and encoding are the RFC’s', () => {
  const example = JSON.parse(readFileSync(new URL('./fixtures/rfc9964-ml-dsa-65.json', import.meta.url), 'utf8'));
  const publicKey = createPublicKey({ key: { kty: example.jwk.kty, alg: example.jwk.alg, pub: example.jwk.pub }, format: 'jwk' });
  assert.equal(publicKey.asymmetricKeyType, 'ml-dsa-65');
  assert.deepEqual(headerOf(example.jws), { alg: 'ML-DSA-65', kid: example.jwk.kid });
  // Its payload is a sentence, not claims: refused only after its signature passed.
  assert.deepEqual(check(example.jws, publicKey), { error: 'bad claims' });
  assert.deepEqual(check(example.jws, strangers['ml-dsa-65'].publicKey), { error: 'bad signature' });
  // Its SPKI, as HOST_PUBLIC_KEY would hold it, is the same key.
  const line = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  assert.deepEqual(check(example.jws, readPublicKey(line).value), { error: 'bad claims' });
});

test('HOST_PUBLIC_KEY takes an ML-DSA-65 key as one line or a PEM; ML-DSA-44, ML-DSA-87 and RSA are refused, named', () => {
  const ml = keys['ml-dsa-65'].publicKey;
  const line = ml.export({ format: 'der', type: 'spki' }).toString('base64');
  const pem = ml.export({ format: 'pem', type: 'spki' });
  for (const text of [line, pem, pem.replaceAll('\n', '\\n')]) assert.equal(readPublicKey(text).value.asymmetricKeyType, 'ml-dsa-65');
  for (const type of ['ml-dsa-44', 'ml-dsa-87']) {
    assert.equal(readPublicKey(generateKeyPairSync(type).publicKey.export({ format: 'der', type: 'spki' }).toString('base64')).error, `HOST_PUBLIC_KEY is a ${type} key; the Tracker takes ML-DSA-65 or Ed25519 alone.`);
  }
  assert.match(readPublicKey('', 'HOST_PUBLIC_KEY_NEXT').error, /^HOST_PUBLIC_KEY_NEXT is missing/);
  assert.match(readPublicKey('not a key', 'HOST_PUBLIC_KEY_NEXT').error, /^HOST_PUBLIC_KEY_NEXT isn’t a public key/);
});

test('TRACKER_SIGNING_KEY takes an ML-DSA-65 key, its PKCS#8 the 32-byte seed’s, as one line or a PEM; ML-DSA-44 is refused', () => {
  const pk = keys['ml-dsa-65'].privateKey;
  const line = pk.export({ format: 'der', type: 'pkcs8' }).toString('base64');
  const pem = pk.export({ format: 'pem', type: 'pkcs8' });
  for (const text of [line, pem, pem.replaceAll('\n', '\\n')]) {
    const read = readPrivateKey(text);
    assert.equal(read.asymmetricKeyType, 'ml-dsa-65');
    assert.ok(check(signInToken(person('ml-dsa-65', { privateKey: read })), keys['ml-dsa-65'].publicKey).value);
  }
  assert.throws(() => readPrivateKey(generateKeyPairSync('ml-dsa-44').privateKey.export({ format: 'pem', type: 'pkcs8' })), /ml-dsa-44 key; the Tracker takes ML-DSA-65 or Ed25519 alone/);
  assert.throws(() => signInToken(person('ed25519', { privateKey: generateKeyPairSync('ed448').privateKey })), /ed448 key/);
});

test('an ML-DSA-65 link carries the whole token through the URL, and opens at the Tracker', () => {
  const url = new URL(signInLink({ ...person('ml-dsa-65'), next: '/week' }));
  const token = url.searchParams.get('token');
  assert.ok(token.length > 4500 && token.length < 5000, String(token.length));
  assert.ok(check(token, keys['ml-dsa-65'].publicKey).value);
});

const env = {
  APP_URL: 'https://tracker.example.com/',
  HOST_URL: 'https://app.example.com/office',
  HOST_NAME: 'Meridian',
  DATABASE_URL: 'postgres://tracker@db/tracker',
  HOST_PUBLIC_KEY: keys.ed25519.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
};

test('HOST_PUBLIC_KEY_NEXT is optional: unset or blank is none; set, it is read by the same rule and named when it is wrong', () => {
  for (const next of [undefined, '', '  ']) assert.equal(readConfig({ ...env, HOST_PUBLIC_KEY_NEXT: next }).value.hostPublicKeyNext, null, JSON.stringify(next));
  const ml = keys['ml-dsa-65'].publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const config = readConfig({ ...env, HOST_PUBLIC_KEY_NEXT: ml }).value;
  assert.deepEqual([config.hostPublicKey.asymmetricKeyType, config.hostPublicKeyNext.asymmetricKeyType], ['ed25519', 'ml-dsa-65']);
  assert.equal(readConfig({ ...env, HOST_PUBLIC_KEY: ml }).value.hostPublicKey.asymmetricKeyType, 'ml-dsa-65', 'an ML-DSA-65 key alone');
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'pem', type: 'spki' });
  assert.deepEqual(readConfig({ ...env, HOST_PUBLIC_KEY_NEXT: rsa }).errors, ['HOST_PUBLIC_KEY_NEXT is a rsa key; the Tracker takes ML-DSA-65 or Ed25519 alone.']);
  assert.deepEqual(readConfig({ ...env, HOST_PUBLIC_KEY_NEXT: 'garbage' }).errors, ['HOST_PUBLIC_KEY_NEXT isn’t a public key: give the one-line base64 npm run keys prints, or a PEM.']);
});

test('an EC key is no host key, and the textbook confusions open nothing: HS256 keyed with the host’s own public key, ES256 and RS256 really signed', () => {
  // An EC (P-256) key, as HOST_PUBLIC_KEY or its NEXT, is refused by name, as it was when Ed25519 alone was taken.
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecLine = ec.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  assert.equal(readPublicKey(ecLine).error, 'HOST_PUBLIC_KEY is a ec key; the Tracker takes ML-DSA-65 or Ed25519 alone.');
  assert.deepEqual(readConfig({ ...env, HOST_PUBLIC_KEY: ecLine }).errors, ['HOST_PUBLIC_KEY is a ec key; the Tracker takes ML-DSA-65 or Ed25519 alone.']);
  assert.deepEqual(readConfig({ ...env, HOST_PUBLIC_KEY_NEXT: ecLine }).errors, ['HOST_PUBLIC_KEY_NEXT is a ec key; the Tracker takes ML-DSA-65 or Ed25519 alone.']);
  // Handed to the verifier anyway, it checks nothing: an ES256 token its own private key signed doesn't open.
  const es256 = (header, key) => {
    const signed = `${b64(header)}.${b64(JSON.stringify(claims))}`;
    return `${signed}.${sign('sha256', Buffer.from(signed), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  };
  assert.deepEqual(check(es256('{"alg":"ES256","typ":"JWT"}', ec.privateKey), ec.publicKey), { error: 'no host key' });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  for (const type of TYPES) {
    const own = ALG[type];
    const publicKey = keys[type].publicKey;
    // HS256 whose secret is the host's public key, as the Tracker holds it (the DER, its one-line base64, its PEM):
    // the classic confusion, where a verifier that lets the token choose takes a public key as an HMAC secret.
    const der = publicKey.export({ format: 'der', type: 'spki' });
    for (const secret of [der, der.toString('base64'), publicKey.export({ format: 'pem', type: 'spki' })]) {
      for (const header of ['{"alg":"HS256","typ":"JWT"}', '{"alg":"HS512"}']) {
        const signed = `${b64(header)}.${b64(JSON.stringify(claims))}`;
        const token = `${signed}.${createHmac(header.includes('512') ? 'sha512' : 'sha256', secret).update(signed).digest('base64url')}`;
        assert.deepEqual(check(token, publicKey), { error: `not an ${own} JWT` }, `${type}: ${header} keyed with the public key`);
      }
    }
    // Real signatures of other algorithms, by keys of other types, under this key's header or their own.
    assert.deepEqual(check(es256('{"alg":"ES256"}', ec.privateKey), publicKey), { error: `not an ${own} JWT` }, `${type}: ES256`);
    const rs = `${b64('{"alg":"RS256"}')}.${b64(JSON.stringify(claims))}`;
    assert.deepEqual(check(`${rs}.${sign('sha256', Buffer.from(rs), rsa.privateKey).toString('base64url')}`, publicKey), { error: `not an ${own} JWT` }, `${type}: RS256`);
  }
  // An EdDSA header over a P-256 signature (64 bytes, Ed25519's length): it passes the length and fails the signature.
  assert.deepEqual(check(es256('{"alg":"EdDSA","typ":"JWT"}', ec.privateKey), keys.ed25519.publicKey), { error: 'bad signature' });
});

const keysScript = new URL('../scripts/keys.js', import.meta.url).pathname;
const pairOf = (args) => {
  const out = execFileSync(process.execPath, [keysScript, ...args], { encoding: 'utf8' });
  const at = (name) => out.match(new RegExp(`^${name}=(\\S+)$`, 'm'))[1];
  return { publicKey: readPublicKey(at('HOST_PUBLIC_KEY')).value, privateKey: readPrivateKey(at('TRACKER_SIGNING_KEY')) };
};

test('npm run keys makes an Ed25519 pair, or an ML-DSA-65 pair when asked, whose links open', () => {
  for (const [args, type] of [[[], 'ed25519'], [['--alg', 'ed25519'], 'ed25519'], [['--alg', 'ml-dsa-65'], 'ml-dsa-65']]) {
    const pair = pairOf(args);
    assert.deepEqual([pair.publicKey.asymmetricKeyType, pair.privateKey.asymmetricKeyType], [type, type], args.join(' '));
    assert.ok(check(signInToken(person(type, { privateKey: pair.privateKey })), pair.publicKey).value, args.join(' '));
  }
  for (const args of [['--alg', 'rsa'], ['--alg', 'ml-dsa-44'], ['--what']]) {
    const run = spawnSync(process.execPath, [keysScript, ...args], { encoding: 'utf8' });
    assert.deepEqual([run.status, run.stdout], [2, ''], args.join(' '));
    assert.match(run.stderr, /usage: npm run keys/);
  }
});
