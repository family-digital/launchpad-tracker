// Agents' rules (`server/agents.js`), pure: what an admin may name one and give it, and an agent
// as People lists it. The calls are `integration/agents.test.js`'s.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AGENT_NAME_MAX, AGENT_SAYS, agentAnswer, agentNameOf, parseAgent, parseAgentScope } from '../server/agents.js';
import { AGENT_SCOPES } from '../server/people.js';
import { AGENT_KEY_PREFIX, KEY_PLAIN_HTTP, KEY_REFUSED, KEY_SAYS, agentKeyOf, claimedKey } from '../server/personalKeys.js';

test('an agent’s name is trimmed, its spaces made one, 1 to 60 characters, no control character', () => {
  assert.equal(agentNameOf('  Release \t  bot '), 'Release bot');
  assert.equal(agentNameOf('é'.repeat(AGENT_NAME_MAX)), 'é'.repeat(AGENT_NAME_MAX), 'counted in characters');
  for (const bad of ['', '   ', 'x'.repeat(AGENT_NAME_MAX + 1), 'Bot\u0000', 'Bot\u007f', 7, null, undefined]) assert.equal(agentNameOf(bad), null, JSON.stringify(bad));
});

test('a new agent is a name and a scope, nothing else; a change is a scope alone', () => {
  assert.deepEqual(parseAgent({ name: ' Bot ', scope: 'work' }), { value: { name: 'Bot', scope: 'work' } });
  assert.deepEqual(parseAgent({ name: 'Bot', scope: 'root' }), { error: AGENT_SAYS.scope });
  assert.deepEqual(parseAgent({ name: '', scope: 'read' }), { error: AGENT_SAYS.name });
  for (const bad of [null, 'Bot', [], { name: 'Bot', scope: 'read', abilities: ['people.invite'] }]) assert.deepEqual(parseAgent(bad), { error: AGENT_SAYS.only }, JSON.stringify(bad));
  assert.deepEqual(parseAgentScope({ scope: 'comment' }), { value: 'comment' });
  assert.deepEqual(parseAgentScope({ scope: 'admin' }), { error: AGENT_SAYS.scope });
  for (const bad of [null, [], { scope: 'read', name: 'New' }]) assert.deepEqual(parseAgentScope(bad), { error: AGENT_SAYS.onlyScope }, JSON.stringify(bad));
});

test('an agent as People lists it: its scope’s abilities, who made it, its key’s last 4 and its use, never a key', () => {
  const row = { id: 'a1', name: 'Bot', agent_scope: 'comment', created_at: '2026-11-27T10:00:00Z', invited_by: 'p1', invited_by_name: 'Ada', key_last4: 'abcd', key_created_at: '2026-11-27T10:00:00Z', key_last_used_at: null };
  assert.deepEqual(agentAnswer(row), {
    id: 'a1', name: 'Bot', scope: 'comment', abilities: ['tracker.read', 'queue.read', 'comment.write'], createdAt: '2026-11-27T10:00:00.000Z',
    createdBy: { id: 'p1', name: 'Ada' }, key: { last4: 'abcd', createdAt: '2026-11-27T10:00:00.000Z', lastUsedAt: null },
  });
  const bare = agentAnswer({ ...row, invited_by: null, key_last4: null });
  assert.deepEqual([bare.createdBy, bare.key], [null, null], 'its maker gone, and no live key');
  assert.deepEqual(agentAnswer({ ...row, invited_by_name: undefined }).createdBy, { id: 'p1', name: null });
  agentAnswer(row).abilities.push('item.write');
  assert.deepEqual(agentAnswer(row).abilities, ['tracker.read', 'queue.read', 'comment.write'], 'a copy: the table can’t be changed through it');
});

test('the client scope is one an admin may give or change to: parsed, named in the refusal, and listed with tracker.read alone', () => {
  assert.deepEqual(parseAgent({ name: 'Channel answerer', scope: 'client' }), { value: { name: 'Channel answerer', scope: 'client' } });
  assert.deepEqual(parseAgentScope({ scope: 'client' }), { value: 'client' });
  assert.equal(AGENT_SAYS.scope, `Say what it may do: ${AGENT_SCOPES.join(', ')}.`, 'each scope this Tracker offers, in order');
  const row = { id: 'a2', name: 'Channel answerer', agent_scope: 'client', created_at: '2026-11-27T10:00:00Z', invited_by: 'p1', invited_by_name: 'Ada', key_last4: 'abcd', key_created_at: '2026-11-27T10:00:00Z', key_last_used_at: null };
  assert.deepEqual([agentAnswer(row).scope, agentAnswer(row).abilities], ['client', ['tracker.read']]);
});

test('an agent’s key is pma_ and 64 hex characters, claimed by its prefix and told apart from every other kind', () => {
  const key = `${AGENT_KEY_PREFIX}${'a1'.repeat(32)}`;
  assert.equal(agentKeyOf(`Bearer ${key}`), key);
  assert.equal(agentKeyOf(`Bearer ${key}x`), null);
  assert.deepEqual(claimedKey(`Bearer ${key}`), { kind: 'agent', key });
  assert.deepEqual(claimedKey('Bearer pma_short'), { kind: 'agent', key: null });
  assert.deepEqual(claimedKey(`Bearer pmp_${'0'.repeat(64)}`), { kind: 'personal', key: `pmp_${'0'.repeat(64)}` });
  assert.deepEqual(claimedKey(`Bearer pmc_${'0'.repeat(64)}`), { kind: 'collector', key: `pmc_${'0'.repeat(64)}` });
  for (const none of [undefined, '', `Bearer pmt_${'0'.repeat(64)}`, `Basic ${key}`, key]) assert.equal(claimedKey(none), null, String(none));
  assert.deepEqual([KEY_REFUSED.agent, KEY_PLAIN_HTTP.agent], [KEY_SAYS.agentRefused, KEY_SAYS.agentPlainHttp]);
});
