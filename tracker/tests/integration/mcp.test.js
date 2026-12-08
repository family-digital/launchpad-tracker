// The Tracker for Claude Code: the real MCP server (`mcp/server.js`) run as
// Claude Code runs it, over stdio, against a running Tracker with a personal
// key. Its tools follow the key's person's role, and what they say is the
// Tracker's.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { after, before, beforeEach, test } from 'node:test';

import { instructionsOf } from '../../server/mcp/protocol.js';
import { startTracker } from './harness.js';

let t;
before(async () => {
  t = await startTracker('mcp');
});
after(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.reset();
});

/** The MCP server as Claude Code starts it, for `key`: `request(method, params)`, `close()`. */
function mcp(key, env = {}) {
  const child = spawn(process.execPath, ['mcp/server.js'], { env: { ...process.env, TRACKER_URL: t.base, TRACKER_KEY: key, TRACKER_POLL_MS: '10', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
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
    notify: (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`),
    close: () => new Promise((resolve) => {
      child.on('exit', (code) => resolve({ code, stderr }));
      child.stdin.end();
    }),
    child,
  };
}
const keyFor = async (who) => (await t.ok(await t.send(who, 'POST', '/api/me/keys', { label: 'Claude Code' }), 201)).key;
const textOf = (answer) => answer.result.content.map((c) => c.text).join('\n');

test('Claude Code starts it, and it offers a client the tools to read, find and comment, and none that change an item', async () => {
  const kate = await t.person('Kate Client', 'client');
  const server = mcp(await keyFor(kate));
  const init = await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '3' } });
  assert.deepEqual([init.result.protocolVersion, init.result.serverInfo.name, Object.keys(init.result.capabilities)], ['2025-06-18', 'tracker', ['tools']]);
  assert.equal(init.result.instructions, instructionsOf(), 'the Tracker’s words, then its modules’');
  server.notify('notifications/initialized');
  assert.deepEqual((await server.request('ping')).result, {});
  const { tools } = (await server.request('tools/list')).result;
  assert.deepEqual(tools.map((x) => x.name), ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item', 'tracker_comment']);
  const refused = await server.request('tools/call', { name: 'tracker_add_task', arguments: { title: 'Mine' } });
  assert.deepEqual([refused.result.isError, textOf(refused)], [true, 'There’s no tool tracker_add_task for you here.']);
  assert.equal((await server.request('nothing/here')).error.code, -32601);
  assert.equal((await server.close()).code, 0);
});

test('the team’s Claude Code reads the plan, finds an item, adds a task, changes it from its current version and comments, all as its person', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const goal = await t.ok(await t.send(dev, 'POST', '/api/tracker/goals', { name: 'Content pipeline' }), 201);
  const server = mcp(await keyFor(dev));
  await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  assert.ok((await server.request('tools/list')).result.tools.some((x) => x.name === 'tracker_change'));

  const added = await server.request('tools/call', { name: 'tracker_add_task', arguments: { title: 'Import the old audio', goal: goal.id, status: 'doing' } });
  assert.match(textOf(added), /^Added task t-[0-9a-f]{12}: Import the old audio \(http:\/\/127\.0\.0\.1:\d+\/\?task=t-/);
  const task = (await t.ok(await t.call(dev, '/api/tracker'))).tasks[0];
  assert.deepEqual([task.createdBy, task.setBy, task.goal], [dev.id, 'person', goal.id]);

  const changed = await server.request('tools/call', { name: 'tracker_change', arguments: { kind: 'tasks', id: task.id, fields: { status: 'done' } } });
  assert.equal(textOf(changed), `Changed tasks ${task.id}; it is version 2 now.`);
  const wrong = await server.request('tools/call', { name: 'tracker_change', arguments: { kind: 'tasks', id: task.id, fields: { status: 'finished' } } });
  assert.deepEqual([wrong.result.isError, textOf(wrong)], [true, "Task's status must be one of todo, doing, qa, approved, done, decide."], 'the Tracker’s own words');

  const overview = textOf(await server.request('tools/call', { name: 'tracker_overview', arguments: {} }));
  assert.match(overview, /^The project: 1 goals, 1 tasks \(1 done, 0 in progress/);
  assert.match(overview, /No open alerts\./);
  const found = JSON.parse(textOf(await server.request('tools/call', { name: 'tracker_find', arguments: { text: 'old AUDIO' } })));
  assert.deepEqual(found.map((x) => [x.kind, x.id, x.status]), [['tasks', task.id, 'done']]);
  assert.match(textOf(await server.request('tools/call', { name: 'tracker_find', arguments: { text: 'nothing like it' } })), /^Nothing on the Tracker holds/);

  assert.equal(textOf(await server.request('tools/call', { name: 'tracker_comment', arguments: { kind: 'tasks', id: task.id, body: 'Done from Claude Code.' } })), `Commented on tasks ${task.id}.`);
  const item = textOf(await server.request('tools/call', { name: 'tracker_item', arguments: { kind: 'tasks', id: task.id } }));
  assert.match(item, /^task t-.*: Import the old audio/);
  assert.match(item, /- Dev Lee: Done from Claude Code\./);
  const none = await server.request('tools/call', { name: 'tracker_item', arguments: { kind: 'tasks', id: 't-nothing' } });
  assert.equal(none.result.isError, true);
  await server.close();
});

test('an agent’s key works over stdio too: it is offered its scope’s tools, the same as the Tracker’s own endpoint offers, and works the plan as itself', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const { key, agent } = await t.ok(await t.send(ada, 'POST', '/api/agents', { name: 'Builder', scope: 'work' }), 201);
  const task = await t.ok(await t.send(dev, 'POST', '/api/tracker/tasks', { title: 'The tables', doneCheck: 'npm test passes', owner: agent.id }), 201);
  const server = mcp(key);
  await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  const overStdio = (await server.request('tools/list')).result.tools;
  const hosted = await (await fetch(`${t.base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json();
  assert.deepEqual(overStdio, hosted.result.tools, 'one definition, both ways in');
  assert.equal(JSON.parse(textOf(await server.request('tools/call', { name: 'tracker_next_task', arguments: {} }))).id, task.id);
  assert.match(textOf(await server.request('tools/call', { name: 'tracker_take_task', arguments: { id: task.id } })), /^You have task t-.* now: doing\./);
  assert.match(textOf(await server.request('tools/call', { name: 'tracker_finish_task', arguments: { id: task.id, result: 'It passes' } })), /: done, “It passes”\.$/);
  assert.equal(textOf(await server.request('tools/call', { name: 'tracker_next_task', arguments: {} })), 'Nothing is ready to take.');
  assert.match(textOf(await server.request('tools/call', { name: 'tracker_my_tasks', arguments: {} })), /^You own no task that isn’t done\./);
  assert.equal((await server.request('tools/call', { name: 'tracker_find', arguments: { words: 'x' } })).result.isError, true, 'its arguments checked, as the endpoint checks them');
  assert.deepEqual((await server.request('nothing', {})).error.code, -32601);
  await server.close();
});

test('a wrong key is told so when Claude Code asks for the tools, and it won’t start without its settings', async () => {
  const server = mcp(`pmp_${'0'.repeat(64)}`);
  await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  const listed = await server.request('tools/list');
  assert.deepEqual([listed.error.code, listed.error.message], [-32603, 'That key is wrong or revoked. Make a new one on the Tracker’s page.']);
  await server.close();
  const unset = mcp('not-a-key');
  const { code, stderr } = await unset.close();
  assert.deepEqual([code, stderr.trim()], [1, 'Set TRACKER_URL (the Tracker’s address) and TRACKER_KEY (a key you made on its page, pmp_…, or an agent’s, pma_…).']);
});

test('it won’t send a key over plain http to another machine: it stops before the first call, saying why', async () => {
  const key = await keyFor(await t.person('Dev Lee', 'team'));
  for (const url of ['http://192.0.2.10:3000', 'http://tracker.example.com']) {
    const { code, stderr } = await mcp(key, { TRACKER_URL: url }).close();
    assert.deepEqual([code, stderr.trim()], [1, `${url} is not https: a key is never sent in the clear. Use its https address.`], url);
  }
  const { code, stderr } = await mcp(key, { TRACKER_URL: 'ftp://tracker.example.com' }).close();
  assert.deepEqual([code, stderr.trim()], [1, 'TRACKER_URL should be the Tracker’s address, https://…, not "ftp://tracker.example.com".']);
  assert.equal((await mcp(key, { TRACKER_URL: 'https://tracker.example.com' }).close()).code, 0, 'https starts, and nothing is called until asked');
});
