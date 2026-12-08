// Passwords, over real HTTP against real Postgres: a password set by the script
// whoever runs the Tracker runs (scripts/set-password.js, given a hash or the
// password on stdin), signing in with it, the one answer a wrong email or a
// wrong password gets, the wrong tries an email may have, and a password
// changed or an admin's taking of access ending it; an admin's teammate added
// with a password the Tracker makes, or given a new one; and one's own changed.
// The rules are tests/passwords.test.js's.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, beforeEach, test } from 'node:test';

import { INVITE_SAYS } from '../../server/invites.js';
import { PASSWORD_BUSY_SECONDS, PASSWORD_SAYS, createThrottle, hashPassword } from '../../server/passwords.js';
import { startTracker } from './harness.js';

const SCRIPT = new URL('../../scripts/set-password.js', import.meta.url).pathname;
let t;
let clock = 0;
before(async () => {
  // Two sign-ins checked or waiting at once, so a small flood fills the queue.
  t = await startTracker('passwords', { passwordThrottle: createThrottle({ limit: 3, windowMs: 60_000, now: () => clock }), passwordQueue: 2 });
});
after(() => t.close());
beforeEach(async () => {
  await t.reset();
  clock += 120_000; // past any test's wrong tries
});

/** scripts/set-password.js as it is run in a pod: its arguments, stdin, and the Tracker's database. */
const setPassword = (args, stdin) => {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], { input: stdin, encoding: 'utf8', env: { ...process.env, DATABASE_URL: t.databaseUrl } });
  return { status: run.status, out: run.stdout.trim(), err: run.stderr.trim() };
};

/** The sign-in page's call: `{ status, body, cookie }`. */
const signIn = async (body, { origin = t.base } = {}) => {
  const res = await t.send(null, 'POST', '/api/sign-in/password', body, { origin });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('pm_session='))?.split(';')[0] ?? null;
  return { status: res.status, body: await res.json(), cookie };
};
const me = async (cookie) => (await (await fetch(`${t.base}/api/me`, { headers: { Cookie: cookie } })).json()).person;
const ROBIN = ['--email', 'Robin@Studio.example', '--name', 'Robin', '--role', 'admin'];
const PASSWORD = 'a long enough passphrase';

test('the script makes a person from a hash made elsewhere, and they sign in with the password: an admin, by their email', async () => {
  const made = setPassword(ROBIN, `${await hashPassword(PASSWORD)}\n`);
  assert.equal(made.status, 0, made.err);
  assert.equal(made.out, 'Made Robin (robin@studio.example), admin: they sign in with their email and that password.');
  const signed = await signIn({ email: 'robin@studio.example', password: PASSWORD });
  assert.deepEqual(signed.body, { signedIn: true });
  assert.ok(signed.cookie, 'a session');
  assert.deepEqual(await me(signed.cookie), { id: (await me(signed.cookie)).id, name: 'Robin', role: 'admin', abilities: (await me(signed.cookie)).abilities });
  assert.ok((await me(signed.cookie)).abilities.includes('people.invite'));
  const { rows } = await t.db.pool.query("SELECT subject, password_hash LIKE 'scrypt$%' AS hashed, signed_in_at IS NOT NULL AS stamped FROM logins WHERE source = 'password'");
  assert.deepEqual(rows, [{ subject: 'robin@studio.example', hashed: true, stamped: true }]);
});

test('the script hashes a password given itself on stdin, refuses a short one, and needs a name and role for someone new', async () => {
  assert.equal(setPassword(ROBIN, PASSWORD).status, 0);
  assert.equal((await signIn({ email: 'robin@studio.example', password: PASSWORD })).status, 200);
  const short = setPassword(ROBIN, 'too short');
  assert.equal(short.status, 1);
  assert.match(short.err, /at least 12 characters/);
  const stranger = setPassword(['--email', 'new@example.com'], PASSWORD);
  assert.equal(stranger.status, 1);
  assert.equal(stranger.err, 'No one here has new@example.com: give --name and --role to make them.');
  assert.equal(setPassword(['--email', 'not an email'], PASSWORD).status, 1);
  assert.equal(setPassword([...ROBIN.slice(0, 4), '--role', 'owner'], PASSWORD).status, 1);
});

test('with nothing on stdin the script makes the password, shows it once, and keeps only its hash: the first admin of a Tracker on your own machine', async () => {
  const made = setPassword(ROBIN, '');
  assert.equal(made.status, 0, made.err);
  const [said, shown] = made.out.split('\n');
  assert.equal(said, 'Made Robin (robin@studio.example), admin: they sign in with their email and that password.');
  const password = /^The password, shown this once: (\S+)$/.exec(shown)?.[1];
  assert.match(password, /^[a-z2-9]{5}(-[a-z2-9]{5}){3}$/, 'four groups of five, as People makes one');
  assert.deepEqual((await signIn({ email: 'robin@studio.example', password })).body, { signedIn: true });
  const { rows } = await t.db.pool.query("SELECT password_hash FROM logins WHERE source = 'password'");
  assert.ok(rows.length === 1 && !rows[0].password_hash.includes(password), 'its hash, never the password');
  // Again, for the same person: a new one, and the old one no longer opens.
  const again = setPassword(['--email', 'robin@studio.example'], '');
  const next = /The password, shown this once: (\S+)$/.exec(again.out)?.[1];
  assert.ok(next && next !== password);
  assert.equal((await signIn({ email: 'robin@studio.example', password })).status, 401);
  assert.equal((await signIn({ email: 'robin@studio.example', password: next })).status, 200);
});

test('a wrong password and an email no one has get the one answer, and sign no one in', async () => {
  setPassword(ROBIN, PASSWORD);
  for (const body of [{ email: 'robin@studio.example', password: 'not the password at all' }, { email: 'nobody@studio.example', password: PASSWORD }]) {
    const tried = await signIn(body);
    assert.equal(tried.status, 401, body.email);
    assert.deepEqual(tried.body, { error: PASSWORD_SAYS.wrong });
    assert.equal(tried.cookie, null);
  }
  for (const body of [{}, { email: 'robin@studio.example' }, { email: 'x', password: PASSWORD }, { email: 'robin@studio.example', password: '' }, { email: 'robin@studio.example', password: 'x'.repeat(201) }]) {
    assert.equal((await signIn(body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
});

test('after its wrong tries an email is refused, even with the right password, until the window passes; others aren’t', async () => {
  setPassword(ROBIN, PASSWORD);
  setPassword(['--email', 'kate@example.com', '--name', 'Kate', '--role', 'client'], PASSWORD);
  for (let i = 0; i < 3; i++) assert.equal((await signIn({ email: 'robin@studio.example', password: `wrong guess number ${i}` })).status, 401);
  const refused = await signIn({ email: 'robin@studio.example', password: PASSWORD });
  assert.equal(refused.status, 429);
  assert.deepEqual(refused.body, { error: PASSWORD_SAYS.tooMany });
  assert.equal((await signIn({ email: 'kate@example.com', password: PASSWORD })).status, 200, 'another email');
  clock += 61_000;
  assert.equal((await signIn({ email: 'robin@studio.example', password: PASSWORD })).status, 200, 'the window passed');
});

test('a flood of sign-ins at many emails is refused past the queue’s most, a 503 that says when to try again, and the next sign-in works', async () => {
  setPassword(ROBIN, PASSWORD);
  const flood = await Promise.all(
    Array.from({ length: 16 }, async (_, i) => {
      const res = await t.send(null, 'POST', '/api/sign-in/password', { email: `someone-${i}@flood.example`, password: 'nobody’s password at all' }, { origin: t.base });
      return { status: res.status, retryAfter: res.headers.get('retry-after'), body: await res.json() };
    }),
  );
  const busy = flood.filter((x) => x.status === 503);
  assert.ok(busy.length > 0, 'past the queue’s most, refused rather than queued');
  assert.ok(flood.some((x) => x.status === 401), 'those that queued were checked');
  assert.deepEqual([...new Set(flood.map((x) => x.status))].sort(), [401, 503]);
  for (const x of busy) assert.deepEqual([x.retryAfter, x.body], [String(PASSWORD_BUSY_SECONDS), { error: PASSWORD_SAYS.busy }]);
  assert.equal((await signIn({ email: 'robin@studio.example', password: PASSWORD })).status, 200, 'the queue drained: a sign-in goes through');
});

test('a password set again ends the person’s sessions and the old one; an admin taking their access ends it too', async () => {
  setPassword(['--email', 'kate@example.com', '--name', 'Kate', '--role', 'client'], PASSWORD);
  const first = await signIn({ email: 'kate@example.com', password: PASSWORD });
  assert.equal(setPassword(['--email', 'kate@example.com'], 'a different passphrase').out, 'Set the password of Kate (kate@example.com), client: they sign in with their email and that password.');
  assert.equal(await me(first.cookie), null, 'the session ended');
  assert.equal((await signIn({ email: 'kate@example.com', password: PASSWORD })).status, 401, 'the old password');
  const kate = await signIn({ email: 'kate@example.com', password: 'a different passphrase' });
  assert.equal(kate.status, 200);

  const admin = await t.person('Ari', 'admin');
  const listed = await t.ok(await t.call(admin, '/api/people'));
  const row = listed.people.find((p) => p.email === 'kate@example.com');
  assert.deepEqual(row.via, ['password']);
  const link = await t.json(await t.send(admin, 'POST', `/api/people/${row.id}/link`));
  assert.equal(link.status, 409, 'no emailed link for someone who has none to open it with');
  await t.ok(await t.send(admin, 'PATCH', `/api/people/${row.id}`, { role: 'team' }));
  assert.equal((await me(kate.cookie)).role, 'team', 'a password person’s role is an admin’s to change');
  await t.ok(await t.send(admin, 'DELETE', `/api/people/${row.id}`));
  assert.equal(await me(kate.cookie), null);
  assert.equal((await signIn({ email: 'kate@example.com', password: 'a different passphrase' })).status, 401, 'no password once access is taken');
});

test('a person already here by the host’s link, with that email, is given the password: one person, two ways in', async () => {
  const host = await t.person('Robin', 'team', { email: 'robin@studio.example' });
  assert.equal(setPassword(['--email', 'robin@studio.example'], PASSWORD).status, 0);
  const signed = await signIn({ email: 'robin@studio.example', password: PASSWORD });
  assert.equal((await me(signed.cookie)).id, host.id);
  const { rows } = await t.db.pool.query('SELECT source FROM logins WHERE person_id = $1 ORDER BY source', [host.id]);
  assert.deepEqual(rows.map((r) => r.source), ['host', 'password']);
});

test('a sign-in from another site is refused before it is tried', async () => {
  setPassword(ROBIN, PASSWORD);
  assert.equal((await signIn({ email: 'robin@studio.example', password: PASSWORD }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await signIn({ email: 'robin@studio.example', password: PASSWORD }, { origin: null })).status, 403);
});

const MADE = /^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/;
const KATE = { email: 'Kate@Example.com', name: 'Kate', role: 'team' };
/** The admin's people list's row for `email`. */
const rowOf = async (admin, email) => (await t.ok(await t.call(admin, '/api/people'))).people.find((p) => p.email === email);

test('an admin adds a teammate with a password the Tracker makes, answered once; they sign in with it, with the admin’s role', async () => {
  const admin = await t.person('Ari', 'admin');
  const added = await t.json(await t.send(admin, 'POST', '/api/people/passwords', KATE));
  assert.equal(added.status, 201);
  assert.match(added.body.password, MADE);
  assert.deepEqual(added.body.person, { id: added.body.person.id, name: 'Kate', role: 'team', email: 'kate@example.com', via: ['password'], signedInAt: null, invitedBy: { id: admin.id, name: 'Ari' } });
  const kate = await signIn({ email: 'kate@example.com', password: added.body.password });
  assert.equal(kate.status, 200);
  assert.equal((await me(kate.cookie)).role, 'team');
  const { rows } = await t.db.pool.query("SELECT password_hash FROM logins WHERE source = 'password'");
  assert.deepEqual(rows.map((r) => r.password_hash.startsWith('scrypt$') && !r.password_hash.includes(added.body.password)), [true], 'its hash kept, never it');

  const again = await t.json(await t.send(admin, 'POST', '/api/people/passwords', KATE));
  assert.deepEqual(again, { status: 409, body: { error: INVITE_SAYS.already('kate@example.com') } });
  assert.equal((await t.send(admin, 'POST', '/api/people/passwords', { ...KATE, role: 'owner' })).status, 400);
  assert.equal((await t.send(admin, 'POST', '/api/people/passwords', { ...KATE, password: 'mine' })).status, 400, 'an admin never chooses it');
  const team = await t.person('Tom', 'team');
  assert.equal((await t.send(team, 'POST', '/api/people/passwords', { ...KATE, email: 'other@example.com' })).status, 403);
  assert.equal((await t.send(null, 'POST', '/api/people/passwords', { ...KATE, email: 'other@example.com' })).status, 401);
});

test('someone whose access was taken is added again with a password: the same person, their access back', async () => {
  const admin = await t.person('Ari', 'admin');
  const first = await t.ok(await t.send(admin, 'POST', '/api/people/passwords', KATE), 201);
  await t.ok(await t.send(admin, 'DELETE', `/api/people/${first.person.id}`));
  const back = await t.ok(await t.send(admin, 'POST', '/api/people/passwords', { ...KATE, role: 'client' }), 201);
  assert.equal(back.person.id, first.person.id);
  assert.equal(back.person.role, 'client');
  assert.equal((await signIn({ email: 'kate@example.com', password: first.password })).status, 401, 'not the old one');
  assert.equal((await signIn({ email: 'kate@example.com', password: back.password })).status, 200);
});

test('an admin gives an invited person a new password: their sessions and old password end; never their own, nor one whose role is the host’s', async () => {
  const admin = await t.person('Ari', 'admin');
  const added = await t.ok(await t.send(admin, 'POST', '/api/people/passwords', KATE), 201);
  const kate = await signIn({ email: 'kate@example.com', password: added.password });
  const given = await t.ok(await t.send(admin, 'POST', `/api/people/${added.person.id}/password`));
  assert.match(given.password, MADE);
  assert.notEqual(given.password, added.password);
  assert.deepEqual(given.person.via, ['password']);
  assert.equal(await me(kate.cookie), null, 'signed out');
  assert.equal((await signIn({ email: 'kate@example.com', password: added.password })).status, 401);
  assert.equal((await signIn({ email: 'kate@example.com', password: given.password })).status, 200);

  // Invited by email (no mail here: the link is the admin's to send), given a password too: two ways in.
  const invited = await t.ok(await t.send(admin, 'POST', '/api/people/invites', { email: 'lee@example.com', name: 'Lee', role: 'client' }), 201);
  const lee = await t.ok(await t.send(admin, 'POST', `/api/people/${invited.person.id}/password`));
  assert.deepEqual(lee.person.via, ['email', 'password']);
  assert.equal((await signIn({ email: 'lee@example.com', password: lee.password })).status, 200);
  assert.deepEqual((await rowOf(admin, 'lee@example.com')).via, ['email', 'password']);

  const own = await t.json(await t.send(admin, 'POST', `/api/people/${admin.id}/password`));
  assert.deepEqual(own, { status: 409, body: { error: INVITE_SAYS.notYours } });
  const host = await t.person('Hana', 'team', { email: 'hana@example.com' });
  const hosts = await t.json(await t.send(admin, 'POST', `/api/people/${host.id}/password`));
  assert.deepEqual(hosts, { status: 409, body: { error: INVITE_SAYS.notInvited('Meridian') } });
  assert.equal((await t.send(admin, 'POST', '/api/people/no-such-person/password')).status, 404);
  const team = await t.person('Tom', 'team');
  assert.equal((await t.send(team, 'POST', `/api/people/${added.person.id}/password`)).status, 403);
});

test('a person changes their own password from the current one: the new one by the rules, their other sessions ended, this one kept', async () => {
  setPassword(ROBIN, PASSWORD);
  const here = await signIn({ email: 'robin@studio.example', password: PASSWORD });
  const there = await signIn({ email: 'robin@studio.example', password: PASSWORD });
  const as = (cookie) => ({ cookie });
  assert.deepEqual(await t.ok(await t.call(as(here.cookie), '/api/me/password')), { has: true });
  const change = async (body) => t.json(await t.send(as(here.cookie), 'POST', '/api/me/password', body));
  const NEW = 'my own new passphrase';
  assert.deepEqual(await change({ current: 'not the password at all', password: NEW }), { status: 400, body: { error: PASSWORD_SAYS.current } });
  assert.deepEqual(await change({ password: NEW }), { status: 400, body: { error: PASSWORD_SAYS.current } });
  assert.deepEqual(await change({ current: PASSWORD, password: 'too short' }), { status: 400, body: { error: PASSWORD_SAYS.short } });
  assert.deepEqual(await change({ current: PASSWORD }), { status: 400, body: { error: PASSWORD_SAYS.short } });
  assert.deepEqual(await change({ current: PASSWORD, password: NEW }), { status: 200, body: { changed: true } });
  assert.equal((await me(here.cookie)).name, 'Robin', 'this session stays');
  assert.equal(await me(there.cookie), null, 'the other ended');
  assert.equal((await signIn({ email: 'robin@studio.example', password: PASSWORD })).status, 401);
  assert.equal((await signIn({ email: 'robin@studio.example', password: NEW })).status, 200);
  assert.deepEqual(await change({ current: PASSWORD, password: 'and another passphrase' }), { status: 400, body: { error: PASSWORD_SAYS.current } }, 'the old one is no longer current');
});

test('wrong current passwords count with the email’s wrong sign-ins: refused, even right, until the window passes', async () => {
  setPassword(ROBIN, PASSWORD);
  const here = await signIn({ email: 'robin@studio.example', password: PASSWORD });
  const change = (current) => t.send({ cookie: here.cookie }, 'POST', '/api/me/password', { current, password: 'my own new passphrase' });
  assert.equal((await change('wrong guess number 1')).status, 400);
  assert.equal((await signIn({ email: 'robin@studio.example', password: 'wrong guess number 2' })).status, 401);
  assert.equal((await change('wrong guess number 3')).status, 400);
  const refused = await t.json(await change(PASSWORD));
  assert.deepEqual(refused, { status: 429, body: { error: PASSWORD_SAYS.tooMany } });
  clock += 61_000;
  assert.equal((await change(PASSWORD)).status, 200);
});

test('one who signs in otherwise has no password to change; a key, or another site, makes and changes none', async () => {
  const host = await t.person('Hana', 'admin', { email: 'hana@example.com' });
  assert.deepEqual(await t.ok(await t.call(host, '/api/me/password')), { has: false });
  const none = await t.json(await t.send(host, 'POST', '/api/me/password', { current: 'anything at all', password: 'my own new passphrase' }));
  assert.deepEqual(none, { status: 409, body: { error: PASSWORD_SAYS.none } });

  const { key } = await t.ok(await t.send(host, 'POST', '/api/me/keys', { label: 'Laptop' }), 201);
  const byKey = t.agent(key);
  for (const [method, path, body] of [
    ['GET', '/api/me/password'],
    ['POST', '/api/me/password', { current: 'anything at all', password: 'my own new passphrase' }],
    ['POST', '/api/people/passwords', KATE],
  ]) {
    assert.deepEqual(await t.json(await t.send(byKey, method, path, body)), { status: 403, body: { error: PASSWORD_SAYS.pageOnly } }, path);
  }
  assert.equal((await t.send(host, 'POST', '/api/people/passwords', KATE, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await t.send(host, 'POST', '/api/me/password', { current: 'x', password: 'my own new passphrase' }, { origin: null })).status, 403);
  assert.equal((await t.call(null, '/api/me/password')).status, 401);
});
