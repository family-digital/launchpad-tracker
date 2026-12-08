import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';

import type { ProjectSettings, TrackerData, TrackerDate, TrackerGoal, TrackerMeta, TrackerTask } from '../api/types.ts';
import {
  DEFAULT_SETTINGS,
  agentStateOf,
  agentWords,
  SCOPE_BY,
  STATUS,
  addWork,
  attentionItems,
  attentionSum,
  bandOf,
  calendarOf,
  chainOf,
  courseOf,
  currentWeekTab,
  doneOn,
  goalState,
  isApart,
  itemById,
  kindLabel,
  kindsOf,
  markOf,
  missOf,
  msPartOf,
  originOf,
  owedKinds,
  proposalWords,
  scopeWays,
  searchWords,
  taskMissed,
  isLaterGoal,
  modelOf,
  msDate,
  msState,
  needsDecision,
  openByOwner,
  owedByWeek,
  owedItems,
  paceModel,
  projWeek,
  proposals,
  relDays,
  removedItems,
  roadSpan,
  rulerFlags,
  rulerOf,
  scopeGroups,
  scopeMatches,
  T,
  taskDue,
  taskFlags,
  todayIndex,
  weekKey,
  weekLanes,
  weekMonday,
  weekName,
  weekTitle,
  type Calendar,
  type RulesPart,
  pageOf,
} from './tracker.ts';
import type { AddedList } from './project-settings.ts';

const meta = (id: string, over: Partial<TrackerMeta> = {}): TrackerMeta => ({ id, version: 1, setBy: 'person', proposed: false, removed: false, removedAt: null, removedBy: null, removedNote: null, createdAt: '2026-11-17T17:00:00.000Z', createdBy: null, updatedAt: '2026-11-17T17:00:00.000Z', updatedBy: null, ...over });
const goal = (id: string, over: Partial<TrackerGoal> = {}): TrackerGoal => ({ ...meta(id), name: id, means: null, from: null, to: null, color: 1, order: null, note: null, src: null, ...over });
const task = (id: string, over: Partial<TrackerTask> = {}): TrackerTask => ({ ...meta(id), title: id, what: null, goal: null, owner: null, assignedBy: null, status: 'todo', week: null, start: null, end: null, priority: null, note: null, parts: [], waitsOn: [], src: null, url: null, extra: false, risk: null, doneOn: null, inPlanFrom: null, doneCheck: null, result: null, resultOn: null, capabilities: [], session: null, planning: false, queue: {}, ...over });
const date = (id: string, over: Partial<TrackerDate> = {}): TrackerDate => ({ ...meta(id), kind: 'milestone', title: id, notes: null, target: null, until: null, status: 'open', hitOn: null, goal: null, source: null, ...over });
const data = (over: Partial<TrackerData> = {}): TrackerData => ({ goals: [], tasks: [], dates: [], run: null, weeks: [], team: [{ id: 'u-a', name: 'Ari' }, { id: 'u-c', name: 'Cole' }], names: { 'u-a': 'Ari', 'u-c': 'Cole' }, ...over });
const TODAY = '2026-11-19'; // a Thursday, Week 5

/** The calendar Ari's Tracker had as constants (its dates and holds), under a neutral name, so his cases read as they did. */
const SETTINGS: ProjectSettings = {
  ...DEFAULT_SETTINGS,
  name: 'Northwind',
  client: 'Northwind',
  planOwner: 'Sam',
  start: '2026-10-19',
  paceFrom: '2026-11-16',
  holds: [{ from: '2026-12-21', to: '2027-01-03', label: 'Holiday hold' }],
  targets: [
    { date: '2027-01-22', label: 'Launch', short: 'Launch', major: true },
    { date: '2026-12-01', label: 'First school', short: 'Dec 1', major: true },
    { date: '2027-01-08', label: 'Feature complete', short: 'Feature complete', major: false },
    { date: '2027-01-15', label: 'First trial', short: 'First trial', major: false },
  ],
  version: 3,
};

/**
 * A stand-in module's part of the rules (`RulesPart`), as a module adds one: the bells' peals, a list of the project's
 * dates; a sentence once done is past the plan's dates and before the last peal; and its part of the band.
 */
const PEALS: AddedList = { key: 'peals', what: 'the peals', max: 5, title: 'The peals', hint: '', add: '', one: 'the peal', placeholders: { label: '', short: '' }, of: 'the bells', mark: 'Bells' };
const BELLS: RulesPart = {
  lists: [PEALS],
  course: (c, likely) => (likely <= T('2027-03-31') ? `Before the bells’ last peal, ${c.lists[0].dates.at(-1)?.label}.` : null),
  band: {
    holds: (m) => m.tasks.length > 0,
    empty: 'Ring the first bell.',
    rule: '; the peals are rung',
    headline: (n) => (n('behind') > 1 ? 'The bells are late.' : null),
    behind: ' The bells are on time.',
    facts: (m, n) => [{ label: 'Peals', value: String(n('behind')), line: `rung for ${m.cal.words.client}`, tone: null }],
  },
};
/**
 * A second stand-in module's part of the rules, with the hooks for a module's own items and words: its tasks' chimes (a
 * field of its own, `chime`), its milestones' peals (`peal`), a kind of item of its own (`chimes`), what it holds
 * missed, its flags, what needs attention of its, its proposals and removed items, a way of breaking the scope apart,
 * its words in a search, and a kind of thing owed.
 */
type Rung = { chime?: string | null; peal?: string | null };
const chimeOf = (t: TrackerTask) => (t as TrackerTask & Rung).chime ?? null;
const pealOf = (x: TrackerDate) => (x as TrackerDate & Rung).peal ?? null;
const CHIMES: RulesPart = {
  kinds: ['chimes'],
  missed: (_m, t) => (t.status !== 'done' && chimeOf(t) === 'cracked' ? { why: 'Its chime is cracked', flag: 'Cracked', goal: 'A chime is cracked' } : null),
  flags: (_m, t) => (chimeOf(t) ? [{ tone: 'chip', text: chimeOf(t) as string, title: 'Its chime', road: true }] : []),
  apart: (t) => chimeOf(t) === 'muffled',
  origin: (t) => (t.src === 'Belfry' ? 'From the belfry.' : null),
  milestone: { owns: (x) => Boolean(pealOf(x)) && !x.target, day: pealOf, words: { kind: 'Peal', why: 'A peal of the chimes', aria: 'peal', title: 'Peal' } },
  attention: {
    goals: () => [{ k: 'Chime', mark: 'C1', t: 'Tenor', st: 'late', d: '2026-11-18', why: 'Unrung', go: { kind: 'path', id: '/chimes?c=c-1' } }],
    milestones: () => [{ k: 'Chime', t: 'Treble', st: 'behind', d: null, why: '', go: { kind: 'path', id: '/chimes' } }],
  },
  quiet: { attention: () => ' or unrung', alerts: 'unrung, ' },
  proposals: () => [{ kind: 'dates', item: date('ms-peal', { proposed: true }) }],
  proposal: (_m, p) => (p.item.id === 'ms-peal' ? { say: 'A peal', flags: [{ tone: 'aside', text: 'Rung once' }] } : null),
  kindLabel: (kind) => (kind === 'chimes' ? 'chime' : null),
  removed: () => [{ kind: 'goals', id: 'c-gone', title: 'Bourdon', label: 'chime', note: null, by: null, at: '2026-11-18T12:00:00.000Z' }],
  groupings: [{ key: 'chime', name: 'Chime', keyOf: (_m, t) => chimeOf(t) ?? '', label: (k) => k || 'No chime', rank: (k) => [k ? 0 : 1, k] }],
  search: (_m, t) => [chimeOf(t)],
  searchWords: 'chimes',
  mark: (kind, item) => (kind === 'tasks' ? chimeOf(item as TrackerTask) : null),
  owed: {
    kind: 'chime', name: 'Chime', tick: 'The chimes', words: 'the chimes', tone: 'info',
    items: () => [{ kind: 'chime', id: 'c-1', title: 'Tenor', mark: 'C1', day: '2026-11-27', why: 'Rung', done: false, late: false, state: null, task: null, go: '/chimes?c=c-1' }],
  },
};
const chimed = (id: string, chime: string, over: Partial<TrackerTask> = {}) => ({ ...task(id, over), chime }) as TrackerTask;
const RUNG = { ...SETTINGS, peals: [{ date: '2027-03-31', label: 'Easter', short: 'E' }, { date: '2027-01-01', label: 'New year', short: 'NY' }] } as ProjectSettings;
const planOf = (d: TrackerData, today = TODAY) => modelOf(d, today, calendarOf(SETTINGS, d, today));
const chimedOf = (d: TrackerData, today = TODAY) => modelOf(d, today, calendarOf(SETTINGS, d, today, [CHIMES]));
const cal = (over: Partial<ProjectSettings>, d: TrackerData = data(), today = TODAY): Calendar => calendarOf({ ...DEFAULT_SETTINGS, ...over }, d, today);

test('the app’s statuses and date kinds are the server’s', async (t) => {
  const path = new URL('../../../server/tracker/model.js', import.meta.url);
  if (!existsSync(path)) return t.skip('the server’s rules are not in this checkout');
  const server = (await import(path.href)) as { TRACKER_TASK_STATUSES: string[]; TRACKER_DATE_KINDS: string[] };
  assert.deepEqual(Object.keys(STATUS), server.TRACKER_TASK_STATUSES);
  assert.deepEqual(server.TRACKER_DATE_KINDS, ['milestone'], 'the plan’s own kind: a module’s kinds are its own');
});

test('the project’s weeks: ISO weeks, week 1 from its start, a hold not counted', () => {
  const c = calendarOf(SETTINGS, data(), TODAY);
  assert.equal(weekKey('2026-11-19'), '2026-W47');
  assert.equal(weekKey('2027-01-01'), '2026-W53');
  assert.equal(weekMonday('2026-W47'), '2026-11-16');
  assert.equal(weekMonday('2027-W01'), '2027-01-04');
  assert.deepEqual(['2026-W43', '2026-W47', '2026-W52', '2026-W53', '2027-W01'].map((k) => projWeek(c, k)), [1, 5, null, null, 10]);
  assert.deepEqual([weekName(c, '2026-W47'), weekName(c, '2026-W52'), weekName(c, null)], ['Week 5', 'Holiday hold', '']);
  assert.equal(currentWeekTab(c, TODAY), 'Current week – 5');
  assert.equal(currentWeekTab(c, '2026-12-23'), 'Current week – holiday hold');
  assert.equal(weekTitle(c, '2026-W47', '2026-W47'), 'Week 5, this week · Nov 16–Nov 20');
  assert.deepEqual([todayIndex('2026-W47', '2026-W47', TODAY), todayIndex('2026-W46', '2026-W47', TODAY), todayIndex('2026-W48', '2026-W47', TODAY)], [3, 9, -1]);
});

test('with no settings, week 1 is the Monday of the earliest dated item, or this week', () => {
  const none = calendarOf(DEFAULT_SETTINGS, data(), TODAY);
  assert.deepEqual([none.start, none.paceFrom, none.holds, none.targets, none.lists, none.parts], ['2026-11-16', '2026-11-16', [], [], [], []]);
  assert.equal(none.end, '2026-12-17', 'four weeks on, with nothing dated');
  assert.equal(currentWeekTab(none, TODAY), 'Current week – 1');
  assert.deepEqual(none.words, { plan: 'the plan', owners: 'the plan’s', owner: 'the plan', client: 'the client' });
  const theirs = cal({ client: '', words: { client: 'guest' } as ProjectSettings['words'] });
  assert.equal(theirs.words.client, 'the guest', 'a project’s own word where it names no client');
  assert.equal(none.name, 'The project');
  const dated = data({ goals: [goal('g', { from: '2026-10-07', to: '2027-02-10' })], tasks: [task('t', { start: '2026-10-20' })] });
  const c = calendarOf(null, dated, TODAY);
  assert.equal(c.start, '2026-10-05', 'the Monday of Oct 7');
  assert.equal(c.end, '2027-02-10', 'the latest day an item names, past four weeks on');
  assert.equal(weekName(c, weekKey(TODAY)), 'Week 7');
  assert.equal(weekName(c, '2026-W39'), 'Before week 1');
});

test('one hold: its weeks have its name, and the weeks after it are counted without them', () => {
  const c = cal({ start: '2026-07-06', holds: [{ from: '2026-08-03', to: '2026-08-16', label: 'Summer break' }] });
  assert.deepEqual(c.holdWeeks, ['2026-08-03', '2026-08-10']);
  assert.deepEqual(['2026-W28', '2026-W31', '2026-W32', '2026-W33', '2026-W34'].map((k) => weekName(c, k)), ['Week 1', 'Week 4', 'Summer break', 'Summer break', 'Week 5']);
  assert.equal(weekName(cal({ start: '2026-07-06', holds: [{ from: '2026-08-03', to: '2026-08-07', label: '' }] }), '2026-W32'), 'Hold', 'an unnamed hold');
});

test('two holds, given in any order: each takes its own weeks out, and work skips both', () => {
  const c = cal({
    start: '2026-11-02',
    holds: [
      { from: '2027-03-29', to: '2027-04-04', label: 'Spring break' },
      { from: '2026-12-21', to: '2027-01-03', label: 'Holiday hold' },
      { from: '2027-02-10', to: '2027-02-01', label: 'Backwards, ignored' },
    ],
  });
  assert.deepEqual(c.holds.map((h) => h.label), ['Holiday hold', 'Spring break']);
  assert.deepEqual(['2026-W51', '2026-W52', '2027-W01', '2027-W13', '2027-W14'].map((k) => projWeek(c, k)), [7, null, 8, null, 20]);
  const from = T('2026-12-14');
  assert.equal(new Date(addWork(c, from, 14)).toISOString().slice(0, 10), '2027-01-11', 'two weeks of work across the two-week holiday hold');
  assert.equal(new Date(addWork(c, from, 112)).toISOString().slice(0, 10), '2027-04-26', 'and across the spring break too');
  assert.equal(new Date(addWork(c, T('2026-12-23'), 7)).toISOString().slice(0, 10), '2027-01-11', 'work starting in a hold starts after it');
});

test('the plan’s dates are read in date order, whatever order they were saved in; the charts reach the last', () => {
  const c = calendarOf(SETTINGS, data(), TODAY);
  assert.deepEqual(c.targets.map((t) => t.date), ['2026-12-01', '2027-01-08', '2027-01-15', '2027-01-22']);
  assert.equal(c.end, '2027-01-22', 'the charts reach the latest of them');
  assert.deepEqual(c.words, { plan: 'Sam’s plan', owners: 'Sam’s', owner: 'Sam', client: 'Northwind' });
  const m = planOf(data());
  const { a, b } = roadSpan(m);
  const x = (t: number) => ((t - a) / (b - a)) * 2000;
  assert.deepEqual(rulerFlags(m, a, b, x).map((f) => [f.label, f.kind]), [['Today', 'now'], ['Dec 1', 'target'], ['Launch', 'target'], ['Hold', 'hold']]);
  assert.deepEqual(rulerOf(T('2026-12-28'), T('2027-01-11')).months.map((mo) => mo.label), ['Dec', 'Jan 2027'], 'a month in another year names it');
});

test('a module’s list of dates: in the calendar in date order, where the charts end, flagged after the plan’s majors', () => {
  const c = calendarOf(RUNG, data(), TODAY, [BELLS]);
  assert.deepEqual(c.lists.map((l) => [l.list.key, l.dates.map((x) => x.short)]), [['peals', ['NY', 'E']]]);
  assert.equal(c.end, '2027-03-31', 'the charts reach the latest of the plan’s and the module’s');
  assert.deepEqual(calendarOf(SETTINGS, data(), TODAY, [BELLS]).lists, [{ list: PEALS, dates: [] }], 'none saved: an empty list');
  assert.deepEqual(calendarOf(RUNG, data(), TODAY).lists, [], 'no module: the setting is not read');
  const m = modelOf(data(), TODAY, c);
  const { a, b } = roadSpan(m);
  const x = (t: number) => ((t - a) / (b - a)) * 2000;
  assert.deepEqual(rulerFlags(m, a, b, x).map((f) => [f.label, f.kind]), [['Today', 'now'], ['Dec 1', 'target'], ['Launch', 'target'], ['E', 'added'], ['NY', 'added'], ['Hold', 'hold']], 'its last first, then the others');
});

test('the estimate’s sentence walks the plan’s dates, then a module’s', () => {
  const c = calendarOf(SETTINGS, data(), TODAY);
  assert.equal(courseOf(c, T('2026-11-30')), 'On course for First school on December 1.');
  assert.equal(courseOf(c, T('2026-12-03')), 'On course for Feature complete by January 8. Just past First school on December 1.');
  assert.equal(courseOf(c, T('2027-01-17')), 'On course for Launch by January 22. Just past First trial on January 15.');
  assert.equal(courseOf(c, T('2027-01-10')), 'On course for First trial by January 15. Just past Feature complete on January 8.');
  assert.equal(courseOf(c, T('2026-12-20')), 'On course for Feature complete by January 8. About 19 days past First school on December 1.');
  assert.equal(courseOf(c, T('2027-02-15')), 'At this pace, past Sam’s Launch: around Feb 15.');
  const rung = calendarOf(RUNG, data(), TODAY, [BELLS]);
  assert.equal(courseOf(rung, T('2027-01-17')), 'On course for Launch by January 22. Just past First trial on January 15.', 'the plan’s dates first');
  assert.equal(courseOf(rung, T('2027-02-15')), 'Before the bells’ last peal, Easter.', 'then a module’s sentence');
  assert.equal(courseOf(rung, T('2027-04-20')), 'At this pace, past Sam’s Launch: around Apr 20.', 'none from it: the plan’s');
});

test('without the plan’s dates, the estimate’s sentence says only when', () => {
  assert.equal(courseOf(cal({ targets: [{ date: '2027-01-22', label: 'Launch', short: 'Launch', major: true }] }), T('2027-02-01')), 'At this pace, past the plan’s Launch: around Feb 1.');
  assert.equal(courseOf(cal({}), T('2027-02-01')), 'At this pace, done around Feb 1.');
});

test('states: behind past the plan’s date, at risk near it; missed past a date a module holds it to', () => {
  const d = data({
    goals: [goal('g-a', { to: '2026-11-18' }), goal('g-b', { to: '2026-11-24' }), goal('g-c'), goal('g-d')],
    tasks: [
      task('t-1', { goal: 'g-a', status: 'doing', owner: 'u-a' }),
      task('t-2', { goal: 'g-b', status: 'todo' }),
      chimed('t-3', 'cracked', { goal: 'g-c', status: 'doing', owner: 'u-a' }),
      task('t-4', { goal: 'g-d', status: 'done' }),
    ],
  });
  const m = planOf(d);
  assert.deepEqual(m.goals.map((g) => goalState(m, g)), ['behind', 'atrisk', 'ontrack', 'done'], 'no module: nothing is missed');
  assert.deepEqual([taskMissed(m, m.tasks[2]), missOf(m, m.tasks[2])], [false, null]);
  const c = chimedOf(d);
  assert.deepEqual(c.goals.map((g) => goalState(c, g)), ['behind', 'atrisk', 'missed', 'done']);
  assert.deepEqual(missOf(c, c.tasks[2]), { why: 'Its chime is cracked', flag: 'Cracked', goal: 'A chime is cracked' });
  assert.equal(taskMissed(c, { ...c.tasks[2], status: 'done' }), false, 'what is done is never missed');
});

test('a milestone’s day is its target, else the day a module gives it; a module’s is missed once past, the plan’s behind', () => {
  const target = date('m-demo', { target: '2026-11-18' });
  const peal = { ...date('m-peal'), peal: '2026-11-18' } as TrackerDate;
  const hit = date('m-hit', { target: '2026-11-01', status: 'hit' });
  const d = data({ dates: [target, peal, hit] });
  const m = planOf(d);
  assert.deepEqual([msDate(m.cal, target), msDate(m.cal, peal), msPartOf(m.cal, peal)], ['2026-11-18', '', null], 'no module: one without a target has no day');
  assert.deepEqual(m.milestones.map((x) => msState(m, x)), ['behind', 'open', 'hit']);
  const c = chimedOf(d);
  assert.deepEqual([msDate(c.cal, peal), msPartOf(c.cal, peal)?.words.kind, msPartOf(c.cal, target)], ['2026-11-18', 'Peal', null]);
  assert.deepEqual(c.milestones.map((x) => msState(c, x)), ['behind', 'missed', 'hit']);
  assert.equal(msState(c, { ...target, until: '2026-11-30' }), 'open', 'a span is open until its end');
});

test('a kind of item a module adds is read as empty where the Tracker’s answer doesn’t hold it', () => {
  const d = data();
  assert.equal(planOf(d).all, d, 'no module: the answer as it came');
  const c = chimedOf(d);
  assert.deepEqual((c.all as unknown as { chimes: unknown[] }).chimes, []);
  assert.equal(c.all.tasks, d.tasks);
  const held = { ...d, chimes: [{ id: 'c-1' }] } as unknown as TrackerData;
  assert.equal(chimedOf(held).all, held, 'held: as it came');
  assert.deepEqual([kindsOf(planOf(d).cal), kindsOf(c.cal)], [['goals', 'tasks', 'dates'], ['goals', 'tasks', 'dates', 'chimes']]);
  assert.deepEqual([itemById(chimedOf(held), 'c-1'), itemById(c, 'nothing')], [{ id: 'c-1' }, null]);
});

test('needs a decision and attention, worst first, each with where it goes, in the plan’s name; a module’s among them', () => {
  const d = data({
    goals: [goal('g-a', { to: '2026-11-18' })],
    tasks: [
      task('t-decide', { goal: 'g-a', status: 'decide', end: '2026-11-25' }),
      task('t-week', { goal: 'g-a', week: '2026-W47', end: '2026-11-18' }),
      task('t-stale', { goal: 'g-a', status: 'doing', owner: 'u-a', updatedAt: '2026-11-01T10:00:00.000Z' }),
      task('t-ok', { goal: 'g-a', status: 'doing', owner: 'u-a', updatedAt: '2026-11-18T10:00:00.000Z' }),
    ],
  });
  const m = planOf(d);
  assert.deepEqual(needsDecision(m).map((x) => [x.t.id, x.why]), [
    ['t-decide', 'Marked “needs a decision”'],
    ['t-week', 'A week’s target past its end, Nov 18'],
    ['t-stale', 'In progress, no change since Nov 1'],
  ]);
  const att = attentionItems(m);
  assert.deepEqual(att.map((x) => [x.k, x.st, x.go.kind]), [['Goal', 'behind', 'goal-row'], ['Task', 'decide', 'task-road'], ['Task', 'decide', 'task-road'], ['Task', 'decide', 'task-road']]);
  assert.equal(att[0].why, 'Sam’s plan ends it on Nov 18');
  assert.equal(attentionSum(m, att), '1 behind target · 3 need a decision');
  const plain = modelOf(d, TODAY, calendarOf(DEFAULT_SETTINGS, d, TODAY));
  const att2 = attentionItems(plain);
  assert.deepEqual([att2[0].why, attentionSum(plain, att2)], ['The plan ends it on Nov 18', '1 behind target · 3 need a decision']);

  // A module's: after the goals' and after the milestones'; a task past its date is missed, and its goal says why.
  const c = chimedOf(data({ ...d, dates: [date('m-1', { target: '2026-11-10' })], tasks: [...d.tasks, chimed('t-cracked', 'cracked', { goal: 'g-a' })] }));
  const att3 = attentionItems(c);
  assert.deepEqual(att3.map((x) => [x.k, x.mark ?? null, x.st, x.go.kind]), [
    ['Goal', null, 'missed', 'goal-row'],
    ['Task', null, 'missed', 'task-road'],
    ['Milestone', null, 'behind', 'dates'],
    ['Chime', null, 'behind', 'path'],
    ['Chime', 'C1', 'late', 'path'],
    ['Task', null, 'decide', 'task-road'],
    ['Task', null, 'decide', 'task-road'],
    ['Task', null, 'decide', 'task-road'],
  ]);
  assert.deepEqual([att3[0].why, att3[1].why, att3[2].why, att3[4].go.id], ['A chime is cracked', 'Its chime is cracked', 'A target in Sam’s plan', '/chimes?c=c-1']);
  assert.equal(attentionSum(c, att3), '2 missed · 2 behind target · 1 late from Northwind · 3 need a decision');
});

test('flags: a module’s first, then risk 3, missed or behind, needs an owner by Wednesday, extra', () => {
  const t1 = task('t-1', { risk: 3, end: '2026-11-18', week: '2026-W47', extra: true });
  const m = planOf(data({ tasks: [t1] }));
  const flags = taskFlags(m, m.tasks[0]);
  assert.deepEqual(flags.map((f) => [f.tone, f.text, f.road ?? false]), [['warn', 'Risk 3', true], ['warn', 'Behind target', false], ['warn', 'Needs an owner', false], ['good', 'Extra: done, not in the plan', false]]);
  assert.equal(flags[0].title, 'Risk, from Sam’s plan (1 to 3)');
  const c = chimedOf(data({ tasks: [{ ...t1, chime: 'cracked' } as TrackerTask] }));
  assert.deepEqual(taskFlags(c, c.tasks[0]).map((f) => [f.tone, f.text, f.road ?? false]), [['chip', 'cracked', true], ['warn', 'Risk 3', true], ['bad', 'Cracked', false], ['warn', 'Needs an owner', false], ['good', 'Extra: done, not in the plan', false]], 'missed over behind');
  // Set apart on the road, and what its source says of it, where a module says so.
  const belfry = { ...t1, src: 'Belfry' };
  assert.deepEqual([isApart(m.cal, t1), isApart(c.cal, { ...t1, chime: 'muffled' } as TrackerTask), isApart(c.cal, t1)], [false, true, false]);
  assert.deepEqual([originOf(m.cal, belfry), originOf(c.cal, belfry), originOf(c.cal, t1)], [null, 'From the belfry.', null]);
});

test('the chain: what a task waits on and what it unblocks', () => {
  const m = planOf(data({ tasks: [task('t-a'), task('t-b', { waitsOn: ['t-a'] }), task('t-c', { waitsOn: ['t-b'] })] }));
  assert.deepEqual([...chainOf(m, 't-b')].sort(), ['t-a', 't-b', 't-c']);
  assert.deepEqual([...chainOf(m, 't-a')].sort(), ['t-a', 't-b']);
});

test('the pace: no estimate before two full weeks of finishes; then where done is heading', () => {
  const early = planOf(data({ tasks: [task('t-1', { status: 'done', doneOn: '2026-11-17' }), task('t-2')] }));
  const p = paceModel(early);
  assert.deepEqual([p.doneNow, p.scopeNow, p.remaining, p.est, p.why], [1, 2, 1, null, 'Not enough weeks yet for an estimate']);
  assert.equal(p.points.at(-1)?.now, true);
  const later = planOf(data({
    tasks: [
      ...['2026-11-17', '2026-11-18', '2026-11-24', '2026-11-25', '2026-12-01'].map((d, i) => task(`t-d${i}`, { status: 'done', doneOn: d, inPlanFrom: '2026-11-16' })),
      ...[1, 2, 3, 4].map((i) => task(`t-o${i}`, { inPlanFrom: '2026-11-16' })),
    ],
  }), '2026-12-09');
  const q = paceModel(later);
  assert.ok(q.est);
  assert.equal(q.est.n, 3, 'three full weeks since the first finish recorded here');
  assert.deepEqual([q.est.lo, q.est.hi], [1, 2]);
  assert.ok(q.est.late !== null && q.est.early <= q.est.likely && q.est.likely <= q.est.late);
  assert.equal(doneOn(later, task('x', { status: 'done', end: '2026-12-01' })), '2026-12-01');
  assert.equal(paceModel(planOf(data())).why, 'No tasks in the plan yet');
});

test('the pace with no settings starts at week 1 and never draws a point before it', () => {
  const d = data({ tasks: [task('t-1', { status: 'done', doneOn: '2026-11-18', start: '2026-11-16' })] });
  const p = paceModel(modelOf(d, TODAY, calendarOf(null, d, TODAY)));
  assert.deepEqual(p.points.map((x) => [new Date(x.t).toISOString().slice(0, 10), x.done]), [['2026-11-16', 0], ['2026-11-19', 1]]);
  assert.ok(p.points.every((x) => Number.isFinite(x.t)));
});

test('the band: an empty plan says so; otherwise risk or the estimate, and the facts', () => {
  const empty = planOf(data());
  assert.deepEqual([bandOf(empty, paceModel(empty), []).headline, bandOf(empty, paceModel(empty), []).say], ['The plan is empty so far.', 'Add the first goal with + Add. Every task and target lives here.']);
  const m = planOf(data({ goals: [goal('g-a', { to: '2026-11-18' })], tasks: [task('t-1', { goal: 'g-a', status: 'done' }), task('t-2', { goal: 'g-a' })] }));
  const b = bandOf(m, paceModel(m), attentionItems(m));
  assert.equal(b.headline, '1 thing behind Sam’s targets.');
  assert.deepEqual(b.facts.map((f) => [f.label, f.value]), [['Tasks done', '1 / 2'], ['Behind target', '1']]);
  assert.equal(b.label, 'Northwind · Thu Nov 19 · Week 5');
  assert.match(b.say, /what we aim for\. /);
});

test('a module’s part of the band: what it holds, its empty words, its rule, its headline, its facts', () => {
  const ring = (d: TrackerData) => modelOf(d, TODAY, calendarOf(RUNG, d, TODAY, [BELLS]));
  const empty = ring(data());
  assert.deepEqual([bandOf(empty, paceModel(empty), []).headline, bandOf(empty, paceModel(empty), []).say], ['The plan is empty so far.', 'Ring the first bell.']);
  const held = ring(data({ tasks: [task('t-1')] }));
  assert.notEqual(bandOf(held, paceModel(held), []).headline, 'The plan is empty so far.', 'what it holds counts with no goal');
  const one = ring(data({ goals: [goal('g-a', { to: '2026-11-18' })], tasks: [task('t-2', { goal: 'g-a' })] }));
  const b = bandOf(one, paceModel(one), attentionItems(one));
  assert.equal(b.headline, '1 thing behind Sam’s targets. The bells are on time.');
  assert.deepEqual(b.facts.map((f) => [f.label, f.value, f.line]), [['Tasks done', '0 / 1', 'across all goals'], ['Behind target', '1', 'past Sam’s dates'], ['Peals', '1', 'rung for Northwind']]);
  assert.match(b.say, /what we aim for; the peals are rung\. /);
  const two = ring(data({ goals: [goal('g-a', { to: '2026-11-18' }), goal('g-b', { to: '2026-11-17' })], tasks: [task('t-2', { goal: 'g-a' }), task('t-3', { goal: 'g-b' })] }));
  assert.equal(bandOf(two, paceModel(two), attentionItems(two)).headline, 'The bells are late.');
});

test('the band with no settings names the plan and the client in general words', () => {
  const d = data({ goals: [goal('g-a')], tasks: [task('t-1', { goal: 'g-a' })] });
  const m = modelOf(d, TODAY, calendarOf(null, d, TODAY));
  const b = bandOf(m, paceModel(m), attentionItems(m));
  assert.equal(b.headline, 'On track for the plan’s dates.');
  assert.equal(b.label, 'The project · Thu Nov 19 · Week 1');
  assert.deepEqual(b.facts.map((f) => f.label), ['Tasks done', 'Behind target']);
  assert.match(b.say, /^Measured against the plan’s dates/);
});

test('the week: each goal a lane, each target a clip on its days, packed into rows', () => {
  const m = planOf(data({
    goals: [goal('g-a', { order: 1 }), goal('g-b', { order: 2 })],
    tasks: [
      task('t-1', { goal: 'g-b', week: '2026-W47', start: '2026-11-16', end: '2026-11-18' }),
      task('t-2', { goal: 'g-b', week: '2026-W47', start: '2026-11-17', end: '2026-11-20' }),
      task('t-3', { goal: 'g-b', week: '2026-W47', start: '2026-11-19', end: '2026-11-20' }),
      task('t-4', { goal: 'g-a', week: '2026-W47' }),
      task('t-5', { goal: 'g-a', week: '2026-W46' }),
    ],
  }));
  const lanes = weekLanes(m, '2026-W47');
  assert.deepEqual(lanes.map((l) => l.goalId), ['g-a', 'g-b']);
  assert.deepEqual(lanes[1].clips.map((c) => [c.t.id, c.s, c.e, c.row]), [['t-1', 0, 2, 0], ['t-2', 1, 4, 1], ['t-3', 3, 4, 0]]);
  assert.deepEqual(lanes[0].clips.map((c) => [c.s, c.e]), [[0, 4]], 'no dates: the whole week');
});

test('relative days', () => {
  assert.deepEqual([relDays('2026-11-22', TODAY), relDays(TODAY, TODAY), relDays('2026-11-17', TODAY)], ['in 3 days', 'today', '2 days ago']);
});

test('proposals, kinds in words and Removed: the plan’s, then a module’s', () => {
  const d = data({
    tasks: [task('t-p', { proposed: true })],
    dates: [date('m-p', { proposed: true, source: 'Monday’s meeting' }), date('m-x', { removed: true, removedAt: '2026-11-17T10:00:00.000Z' })],
  });
  const m = planOf(d);
  assert.deepEqual(proposals(m).map((p) => [p.kind, p.item.id]), [['tasks', 't-p'], ['dates', 'm-p']]);
  assert.deepEqual(proposalWords(m, proposals(m)[1]), { say: 'Milestone · from Monday’s meeting', flags: [] });
  assert.deepEqual(proposalWords(m, { kind: 'dates', item: date('m-q') }).say, 'Milestone');
  assert.deepEqual([kindLabel(m.cal, 'goals'), kindLabel(m.cal, 'tasks'), kindLabel(m.cal, 'dates', { kind: 'milestone' }), kindLabel(m.cal, 'dates'), kindLabel(m.cal, 'chimes')], ['goal', 'task', 'milestone', 'date', 'chimes']);
  assert.deepEqual(removedItems(m.all, m.cal).map((r) => [r.id, r.label]), [['m-x', 'milestone']]);
  const c = chimedOf(d);
  assert.deepEqual(proposals(c).map((p) => p.item.id), ['t-p', 'm-p', 'ms-peal']);
  assert.deepEqual(proposalWords(c, proposals(c)[2]), { say: 'A peal', flags: [{ tone: 'aside', text: 'Rung once' }] });
  assert.equal(proposalWords(c, proposals(c)[1]).say, 'Milestone · from Monday’s meeting', 'the plan’s, where the module says nothing');
  assert.equal(kindLabel(c.cal, 'chimes'), 'chime');
  assert.deepEqual(removedItems(c.all, c.cal).map((r) => [r.id, r.label]), [['c-gone', 'chime'], ['m-x', 'milestone']], 'newest removal first');
});

test('proposals, removed and owners; a goal after the next hold is later', () => {
  const m = planOf(data({
    goals: [goal('g-later', { from: '2027-01-05' }), goal('g-gone', { removed: true, removedAt: '2026-11-18T10:00:00.000Z', removedBy: 'u-a', removedNote: 'Merged' })],
    tasks: [task('t-p', { proposed: true, setBy: 'agent' }), task('t-a', { owner: 'u-a', status: 'doing' }), task('t-n'), task('t-x', { removed: true, removedAt: '2026-11-19T10:00:00.000Z' })],
    run: { id: 'r', ranAt: null, mode: 'daily', note: null, since: [], unplanned: [], scope: [], readNotes: [], planned: {}, weekKey: null, weekSummary: null, lastPrCheck: null },
  }));
  assert.deepEqual(proposals(m).map((p) => [p.kind, p.item.id]), [['tasks', 't-p']]);
  assert.deepEqual(removedItems(m.all).map((r) => [r.kind, r.id, r.label]), [['tasks', 't-x', 'task'], ['goals', 'g-gone', 'goal']]);
  assert.deepEqual(openByOwner(m).map((o) => [o.name, o.tasks.map((t) => t.id)]), [['Ari', ['t-a']], ['Cole', []], ['No owner', ['t-n']]]);
  assert.equal(isLaterGoal(m, m.all.goals[0]), true);
  assert.equal(isLaterGoal({ ...m, today: '2027-01-10' }, m.all.goals[0]), false, 'once the hold is over, nothing is folded for it');
  assert.equal(isLaterGoal(modelOf(m.all, TODAY, calendarOf(null, m.all, TODAY)), m.all.goals[0]), false, 'no hold ahead, nothing is later');
  const span = roadSpan(m);
  assert.ok(span.a < span.b);
});

test('an empty project’s road and ruler are finite and in order', () => {
  const m = modelOf(data(), TODAY, calendarOf(null, data(), TODAY));
  const { a, b } = roadSpan(m);
  assert.ok(Number.isFinite(a) && Number.isFinite(b) && a < b);
  assert.deepEqual(rulerFlags(m, a, b, (t) => t / DAY_PX).map((f) => f.label), ['Today']);
});
const DAY_PX = 86_400_000 / 10;

/* ---- the scope tab ------------------------------------------------------------------------- */

test('the scope, broken apart by goal, status, owner, risk, a module’s way and due month', () => {
  const m = planOf(data({
    goals: [goal('g-pay', { name: 'Payments', order: 2 }), goal('g-acc', { name: 'Accounts', order: 1 })],
    tasks: [
      task('t-1', { title: 'Sign-in', what: 'Email and password, with reset', goal: 'g-acc', status: 'done', owner: 'u-a', risk: 1, end: '2026-11-20' }),
      task('t-2', { title: 'Card checkout', goal: 'g-pay', status: 'doing', owner: 'u-c', risk: 3, end: '2026-12-04', note: 'Ask about 9.2' }),
      task('t-3', { title: 'Refunds', goal: 'g-pay', status: 'todo', risk: 3, week: '2026-W50' }),
      task('t-4', { title: 'A favour', status: 'qa' }),
      task('t-5', { title: 'Removed', goal: 'g-pay', removed: true }),
    ],
  }));
  const said = (mm: typeof m, by: string) => scopeGroups(mm, by).map((g) => `${g.label}: ${g.tasks.map((t) => t.id).join(' ')}`);
  assert.deepEqual(said(m, 'goal'), ['Accounts: t-1', 'Payments: t-2 t-3', 'No goal: t-4'], 'the goals in the road’s order, what has none last');
  assert.deepEqual(said(m, 'status'), ['Not started: t-3', 'In progress: t-2', 'Ready for QA: t-4', 'Done: t-1'], 'only the statuses in use');
  assert.deepEqual(said(m, 'owner'), ['Ari: t-1', 'Cole: t-2', 'No owner: t-3 t-4']);
  assert.deepEqual(said(m, 'risk'), ['Risk 3: t-2 t-3', 'Risk 1: t-1', 'No risk set: t-4'], 'the riskiest first');
  assert.deepEqual(said(m, 'month'), ['November 2026: t-1', 'December 2026: t-2 t-3', 'No date: t-4'], 'by its end, else its week’s Friday');
  assert.deepEqual(scopeWays(m.cal), Object.entries(SCOPE_BY));
  assert.deepEqual(Object.keys(SCOPE_BY), ['goal', 'status', 'owner', 'risk', 'month']);

  // A search reads the title, the specification, the note, the goal and the owner.
  const found = (mm: typeof m, q: string) => mm.tasks.filter((t) => scopeMatches(mm, t, q)).map((t) => t.id);
  assert.deepEqual([found(m, 'reset'), found(m, 'PAYMENTS'), found(m, 'cole'), found(m, '9.2'), found(m, ' '), found(m, 'nothing')], [['t-1'], ['t-2', 't-3'], ['t-2'], ['t-2'], ['t-1', 't-2', 't-3', 't-4'], []]);
  assert.deepEqual(scopeGroups(m, 'goal', m.tasks.filter((t) => scopeMatches(m, t, 'card'))).map((g) => g.label), ['Payments'], 'a group with nothing left is left out');
  assert.equal(taskDue(m.taskById.get('t-3')!), '2026-12-11');
  assert.equal(searchWords(m.cal), 'titles, specifications, owners');

  // A module's way comes after risk, ranked its own way; a search reads its words too, and it marks a title.
  const c = chimedOf(data({ ...m.all, tasks: m.all.tasks.map((t) => (t.id === 't-3' ? { ...t, chime: 'B2' } : t.id === 't-4' ? { ...t, chime: 'A1' } : t)) }));
  assert.deepEqual(scopeWays(c.cal).map(([k]) => k), ['goal', 'status', 'owner', 'risk', 'chime', 'month']);
  assert.deepEqual(said(c, 'chime'), ['A1: t-4', 'B2: t-3', 'No chime: t-1 t-2']);
  assert.deepEqual([found(m, 'b2'), found(c, 'b2')], [[], ['t-3']]);
  assert.equal(searchWords(c.cal), 'titles, specifications, chimes, owners');
  assert.deepEqual([markOf(m.cal, 'tasks', c.tasks[2]), markOf(c.cal, 'tasks', c.tasks[2]), markOf(c.cal, 'tasks', c.tasks[0])], [null, 'B2', null]);
});

test('what is owed by when: the milestones and the work, soonest first; a module’s first on its day', () => {
  const d = data({
    dates: [
      date('ms-1', { title: 'Design set A', target: '2026-11-13' }),
      date('ms-2', { title: 'Launch', target: '2027-01-15', status: 'hit' }),
      date('ms-3', { title: 'Review', target: '2026-11-27' }),
    ],
    tasks: [
      task('t-1', { title: 'Card checkout', end: '2026-12-04' }),
      task('t-2', { title: 'Weekly report', end: '2026-11-27', status: 'doing' }),
      task('t-3', { title: 'Monthly report', week: '2026-W50' }),
      task('t-4', { title: 'Sign-in', end: '2026-11-13', status: 'done' }),
      task('t-5', { title: 'Someday' }),
    ],
  });
  const m = planOf(d);
  const all = owedItems(m);
  assert.deepEqual(all.map((o) => [o.kind, o.id, o.day, o.done, o.late]), [
    ['milestone', 'ms-1', '2026-11-13', false, true],
    ['work', 't-4', '2026-11-13', true, false],
    ['milestone', 'ms-3', '2026-11-27', false, false],
    ['work', 't-2', '2026-11-27', false, false],
    ['work', 't-1', '2026-12-04', false, false],
    ['work', 't-3', '2026-12-11', false, false],
    ['milestone', 'ms-2', '2027-01-15', true, false],
    ['work', 't-5', null, false, false],
  ], 'a day’s milestones before its work; what has no day last');
  assert.ok(all.every((o) => o.mark === null && o.go === undefined), 'no module: no marks, and each opens its editor');
  assert.deepEqual(owedKinds(m.cal), [
    { kind: 'milestone', name: 'Milestone', tick: 'Milestones', words: 'the milestones', tone: 'warn' },
    { kind: 'work', name: 'Work', tick: 'The work', words: 'the tasks', tone: 'mute' },
  ]);

  const weeks = owedByWeek(m, all.filter((o) => !o.done));
  assert.deepEqual(weeks.map((w) => [w.week, w.items.map((o) => o.id).join(' ')]), [
    ['2026-W46', 'ms-1'], ['2026-W48', 'ms-3 t-2'], ['2026-W49', 't-1'], ['2026-W50', 't-3'], [null, 't-5'],
  ]);
  assert.deepEqual([weeks[0].label, weeks.at(-1)!.label], [`${weekName(m.cal, '2026-W46')} · week of Nov 9`, 'No date yet']);

  const c = chimedOf(d);
  const owed = owedItems(c);
  assert.deepEqual(owed.map((o) => o.id), ['ms-1', 't-4', 'c-1', 'ms-3', 't-2', 't-1', 't-3', 'ms-2', 't-5'], 'a module’s kind first on its day');
  assert.deepEqual(owedKinds(c.cal).map((k) => [k.kind, k.tick, k.words, k.tone]), [['chime', 'The chimes', 'the chimes', 'info'], ['milestone', 'Milestones', 'the milestones', 'warn'], ['work', 'The work', 'the tasks', 'mute']]);
  assert.deepEqual([owed[2].go, owed[2].mark], ['/chimes?c=c-1', 'C1']);
});

test('the weekday agent: off without a key of its own here, whatever a run left; waiting with one and no run; on once it ran', () => {
  const run = { id: 'r-1' } as TrackerData['run'];
  assert.equal(agentStateOf({ run: null, agentKey: false }), 'off');
  assert.equal(agentStateOf({ run, agentKey: false }), 'off', 'an imported or earlier run is not the agent running now');
  assert.equal(agentStateOf({ run: null, agentKey: true }), 'waiting');
  assert.equal(agentStateOf({ run, agentKey: true }), 'on');
  assert.equal(agentStateOf({ run: null }), 'waiting', 'a server that doesn’t say is taken to have a key');
  assert.equal(agentStateOf({ run }), 'on');
});

test('where the weekday agent isn’t set up, its empty parts say so and never what it does; where it is, what it will do', () => {
  const off = agentWords('off');
  for (const part of ['since', 'proposed', 'extra'] as const) assert.match(off[part], /isn’t set up on this Tracker\.$/, part);
  assert.doesNotMatch(off.targets, /agent|copied/i);
  assert.equal(off.since, 'The weekday agent that reads the pull requests isn’t set up on this Tracker.');
  assert.equal(off.proposed, 'The weekday agent that drafts the week from Monday’s meeting isn’t set up on this Tracker.');
  assert.equal(off.extra, 'The weekday agent that finds merges matching no task isn’t set up on this Tracker.');
  assert.equal(off.targets, 'Targets set for this week show here.');
  assert.equal(agentWords('off', { canWrite: true }).targets, 'Add this week’s targets yourself.');

  const waiting = agentWords('waiting', { canWrite: true });
  assert.equal(waiting.since, 'The weekday agent hasn’t run yet.');
  assert.equal(waiting.extra, 'The weekday agent hasn’t run yet. After its first run, merges that match no task show here.');
  assert.equal(waiting.targets, 'The agent drafts them from Monday’s meeting summary under “Proposed by Claude”, or add one yourself.');

  const on = agentWords('on');
  assert.equal(on.since, 'No pull requests merged or opened since the last run.');
  assert.equal(on.extra, 'Nothing: every merge matched a task.');
  assert.equal(on.targets, 'The agent drafts them from Monday’s meeting summary under “Proposed by Claude”.');
  assert.equal(on.proposed, waiting.proposed);
});

test('a task’s page: its link, what it says without one, or a template’s page path pushed without the folder’s address, as text', () => {
  // Linked: what it says, else "Pull request".
  assert.deepEqual(pageOf(task('a', { url: 'https://git.example.com/acme/pull/7', src: 'acme#7' })), { href: 'https://git.example.com/acme/pull/7', text: 'acme#7' });
  assert.deepEqual(pageOf(task('a', { url: 'https://git.example.com/acme/pull/7' })), { href: 'https://git.example.com/acme/pull/7', text: 'Pull request' });
  // A link pushed against the folder's address wins over the path it was read from.
  assert.deepEqual(
    pageOf(task('a', { url: 'https://templates.example.com/pqc/playbook.md#wave-0', src: 'playbook.md', queue: { id: 'q1', reference: 'playbook.md', url: 'playbook.md#wave-0' } })),
    { href: 'https://templates.example.com/pqc/playbook.md#wave-0', text: 'playbook.md' },
  );
  assert.deepEqual(pageOf(task('a', { src: 'From the plan' })), { href: null, text: 'From the plan' });
  // Pushed without --base-url: the page's path in the template's folder, never a link.
  assert.deepEqual(pageOf(task('a', { queue: { id: 'q1', reference: 'recommendations/04-ssh.md', url: 'recommendations/04-ssh.md' } })), { href: null, text: 'recommendations/04-ssh.md' });
  assert.deepEqual(pageOf(task('a', { queue: { id: 'q1', url: ' playbook.md#wave-0 ' } })), { href: null, text: 'playbook.md#wave-0' }, 'a relative url, with no reference');
  // Nothing that isn't a path in the folder: an address, a path from the root, a fragment alone, spaces, not text.
  for (const queue of [{}, { reference: '' }, { url: 'https://templates.example.com/x.md' }, { url: 'javascript:alert(1)' }, { reference: '/etc/passwd' }, { url: '#wave-0' }, { reference: 'two words.md' }, { reference: 42 }, { reference: 'x'.repeat(501) }]) {
    assert.equal(pageOf(task('a', { queue })), null, JSON.stringify(queue).slice(0, 60));
  }
});
