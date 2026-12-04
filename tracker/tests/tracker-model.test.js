// The Tracker's rules: what an item of each kind takes and how it is checked (`parseTrackerItem`),
// the checks across fields (`trackerItemRefusal`), a change's version, a
// removal's note, a comment, how a stored row is answered, and the agent's
// key, runs, daily copy and the import's plan. Pure: the tables, the one
// writer and the calls are `tests/integration/tracker.test.js`'s.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  TRACKER_IMPORT_SAYS,
  TRACKER_KEY_PREFIX,
  parseTrackerImportOptions,
  planTrackerImport,
  parseTrackerRun,
  trackerExport,
  trackerKeyAnswer,
  trackerKeyOf,
  TRACKER_FIELDS,
  TRACKER_WORK_SAYS,
  changedFrom,
  holdsTask,
  nextReadyTask,
  parseActingAs,
  parseBecause,
  parseStatusChange,
  parseTaskResult,
  sessionOf,
  trackerChangeAnswer,
  withReady,
  TRACKER_KINDS,
  TRACKER_SAYS,
  TRACKER_COMMENT_SAYS,
  parseIfVersion,
  parseRemovalNote,
  parseTrackerComment,
  parseTrackerCommentChange,
  parseTrackerItem,
  trackerCommentAnswer,
  trackerIdPrefix,
  trackerItemAnswer,
  trackerItemRefusal,
  trackerRunAnswer,
  placeAfter,
  runFieldsOf,
  trackerImportShape,
  itemsOf,
  kindSays,
} from '../server/tracker/model.js';

/**
 * A stand-in module that adds a kind of item, `bells` (prefix `b`, its own table and order, a collection of the daily
 * copy's after the tasks), and a field to a task (`peal`, after `extra`).
 */
const chimes = {
  name: 'chimes',
  items: (spec) => ({
    ...spec,
    kinds: [...spec.kinds, 'bells'],
    fields: {
      ...spec.fields,
      tasks: Object.fromEntries(Object.entries(spec.fields.tasks).flatMap(([k, f]) => (k === 'extra' ? [[k, f], ['peal', { type: 'text', max: 20, column: 'peal' }]] : [[k, f]]))),
      bells: { title: { type: 'text', max: 100, required: true, column: 'title' }, day: { type: 'date', column: 'day' } },
    },
    defaults: { ...spec.defaults, bells: {} },
    nouns: { ...spec.nouns, bells: 'bell' },
    prefix: (kind, value) => (kind === 'bells' ? 'b' : spec.prefix(kind, value)),
    link: (kind, item) => (kind === 'bells' ? `/bells?b=${item.id}` : spec.link(kind, item)),
    tables: { ...spec.tables, bells: 'chime_bells' },
    orders: { ...spec.orders, bells: 'day NULLS LAST, id' },
    collections: [...spec.collections.slice(0, 2), { name: 'bells', kind: 'bells', in: (data) => ({ title: data.title, day: data.day || null }) }, ...spec.collections.slice(2)],
    said: { kinds: 'goals, tasks, dates or bells', holds: 'goals, tasks, dates and bells', kind: 'goals, tasks, dates or bells', items: 'goals, tasks, dates and bells' },
  }),
};

test('the kinds and their fields: the artifact’s names, each stored in one column', () => {
  assert.deepEqual(TRACKER_KINDS, ['goals', 'tasks', 'dates']);
  for (const kind of TRACKER_KINDS) {
    const columns = Object.values(TRACKER_FIELDS[kind]).map((f) => f.column);
    assert.equal(new Set(columns).size, columns.length, `${kind}: one column per field`);
  }
  assert.deepEqual(Object.keys(TRACKER_FIELDS.tasks), ['title', 'what', 'goal', 'owner', 'status', 'week', 'start', 'end', 'priority', 'note', 'parts', 'waitsOn', 'src', 'url', 'extra', 'risk', 'doneOn', 'inPlanFrom', 'doneCheck', 'result', 'resultOn', 'capabilities', 'session', 'planning', 'queue']);
  assert.deepEqual(Object.keys(TRACKER_FIELDS.dates), ['kind', 'title', 'notes', 'target', 'until', 'status', 'hitOn', 'goal', 'source']);
  const plain = itemsOf();
  assert.deepEqual([plain.kinds, plain.fields, plain.nouns], [TRACKER_KINDS, TRACKER_FIELDS, { goals: 'goal', tasks: 'task', dates: 'date' }]);
  assert.equal(itemsOf([{ name: 'quiet' }]), plain, 'a module that adds no kind: the plain Tracker’s');
});

test('a module’s kinds and fields: added where it puts them, frozen, and taken by the rules it is given to', () => {
  const ringing = itemsOf([chimes]);
  assert.ok(Object.isFrozen(ringing));
  assert.deepEqual(ringing.kinds, ['goals', 'tasks', 'dates', 'bells']);
  assert.deepEqual(Object.keys(ringing.fields.tasks).slice(14, 17), ['extra', 'peal', 'risk']);
  assert.deepEqual(parseTrackerItem('bells', { title: ' Noon ', day: '2026-11-20' }, { creating: true, items: ringing }), { value: { fields: { title: 'Noon', day: '2026-11-20' } } });
  assert.equal(parseTrackerItem('bells', { title: 'x', day: 'soon' }, { items: ringing }).error, "Bell's day must be a date, YYYY-MM-DD.");
  assert.equal(parseTrackerItem('bells', { title: 'x', tone: 'C' }, { items: ringing }).error, 'tone isn’t a field of a bell.');
  assert.equal(parseTrackerItem('tasks', { peal: 'x'.repeat(21) }, { items: ringing }).error, "Task's peal is at most 20 characters.");
  assert.equal(parseTrackerItem('tasks', { peal: 'x' }).error, 'peal isn’t a field of a task.', 'without the module, no such field');
  assert.equal(parseTrackerItem('bells', { title: 'x' }).error, TRACKER_SAYS.badKind, 'without the module, no such kind');
  assert.equal(trackerIdPrefix('bells', {}, ringing), 'b');
  assert.equal(trackerIdPrefix('tasks', {}, ringing), 't');
  assert.deepEqual(kindSays(ringing), {
    badKind: 'That isn’t a kind of item the Tracker holds: goals, tasks, dates or bells.',
    item: 'Name the item: kind (goals, tasks, dates or bells) and id.',
    commentItem: 'Name the item the comment is on: kind (goals, tasks, dates or bells) and id.',
  });
  assert.deepEqual(parseTrackerComment({ kind: 'bells', id: 'b-1', body: 'x' }, ringing), { value: { kind: 'bells', itemId: 'b-1', body: 'x' } });
  assert.deepEqual(parseTrackerComment({ kind: 'bells', id: 'b-1', body: 'x' }), { error: TRACKER_COMMENT_SAYS.item });
  assert.equal(trackerItemAnswer('bells', { id: 'b-1', title: 'Noon', day: '2026-11-20', version: 1, set_by: 'person', proposed: false, removed_at: null }, ringing).day, '2026-11-20');
});

test('a task’s done check, result, capabilities, session and what its queue item carried: taken, trimmed, cleared and refused', () => {
  const taken = parseTrackerItem('tasks', {
    doneCheck: ' make check passes ', result: 'It passes', resultOn: '2026-11-22', capabilities: ['aws:example', ' none ', 'none'], session: 'studio-1', planning: true, queue: { budget: 'none', asserts: ['a'] },
  }).value.fields;
  assert.deepEqual(taken, { doneCheck: 'make check passes', result: 'It passes', resultOn: '2026-11-22', capabilities: ['aws:example', 'none'], session: 'studio-1', planning: true, queue: { budget: 'none', asserts: ['a'] } });
  assert.deepEqual(parseTrackerItem('tasks', { doneCheck: '', result: null, capabilities: null, queue: '', planning: null }).value.fields, { doneCheck: null, result: null, capabilities: [], queue: {}, planning: false });
  const no = (body) => parseTrackerItem('tasks', body).error;
  assert.equal(no({ doneCheck: 'x'.repeat(2001) }), "Task's doneCheck is at most 2000 characters.");
  assert.equal(no({ capabilities: 'aws' }), "Task's capabilities must be a list of up to 20 names.");
  assert.equal(no({ capabilities: ['a', ''] }), "Task's capabilities must be a list of up to 20 names.");
  assert.equal(no({ capabilities: Array.from({ length: 21 }, (_, i) => `c${i}`) }), "Task's capabilities must be a list of up to 20 names.");
  assert.equal(no({ queue: ['a'] }), "Task's queue must be an object of at most 20,000 characters.");
  assert.equal(no({ queue: 'a' }), "Task's queue must be an object of at most 20,000 characters.");
  assert.equal(no({ queue: { a: 'x'.repeat(20000) } }), "Task's queue must be an object of at most 20,000 characters.");
});

test('ready: a todo task in the plan, with a done check, that waits on no open task; a removed task holds nothing', () => {
  const t = (id, over = {}) => ({ id, status: 'todo', removed: false, proposed: false, doneCheck: 'make check', waitsOn: [], ...over });
  const ready = (tasks) => Object.fromEntries(withReady(tasks).map((x) => [x.id, x.ready]));
  assert.deepEqual(
    ready([t('a', { status: 'done' }), t('b', { waitsOn: ['a'] }), t('c', { waitsOn: ['b'] }), t('d', { status: 'doing' }), t('e', { status: 'decide' }), t('f', { proposed: true }), t('g', { removed: true })]),
    { a: false, b: true, c: false, d: false, e: false, f: false, g: false },
  );
  assert.deepEqual(ready([t('a', { removed: true }), t('b', { waitsOn: ['a'] })]), { a: false, b: true }, 'a removed task holds nothing');
  assert.deepEqual(ready([t('a', { status: 'doing' }), t('b', { waitsOn: ['a'] })]), { a: false, b: false });
  assert.deepEqual(ready([t('a', { doneCheck: null }), t('b', { doneCheck: '' }), t('c')]), { a: false, b: false, c: true }, 'nothing would say a task with no done check is finished');
  assert.deepEqual(ready([t('a', { doneCheck: null }), t('b', { waitsOn: ['a'] })]), { a: false, b: false }, 'a task with no done check is still open, and holds what waits on it');
});

test('parseTrackerItem: a new task starts as todo, takes only what it has, and trims', () => {
  assert.deepEqual(parseTrackerItem('tasks', { title: '  Ship it ' }, { creating: true }), { value: { fields: { title: 'Ship it', status: 'todo' } } });
  assert.deepEqual(parseTrackerItem('dates', { kind: 'milestone', title: 'Beta', target: '2026-12-01' }, { creating: true }).value.fields, { kind: 'milestone', title: 'Beta', target: '2026-12-01', status: 'open' });
  assert.deepEqual(parseTrackerItem('tasks', { title: 'x', owner: '', goal: null, priority: '', parts: null, extra: null }, { creating: true }).value.fields,
    { title: 'x', status: 'todo', owner: null, goal: null, priority: null, parts: [], extra: false }, '"" and null clear a field, as the artifact wrote none');
  assert.deepEqual(parseTrackerItem('tasks', { note: 'later' }), { value: { fields: { note: 'later' } } }, 'a change: only what was sent');
  assert.deepEqual(parseTrackerItem('tasks', { proposed: false }), { value: { fields: {}, proposed: false } }, 'accepting a proposal');
});

test('parseTrackerItem: every refusal in words', () => {
  const no = (kind, body, opts) => parseTrackerItem(kind, body, opts).error;
  assert.equal(no('tasks', {}, { creating: true }), TRACKER_SAYS.noTitle);
  assert.equal(no('tasks', { title: '   ' }, { creating: true }), TRACKER_SAYS.noTitle);
  assert.equal(no('goals', { name: '' }), TRACKER_SAYS.noTitle, 'a goal’s name can’t be cleared');
  assert.equal(no('dates', { title: 'x' }, { creating: true }), "Date's kind must be one of milestone.");
  assert.equal(no('dates', { kind: 'target', title: 'x' }, { creating: true }), "Date's kind must be one of milestone.", 'no unused kind');
  assert.equal(no('dates', { kind: 'peal', title: 'x' }, { creating: true }), "Date's kind must be one of milestone.", 'no kind of a module this Tracker hasn’t');
  assert.equal(no('dates', { rung: '2027-01-15' }), 'rung isn’t a field of a date.');
  assert.equal(no('tasks', { chime: 'B' }), 'chime isn’t a field of a task.');
  assert.equal(no('chimes', { title: 'x' }), TRACKER_SAYS.badKind);
  assert.equal(no('tasks', { title: 'x'.repeat(301) }), "Task's title is at most 300 characters.");
  assert.equal(no('tasks', { what: 'x'.repeat(4001) }), "Task's what is at most 4000 characters.");
  assert.equal(parseTrackerItem('tasks', { what: 'x'.repeat(1034), note: 'x'.repeat(243) }).error, undefined, 'the real copy of 19 Nov: longer than the artifact’s own form allowed');
  assert.equal(no('tasks', { status: 'blocked' }), "Task's status must be one of todo, doing, qa, approved, done, decide.");
  assert.equal(no('tasks', { start: '2026-02-30' }), "Task's start must be a date, YYYY-MM-DD.");
  assert.equal(no('tasks', { week: '2026-W54' }), "Task's week must be a week, YYYY-Www.");
  assert.equal(no('tasks', { risk: 4 }), "Task's risk must be a whole number from 1 to 3.");
  assert.equal(no('goals', { color: 0 }), "Goal's color must be a whole number from 1 to 8.");
  assert.equal(no('tasks', { extra: 'yes' }), "Task's extra must be true or false.");
  assert.equal(no('tasks', { url: 'javascript:alert(1)' }), "Task's url must be a web address (https://…).");
  assert.equal(no('tasks', { parts: [{ t: 'a', s: 'blocked' }] }), "Task's parts must each be { t: up to 100 characters, s: todo, doing, done }.");
  assert.equal(no('tasks', { waitsOn: [1] }), "Task's waitsOn must be a list of up to 50 task ids.");
  assert.equal(no('tasks', { removed: true }), 'removed isn’t a field of a task.', 'what isn’t a field is refused, never ignored');
  assert.equal(no('tasks', { id: 't-mine', title: 'x' }, { creating: true }), 'id isn’t a field of a task.', 'a person never names the id');
  assert.equal(no('tasks', { id: 'T mine', title: 'x' }, { creating: true, allowId: true }), TRACKER_SAYS.badId);
  assert.equal(no('nothing', {}), TRACKER_SAYS.badKind);
  assert.equal(no('tasks', ['x']), 'Send the item as a JSON object.');
  assert.equal(no('tasks', { proposed: 'no' }), 'proposed must be true or false.');
});

test('parseTrackerItem: parts drop empty lines; an older single waitsOn becomes a list; an agent’s id', () => {
  assert.deepEqual(parseTrackerItem('tasks', { parts: [{ t: ' A ', s: 'done' }, { t: '' }, { t: 'B' }] }).value.fields.parts, [{ t: 'A', s: 'done' }, { t: 'B', s: 'todo' }]);
  assert.deepEqual(parseTrackerItem('tasks', { waitsOn: 't-a' }).value.fields.waitsOn, ['t-a']);
  assert.deepEqual(parseTrackerItem('tasks', { waitsOn: ['t-a', 't-a', 't-b'] }).value.fields.waitsOn, ['t-a', 't-b']);
  assert.equal(parseTrackerItem('tasks', { id: 't-x-ui-12', title: 'x' }, { creating: true, allowId: true }).value.id, 't-x-ui-12');
});

test('trackerItemRefusal: dates in order, a milestone’s one date, never waiting on itself', () => {
  assert.equal(trackerItemRefusal('tasks', { start: '2026-11-20', end: '2026-11-19' }), TRACKER_SAYS.endsFirst);
  assert.equal(trackerItemRefusal('tasks', { start: '2026-11-19', end: '2026-11-19' }), null);
  assert.equal(trackerItemRefusal('goals', { from: '2026-12-01', to: '2026-11-01' }), TRACKER_SAYS.endsFirst);
  assert.equal(trackerItemRefusal('dates', { kind: 'milestone', target: '2026-12-01' }), null);
  assert.equal(trackerItemRefusal('dates', { kind: 'milestone', target: '2026-12-01', until: '2026-12-01' }), null);
  assert.equal(trackerItemRefusal('dates', { kind: 'milestone' }), TRACKER_SAYS.milestoneDate);
  assert.equal(TRACKER_SAYS.milestoneDate, 'A milestone needs its date: a target.');
  assert.equal(trackerItemRefusal('dates', { kind: 'milestone', target: '2026-12-10', until: '2026-12-01' }), TRACKER_SAYS.endsFirst);
  const strict = { ...itemsOf(), milestone: (m) => (m.title === 'x' ? 'No x.' : null) };
  assert.equal(trackerItemRefusal('dates', { kind: 'milestone', title: 'x' }, strict), 'No x.', 'a module’s rule for a milestone, in place of the plain one');
  assert.equal(trackerItemRefusal('tasks', { id: 't-a', waitsOn: ['t-a'] }), TRACKER_SAYS.waitsOnItself);
});

test('trackerIdPrefix: the artifact’s prefixes', () => {
  assert.deepEqual(['goals', 'tasks'].map((k) => trackerIdPrefix(k)), ['g', 't']);
  assert.equal(trackerIdPrefix('dates', { kind: 'milestone' }), 'm');
  assert.equal(trackerIdPrefix('dates'), 'm');
});

test('parseIfVersion and parseRemovalNote', () => {
  assert.deepEqual(parseIfVersion({ ifVersion: 3 }), { value: 3 });
  for (const body of [{}, { ifVersion: 0 }, { ifVersion: '3' }, null]) assert.deepEqual(parseIfVersion(body), { error: TRACKER_SAYS.noVersion });
  assert.deepEqual(parseRemovalNote(undefined), { value: null });
  assert.deepEqual(parseRemovalNote({ note: ' done elsewhere ' }), { value: 'done elsewhere' });
  assert.deepEqual(parseRemovalNote({ note: 'x'.repeat(1001) }), { error: TRACKER_SAYS.badNote });
});

test('comments: an item and 1 to 2,000 characters; a change is its words or resolved', () => {
  assert.deepEqual(parseTrackerComment({ kind: 'tasks', id: 't-a', body: ' Looks done ' }), { value: { kind: 'tasks', itemId: 't-a', body: 'Looks done' } });
  assert.deepEqual(parseTrackerComment({ kind: 'people', id: 't-a', body: 'x' }), { error: TRACKER_COMMENT_SAYS.item });
  assert.deepEqual(parseTrackerComment({ kind: 'tasks', id: 't-a', body: ' ' }), { error: TRACKER_COMMENT_SAYS.body });
  assert.deepEqual(parseTrackerCommentChange({ resolved: true }), { value: { resolved: true } });
  assert.deepEqual(parseTrackerCommentChange({ resolved: 'yes' }), { error: TRACKER_COMMENT_SAYS.resolved });
  assert.ok(parseTrackerCommentChange({}).error);
});

test('the answers: the artifact’s names, null for none, removed and who', () => {
  const row = {
    id: 't-a', title: 'A', what: null, goal_id: 'g-1', owner_id: 'u-1', assigned_by: 'u-2', status: 'doing', week: '2026-W47',
    start_date: '2026-11-16', end_date: null, priority: null, note: null, parts: [{ t: 'x', s: 'done' }], waits_on: [], src: null, url: null,
    extra: false, risk: null, done_on: null, in_plan_from: null,
    version: 2, set_by: 'person', proposed: false, removed_at: null, removed_by: null, removed_note: null,
    created_at: '2026-11-17T17:00:00+00:00', created_by: null, updated_at: '2026-11-18T09:00:00.5+00:00', updated_by: 'u-1',
  };
  const item = trackerItemAnswer('tasks', row);
  assert.deepEqual([item.goal, item.owner, item.assignedBy, item.start, item.end, item.removed], ['g-1', 'u-1', 'u-2', '2026-11-16', null, false]);
  assert.deepEqual(Object.keys(item), [
    'id', 'title', 'what', 'goal', 'owner', 'status', 'week', 'start', 'end', 'priority', 'note', 'parts', 'waitsOn', 'src', 'url', 'extra', 'risk', 'doneOn', 'inPlanFrom',
    'doneCheck', 'result', 'resultOn', 'capabilities', 'session', 'planning', 'queue', 'assignedBy', 'version', 'setBy', 'proposed', 'removed', 'removedAt', 'removedBy', 'removedNote',
    'createdAt', 'createdBy', 'updatedAt', 'updatedBy',
  ], 'the plain Tracker’s fields, and no other');
  assert.deepEqual([item.createdAt, item.updatedAt, item.createdBy], ['2026-11-17T17:00:00.000Z', '2026-11-18T09:00:00.500Z', null]);
  assert.equal(trackerItemAnswer('tasks', { ...row, removed_at: '2026-11-19T00:00:00Z', removed_by: 'u-1' }).removed, true);
  assert.equal('assignedBy' in trackerItemAnswer('goals', { id: 'g-1', name: 'G' }), false);
  const comment = trackerCommentAnswer({ id: 'k-1', item_kind: 'tasks', item_id: 't-a', author_id: 'u-1', body: 'hi', resolved_at: null, created_at: row.created_at, version: 1 });
  assert.deepEqual([comment.kind, comment.itemId, comment.resolved, comment.removed], ['tasks', 't-a', false, false]);
  assert.equal(trackerRunAnswer(null), null);
  assert.deepEqual(trackerRunAnswer({ id: 'r-1', ran_at: row.created_at, mode: 'daily' }), {
    id: 'r-1', ranAt: '2026-11-17T17:00:00.000Z', mode: 'daily', note: null, since: [], unplanned: [], scope: [], readNotes: [], planned: {}, weekKey: null, weekSummary: null, lastPrCheck: null,
  }, 'every field, in order; none set, empty');
});

// ---- the agent ---------------------------------------------------------

test('trackerKeyOf: only Bearer pmt_ and 64 hex characters; a session token is never a key', () => {
  const key = `${TRACKER_KEY_PREFIX}${'ab'.repeat(32)}`;
  assert.equal(trackerKeyOf(`Bearer ${key}`), key);
  for (const header of [undefined, '', key, `Bearer ${'ab'.repeat(32)}`, `Bearer ${key}x`, `bearer ${key}`, `Bearer pmt_${'AB'.repeat(32)}`, `Bearer zct_${'ab'.repeat(32)}`]) assert.equal(trackerKeyOf(header), null, String(header));
  assert.deepEqual(trackerKeyAnswer({ last4: 'abcd', created_by: 'u-1', created_at: '2026-11-19T10:00:00Z', last_used_at: null, key_hash: 'h' }, { 'u-1': 'Dev' }), {
    last4: 'abcd', createdBy: { id: 'u-1', name: 'Dev' }, createdAt: '2026-11-19T10:00:00.000Z', lastUsedAt: null,
  }, 'never the hash');
});

test('parseTrackerRun: a mode, times with their zone, lists of objects, a week and its summary together', () => {
  const run = parseTrackerRun({ mode: 'plan', ranAt: '2026-11-17T18:05:00Z', note: 'Planned W47', since: [{ kind: 'merged', pr: 1 }], readNotes: ['a.md'], planned: { '2026-W47': 'a.md' }, weekKey: '2026-W46', weekSummary: { summary: 'x' } }).value;
  assert.deepEqual([run.mode, run.ran_at.toISOString(), run.since, run.week_key, run.week_summary], ['plan', '2026-11-17T18:05:00.000Z', '[{"kind":"merged","pr":1}]', '2026-W46', '{"summary":"x"}']);
  assert.deepEqual(Object.keys(parseTrackerRun({ mode: 'daily' }).value).sort(), ['last_pr_check', 'mode', 'note', 'planned', 'ran_at', 'read_notes', 'scope', 'since', 'unplanned', 'week_key', 'week_summary'], 'the run’s own columns');
  const no = (body) => parseTrackerRun(body).error;
  assert.equal(no({ mode: 'weekly' }), "A run's mode must be one of daily, plan.");
  assert.equal(no({ mode: 'daily', ranAt: '2026-11-17 18:05' }), "A run's ranAt must be a time, ISO 8601, with its zone.");
  assert.equal(no({ mode: 'daily', since: ['x'] }), "A run's since must be a list of up to 500 objects.");
  assert.equal(no({ mode: 'daily', weekKey: '2026-W46' }), 'A closed week is a weekKey and its weekSummary (an object) together.');
  assert.equal(no({ mode: 'daily', planned: { W47: 'x' } }), 'A run’s planned must say, for each week (YYYY-Www), the summary it was planned from.');
  assert.equal(no({ mode: 'daily', secret: 1 }), 'secret isn’t a field of a run.');
});

test('trackerExport: the artifact’s shape; dates back to milestones, the run as meta/agent', () => {
  const item = (id, data) => ({ id, version: 2, updatedAt: '2026-11-18T12:00:00.000Z', ...data });
  const copy = trackerExport({
    goals: [item('g-1', { name: 'G' })],
    tasks: [item('t-1', { title: 'T', owner: 'u-1' })],
    dates: [item('m-1', { kind: 'milestone', title: 'Demo', target: '2026-11-20' }), item('m-2', { kind: 'milestone', title: 'GA', target: '2027-03-31', until: '2027-04-02' })],
    team: [{ id: 'u-1', name: 'Dev' }],
    weeks: [{ week: '2026-W46', summary: { summary: 'x' }, writtenAt: '2026-11-16T18:00:00.000Z' }],
    run: { id: 'r-1', ranAt: '2026-11-18T12:00:00.000Z', mode: 'daily', note: 'n' },
  }, '2026-11-19T12:00:00.000Z');
  assert.deepEqual(Object.keys(copy.collections), ['goals', 'tasks', 'milestones', 'people', 'weeks', 'meta']);
  assert.deepEqual([copy.takenAt, copy.mode], ['2026-11-19T12:00:00.000Z', 'daily']);
  assert.deepEqual(copy.collections.tasks[0], { id: 't-1', version: 2, updatedAt: '2026-11-18T12:00:00.000Z', data: { title: 'T', owner: 'u-1', updatedAt: '2026-11-18T12:00:00.000Z' } });
  assert.deepEqual(copy.collections.milestones.map((m) => [m.id, m.data.date, m.data.kind, 'target' in m.data, m.data.until ?? null]), [['m-1', '2026-11-20', 'target', false, null], ['m-2', '2027-03-31', 'target', false, '2027-04-02']]);
  const rung = trackerExport({ goals: [], tasks: [], dates: [], bells: [item('b-1', { title: 'Noon', day: '2026-11-20' })], team: [], weeks: [], run: null }, '2026-11-19T12:00:00.000Z', [chimes]);
  assert.deepEqual(Object.keys(rung.collections), ['goals', 'tasks', 'bells', 'milestones', 'people', 'weeks', 'meta'], 'a module’s collection where it puts it');
  assert.deepEqual(rung.collections.bells[0].data, { title: 'Noon', day: '2026-11-20', updatedAt: '2026-11-18T12:00:00.000Z' });
  assert.deepEqual(copy.collections.people, [{ id: 'u-1', version: 1, updatedAt: null, data: { name: 'Dev', order: 1 } }]);
  assert.deepEqual(copy.collections.meta[0].data, { ranAt: '2026-11-18T12:00:00.000Z', mode: 'daily', note: 'n' });
  assert.deepEqual(copy.collections.weeks[0].id, '2026-W46');
});


// ---- the import ----------------------------------------------------------

const doc = (id, data, version = 1) => ({ id, version, updatedAt: '2026-11-18T12:00:00Z', data });
const exportWith = (collections) => ({ takenAt: '2026-11-18T12:13:00Z', mode: 'daily', collections: { goals: [], tasks: [], milestones: [], weeks: [], meta: [], people: [], ...collections } });

test('planTrackerImport: who through the people map or a claude.ai account’s key; owners not mapped or not on the team left empty and listed', () => {
  const users = new Map([['u-a', { team: true }], ['u-c', { team: false }]]);
  const plan = planTrackerImport({
    ...exportWith({
      people: [doc('ari', { name: 'Ari', uid: 'u_claude_a' }), doc('cole', { name: 'Cole' })],
      tasks: [
        doc('t-a', { title: 'A', owner: 'ari', createdBy: 'u_claude_a', updatedBy: 'claude', assignedBy: 'ari', setBy: 'agent', proposed: true }, 3),
        doc('t-b', { title: 'B', owner: 'cole', removed: true, removedBy: 'u_claude_a' }),
        doc('t-c', { title: 'C', owner: 'jacob', goal: 'g-gone' }),
      ],
    }),
    people: { ari: 'u-a', cole: 'u-c' },
  }, users).value;
  const [a, b, c] = plan.items.tasks;
  assert.deepEqual([a.fields.owner, a.meta.created_by, a.meta.updated_by, a.meta.assigned_by, a.meta.set_by, a.meta.version, a.proposed], ['u-a', 'u-a', null, 'u-a', 'agent', 3, true]);
  assert.deepEqual([b.fields.owner, b.meta.removed_at, b.meta.removed_by], [null, '2026-11-18T12:00:00Z', 'u-a']);
  assert.deepEqual([c.fields.owner, c.fields.goal], [null, null]);
  assert.deepEqual(plan.leftEmpty, [
    { kind: 'tasks', id: 't-b', field: 'owner', value: 'cole', why: 'not one of the team' },
    { kind: 'tasks', id: 't-c', field: 'goal', value: 'g-gone', why: 'no such goal in the export' },
    { kind: 'tasks', id: 't-c', field: 'owner', value: 'jacob', why: 'not in the people map' },
  ]);
});

test('planTrackerImport: tasks after the ones they wait on; a wait on a task not there, or closing a loop, dropped and listed', () => {
  const plan = planTrackerImport(exportWith({
    tasks: [doc('t-c', { title: 'C', waitsOn: ['t-b', 't-x'] }), doc('t-b', { title: 'B', waitsOn: 't-a' }), doc('t-a', { title: 'A', waitsOn: ['t-c'] })],
  }), new Map()).value;
  assert.deepEqual(plan.items.tasks.map((t) => [t.id, t.fields.waitsOn]), [['t-a', []], ['t-b', ['t-a']], ['t-c', ['t-b']]]);
  assert.deepEqual(plan.leftEmpty.map((l) => [l.id, l.value, l.why]), [['t-a', 't-c', 'closes a loop'], ['t-c', 't-x', 'no such task in the export']]);
});

test('planTrackerImport: milestones are dates on their target, `when` kept in notes; meta/agent and weeks become runs', () => {
  const plan = planTrackerImport(exportWith({
    milestones: [doc('m-demo', { title: 'Demo', date: '2026-11-20' }), doc('m-ga', { title: 'GA', date: '2027-03-31', kind: 'peal', when: 'end of Q1', notes: 'GA', src: 'The plan', until: '2027-04-02' })],
    peals: [doc('p-b1', { title: 'Beta', date: '2027-01-01', status: 'open' })],
    meta: [doc('agent', { ranAt: '2026-11-17T18:05:00Z', mode: 'daily', note: 'n', readNotes: ['a.md'], planned: { '2026-W47': 'a.md' } })],
    weeks: [doc('2026-W46', { summary: 'x', done: [], open: [], writtenAt: '2026-11-16T18:00:00Z' })],
  }), new Map()).value;
  assert.deepEqual(plan.items.dates.map((d) => [d.id, d.fields.kind, d.fields.target ?? null, d.fields.until ?? null, d.fields.notes ?? null, d.fields.source ?? null]), [
    ['m-demo', 'milestone', '2026-11-20', null, null, null],
    ['m-ga', 'milestone', '2027-03-31', '2027-04-02', 'GA When: end of Q1', 'The plan'],
  ], 'a collection the Tracker doesn’t hold (peals) isn’t read');
  assert.deepEqual(Object.keys(plan.items), ['goals', 'tasks', 'dates']);
  assert.deepEqual(plan.runs.map((r) => [r.mode, r.read_notes, r.week_key]), [['daily', ['a.md'], null], ['plan', [], '2026-W46']]);
  assert.equal(planTrackerImport(exportWith({ milestones: [doc('m-x', { title: 'X', date: '' })] }), new Map()).error, `milestones m-x: ${TRACKER_SAYS.milestoneDate}`);
  const rung = planTrackerImport(exportWith({ bells: [doc('b-1', { title: 'Noon', day: '' })] }), new Map(), [chimes]).value;
  assert.deepEqual(rung.items.bells.map((b) => [b.id, b.fields]), [['b-1', { title: 'Noon', day: null }]], 'a module’s collection, read as it says');
});

test('planTrackerImport and its options: refused in words', () => {
  assert.equal(TRACKER_IMPORT_SAYS.shape, 'Send an artifact export: { takenAt, mode, collections: { goals, tasks, milestones, weeks, meta, people } }, each a list of { id, version, updatedAt, data }.');
  assert.equal(trackerImportShape([chimes]), 'Send an artifact export: { takenAt, mode, collections: { goals, tasks, bells, milestones, weeks, meta, people } }, each a list of { id, version, updatedAt, data }.');
  assert.deepEqual(planTrackerImport({}, new Map()), { error: TRACKER_IMPORT_SAYS.shape });
  assert.deepEqual(planTrackerImport(exportWith({ tasks: 'x' }), new Map()), { error: TRACKER_IMPORT_SAYS.shape });
  assert.equal(planTrackerImport(exportWith({ tasks: [doc('T A', { title: 'x' })] }), new Map()).error, `tasks T A: ${TRACKER_SAYS.badId}`);
  assert.equal(planTrackerImport(exportWith({ goals: [doc('g-1', { name: 'G', from: '2026-12-01', to: '2026-11-01' })] }), new Map()).error, `goals g-1: ${TRACKER_SAYS.endsFirst}`);
  assert.deepEqual(parseTrackerImportOptions({ people: { ari: 'u-a' } }), { value: { people: { ari: 'u-a' }, replace: false } });
  assert.deepEqual(parseTrackerImportOptions({ people: ['u-a'] }), { error: TRACKER_IMPORT_SAYS.people });
  assert.deepEqual(parseTrackerImportOptions({ replace: 'yes' }), { error: TRACKER_IMPORT_SAYS.replace });
});

// ---- what a module adds to a run ----------------------------------------------------------------

/** A stand-in module: bells rung on a run (kept from the latest run that rang some, a collection of the copy's own) and when the last was rung. */
const BELLS = { name: 'bells', column: 'bells', after: 'planned', type: 'objects', max: 2, error: 'A run’s bells are up to 2 objects.', latest: true, collection: { after: 'weeks', id: (b) => String(b.n) }, schema: { type: ['array', 'null'] } };
const RUNG = { name: 'lastRung', column: 'last_rung', after: 'lastPrCheck', type: 'time', schema: { type: ['string', 'null'] } };
const bell = { name: 'bell', run: { fields: [BELLS, RUNG] } };
/** Another, whose list has no words of its own and comes after no field there is: at the end, in the run's words. */
const toll = { name: 'toll', run: { fields: [{ name: 'tolls', column: 'tolls', after: 'nothing', type: 'objects', max: 1 }] } };

test('placeAfter: each added entry after the one it names, one after another in order, one naming none at the end', () => {
  const keys = (added) => placeAfter([['a'], ['b'], ['c']], added).map(([k]) => k);
  assert.deepEqual(keys([]), ['a', 'b', 'c']);
  assert.deepEqual(keys([{ after: 'a', entry: ['x'] }, { after: 'a', entry: ['y'] }]), ['a', 'x', 'y', 'b', 'c']);
  assert.deepEqual(keys([{ after: 'x', entry: ['y'] }, { after: 'b', entry: ['x'] }]), ['a', 'b', 'x', 'y', 'c'], 'after one added');
  assert.deepEqual(keys([{ after: 'zz', entry: ['z'] }, { after: 'c', entry: ['d'] }]), ['a', 'b', 'c', 'd', 'z']);
  assert.deepEqual(runFieldsOf([bell, { name: 'none' }, toll]).map((f) => f.name), ['bells', 'lastRung', 'tolls']);
  assert.deepEqual(runFieldsOf(), []);
});

test('a module’s run fields: taken, checked where the run’s own of their kind are, answered after the field each names', () => {
  const asked = parseTrackerRun({ mode: 'daily', bells: [{ n: 1 }], lastRung: '2026-11-17T18:05:00Z' }, [bell]).value;
  assert.deepEqual([asked.bells, asked.last_rung.toISOString()], ['[{"n":1}]', '2026-11-17T18:05:00.000Z']);
  assert.deepEqual([parseTrackerRun({ mode: 'daily' }, [bell]).value.bells, parseTrackerRun({ mode: 'daily', bells: null }, [bell]).value.bells, parseTrackerRun({ mode: 'daily' }, [bell]).value.last_rung], [null, null, null], 'none rung: none kept');
  const no = (body, modules = [bell]) => parseTrackerRun(body, modules).error;
  assert.equal(no({ mode: 'daily', bells: [] }, []), 'bells isn’t a field of a run.', 'without the module, no such field');
  for (const bells of ['x', [{}, {}, {}], ['x'], [[]]]) assert.equal(no({ mode: 'daily', bells }), 'A run’s bells are up to 2 objects.', JSON.stringify(bells));
  assert.equal(no({ mode: 'daily', lastRung: 'yesterday' }), "A run's lastRung must be a time, ISO 8601, with its zone.");
  assert.equal(no({ mode: 'daily', note: 7, lastRung: 'yesterday' }), "A run's lastRung must be a time, ISO 8601, with its zone.", 'a time with the run’s times, before its note');
  assert.equal(no({ mode: 'daily', ranAt: 'x', lastRung: 'yesterday' }), "A run's ranAt must be a time, ISO 8601, with its zone.", 'after them');
  assert.equal(no({ mode: 'daily', scope: 'x', bells: 'x' }), "A run's scope must be a list of up to 500 objects.", 'a list after the run’s lists');
  assert.equal(no({ mode: 'daily', bells: 'x', readNotes: 'x' }), 'A run’s bells are up to 2 objects.', 'before its notes read');
  assert.equal(no({ mode: 'daily', tolls: [{}, {}] }, [toll]), "A run's tolls must be a list of up to 1 objects.");

  const answer = trackerRunAnswer({ id: 'r-1', ran_at: '2026-11-17T18:05:00Z', mode: 'daily', bells: [{ n: 1 }], last_rung: '2026-11-17T18:06:00+00:00', tolls: null }, [bell, toll]);
  assert.deepEqual(Object.keys(answer), ['id', 'ranAt', 'mode', 'note', 'since', 'unplanned', 'scope', 'readNotes', 'planned', 'bells', 'weekKey', 'weekSummary', 'lastPrCheck', 'lastRung', 'tolls']);
  assert.deepEqual([answer.bells, answer.lastRung, answer.tolls], [[{ n: 1 }], '2026-11-17T18:06:00.000Z', []]);
  assert.deepEqual([trackerRunAnswer({ id: 'r-2', mode: 'daily' }, [bell]).bells, trackerRunAnswer({ id: 'r-2', mode: 'daily' }, [bell]).lastRung], [[], null]);
  assert.equal('bells' in trackerRunAnswer({ id: 'r-2', mode: 'daily', bells: [{ n: 1 }] }), false, 'without the module, none');
});

test('a module’s run field with a collection of its own: in the daily copy after the one it names, out of meta/agent, and read back by the import', () => {
  const tracker = { goals: [], tasks: [], dates: [], team: [], weeks: [], run: { id: 'r-1', ranAt: '2026-11-18T12:00:00.000Z', mode: 'daily', note: 'n', bells: [{ n: 4 }, { n: 5 }], lastRung: '2026-11-18T11:00:00.000Z' } };
  const copy = trackerExport(tracker, '2026-11-19T12:00:00.000Z', [bell]);
  assert.deepEqual(Object.keys(copy.collections), ['goals', 'tasks', 'milestones', 'people', 'weeks', 'bells', 'meta']);
  assert.deepEqual(copy.collections.bells, [{ id: '4', version: 1, updatedAt: null, data: { n: 4 } }, { id: '5', version: 1, updatedAt: null, data: { n: 5 } }]);
  assert.deepEqual(copy.collections.meta[0].data, { ranAt: '2026-11-18T12:00:00.000Z', mode: 'daily', note: 'n', lastRung: '2026-11-18T11:00:00.000Z' });
  assert.deepEqual(trackerExport({ ...tracker, run: null }, '2026-11-19T12:00:00.000Z', [bell]).collections.bells, [], 'no run: none');

  assert.equal(trackerImportShape([bell]), 'Send an artifact export: { takenAt, mode, collections: { goals, tasks, milestones, weeks, bells, meta, people } }, each a list of { id, version, updatedAt, data }.');
  assert.equal(trackerImportShape(), TRACKER_IMPORT_SAYS.shape);
  const back = planTrackerImport(copy, new Map(), [bell]).value.runs[0];
  assert.deepEqual([back.bells, back.last_rung.toISOString(), back.note], ['[{"n":4},{"n":5}]', '2026-11-18T11:00:00.000Z', 'n']);
  assert.deepEqual(planTrackerImport({ ...copy, collections: { ...copy.collections, bells: 'x' } }, new Map(), [bell]), { error: trackerImportShape([bell]) });
  assert.equal(planTrackerImport({ ...copy, collections: { ...copy.collections, bells: 'x' } }, new Map()).value.runs[0].note, 'n', 'without the module, its collection isn’t read');
  assert.equal(planTrackerImport(exportWith({ meta: [doc('agent', { mode: 'daily' })] }), new Map(), [bell]).value.runs[0].bells, '[]', 'no collection: none rung');
});

test('the next task: the first ready one by its goal’s place on the road, then its start, then when it was added', () => {
  const goals = [{ id: 'g-b', order: 2 }, { id: 'g-a', order: 1 }, { id: 'g-c', order: null }];
  const t = (id, over = {}) => ({ id, goal: 'g-a', start: null, createdAt: '2026-11-20T00:00:00.000Z', ready: true, ...over });
  const next = (tasks) => nextReadyTask({ goals, tasks })?.id ?? null;
  assert.equal(next([]), null);
  assert.equal(next([t('t-1', { ready: false })]), null);
  assert.equal(next([t('t-1', { goal: 'g-b' }), t('t-2')]), 't-2', 'its goal’s order');
  assert.equal(next([t('t-1', { goal: null }), t('t-2', { goal: 'g-c' }), t('t-3', { goal: 'g-b' })]), 't-3', 'a goal with no order after those with one, no goal last');
  assert.equal(next([t('t-1', { goal: null }), t('t-2', { goal: 'g-c' })]), 't-2');
  assert.equal(next([t('t-1'), t('t-2', { start: '2026-12-01' }), t('t-3', { start: '2026-11-23' })]), 't-3', 'then its start, none last');
  assert.equal(next([t('t-2', { createdAt: '2026-11-21T00:00:00.000Z' }), t('t-1', { createdAt: '2026-11-22T00:00:00.000Z' })]), 't-2', 'then when it was added');
  assert.equal(next([t('t-2'), t('t-1')]), 't-1', 'then its id');
  assert.equal(next([t('t-1', { ready: false }), t('t-2', { start: '2026-12-01' })]), 't-2');
});

test('a finish’s result is a line, and it is done unless it says ready for QA or approved; what a change made different is each changed field as it was', () => {
  assert.deepEqual(parseTaskResult({ result: ' It passes ' }), { value: { result: 'It passes', status: 'done' } });
  for (const status of ['qa', 'approved', 'done']) assert.deepEqual(parseTaskResult({ result: 'It passes', status }), { value: { result: 'It passes', status } });
  for (const status of ['todo', 'doing', 'decide', '', 7, null]) assert.deepEqual(parseTaskResult({ result: 'It passes', status }), { error: TRACKER_WORK_SAYS.notFinished });
  for (const body of [undefined, null, {}, { result: '' }, { result: ' ' }, { result: 7 }, { result: 'x'.repeat(1001) }]) {
    assert.deepEqual(parseTaskResult(body), { error: TRACKER_WORK_SAYS.noResult });
  }
  assert.equal(TRACKER_WORK_SAYS.taken('studio-1'), 'studio-1 has it.');
  assert.equal(TRACKER_WORK_SAYS.waits(['The tables', 'The keys']), 'It waits on: The tables; The keys.');
  const current = { title: 'A', note: null, waitsOn: ['t-a'], queue: { a: 1 }, status: 'todo' };
  assert.deepEqual(changedFrom(current, { title: 'A', note: 'n', waitsOn: ['t-a'], queue: { a: 2 }, status: 'doing' }), { note: null, queue: { a: 1 }, status: 'todo' });
  assert.deepEqual(changedFrom(current, { title: 'A', result: null }), {}, 'nothing for nothing');
  assert.deepEqual(
    trackerChangeAnswer({ version: 2, changed_at: '2026-11-22T10:00:00Z', changed_by: null, set_by: 'agent', before: { note: null } }),
    { version: 2, at: '2026-11-22T10:00:00.000Z', by: null, byName: null, as: null, setBy: 'agent', before: { note: null }, reason: null, overrode: null },
  );
  assert.deepEqual(
    trackerChangeAnswer({ version: 3, changed_at: '2026-11-30T10:00:00Z', changed_by: 'u-1', changed_by_name: 'studio-1', acting_as: 'builder-2', set_by: 'person', before: { status: 'decide' }, reason: 'The owner decided', overrode: 'Only a task that is to do can be taken.' }),
    { version: 3, at: '2026-11-30T10:00:00.000Z', by: 'u-1', byName: 'studio-1', as: 'builder-2', setBy: 'person', before: { status: 'decide' }, reason: 'The owner decided', overrode: 'Only a task that is to do can be taken.' },
    'who, the agent it named, what was before, and why',
  );
});

test('why: a reason is a line of up to 1,000 characters, required where a call says so', () => {
  assert.deepEqual(parseBecause({ because: '  The owner decided  ' }), { value: 'The owner decided' });
  for (const body of [undefined, null, {}, { because: null }]) assert.deepEqual(parseBecause(body), { value: null }, JSON.stringify(body));
  for (const because of ['', '   ', 7, ['x'], 'x'.repeat(1001)]) {
    assert.deepEqual(parseBecause({ because }), { error: TRACKER_WORK_SAYS.because }, JSON.stringify(because));
    assert.deepEqual(parseBecause({ because }, { required: true }), { error: TRACKER_WORK_SAYS.noBecause }, JSON.stringify(because));
  }
  assert.deepEqual(parseBecause({}, { required: true }), { error: TRACKER_WORK_SAYS.noBecause });
  assert.deepEqual(parseBecause({ because: 'x'.repeat(1000) }, { required: true }), { value: 'x'.repeat(1000) });
});

test('the agent a call names under a shared key: one line of printable ASCII, 1 to 60 characters, read from a key alone', () => {
  assert.deepEqual(parseActingAs(' builder-2 ', { viaKey: true }), { value: 'builder-2' });
  assert.deepEqual(parseActingAs('x'.repeat(60), { viaKey: true }), { value: 'x'.repeat(60) });
  assert.deepEqual(parseActingAs('Claude (worktree nw-11) #3: a/b@c', { viaKey: true }), { value: 'Claude (worktree nw-11) #3: a/b@c' });
  assert.deepEqual(parseActingAs(undefined, { viaKey: true }), { value: null }, 'a call that names none');
  for (const header of ['', '   ', 'x'.repeat(61), 'a\nb', 'tab\there', 'café', ['a', 'b']]) {
    assert.deepEqual(parseActingAs(header, { viaKey: true }), { error: TRACKER_WORK_SAYS.badAs }, JSON.stringify(header));
  }
  assert.deepEqual(parseActingAs('builder-2', { viaKey: false }), { value: null }, 'a person signed in is themself');
  assert.deepEqual(parseActingAs('', { viaKey: false }), { value: null });
});

test('who holds a task: its session; on one key, two are told apart only when both name themselves', () => {
  assert.equal(sessionOf('studio-1'), 'studio-1');
  assert.equal(sessionOf('studio-1', null), 'studio-1');
  assert.equal(sessionOf('studio-1', 'builder-2'), 'studio-1 (builder-2)');
  const me = { id: 'u-s', name: 'studio-1' };
  const task = (session, over = {}) => ({ status: 'doing', session, owner: 'u-s', ...over });
  const holds = (t, as = null) => holdsTask(t, { ...me, as });
  assert.equal(holds(task('studio-1')), true);
  assert.equal(holds(task('studio-1 (builder-2)'), 'builder-2'), true);
  assert.equal(holds(task('studio-1 (builder-2)'), 'builder-3'), false, 'another named agent on the key');
  assert.equal(holds(task('studio-1'), 'builder-2'), true, 'taken with no name: the person’s, which each of its agents may finish');
  assert.equal(holds(task('studio-1 (builder-2)')), true, 'the person, naming none, may finish what its agent took');
  assert.equal(holds(task('studio-1 (builder-2)', { owner: 'u-other' })), false, 'only while it is theirs');
  assert.equal(holds(task('studio-1', { owner: 'u-other' }), 'builder-2'), false);
  assert.equal(holds(task('studio-10')), false, 'another session whose name starts the same');
  assert.equal(holds(task('studio-1 (x', { owner: 'u-s' })), false);
  assert.equal(holds(task('studio-1', { status: 'qa' })), false, 'only a task being done is held');
  assert.equal(holds(task(null)), false);
  assert.equal(holds(task('studio-2')), false);
});

test('a status change: one of the six, with why, and a result as a line when it says one', () => {
  assert.deepEqual(parseStatusChange({ status: 'decide', because: ' Waits on the design ' }), { value: { status: 'decide', because: 'Waits on the design', result: null } });
  assert.deepEqual(parseStatusChange({ status: 'done', because: 'QA passed', result: ' 87 pass ' }), { value: { status: 'done', because: 'QA passed', result: '87 pass' } });
  assert.deepEqual(parseStatusChange({ status: 'todo', because: 'x', result: null }), { value: { status: 'todo', because: 'x', result: null } });
  for (const status of [undefined, '', 'ready', 'blocked', 'DONE', 7]) assert.deepEqual(parseStatusChange({ status, because: 'x' }), { error: TRACKER_WORK_SAYS.notStatus }, JSON.stringify(status));
  assert.deepEqual(parseStatusChange(undefined), { error: TRACKER_WORK_SAYS.notStatus });
  for (const because of [undefined, '', ' ', 'x'.repeat(1001)]) assert.deepEqual(parseStatusChange({ status: 'todo', because }), { error: TRACKER_WORK_SAYS.noBecause });
  for (const result of ['', ' ', 7, 'x'.repeat(1001)]) assert.deepEqual(parseStatusChange({ status: 'done', because: 'x', result }), { error: TRACKER_WORK_SAYS.noResult }, JSON.stringify(result));
  assert.equal(TRACKER_WORK_SAYS.notStatus, 'A task’s status is one of todo, doing, qa, approved, done, decide.');
});
