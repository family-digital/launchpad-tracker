import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  NOT_AN_EXPORT,
  exportSummary,
  holdsData,
  importKinds,
  importedSentence,
  leftEmptySentence,
  matchPeople,
  parseArtifactExport,
  peopleMap,
  type ArtifactDoc,
  type ArtifactExport,
  type ImportKind,
} from './tracker-import.ts';

const doc = (id: string, data: Record<string, unknown>): ArtifactDoc => ({ id, version: 1, updatedAt: null, data });
const ex = (collections: ArtifactExport['collections']): ArtifactExport => ({ takenAt: '2026-11-18T12:13:00Z', mode: 'daily', collections });
/** A stand-in module's import: a copy's peals are dates, and its chimes a kind of its own. */
const RUNG: readonly ImportKind[] = [
  { kind: 'dates', one: 'date', many: 'dates', collections: ['peals'] },
  { kind: 'chimes', one: 'chime', many: 'chimes', collections: ['chimes'] },
];

test('a daily copy is read as one; anything else is refused in words before anything is sent', () => {
  const good = ex({ goals: [doc('g-a', { name: 'G' })], tasks: [], people: [] });
  assert.deepEqual(parseArtifactExport(JSON.stringify(good)), { value: good });
  for (const text of ['not json', '[]', '{}', '{"collections":[]}', '{"collections":{"people":[]}}', JSON.stringify({ collections: { goals: 'x' } }), JSON.stringify({ collections: { tasks: [{ id: 't-1' }] } }), JSON.stringify({ collections: { tasks: [{ id: 1, data: {} }] } })]) {
    assert.deepEqual(parseArtifactExport(text), { error: NOT_AN_EXPORT }, text.slice(0, 40));
  }
});

test('a copy’s summary counts each kind; a module’s collections join the plan’s kind, and its own kinds follow', () => {
  const copy = ex({ goals: [doc('g', {})], tasks: [doc('t1', {}), doc('t2', {})], milestones: [doc('m', {})], peals: [doc('p', {})] });
  assert.equal(exportSummary(copy), '1 goal, 2 tasks, 1 date');
  const kinds = importKinds(RUNG);
  assert.deepEqual(kinds.map((k) => [k.kind, k.collections]), [['goals', ['goals']], ['tasks', ['tasks']], ['dates', ['milestones', 'peals']], ['chimes', ['chimes']]]);
  assert.equal(exportSummary(copy, kinds), '1 goal, 2 tasks, 2 dates, 0 chimes');
  assert.deepEqual(importKinds().map((k) => k.collections), [['goals'], ['tasks'], ['milestones']], 'the plan’s kinds are left as they were');
});

test('people match the team by first name in any case; several of one name match the importer; none, no one', () => {
  const people = ex({ people: [doc('cole', { name: 'Cole', order: 2 }), doc('ari', { name: 'Ari', order: 1 }), doc('asha', { name: 'asha' }), doc('jacob', { name: 'Jacob' }), doc('x', {})] });
  const team = [{ id: 'u-a', name: 'Ari Y' }, { id: 'u-c', name: 'COLE B' }, { id: 'u-s1', name: 'Asha Rao' }, { id: 'u-s2', name: 'Asha Rao' }];
  assert.deepEqual(matchPeople(people, team, 'u-s2'), [
    { key: 'ari', name: 'Ari', userId: 'u-a' },
    { key: 'cole', name: 'Cole', userId: 'u-c' },
    { key: 'asha', name: 'asha', userId: 'u-s2' },
    { key: 'jacob', name: 'Jacob', userId: null },
    { key: 'x', name: 'x', userId: null },
  ]);
  assert.equal(matchPeople(people, team, 'u-other').find((p) => p.key === 'asha')?.userId, null, 'two Ashas, neither the importer: they pick');
  assert.deepEqual(peopleMap(matchPeople(people, team, 'u-s2')), { ari: 'u-a', cole: 'u-c', asha: 'u-s2' }, 'no one is left out');
  assert.deepEqual(matchPeople(ex({ goals: [] }), team, null), []);
});

test('the Tracker holds data when it has any item of a kind it imports, removed too, a week’s summary, or a run', () => {
  const empty = { goals: [], tasks: [], dates: [], run: null, weeks: [] };
  const held = (over: Record<string, unknown>, kinds?: readonly ImportKind[]) => holdsData({ ...empty, ...over } as typeof empty, kinds);
  assert.equal(holdsData(empty), false);
  assert.deepEqual([held({ tasks: [{}] }), held({ dates: [{}] }), held({ run: {} }), held({ weeks: [{}] })], [true, true, true, true]);
  assert.deepEqual([held({ chimes: [{}] }), held({ chimes: [{}] }, importKinds(RUNG)), held({}, importKinds(RUNG))], [false, true, false], 'a module’s kind, where it imports one');
});

test('the import’s answer is said in words, each link left empty with why', () => {
  assert.equal(importedSentence({ goals: 3, tasks: 23, dates: 2, runs: 1 }), 'Imported 3 goals, 23 tasks, 2 dates and 1 run.');
  assert.equal(importedSentence({ goals: 1, tasks: 1, dates: 1, chimes: 1, runs: 0 }, importKinds(RUNG)), 'Imported 1 goal, 1 task, 1 date, 1 chime and 0 runs.');
  assert.equal(importedSentence({ runs: 1 }, importKinds(RUNG)), 'Imported 0 goals, 0 tasks, 0 dates, 0 chimes and 1 run.', 'a kind the answer leaves out is none');
  assert.equal(leftEmptySentence({ kind: 'chimes', id: 'c-1', field: 'goal', value: 'g-x', why: 'no such goal in the export' }, importKinds(RUNG)), 'Chime c-1: goal g-x isn’t in the copy, left empty.');
  assert.equal(leftEmptySentence({ kind: 'chimes', id: 'c-1', field: 'ref', value: '9', why: 'too long' }), 'Item c-1: ref 9, too long.', 'a kind it doesn’t know is an item');
  assert.equal(leftEmptySentence({ kind: 'tasks', id: 't-cole-mobile', field: 'owner', value: 'cole', why: 'not on the team' }), 'Task t-cole-mobile: owner cole isn’t on the team, left empty.');
  assert.equal(leftEmptySentence({ kind: 'tasks', id: 't-a', field: 'owner', value: 'jacob', why: 'not in the people map' }), 'Task t-a: owner jacob matched to no one on the team, left empty.');
  assert.equal(leftEmptySentence({ kind: 'dates', id: 'm-a', field: 'goal', value: 'g-x', why: 'no such goal in the export' }), 'Date m-a: goal g-x isn’t in the copy, left empty.');
  assert.equal(leftEmptySentence({ kind: 'tasks', id: 't-b', field: 'waitsOn', value: 't-z', why: 'no such task in the export' }), 'Task t-b: waits on t-z, which isn’t in the copy, dropped.');
  assert.equal(leftEmptySentence({ kind: 'tasks', id: 't-c', field: 'waitsOn', value: 't-d', why: 'closes a loop' }), 'Task t-c: waits on t-d, which would close a loop, dropped.');
});
