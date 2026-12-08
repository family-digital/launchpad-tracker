// The MCP tools and their conversation, pure (`server/mcp/tools.js`, `protocol.js`, `schema.js`,
// and `http.js`'s rate limit and refusals), over a stand-in for the Tracker's calls: what each
// tool asks, what a failure says, and what the protocol answers. The servers over stdio and over
// HTTP are `integration/mcp.test.js`'s and `integration/mcp-http.test.js`'s.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { createRateLimit, hostedTrouble, mcpErrors, MCP_SAYS } from '../server/mcp/http.js';
import { JSONRPC, PROTOCOL_SAYS, answerMessage, instructionsOf, saidError } from '../server/mcp/protocol.js';
import { argumentsRefusal } from '../server/mcp/schema.js';
import { myTasksOf } from '../server/mcp/summary.js';
import { ID, answerOf, createTools, httpApi, keyAddressRefusal, kindSchema } from '../server/mcp/tools.js';
import { MODULES } from '../server/modules.js';
import { TRACKER_KINDS, itemsOf } from '../server/tracker/model.js';
import { AGENT_SCOPE_ABILITIES, ROLE_ABILITIES, abilityTables } from '../server/people.js';

// The errors these tests cause on purpose are logged; the test shows only what went wrong.
process.env.LOG_LEVEL ??= 'silent';

const BASE = 'https://tracker.example.com';
const EVERYTHING = { id: 'p-1', name: 'Dev', abilities: [...ROLE_ABILITIES.admin] };
const empty = { goals: [], tasks: [], dates: [], names: {}, run: null };

/** Tools over `answers` (by `METHOD path`, each a `{ status, body }` or a function of the body sent), with every call kept. */
function over(answers, opts = {}) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    const a = answers[`${method} ${path}`];
    if (a instanceof Error) throw a;
    return typeof a === 'function' ? a(body) : a ?? { status: 404, body: { error: 'There’s no such call.' } };
  };
  return { tools: createTools({ api, base: BASE, me: EVERYTHING, pollMs: 0, ...opts }), calls };
}
const textOf = (r) => r.content.map((c) => c.text).join('\n');

/** Each module's tools (server/modules.js), by name: each module's own docs name them. */
const MODULE_TOOLS = MODULES.flatMap((m) => m.tools?.({ schema: { KIND: kindSchema(itemsOf(MODULES)), ID } }) ?? []).map((t) => t.name);

test('an item’s kind, as the tools take it: one the Tracker holds, in its words', () => {
  assert.deepEqual(kindSchema(itemsOf()), { type: 'string', enum: TRACKER_KINDS, description: 'goals, tasks or dates (milestones)' });
  const ringing = { ...itemsOf(), kinds: [...TRACKER_KINDS, 'bells'], said: { ...itemsOf().said, kind: 'goals, tasks, dates or bells' } };
  assert.deepEqual(kindSchema(ringing), { type: 'string', enum: [...TRACKER_KINDS, 'bells'], description: 'goals, tasks, dates or bells' });
});

test('every tool needs an ability, and the docs’ table is the definition’s', () => {
  const { tools } = over({});
  const table = Object.fromEntries(Object.entries(tools.abilities()).filter(([name]) => !MODULE_TOOLS.includes(name)));
  assert.deepEqual(table, {
    tracker_overview: 'tracker.read',
    tracker_alerts: 'tracker.read',
    tracker_find: 'tracker.read',
    tracker_item: 'tracker.read',
    tracker_comment: 'comment.write',
    tracker_add_task: 'item.write',
    tracker_change: 'item.write',
    tracker_my_tasks: 'task.own',
    tracker_next_task: 'item.write',
    tracker_take_task: 'item.write',
    tracker_finish_task: 'item.write',
    tracker_task_status: 'item.write',
  });
  const api = readFileSync(new URL('../docs/API.md', import.meta.url), 'utf8');
  for (const [name, ability] of Object.entries(table)) assert.ok(api.includes(`\`${name}\` | \`${ability}\``), `docs/API.md names ${name} with ${ability}`);
});

test('an agent of the client scope is offered the read tools alone: a client person’s, without commenting; each only reads, and every other tool is refused by name', async () => {
  const READ = ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item'];
  const names = async (abilities) => (await over({}, { me: { id: 'p-1', name: 'Someone', abilities: [...abilities] } }).tools.list()).map((x) => x.name);
  assert.deepEqual(await names(AGENT_SCOPE_ABILITIES.client), READ);
  assert.deepEqual(await names(abilityTables([]).roles.client), [...READ, 'tracker_comment'], 'a client person’s own key');
  const { tools, calls } = over(
    {
      'GET /api/tracker': { status: 200, body: empty },
      'GET /api/project': { status: 200, body: { name: 'Juniper', client: 'Juniper' } },
      'GET /api/alerts': { status: 200, body: { alerts: [] } },
      'GET /api/tracker/comments?kind=tasks&id=t-1': { status: 200, body: { comments: [] } },
    },
    { me: { id: 'a-1', name: 'Channel answerer', abilities: [...AGENT_SCOPE_ABILITIES.client] } },
  );
  for (const [name, args] of [['tracker_overview', {}], ['tracker_alerts', {}], ['tracker_find', { text: 'checkout' }], ['tracker_item', { kind: 'tasks', id: 't-1' }]]) await tools.call(name, args);
  assert.ok(calls.length >= 4);
  assert.deepEqual([...new Set(calls.map(([method]) => method))], ['GET'], 'every call its tools make is a read');
  const made = calls.length;
  for (const name of Object.keys(tools.abilities()).filter((n) => !READ.includes(n))) {
    const refused = await tools.call(name, {});
    assert.deepEqual([refused.isError, textOf(refused)], [true, `There’s no tool ${name} for you here.`], name);
  }
  assert.equal(calls.length, made, 'a tool refused calls nothing');
});

test('a module’s tool comes after the tool it names, or at the end, and is offered only where this Tracker says it is: as the caller says, else as /api/me says', async () => {
  const names = async (tools) => (await tools.list()).map((x) => x.name);
  const bell = { name: 'tracker_ring', ability: 'tracker.read', after: 'tracker_find', offered: (here) => here?.bell === true, description: 'Rings.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, run: async () => ({ content: [{ type: 'text', text: 'Rung.' }] }) };
  const last = { ...bell, name: 'tracker_last', after: 'tracker_nothing', offered: undefined };
  const given = [];
  const modules = [{ name: 'bell', tools: (helpers) => given.push(helpers) && [bell, last] }];
  const me = { id: 'p-1', name: 'Someone', abilities: ['tracker.read'] };
  const api = async (method, path) => (path === '/api/me' ? { status: 200, body: { person: me, bell: true } } : { status: 404, body: null });
  assert.deepEqual(await names(createTools({ api, base: BASE, me, here: { bell: true }, modules })), ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_ring', 'tracker_item', 'tracker_last']);
  assert.deepEqual(await names(createTools({ api, base: BASE, me, here: { bell: false }, modules })), ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item', 'tracker_last']);
  assert.deepEqual(await names(createTools({ api, base: BASE, me: null, modules })), ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_ring', 'tracker_item', 'tracker_last'], 'as /api/me says');
  const tools = createTools({ api, base: BASE, me, here: { bell: true }, modules, pollMs: 7 });
  assert.equal((await tools.call('tracker_ring', {})).content[0].text, 'Rung.');
  assert.equal(tools.abilities().tracker_ring, 'tracker.read');
  const refused = await createTools({ api, base: BASE, me, here: {}, modules }).call('tracker_ring', {});
  assert.deepEqual([refused.isError, textOf(refused)], [true, 'There’s no tool tracker_ring for you here.']);
  assert.deepEqual(given[0].schema, { KIND: kindSchema(itemsOf(modules)), ID }, 'an item’s kind and id, as the Tracker’s own tools take them');
  assert.deepEqual([given[0].base, typeof given[0].api, typeof given[0].said], [BASE, 'function', 'function']);
});

test('what every client is told at the start: the Tracker’s own words, then each module’s', async () => {
  const plain = 'The project’s Tracker: its plan, alerts and work, acting as the key’s person or agent with what it may do. Start with tracker_overview; one who works the plan starts with tracker_my_tasks and tracker_next_task.';
  assert.equal(instructionsOf([]), plain);
  assert.equal(instructionsOf([{ instructions: 'A bell rung is a bell.' }, {}, { instructions: 'Ring twice.' }]), `${plain} A bell rung is a bell. Ring twice.`);
  assert.equal(instructionsOf(), instructionsOf(MODULES), 'this Tracker’s modules');
  const tools = { list: async () => [], call: async () => ({}) };
  const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } };
  assert.equal((await answerMessage(init, { tools })).result.instructions, instructionsOf(MODULES));
  assert.equal((await answerMessage(init, { tools, instructions: 'Ours.' })).result.instructions, 'Ours.');
});

test('each pattern in a tool’s schema says its form in words', async () => {
  const { tools } = over({});
  for (const tool of await tools.list()) {
    for (const [name, schema] of Object.entries(tool.inputSchema.properties ?? {})) if (schema.pattern) assert.ok(schema.description, `${tool.name}.${name}`);
  }
});

test('a call’s answer is its JSON, nothing for an empty body, and a body that isn’t JSON is kept as its first words', () => {
  assert.deepEqual(answerOf(200, '{"a":1}'), { status: 200, body: { a: 1 } });
  assert.deepEqual(answerOf(204, ''), { status: 204, body: null });
  assert.deepEqual(answerOf(502, `<html>${'x'.repeat(400)}`), { status: 502, body: { error: `<html>${'x'.repeat(294)}` } });
});

test('over the network, each call carries the key and JSON, from the address’s origin alone', async () => {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push([url, init]);
    return { status: 201, text: async () => '{"ok":true}' };
  };
  const { base, api } = httpApi({ url: 'https://tracker.example.com/some/page?x=1', key: 'pma_k', fetch });
  assert.equal(base, BASE);
  assert.deepEqual(await api('POST', '/api/tracker/comments', { body: 'Hi' }), { status: 201, body: { ok: true } });
  await api('GET', '/api/tracker');
  assert.deepEqual(seen[0], [`${BASE}/api/tracker/comments`, { method: 'POST', headers: { Authorization: 'Bearer pma_k', 'Content-Type': 'application/json' }, body: '{"body":"Hi"}' }]);
  assert.deepEqual(seen[1], [`${BASE}/api/tracker`, { method: 'GET', headers: { Authorization: 'Bearer pma_k' } }]);
});

test('a key goes over https, or over plain http to this machine alone; any other address is refused before a call', () => {
  for (const url of ['https://tracker.example.com', 'https://192.0.2.10:8443', 'http://localhost:3000', 'http://127.0.0.1:4310', 'http://[::1]:3000', 'http://LOCALHOST']) {
    assert.equal(keyAddressRefusal(url), null, url);
  }
  for (const url of ['http://tracker.example.com', 'http://192.0.2.10:3000', 'http://localhost.example.com', 'http://127.0.0.1.example.com']) {
    assert.equal(keyAddressRefusal(url), `${url} is not https: a key is never sent in the clear. Use its https address.`, url);
  }
  for (const url of ['ftp://tracker.example.com', 'tracker.example.com', '', 'file:///tmp/x']) {
    assert.equal(keyAddressRefusal(url), `TRACKER_URL should be the Tracker’s address, https://…, not ${JSON.stringify(url)}.`, url);
  }
  let called = 0;
  const fetch = async () => {
    called += 1;
    return { status: 200, text: async () => '{}' };
  };
  assert.throws(() => httpApi({ url: 'http://tracker.example.com', key: 'pmp_k', fetch }), { message: 'http://tracker.example.com is not https: a key is never sent in the clear. Use its https address.' });
  assert.equal(called, 0, 'nothing sent');
  assert.equal(httpApi({ url: 'http://127.0.0.1:4310', key: 'pmp_k', fetch }).base, 'http://127.0.0.1:4310');
});

test('who the key is: asked once; a wrong key, a key of no one, and a Tracker out of reach are each said as they are', async () => {
  const asked = over({ 'GET /api/me': { status: 200, body: { person: { id: 'a-1', abilities: ['tracker.read'] } } } }, { me: null });
  assert.deepEqual((await asked.tools.list()).map((x) => x.name), ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item']);
  await asked.tools.list();
  assert.equal(asked.calls.filter(([, path]) => path === '/api/me').length, 1);
  const wrong = over({ 'GET /api/me': { status: 401, body: { error: 'That key is wrong.' } } }, { me: null });
  await assert.rejects(wrong.tools.list(), (err) => err.expose && err.message === 'That key is wrong.');
  const no = over({ 'GET /api/me': { status: 200, body: { person: null } } }, { me: null });
  await assert.rejects(no.tools.list(), (err) => err.expose && /opens no one/.test(err.message));
  const away = over({ 'GET /api/me': new Error('connect ECONNREFUSED') }, { me: null });
  await assert.rejects(away.tools.list(), (err) => err.expose && err.message === 'The Tracker couldn’t be reached: connect ECONNREFUSED');
});

test('a tool whose call fails to run says so in the words it was given, and the Tracker’s refusals in the Tracker’s', async () => {
  const { tools } = over({ 'GET /api/alerts': new Error('socket hang up') }, { trouble: () => 'Ours.' });
  assert.deepEqual(await tools.call('tracker_alerts', {}), { content: [{ type: 'text', text: 'Ours.' }], isError: true });
  const refusing = over({ 'GET /api/tracker': { status: 403, body: { error: 'No.' } }, 'GET /api/alerts': { status: 500, body: null }, 'GET /api/tracker/next': { status: 403, body: { error: 'No.' } } });
  for (const [name, args] of [['tracker_find', { text: 'x' }], ['tracker_my_tasks', {}], ['tracker_change', { kind: 'tasks', id: 't-1', fields: { note: 'x' } }], ['tracker_next_task', {}]]) {
    assert.deepEqual([(await refusing.tools.call(name, args)).isError, textOf(await refusing.tools.call(name, args))], [true, 'No.'], name);
  }
  assert.equal(textOf(await refusing.tools.call('tracker_alerts', {})), 'The Tracker answered 500.');
  assert.equal(textOf(await refusing.tools.call('tracker_overview', {})), 'No.');
  const item = over({ 'GET /api/tracker': { status: 200, body: empty }, 'GET /api/tracker/comments?kind=tasks&id=t-1': { status: 404, body: { error: 'Gone.' } } });
  assert.equal(textOf(await item.tools.call('tracker_item', { kind: 'tasks', id: 't-1' })), 'Gone.');
  const noTracker = over({ 'GET /api/tracker': { status: 500, body: null }, 'GET /api/tracker/comments?kind=tasks&id=t-1': { status: 200, body: { comments: [] } } });
  assert.equal(textOf(await noTracker.tools.call('tracker_item', { kind: 'tasks', id: 't-1' })), 'The Tracker answered 500.');
  const raced = over({ 'GET /api/tracker': { status: 200, body: empty }, 'GET /api/tracker/comments?kind=tasks&id=t-1': { status: 200, body: { comments: [] } } });
  assert.equal(textOf(await raced.tools.call('tracker_item', { kind: 'tasks', id: 't-1' })), 'There’s no such item in the Tracker.', 'removed between the two reads');
  const closed = over({ 'POST /api/tracker/comments': { status: 404, body: { error: 'Gone.' } } });
  assert.equal(textOf(await closed.tools.call('tracker_comment', { kind: 'tasks', id: 't-1', body: 'Hi' })), 'Gone.');
});

test('the alerts are listed with their links; a change of an item gone or changed since is said with the item as it is now', async () => {
  const alerts = { alerts: [{ words: 'Late.', href: '/?task=t-1', resolvedAt: null }, { words: 'Agent’s.', href: null, resolvedAt: null }, { words: 'Old.', href: '/', resolvedAt: '2026-11-20T00:00:00Z' }] };
  const { tools } = over({ 'GET /api/alerts': { status: 200, body: alerts } });
  assert.equal(textOf(await tools.call('tracker_alerts', {})), `- Late. (${BASE}/?task=t-1)\n- Agent’s.`);
  const task = { id: 't-1', version: 3 };
  const stale = over({ 'GET /api/tracker': { status: 200, body: { ...empty, tasks: [task] } }, 'PATCH /api/tracker/tasks/t-1': { status: 409, body: { error: 'Changed since.', item: { id: 't-1', version: 4 } } } });
  assert.equal(textOf(await stale.tools.call('tracker_change', { kind: 'tasks', id: 't-1', fields: { note: 'x' } })), 'Changed since. It is now: {"id":"t-1","version":4}');
  assert.deepEqual(stale.calls.at(-1), ['PATCH', '/api/tracker/tasks/t-1', { note: 'x', ifVersion: 3 }], 'from the version it has now');
  assert.equal(textOf(await stale.tools.call('tracker_change', { kind: 'tasks', id: 't-2', fields: { note: 'x' } })), 'There’s no such item in the Tracker.');
});

test('a person’s own tasks: theirs alone, not done or removed, being done first, then ready, then the rest', () => {
  const task = (id, over) => ({ id, title: id, status: 'todo', owner: 'me', removed: false, ready: false, waitsOn: [], ...over });
  const tasks = [task('approved', { status: 'approved' }), task('todo'), task('ready', { ready: true }), task('doing', { status: 'doing' }), task('done', { status: 'done' }), task('gone', { removed: true }), task('theirs', { owner: 'them' }), task('qa', { status: 'qa' }), task('decide', { status: 'decide' })];
  const mine = myTasksOf({ tasks }, 'me', BASE);
  assert.deepEqual(mine.map((x) => x.id), ['doing', 'ready', 'todo', 'decide', 'qa', 'approved']);
  assert.deepEqual(mine[2], { id: 'todo', title: 'todo', status: 'todo', ready: false, doneCheck: null, what: null, goal: null, end: null, waitsOn: [], link: `${BASE}/?task=todo` });
  assert.deepEqual(myTasksOf({ tasks: [{ id: 'x', title: 'x', status: 'todo', owner: 'me' }] }, 'me', BASE)[0].waitsOn, [], 'a task with no list of its own');
});

test('a schema check names what is wrong, and passes what fits', () => {
  const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };
  assert.equal(argumentsRefusal(schema, { a: 'x' }), null);
  assert.equal(argumentsRefusal(schema, null), 'The arguments must be an object.');
  assert.equal(argumentsRefusal({ type: 'object' }, { anything: 1 }), null, 'an object that takes anything');
  assert.equal(argumentsRefusal({ type: 'string', enum: ['x'] }, 'x'), null);
});

test('the conversation: what it answers, what it takes quietly, and an error of ours said only as ours', async () => {
  const heard = [];
  const tools = { list: async () => { throw new Error('the pool is gone'); }, call: async () => { throw saidError('The Tracker couldn’t be reached: down'); } };
  const answer = (message) => answerMessage(message, { tools, onError: (err) => heard.push(err.message) });
  assert.deepEqual(await answer({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), { jsonrpc: '2.0', id: 1, error: { code: JSONRPC.internal, message: PROTOCOL_SAYS.ours } });
  assert.deepEqual(heard, ['the pool is gone'], 'heard, never said');
  assert.deepEqual(await answer({ jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name: 'x' } }), { jsonrpc: '2.0', id: 'a', error: { code: JSONRPC.internal, message: 'The Tracker couldn’t be reached: down' } });
  assert.equal(await answer({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }), null);
  assert.equal(await answer({ jsonrpc: '2.0', id: 9, error: { code: 1, message: 'x' } }), null, 'a client’s error answer to us');
  assert.deepEqual((await answer('ping')).error.code, JSONRPC.invalid);
  assert.deepEqual((await answer({ jsonrpc: '2.0', id: 1, method: 'x'.repeat(500) })).error.message.length, 'There’s no method .'.length + 100);
  assert.equal((await answerMessage({ jsonrpc: '2.0', id: 1, method: 'ping' }, { tools })).result !== undefined, true, 'no one need listen for errors');
  assert.equal((await answerMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { tools })).error.message, PROTOCOL_SAYS.ours);
});

test('requests are counted by key in the clock’s minute, and the count starts again with the next', () => {
  let t = Date.UTC(2026, 10, 27, 12, 0, 10);
  const take = createRateLimit({ perMinute: 2, now: () => new Date(t) });
  assert.deepEqual([take('a'), take('a'), take('b')], [0, 0, 0]);
  assert.equal(take('a'), 50, 'the seconds left in the minute');
  t += 49_500;
  assert.equal(take('a'), 1);
  t += 1_000;
  assert.deepEqual([take('a'), take('a'), take('a')], [0, 0, 60]);
});

test('a body the endpoint can’t read is refused in the transport’s words; anything else is ours, logged and never said', () => {
  const res = () => {
    const r = { headers: {}, setHeader: (k, v) => { r.headers[k] = v; }, status: (s) => { r.code = s; return r; }, json: (b) => { r.body = b; return r; } };
    return r;
  };
  const cases = [
    [{ type: 'entity.parse.failed', status: 400 }, 400, JSONRPC.parse, PROTOCOL_SAYS.notJson],
    [{ type: 'entity.too.large', status: 413 }, 413, -32000, MCP_SAYS.tooBig],
    [{ type: 'charset.unsupported', status: 415 }, 415, -32000, MCP_SAYS.unreadable],
    [new Error('the pool is gone'), 500, JSONRPC.internal, PROTOCOL_SAYS.ours],
  ];
  for (const [err, status, code, message] of cases) {
    const r = res();
    mcpErrors(err, { method: 'POST' }, r);
    assert.deepEqual([r.code, r.body], [status, { jsonrpc: '2.0', error: { code, message } }], message);
  }
  assert.equal(hostedTrouble(new Error('ECONNRESET')), PROTOCOL_SAYS.ours, 'a hosted tool’s trouble is said as ours');
});
