// An agent key that reads as a client does,
// over real HTTP against real Postgres. An agent of the
// `client` scope holds `tracker.read` alone, so every read it reaches (the one read, each item's
// changes and comments, the alerts, the project, the MCP read tools over HTTP and over stdio) is a
// client person's, item by item, apart from who is calling: a Slack answerer on it can say only what
// a client could read on the page. Its tools are the read tools alone; engineering, every
// write, People, agents and keys are refused, and nothing is written; a queue item by id is no
// item; its key is taken over https alone; and an admin gives it, or changes an agent to it, in People.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { after, before, beforeEach, test } from 'node:test';

import { addDays, dayOf } from '../../server/alerts.js';
import { weekKey } from '../../server/mcp/summary.js';
import { createTools } from '../../server/mcp/tools.js';
import { MODULES } from '../../server/modules.js';
import { PASSWORD_SAYS } from '../../server/passwords.js';
import { ROLE_ABILITIES } from '../../server/people.js';
import { KEY_SAYS } from '../../server/personalKeys.js';
import { TRACKER_KINDS, TRACKER_SAYS, isQueueItem } from '../../server/tracker/model.js';
import { startTracker } from './harness.js';

const T = '/api/tracker';
const A = '/api/agent';
const NOT_ALLOWED = 'Your role in this project doesn’t let you do that.';
/** What every queue item here is called, as Juniper's are ("nw-12: …"): no read a client makes may hold it. */
const QUEUE_WORDS = /nw-1\d|npm test passes|plan the refunds/;
const READ_TOOLS = ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item'];
/** Each module's tools (server/modules.js), by name: refused here as every other tool is, but no module is started. */
const MODULE_TOOLS = MODULES.flatMap((m) => m.tools?.({ schema: {} }) ?? []).map((x) => x.name);

let t;
before(async () => {
  // This copy's modules, as the stdio server spawned here runs with them; the items below are the plan's alone, so it reads the same with any.
  t = await startTracker('client_scope');
});
after(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.reset();
});

const D = (n) => addDays(dayOf(new Date()), n);
/** A call with a key alone, as an agent's program sends one: no cookie, no Origin. */
const as = (key, method, path, body, headers = {}) => t.call({ key }, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers }, { origin: null });
/** A read as `who` (a key, or a person signed in): `{ status, body }`. */
const got = async (who, path) => t.json(typeof who === 'string' ? await as(who, 'GET', path) : await t.call(who, path));
const agentKey = async (admin, name, scope) => (await t.ok(await t.send(admin, 'POST', '/api/agents', { name, scope }), 201)).key;
const personalKey = async (who) => (await t.ok(await t.send(who, 'POST', '/api/me/keys', { label: 'Claude Code' }), 201)).key;

/**
 * A Tracker with engineering's queue in it, as Juniper's has: a goal with ordinary tasks (one a
 * plan's deliverable, with a done check) and a queue item (its queue names its id), a goal of queue items alone, an empty goal; a task that waited on a queue item and was
 * changed; a planning item, a proposed queue item and a removed ordinary task; a milestone on the
 * queue's goal; the agent's runs and a closed week naming them;
 * comments on what a client sees and on what they don't; the sweep's and the agent's alerts. And
 * the keys: a `client` agent's (the channel answerer's), a `read` agent's, and
 * Kate's own (a client person's).
 */
async function setUp() {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const kate = await t.person('Kate Client', 'client');
  await t.ok(await t.send(ada, 'PUT', '/api/project', { ifVersion: 0, name: 'Juniper', client: 'Juniper' }));
  const bot = t.agent((await t.ok(await t.send(ada, 'POST', `${T}/agent-key`), 201)).key);
  const add = async (kind, body) => t.ok(await t.send(ada, 'POST', `${T}/${kind}`, body), 201);
  const week = weekKey(D(0));

  const checkout = await add('goals', { name: 'Checkout', order: 1 });
  const engine = await add('goals', { name: 'Engineering queue', order: 2 });
  const later = await add('goals', { name: 'Later', order: 3 });
  const queued = await add('tasks', { title: 'nw-12: retry the card webhook', goal: checkout.id, end: D(-2), owner: dev.id, week, doneCheck: 'npm test passes', queue: { id: 'nw-12' } });
  // A plan's deliverable carries a done check too, and no queue: it is the client's.
  const other = await add('tasks', { title: 'Refund flow', goal: checkout.id, week, doneCheck: 'the refund e2e passes' });
  const first = await add('tasks', { title: 'Card checkout', goal: checkout.id, status: 'doing', end: D(-1), owner: dev.id, week, waitsOn: [queued.id] });
  const plain = await t.ok(await t.send(ada, 'PATCH', `${T}/tasks/${first.id}`, { waitsOn: [queued.id, other.id], ifVersion: first.version }));
  const planning = await add('tasks', { title: 'nw-13: plan the refunds', goal: engine.id, planning: true, week });
  const old = await add('tasks', { title: 'Gift cards', goal: checkout.id });
  await t.ok(await t.send(ada, 'DELETE', `${T}/tasks/${old.id}`, { note: 'Not this year.' }));
  const proposed = await t.ok(await t.send(bot, 'POST', `${A}/tasks`, { title: 'nw-15: a proposed check', doneCheck: 'npm test passes', queue: { id: 'nw-15' } }), 201);
  const milestone = await add('dates', { kind: 'milestone', title: 'The queue drained', target: D(30), goal: engine.id });

  await t.ok(await t.send(bot, 'POST', `${A}/runs`, { mode: 'plan', ranAt: new Date(Date.now() - 60_000).toISOString(), weekKey: '2026-W47', weekSummary: { summary: 'A week.', done: [queued.id], open: [plain.id, planning.id] } }), 201);
  await t.ok(await t.send(bot, 'POST', `${A}/runs`, {
    mode: 'daily',
    note: 'Read two pull requests.',
    since: [{ kind: 'merged', pr: 41, title: 'Retry the webhook', task: queued.id }, { kind: 'merged', pr: 42, title: 'Checkout', task: plain.id }],
    scope: [{ change: 'Refunds planned', item: planning.id }],
  }), 201);
  const devSaid = await t.ok(await t.send(dev, 'POST', `${T}/comments`, { kind: 'tasks', id: queued.id, body: 'It retries three times.' }), 201);
  await t.ok(await t.send(dev, 'POST', `${T}/comments`, { kind: 'goals', id: engine.id, body: 'The queue’s goal.' }), 201);
  const kateSaid = await t.ok(await t.send(kate, 'POST', `${T}/comments`, { kind: 'tasks', id: plain.id, body: 'When does checkout ship?' }), 201);
  await t.ok(await t.send(dev, 'POST', `${T}/comments`, { kind: 'dates', id: milestone.id, body: 'Brand assets asked for Monday.' }), 201);
  await t.ok(await t.send(dev, 'PATCH', `${T}/comments/${kateSaid.id}`, { resolved: true }));
  await t.alerts.sweep(new Date(`${D(0)}T13:00:00Z`));
  await t.ok(await t.send(bot, 'POST', `${A}/alerts`, { key: 'merge-undoes-retry', words: 'A merge undoes nw-12’s retry.', item: { kind: 'tasks', id: queued.id } }), 201);
  await t.ok(await t.send(bot, 'POST', `${A}/alerts`, { key: 'checkout-slips', words: 'Checkout slips a week.' }), 201);

  const answerer = await agentKey(ada, 'Channel answerer', 'client');
  const reader = await agentKey(ada, 'Release reader', 'read');
  const kateKey = await personalKey(kate);
  return { ada, dev, kate, bot, checkout, engine, later, queued, other, plain, planning, old, proposed, milestone, devSaid, kateSaid, answerer, reader, kateKey };
}

/** Every task in a read is an ordinary one, and no word of the queue is anywhere in it. */
function holdsNoQueue(answer, where) {
  for (const task of answer.tasks ?? []) assert.equal(isQueueItem(task), false, `${where}: ${task.title}`);
  assert.doesNotMatch(JSON.stringify(answer), QUEUE_WORDS, where);
}

let seq = 0;
/** One JSON-RPC message to `/mcp` as `key`: its `result`. */
async function mcpRpc(key, method, params) {
  const res = await fetch(`${t.base}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, ...(params === undefined ? {} : { params }) }),
  });
  assert.equal(res.status, 200, `${method}: ${res.status}`);
  return (await res.json()).result;
}
const mcpCall = (key, name, args) => mcpRpc(key, 'tools/call', { name, arguments: args });
const mcpText = async (key, name, args) => {
  const result = await mcpCall(key, name, args);
  assert.ok(!result.isError, `${name}: ${JSON.stringify(result)}`);
  return result.content.map((c) => c.text).join('\n');
};
const toolNames = async (key) => (await mcpRpc(key, 'tools/list')).tools.map((x) => x.name);

/** The stdio server (`mcp/server.js`) as an MCP client runs it, for `key`: `request(method, params)`, `close()`. */
function stdio(key) {
  const child = spawn(process.execPath, ['mcp/server.js'], { env: { ...process.env, TRACKER_URL: t.base, TRACKER_KEY: key, TRACKER_POLL_MS: '10' }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let next = 1;
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  return {
    request(method, params) {
      const id = next++;
      return new Promise((resolve) => {
        waiting.set(id, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    },
    close: () => new Promise((resolve) => {
      child.on('exit', (code) => resolve({ code, stderr }));
      child.stdin.end();
    }),
  };
}

/** What the Tracker holds, whoever wrote it: every table's rows by count, and the team's reads of the plan, the alerts and the project. */
async function everythingWritten(s) {
  const tables = ['people', 'personal_keys', 'tracker_goals', 'tracker_tasks', 'tracker_dates', 'tracker_comments', 'tracker_changes', 'tracker_runs', 'tracker_agent_keys', 'alerts', 'email_links', 'logins', 'eng_batches'];
  const { rows } = await t.db.pool.query(`SELECT ${tables.map((n) => `(SELECT count(*)::int FROM ${n}) AS ${n}`).join(', ')}`);
  const revoked = (await t.db.pool.query('SELECT count(*)::int AS n FROM personal_keys WHERE revoked_at IS NOT NULL')).rows[0].n;
  const people = (await t.db.pool.query('SELECT id, name, role, agent_scope, email FROM people ORDER BY id')).rows;
  return {
    counts: rows[0],
    revoked,
    people,
    tracker: await t.ok(await t.call(s.dev, T)),
    alerts: await t.ok(await t.call(s.dev, '/api/alerts')),
    project: await t.ok(await t.call(s.dev, '/api/project')),
  };
}

test('a client-scope key’s REST reads deep-equal a client person’s, item by item, apart from who is calling', async () => {
  const s = await setUp();
  const whole = await t.ok(await t.call(s.dev, T));
  const kates = await t.ok(await t.call(s.kate, T));
  const its = await t.ok(await as(s.answerer, 'GET', T));
  assert.deepEqual(its, kates, 'GET /api/tracker');
  holdsNoQueue(its, 'GET /api/tracker');
  assert.deepEqual(its.tasks.map((x) => x.id).sort(), [s.other.id, s.plain.id, s.old.id].sort(), 'the ordinary tasks alone, the removed one marked');
  assert.deepEqual(its.goals.map((g) => g.id), [s.checkout.id, s.later.id], 'no goal of queue items alone');
  assert.equal(its.tasks.find((x) => x.id === s.plain.id).waitsOn.join(), s.other.id, 'a visible task waits on no queue item');
  assert.equal(its.dates.find((d) => d.id === s.milestone.id).goal, null);
  assert.deepEqual([its.run.since.map((x) => x.pr), its.run.scope, its.weeks[0].summary], [[42], [], { summary: 'A week.', done: [], open: [s.plain.id] }]);
  assert.notDeepEqual(its, whole, 'not the team’s: the queue is left out');

  // The project and the alerts: the same answer.
  for (const path of ['/api/project', '/api/alerts']) assert.deepEqual(await got(s.answerer, path), await got(s.kate, path), path);
  const alerts = (await got(s.answerer, '/api/alerts')).body;
  holdsNoQueue(alerts, 'GET /api/alerts');
  assert.deepEqual(alerts.alerts.map((a) => a.item?.id ?? null).sort(), [s.plain.id, null].sort(), 'the visible items’ alerts, and the agent’s about no item');

  // Every item there is, hidden or not, and one that isn't there: its changes and its comments, the same answer.
  const items = [...TRACKER_KINDS.flatMap((kind) => whole[kind].map((i) => [kind, i.id])), ['tasks', 't-not-there'], ['goals', 'g-not-there']];
  assert.ok(items.length >= 12);
  for (const [kind, id] of items) {
    for (const what of ['changes', 'comments']) {
      const path = `${T}/${what}?kind=${kind}&id=${encodeURIComponent(id)}`;
      const answer = await got(s.answerer, path);
      assert.deepEqual(answer, await got(s.kate, path), path);
      if (answer.status === 200) holdsNoQueue(answer.body, path);
    }
  }

  // Who is calling is the one difference: /api/me's person.
  const me = await t.ok(await as(s.answerer, 'GET', '/api/me'));
  const kateMe = await t.ok(await t.call(s.kate, '/api/me'));
  assert.deepEqual({ ...me, person: null }, { ...kateMe, person: null });
  assert.deepEqual(me.person, { id: me.person.id, name: 'Channel answerer', role: 'agent', abilities: ['tracker.read'] });
  assert.deepEqual(kateMe.person.abilities, [...ROLE_ABILITIES.client], 'Kate may also comment: the key may not');

  // Kate's own key reads what her session does, and so the same again; a `read` agent, staff's tooling, reads the queue as before.
  assert.deepEqual(await t.ok(await as(s.kateKey, 'GET', T)), its);
  assert.deepEqual(await t.ok(await as(s.reader, 'GET', T)), whole);
});

test('its MCP reads deep-equal a client person’s own key’s: the plan in brief, the alerts, every search and every item', async () => {
  const s = await setUp();
  const whole = await t.ok(await t.call(s.dev, T));
  const calls = [['tracker_overview', {}], ['tracker_alerts', {}]];
  for (const text of ['checkout', 'nw-12', 'refunds', 'brand', 'queue', 'gift']) calls.push(['tracker_find', { text }]);
  for (const kind of TRACKER_KINDS) for (const item of whole[kind]) calls.push(['tracker_item', { kind, id: item.id }]);
  calls.push(['tracker_item', { kind: 'tasks', id: 't-not-there' }]);
  for (const [name, args] of calls) {
    const its = await mcpCall(s.answerer, name, args);
    assert.deepEqual(its, await mcpCall(s.kateKey, name, args), `${name} ${JSON.stringify(args)}`);
    if (name !== 'tracker_find') assert.doesNotMatch(JSON.stringify(its), QUEUE_WORDS, `${name} ${JSON.stringify(args)}`);
  }
  const overview = await mcpText(s.answerer, 'tracker_overview', {});
  assert.match(overview, /^Juniper \(for Juniper\): 2 goals, 2 tasks \(0 done, 1 in progress, 1 not started, 0 to decide\)\./);
  assert.match(overview, /Open alerts \(2\):/);
  assert.doesNotMatch(overview, /proposal/, 'the agent’s proposal was a queue item');
  assert.match(await mcpText(s.answerer, 'tracker_alerts', {}), /Checkout slips a week\./);
  assert.equal(await mcpText(s.answerer, 'tracker_find', { text: 'nw-12' }), 'Nothing on the Tracker holds “nw-12”.');
  assert.deepEqual(JSON.parse(await mcpText(s.answerer, 'tracker_find', { text: 'checkout' })).map((x) => x.id).sort(), [s.checkout.id, s.plain.id].sort());
  assert.deepEqual(JSON.parse(await mcpText(s.answerer, 'tracker_find', { text: 'drained' })).map((x) => x.id), [s.milestone.id], 'a milestone on the queue’s goal is the client’s');
  assert.match(await mcpText(s.answerer, 'tracker_item', { kind: 'tasks', id: s.plain.id }), /Kate Client \(resolved\): When does checkout ship\?/);
  // The team's own key reads the plan in brief with the queue, as before.
  assert.match(await mcpText(await personalKey(s.dev), 'tracker_overview', {}), /: 3 goals, 4 tasks /);
});

test('its tools/list holds the read tools alone, over HTTP and over stdio: a client person’s, without commenting', async () => {
  const s = await setUp();
  assert.deepEqual(await toolNames(s.answerer), READ_TOOLS);
  assert.deepEqual(await toolNames(s.kateKey), [...READ_TOOLS, 'tracker_comment'], 'a client person’s own key');
  assert.deepEqual(await toolNames(s.reader), READ_TOOLS, 'the same tools as a read agent’s: what they read differs, not what they may call');
  const listed = (await mcpRpc(s.answerer, 'tools/list')).tools;

  // Every other tool there is, by name: refused, before anything is written.
  const before = await everythingWritten(s);
  const every = Object.keys(createTools({ api: async () => ({ status: 404, body: null }), base: t.base }).abilities());
  const others = every.filter((name) => !READ_TOOLS.includes(name));
  assert.deepEqual(others.filter((name) => !MODULE_TOOLS.includes(name)), ['tracker_comment', 'tracker_add_task', 'tracker_change', 'tracker_my_tasks', 'tracker_next_task', 'tracker_take_task', 'tracker_finish_task', 'tracker_task_status']);
  const args = { tracker_comment: { kind: 'tasks', id: s.plain.id, body: 'Hi.' }, tracker_add_task: { title: 'Mine' }, tracker_change: { kind: 'tasks', id: s.plain.id, fields: { title: 'Mine' } }, tracker_take_task: { id: s.other.id }, tracker_finish_task: { id: s.other.id, result: 'Done' }, tracker_task_status: { id: s.other.id, status: 'done', because: 'x' } };
  for (const name of others) {
    assert.deepEqual(await mcpCall(s.answerer, name, args[name] ?? {}), { content: [{ type: 'text', text: `There’s no tool ${name} for you here.` }], isError: true }, name);
  }

  // Over stdio, the same tools and the same answers.
  const server = stdio(s.answerer);
  const init = await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'channel-answerer', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'tracker');
  assert.deepEqual((await server.request('tools/list')).result.tools, listed);
  assert.deepEqual((await server.request('tools/call', { name: 'tracker_overview', arguments: {} })).result, await mcpCall(s.kateKey, 'tracker_overview', {}));
  for (const name of others) {
    const refused = (await server.request('tools/call', { name, arguments: args[name] ?? {} })).result;
    assert.deepEqual(refused, { content: [{ type: 'text', text: `There’s no tool ${name} for you here.` }], isError: true }, `stdio: ${name}`);
  }
  assert.equal((await server.close()).code, 0);
  assert.deepEqual(await everythingWritten(s), before, 'nothing was written');
});

test('a queue item by id is no such item: its changes, its comments and tracker_item, as for an item that isn’t there', async () => {
  const s = await setUp();
  const gone = { status: 404, body: { error: TRACKER_SAYS.gone } };
  for (const [kind, id] of [['tasks', s.queued.id], ['tasks', s.planning.id], ['tasks', s.proposed.id], ['goals', s.engine.id], ['tasks', 't-not-there']]) {
    for (const what of ['changes', 'comments']) assert.deepEqual(await got(s.answerer, `${T}/${what}?kind=${kind}&id=${id}`), gone, `${what} of ${kind} ${id}`);
    assert.deepEqual(await mcpCall(s.answerer, 'tracker_item', { kind, id }), { content: [{ type: 'text', text: TRACKER_SAYS.gone }], isError: true }, `tracker_item ${kind} ${id}`);
  }
  assert.equal(await mcpText(s.answerer, 'tracker_find', { text: 'nw-12' }), 'Nothing on the Tracker holds “nw-12”.');
  // A `read` agent, staff's tooling, opens it as before.
  assert.match(await mcpText(s.reader, 'tracker_item', { kind: 'tasks', id: s.queued.id }), /It retries three times\./);
  assert.equal((await got(s.reader, `${T}/comments?kind=tasks&id=${s.queued.id}`)).status, 200);
});

test('it is refused engineering, every write, People, agents and keys, and nothing is written', async () => {
  const s = await setUp();
  const before = await everythingWritten(s);
  const no = [403, NOT_ALLOWED];
  const item = (kind, id) => [
    ['POST', `${T}/${kind}`, { title: 'Mine', name: 'Mine', kind: 'milestone', target: '2026-12-01' }, ...no],
    ['PATCH', `${T}/${kind}/${id}`, { title: 'Mine', ifVersion: 1 }, ...no],
    ['DELETE', `${T}/${kind}/${id}`, undefined, ...no],
    ['POST', `${T}/${kind}/${id}/restore`, undefined, ...no],
  ];
  const calls = [
    // Engineering.
    ['GET', '/api/eng/summary', undefined, ...no],
    ['GET', '/api/eng/costs', undefined, ...no],
    ['GET', '/api/eng/velocity', undefined, ...no],
    ['GET', '/api/eng/prs', undefined, ...no],
    ['GET', '/api/eng/usage', undefined, ...no],
    ['POST', '/api/eng/batch', { table: 'eng_costs', rows: [] }, ...no],
    // Every write of an item, of every kind, seen or hidden; a task's work.
    ...item('goals', s.checkout.id),
    ...item('goals', s.engine.id),
    ...item('tasks', s.plain.id),
    ...item('tasks', s.queued.id),
    ...item('dates', s.milestone.id),
    ['GET', `${T}/next`, undefined, ...no],
    ['POST', `${T}/tasks/${s.other.id}/take`, undefined, ...no],
    ['POST', `${T}/tasks/${s.other.id}/finish`, { result: 'Done' }, ...no],
    ['POST', `${T}/tasks/${s.queued.id}/take`, undefined, ...no],
    // Comments: adding, changing, resolving and removing.
    ['POST', `${T}/comments`, { kind: 'tasks', id: s.plain.id, body: 'Seen.' }, ...no],
    ['PATCH', `${T}/comments/${s.kateSaid.id}`, { resolved: false }, ...no],
    ['PATCH', `${T}/comments/${s.kateSaid.id}`, { body: 'Changed.' }, ...no],
    ['DELETE', `${T}/comments/${s.kateSaid.id}`, undefined, ...no],
    ['PATCH', `${T}/comments/${s.devSaid.id}`, { resolved: true }, ...no],
    // Alerts, runs and the rest of the weekday agent's calls: its key's alone.
    ['POST', `${A}/alerts`, { key: 'from-the-answerer', words: 'Something.' }, 401],
    ['POST', `${A}/runs`, { mode: 'daily', note: 'x' }, 401],
    ['POST', `${A}/tasks`, { title: 'x' }, 401],
    ['PATCH', `${A}/tasks/${s.plain.id}`, { title: 'x' }, 401],
    ['GET', `${A}/tracker`, undefined, 401],
    ['GET', `${A}/export`, undefined, 401],
    ['POST', `${A}/surface`, { op: 'describe' }, 401],
    // People.
    ['GET', '/api/people', undefined, ...no],
    ['POST', '/api/people/invites', { email: 'x@juniper.example', name: 'X', role: 'admin' }, ...no],
    ['PATCH', `/api/people/${s.kate.id}`, { role: 'admin' }, ...no],
    ['DELETE', `/api/people/${s.kate.id}`, undefined, ...no],
    ['POST', `/api/people/${s.kate.id}/link`, undefined, ...no],
    ['POST', '/api/people/passwords', { email: 'x@juniper.example', name: 'X', role: 'admin' }, ...no],
    ['POST', `/api/people/${s.kate.id}/password`, undefined, ...no],
    ['GET', '/api/me/password', undefined, 403, PASSWORD_SAYS.pageOnly],
    ['POST', '/api/me/password', { password: 'a long enough password' }, 403, PASSWORD_SAYS.pageOnly],
    // Agents, keys, the weekday agent's key, the project and the import.
    ['GET', '/api/agents', undefined, ...no],
    ['POST', '/api/agents', { name: 'Child', scope: 'work' }, ...no],
    ['PATCH', `/api/agents/${(await t.ok(await as(s.answerer, 'GET', '/api/me'))).person.id}`, { scope: 'work' }, ...no],
    ['POST', `/api/agents/${(await t.ok(await as(s.reader, 'GET', '/api/me'))).person.id}/key`, undefined, ...no],
    ['DELETE', `/api/agents/${(await t.ok(await as(s.reader, 'GET', '/api/me'))).person.id}`, undefined, ...no],
    ['GET', '/api/me/keys', undefined, 403, KEY_SAYS.pageOnly],
    ['POST', '/api/me/keys', { label: 'More' }, 403, KEY_SAYS.pageOnly],
    ['DELETE', '/api/me/keys/k-any', undefined, 403, KEY_SAYS.pageOnly],
    ['GET', `${T}/agent-key`, undefined, ...no],
    ['POST', `${T}/agent-key`, undefined, ...no],
    ['DELETE', `${T}/agent-key`, undefined, ...no],
    ['PUT', '/api/project', { ifVersion: 1, name: 'Taken' }, ...no],
    ['POST', `${T}/import`, {}, ...no],
  ];
  for (const [method, path, body, status, error] of calls) {
    const answer = await t.json(await as(s.answerer, method, path, body));
    assert.equal(answer.status, status, `${method} ${path}: ${JSON.stringify(answer.body)}`);
    if (error) assert.equal(answer.body.error, error, `${method} ${path}`);
  }
  assert.deepEqual(await everythingWritten(s), before, 'nothing was written or made');
});

test('its key is taken over https alone, on the calls and on /mcp', async () => {
  const s = await setUp();
  assert.deepEqual(await t.json(await as(s.answerer, 'GET', T, undefined, { 'X-Forwarded-Proto': 'http' })), { status: 403, body: { error: KEY_SAYS.agentPlainHttp } });
  assert.equal((await as(s.answerer, 'GET', T, undefined, { 'X-Forwarded-Proto': 'https' })).status, 200);
  const overHttp = await fetch(`${t.base}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.answerer}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-Forwarded-Proto': 'http' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(overHttp.status, 403);
  assert.equal((await overHttp.json()).error.message, KEY_SAYS.agentPlainHttp);
});

test('an admin gives an agent the client scope in People, and changes one to it and back: its key reads as a client from its next call', async () => {
  const s = await setUp();
  const listed = (await t.ok(await t.call(s.ada, '/api/agents'))).agents.find((a) => a.name === 'Channel answerer');
  assert.deepEqual([listed.scope, listed.abilities], ['client', ['tracker.read']]);
  const kates = await t.ok(await t.call(s.kate, T));
  const whole = await t.ok(await t.call(s.dev, T));

  // The read agent, changed to the client scope: from its next call it reads what Kate reads, and its tools are the same four.
  const reader = (await t.ok(await t.call(s.ada, '/api/agents'))).agents.find((a) => a.name === 'Release reader');
  const changed = await t.ok(await t.send(s.ada, 'PATCH', `/api/agents/${reader.id}`, { scope: 'client' }));
  assert.deepEqual([changed.scope, changed.abilities], ['client', ['tracker.read']]);
  assert.deepEqual(await t.ok(await as(s.reader, 'GET', T)), kates);
  assert.deepEqual(await got(s.reader, `${T}/comments?kind=tasks&id=${s.queued.id}`), { status: 404, body: { error: TRACKER_SAYS.gone } });
  assert.deepEqual(await toolNames(s.reader), READ_TOOLS);
  // And back: staff's tooling reads the queue again.
  await t.ok(await t.send(s.ada, 'PATCH', `/api/agents/${reader.id}`, { scope: 'read' }));
  assert.deepEqual(await t.ok(await as(s.reader, 'GET', T)), whole);

  // Not from a key, an admin's own included; not by the team.
  const adaKey = await personalKey(s.ada);
  assert.equal((await as(adaKey, 'POST', '/api/agents', { name: 'From a key', scope: 'client' })).status, 403);
  assert.deepEqual(await t.json(await t.send(s.dev, 'POST', '/api/agents', { name: 'Team’s', scope: 'client' })), { status: 403, body: { error: NOT_ALLOWED } });
});
