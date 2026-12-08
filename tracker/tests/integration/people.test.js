// Signing in from the host app, sessions, who may change what, the project's
// settings, and how the pages and calls are served, over real HTTP against
// real Postgres. The token's own checks are `tests/sign-in.test.js`'s.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import { signInLink } from '../../host/sign-in-link.mjs';
import { ROLE_ABILITIES } from '../../server/people.js';
import { startTracker } from './harness.js';

let t;
let internal;
const GUIDE = 'https://onboarding.example.com/guide-tracker.html';
before(async () => {
  t = await startTracker('people', { modules: [] });
  // An internal Tracker: its host is only the project's home, our staff are ours.example's, and its sign-in pages show the team guide too.
  internal = await startTracker('people_internal', { hostSignsIn: false, help: { url: GUIDE, onSignIn: true } });
});
after(() => Promise.all([t.close(), internal.close()]));
beforeEach(() => Promise.all([t.reset(), internal.reset()]));

const peopleCount = async () => (await t.db.pool.query('SELECT count(*)::int AS n FROM people')).rows[0].n;
const me = async (cookie) => (await t.ok(await t.call(cookie ? { cookie } : null, '/api/me'))).person;

test('the host’s link signs a person in: a session cookie a script can’t read, then where the link said to land', async () => {
  const signed = await t.open(t.link({ sub: 'host-42', name: 'Ari', role: 'team', next: '/week' }));
  assert.deepEqual([signed.status, signed.location], [303, '/week']);
  assert.match(signed.setCookie, /^pm_session=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200$/, 'no Secure over plain HTTP');
  const person = await me(signed.cookie);
  assert.deepEqual({ ...person, id: typeof person.id }, { id: 'string', name: 'Ari', role: 'team', abilities: [...ROLE_ABILITIES.team, 'eng.read', 'help.read', 'trackers.read'] });
  assert.deepEqual((await t.ok(await t.call(null, '/api/me'))), { person: null, host: { name: 'Meridian', url: 'https://app.example.com/office', signsIn: true, google: false, email: false, password: true }, mode: 'project', localOnly: false, help: null }, 'a Tracker with no module: nothing of one');
});

test('the team guide is answered to the team and admins, at any email, by session or by key; never a client; signed out only where no client signs in; and whether the host signs people in', async () => {
  const meOn = async (on, who) => on.ok(await on.call(who, '/api/me'));
  const sam = await internal.person('Sam Staff', 'team', { email: 'sam@ours.example' });
  const ada = await internal.person('Ada Admin', 'admin', { email: 'ada@ours.example' });
  const kate = await internal.person('Kate Client', 'client', { email: 'kate@ours.example' });
  const dev = await internal.person('Dev Lee', 'team', { email: 'dev@client.example' });
  assert.equal((await meOn(internal, sam)).help, GUIDE);
  assert.equal((await meOn(internal, ada)).help, GUIDE);
  assert.ok((await meOn(internal, sam)).person.abilities.includes('help.read'));
  assert.equal((await meOn(internal, kate)).help, null, 'a client, whatever their email');
  assert.equal((await meOn(internal, dev)).help, GUIDE, 'the team, at any email');
  const samKey = (await internal.ok(await internal.send(sam, 'POST', '/api/me/keys', { label: 'Laptop' }), 201)).key;
  assert.equal((await meOn(internal, { key: samKey })).help, GUIDE, 'staff’s own key, as they are');
  const signedOut = await meOn(internal, null);
  assert.deepEqual([signedOut.help, signedOut.host.signsIn], [GUIDE, false], 'this Tracker’s sign-in pages show it: no client signs in here');

  // A client's Tracker, as our overlays run one: the guide for staff signed in, never on its sign-in pages, and the
  // host's link the way back; with HELP_URL=off, no link for anyone.
  internal.config.help = { url: GUIDE, onSignIn: false };
  internal.config.hostSignsIn = true;
  try {
    const out = await meOn(internal, null);
    assert.deepEqual([out.help, out.host.signsIn], [null, true]);
    assert.equal((await meOn(internal, sam)).help, GUIDE);
    internal.config.help = null;
    assert.equal((await meOn(internal, sam)).help, null);
  } finally {
    internal.config.help = { url: GUIDE, onSignIn: true };
    internal.config.hostSignsIn = false;
  }
  const rae = await t.person('Rae', 'team', { email: 'rae@mail.example' });
  assert.equal((await meOn(t, rae)).help, null, 'a Tracker given no guide sends none');
});

test('a link opens once: a second use, from anywhere, lands on the failed page with no session', async () => {
  const href = t.link({ sub: 'host-42', name: 'Ari', role: 'team' });
  assert.equal((await t.open(href)).status, 303);
  const again = await t.open(href);
  assert.deepEqual([again.status, again.location, again.cookie], [303, '/sign-in-failed', null]);
});

test('every link that fails a check lands on the same page and makes no one', async () => {
  const stranger = generateKeyPairSync('ed25519');
  const bad = [
    `${t.base}/sign-in`,
    `${t.base}/sign-in?token=garbage`,
    signInLink({ appUrl: t.base, privateKey: stranger.privateKey, sub: 'x', name: 'Mallory', role: 'admin' }),
    t.link({ sub: 'x', name: 'Old', role: 'team', now: Date.now() - 120_000 }),
    signInLink({ appUrl: 'https://tracker.other.example', privateKey: t.host.privateKey, sub: 'x', name: 'Elsewhere', role: 'team' }).replace('https://tracker.other.example', t.base),
    t.link({ sub: 'x', name: 'Owner', role: 'owner' }),
  ];
  for (const href of bad) {
    const opened = await t.open(href);
    assert.deepEqual([opened.status, opened.location, opened.cookie], [303, '/sign-in-failed', null], href.slice(0, 60));
  }
  assert.equal(await peopleCount(), 0);
});

test('the host says who a person is on every sign-in: the same person, their name and role changed, and every session follows', async () => {
  const first = await t.open(t.link({ sub: 'host-42', name: 'Ari', role: 'team' }));
  const task = await t.ok(await t.send({ cookie: first.cookie }, 'POST', '/api/tracker/tasks', { title: 'Mine' }), 201);
  const second = await t.open(t.link({ sub: 'host-42', name: 'Ari K', role: 'client' }));
  const now = await me(second.cookie);
  assert.deepEqual([now.name, now.role, now.id], ['Ari K', 'client', task.createdBy], 'one person, by the host’s id');
  assert.equal(await peopleCount(), 1);
  assert.equal((await t.send({ cookie: first.cookie }, 'POST', '/api/tracker/tasks', { title: 'More' })).status, 403, 'the older session is a client’s now too');
});

test('a link lands only on a path of the Tracker’s own', async () => {
  for (const [next, landed] of [['/scope?goal=g-1', '/scope?goal=g-1'], ['//evil.example/x', '/'], ['https://evil.example', '/']]) {
    assert.equal((await t.open(t.link({ sub: 'host-1', name: 'A', role: 'client', next }))).location, landed, next);
  }
});

test('signing in again in the same browser ends its session before; signing out ends it and clears the cookie', async () => {
  const one = await t.open(t.link({ sub: 'host-1', name: 'Ada', role: 'admin' }));
  const two = await t.open(t.link({ sub: 'host-2', name: 'Kate', role: 'client' }), one.cookie);
  assert.equal(await me(one.cookie), null, 'one browser, one person');
  assert.equal((await me(two.cookie)).name, 'Kate');
  const out = await t.send({ cookie: two.cookie }, 'POST', '/api/sign-out');
  assert.deepEqual(await out.json(), { signedOut: true });
  assert.match(out.headers.get('set-cookie'), /^pm_session=; .*Max-Age=0/);
  assert.equal(await me(two.cookie), null);
  assert.equal((await t.call({ cookie: two.cookie }, '/api/tracker')).status, 401);
});

test('a session ends when it expires', async () => {
  const kate = await t.person('Kate', 'client');
  assert.equal((await t.call(kate, '/api/tracker')).status, 200);
  await t.db.pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
  assert.deepEqual(await t.json(await t.call(kate, '/api/tracker')), { status: 401, body: { error: 'You’re signed out. Open the Tracker again from the app you came from.' } });
});

test('a change made with a session must come from the Tracker’s own pages; a read needs no Origin', async () => {
  const dev = await t.person('Dev', 'team');
  const crossSite = { status: 403, body: { error: 'That change didn’t come from the Tracker’s own pages, so it wasn’t made.' } };
  assert.deepEqual(await t.json(await t.send(dev, 'POST', '/api/tracker/tasks', { title: 'x' }, { origin: null })), crossSite);
  assert.deepEqual(await t.json(await t.send(dev, 'POST', '/api/tracker/tasks', { title: 'x' }, { origin: 'https://evil.example' })), crossSite);
  assert.deepEqual(await t.json(await t.send(dev, 'POST', '/api/sign-out', undefined, { origin: 'https://evil.example' })), crossSite, 'no signing someone out from elsewhere');
  assert.equal((await t.call(dev, '/api/tracker', {}, { origin: null })).status, 200);
  assert.equal((await t.ok(await t.call(dev, '/api/tracker'))).tasks.length, 0);
});

test('the project’s settings: defaults before the first save, anyone’s to read, an admin’s to change from the version read', async () => {
  const ada = await t.person('Ada', 'admin');
  const kate = await t.person('Kate', 'client');
  const blank = await t.ok(await t.call(kate, '/api/project'));
  assert.deepEqual([blank.name, blank.version, blank.targets, blank.start], ['The project', 0, [], null]);
  const settings = {
    name: 'Meridian', summary: 'The road to launch.', client: 'Meridian', planOwner: 'Sam', start: '2026-10-19', paceFrom: '2026-11-16',
    holds: [{ from: '2026-12-21', to: '2027-01-03', label: 'Holidays' }],
    targets: [{ date: '2027-01-22', label: 'Launch', short: 'Launch', major: true }, { date: '2026-12-01', label: 'First school', short: 'Dec 1', major: true }],
  };
  const saved = await t.ok(await t.send(ada, 'PUT', '/api/project', { ...settings, ifVersion: 0 }));
  assert.deepEqual([saved.version, saved.updatedBy, saved.targets.map((x) => x.short)], [1, ada.id, ['Dec 1', 'Launch']]);
  assert.deepEqual(Object.keys(saved), ['name', 'summary', 'client', 'planOwner', 'start', 'paceFrom', 'holds', 'targets', 'version', 'updatedAt', 'updatedBy']);
  assert.deepEqual(await t.json(await t.send(ada, 'PUT', '/api/project', { ...settings, peals: [], ifVersion: 1 })), { status: 400, body: { error: 'peals isn’t one of the project’s settings.' } }, 'a setting only a module adds');
  assert.deepEqual(await t.ok(await t.call(kate, '/api/project')), saved);
  const stale = await t.json(await t.send(ada, 'PUT', '/api/project', { ...settings, name: 'Other', ifVersion: 0 }));
  assert.deepEqual([stale.status, stale.body.error, stale.body.project], [409, 'Someone changed the project’s settings since you opened them.', saved]);
  assert.deepEqual(await t.json(await t.send(ada, 'PUT', '/api/project', { ...settings, start: '2026-10-20', ifVersion: 1 })), { status: 400, body: { error: 'Week 1 starts on a Monday: pick the Monday of the first week.' } });
  assert.equal((await t.ok(await t.send(ada, 'PUT', '/api/project', { ...saved, name: 'Meridian 2', ifVersion: 1 }))).version, 2, 'the answer, sent back, saves');
});

test('the project’s words: left out until set, anyone’s to read, kept by a save that sends them, checked', async () => {
  const ada = await t.person('Ada', 'admin');
  const kate = await t.person('Kate', 'client');
  const now = await t.ok(await t.call(ada, '/api/project'));
  const plain = await t.ok(await t.send(ada, 'PUT', '/api/project', { name: now.name, ifVersion: now.version }));
  assert.equal('words' in plain, false, 'a project that sets no words answers as it always has');
  const words = { client: 'guest' };
  const set = await t.ok(await t.send(ada, 'PUT', '/api/project', { ...plain, words: { client: ' guest ' }, ifVersion: plain.version }));
  assert.deepEqual(set.words, words);
  assert.deepEqual((await t.ok(await t.call(kate, '/api/project'))).words, words, 'a client reads them, as the pages do');
  const kept = await t.ok(await t.send(ada, 'PUT', '/api/project', { ...set, summary: 'Still ours.', ifVersion: set.version }));
  assert.deepEqual(kept.words, words, 'the answer, sent back, keeps them');
  const cleared = await t.ok(await t.send(ada, 'PUT', '/api/project', { ...kept, words: { client: '' }, ifVersion: kept.version }));
  assert.equal('words' in cleared, false, 'empty is none set');
  for (const [bad, error] of [
    [{ client: 'guest', other: 'x' }, 'other isn’t one of the words: client is.'],
    [{ client: '1st' }, 'words.client is a word or a few, letters first, up to 30 characters.'],
    [{ client: 5 }, 'words.client is a word or a few, letters first, up to 30 characters.'],
    [{ client: 'a'.repeat(31) }, 'words.client is a word or a few, letters first, up to 30 characters.'],
    [{ bell: 'chime' }, 'bell isn’t one of the words: client is.'],
    ['guest', 'words is an object: { client }, each a word or a few.'],
  ]) {
    assert.deepEqual(await t.json(await t.send(ada, 'PUT', '/api/project', { ...cleared, words: bad, ifVersion: cleared.version })), { status: 400, body: { error } }, JSON.stringify(bad));
  }
  assert.equal((await t.json(await t.send(kate, 'PUT', '/api/project', { ...cleared, words, ifVersion: cleared.version }))).status, 403, 'an admin’s to change');
});

test('with no host app, /api/me names none and a signed link opens nothing: people sign in on the Tracker’s own page', async () => {
  const plain = await startTracker('people_hostless', { hostless: true });
  try {
    const out = await plain.ok(await plain.call(null, '/api/me'));
    assert.deepEqual([out.person, out.host.name, out.host.url, out.host.signsIn, out.host.password], [null, null, null, false, true]);
    const opened = await plain.open(plain.link({ sub: 'ext-1', name: 'Nia', role: 'admin' }));
    assert.deepEqual([opened.status, opened.location, opened.cookie], [303, '/sign-in-failed', null], 'no host key, so no link is a host’s');
  } finally {
    await plain.close();
  }
});

test('health, an unknown call, and a body too big are answered in words', async () => {
  assert.deepEqual(await t.ok(await t.call(null, '/healthz')), { ok: true });
  assert.deepEqual(await t.json(await t.call(null, '/api/nothing')), { status: 404, body: { error: 'There’s no such call.' } });
  const dev = await t.person('Dev', 'team');
  assert.deepEqual(await t.json(await t.send(dev, 'POST', '/api/tracker/tasks', { title: 'x', what: 'y'.repeat(120_000) })), { status: 413, body: { error: 'That’s too big to send at once.' } });
});

test('every address but a call’s is the pages’ one page, never cached; its hashed assets are cached for good', async () => {
  const notBuilt = await t.call(null, '/week');
  assert.deepEqual([notBuilt.status, await notBuilt.text()], [404, 'The pages aren’t built: run npm run build.']);
  await mkdir(join(t.config.webDir, 'assets'), { recursive: true });
  await writeFile(join(t.config.webDir, 'index.html'), '<!doctype html><title>Tracker</title>');
  await writeFile(join(t.config.webDir, 'assets', 'app-abc123.js'), 'console.log(1)');
  for (const path of ['/', '/week', '/scope?goal=g-1', '/sign-in-failed']) {
    const page = await t.call(null, path);
    assert.deepEqual([page.status, page.headers.get('cache-control'), await page.text()], [200, 'no-cache', '<!doctype html><title>Tracker</title>'], path);
  }
  const asset = await t.call(null, '/assets/app-abc123.js');
  assert.deepEqual([asset.status, asset.headers.get('cache-control')], [200, 'public, max-age=31536000, immutable']);
  assert.equal((await t.call(null, '/assets/gone.js')).status, 404, 'a missing asset is no page');
});

test('every answer forbids framing, loading from elsewhere and sending the address onward; calls and sign-ins are never cached', async () => {
  for (const path of ['/', '/api/me', '/sign-in']) {
    const res = await t.call(null, path);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'; script-src 'self';.*frame-ancestors 'none'/, path);
    assert.deepEqual(['referrer-policy', 'x-content-type-options', 'x-frame-options'].map((h) => res.headers.get(h)), ['no-referrer', 'nosniff', 'DENY'], path);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('strict-transport-security'), null, 'no HSTS over plain HTTP');
  }
  assert.equal((await t.call(null, '/api/me')).headers.get('cache-control'), 'no-store');
  assert.equal((await t.call(null, '/sign-in')).headers.get('cache-control'), 'no-store');
});
