// A plan's TOML as a Tracker (`server/tracker/planImport.js`): the plan's own calendar (the plan
// tool's rules), the words a dependency is needed by, what each table becomes, what didn't fit
// said in words, and that what's made imports. Pure, on tests/fixtures/plan-small.toml; the
// script and the import into a real Tracker are `integration/plan.test.js`'s.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parse } from 'smol-toml';

import { parseProjectSettings } from '../server/project.js';
import { TRACKER_ID_RE, planTrackerImport } from '../server/tracker/model.js';
import { clean, isoWeek, neededDay, planCalendar, plainDates, planToTracker, readPlan, slug } from '../server/tracker/planImport.js';
import { weekKey } from '../web/src/lib/tracker.ts';

const TAKEN = '2026-11-19T22:00:00Z';
const fixture = () => plainDates(parse(readFileSync(new URL('./fixtures/plan-small.toml', import.meta.url), 'utf8')));
const made = (raw = fixture(), opts = {}) => {
  const answer = planToTracker(raw, { takenAt: TAKEN, ...opts });
  assert.ok(answer.value, answer.error);
  return answer.value;
};
/** A document's data without what every document carries alike. */
const fields = (doc) => {
  const { createdAt, updatedAt, setBy, proposed, ...rest } = doc.data;
  assert.deepEqual({ createdAt, updatedAt, setBy, proposed }, { createdAt: TAKEN, updatedAt: TAKEN, setBy: 'person', proposed: false });
  return rest;
};
const byId = (docs, id) => docs.find((d) => d.id === id) ?? assert.fail(`no ${id}`);

// ---- the plan's calendar --------------------------------------------------------------------

test('week 1 is the start’s week from its Monday; a week with three working days in a break is no plan week, two is', () => {
  const cal = planCalendar({ start: '2026-11-18', breaks: [{ from: '2026-11-25', to: '2026-11-29' }, { from: '2026-12-10', to: '2026-12-13' }] });
  assert.equal(cal.first, '2026-11-16');
  assert.deepEqual([1, 2, 3, 4].map(cal.monday), ['2026-11-16', '2026-11-30', '2026-12-07', '2026-12-14'], 'Wed–Fri out takes the week; Thu–Fri leaves it');
  assert.equal(cal.friday(2), '2026-12-04');
  assert.equal(cal.monday(1), '2026-11-16', 'asked again, in any order');
});

test('a phase’s weeks count from its start_week; no phase, or one the plan hasn’t, from week 1', () => {
  const cal = planCalendar({ start: '2026-11-16', phases: [{ number: 2, start_week: 15 }] });
  assert.deepEqual([cal.offset(2), cal.offset(null), cal.offset(3)], [14, 0, 0]);
});

test('a day’s ISO week is the Tracker’s own key for it, across year ends and 53-week years', () => {
  for (let t = Date.parse('2020-12-20'); t <= Date.parse('2027-01-10'); t += 86_400_000 * 3) {
    const day = new Date(t).toISOString().slice(0, 10);
    assert.equal(isoWeek(day), weekKey(day), day);
  }
  assert.deepEqual([isoWeek('2026-12-28'), isoWeek('2027-01-03'), isoWeek('2027-01-04'), isoWeek('2021-01-03')], ['2026-W53', '2026-W53', '2027-W01', '2020-W53']);
});

test('a dependency’s needed words become a day when they name a plan week, and nothing when they don’t', () => {
  const cal = planCalendar({ start: '2026-11-16', breaks: [{ from: '2026-12-19', to: '2027-01-03' }], phases: [{ number: 1, start_week: 1 }, { number: 2, start_week: 4 }] });
  const phases = new Set([1, 2]);
  for (const [words, day] of [
    ['End of week 1', '2026-11-20'],
    ['end of Week 2', '2026-11-27'],
    ['By week 3', '2026-12-04'],
    ['Week 4', '2026-12-11'],
    ['Early in week 3', '2026-11-30'],
    ['Before week 1', '2026-11-13'],
    ['Weeks 2–3', '2026-11-23'],
    ['Weeks 2-3', '2026-11-23'],
    ['End of phase 2 week 2', '2026-12-18'],
    ['End of phase 2 week 3', '2027-01-08'],
    ['Phase 2 weeks 1–2', '2026-12-07'],
    ['Before phase 2 week 1', '2026-12-04'],
    ['By launch', null],
    ['Two weeks ahead', null],
    ['End of phase 3 week 1', null],
    ['Week 0', null],
    ['', null],
  ]) assert.equal(neededDay(words, cal, phases), day, words);
});

test('prose is paragraphs of single spaces, as the plan tool made it; an id is its words, cut at one', () => {
  assert.equal(clean('  One\n  line,\twrapped.\n\n\n Two. \n'), 'One line, wrapped.\n\nTwo.');
  assert.equal(clean(undefined), '');
  assert.equal(slug('Sign-in: Email & Password!'), 'sign-in-email-password');
  assert.equal(slug('Ana Díaz'), 'ana-diaz');
  assert.equal(slug('!!!'), 'x');
  assert.equal(slug('alpha beta gamma', 12), 'alpha-beta');
  assert.equal(slug('abcdefghijklmnop', 5), 'abcde', 'one long word is cut where it must be');
});

// ---- what each table becomes -----------------------------------------------------------------

test('each workstream is a goal: its intro its means, its note its note, its span its items’, in its own colour and order', () => {
  const { goals } = made().export.collections;
  assert.deepEqual(goals.map((g) => [g.id, fields(g)]), [
    ['g-accounts', { name: 'Accounts', means: 'Who signs in, and what each may do.', from: '2026-11-16', to: '2026-12-11', color: 1, order: 1, note: 'up in week 2', src: 'The plan: Phase 1' }],
    ['g-release', { name: 'Release', means: '', from: '2026-12-14', to: '2027-01-08', color: 2, order: 2, note: '', src: 'The plan: Phase 2 (Second release)' }],
  ]);
});

test('each item is a task in its goal: its weeks its start, end and week (breaks skipped), its status the Tracker’s, its owner a people key', () => {
  const { tasks } = made().export.collections;
  assert.deepEqual(tasks.map((t) => t.id), ['t-sign-in', 't-roles', 't-roles-2', 't-store-listing', 't-screenshots'], 'one name twice is two ids');
  assert.deepEqual(fields(byId(tasks, 't-sign-in')), {
    title: 'Sign-in', what: 'Email and password.', goal: 'g-accounts', owner: 'sam-lee', status: 'doing', week: '2026-W47', start: '2026-11-16', end: '2026-12-04',
    priority: '', note: 'Waits on the brand assets.\n\nThen the roles.', parts: [], waitsOn: [], doneCheck: '', result: '', resultOn: '', session: '', risk: 2, src: 'The plan: Phase 1, weeks 1–2',
  });
  const roles = fields(byId(tasks, 't-roles'));
  assert.deepEqual([roles.status, roles.note, roles.week, roles.start, roles.end], ['todo', 'Blocked, as the plan has it.', '2026-W50', '2026-12-07', '2026-12-11'], 'blocked is to do, said so');
  const unscheduled = fields(byId(tasks, 't-roles-2'));
  assert.deepEqual([unscheduled.status, unscheduled.week, unscheduled.start, unscheduled.end, unscheduled.risk, unscheduled.src], ['done', '', '', '', null, 'The plan: Phase 1, not scheduled']);
  const shots = fields(byId(tasks, 't-screenshots'));
  assert.deepEqual([shots.owner, shots.week, shots.start, shots.end], ['ana-diaz', '2027-W01', '2027-01-04', '2027-01-08'], 'phase 2’s week 2 is after the holiday hold');
});

test('notes longer than a task’s note holds go under What, after the spec, and the note says so', () => {
  const raw = fixture();
  raw.workstream[0].item[0].notes = 'word '.repeat(250);
  const task = fields(byId(made(raw).export.collections.tasks, 't-sign-in'));
  assert.equal(task.what, `Email and password.\n\nNotes: ${'word '.repeat(250).trim()}`);
  assert.equal(task.note, 'The plan’s notes on this are longer than a note holds: they’re under What, after the spec.');
});

test('each milestone is a milestone on its own date or by its week’s Friday; an input says who supplies it; done is hit on its day', () => {
  const { milestones } = made().export.collections;
  assert.deepEqual(milestones.map((m) => [m.id, fields(m)]), [
    ['m-brand-assets', { title: 'Brand assets', date: '2026-11-20', kind: 'target', status: 'hit', hitOn: '2026-11-18', notes: 'An input: Example Co supplies it. From the designers.', src: 'The plan: Phase 1, week 1, by its Friday' }],
    ['m-kickoff-day', { title: 'Kickoff day', date: '2026-11-23', kind: 'target', status: 'open', hitOn: '', notes: '', src: 'The plan: Phase 1, week 1, on a day of its own' }],
    ['m-second-release', { title: 'Second release in the stores', date: '2027-01-08', kind: 'target', status: 'open', hitOn: '', notes: 'Order Form §2.', src: 'The plan: Phase 2 (Second release), week 2, by its Friday' }],
  ]);
  const named = made(fixture(), { client: 'Acme' }).export.collections.milestones[0];
  assert.equal(named.data.notes, 'An input: Acme supplies it. From the designers.', 'who supplies it, as asked');
});

test('the plan’s dependencies and decisions, which no part of the Tracker takes, aren’t kept, and that is said', () => {
  const { export: body, said } = made();
  assert.deepEqual(Object.keys(body.collections), ['goals', 'tasks', 'milestones', 'people', 'weeks', 'meta']);
  assert.equal(said[0], 'The plan’s 2 dependencies and 1 decision aren’t kept: this Tracker has no place for them.');
  const raw = fixture();
  raw.dependency = raw.dependency.slice(0, 1);
  delete raw.decision;
  assert.equal(made(raw).said[0], 'The plan’s 1 dependency isn’t kept: this Tracker has no place for it.');
  raw.decision = fixture().decision;
  assert.equal(made(raw).said[0], 'The plan’s 1 dependency and 1 decision aren’t kept: this Tracker has no place for them.');
  delete raw.decision;
  raw.dependency = [];
  assert.equal(made(raw).said.some((s) => s.includes('aren’t kept') || s.includes('isn’t kept')), false, 'none in the plan: nothing said');
});

/**
 * A stand-in module that takes the plan's decisions: each a bell, a collection after the tasks; a dependency it leaves.
 */
const belfry = {
  name: 'belfry',
  plan: ({ plan, doc, uniqueId }) => {
    const ids = new Set();
    return { takes: ['decisions'], collections: [{ after: 'tasks', entry: ['bells', plan.decisions.map((d) => doc(uniqueId('b', d.name, ids), { title: d.name }))] }], said: ['Rung.'] };
  },
};

test('a module takes the plan’s parts it says: its collections where it puts them, its words said; the rest not kept, and said', () => {
  const { export: body, said } = made(fixture(), { modules: [belfry] });
  assert.deepEqual(Object.keys(body.collections), ['goals', 'tasks', 'bells', 'milestones', 'people', 'weeks', 'meta']);
  assert.deepEqual(body.collections.bells.map((b) => [b.id, fields(b)]), [['b-one-app-for-everyone', { title: 'One app for everyone' }]]);
  assert.deepEqual(said.slice(0, 2), ['Rung.', 'The plan’s 2 dependencies aren’t kept: this Tracker has no place for them.']);
});

test('the plan’s title, summary, phases, client, team, start and breaks are the project’s settings, as PUT /api/project takes them', () => {
  const { settings } = made();
  assert.deepEqual(settings, {
    name: 'Small plan',
    summary: 'Phase 1 is the first release, in week 3. Phase 1 from week 1. Second release from week 4.',
    client: 'Example Co',
    planOwner: 'Example Studio',
    start: '2026-11-16',
    holds: [{ from: '2026-11-25', to: '2026-11-29', label: 'Thanksgiving' }, { from: '2026-12-19', to: '2027-01-03', label: 'Holiday hold' }],
  });
  assert.deepEqual(parseProjectSettings({ ...settings, ifVersion: 0 }).value.settings, { ...settings, paceFrom: null, targets: [] });
  const raw = fixture();
  raw.team = 'Acme Studio';
  raw.summary = 'x '.repeat(200);
  delete raw.client;
  const other = made(raw);
  assert.deepEqual([other.settings.planOwner, other.settings.client, other.settings.summary.length <= 300, other.settings.summary.endsWith('…')], ['Acme Studio', '', true, true]);
  assert.ok(other.said.includes('The summary is cut to the Tracker’s 300 characters; the whole of it is in the plan.'));
});

test('a plan that names no team names no one as whose plan it is', () => {
  const { team, ...rest } = fixture();
  assert.equal(team, 'Example Studio');
  assert.equal(made(rest).settings.planOwner, '');
});

test('the owners are the export’s people, and the people map to fill in names each', () => {
  const { export: body, people } = made();
  assert.deepEqual(body.collections.people.map((p) => [p.id, p.data.name, p.data.order]), [['sam-lee', 'Sam Lee', 1], ['ana-diaz', 'Ana Díaz', 2]]);
  assert.deepEqual(Object.keys(people), ['sam-lee', 'ana-diaz']);
  const raw = fixture();
  for (const w of raw.workstream) for (const i of w.item) delete i.owner;
  assert.deepEqual(made(raw).people, {}, 'no owners, an empty map');
});

test('what doesn’t fit a field is said: parts not kept, a break the Tracker counts otherwise, a start that isn’t a Monday', () => {
  assert.deepEqual(made().said, [
    'The plan’s 2 dependencies and 1 decision aren’t kept: this Tracker has no place for them.',
    'The week of 2026-11-23 is in the plan’s Thanksgiving but out of the Tracker’s hold (a Monday in it), so the Tracker numbers the weeks after it one higher than the plan does; the items’ dates are the plan’s.',
    'The plan starts on 2026-11-18; the Tracker’s week 1 starts on that week’s Monday, 2026-11-16.',
  ]);
  const raw = fixture();
  raw.start = '2026-11-16';
  raw.break = [{ name: 'Long weekend', from: '2026-11-23', to: '2026-11-24' }];
  raw.dependency.push({ ...raw.dependency[1], name: 'Two' });
  assert.deepEqual(made(raw).said, [
    'The plan’s 3 dependencies and 1 decision aren’t kept: this Tracker has no place for them.',
    'The week of 2026-11-23 is out of the plan’s Long weekend but in the Tracker’s hold (a Monday in it), so the Tracker numbers the weeks after it one lower than the plan does; the items’ dates are the plan’s.',
  ]);
});

test('what’s made imports as it is: every id the Tracker’s, every field its, the owners left for the people map', () => {
  const { export: body } = made();
  for (const docs of Object.values(body.collections)) for (const d of docs) if (body.collections.people !== docs) assert.match(d.id, TRACKER_ID_RE);
  const plan = planTrackerImport(body, new Map());
  assert.deepEqual(Object.fromEntries(Object.entries(plan.value.items).map(([k, v]) => [k, v.length])), { goals: 2, tasks: 5, dates: 3 });
  assert.deepEqual(plan.value.leftEmpty.map((l) => [l.id, l.field, l.value]), [['t-sign-in', 'owner', 'sam-lee'], ['t-store-listing', 'owner', 'sam-lee'], ['t-screenshots', 'owner', 'ana-diaz']]);
  const users = new Map([['u-sam', { team: true }]]);
  const mapped = planTrackerImport({ ...body, people: { 'sam-lee': 'u-sam' } }, users);
  assert.equal(mapped.value.items.tasks.find((t) => t.id === 't-sign-in').fields.owner, 'u-sam');
});

test('a milestone id the Tracker can’t take is made from its name', () => {
  const raw = fixture();
  raw.milestone[1].id = 'Kickoff_Day';
  const ids = made(raw).export.collections.milestones.map((m) => m.id);
  assert.deepEqual(ids, ['m-brand-assets', 'm-kickoff-day', 'm-second-release']);
});

// ---- what's refused -----------------------------------------------------------------------------

test('a plan the plan tool wouldn’t load is refused, naming every problem and where it is', () => {
  const raw = fixture();
  raw.colour = 'blue';
  raw.milestone[0].status = 'late';
  raw.milestone[1].status = 'done';
  raw.milestone[2].phase = 3;
  raw.milestone.push({ ...raw.milestone[0], status: 'todo', done_on: '2026-11-18' });
  raw.dependency[0].risk = 4;
  raw.workstream[0].item[0].weeks = '3-1';
  raw.workstream[0].item[1].owner = 7;
  raw.break[0].to = '2026-11-01';
  raw.decision = 'none';
  assert.deepEqual(planToTracker(raw), {
    error: 'The plan doesn’t load: the plan: colour isn’t a field of a plan; break 1 (Thanksgiving): it ends before it starts; '
      + 'milestone brand-assets: status should be one of todo, done; milestone kickoff-day: it’s done, so done_on should say the day it was; '
      + 'milestone second-release: there is no phase 3; milestone brand-assets: its id is used more than once; milestone brand-assets: done_on is set but its status isn’t done; '
      + 'dependency 1 (App store accounts): risk should be a whole number from 1 to 3; '
      + 'workstream Accounts, item Sign-in: weeks should look like "3" or "3-6", running forwards from week 1; workstream Accounts, item Roles: owner should be text; '
      + 'the plan: decision should be a list of tables ([[decision]]).',
  });
});

test('missing and mistyped fields are named; so is a table that isn’t one', () => {
  assert.deepEqual(readPlan([]), { error: 'the plan: should be a table' });
  assert.deepEqual(readPlan({ title: '  ', start: '2026-02-30', phase: [7], milestone: [{ id: 'm', name: 'M', kind: 'goal', phase: 1, week: 1.5 }] }), {
    error: 'The plan doesn’t load: the plan: title is empty; the plan: start should be a date, YYYY-MM-DD; phase 1: should be a table; '
      + 'milestone m: kind should be one of milestone, input; milestone m: there is no phase 1; milestone m: week should be a whole number from 1 to 520.',
  });
  assert.deepEqual(readPlan({ start: '2026-11-16', workstream: [{ name: 'W', item: [{ name: 'I', weeks: 'soon', zz: 1 }] }], dependency: [{ name: 'D' }] }), {
    error: 'The plan doesn’t load: the plan: title is missing; dependency 1 (D): source is missing; dependency 1 (D): needed is missing; '
      + 'dependency 1 (D): risk is missing; dependency 1 (D): status should be one of open, asked, received, late; '
      + 'workstream W, item I: zz isn’t a field of an item; workstream W, item I: weeks should look like "3" or "3-6", running forwards from week 1.',
  });
});

test('a plan whose items the Tracker can’t hold is refused before anything is made, by the import’s own words', () => {
  const raw = fixture();
  raw.workstream[0].item[0].name = 'x'.repeat(301);
  assert.match(planToTracker(raw).error, /^The plan can’t be a Tracker as it is: tasks t-x+: Task's title is at most 300 characters\.$/);
  const breaks = fixture();
  breaks.break = Array.from({ length: 11 }, (_, i) => ({ name: `B${i}`, from: `2027-0${(i % 9) + 1}-10`, to: `2027-0${(i % 9) + 1}-11` }));
  assert.deepEqual(planToTracker(breaks), { error: 'The plan’s settings can’t be the project’s: holds is a list of at most 10.' });
});

test('TOML’s dates are read as their own text, all the way down', () => {
  const raw = plainDates(parse('start = 2026-11-16\nat = 2026-11-16T10:00:00Z\n[[x]]\nd = 2026-12-19\nn = 3\n'));
  assert.deepEqual(raw, { start: '2026-11-16', at: '2026-11-16T10:00:00.000Z', x: [{ d: '2026-12-19', n: 3 }] });
});

test('an item’s done check, last result and session are the task’s own fields; why and decision go under What, in words; its own dates are its span', () => {
  const raw = fixture();
  const item = raw.workstream[0].item[0];
  Object.assign(item, {
    done: 'make check passes with test_sign_in in it',
    result: 'The link is sent; signing in fails',
    updated: '2026-11-20',
    why: 'Nothing else can be tried until someone signs in',
    decision: '2026-11-17: sign in by emailed link',
    session: 'studio-1',
  });
  const other = raw.workstream[0].item[1];
  delete other.weeks;
  Object.assign(other, { from: '2026-12-01', to: '2026-12-04' });
  const { export: out } = made(raw);
  const { tasks } = out.collections;
  const first = byId(tasks, 't-sign-in');
  const second = byId(tasks, 't-roles');
  assert.deepEqual(
    [first.data.doneCheck, first.data.result, first.data.resultOn, first.data.session],
    ['make check passes with test_sign_in in it', 'The link is sent; signing in fails', '2026-11-20', 'studio-1'],
  );
  assert.equal(first.data.what, 'Email and password.\n\nWhy: Nothing else can be tried until someone signs in\n\nDecision: 2026-11-17: sign in by emailed link');
  assert.deepEqual([second.data.doneCheck, second.data.result, second.data.resultOn, second.data.session], ['', '', '', '']);
  const imported = planTrackerImport(out, new Map()).value.items.tasks.find((t) => t.id === 't-sign-in').fields;
  assert.deepEqual([imported.doneCheck, imported.result, imported.resultOn, imported.session], ['make check passes with test_sign_in in it', 'The link is sent; signing in fails', '2026-11-20', 'studio-1']);
  assert.deepEqual([second.data.start, second.data.end], ['2026-12-01', '2026-12-04']);
  assert.ok(planTrackerImport(out, new Map()).value, 'what is made imports');

  other.to = '2026-11-01';
  assert.match(planToTracker(raw, { takenAt: TAKEN }).error, /it ends before it starts/);
});
