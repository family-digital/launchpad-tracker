// The company's Tracker (`TRACKER_MODE=company`, docs/API.md "Engineering") lets in anyone an admin adds,
// in whatever role the admin gives, at any email (the owner, 2026-12-01: "i want to invite whoever …
// i want to a project, and give them whatever … role i want to give them"). Every way
// in (the host's link, Google, a password, an emailed invite) signs them in; the team and admins
// read engineering, a client doesn't. It takes no agent's key.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { hashPassword } from '../../server/passwords.js';
import { createStore } from '../../server/store.js';
import { startTracker } from './harness.js';
import { oidcStandIn } from './stand-ins/oidc.mjs';
import { smtpStandIn } from './stand-ins/smtp.mjs';

let t;
let google;
let smtp;
before(async () => {
  google = await oidcStandIn({ clientId: 'tracker-client', clientSecret: 'tracker-secret' });
  smtp = await smtpStandIn();
  t = await startTracker('company', {
    mode: 'company',
    google: { issuer: google.url, clientId: 'tracker-client', clientSecret: 'tracker-secret', domains: ['fernway.example', 'partner.example'], admins: ['ada@fernway.example'] },
    mail: { url: smtp.url, from: 'Tracker <tracker@fernway.example>' },
  });
});
after(async () => {
  await t.close();
  await google.close();
  await smtp.close();
});
beforeEach(async () => {
  await t.reset();
  smtp.messages.length = 0;
  google.user = null;
  google.claims = {};
});

const cookieOf = (res, name) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? null;
const me = async (cookie) => (await (await fetch(`${t.base}/api/me`, { headers: cookie ? { Cookie: cookie } : {} })).json());
const reads = (person) => person.abilities.includes('eng.read');

async function viaGoogle(user) {
  google.user = user;
  const start = await fetch(`${t.base}/sign-in/google?next=/eng`, { redirect: 'manual' });
  const flowCookie = cookieOf(start, 'pm_google');
  const granted = await fetch(new URL(start.headers.get('location')), { redirect: 'manual' });
  const back = await fetch(granted.headers.get('location'), { redirect: 'manual', headers: { Cookie: flowCookie } });
  return { status: back.status, location: back.headers.get('location'), cookie: cookieOf(back, 'pm_session') };
}

const tokenIn = (text) => /\/sign-in\/email\?token=([0-9a-f]{64})/.exec(text)?.[1];
const openLink = (token) => fetch(`${t.base}/api/sign-in/email/open`, { method: 'POST', headers: { Origin: t.base, 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });

test('the host’s link signs in anyone, in the role it gives, at any email or none; the team and admins read engineering, a client doesn’t', async () => {
  const cases = [
    ['admin', 'vera@fernway.example', true],
    ['team', 'dev@rainier.example', true],
    ['admin', 'pat@mail.example', true],
    ['team', undefined, true],
    ['client', 'kate@fernway.example', false],
    ['client', 'kate@rainier.example', false],
  ];
  for (const [role, email, staff] of cases) {
    const signed = await t.open(t.link({ sub: `s-${role}-${email}`, name: email ?? 'No email', role, email, next: '/eng' }));
    assert.deepEqual([signed.status, signed.location], [303, '/eng'], `${role} ${email}`);
    const answer = await me(signed.cookie);
    assert.deepEqual([answer.mode, answer.person.role, reads(answer.person)], ['company', role, staff], `${role} ${email}`);
  }
});

test('Google signs in someone new at its domains as the team; a person People made a client comes in a client', async () => {
  const bo = await viaGoogle({ sub: 'g-bo', email: 'bo@partner.example', name: 'Bo', hd: 'partner.example' });
  assert.deepEqual([bo.status, bo.location], [303, '/eng']);
  const answer = (await me(bo.cookie)).person;
  assert.deepEqual([answer.role, reads(answer)], ['team', true]);
  await createStore(t.db).setPassword({ email: 'kate@fernway.example', name: 'Kate', role: 'client', passwordHash: await hashPassword('a long enough password') });
  const kate = await viaGoogle({ sub: 'g-kate', email: 'kate@fernway.example', name: 'Kate', hd: 'fernway.example' });
  assert.equal(kate.location, '/eng');
  assert.equal((await me(kate.cookie)).person.role, 'client');
});

test('an admin adds anyone with a password, in any role, at any email, and they sign in', async () => {
  const admin = await t.person('Vera', 'admin', { email: 'vera@fernway.example' });
  for (const [email, role] of [['dev@rainier.example', 'team'], ['pat@mail.example', 'admin'], ['cleo@rainier.example', 'client']]) {
    const added = await t.ok(await t.send(admin, 'POST', '/api/people/passwords', { email, name: email, role }), 201);
    const res = await t.send(null, 'POST', '/api/sign-in/password', { email, password: added.password });
    assert.equal(res.status, 200, email);
    const answer = (await me(cookieOf(res, 'pm_session'))).person;
    assert.deepEqual([answer.id, answer.role, reads(answer)], [added.person.id, role, role !== 'client'], email);
  }
});

test('an admin invites anyone, in any role, at any email; their emailed link signs them in; any role can be changed to any other', async () => {
  const admin = await t.person('Vera', 'admin', { email: 'vera@fernway.example' });
  for (const [email, role] of [['kate@rainier.example', 'team'], ['sam@mail.example', 'admin'], ['cleo@rainier.example', 'client']]) {
    const made = await t.ok(await t.send(admin, 'POST', '/api/people/invites', { email, name: email, role }), 201);
    assert.deepEqual([made.emailed, made.person.role], [true, role], email);
    const opened = await openLink(tokenIn((await smtp.next((m) => m.to.includes(email))).text));
    assert.deepEqual([opened.status, await opened.json()], [200, { signedIn: true }], email);
    const answer = (await me(cookieOf(opened, 'pm_session'))).person;
    assert.deepEqual([answer.id, answer.role, reads(answer)], [made.person.id, role, role !== 'client'], email);
  }
  const pat = await t.ok(await t.send(admin, 'POST', '/api/people/invites', { email: 'pat@mail.example', name: 'Pat', role: 'team' }), 201);
  for (const role of ['client', 'admin', 'team']) {
    assert.equal((await t.ok(await t.send(admin, 'PATCH', `/api/people/${pat.person.id}`, { role }))).role, role);
  }
});

test('someone made a client stays signed in and keeps their key, and reads no engineering', async () => {
  const pat = await t.person('Pat', 'team', { email: 'pat@mail.example' });
  const key = (await t.ok(await t.send(pat, 'POST', '/api/me/keys', { label: 'laptop' }), 201)).key;
  assert.equal((await t.call({ key }, '/api/eng/summary')).status, 200);
  await t.db.pool.query("UPDATE people SET role = 'client' WHERE id = $1", [pat.id]);
  assert.equal((await me(pat.cookie)).person.role, 'client');
  assert.equal((await t.call({ key }, '/api/eng/summary')).status, 403);
});
