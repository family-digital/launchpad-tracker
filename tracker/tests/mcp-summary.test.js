// What the Tracker's MCP server says to Claude Code, pure (`server/mcp/summary.js`):
// weeks, links, the open alerts, the plan in brief, a search, one item. The
// servers, over stdio and hosted, are `integration/mcp.test.js`'s and `integration/mcp-http.test.js`'s.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findIn, itemOf, linkOf, openAlerts, overviewOf, weekKey } from '../server/mcp/summary.js';
import { itemsOf } from '../server/tracker/model.js';

const BASE = 'https://tracker.example.com';
const task = (id, data) => ({ id, status: 'todo', removed: false, proposed: false, ...data });
const tracker = {
  goals: [{ id: 'g-1', name: 'Content pipeline', removed: false, proposed: false }],
  tasks: [
    task('t-1', { title: 'Import the old audio', status: 'doing', week: '2026-W47', owner: 'p-1' }),
    task('t-2', { title: 'Name each file', status: 'done', week: '2026-W47' }),
    task('t-3', { title: 'A proposal', proposed: true, week: '2026-W47' }),
    task('t-4', { title: 'Removed audio work', removed: true }),
  ],
  dates: [{ id: 'm-1', kind: 'milestone', title: 'Internal beta', status: 'open', target: '2026-12-01', removed: false, proposed: false }],
  names: { 'p-1': 'Dev Lee' },
  run: { ranAt: '2026-11-19T12:13:00.000Z', note: 'Nothing new.' },
};
/** The Tracker's items with a stand-in module's kind, `bells`, which links to the bells' page. */
const ringing = {
  ...itemsOf(),
  kinds: ['goals', 'tasks', 'dates', 'bells'],
  nouns: { ...itemsOf().nouns, bells: 'bell' },
  link: (kind, item) => (kind === 'bells' ? `/bells?b=${encodeURIComponent(item.id)}` : itemsOf().link(kind, item)),
};
const rung = { ...tracker, bells: [{ id: 'b-1', title: 'Noon beta', status: 'open', removed: false, proposed: true }] };

test('a day’s ISO week, across a year’s turn', () => {
  assert.deepEqual(['2026-11-19', '2026-12-28', '2027-01-03', '2027-01-04', '2026-01-01'].map(weekKey), ['2026-W47', '2026-W53', '2026-W53', '2027-W01', '2026-W01']);
});

test('each kind’s link is the page’s own deep link', () => {
  assert.equal(linkOf(BASE, 'tasks', { id: 't 1' }), `${BASE}/?task=t%201`);
  assert.equal(linkOf(BASE, 'goals', { id: 'g-1' }), `${BASE}/?goal=g-1`);
  assert.equal(linkOf(BASE, 'dates', { id: 'm-1', kind: 'milestone' }), BASE);
  assert.equal(linkOf(BASE, 'bells', { id: 'b 1' }, ringing), `${BASE}/bells?b=b%201`, 'a module’s kind where it says');
  assert.equal(linkOf(BASE, 'tasks', { id: 't-1' }, ringing), `${BASE}/?task=t-1`);
});

test('the open alerts alone, each with a full link', () => {
  const alerts = [
    { words: 'Card form was to end Nov 18.', kind: 'behind', href: '/?task=t-1', resolvedAt: null },
    { words: 'Done now.', kind: 'quiet', href: '/?task=t-2', resolvedAt: '2026-11-18T00:00:00Z' },
    { words: 'A promise nothing tracks.', kind: 'agent', href: null, resolvedAt: null },
  ];
  assert.deepEqual(openAlerts(alerts, BASE).map((a) => [a.words, a.link]), [['Card form was to end Nov 18.', `${BASE}/?task=t-1`], ['A promise nothing tracks.', null]]);
});

test('the plan in brief: counts without removed or proposed work, this week by owner, proposals, alerts and the last run', () => {
  const text = overviewOf({ tracker, project: { name: 'Meridian', client: 'Meridian' }, alerts: [{ words: 'Card form is late.', href: '/?task=t-1', resolvedAt: null }], base: BASE, today: '2026-11-19' });
  assert.match(text, /^Meridian \(for Meridian\): 1 goals, 2 tasks \(1 done, 1 in progress, 0 not started, 0 to decide\)\./);
  assert.match(text, /This week \(2026-W47\): \n- \[doing\] Import the old audio, Dev Lee \(https:\/\/tracker\.example\.com\/\?task=t-1\)\n- \[done\] Name each file, no owner/);
  assert.match(text, /1 proposal from the agent waiting/);
  assert.match(text, /Open alerts \(1\):\n- Card form is late\. \(https:\/\/tracker\.example\.com\/\?task=t-1\)/);
  assert.match(text, /The agent's last run \(2026-11-19\): Nothing new\./);
  const quiet = overviewOf({ tracker: { ...tracker, tasks: [], run: null }, project: { name: 'P', client: '' }, alerts: [], base: BASE, today: '2026-11-19' });
  assert.match(quiet, /^P: 1 goals, 0 tasks/);
  assert.match(quiet, /nothing planned\./);
  assert.match(quiet, /No open alerts\./);
  assert.match(overviewOf({ tracker: rung, project: { name: 'P', client: '' }, alerts: [], base: BASE, today: '2026-11-19', items: ringing }), /2 proposals from the agent waiting/, 'a module’s items proposed count too');
});

test('finding holds every word, any case, any kind, never a removed item', () => {
  assert.deepEqual(findIn(tracker, 'AUDIO', BASE).map((f) => f.id), ['t-1']);
  assert.deepEqual(findIn(tracker, 'beta', BASE)[0], { kind: 'dates', id: 'm-1', title: 'Internal beta', status: 'open', proposed: false, link: BASE });
  assert.deepEqual(findIn(rung, 'beta', BASE, ringing).map((f) => [f.kind, f.id, f.link]), [['dates', 'm-1', BASE], ['bells', 'b-1', `${BASE}/bells?b=b-1`]], 'a module’s kind, searched and linked');
  assert.deepEqual(findIn(rung, 'noon', BASE).map((f) => f.id), [], 'a kind the Tracker doesn’t hold isn’t searched');
  assert.deepEqual(findIn(tracker, 'old pipeline', BASE), []);
  assert.equal(findIn({ ...tracker, tasks: Array.from({ length: 40 }, (_, i) => task(`t-${i}`, { title: 'same' })) }, 'same', BASE).length, 25);
});

test('one item: its link, its fields that say something, and its comments by name', () => {
  const text = itemOf({ tracker, kind: 'tasks', id: 't-1', base: BASE, comments: [{ author: 'p-1', body: 'Started.', resolved: true }, { author: 'p-9', body: 'Who?' }] });
  assert.match(text, /^task t-1: Import the old audio \(https:\/\/tracker\.example\.com\/\?task=t-1\)/);
  assert.doesNotMatch(text, /"removed"/, 'false and empty fields left out');
  assert.match(text, /- Dev Lee \(resolved\): Started\.\n- Someone: Who\?/);
  assert.equal(itemOf({ tracker, kind: 'tasks', id: 't-none', base: BASE, comments: [] }), null);
  assert.match(itemOf({ tracker, kind: 'goals', id: 'g-1', base: BASE, comments: [] }), /No comments\./);
  assert.match(itemOf({ tracker: rung, kind: 'bells', id: 'b-1', base: BASE, comments: [], items: ringing }), /^bell b-1: Noon beta \(https:\/\/tracker\.example\.com\/bells\?b=b-1\)/);
});
