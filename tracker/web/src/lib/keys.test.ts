import assert from 'node:assert/strict';
import { test } from 'node:test';

import { keyWords, mcpCommand, mcpName, mcpRemoveCommand, usedWords } from './keys.ts';

test('the Claude Code command names this Tracker’s own MCP endpoint and the key, under this Tracker’s own name, for every folder: no checkout needed', () => {
  assert.equal(mcpCommand('https://harbor.tracker.example', 'pmp_abc'), 'claude mcp add --transport http --scope user tracker-harbor https://harbor.tracker.example/mcp --header "Authorization: Bearer pmp_abc"');
  assert.equal(mcpRemoveCommand('https://harbor.tracker.example'), 'claude mcp remove --scope user tracker-harbor');
});

test('each Tracker’s server has a name of its own, so a second Tracker doesn’t replace the first', () => {
  const cases = [
    ['https://harbor.tracker.example', 'tracker-harbor'],
    ['https://juniper-checks.tracker.example', 'tracker-juniper-checks'],
    ['https://harbor.trackers.harbor.example', 'tracker-harbor-trackers'],
    ['https://studio.example', 'tracker-studio'],
    ['https://tracker.example.com', 'tracker-example'],
    ['https://tracker.client.co.example', 'tracker-client'],
    ['https://www.example.com', 'tracker-example'],
    ['http://localhost:5173', 'tracker-localhost-5173'],
    ['http://127.0.0.1:4310', 'tracker-127-0-0-1-4310'],
    ['http://[::1]:4310', 'tracker-1-4310'],
    ['https://Ünïcode.example.com', 'tracker-xn-ncode-cta3g'],
  ];
  for (const [origin, name] of cases) assert.equal(mcpName(origin), name, origin);
  assert.notEqual(mcpName('https://tracker.one.example'), mcpName('https://tracker.two.example'));
  for (const [origin] of cases) assert.match(mcpName(origin), /^tracker-[a-z0-9]+(-[a-z0-9]+)*$/, origin);
});

test('the Claude Code dialog says what a key lets one’s Claude Code do: read and comment, and what a module adds between', () => {
  assert.equal(keyWords(), 'A key lets your own Claude Code read this Tracker and comment, as you, with your role. Make one for each machine; revoke it here when you’re done with it.');
  assert.equal(keyWords(['file a form', 'ring a bell']), 'A key lets your own Claude Code read this Tracker, file a form, ring a bell and comment, as you, with your role. Make one for each machine; revoke it here when you’re done with it.');
});

test('when a key was last used, from never to days', () => {
  const now = new Date('2026-11-19T12:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  assert.equal(usedWords(null, now), 'Not used yet');
  assert.equal(usedWords(ago(30_000), now), 'Used just now');
  assert.equal(usedWords(ago(5 * 60_000), now), 'Used 5 minutes ago');
  assert.equal(usedWords(ago(60 * 60_000), now), 'Used 1 hour ago');
  assert.equal(usedWords(ago(5 * 3_600_000), now), 'Used 5 hours ago');
  assert.equal(usedWords(ago(26 * 3_600_000), now), 'Used 1 day ago');
  assert.equal(usedWords(ago(72 * 3_600_000), now), 'Used 3 days ago');
});
