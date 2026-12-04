// Agents over real HTTP against real Postgres (docs/API.md, "Agents"): an admin adds one in People
// with a name and a scope, its key shown once and kept as its hash; the key acts as the agent, with
// its scope's abilities and no more, over https alone; its scope changes, its key is made again
// (the old stops) and it is removed (its key ends, its work stays). An agent with "Work the plan"
// owns tasks, is offered in the owner picker, gets the tasks given to it first, and its changes
// carry its name. No way in signs anyone in as an agent, and the company's Tracker has none.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { after, before, beforeEach, test } from 'node:test';

import { AGENTS_MAX, AGENT_SAYS } from '../../server/agents.js';
import { INVITE_SAYS } from '../../server/invites.js';
import { MODULES } from '../../server/modules.js';
import { abilityTables } from '../../server/people.js';
import { KEY_SAYS } from '../../server/personalKeys.js';
import { startTracker } from './harness.js';
import { oidcStandIn } from './stand-ins/oidc.mjs';
import { smtpStandIn } from './stand-ins/smtp.mjs';

const T = '/api/tracker';
const NOT_ALLOWED = 'Your role in this project doesn’t let you do that.';
const OURS = 'ours.example';
/** What this Tracker's modules add to who may do what (server/modules.js): none in a copy without modules. */
const named = (tables) => new Set([...Object.values(tables.roles), ...Object.values(tables.scopes)].flat());
const ADDED = new Set([...named(abilityTables(MODULES))].filter((x) => !named(abilityTables([])).has(x)));
let t;
let company;
let google;
let smtp;
before(async () => {
  google = await oidcStandIn({ clientId: 'tracker-client', clientSecret: 'tracker-secret' });
  smtp = await smtpStandIn();
  t = await startTracker('agents', {
    google: { issuer: google.url, clientId: 'tracker-client', clientSecret: 'tracker-secret', domains: [OURS], admins: [`ada@${OURS}`] },
    mail: { url: smtp.url, from: 'Tracker <tracker@ours.example>' },
  });
  company = await startTracker('agents_company', { mode: 'company' });
});
after(async () => {
  await Promise.all([t.close(), company.close()]);
  await Promise.all([google.close(), smtp.close()]);
});
beforeEach(async () => {
  await Promise.all([t.reset(), company.reset()]);
  smtp.messages.length = 0;
  google.user = null;
});

/** A call with an agent's key alone, as its program sends one: no cookie, no Origin. */
const as = (key, method, path, body, headers = {}) => t.call({ key }, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers }, { origin: null });
const read = async (key, path) => t.json(await as(key, 'GET', path));
const hash = (key) => createHash('sha256').update(key).digest('hex');
/** An agent added by `admin`: `{ agent, key }`. */
const addAgent = async (admin, name, scope) => t.ok(await t.send(admin, 'POST', '/api/agents', { name, scope }), 201);
const agentsOf = async (admin) => (await t.ok(await t.call(admin, '/api/agents'))).agents;

test('an admin adds an agent: its key is shown once and kept as its hash, and it acts as the agent with its scope', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const made = await addAgent(ada, '  Release   bot ', 'read');
  assert.match(made.key, /^pma_[0-9a-f]{64}$/);
  assert.deepEqual(
    { ...made.agent, id: typeof made.agent.id, createdAt: typeof made.agent.createdAt, key: { ...made.agent.key, createdAt: typeof made.agent.key.createdAt } },
    { id: 'string', name: 'Release bot', scope: 'read', abilities: ['tracker.read', 'queue.read'], createdAt: 'string', createdBy: { id: ada.id, name: 'Ada Admin' }, key: { last4: made.key.slice(-4), createdAt: 'string', lastUsedAt: null } },
  );
  const { rows } = await t.db.pool.query('SELECT key_hash, label FROM personal_keys WHERE person_id = $1', [made.agent.id]);
  assert.deepEqual(rows, [{ key_hash: hash(made.key), label: 'agent' }], 'only its SHA-256 is kept');

  // Listed, never with its key; its use stamped.
  const me = await t.ok(await as(made.key, 'GET', '/api/me'));
  assert.deepEqual(me.person, { id: made.agent.id, name: 'Release bot', role: 'agent', abilities: ['tracker.read', 'queue.read'] });
  const listed = await t.ok(await t.call(ada, '/api/agents'));
  assert.equal(listed.max, AGENTS_MAX);
  assert.deepEqual(listed.agents.map((a) => [a.id, a.scope]), [[made.agent.id, 'read']]);
  assert.match(listed.agents[0].key.lastUsedAt, /^\d{4}-/);
  assert.equal(JSON.stringify(listed).includes(made.key), false, 'the key is never answered again');
  // People lists it as what it is; its role isn't People's to change, nor its access.
  const person = (await t.ok(await t.call(ada, '/api/people'))).people.find((p) => p.id === made.agent.id);
  assert.deepEqual([person.role, person.via, person.invitedBy.id], ['agent', [], ada.id]);
  for (const [method, path, body] of [['PATCH', `/api/people/${made.agent.id}`, { role: 'team' }], ['DELETE', `/api/people/${made.agent.id}`], ['POST', `/api/people/${made.agent.id}/password`], ['POST', `/api/people/${made.agent.id}/link`]]) {
    assert.deepEqual(await t.json(await t.send(ada, method, path, body)), { status: 409, body: { error: INVITE_SAYS.machine } }, `${method} ${path}`);
  }
});

test('its scope changes what its key may do from its next call; a new key stops the old one; removing it ends its key and keeps its work', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The tables' }), 201);
  const { agent, key } = await addAgent(ada, 'Builder', 'read');
  const comment = (k) => as(k, 'POST', `${T}/comments`, { kind: 'tasks', id: task.id, body: 'On it.' });
  assert.deepEqual(await t.json(await comment(key)), { status: 403, body: { error: NOT_ALLOWED } });

  const changed = await t.ok(await t.send(ada, 'PATCH', `/api/agents/${agent.id}`, { scope: 'comment' }));
  assert.deepEqual([changed.scope, changed.abilities], ['comment', ['tracker.read', 'queue.read', 'comment.write']]);
  const said = await t.ok(await comment(key), 201);
  assert.equal(said.author, agent.id);
  const comments = await t.ok(await t.call(dev, `${T}/comments?kind=tasks&id=${task.id}`));
  assert.equal((await t.ok(await t.call(dev, T))).names[comments.comments[0].author], 'Builder', 'the comment carries its name');

  // A new key: shown once, the old one refused at once.
  const again = await t.ok(await t.send(ada, 'POST', `/api/agents/${agent.id}/key`), 201);
  assert.match(again.key, /^pma_[0-9a-f]{64}$/);
  assert.notEqual(again.key, key);
  assert.deepEqual([again.agent.key.last4, again.agent.key.lastUsedAt], [again.key.slice(-4), null]);
  assert.deepEqual(await read(key, T), { status: 401, body: { error: KEY_SAYS.agentRefused } });
  assert.equal((await read(again.key, T)).status, 200);
  assert.equal((await t.db.pool.query('SELECT count(*)::int AS n FROM personal_keys WHERE person_id = $1 AND revoked_at IS NULL', [agent.id])).rows[0].n, 1);

  // Removed: its key ends, it leaves the list and People, and what it did stays its, by name.
  assert.deepEqual(await t.ok(await t.send(ada, 'DELETE', `/api/agents/${agent.id}`)), { removed: true });
  assert.deepEqual(await read(again.key, T), { status: 401, body: { error: KEY_SAYS.agentRefused } });
  assert.deepEqual(await agentsOf(ada), []);
  assert.equal((await t.ok(await t.call(ada, '/api/people'))).people.some((p) => p.id === agent.id), false);
  assert.equal((await t.ok(await t.call(dev, T))).names[agent.id], 'Builder');
  for (const [method, path, body] of [['PATCH', `/api/agents/${agent.id}`, { scope: 'work' }], ['POST', `/api/agents/${agent.id}/key`], ['DELETE', `/api/agents/${agent.id}`]]) {
    assert.deepEqual(await t.json(await t.send(ada, method, path, body)), { status: 404, body: { error: AGENT_SAYS.gone } }, `${method} gone`);
  }
});

test('an agent is added, changed and removed by an admin on the page alone, with a name of its own and a scope, at most 20', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const kate = await t.person('Kate Client', 'client');
  for (const body of [{}, { name: '', scope: 'read' }, { name: 'x'.repeat(61), scope: 'read' }, { name: 'Bot\u0000', scope: 'read' }, { name: 7, scope: 'read' }]) {
    assert.deepEqual(await t.json(await t.send(ada, 'POST', '/api/agents', body)), { status: 400, body: { error: AGENT_SAYS.name } }, JSON.stringify(body));
  }
  for (const scope of [undefined, 'admin', 'everything', 'agent.key']) {
    assert.deepEqual(await t.json(await t.send(ada, 'POST', '/api/agents', { name: 'Bot', scope })), { status: 400, body: { error: AGENT_SAYS.scope } }, String(scope));
  }
  assert.deepEqual(await t.json(await t.send(ada, 'POST', '/api/agents', { name: 'Bot', scope: 'read', role: 'admin' })), { status: 400, body: { error: AGENT_SAYS.only } });
  assert.deepEqual(await t.json(await t.send(ada, 'POST', '/api/agents', [])), { status: 400, body: { error: AGENT_SAYS.only } });
  // A name someone here has, said any way, is refused: a task's `session` is its taker's name.
  assert.deepEqual(await t.json(await t.send(ada, 'POST', '/api/agents', { name: 'dev LEE', scope: 'work' })), { status: 409, body: { error: AGENT_SAYS.nameTaken('dev LEE') } });
  const { agent } = await addAgent(ada, 'Bot', 'read');
  assert.equal((await t.send(ada, 'POST', '/api/agents', { name: 'BOT', scope: 'read' })).status, 409);
  for (const body of [{ scope: 'admin' }, {}]) assert.deepEqual(await t.json(await t.send(ada, 'PATCH', `/api/agents/${agent.id}`, body)), { status: 400, body: { error: AGENT_SAYS.scope } });
  assert.deepEqual(await t.json(await t.send(ada, 'PATCH', `/api/agents/${agent.id}`, { scope: 'work', name: 'Renamed' })), { status: 400, body: { error: AGENT_SAYS.onlyScope } });
  assert.deepEqual(await t.json(await t.send(ada, 'PATCH', `/api/agents/${agent.id}`, [])), { status: 400, body: { error: AGENT_SAYS.onlyScope } });
  assert.deepEqual(await t.json(await t.send(ada, 'PATCH', `/api/agents/${dev.id}`, { scope: 'work' })), { status: 404, body: { error: AGENT_SAYS.gone } }, 'a person is no agent');

  // The team, a client, no one signed in, an admin's own key and the agent's: none of them manage agents.
  for (const who of [dev, kate]) assert.deepEqual(await t.json(await t.call(who, '/api/agents')), { status: 403, body: { error: NOT_ALLOWED } });
  assert.equal((await t.call(null, '/api/agents')).status, 401);
  const adaKey = (await t.ok(await t.send(ada, 'POST', '/api/me/keys', { label: 'Laptop' }), 201)).key;
  assert.deepEqual(await t.json(await as(adaKey, 'POST', '/api/agents', { name: 'From a key', scope: 'work' })), { status: 403, body: { error: AGENT_SAYS.pageOnly } });
  assert.deepEqual(await t.json(await t.send(ada, 'POST', '/api/agents', { name: 'Other site', scope: 'read' }, { origin: 'https://evil.example' })), { status: 403, body: { error: 'That change didn’t come from the Tracker’s own pages, so it wasn’t made.' } });

  // At most 20 live agents; removing one makes room.
  for (let i = 1; i < AGENTS_MAX; i += 1) await addAgent(ada, `Bot ${i}`, 'read');
  assert.deepEqual(await t.json(await t.send(ada, 'POST', '/api/agents', { name: 'One more', scope: 'read' })), { status: 409, body: { error: AGENT_SAYS.tooMany } });
  await t.ok(await t.send(ada, 'DELETE', `/api/agents/${agent.id}`));
  await addAgent(ada, 'One more', 'read');
  // A removed agent's name is free again.
  await t.ok(await t.send(ada, 'DELETE', `/api/agents/${(await agentsOf(ada)).find((a) => a.name === 'One more').id}`));
  await addAgent(ada, 'Bot', 'comment');
});

test('each scope reaches what it allows and no more: never keys, People, the weekday agent’s calls, an admin’s calls or engineering', async () => {
  const ada = await t.person('Ada Admin', 'admin', { email: `ada@${OURS}` });
  const dev = await t.person('Dev Lee', 'team');
  const goal = await t.ok(await t.send(dev, 'POST', `${T}/goals`, { name: 'Content pipeline' }), 201);
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The tables', goal: goal.id, doneCheck: 'make check passes' }), 201);
  const keys = {};
  for (const scope of ['read', 'comment', 'work']) keys[scope] = (await addAgent(ada, `Agent ${scope}`, scope)).key;
  const status = async (key, method, path, body) => (await as(key, method, path, body)).status;

  const reads = [['GET', T], ['GET', '/api/project'], ['GET', '/api/alerts'], ['GET', `${T}/comments?kind=tasks&id=${task.id}`], ['GET', `${T}/changes?kind=tasks&id=${task.id}`]];
  const comments = [['POST', `${T}/comments`, { kind: 'tasks', id: task.id, body: 'Seen.' }]];
  const writes = [['POST', `${T}/tasks`, { title: 'Found while building' }], ['GET', `${T}/next`], ['PATCH', `${T}/goals/${goal.id}`, { ifVersion: 1, note: 'Noted' }]];
  const allowed = { read: reads, comment: [...reads, ...comments], work: [...reads, ...comments, ...writes] };
  for (const [scope, key] of Object.entries(keys)) {
    for (const [method, path, body] of [...reads, ...comments, ...writes]) {
      const may = allowed[scope].some(([m, p]) => m === method && p === path);
      const got = await status(key, method, path, body);
      assert.equal(may ? got < 300 : got === 403, true, `${scope}: ${method} ${path} answered ${got}`);
    }
    // What no agent reaches, whatever its scope.
    for (const [method, path, body, code] of [
      ['GET', '/api/me/keys', undefined, 403],
      ['POST', '/api/me/keys', { label: 'More' }, 403],
      ['GET', '/api/people', undefined, 403],
      ['POST', '/api/people/invites', { email: 'x@ours.example', name: 'X', role: 'admin' }, 403],
      ['GET', '/api/agents', undefined, 403],
      ['POST', '/api/agents', { name: 'Child', scope: 'work' }, 403],
      ['PUT', '/api/project', { ifVersion: 0, name: 'Taken' }, 403],
      ['GET', `${T}/agent-key`, undefined, 403],
      ['POST', `${T}/import`, {}, 403],
      ['GET', '/api/eng/summary', undefined, 403],
      ['POST', '/api/eng/batch', {}, 403],
      ['GET', '/api/me/password', undefined, 403],
      ['GET', '/api/agent/tracker', undefined, 401],
    ]) {
      assert.equal(await status(key, method, path, body), code, `${scope}: ${method} ${path}`);
    }
    const me = await t.ok(await as(key, 'GET', '/api/me'));
    assert.deepEqual(
      me.person.abilities.filter((x) => !ADDED.has(x)),
      { read: ['tracker.read', 'queue.read'], comment: ['tracker.read', 'queue.read', 'comment.write'], work: ['tracker.read', 'queue.read', 'comment.write', 'item.write', 'task.own'] }[scope],
      'the pages read the same abilities, and what a module adds',
    );
  }
});

test('an agent that works the plan is in the owner picker, is given a task, takes it first, finishes it, and its changes carry its name', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const reader = await addAgent(ada, 'Reader', 'read');
  const { agent, key } = await addAgent(ada, 'Builder', 'work');
  const first = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'First in the plan', doneCheck: 'x' }), 201);
  const given = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Given to the agent', doneCheck: 'npm test passes' }), 201);

  // The picker offers who may own a task: the team, and an agent that works the plan, not one that reads.
  const team = (await t.ok(await t.call(dev, T))).team.map((p) => p.name);
  assert.deepEqual(team, ['Ada Admin', 'Builder', 'Dev Lee']);
  assert.equal((await t.json(await t.send(dev, 'PATCH', `${T}/tasks/${first.id}`, { ifVersion: 1, owner: reader.agent.id }))).status, 400, 'one that only reads owns nothing');

  // Assigned from the picker's call: the next task it is answered is the one given to it.
  assert.equal((await t.ok(await as(key, 'GET', `${T}/next`))).task.id, first.id, 'with nothing given, the plan’s first');
  const assigned = await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${given.id}`, { ifVersion: 1, owner: agent.id }));
  assert.deepEqual([assigned.owner, assigned.assignedBy], [agent.id, dev.id]);
  assert.equal((await t.ok(await as(key, 'GET', `${T}/next`))).task.id, given.id, 'what is given to it comes first');
  assert.equal((await t.ok(await t.call(dev, `${T}/next`))).task.id, first.id, 'for anyone else, the plan’s order as before');

  const taken = await t.ok(await as(key, 'POST', `${T}/tasks/${given.id}/take`));
  assert.deepEqual([taken.status, taken.session, taken.owner, taken.updatedBy], ['doing', 'Builder', agent.id, agent.id]);
  const done = await t.ok(await as(key, 'POST', `${T}/tasks/${given.id}/finish`, { result: 'All 12 pass', status: 'qa' }));
  assert.deepEqual([done.status, done.result], ['qa', 'All 12 pass']);
  const changes = (await t.ok(await t.call(dev, `${T}/changes?kind=tasks&id=${given.id}`))).changes;
  assert.deepEqual(changes.map((c) => [c.byName, c.setBy]), [['Dev Lee', 'person'], ['Builder', 'person'], ['Builder', 'person']], 'its changes carry its name, as a session’s do');
  const added = await t.ok(await as(key, 'POST', `${T}/tasks`, { title: 'Found while building' }), 201);
  assert.deepEqual([added.createdBy, added.proposed], [agent.id, false]);
});

test('an agent’s key is taken over https alone, is its agent’s alone, and opens nothing as another kind of key', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const { agent, key } = await addAgent(ada, 'Builder', 'work');
  assert.deepEqual(await t.json(await as(key, 'GET', T, undefined, { 'X-Forwarded-Proto': 'http' })), { status: 403, body: { error: KEY_SAYS.agentPlainHttp } });
  assert.equal((await as(key, 'GET', T, undefined, { 'X-Forwarded-Proto': 'https' })).status, 200);
  // A person's own key over plain http still works, as before.
  const devKey = (await t.ok(await t.send(dev, 'POST', '/api/me/keys', { label: 'Laptop' }), 201)).key;
  assert.equal((await as(devKey, 'GET', T, undefined, { 'X-Forwarded-Proto': 'http' })).status, 200);

  assert.deepEqual(await read(`pma_${'0'.repeat(64)}`, T), { status: 401, body: { error: KEY_SAYS.agentRefused } });
  assert.deepEqual(await read('pma_short', T), { status: 401, body: { error: KEY_SAYS.agentRefused } });
  // A key of one kind kept for a person of another opens nothing: a personal key of an agent's, an agent's key of a person's.
  const personalOfAgent = `pmp_${randomBytes(32).toString('hex')}`;
  const agentsOfPerson = `pma_${randomBytes(32).toString('hex')}`;
  await t.db.pool.query("INSERT INTO personal_keys (id, person_id, key_hash, last4, label) VALUES ('k1', $1, $2, 'x', 'x'), ('k2', $3, $4, 'y', 'y')", [agent.id, hash(personalOfAgent), dev.id, hash(agentsOfPerson)]);
  assert.deepEqual(await read(personalOfAgent, T), { status: 401, body: { error: KEY_SAYS.refused } });
  assert.deepEqual(await read(agentsOfPerson, T), { status: 401, body: { error: KEY_SAYS.agentRefused } });
  // A cookie beside its key is never read.
  const both = await t.call({ key, cookie: ada.cookie }, '/api/agents', {}, { origin: null });
  assert.equal(both.status, 403, 'not the admin whose cookie rode along');
});

test('no way in signs anyone in as an agent: not the host’s link, an invite, a change of role, Google, an emailed link or a password', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const { agent } = await addAgent(ada, 'Builder', 'work');
  const before = (await t.db.pool.query('SELECT * FROM people WHERE id = $1', [agent.id])).rows[0];

  // The role itself, asked for by name.
  const link = await t.open(t.link({ sub: 'host-bot', name: 'Bot', role: 'agent' }));
  assert.deepEqual([link.status, link.location, link.cookie], [303, '/sign-in-failed', null]);
  assert.equal((await t.send(ada, 'POST', '/api/people/invites', { email: 'bot@client.example', name: 'Bot', role: 'agent' })).status, 400);
  assert.equal((await t.send(ada, 'POST', '/api/people/passwords', { email: 'bot@client.example', name: 'Bot', role: 'agent' })).status, 400);
  assert.equal((await t.send(ada, 'PATCH', `/api/people/${dev.id}`, { role: 'agent' })).status, 400);
  await assert.rejects(
    promisify(execFile)(process.execPath, ['scripts/set-password.js', '--email', 'bot@client.example', '--name', 'Bot', '--role', 'agent'], { env: { ...process.env, DATABASE_URL: t.databaseUrl } }),
    (err) => err.stderr.includes('usage: node scripts/set-password.js'),
  );

  // The agent itself, reached by a login or an email bad data gave it: each way in refuses, and keeps nothing.
  const email = `bot@${OURS}`;
  await t.db.pool.query('UPDATE people SET email = $2 WHERE id = $1', [agent.id, email]);
  await t.db.pool.query("INSERT INTO logins (source, subject, person_id) VALUES ('host', 'host-builder', $1), ('google', 'g-bot', $1), ('email', $2, $1)", [agent.id, email]);
  const host = await t.open(t.link({ sub: 'host-builder', name: 'Builder', role: 'admin' }));
  assert.deepEqual([host.location, host.cookie], ['/sign-in-failed', null], 'the host’s link');
  const byEmail = await t.open(t.link({ sub: 'host-new', name: 'Someone', role: 'team', email }));
  assert.deepEqual([byEmail.location, byEmail.cookie], ['/sign-in-failed', null], 'the host’s link, by the agent’s email');
  assert.equal(await viaGoogle({ sub: 'g-bot', email, name: 'Bot', hd: OURS }), '/sign-in-failed', 'Google, by its login');
  assert.equal(await viaGoogle({ sub: 'g-other', email, name: 'Bot', hd: OURS }), '/sign-in-failed', 'Google, by its email');
  const token = randomBytes(32).toString('hex');
  await t.db.pool.query("INSERT INTO email_links (token_hash, person_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')", [hash(token), agent.id]);
  assert.equal((await t.send(null, 'POST', '/api/sign-in/email/open', { token })).status, 400, 'an emailed link');
  const { hashPassword } = await import('../../server/passwords.js');
  await t.db.pool.query("INSERT INTO logins (source, subject, person_id, password_hash) VALUES ('password', $1, $2, $3)", [email, agent.id, await hashPassword('a long enough password')]);
  assert.equal((await t.send(null, 'POST', '/api/sign-in/password', { email, password: 'a long enough password' })).status, 401, 'a password');

  const now = (await t.db.pool.query('SELECT * FROM people WHERE id = $1', [agent.id])).rows[0];
  assert.deepEqual({ ...now, email: before.email }, before, 'its role, scope and name are as they were');
  assert.equal((await t.db.pool.query('SELECT count(*)::int AS n FROM sessions WHERE person_id = $1', [agent.id])).rows[0].n, 0, 'it has no session');
});

test('the company’s Tracker has no agents: none is offered, made or let in', async () => {
  const ada = await company.person('Ada Admin', 'admin', { email: `ada@${OURS}` });
  const me = await company.ok(await company.call(ada, '/api/me'));
  assert.equal(me.person.abilities.includes('agents.manage'), false, 'the pages offer none');
  assert.equal(me.person.abilities.includes('people.invite'), true);
  for (const [method, path, body] of [['GET', '/api/agents'], ['POST', '/api/agents', { name: 'Bot', scope: 'read' }], ['PATCH', '/api/agents/x', { scope: 'work' }], ['POST', '/api/agents/x/key'], ['DELETE', '/api/agents/x']]) {
    assert.deepEqual(await company.json(await company.send(ada, method, path, body)), { status: 403, body: { error: AGENT_SAYS.company } }, `${method} ${path}`);
  }
  // An agent the data holds anyway is let in nowhere.
  const key = `pma_${randomBytes(32).toString('hex')}`;
  await company.db.pool.query("INSERT INTO people (id, name, role, agent_scope) VALUES ('a-bot', 'Bot', 'agent', 'work')");
  await company.db.pool.query("INSERT INTO personal_keys (id, person_id, key_hash, last4, label) VALUES ('k-bot', 'a-bot', $1, 'x', 'agent')", [hash(key)]);
  assert.deepEqual(await company.json(await company.call({ key }, '/api/me', {}, { origin: null })), { status: 403, body: { error: KEY_SAYS.agentCompany } });
});

/** Google's sign-in as a browser goes through it, as `user`: where it lands. */
async function viaGoogle(user) {
  google.user = user;
  const start = await fetch(`${t.base}/sign-in/google?next=/`, { redirect: 'manual' });
  const flow = start.headers.getSetCookie().find((c) => c.startsWith('pm_google='))?.split(';')[0];
  const granted = await fetch(new URL(start.headers.get('location')), { redirect: 'manual' });
  const back = await fetch(granted.headers.get('location'), { redirect: 'manual', headers: { Cookie: flow } });
  return back.headers.get('location');
}
