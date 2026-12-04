// Signing in from the host app: the token the host's own function makes
// (`host/sign-in-link.mjs`) checked by the Tracker's (`server/signIn.js`), every
// way a token can be wrong, where a sign-in may land, and the session cookie.
// Pure; the sign-in call itself is `integration/people.test.js`'s.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';

import { readPrivateKey, signInLink, signInToken } from '../host/sign-in-link.mjs';
import { readPublicKey } from '../server/config.js';
import { SESSION_COOKIE, SIGN_IN_MAX_SECONDS, safeNext, sessionCookie, sessionTokenOf, verifySignInToken } from '../server/signIn.js';

const host = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const APP = 'https://tracker.example.com';
const NOW = Date.parse('2026-11-19T12:00:00Z');
const person = { appUrl: APP, privateKey: host.privateKey, sub: 'u-42', name: 'Ari', role: 'team', now: NOW };
const check = (token, at = NOW) => verifySignInToken(token, { publicKey: host.publicKey, audience: APP, now: at });

/** A token signed by `key` over whatever header and claims a test names, for the ways a host could get it wrong. */
const handMade = (header, claims, key = host.privateKey) => {
  const part = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const signed = `${part(header)}.${part(claims)}`;
  return `${signed}.${sign(null, Buffer.from(signed), key).toString('base64url')}`;
};
const goodClaims = { aud: APP, sub: 'u-42', name: 'Ari', role: 'team', iat: NOW / 1000, exp: NOW / 1000 + 60, jti: 'j'.repeat(24) };

test('a token the host’s function signs opens for its person, their name and role, once checked', () => {
  const checked = check(signInToken(person));
  assert.deepEqual({ ...checked.value, jti: typeof checked.value.jti }, { sub: 'u-42', name: 'Ari', role: 'team', email: null, jti: 'string', exp: NOW / 1000 + 60 });
});

test('the host may vouch for the person’s email, kept lower-cased, so they are one person however they come in', () => {
  assert.equal(check(signInToken({ ...person, email: ' Ari@meridian.example ' })).value.email, 'ari@meridian.example');
  assert.equal(check(handMade({ alg: 'EdDSA' }, { ...goodClaims, email: null })).value.email, null, 'null is no email');
});

test('an email claim that isn’t an email is refused, not ignored', () => {
  for (const email of ['', 'ari', 'a@b', 'a b@c.example', 42, `${'x'.repeat(250)}@c.com`]) {
    assert.deepEqual(check(handMade({ alg: 'EdDSA' }, { ...goodClaims, email })), { error: 'bad email' }, String(email));
  }
});

test('every link has its own jti, so a link opens once and the next one still opens', () => {
  assert.notEqual(check(signInToken(person)).value.jti, check(signInToken(person)).value.jti);
});

test('a token signed with any other key is refused', () => {
  assert.deepEqual(check(signInToken({ ...person, privateKey: other.privateKey })), { error: 'bad signature' });
});

test('a token changed after signing is refused: a client can’t make themselves an admin', () => {
  const [h, , s] = signInToken(person).split('.');
  const claims = Buffer.from(JSON.stringify({ ...goodClaims, role: 'admin' })).toString('base64url');
  assert.deepEqual(check(`${h}.${claims}.${s}`), { error: 'bad signature' });
});

test('a token for another Tracker is refused, though the same host signed it', () => {
  assert.deepEqual(check(signInToken({ ...person, appUrl: 'https://tracker.other.example' })), { error: 'another audience' });
});

test('a token past its exp is refused, and one alive at its last second opens', () => {
  const token = signInToken(person);
  assert.deepEqual(check(token, NOW + 60_000), { error: 'expired' });
  assert.ok(check(token, NOW + 59_000).value);
});

test('a token living longer than five minutes is refused, however the host set it', () => {
  assert.ok(check(signInToken({ ...person, ttlSeconds: SIGN_IN_MAX_SECONDS })).value);
  assert.deepEqual(check(signInToken({ ...person, ttlSeconds: SIGN_IN_MAX_SECONDS + 1 })), { error: 'lives too long' });
});

test('a host clock a minute ahead is allowed; more than that is refused', () => {
  assert.ok(check(signInToken({ ...person, now: NOW + 60_000 })).value);
  assert.deepEqual(check(signInToken({ ...person, now: NOW + 61_000 })), { error: 'issued in the future' });
});

test('the algorithm is the Tracker’s, never the token’s: alg none, HS256 or a crit header is refused', () => {
  for (const header of [{ alg: 'none' }, { alg: 'HS256', typ: 'JWT' }, { alg: 'EdDSA', typ: 'JOSE' }, { alg: 'EdDSA', crit: ['exp'] }]) {
    assert.deepEqual(check(handMade(header, goodClaims)), { error: 'not an EdDSA JWT' }, JSON.stringify(header));
  }
  assert.ok(check(handMade({ alg: 'EdDSA' }, goodClaims)).value, 'typ may be left out');
});

test('each claim is checked: sub, name, role, jti, iat and exp', () => {
  const cases = [
    [{ sub: '' }, 'bad sub'],
    [{ sub: 'x'.repeat(201) }, 'bad sub'],
    [{ name: '  ' }, 'bad name'],
    [{ role: 'owner' }, 'bad role'],
    [{ role: undefined }, 'bad role'],
    [{ jti: 'short' }, 'bad jti'],
    [{ iat: '1763553600' }, 'no iat or exp'],
    [{ exp: undefined }, 'no iat or exp'],
  ];
  for (const [change, error] of cases) assert.deepEqual(check(handMade({ alg: 'EdDSA', typ: 'JWT' }, { ...goodClaims, ...change })), { error }, JSON.stringify(change));
});

test('what isn’t a JWT at all is refused without trying it', () => {
  for (const token of [undefined, ['a', 'b'], '', 'a.b', 'a.b.c.d', 'a.b+c.d', 'x'.repeat(4097)]) assert.ok(check(token).error, String(token));
});

test('signInLink puts the token and next on the Tracker’s own /sign-in', () => {
  const url = new URL(signInLink({ ...person, appUrl: `${APP}/somewhere`, next: '/week' }));
  assert.deepEqual([url.origin, url.pathname, url.searchParams.get('next')], [APP, '/sign-in', '/week']);
  assert.ok(check(url.searchParams.get('token')).value);
});

test('the host’s key reads as one line or as a PEM; anything but Ed25519 is refused', () => {
  const line = host.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
  const pem = host.privateKey.export({ format: 'pem', type: 'pkcs8' });
  for (const text of [line, pem, pem.replaceAll('\n', '\\n')]) assert.equal(readPrivateKey(text).asymmetricKeyType, 'ed25519');
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.throws(() => readPrivateKey(rsa.privateKey.export({ format: 'pem', type: 'pkcs8' })), /Ed25519 alone/);
  assert.throws(() => readPrivateKey(''), /TRACKER_SIGNING_KEY is missing/);
  assert.equal(readPublicKey(host.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')).value.asymmetricKeyType, 'ed25519');
  assert.match(readPublicKey(rsa.publicKey.export({ format: 'pem', type: 'spki' })).error, /Ed25519 alone/);
  assert.match(readPublicKey('not a key').error, /isn’t a public key/);
});

test('safeNext keeps a path on the Tracker and sends anything else home', () => {
  for (const [next, landed] of [
    ['/week', '/week'],
    ['/?task=t-abc', '/?task=t-abc'],
    ['/scope?goal=g-1#x', '/scope?goal=g-1#x'],
    ['/a/../week', '/week'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example/', '/'],
    ['week', '/'],
    ['/\u0000x', '/'],
    [undefined, '/'],
    [['/a', '/b'], '/'],
    [`/${'x'.repeat(500)}`, '/'],
  ]) assert.equal(safeNext(next), landed, String(next));
});

test('the session token is read from its cookie alone, and only in its own shape', () => {
  const token = 'ab'.repeat(32);
  assert.equal(sessionTokenOf(`a=1; ${SESSION_COOKIE}=${token}; b=2`), token);
  for (const header of [undefined, '', `${SESSION_COOKIE}=${token.toUpperCase()}`, `${SESSION_COOKIE}=pmt_${token}`, `x${SESSION_COOKIE}=${token}`]) assert.equal(sessionTokenOf(header), null, String(header));
});

test('the session cookie is HttpOnly and SameSite=Lax; over HTTPS it is Secure and named __Host-, so only this host can set it', () => {
  assert.equal(sessionCookie('t', { maxAgeMs: 3_600_000, secure: true }), `__Host-${SESSION_COOKIE}=t; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600; Secure`);
  assert.equal(sessionCookie('', { maxAgeMs: 0, secure: false }), `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
});

test('over HTTPS a plain pm_session, as a sibling site on the client’s domain could plant, is never read', () => {
  const token = 'ab'.repeat(32);
  const planted = 'cd'.repeat(32);
  assert.equal(sessionTokenOf(`${SESSION_COOKIE}=${planted}`, { secure: true }), null);
  assert.equal(sessionTokenOf(`${SESSION_COOKIE}=${planted}; __Host-${SESSION_COOKIE}=${token}`, { secure: true }), token);
  assert.equal(sessionTokenOf(`__Host-${SESSION_COOKIE}=${token}`, { secure: false }), null, 'over HTTP the name is the plain one');
});
