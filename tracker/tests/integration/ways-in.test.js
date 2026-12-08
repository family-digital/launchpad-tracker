// The other ways in, over real HTTP against real Postgres, each outside
// service a stand-in speaking its own protocol (tests/integration/stand-ins):
// the team's own Google sign-in (OIDC, the code flow with PKCE), an admin's invites
// and the emailed one-time links (SMTP), an admin's people, and one person
// however they come in. The rules themselves are `tests/ways-in.test.js`'s.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { COLLECTOR_ROLE } from '../../server/people.js';
import { createStore } from '../../server/store.js';
import { startTracker } from './harness.js';
import { oidcStandIn } from './stand-ins/oidc.mjs';
import { smtpStandIn } from './stand-ins/smtp.mjs';

const OURS = 'ours.example';
let t;
let bare;
let google;
let smtp;
before(async () => {
  google = await oidcStandIn({ clientId: 'tracker-client', clientSecret: 'tracker-secret' });
  smtp = await smtpStandIn();
  t = await startTracker('ways_in', {
    google: { issuer: google.url, clientId: 'tracker-client', clientSecret: 'tracker-secret', domains: [OURS], admins: [`ada@${OURS}`] },
    mail: { url: smtp.url, from: 'Tracker <tracker@ours.example>' },
  });
  bare = await startTracker('ways_in_bare');
});
after(async () => {
  await t.close();
  await bare.close();
  await google.close();
  await smtp.close();
});
beforeEach(async () => {
  await t.reset();
  await bare.reset();
  smtp.messages.length = 0;
  google.user = null;
  google.claims = {};
});

const FAILED = '/sign-in-failed';
const cookieOf = (res, name) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? null;
const me = async (on, cookie) => (await (await fetch(`${on.base}/api/me`, { headers: cookie ? { Cookie: cookie } : {} })).json()).person;
const peopleCount = async (on = t) => (await on.db.pool.query('SELECT count(*)::int AS n FROM people')).rows[0].n;
const logins = async (personId) => (await t.db.pool.query('SELECT source, subject FROM logins WHERE person_id = $1 ORDER BY source', [personId])).rows;

/**
 * Our team's Google sign-in, as a browser goes through it: to /sign-in/google,
 * on to Google (the stand-in, as `user`), back to the callback with the flow's
 * cookie, on `on` (the suite's Tracker unless a test starts its own).
 * `{ status, location, cookie, authorize, flowCookie, callback }`.
 */
async function viaGoogle({ user, next = '/', flowCookie: given, callbackOf = (u) => u, on = t } = {}) {
  google.user = user;
  const start = await fetch(`${on.base}/sign-in/google?next=${encodeURIComponent(next)}`, { redirect: 'manual' });
  assert.equal(start.status, 303);
  const flowCookie = given ?? cookieOf(start, 'pm_google');
  const authorize = new URL(start.headers.get('location'));
  const granted = await fetch(authorize, { redirect: 'manual' });
  const callback = callbackOf(granted.headers.get('location'));
  const back = await fetch(callback, { redirect: 'manual', headers: flowCookie ? { Cookie: flowCookie } : {} });
  return { status: back.status, location: back.headers.get('location'), cookie: cookieOf(back, 'pm_session'), cleared: cookieOf(back, 'pm_google'), authorize, flowCookie, callback };
}
const ada = { sub: 'g-ada', email: `ada@${OURS}`, name: 'Ada Lovelace', hd: OURS };
const bo = { sub: 'g-bo', email: `bo@${OURS}`, name: 'Bo', hd: OURS };

// ---- Google ----------------------------------------------------------------------------

test('the team signs in with Google: the code flow with PKCE, a session, landing where asked, an admin by GOOGLE_ADMINS', async () => {
  const signed = await viaGoogle({ user: ada, next: '/week' });
  assert.deepEqual([signed.status, signed.location, signed.cleared], [303, '/week', 'pm_google=']);
  const asked = Object.fromEntries(signed.authorize.searchParams);
  assert.deepEqual(
    [asked.client_id, asked.redirect_uri, asked.response_type, asked.scope, asked.code_challenge_method, asked.hd, asked.prompt],
    ['tracker-client', `${t.base}/sign-in/google/callback`, 'code', 'openid email profile', 'S256', OURS, 'select_account'],
  );
  assert.match(signed.flowCookie, /^pm_google=[A-Za-z0-9_-]+$/);
  const exchanged = google.requests.find((r) => r.path === '/token').params;
  assert.deepEqual([exchanged.grant_type, exchanged.client_secret, exchanged.code_verifier.length >= 43], ['authorization_code', '(given)', true]);
  const person = await me(t, signed.cookie);
  assert.deepEqual([person.name, person.role, person.abilities.includes('people.invite')], ['Ada Lovelace', 'admin', true]);
  const bob = await me(t, (await viaGoogle({ user: bo })).cookie);
  assert.equal(bob.role, 'team', 'not in GOOGLE_ADMINS: the team');
  assert.deepEqual(await logins(person.id), [{ source: 'google', subject: 'g-ada' }]);
  assert.deepEqual((await me(t, null)) ?? null, null);
  assert.deepEqual((await (await fetch(`${t.base}/api/me`)).json()).host, { name: 'Meridian', url: 'https://app.example.com/office', signsIn: true, google: true, email: true, password: true });
});

test('every Google sign-in that fails a check lands on the failed page and makes no one', async () => {
  const cases = [
    ['no flow cookie', { user: ada, flowCookie: '' }],
    ['another state', { user: ada, callbackOf: (u) => u.replace(/state=[^&]+/, 'state=forged-state-forged-state-forged-state-x') }],
    ['Google said no', { user: ada, callbackOf: (u) => u.replace(/code=[^&]+/, 'error=access_denied') }],
    ['a domain not ours', { user: { ...ada, sub: 'g-x', email: 'eve@mail.example', hd: undefined } }],
    ['an email not verified', { user: { ...ada, sub: 'g-y', email_verified: false } }],
  ];
  for (const [why, flow] of cases) {
    const signed = await viaGoogle(flow);
    assert.deepEqual([signed.status, signed.location, signed.cookie], [303, FAILED, null], why);
  }
  google.claims = { aud: 'another-client' };
  assert.equal((await viaGoogle({ user: ada })).location, FAILED, 'a token for another client');
  google.claims = { nonce: 'another-nonce' };
  assert.equal((await viaGoogle({ user: ada })).location, FAILED, 'another nonce');
  // A code used twice: the second exchange is refused by Google, and so is the sign-in.
  const once = await viaGoogle({ user: ada });
  assert.equal(once.location, '/');
  const again = await fetch(once.callback, { redirect: 'manual', headers: { Cookie: once.flowCookie } });
  assert.equal(again.headers.get('location'), FAILED);
  assert.equal(await peopleCount(), 1, 'only the good sign-in made anyone');
});

test('past the most sign-ins waiting on Google at once, a callback fails at once and Google isn’t asked; with room again, a sign-in goes through', async () => {
  const busy = await startTracker('ways_in_busy', { google: { issuer: google.url, clientId: 'tracker-client', clientSecret: 'tracker-secret', domains: [OURS], admins: [] }, googleAtOnce: 2 });
  let release;
  try {
    // One flow's callback sent again and again, as a flood of them would be: each a code for Google to check.
    const flow = await viaGoogle({ user: ada, on: busy, callbackOf: (u) => u.replace(/code=[^&]+/, 'code=never-granted') });
    assert.equal(flow.location, FAILED, 'a code Google never gave');
    const tokens = () => google.requests.filter((r) => r.path === '/token').length;
    const before = tokens();
    google.hold = new Promise((resolve) => (release = resolve));
    const callback = () => fetch(flow.callback, { redirect: 'manual', headers: { Cookie: flow.flowCookie } });
    const waiting = [callback(), callback()];
    while (tokens() < before + 2) await new Promise((resolve) => setTimeout(resolve, 10));
    for (const which of ['a third', 'a fourth']) {
      const turned = await Promise.race([callback(), new Promise((resolve) => setTimeout(() => resolve(null), 3000))]);
      assert.equal(turned?.headers.get('location'), FAILED, `${which} fails at once rather than wait behind the two`);
    }
    assert.equal(tokens(), before + 2, 'and Google is asked only by the two');
    release();
    google.hold = null;
    for (const done of await Promise.all(waiting)) assert.equal(done.headers.get('location'), FAILED, 'Google refused their code');
    const signed = await viaGoogle({ user: bo, on: busy });
    assert.deepEqual([signed.location, (await me(busy, signed.cookie)).name], ['/', 'Bo']);
  } finally {
    release?.();
    google.hold = null;
    await busy.close();
  }
});

// ---- the role Google gives: a new person's, kept, raised, never lowered ---------------------------

const roleOf = async (id) => (await t.db.pool.query('SELECT role FROM people WHERE id = $1', [id])).rows[0].role;
const addWithPassword = (admin, body) => t.send(admin, 'POST', '/api/people/passwords', body);

test('Google keeps the role People gave someone: an admin not in GOOGLE_ADMINS stays an admin, a client a client', async () => {
  const boss = await t.person('Boss', 'admin');
  const cy = (await t.ok(await addWithPassword(boss, { email: `cy@${OURS}`, name: 'Cy', role: 'admin' }), 201)).person;
  const dee = (await t.ok(await addWithPassword(boss, { email: `dee@${OURS}`, name: 'Dee', role: 'client' }), 201)).person;
  for (const round of ['first', 'again']) {
    const asCy = await me(t, (await viaGoogle({ user: { sub: 'g-cy', email: `cy@${OURS}`, name: 'Cy Young', hd: OURS } })).cookie);
    assert.deepEqual([asCy.id, asCy.role, asCy.abilities.includes('people.invite')], [cy.id, 'admin', true], `Cy, ${round}: the same person, still an admin`);
    const asDee = await me(t, (await viaGoogle({ user: { sub: 'g-dee', email: `dee@${OURS}`, name: 'Dee', hd: OURS } })).cookie);
    assert.deepEqual([asDee.id, asDee.role], [dee.id, 'client'], `Dee, ${round}: still a client, not made the team`);
  }
  assert.deepEqual(await logins(cy.id), [{ source: 'google', subject: 'g-cy' }, { source: 'password', subject: `cy@${OURS}` }]);
  assert.equal(await peopleCount(), 3);
});

test('GOOGLE_ADMINS raises someone to admin on every Google sign-in; People sets everyone else’s role, Google’s people too', async () => {
  const boss = await t.person('Boss', 'admin');
  const ada0 = (await t.ok(await addWithPassword(boss, { email: `ada@${OURS}`, name: 'Ada', role: 'client' }), 201)).person;
  assert.equal((await me(t, (await viaGoogle({ user: ada })).cookie)).role, 'admin', 'a client GOOGLE_ADMINS names: raised');
  assert.equal((await t.ok(await t.send(boss, 'PATCH', `/api/people/${ada0.id}`, { role: 'team' }))).role, 'team');
  assert.equal((await me(t, (await viaGoogle({ user: ada })).cookie)).role, 'admin', 'lowered in People, raised again by her next Google sign-in');

  // Bo came in by Google first: the team. His role is People's to change from then on, up or down, and Google keeps it.
  const bob = await me(t, (await viaGoogle({ user: bo })).cookie);
  assert.equal(bob.role, 'team');
  for (const role of ['admin', 'client', 'team']) {
    assert.equal((await t.ok(await t.send(boss, 'PATCH', `/api/people/${bob.id}`, { role }))).role, role);
    assert.equal((await me(t, (await viaGoogle({ user: bo })).cookie)).role, role, `${role} in People, kept by Google`);
  }
  const list = (await t.ok(await t.call(boss, '/api/people'))).people;
  assert.deepEqual(list.filter((p) => p.via.includes('google')).map((p) => [p.name, p.role, p.via]), [['Ada Lovelace', 'admin', ['google', 'password']], ['Bo', 'team', ['google']]]);
});

test('someone whose access was taken is let back in by Google, as before, as the team: their old role isn’t given back', async () => {
  const boss = await t.person('Boss', 'admin');
  const eve = (await t.ok(await addWithPassword(boss, { email: `eve@${OURS}`, name: 'Eve', role: 'admin' }), 201)).person;
  const eveG = { sub: 'g-eve', email: `eve@${OURS}`, name: 'Eve', hd: OURS };
  const first = await viaGoogle({ user: eveG });
  assert.equal((await me(t, first.cookie)).role, 'admin');
  assert.deepEqual(await t.ok(await t.send(boss, 'DELETE', `/api/people/${eve.id}`)), { removed: true });
  assert.equal(await me(t, first.cookie), null, 'her Google session ended with the rest');
  assert.equal((await t.send(null, 'POST', '/api/sign-in/password', { email: `eve@${OURS}`, password: 'whatever it was' })).status, 401, 'her password is gone');

  const back = await viaGoogle({ user: eveG });
  assert.equal(back.location, '/', 'Google vouches for her, as it did before');
  const again = await me(t, back.cookie);
  assert.deepEqual([again.id, again.role], [eve.id, 'team'], 'the same person, the team: not the admin she was');
  assert.equal((await t.db.pool.query('SELECT removed_at FROM people WHERE id = $1', [eve.id])).rows[0].removed_at, null);
  assert.deepEqual(await logins(eve.id), [{ source: 'google', subject: 'g-eve' }]);
});

test('no one signs in by Google as a session or the collector, even by their email or their login, GOOGLE_ADMINS or not; nothing is kept', async () => {
  const store = createStore(t.db);
  const session = (await store.sessionWorker({ name: 'pm session' })).person;
  await t.db.pool.query('UPDATE people SET email = $2 WHERE id = $1', [session.id, `ada@${OURS}`]);
  const collector = (await store.sessionWorker({ name: 'collector', role: COLLECTOR_ROLE })).person;
  await t.db.pool.query("INSERT INTO logins (source, subject, person_id) VALUES ('google', 'g-col', $1)", [collector.id]);
  const before = (await t.db.pool.query('SELECT id, name, role, email, signed_in_at FROM people ORDER BY id')).rows;

  for (const [why, user] of [['the session’s email, in GOOGLE_ADMINS', ada], ['the collector’s Google login', { sub: 'g-col', email: `col@${OURS}`, name: 'Col', hd: OURS }]]) {
    const signed = await viaGoogle({ user });
    assert.deepEqual([signed.status, signed.location, signed.cookie], [303, FAILED, null], why);
  }
  assert.deepEqual((await t.db.pool.query('SELECT id, name, role, email, signed_in_at FROM people ORDER BY id')).rows, before, 'no one changed, named or made');
  assert.deepEqual(await logins(session.id), [], 'no Google login added to the session');
  assert.equal((await t.db.pool.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n, 0);
  assert.deepEqual([await roleOf(session.id), await roleOf(collector.id)], ['session', 'collector']);
});

test('Google lets in no one outside GOOGLE_DOMAINS, whatever role People gave them', async () => {
  const boss = await t.person('Boss', 'admin');
  const kate = (await t.ok(await addWithPassword(boss, { email: 'kate@client.example', name: 'Kate', role: 'admin' }), 201)).person;
  const signed = await viaGoogle({ user: { sub: 'g-kate', email: 'kate@client.example', name: 'Kate', hd: 'client.example' } });
  assert.deepEqual([signed.location, signed.cookie], [FAILED, null]);
  assert.deepEqual(await logins(kate.id), [{ source: 'password', subject: 'kate@client.example' }]);
  assert.equal(await roleOf(kate.id), 'admin');
});

test('a Tracker without Google offers none: no button, and its addresses are no sign-in', async () => {
  assert.deepEqual((await (await fetch(`${bare.base}/api/me`)).json()).host, { name: 'Meridian', url: 'https://app.example.com/office', signsIn: true, google: false, email: false, password: true });
  const start = await fetch(`${bare.base}/sign-in/google`, { redirect: 'manual' });
  assert.equal(start.status, 404);
});

// ---- one person, every way in ---------------------------------------------------------------

test('one person however they come in: the host’s link vouching for their email, then Google, then an emailed link', async () => {
  const host = await t.person('Ada', 'team', { sub: 'meridian-ada', email: `Ada@${OURS}` });
  const signed = await viaGoogle({ user: ada });
  const viaG = await me(t, signed.cookie);
  assert.equal(viaG.id, host.id, 'the same person, by email');
  assert.deepEqual([viaG.name, viaG.role], ['Ada Lovelace', 'admin'], 'the latest sign-in’s name and role');
  assert.deepEqual(await logins(host.id), [{ source: 'google', subject: 'g-ada' }, { source: 'host', subject: 'meridian-ada' }]);
  const back = await t.person('Ada', 'team', { sub: 'meridian-ada' });
  assert.deepEqual([back.id, back.role], [host.id, 'team'], 'the host’s link again: its role wins now');
  assert.equal(await peopleCount(), 1);
});

test('two first sign-ins at once for one email make one person with both logins', async () => {
  const [a, b] = await Promise.all([t.person('Kate', 'client', { sub: 'k-1', email: 'kate@client.example' }), t.person('Kate', 'client', { sub: 'k-2', email: 'kate@client.example' })]);
  assert.equal(a.id, b.id);
  assert.deepEqual((await logins(a.id)).map((l) => l.subject), ['k-1', 'k-2']);
});

test('the store finds a person by their id, any login’s id, or their email', async () => {
  const store = createStore(t.db);
  const kate = await t.person('Kate', 'client', { sub: 'meridian-kate', email: 'kate@client.example' });
  for (const who of [kate.id, 'meridian-kate', 'kate@client.example', 'KATE@client.example']) assert.equal((await store.findPerson(who))?.id, kate.id, who);
  assert.equal(await store.findPerson('nobody'), null);
});

// ---- invites and emailed links ---------------------------------------------------------------

const invite = (admin, body, on = t) => on.send(admin, 'POST', '/api/people/invites', body);
const tokenIn = (text) => /\/sign-in\/email\?token=([0-9a-f]{64})/.exec(text)?.[1];
const open = (token, cookie, on = t) => fetch(`${on.base}/api/sign-in/email/open`, { method: 'POST', headers: { Origin: on.base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify({ token }) });

test('an admin invites a client by email: a mail naming the project and who asked, whose link opens once, a client', async () => {
  const boss = await t.person('Ada', 'admin');
  await t.ok(await t.send(boss, 'PUT', '/api/project', { ifVersion: 0, name: 'Northwind' }));
  const made = await t.ok(await invite(boss, { email: ' Kate@Client.example ', name: 'Kate Davies', role: 'client' }), 201);
  assert.deepEqual([made.emailed, made.link, made.person.email, made.person.via, made.person.role, made.person.invitedBy, made.person.signedInAt], [true, undefined, 'kate@client.example', ['email'], 'client', { id: boss.id, name: 'Ada' }, null]);
  const mail = await smtp.next((m) => m.to.includes('kate@client.example'));
  assert.equal(mail.subject, 'Ada invited you to the Northwind Tracker');
  assert.equal(mail.headerFrom, 'Tracker <tracker@ours.example>');
  assert.deepEqual(mail.auth, { user: 'stand-in', pass: 'secret' }, 'the SMTP credentials of SMTP_URL');
  assert.match(mail.text, /see how the work is going and comment on it/);
  assert.match(mail.text, /works once, for 7 days/);
  const token = tokenIn(mail.text);
  assert.ok(token, 'the mail holds its link');
  const opened = await open(token);
  assert.deepEqual([opened.status, await opened.json()], [200, { signedIn: true }]);
  const kate = await me(t, cookieOf(opened, 'pm_session'));
  assert.deepEqual([kate.name, kate.role], ['Kate Davies', 'client']);
  const again = await open(token);
  assert.deepEqual([again.status, await again.json(), cookieOf(again, 'pm_session')], [400, { error: 'That link didn’t work: it may have expired or been used already. Ask for a new one.' }, null]);
  assert.equal((await t.ok(await t.call(boss, '/api/people'))).people.find((p) => p.id === kate.id).signedInAt !== null, true);
});

test('invites are an admin’s, for someone not here yet, with an email, a name and a role', async () => {
  const boss = await t.person('Ada', 'admin');
  const dev = await t.person('Dev', 'team', { email: 'dev@ours.example' });
  assert.deepEqual(await t.json(await invite(dev, { email: 'k@c.example', name: 'K', role: 'client' })), { status: 403, body: { error: 'Your role in this project doesn’t let you do that.' } });
  assert.deepEqual(await t.json(await invite(boss, { email: 'dev@ours.example', name: 'Dev', role: 'client' })), { status: 409, body: { error: 'dev@ours.example is in this Tracker already.' } });
  for (const [body, error] of [
    [{ email: 'nope', name: 'K', role: 'client' }, 'Give their email address.'],
    [{ email: 'k@c.example', name: ' ', role: 'client' }, 'Give their name, up to 200 characters.'],
    [{ email: 'k@c.example', name: 'K', role: 'owner' }, 'Their role is one of client, team, admin.'],
    [{ email: 'k@c.example', name: 'K', role: 'client', admin: true }, 'Send the invite as { email, name, role }.'],
  ]) assert.deepEqual(await t.json(await invite(boss, body)), { status: 400, body: { error } }, JSON.stringify(body));
  assert.equal(smtp.messages.length, 0);
});

test('without mail, an invite answers its link for the admin to send; a mail that doesn’t go says so and answers it too', async () => {
  const boss = await bare.person('Ada', 'admin');
  const made = await bare.ok(await invite(boss, { email: 'kate@client.example', name: 'Kate', role: 'client' }, bare), 201);
  assert.equal(made.emailed, false);
  assert.match(made.link, new RegExp(`^${bare.base}/sign-in/email\\?token=[0-9a-f]{64}$`));
  assert.equal((await open(tokenIn(made.link), null, bare)).status, 200, 'the link the admin sends works');
  const admin = await t.person('Ada', 'admin');
  smtp.refuse = true;
  const failed = await t.ok(await invite(admin, { email: 'bo@client.example', name: 'Bo', role: 'team' }), 201);
  assert.deepEqual([failed.emailed, failed.mailError, Boolean(tokenIn(failed.link))], [false, 'The email didn’t go, so here is the link to send them yourself.', true]);
});

test('“email me a link”: an invited person gets a fresh one-hour link, at most one a minute; anyone else gets the same answer and no mail', async () => {
  const boss = await t.person('Ada', 'admin');
  await t.ok(await invite(boss, { email: 'kate@client.example', name: 'Kate', role: 'client' }), 201);
  await smtp.next();
  const ask = (email, on = t) => on.send(null, 'POST', '/api/sign-in/email', { email });
  const links = async () => (await t.db.pool.query('SELECT count(*)::int AS n FROM email_links')).rows[0].n;
  assert.deepEqual(await t.json(await ask('kate@client.example')), { status: 202, body: { sent: true } }, 'the invite’s link went this minute');
  assert.equal(await links(), 1, 'so no second one yet');
  await t.db.pool.query("UPDATE email_links SET created_at = now() - interval '2 minutes'");
  assert.deepEqual(await t.json(await ask('KATE@client.example')), { status: 202, body: { sent: true } });
  const mail = await smtp.next((m) => m.subject.startsWith('Your sign-in link'));
  assert.match(mail.text, /works once, for the next hour/);
  assert.equal((await open(tokenIn(mail.text))).status, 200);
  assert.deepEqual(await t.json(await ask('kate@client.example')), { status: 202, body: { sent: true } }, 'again within the minute');
  assert.deepEqual(await t.json(await ask('nobody@client.example')), { status: 202, body: { sent: true } }, 'someone not here');
  assert.deepEqual(await t.json(await ask('dev@ours.example')), { status: 202, body: { sent: true } });
  assert.equal(await links(), 2, 'the invite’s and the one asked for: no more');
  assert.equal(await peopleCount(), 2);
  assert.deepEqual(await t.json(await ask('not an email')), { status: 400, body: { error: 'Give their email address.' } });
  assert.deepEqual(await t.json(await ask('kate@client.example', bare)), { status: 404, body: { error: 'This Tracker doesn’t send mail. Ask whoever runs it for a link.' } });
  assert.equal((await t.send(null, 'POST', '/api/sign-in/email', { email: 'kate@client.example' }, { origin: 'https://evil.example' })).status, 403, 'only from the Tracker’s own page');
});

test('a link that expired, or isn’t one, signs no one in', async () => {
  const boss = await t.person('Ada', 'admin');
  await t.ok(await invite(boss, { email: 'kate@client.example', name: 'Kate', role: 'client' }), 201);
  const token = tokenIn((await smtp.next()).text);
  await t.db.pool.query("UPDATE email_links SET expires_at = now() - interval '1 second'");
  assert.equal((await open(token)).status, 400);
  for (const bad of ['', 'x'.repeat(64), token.toUpperCase(), 42]) assert.equal((await open(bad)).status, 400, String(bad));
});

// ---- an admin's people ----------------------------------------------------------------------

test('an admin’s people: each with their ways in; an invited person’s role and a Google person’s are the admin’s to change, not the host’s people’s, nor their own', async () => {
  const boss = await t.person('Ada', 'admin', { sub: 'meridian-ada' });
  const dev = await t.person('Dev', 'team');
  await viaGoogle({ user: bo });
  const kate = (await t.ok(await invite(boss, { email: 'kate@client.example', name: 'Kate', role: 'client' }), 201)).person;
  const list = (await t.ok(await t.call(boss, '/api/people'))).people;
  assert.deepEqual(list.map((p) => [p.name, p.role, p.via]), [['Ada', 'admin', ['host']], ['Bo', 'team', ['google']], ['Dev', 'team', ['host']], ['Kate', 'client', ['email']]]);
  assert.equal((await t.call(dev, '/api/people')).status, 403);

  assert.equal((await t.ok(await t.send(boss, 'PATCH', `/api/people/${kate.id}`, { role: 'team' }))).role, 'team');
  assert.deepEqual(await t.json(await t.send(boss, 'PATCH', `/api/people/${dev.id}`, { role: 'admin' })), { status: 409, body: { error: 'Their role comes from Meridian each time they sign in, so it isn’t changed here.' } });
  const bob = list.find((p) => p.name === 'Bo');
  assert.equal((await t.ok(await t.send(boss, 'PATCH', `/api/people/${bob.id}`, { role: 'client' }))).role, 'client', 'Google keeps the role it finds, so it is the admin’s');
  // A Google person has no link or password here to give, and Google lets them back in: only their role is the admin's.
  const googleOnly = { status: 409, body: { error: 'They sign in with Google, so only their role is changed here.' } };
  assert.deepEqual(await t.json(await t.send(boss, 'DELETE', `/api/people/${bob.id}`)), googleOnly);
  assert.deepEqual(await t.json(await t.send(boss, 'POST', `/api/people/${bob.id}/password`)), googleOnly);
  assert.equal(await roleOf(bob.id), 'client');
  assert.deepEqual(await t.json(await t.send(boss, 'PATCH', `/api/people/${kate.id}`, { role: 'owner' })), { status: 400, body: { error: 'Their role is one of client, team, admin.' } });
  assert.equal((await t.send(boss, 'PATCH', '/api/people/nobody', { role: 'team' })).status, 404);
});

test('taking an invited person’s access ends their sessions and links, keeps their tasks; invited again, they are the same person', async () => {
  const boss = await t.person('Ada', 'admin');
  const kate = (await t.ok(await invite(boss, { email: 'kate@client.example', name: 'Kate', role: 'team' }), 201)).person;
  const first = tokenIn((await smtp.next()).text);
  const opened = await open(first);
  const cookie = cookieOf(opened, 'pm_session');
  const task = await t.ok(await t.send(boss, 'POST', '/api/tracker/tasks', { title: 'Brand assets', owner: kate.id }), 201);
  const spare = (await t.ok(await t.send(boss, 'POST', `/api/people/${kate.id}/link`))).emailed;
  assert.equal(spare, true);
  const unused = tokenIn((await smtp.next((m) => m.text.includes('token=') && !m.text.includes(first))).text);

  assert.deepEqual(await t.ok(await t.send(boss, 'DELETE', `/api/people/${kate.id}`)), { removed: true });
  assert.equal(await me(t, cookie), null, 'their session ended');
  assert.equal((await open(unused)).status, 400, 'their links stopped working');
  assert.equal((await t.ok(await t.call(boss, '/api/tracker'))).tasks.find((x) => x.id === task.id).owner, kate.id, 'their task is still theirs');
  assert.equal((await t.ok(await t.call(boss, '/api/tracker'))).team.some((p) => p.id === kate.id), false, 'no one assigns them work now');
  assert.equal((await t.ok(await t.call(boss, '/api/people'))).people.some((p) => p.id === kate.id), false);
  assert.equal((await t.send(boss, 'POST', `/api/people/${kate.id}/link`)).status, 404);
  assert.deepEqual(await t.json(await t.send(boss, 'DELETE', `/api/people/${boss.id}`)), { status: 409, body: { error: 'You can’t change your own role or take away your own access.' } });

  const back = (await t.ok(await invite(boss, { email: 'kate@client.example', name: 'Kate D', role: 'client' }), 201)).person;
  assert.deepEqual([back.id, back.name, back.role], [kate.id, 'Kate D', 'client'], 'the same person, given their access back');
});
