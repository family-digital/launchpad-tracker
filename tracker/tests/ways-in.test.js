// The other ways in, their rules: Google's (`server/google.js`: the address,
// the flow's cookie, every check on an ID token), the invites' (`server/
// invites.js`), an email's (`people.js`), and their settings (`config.js`).
// Pure; the calls are `integration/ways-in.test.js`'s.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';

import { readGoogle, readMail } from '../server/config.js';
import { createGoogleClient } from '../server/googleClient.js';
import {
  GOOGLE_AT_ONCE,
  atOnce,
  authorizeUrl,
  challengeOf,
  googleFlowCookie,
  googleFlowOf,
  googleRole,
  idTokenKid,
  issuersOf,
  rsaKeyOf,
  sameSecret,
  verifyIdToken,
} from '../server/google.js';
import {
  INVITE_SAYS,
  emailLinkOf,
  inviteMail,
  parseInvite,
  parseLinkAsk,
  parseRoleChange,
  personListAnswer,
  refusalWords,
  signInMail,
  viaName,
} from '../server/invites.js';
import { emailOf } from '../server/people.js';

const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const NOW = Date.parse('2026-11-19T12:00:00Z');
const ISSUER = 'https://accounts.google.com';
const good = { iss: ISSUER, aud: 'client-1', sub: '1234', email: 'Ada@Ours.example', email_verified: true, hd: 'ours.example', name: 'Ada Lovelace', nonce: 'n'.repeat(43), iat: NOW / 1000, exp: NOW / 1000 + 3600 };
const tokenOf = (claims, { header = { alg: 'RS256', kid: 'k1', typ: 'JWT' }, key = google.privateKey } = {}) => {
  const part = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const signed = `${part(header)}.${part(claims)}`;
  return `${signed}.${sign('RSA-SHA256', Buffer.from(signed), key).toString('base64url')}`;
};
const check = (token, more = {}) => verifyIdToken(token, { key: google.publicKey, issuer: ISSUER, clientId: 'client-1', nonce: good.nonce, domains: ['ours.example'], now: NOW, ...more });

test('an ID token Google signed for this client, this flow and one of our domains is its person, their email lower-cased', () => {
  assert.deepEqual(check(tokenOf(good)), { value: { sub: '1234', email: 'ada@ours.example', name: 'Ada Lovelace' } });
  assert.equal(check(tokenOf({ ...good, iss: 'accounts.google.com' })).value.sub, '1234', 'Google’s issuer may come without its scheme');
  assert.equal(check(tokenOf({ ...good, name: undefined })).value.name, 'ada', 'no name: the email’s own part');
  assert.equal(check(tokenOf({ ...good, aud: ['client-1', 'other'], azp: 'client-1' })).value.sub, '1234', 'several audiences, this client the one it was for');
});

test('an ID token is refused for every check it fails, each named for the log', () => {
  const cases = [
    [tokenOf(good, { key: other.privateKey }), {}, 'bad signature'],
    [tokenOf({ ...good, name: 'Mallory' }).replace(/\.[^.]+\./, `.${Buffer.from(JSON.stringify({ ...good, hd: 'evil.example' })).toString('base64url')}.`), {}, 'bad signature'],
    [tokenOf(good, { header: { alg: 'none', kid: 'k1' } }), {}, 'not an RS256 JWT'],
    [tokenOf(good, { header: { alg: 'HS256', kid: 'k1' } }), {}, 'not an RS256 JWT'],
    [tokenOf(good), { key: null }, 'no key for its kid'],
    [tokenOf({ ...good, iss: 'https://evil.example' }), {}, 'another issuer'],
    [tokenOf({ ...good, iss: 'accounts.google.com' }), { issuer: 'https://login.example' }, 'another issuer'],
    [tokenOf({ ...good, aud: 'client-2' }), {}, 'another client'],
    [tokenOf({ ...good, aud: ['client-1', 'other'], azp: 'other' }), {}, 'another client'],
    [tokenOf({ ...good, exp: NOW / 1000 - 61 }), {}, 'expired'],
    [tokenOf({ ...good, iat: NOW / 1000 + 61 }), {}, 'issued in the future'],
    [tokenOf({ ...good, nonce: 'm'.repeat(43) }), {}, 'another nonce'],
    [tokenOf({ ...good, nonce: undefined }), {}, 'another nonce'],
    [tokenOf({ ...good, sub: '' }), {}, 'bad sub'],
    [tokenOf({ ...good, email_verified: 'true' }), {}, 'email not verified'],
    [tokenOf({ ...good, email: 'not-an-email' }), {}, 'bad email'],
    [tokenOf({ ...good, hd: undefined, email: 'ada@mail.example' }), {}, 'not one of our domains'],
    [tokenOf({ ...good, hd: 'client.example' }), {}, 'not one of our domains'],
  ];
  for (const [token, more, error] of cases) assert.deepEqual(check(token, more), { error }, error);
  assert.ok(check(tokenOf({ ...good, exp: NOW / 1000 - 59 })).value, 'a minute’s skew is allowed');
  for (const token of [undefined, '', 'a.b', 'a.b.c.d', 'a.b+.c', 'x'.repeat(8193)]) assert.ok(check(token).error, String(token));
});

test('PKCE’s challenge is RFC 7636’s S256 (its own example)', () => {
  assert.equal(challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('the address Google is asked at carries the client, the callback, the flow and our one domain as a hint', () => {
  const url = new URL(authorizeUrl({ endpoint: 'https://accounts.google.com/o/oauth2/v2/auth', clientId: 'c', redirectUri: 'https://tracker.client.example/sign-in/google/callback', state: 's', nonce: 'n', challenge: 'ch', domains: ['ours.example'] }));
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    response_type: 'code', client_id: 'c', redirect_uri: 'https://tracker.client.example/sign-in/google/callback', scope: 'openid email profile',
    state: 's', nonce: 'n', code_challenge: 'ch', code_challenge_method: 'S256', prompt: 'select_account', hd: 'ours.example',
  });
  assert.equal(new URL(authorizeUrl({ endpoint: 'https://g.example/auth', clientId: 'c', redirectUri: 'r', state: 's', nonce: 'n', challenge: 'ch', domains: ['a.example', 'b.example'] })).searchParams.has('hd'), false, 'no hint between two domains');
});

test('the flow’s cookie is __Host- over HTTPS, so another site on the client’s domain can’t set it, and it reads back only whole', () => {
  const flow = { state: 's'.repeat(43), nonce: 'n'.repeat(43), verifier: 'v'.repeat(43), next: '/week' };
  const secure = googleFlowCookie(flow, { secure: true });
  assert.match(secure, /^__Host-pm_google=[A-Za-z0-9_-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  assert.deepEqual(googleFlowOf(`a=1; ${secure.split(';')[0]}`, { secure: true }), flow);
  assert.equal(googleFlowOf(googleFlowCookie(flow, { secure: false }).split(';')[0], { secure: true }), null, 'the plain name isn’t read over HTTPS');
  assert.match(googleFlowCookie(null, { secure: false }), /^pm_google=; .*Max-Age=0$/);
  for (const header of [undefined, 'pm_google=', 'pm_google=not-json', `pm_google=${Buffer.from(JSON.stringify({ ...flow, state: 'short' })).toString('base64url')}`]) {
    assert.equal(googleFlowOf(header, { secure: false }), null, String(header));
  }
});

test('the small parts: issuers, kids, keys (RSA, 2048 bits at least), and secrets compared', () => {
  assert.deepEqual(issuersOf('https://accounts.google.com'), ['https://accounts.google.com', 'accounts.google.com']);
  assert.deepEqual(issuersOf('http://127.0.0.1:9000'), ['http://127.0.0.1:9000']);
  assert.equal(idTokenKid(tokenOf(good)), 'k1');
  assert.equal(idTokenKid('nope'), null);
  const jwk = google.publicKey.export({ format: 'jwk' });
  assert.equal(rsaKeyOf({ ...jwk, kid: 'k1', use: 'sig', alg: 'RS256' }).asymmetricKeyType, 'rsa');
  const weak = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'jwk' });
  for (const bad of [null, { ...jwk, use: 'enc' }, { ...jwk, alg: 'RS512' }, { kty: 'EC' }, { kty: 'RSA' }, { kty: 'RSA', n: '', e: '' }, weak]) assert.equal(rsaKeyOf(bad), null, JSON.stringify(bad)?.slice(0, 40));
  assert.equal(sameSecret('abc', 'abc'), true);
  for (const [a, b] of [['abc', 'abd'], ['abc', 'ab'], ['', ''], [undefined, undefined]]) assert.equal(sameSecret(a, b), false);
});

test('at most so many sign-ins wait on Google at once: full while that many run, room again as each settles, a failure too', async () => {
  assert.equal(GOOGLE_AT_ONCE, 20);
  const run = atOnce(2);
  const held = [];
  const hold = () => new Promise((resolve, reject) => held.push({ resolve, reject }));
  assert.equal(run.full(), false, 'none');
  const first = run(hold);
  assert.equal(run.full(), false, 'one running');
  const second = run(hold);
  assert.equal(run.full(), true, 'two running: full, from the moment the second starts');
  held[0].resolve('signed in');
  assert.equal(await first, 'signed in', 'its answer is the call’s');
  assert.equal(run.full(), false, 'one settled: room for another');
  held[1].reject(Object.assign(new Error('/token answered 400 (invalid_grant)'), { name: 'GoogleError' }));
  await assert.rejects(second, { name: 'GoogleError' }, 'its refusal is the call’s');
  assert.equal(run.full(), false, 'a failure frees its place too');
  assert.equal(atOnce(0).full(), true, 'with no room, always full');
});

test('Google makes someone new an admin if GOOGLE_ADMINS names them, else the team; with no GOOGLE_ADMINS, the team', () => {
  const admins = ['ada@ours.example'];
  assert.equal(googleRole('ada@ours.example', admins), 'admin');
  assert.equal(googleRole('bo@ours.example', admins), 'team');
  assert.equal(googleRole('ada@ours.example', []), 'team', 'GOOGLE_ADMINS empty: no one is raised');
  assert.equal(googleRole('ada@ours.example', admins, null), 'admin', 'null is no one found');
});

test('Google keeps the role People gave someone, raises it to admin for GOOGLE_ADMINS, and never lowers it', () => {
  const admins = ['ada@ours.example'];
  const held = (role) => ({ role, removed_at: null });
  for (const role of ['admin', 'team', 'client']) {
    assert.equal(googleRole('bo@ours.example', admins, held(role)), role, `${role}, not in GOOGLE_ADMINS: kept`);
    assert.equal(googleRole('bo@ours.example', [], held(role)), role, `${role}, no GOOGLE_ADMINS: kept`);
    assert.equal(googleRole('ada@ours.example', admins, held(role)), 'admin', `${role}, in GOOGLE_ADMINS: an admin`);
  }
});

test('someone whose access was taken comes back by Google as if new, as before: their old role isn’t given back', () => {
  const removed = (role) => ({ role, removed_at: new Date('2026-11-20T12:00:00Z') });
  assert.equal(googleRole('bo@ours.example', [], removed('admin')), 'team', 'a removed admin is not an admin again');
  assert.equal(googleRole('bo@ours.example', [], removed('client')), 'team');
  assert.equal(googleRole('ada@ours.example', ['ada@ours.example'], removed('client')), 'admin');
});

test('a session’s or the collector’s person, or any role no sign-in gives, is never signed in by Google, GOOGLE_ADMINS or not', () => {
  for (const role of ['session', 'collector', 'owner', undefined]) {
    assert.equal(googleRole('ada@ours.example', ['ada@ours.example'], { role, removed_at: null }), null, String(role));
    assert.equal(googleRole('bo@ours.example', [], { role, removed_at: new Date() }), null, `${role}, removed`);
  }
});

test('Google’s settings are all or none: none is no Google, some is every missing one named', () => {
  assert.deepEqual(readGoogle({}), { value: null });
  assert.deepEqual(readGoogle({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', GOOGLE_DOMAINS: ' Ours.example, b.example ', GOOGLE_ADMINS: 'Ada@Ours.example' }).value, {
    clientId: 'id', clientSecret: 's', domains: ['ours.example', 'b.example'], admins: ['ada@ours.example'], issuer: 'https://accounts.google.com',
  });
  assert.equal(readGoogle({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', GOOGLE_DOMAINS: 'o.example', GOOGLE_ISSUER: 'http://127.0.0.1:9/' }).value.issuer, 'http://127.0.0.1:9', 'a local stand-in, over http');
  const { errors } = readGoogle({ GOOGLE_ADMINS: 'not-an-email', GOOGLE_ISSUER: 'http://accounts.example' });
  assert.deepEqual(errors.map((e) => e.split(' ')[0]), ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_DOMAINS', 'GOOGLE_ADMINS', 'GOOGLE_ISSUER']);
  assert.match(readGoogle({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', GOOGLE_DOMAINS: 'not a domain' }).errors[0], /^GOOGLE_DOMAINS/);
});

test('GOOGLE_ADMINS is optional: left out, empty or only commas is no one raised; set alone, it asks for the client and the domains', () => {
  const client = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', GOOGLE_DOMAINS: 'ours.example' };
  for (const admins of [undefined, '', ' ', ' , ,']) assert.deepEqual(readGoogle({ ...client, GOOGLE_ADMINS: admins }).value.admins, [], JSON.stringify(admins));
  assert.deepEqual(readGoogle({ GOOGLE_ADMINS: '' }), { value: null }, 'an empty GOOGLE_ADMINS alone is no Google');
  const alone = readGoogle({ GOOGLE_ADMINS: 'ada@ours.example' });
  assert.deepEqual(alone.errors.map((e) => e.split(' ')[0]), ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_DOMAINS'], 'a Google setting on its own is a mistake named at start');
  assert.match(alone.errors[0], /the client, its secret and the domains are needed/);
});

test('mail’s settings are SMTP_URL and MAIL_FROM together, or neither', () => {
  assert.deepEqual(readMail({}), { value: null });
  assert.deepEqual(readMail({ SMTP_URL: 'smtps://u:p@smtp.example.com:465', MAIL_FROM: 'Tracker <tracker@ours.example>' }).value, { url: 'smtps://u:p@smtp.example.com:465', from: 'Tracker <tracker@ours.example>' });
  assert.ok(readMail({ SMTP_URL: 'smtp://127.0.0.1:2525', MAIL_FROM: 'tracker@ours.example' }).value);
  assert.deepEqual(readMail({ MAIL_FROM: 'tracker@ours.example' }).errors.map((e) => e.split(' ')[0]), ['SMTP_URL']);
  assert.deepEqual(readMail({ SMTP_URL: 'https://mail.example', MAIL_FROM: 'Tracker' }).errors.map((e) => e.split(' ')[0]), ['SMTP_URL', 'MAIL_FROM']);
});

test('an email is kept trimmed and lower-cased; anything that isn’t one is null', () => {
  assert.equal(emailOf(' Kate@Client.Example '), 'kate@client.example');
  for (const bad of [null, 42, '', 'kate', 'kate@client', 'ka te@client.example', 'kate@@client.example', 'Kate <kate@client.example>', `${'k'.repeat(250)}@c.example`]) assert.equal(emailOf(bad), null, String(bad));
});

test('an invite is an email, a name and a role, and nothing else', () => {
  assert.deepEqual(parseInvite({ email: ' Kate@Client.example', name: ' Kate Davies ', role: 'client' }), { value: { email: 'kate@client.example', name: 'Kate Davies', role: 'client' } });
  const cases = [
    [null, INVITE_SAYS.shape], [['x'], INVITE_SAYS.shape], [{ email: 'k@c.example', name: 'K', role: 'client', extra: 1 }, INVITE_SAYS.shape],
    [{ email: 'k', name: 'K', role: 'client' }, INVITE_SAYS.email], [{ email: 'k@c.example', name: '', role: 'client' }, INVITE_SAYS.name],
    [{ email: 'k@c.example', name: 'x'.repeat(201), role: 'client' }, INVITE_SAYS.name], [{ email: 'k@c.example', name: 'K', role: 'owner' }, INVITE_SAYS.role],
  ];
  for (const [body, error] of cases) assert.deepEqual(parseInvite(body), { error }, JSON.stringify(body));
  assert.deepEqual(parseRoleChange({ role: 'team' }), { value: 'team' });
  for (const body of [{}, { role: 'owner' }, { role: 'team', name: 'x' }, null]) assert.deepEqual(parseRoleChange(body), { error: INVITE_SAYS.role });
  assert.deepEqual(parseLinkAsk({ email: 'K@C.example' }), { value: 'k@c.example' });
  assert.deepEqual(parseLinkAsk({}), { error: INVITE_SAYS.email });
});

test('the mails name the project and who asked, say how long the link lives, and hold nothing but the link', () => {
  const link = emailLinkOf('https://tracker.client.example', 'a'.repeat(64));
  assert.equal(link, `https://tracker.client.example/sign-in/email?token=${'a'.repeat(64)}`);
  const asClient = inviteMail({ project: 'Northwind', inviter: 'Ada', link, role: 'client' });
  assert.equal(asClient.subject, 'Ada invited you to the Northwind Tracker');
  assert.match(asClient.text, /see how the work is going and comment on it\./);
  assert.match(asClient.text, /works once, for 7 days/);
  assert.ok(asClient.text.includes(link));
  assert.match(inviteMail({ project: 'Northwind', inviter: 'Ada', link, role: 'team' }).text, /work on the plan\./);
  const asked = signInMail({ project: 'Northwind', link });
  assert.deepEqual([asked.subject, asked.text.includes(link), /for the next hour/.test(asked.text)], ['Your sign-in link for the Northwind Tracker', true, true]);
});

test('a person as an admin sees them, and a way in by its name', () => {
  assert.deepEqual(personListAnswer({ id: 'p1', name: 'Kate', role: 'client', email: 'kate@c.example', via: ['email', 'host'], signed_in_at: '2026-11-19T12:00:00Z', invited_by: 'p0', invited_by_name: 'Ada' }), {
    id: 'p1', name: 'Kate', role: 'client', email: 'kate@c.example', via: ['email', 'host'], signedInAt: '2026-11-19T12:00:00.000Z', invitedBy: { id: 'p0', name: 'Ada' },
  });
  assert.deepEqual(personListAnswer({ id: 'p2', name: 'Bo', role: 'team' }), { id: 'p2', name: 'Bo', role: 'team', email: null, via: [], signedInAt: null, invitedBy: null });
  assert.deepEqual(['host', 'google', 'email'].map((s) => viaName(s, 'Meridian')), ['Meridian', 'Google', 'their emailed links']);
});

test('a refusal in words: the store’s own, a host app’s person’s role the host’s, a Google person’s role alone the admin’s', () => {
  assert.equal(refusalWords({ status: 404, error: INVITE_SAYS.gone }, 'Meridian'), INVITE_SAYS.gone);
  assert.equal(refusalWords({ status: 409, via: 'host' }, 'Meridian'), 'Their role comes from Meridian each time they sign in, so it isn’t changed here.');
  assert.equal(refusalWords({ status: 409, via: 'google' }, 'Meridian'), 'They sign in with Google, so only their role is changed here.');
});

// ---- Google's side, its I/O, over a fetch that answers as a test says ----------------------

const ISSUED = 'https://issuer.example';
const DISCOVERY = { issuer: ISSUED, authorization_endpoint: `${ISSUED}/auth`, token_endpoint: `${ISSUED}/token`, jwks_uri: `${ISSUED}/jwks` };
/** A fetch answering `routes` by path (a value, or a function of the request), counting each path asked. */
const fakeFetch = (routes) => {
  const asked = {};
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    asked[path] = (asked[path] ?? 0) + 1;
    const route = routes[path];
    if (route instanceof Error) throw route;
    const [status, body] = typeof route === 'function' ? route(init) : route ?? [404, { error: 'not_found' }];
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetch, asked };
};
const client = (routes, clock = { t: 0 }) => {
  const f = fakeFetch(routes);
  return { ...f, google: createGoogleClient({ issuer: ISSUED, clientId: 'c', clientSecret: 's' }, { fetch: f.fetch, now: () => clock.t }), clock };
};
const jwks = { keys: [{ ...google.publicKey.export({ format: 'jwk' }), kid: 'k1' }] };

test('discovery is read once an hour, and refused when it lacks an endpoint or doesn’t answer', async () => {
  const c = client({ '/.well-known/openid-configuration': [200, DISCOVERY] });
  await c.google.discover();
  await c.google.discover();
  c.clock.t = 60 * 60 * 1000;
  await c.google.discover();
  assert.equal(c.asked['/.well-known/openid-configuration'], 2);
  await assert.rejects(client({ '/.well-known/openid-configuration': [200, { ...DISCOVERY, jwks_uri: undefined }] }).google.discover(), { name: 'GoogleError', message: 'discovery has no jwks_uri' });
  await assert.rejects(client({ '/.well-known/openid-configuration': [503, { error: 'down' }] }).google.discover(), { name: 'GoogleError', message: '/.well-known/openid-configuration answered 503 (down)' });
  await assert.rejects(client({ '/.well-known/openid-configuration': Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) }).google.discover(), {
    name: 'GoogleError', message: '/.well-known/openid-configuration couldn’t be reached (ECONNREFUSED)',
  });
});

test('discovery is fetched once for every call made while it is fetched; a failed one is kept by no one, so the next call asks again', async () => {
  const c = client({ '/.well-known/openid-configuration': [200, DISCOVERY] });
  const docs = await Promise.all(Array.from({ length: 5 }, () => c.google.discover()));
  assert.deepEqual([c.asked['/.well-known/openid-configuration'], docs.every((d) => d.token_endpoint === DISCOVERY.token_endpoint)], [1, true]);
  let down = true;
  const flaky = client({ '/.well-known/openid-configuration': () => (down ? [503, { error: 'down' }] : [200, DISCOVERY]) });
  const refused = await Promise.allSettled([flaky.google.discover(), flaky.google.discover(), flaky.google.discover()]);
  assert.deepEqual(refused.map((r) => r.reason?.message), Array(3).fill('/.well-known/openid-configuration answered 503 (down)'), 'all three told why');
  assert.equal(flaky.asked['/.well-known/openid-configuration'], 1, 'from one fetch');
  down = false;
  assert.equal((await flaky.google.discover()).issuer, ISSUED, 'Google back: the next call asks again');
  assert.equal(flaky.asked['/.well-known/openid-configuration'], 2);
});

test('the keys are fetched again for a kid they don’t hold, at most once a minute (Google rotates them)', async () => {
  const c = client({ '/.well-known/openid-configuration': [200, DISCOVERY], '/jwks': [200, jwks] });
  assert.equal((await c.google.keyFor('k1')).asymmetricKeyType, 'rsa');
  assert.equal(await c.google.keyFor('k2'), null, 'an unknown kid within the minute: not fetched again');
  assert.equal(c.asked['/jwks'], 1);
  c.clock.t = 61 * 1000;
  assert.equal(await c.google.keyFor('k2'), null);
  assert.equal(c.asked['/jwks'], 2, 'past the minute: fetched again');
  assert.equal(await c.google.keyFor(undefined), null, 'no kid: no key');
  const odd = client({ '/.well-known/openid-configuration': [200, DISCOVERY], '/jwks': [200, { keys: 'none' }] });
  assert.equal(await odd.google.keyFor('k1'), null);
});

test('the code is exchanged with the verifier and the client’s secret; an answer with no ID token is refused', async () => {
  let sent;
  const c = client({ '/.well-known/openid-configuration': [200, DISCOVERY], '/token': (init) => ((sent = Object.fromEntries(new URLSearchParams(init.body))), [200, { id_token: 'a.b.c' }]) });
  assert.equal(await c.google.exchange({ code: 'code-1', verifier: 'v'.repeat(43), redirectUri: 'https://t.example/cb' }), 'a.b.c');
  assert.deepEqual(sent, { grant_type: 'authorization_code', code: 'code-1', code_verifier: 'v'.repeat(43), redirect_uri: 'https://t.example/cb', client_id: 'c', client_secret: 's' });
  await assert.rejects(client({ '/.well-known/openid-configuration': [200, DISCOVERY], '/token': [200, { access_token: 'x' }] }).google.exchange({ code: 'c', verifier: 'v', redirectUri: 'r' }), { message: 'the token endpoint gave no id_token' });
  await assert.rejects(client({ '/.well-known/openid-configuration': [200, DISCOVERY], '/token': [400, { error: 'invalid_grant' }] }).google.exchange({ code: 'c', verifier: 'v', redirectUri: 'r' }), { message: '/token answered 400 (invalid_grant)' });
});
