// A module (server/modules.js) on a running Tracker, over real HTTP against real Postgres: a stand-in that adds to
// /api/me, a call of its own, a key of its own kind on the agent's surface and a tool. The Tracker mounts its calls
// after its own and hands it what it started with; its key reads as the person it stands for, offered its verbs
// alone, and one it doesn't know is refused in its words; its tool is offered only where it says, after the tool it
// names. A Tracker with no module does as it always did.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { startTracker } from './harness.js';

const T = '/api/tracker';
const A = '/api/agent';
let kate = null;

const RING = {
  name: 'tracker_ring',
  ability: 'tracker.read',
  after: 'tracker_find',
  offered: (here) => here?.bell === true,
  description: 'Rings the bell.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
};
/** The stand-in: it says on /api/me whether it is set up, rings on a call of its own, and holds keys of its own (`pmb_`). */
const bell = {
  name: 'bell',
  readConfig: () => ({ value: { loud: true } }),
  me: ({ config }) => ({ bell: Boolean(config.modules?.bell) }),
  start: async ({ config }) => {
    config.modules.bell = { loud: true };
    return { rung: 0 };
  },
  mount: (app, { needs, own }) => {
    app.post('/api/bell', needs('tracker.read'), (req, res) => res.json({ rung: (own.rung += 1), by: req.person.name }));
  },
  surface: {
    claims: (authorization) => typeof authorization === 'string' && authorization.startsWith('Bearer pmb_'),
    caller: async (own, authorization) => (own && authorization === 'Bearer pmb_kate' ? kate : null),
    refused: 'That bell isn’t one of ours.',
    verbs: ['read'],
  },
  instructions: 'A bell rung is rung once.',
  tools: ({ api, said, refused, ok, words }) => [{ ...RING, async run() {
    const rang = await api('POST', '/api/bell');
    return ok(rang) ? said(`Rung ${rang.body.rung}.`) : refused(words(rang));
  } }],
};

let t;
let quiet;
before(async () => {
  t = await startTracker('modules', { modules: [bell], start: { bell: bell.start } });
  quiet = await startTracker('modules_quiet', { modules: [bell] });
});
after(async () => {
  await Promise.all([t.close(), quiet.close()]);
});
beforeEach(async () => {
  await Promise.all([t.reset(), quiet.reset()]);
});

const surface = (on, bearer, body) => fetch(`${on.base}${A}/surface`, { method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((res) => on.json(res));
async function tools(on, key, method, params) {
  const res = await fetch(`${on.base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await res.json()).result;
}

test('/api/me says what the module adds, and its call is mounted with what it started with', async () => {
  const dev = await t.person('Dev Lee', 'team');
  assert.equal((await t.ok(await t.call(null, '/api/me'))).bell, true);
  assert.equal((await quiet.ok(await quiet.call(null, '/api/me'))).bell, false, 'not started there');
  assert.deepEqual(await t.ok(await t.send(dev, 'POST', '/api/bell')), { rung: 1, by: 'Dev Lee' });
  assert.deepEqual(await t.ok(await t.send(dev, 'POST', '/api/bell')), { rung: 2, by: 'Dev Lee' });
  assert.equal((await t.send(null, 'POST', '/api/bell')).status, 401, 'behind the Tracker’s own gate');
  assert.equal((await t.send(dev, 'POST', '/api/no-such-call')).status, 404, 'the Tracker’s other calls as they were');
});

test('a key the module claims reads the surface as its person, offered the module’s verbs alone; one it doesn’t know is refused in its words', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  kate = await t.person('Kate Client', 'client');
  const goal = await t.ok(await t.send(ada, 'POST', `${T}/goals`, { name: 'Checkout' }), 201);
  await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Refund flow', goal: goal.id }), 201);
  await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'nw-12: retry the webhook', goal: goal.id, queue: { id: 'nw-12' }, doneCheck: 'npm test passes' }), 201);
  const described = await surface(t, 'pmb_kate', { op: 'describe' });
  assert.deepEqual(Object.keys(described.body.verbs), ['read']);
  const plan = (await surface(t, 'pmb_kate', { op: 'invoke', verb: 'read' })).body.output;
  assert.deepEqual(plan, await t.ok(await t.call(kate, T)), 'it reads exactly what its person reads: no queue for a client');
  assert.deepEqual(plan.tasks.map((x) => x.title), ['Refund flow']);
  assert.equal((await surface(t, 'pmb_kate', { op: 'invoke', verb: 'project' })).body.error.code, 'invalid', 'a verb it isn’t offered');
  assert.deepEqual(await surface(t, 'pmb_someone', { op: 'describe' }), { status: 401, body: { error: 'That bell isn’t one of ours.' } });
  assert.deepEqual(await surface(quiet, 'pmb_kate', { op: 'describe' }), { status: 401, body: { error: 'That bell isn’t one of ours.' } }, 'not started there: no key of its opens anything');
  const { key } = await t.ok(await t.send(ada, 'POST', `${T}/agent-key`), 201);
  assert.deepEqual(Object.keys((await surface(t, key, { op: 'describe' })).body.verbs), ['read', 'project', 'export', 'add', 'change', 'run', 'alert'], 'the agent’s key as before');
  assert.equal((await surface(t, `pmt_${'0'.repeat(64)}`, { op: 'describe' })).status, 401);
});

test('its tool is offered after the tool it names where the module says this Tracker has it, and runs as the key’s person', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const key = (await t.ok(await t.send(dev, 'POST', '/api/me/keys', { label: 'Claude Code' }), 201)).key;
  const names = (await tools(t, key, 'tools/list')).tools.map((x) => x.name);
  assert.deepEqual(names.slice(0, 5), ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_ring', 'tracker_item']);
  const { rung } = await t.ok(await t.send(dev, 'POST', '/api/bell'));
  assert.equal((await tools(t, key, 'tools/call', { name: 'tracker_ring', arguments: {} })).content[0].text, `Rung ${rung + 1}.`, 'its call, made with the key');
  const elsewhere = await quiet.person('Dev Lee', 'team');
  const theirs = (await quiet.ok(await quiet.send(elsewhere, 'POST', '/api/me/keys', { label: 'Claude Code' }), 201)).key;
  assert.equal((await tools(quiet, theirs, 'tools/list')).tools.some((x) => x.name === 'tracker_ring'), false, 'not offered where it isn’t set up');
  const told = (await tools(t, key, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} })).instructions;
  assert.match(told, /^The project’s Tracker: .+ tracker_next_task\. A bell rung is rung once\.$/, 'what every client is told at the start ends with what the module says');
});
