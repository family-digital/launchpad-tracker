// Every Tracker of ours (server/trackerLinks.js), as `/api/me` sends it: to the team and admins, at any email, on
// a project's Tracker and on the company's, this one marked. A client (whatever their email), no one signed in, an
// agent's key of any scope, a session's key and the collector's key are never sent it, nor told there is one. A
// Tracker given no list sends none.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { after, before, beforeEach, test } from 'node:test';
import { promisify } from 'node:util';

import { AGENT_SCOPES } from '../../server/people.js';
import { startTracker } from './harness.js';

const STAFF = ['studio.*', 'alder.example'];
/**
 * The list as TRACKER_LINKS gives it: the company's, this Tracker, and a client's elsewhere; each Tracker's id under
 * `key`, `id` or `contract`, its first name (the company's Tracker here is given the list as one written before).
 */
const list = (self, mode, key = 'id') => [
  { [key]: 'company', name: 'Example Studio (Portfolio, Velocity)', url: mode === 'company' ? self : 'https://tracker.example', client: false },
  { [key]: 'northwind', name: 'Northwind', url: mode === 'company' ? 'https://northwind.tracker.example' : self, client: true },
  { [key]: 'acme', name: 'Acme', url: 'https://acme.tracker.example', client: true },
];

let t;
let company;
let bare;
before(async () => {
  [t, company, bare] = await Promise.all([
    startTracker('links', { trackerLinks: (base) => list(base, 'project') }),
    startTracker('links_company', { mode: 'company', trackerLinks: (base) => list(base, 'company', 'contract') }),
    startTracker('links_bare', {}),
  ]);
});
after(() => Promise.all([t.close(), company.close(), bare.close()]));
beforeEach(() => Promise.all([t.reset(), company.reset(), bare.reset()]));

/** `/api/me` as `who` (a person, a key, or no one), with no Origin: what any caller reads. */
const me = async (on, who) => on.ok(await on.call(who, '/api/me', {}, { origin: null }));
/** A key made by its script (scripts/session-key.js, scripts/collector-key.js), as whoever runs the Tracker makes one: nothing on stdin. */
const run = (on, script, name) => {
  const child = promisify(execFile)(process.execPath, [`scripts/${script}`, '--name', name], { env: { ...process.env, DATABASE_URL: on.databaseUrl } });
  child.child.stdin.end('');
  return child;
};
const keyIn = (stdout, prefix) => {
  const key = new RegExp(`shown this once: (${prefix}_[0-9a-f]{64})`).exec(stdout)?.[1];
  assert.ok(key, stdout);
  return key;
};

test('staff on a project’s Tracker are sent every Tracker of ours in its order, this one marked', async () => {
  for (const [name, role, email] of [['Jo Park', 'team', 'jo@studio.example'], ['Rae', 'admin', 'rae@alder.example']]) {
    const answer = await me(t, await t.person(name, role, { email }));
    assert.ok(answer.person.abilities.includes('trackers.read'), name);
    assert.deepEqual(answer.trackers, [
      { id: 'company', name: 'Example Studio (Portfolio, Velocity)', url: 'https://tracker.example', client: false, current: false },
      { id: 'northwind', name: 'Northwind', url: t.base, client: true, current: true },
      { id: 'acme', name: 'Acme', url: 'https://acme.tracker.example', client: true, current: false },
    ], name);
  }
});

test('staff on the company’s Tracker, its front door, are sent the list, the company’s own marked; a list written with the id’s first name is answered so', async () => {
  const answer = await me(company, await company.person('Robin', 'admin', { email: 'robin@studio.example' }));
  assert.equal(answer.mode, 'company');
  assert.deepEqual(answer.trackers.map((l) => [l.contract, l.current]), [['company', true], ['northwind', false], ['acme', false]]);
  assert.deepEqual(Object.keys(answer.trackers[0]), ['contract', 'name', 'url', 'client', 'current']);
});

test('the team and admins are sent the list at any email; a client never is, whatever their email, nor anyone signed out', async () => {
  for (const [name, role, email] of [['Dev', 'team', 'dev@northwind.example'], ['Sam', 'admin', undefined]]) {
    const answer = await me(t, await t.person(name, role, { email }));
    assert.equal(answer.person.abilities.includes('trackers.read'), true, name);
    assert.ok(Array.isArray(answer.trackers), name);
  }
  for (const [name, role, email] of [['Kate', 'client', 'kate@northwind.example'], ['Kim', 'client', 'kim@studio.example']]) {
    const answer = await me(t, await t.person(name, role, { email }));
    assert.equal(answer.person.name, name);
    assert.equal(answer.person.abilities.includes('trackers.read'), false, name);
    assert.equal('trackers' in answer, false, `${name}: no list, not even an empty one`);
    assert.doesNotMatch(JSON.stringify(answer), /acme|tracker\.example/i, `${name}: no other Tracker named`);
  }
  const out = await me(t, null);
  assert.equal(out.person, null);
  assert.equal('trackers' in out, false);
});

test('an agent’s key, of every scope, is never sent the list', async () => {
  const admin = await t.person('Ada', 'admin', { email: 'ada@studio.example' });
  for (const scope of AGENT_SCOPES) {
    const { key } = await t.ok(await t.send(admin, 'POST', '/api/agents', { name: `Bot ${scope}`, scope }), 201);
    const answer = await me(t, { key });
    assert.equal(answer.person.role, 'agent', scope);
    assert.equal('trackers' in answer, false, scope);
  }
});

test('a session’s key and the collector’s key are never sent the list', async () => {
  const session = keyIn((await run(t, 'session-key.js', 'slack-reader')).stdout, 'pmp');
  const asSession = await me(t, { key: session });
  assert.equal(asSession.person.role, 'session');
  assert.equal('trackers' in asSession, false);
  const collector = keyIn((await run(t, 'collector-key.js', 'collector')).stdout, 'pmc');
  const asCollector = await me(t, { key: collector });
  assert.equal(asCollector.person.role, 'collector');
  assert.equal('trackers' in asCollector, false);
});

test('a staff person’s own key (their Claude Code) is them, and is sent what they are', async () => {
  const jo = await t.person('Jo Park', 'team', { email: 'jo@studio.example' });
  const { key } = await t.ok(await t.send(jo, 'POST', '/api/me/keys', { label: 'Laptop' }), 201);
  assert.equal((await me(t, { key })).trackers.length, 3);
  const kate = await t.person('Kate', 'client', { email: 'kate@northwind.example' });
  const { key: hers } = await t.ok(await t.send(kate, 'POST', '/api/me/keys', { label: 'Laptop' }), 201);
  assert.equal('trackers' in (await me(t, { key: hers })), false, 'a client’s key, never');
});

test('a Tracker given no list sends none, to staff or anyone', async () => {
  const answer = await me(bare, await bare.person('Jo Park', 'team', { email: 'jo@studio.example' }));
  assert.ok(answer.person.abilities.includes('trackers.read'));
  assert.equal('trackers' in answer, false);
});
