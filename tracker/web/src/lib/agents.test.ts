import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AGENT_NAME_MAX, addedWords, agentDraftOf, cantWords, connectionOf, connectsWords, scopeWordsOf } from './agents.ts';

test('each scope has a name and a line in plain words, in the server’s order', () => {
  const { scopes, label, says } = scopeWordsOf();
  assert.deepEqual(scopes, ['read', 'comment', 'work', 'client']);
  assert.deepEqual(scopes.map((s) => label[s]), ['Read', 'Read and comment', 'Work the plan', 'Read what a client sees']);
  assert.equal(says.read, 'Reads the plan, its tasks, comments and alerts. Changes nothing.');
  assert.equal(says.comment, 'Reads everything, and comments on tasks and other items.');
  assert.equal(says.work, 'Also adds and changes tasks, can be given a task, and takes and finishes tasks.');
  // The key a channel answerer holds: what it may say is what a client reads on the page.
  assert.equal(says.client, 'Reads the plan as a client sees it, without engineering’s queue, with its comments and alerts. Comments on nothing and changes nothing.');
  for (const s of scopes) assert.match(says[s], /^[A-Z].*\.$/, s);
});

test('a module’s scope comes before client’s, and what it adds to work ends work’s line', () => {
  const bell = { scope: 'bell' as never, label: 'Ring the bell', says: 'Rings the bell. Changes nothing.' };
  const { scopes, label, says } = scopeWordsOf([bell], ['rings the bell', 'hears it']);
  assert.deepEqual(scopes, ['read', 'comment', 'work', 'bell', 'client']);
  assert.equal(label[bell.scope], 'Ring the bell');
  assert.equal(says[bell.scope], 'Rings the bell. Changes nothing.');
  assert.equal(says.work, 'Also adds and changes tasks, can be given a task, takes and finishes tasks, rings the bell, and hears it.');
});

test('a new agent is a name, trimmed and its spaces made one, and a scope', () => {
  assert.deepEqual(agentDraftOf({ name: '  Release   bot ', scope: 'work' }), { fields: { name: 'Release bot', scope: 'work' } });
  assert.deepEqual(agentDraftOf({ name: '   ', scope: 'read' }), { error: 'Give the agent a name: what it is, say “Release bot”.' });
  assert.deepEqual(agentDraftOf({ name: 'x'.repeat(AGENT_NAME_MAX + 1), scope: 'read' }), { error: `An agent’s name is at most ${AGENT_NAME_MAX} characters.` });
  assert.ok('fields' in agentDraftOf({ name: 'é'.repeat(AGENT_NAME_MAX), scope: 'read' }), 'counted in characters');
});

test('who added an agent and when; the year only when it isn’t this one', () => {
  const now = new Date('2026-11-27T12:00:00Z');
  assert.equal(addedWords({ createdAt: '2026-11-27T10:00:00Z', createdBy: { id: 'p1', name: 'Ada Admin' } }, now), 'Ada Admin, Nov 27');
  assert.equal(addedWords({ createdAt: '2025-03-02T10:00:00Z', createdBy: null }, now), 'Mar 2, 2025');
  assert.equal(addedWords({ createdAt: '2026-11-27T10:00:00Z', createdBy: { id: 'p1', name: null } }, now), 'Nov 27');
});

test('a program connects to the Tracker’s MCP endpoint with its key in a header; the curl lists its tools', () => {
  const c = connectionOf('https://tracker.example.com', 'pma_abc');
  assert.deepEqual([c.url, c.header], ['https://tracker.example.com/mcp', 'Authorization: Bearer pma_abc']);
  assert.equal(c.curl, `curl -s https://tracker.example.com/mcp -H 'Authorization: Bearer pma_abc' -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`);
});

test('Agents says what an agent can’t do: engineering and People, after what a module adds', () => {
  assert.equal(cantWords(), 'see engineering or change People');
  assert.equal(cantWords(['ring a bell']), 'ring a bell, see engineering or change People');
  assert.equal(cantWords(['ring a bell', 'file a form']), 'ring a bell, file a form, see engineering or change People');
});

test('Agents says how the program connects: over https, or from this machine on a Tracker it alone reaches (LOCAL_ONLY)', () => {
  assert.equal(connectsWords(), 'Its program connects to this Tracker’s MCP endpoint with the key in a header, over https.');
  assert.equal(connectsWords(false), connectsWords());
  assert.equal(connectsWords(true), 'Its program connects to this Tracker’s MCP endpoint with the key in a header, from this machine: this Tracker takes an agent’s key over plain HTTP at http://localhost alone, never from another machine.');
  assert.doesNotMatch(connectsWords(true), /over https/);
});
