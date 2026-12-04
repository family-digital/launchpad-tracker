// MCP served by the Tracker itself (docs/API.md, "MCP"): `POST /mcp`, Streamable HTTP, stateless,
// over real HTTP against real Postgres. An agent's key or a person's own opens it; the tools
// offered are the key's abilities' (the same definition as the stdio server's), and each runs the
// Tracker's own calls as the key, so the calls' gates hold whatever a client sends. A wrong key,
// another site's page, plain http for an agent, a batch, a body that isn't JSON or is too big, a
// version not spoken and too many calls are each refused in the transport's words.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';

import { KEY_SAYS } from '../../server/personalKeys.js';
import { HTTP_VERSIONS, MCP_SAYS } from '../../server/mcp/http.js';
import { PROTOCOL_SAYS, instructionsOf } from '../../server/mcp/protocol.js';
import { MODULES } from '../../server/modules.js';
import { itemsOf } from '../../server/tracker/model.js';
import { startTracker } from './harness.js';

const LIMIT = 40;
let t;
let company;
before(async () => {
  t = await startTracker('mcp_http', { mcpLimit: LIMIT });
  company = await startTracker('mcp_http_company', { mode: 'company' });
});
after(() => Promise.all([t.close(), company.close()]));
beforeEach(() => Promise.all([t.reset(), company.reset()]));

const READ = ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item'];
const WORK = ['tracker_add_task', 'tracker_change', 'tracker_my_tasks', 'tracker_next_task', 'tracker_take_task', 'tracker_finish_task', 'tracker_task_status'];
/** The tools offered without those this Tracker's modules add (server/modules.js): each module's own tests list them. */
const MODULE_TOOLS = MODULES.flatMap((m) => m.tools?.({ schema: {} }) ?? []).map((x) => x.name);
const ours = (names) => names.filter((name) => !MODULE_TOOLS.includes(name));

/** One POST to /mcp as `key`: `{ status, headers, body }` (body null when there is none). */
async function post(key, message, { on = t, headers = {}, raw } = {}) {
  const res = await fetch(`${on.base}/mcp`, {
    method: 'POST',
    headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: raw ?? JSON.stringify(message),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}
let seq = 0;
const rpc = (key, method, params, opts) => post(key, { jsonrpc: '2.0', id: ++seq, method, ...(params === undefined ? {} : { params }) }, opts);
const toolNames = async (key) => (await rpc(key, 'tools/list')).body.result.tools.map((x) => x.name);
const callTool = async (key, name, args, opts) => (await rpc(key, 'tools/call', { name, arguments: args }, opts)).body.result;
const textOf = (result) => result.content.map((c) => c.text).join('\n');
const agentKey = async (admin, name, scope) => (await t.ok(await t.send(admin, 'POST', '/api/agents', { name, scope }), 201)).key;
const personalKey = async (who, on = t) => (await on.ok(await on.send(who, 'POST', '/api/me/keys', { label: 'Claude Code' }), 201)).key;

test('a client initializes, pings and lists its tools over HTTP: one JSON answer each, no session, notifications taken with a 202', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const key = await agentKey(ada, 'Reader', 'read');
  const init = await rpc(key, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'their-agent', version: '1' } });
  assert.equal(init.status, 200);
  assert.match(init.headers.get('content-type'), /^application\/json/);
  assert.equal(init.headers.get('mcp-session-id'), null, 'stateless: no session');
  assert.equal(init.headers.get('cache-control'), 'no-store');
  assert.deepEqual([init.body.result.protocolVersion, init.body.result.serverInfo.name, Object.keys(init.body.result.capabilities)], ['2025-06-18', 'tracker', ['tools']]);
  assert.equal(init.body.result.instructions, instructionsOf(), 'the Tracker’s words, then its modules’');
  for (const [asked, got] of [['2024-11-05', HTTP_VERSIONS[0]], ['1999-01-01', HTTP_VERSIONS[0]], [undefined, HTTP_VERSIONS[0]], ['2025-03-26', '2025-03-26']]) {
    assert.equal((await rpc(key, 'initialize', { protocolVersion: asked, capabilities: {} })).body.result.protocolVersion, got, String(asked));
  }
  const initialized = await post(key, { jsonrpc: '2.0', method: 'notifications/initialized' }, { headers: { 'MCP-Protocol-Version': '2025-06-18' } });
  assert.deepEqual([initialized.status, initialized.body], [202, null]);
  assert.deepEqual([(await post(key, { jsonrpc: '2.0', id: 'srv-1', result: {} })).status], [202], 'a client’s response to us is taken');
  assert.deepEqual((await rpc(key, 'ping', undefined, { headers: { 'MCP-Protocol-Version': '2025-11-25' } })).body.result, {});
  assert.deepEqual(await toolNames(key), READ);
});

test('each scope is offered its tools and no others; a person’s own key is offered their role’s, the same as over stdio', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const kate = await t.person('Kate Client', 'client');
  assert.deepEqual(await toolNames(await agentKey(ada, 'Reader', 'read')), READ);
  assert.deepEqual(await toolNames(await agentKey(ada, 'Commenter', 'comment')), [...READ, 'tracker_comment']);
  assert.deepEqual(ours(await toolNames(await agentKey(ada, 'Builder', 'work'))), [...READ, 'tracker_comment', ...WORK]);
  assert.deepEqual(await toolNames(await personalKey(kate)), [...READ, 'tracker_comment']);
  assert.deepEqual(ours(await toolNames(await personalKey(ada))), [...READ, 'tracker_comment', ...WORK]);
});

test('an agent that works the plan finds its tasks, takes the next, finishes it and comments, all as itself; what it may not do is refused', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const builder = await agentKey(ada, 'Builder', 'work');
  const reader = await agentKey(ada, 'Reader', 'read');
  const me = (await t.ok(await t.call({ key: builder }, '/api/me', {}, { origin: null }))).person;
  await t.ok(await t.send(dev, 'POST', '/api/tracker/tasks', { title: 'Someone else’s', doneCheck: 'x' }), 201);
  const given = await t.ok(await t.send(dev, 'POST', '/api/tracker/tasks', { title: 'The tables', doneCheck: 'npm test passes', owner: me.id }), 201);

  const mine = JSON.parse(textOf(await callTool(builder, 'tracker_my_tasks', {})));
  assert.deepEqual(mine.map((x) => [x.id, x.status, x.ready, x.doneCheck]), [[given.id, 'todo', true, 'npm test passes']]);
  assert.match(mine[0].link, new RegExp(`/\\?task=${given.id}$`));
  assert.equal(JSON.parse(textOf(await callTool(builder, 'tracker_next_task', {}))).id, given.id, 'what is given to it comes first');
  assert.equal(textOf(await callTool(builder, 'tracker_take_task', { id: given.id })), `You have task ${given.id} now: doing. It is finished when: npm test passes`);
  assert.equal(textOf(await callTool(builder, 'tracker_finish_task', { id: given.id, result: '12 tests pass', status: 'qa' })), `Finished task ${given.id}: qa, “12 tests pass”.`);
  assert.equal(textOf(await callTool(builder, 'tracker_comment', { kind: 'tasks', id: given.id, body: 'Ready for a look.' })), `Commented on tasks ${given.id}.`);
  const task = (await t.ok(await t.call(dev, '/api/tracker'))).tasks.find((x) => x.id === given.id);
  assert.deepEqual([task.status, task.session, task.owner, task.updatedBy], ['qa', 'Builder', me.id, me.id]);
  const comments = (await t.ok(await t.call(dev, `/api/tracker/comments?kind=tasks&id=${given.id}`))).comments;
  assert.deepEqual(comments.map((c) => [c.author, c.body]), [[me.id, 'Ready for a look.']]);
  assert.equal(textOf(await callTool(builder, 'tracker_my_tasks', {})).includes('"status": "qa"'), true, 'built, it waits on someone, still its');

  // The Tracker's own words for what can't be: finishing what is finished, which a reason would take again; taking what has no check.
  const again = await callTool(builder, 'tracker_finish_task', { id: given.id, result: 'Again' });
  assert.deepEqual([again.isError, textOf(again)], [true, 'Only a task that is to do can be taken. Say why (because) to do it anyway; the reason is kept in the task’s history.']);
  const noCheck = await t.ok(await t.send(dev, 'POST', '/api/tracker/tasks', { title: 'No check' }), 201);
  const refused = await callTool(builder, 'tracker_take_task', { id: noCheck.id });
  assert.deepEqual([refused.isError, textOf(refused)], [true, 'It has no done check, so nothing says it is finished. Give it one first.']);
  const added = await callTool(builder, 'tracker_add_task', { title: 'Found while building', doneCheck: 'it renders' });
  assert.match(textOf(added), /^Added task t-[0-9a-f]{12}: Found while building/);

  // A tool outside its scope isn't there, by name or by any argument.
  for (const [name, args] of [['tracker_comment', { kind: 'tasks', id: given.id, body: 'Hi' }], ['tracker_take_task', { id: given.id }], ['tracker_nothing', {}]]) {
    const result = await callTool(reader, name, args);
    assert.deepEqual([result.isError, textOf(result)], [true, `There’s no tool ${name} for you here.`], name);
  }
});

test('an agent says why: a reason takes what waits or needs a decision, finishes what it hasn’t taken, changes a status and a done check, each kept in the history', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const builder = await agentKey(ada, 'Builder', 'work');
  const add = async (body) => t.ok(await t.send(dev, 'POST', '/api/tracker/tasks', { doneCheck: 'npm test passes', ...body }), 201);
  const history = async (id) => (await t.ok(await t.call(dev, `/api/tracker/changes?kind=tasks&id=${id}`))).changes;
  const design = await add({ title: 'The design' });
  const listings = await add({ title: 'Listings', status: 'decide', waitsOn: [design.id] });

  const refused = await callTool(builder, 'tracker_take_task', { id: listings.id });
  assert.deepEqual([refused.isError, textOf(refused)], [true, 'Only a task that is to do can be taken. Say why (because) to do it anyway; the reason is kept in the task’s history.']);
  assert.equal(textOf(await callTool(builder, 'tracker_take_task', { id: listings.id, because: 'The owner decided to build ahead' })), `You have task ${listings.id} now: doing. It is finished when: npm test passes`);
  assert.deepEqual([(await history(listings.id)).at(-1).reason, (await history(listings.id)).at(-1).overrode], ['The owner decided to build ahead', 'Only a task that is to do can be taken. It waits on: The design.']);

  // Finished without being taken; a status changed with why; a done check changed only with why.
  const tables = await add({ title: 'The tables' });
  assert.equal(textOf(await callTool(builder, 'tracker_finish_task', { id: tables.id, result: '12 pass' })), `Finished task ${tables.id}: done, “12 pass”.`);
  assert.equal(textOf(await callTool(builder, 'tracker_task_status', { id: design.id, status: 'decide', because: 'Waits on the client’s photos' })), `Task ${design.id} is decide now, because: Waits on the client’s photos`);
  const noResult = await callTool(builder, 'tracker_task_status', { id: design.id, status: 'done', because: 'x' });
  assert.deepEqual([noResult.isError, textOf(noResult)], [true, 'It has no result, so nothing says it is finished. Say the result of its done check (result).']);
  const unsaid = await callTool(builder, 'tracker_change', { kind: 'tasks', id: design.id, fields: { doneCheck: 'npm run test:e2e passes' } });
  assert.deepEqual([unsaid.isError, textOf(unsaid)], [true, 'Say why its done check changes (because): a check is decided before the work, so changing it is kept with its reason.']);
  assert.match(textOf(await callTool(builder, 'tracker_change', { kind: 'tasks', id: design.id, fields: { doneCheck: 'npm run test:e2e passes' }, because: 'The flow is the check' })), /^Changed tasks t-.*; it is version \d+ now\.$/);
  assert.deepEqual((await history(design.id)).map((c) => c.reason), ['Waits on the client’s photos', 'The flow is the check']);
});

test('a tool’s arguments are checked against its schema before anything runs, in words a model can correct itself from', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const key = await agentKey(ada, 'Builder', 'work');
  const cases = [
    ['tracker_find', {}, 'text is needed.'],
    ['tracker_find', { text: '' }, 'text can’t be empty.'],
    ['tracker_find', { text: 'x'.repeat(201) }, 'text must be at most 200 characters.'],
    ['tracker_find', { text: 7 }, 'text must be text.'],
    ['tracker_find', { text: 'a', more: true }, 'more isn’t one it takes; it takes text.'],
    ['tracker_overview', { anything: 1 }, 'anything isn’t one it takes: it takes none.'],
    // The kinds the Tracker holds: the plan's three, and any its modules add.
    ['tracker_item', { kind: '../me/keys', id: 'x' }, `kind must be one of ${itemsOf(MODULES).kinds.join(', ')}.`],
    ['tracker_add_task', { title: 'X', week: 'next week' }, 'week must be an ISO week, YYYY-Www.'],
    ['tracker_add_task', { title: 'X', end: 'Friday' }, 'end must be a day, YYYY-MM-DD.'],
    ['tracker_change', { kind: 'tasks', id: 't-1', fields: {} }, 'fields must name at least one field.'],
    ['tracker_change', { kind: 'tasks', id: 't-1', fields: [] }, 'fields must be an object.'],
    ['tracker_finish_task', { id: 't-1', result: 'ok', status: 'finished' }, 'status must be one of done, qa, approved.'],
    ['tracker_task_status', { id: 't-1', status: 'done' }, 'because is needed.'],
    ['tracker_task_status', { id: 't-1', status: 'blocked', because: 'x' }, 'status must be one of todo, doing, qa, approved, done, decide.'],
    ['tracker_take_task', { id: 't-1', because: '' }, 'because can’t be empty.'],
  ];
  for (const [name, args, words] of cases) {
    const result = await callTool(key, name, args);
    assert.deepEqual([result.isError, textOf(result)], [true, words], `${name} ${JSON.stringify(args)}`);
  }
  // Past the schema, the Tracker's calls check again, in their own words.
  const wrong = await callTool(key, 'tracker_add_task', { title: 'X', end: '2026-02-31' });
  assert.equal(wrong.isError, true);
  assert.equal((await t.ok(await t.call(ada, '/api/tracker'))).tasks.length, 0, 'nothing was added');
});

test('a wrong key, no key, a cookie, another kind of key, plain http for an agent and the company’s Tracker are refused before any message is read', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const key = await agentKey(ada, 'Builder', 'work');
  const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } };
  const refusal = async (got, status, message) => {
    assert.deepEqual([got.status, got.body], [status, { jsonrpc: '2.0', error: { code: -32000, message } }]);
    if (status === 401) assert.equal(got.headers.get('www-authenticate'), 'Bearer realm="tracker"');
  };
  await refusal(await post(`pma_${'0'.repeat(64)}`, init), 401, KEY_SAYS.agentRefused);
  await refusal(await post(`pmp_${'0'.repeat(64)}`, init), 401, KEY_SAYS.refused);
  await refusal(await post(null, init), 401, MCP_SAYS.noKey);
  await refusal(await post(null, init, { headers: { Cookie: ada.cookie } }), 401, MCP_SAYS.noKey);
  await refusal(await post(`pmc_${'0'.repeat(64)}`, init), 401, MCP_SAYS.noKey);
  await refusal(await post(`pmt_${'0'.repeat(64)}`, init), 401, MCP_SAYS.noKey);
  await refusal(await post(key, init, { headers: { 'X-Forwarded-Proto': 'http' } }), 403, KEY_SAYS.agentPlainHttp);
  assert.equal((await post(key, init, { headers: { 'X-Forwarded-Proto': 'https' } })).status, 200);
  assert.equal((await post(await personalKey(dev), init, { headers: { 'X-Forwarded-Proto': 'http' } })).status, 200, 'a person’s own key isn’t held to https, as on the REST calls');
  // Another site's page is refused (the transport's rule against DNS rebinding); the Tracker's own pages may call.
  await refusal(await post(key, init, { headers: { Origin: 'https://evil.example' } }), 403, MCP_SAYS.origin);
  assert.equal((await post(key, init, { headers: { Origin: t.base } })).status, 200);
  // A removed agent's key ends here too.
  const { id } = (await t.ok(await t.call(ada, '/api/agents'))).agents[0];
  await t.ok(await t.send(ada, 'DELETE', `/api/agents/${id}`));
  await refusal(await post(key, init), 401, KEY_SAYS.agentRefused);

  // The company's Tracker: staff's own keys work; an agent the data holds anyway is refused.
  const staff = await company.person('Sam Staff', 'admin', { email: 'sam@ours.example' });
  assert.deepEqual((await rpc(await personalKey(staff, company), 'tools/list', undefined, { on: company })).body.result.tools.map((x) => x.name), [...READ, 'tracker_comment', ...WORK]);
  const stray = `pma_${randomBytes(32).toString('hex')}`;
  await company.db.pool.query("INSERT INTO people (id, name, role, agent_scope) VALUES ('a-bot', 'Bot', 'agent', 'work')");
  await company.db.pool.query("INSERT INTO personal_keys (id, person_id, key_hash, last4, label) VALUES ('k-bot', 'a-bot', $1, 'x', 'agent')", [createHash('sha256').update(stray).digest('hex')]);
  await refusal(await post(stray, init, { on: company }), 403, KEY_SAYS.agentCompany);
});

test('a malformed request is told what is wrong, in JSON-RPC, and changes nothing', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const key = await agentKey(ada, 'Builder', 'work');
  const error = (got) => [got.status, got.body.error.code, got.body.error.message];
  assert.deepEqual(error(await post(key, null, { raw: '{"jsonrpc": "2.0", "id": 1, "method": ' })), [400, -32700, PROTOCOL_SAYS.notJson]);
  assert.deepEqual(error(await post(key, null, { raw: '"a string"' })), [400, -32700, PROTOCOL_SAYS.notJson], 'a JSON value that is no message');
  assert.deepEqual(error(await post(key, [{ jsonrpc: '2.0', id: 1, method: 'ping' }])), [400, -32600, MCP_SAYS.batch]);
  assert.deepEqual(error(await post(key, { id: 1, method: 'ping' })), [400, -32600, PROTOCOL_SAYS.notMessage], 'no jsonrpc');
  assert.deepEqual(error(await post(key, { jsonrpc: '2.0', id: 1 })), [400, -32600, PROTOCOL_SAYS.notMessage], 'no method, and no result');
  assert.deepEqual(error(await post(key, { jsonrpc: '2.0', id: { x: 1 }, method: 'ping' })), [400, -32600, PROTOCOL_SAYS.badId]);
  assert.deepEqual(error(await post(key, { jsonrpc: '2.0', id: null, method: 'ping' })), [400, -32600, PROTOCOL_SAYS.badId]);
  assert.deepEqual(error(await rpc(key, 'resources/list')), [200, -32601, 'There’s no method resources/list.']);
  for (const params of [undefined, { arguments: {} }, { name: 'tracker_find', arguments: 'text' }, { name: 'tracker_find', arguments: [] }]) {
    assert.deepEqual(error(await rpc(key, 'tools/call', params)), [200, -32602, PROTOCOL_SAYS.badCall], JSON.stringify(params));
  }
  assert.deepEqual(error(await rpc(key, 'tools/list', undefined, { headers: { 'MCP-Protocol-Version': '2024-11-05' } })), [400, -32000, MCP_SAYS.version]);
  assert.deepEqual(error(await post(key, null, { raw: 'ping', headers: { 'Content-Type': 'text/plain' } })), [415, -32000, MCP_SAYS.notJson]);
  assert.deepEqual(error(await post(key, null, { raw: '{}', headers: { 'Content-Type': 'application/json; charset=latin1' } })), [415, -32000, MCP_SAYS.unreadable]);
  const big = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tracker_find', arguments: { text: 'x'.repeat(70_000) } } };
  assert.deepEqual(error(await post(key, big)), [413, -32000, MCP_SAYS.tooBig]);
  // Only its own address is the endpoint: the router's looser matches are no endpoint at all.
  for (const path of ['/MCP', '/mcp/']) {
    const res = await fetch(`${t.base}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Origin: t.base }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal(res.status, 404, path);
  }
  // No stream to open, no session to end.
  for (const method of ['GET', 'DELETE', 'PUT']) {
    const res = await fetch(`${t.base}/mcp`, { method, headers: { Authorization: `Bearer ${key}` } });
    assert.deepEqual([res.status, res.headers.get('allow'), (await res.json()).error.message], [405, 'POST', MCP_SAYS.noStream], method);
  }
  assert.equal((await t.ok(await t.call(ada, '/api/tracker'))).tasks.length, 0);
});

test(`a key makes at most ${LIMIT} requests a minute here, then is told when to come back`, async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const key = await agentKey(ada, 'Busy', 'read');
  const other = await agentKey(ada, 'Calm', 'read');
  // The count is by the clock's minute: start well inside one, so the calls below all fall in it.
  const into = Date.now() % 60_000;
  if (into > 45_000) await new Promise((r) => setTimeout(r, 60_100 - into));
  for (let i = 0; i < LIMIT; i += 1) assert.equal((await rpc(key, 'ping')).status, 200, `call ${i + 1}`);
  const over = await rpc(key, 'ping');
  assert.deepEqual([over.status, over.body.error.message], [429, MCP_SAYS.tooMany]);
  assert.ok(Number(over.headers.get('retry-after')) >= 1 && Number(over.headers.get('retry-after')) <= 60);
  assert.equal((await rpc(other, 'ping')).status, 200, 'another key has its own count');
});
