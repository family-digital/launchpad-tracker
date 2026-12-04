// A client does not see the engineering queue:
// the rules, pure: what a queue item is (one test, `isQueueItem`), who may
// read the queue (`queue.read`, an ability, never a role's name), what a read without it leaves
// out of the one read, an item's changes and the alerts, and the surface narrowed to a key's
// verbs. The calls and the MCP tools over real HTTP are `tests/integration/queue.test.js`'s.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { alertsWithout } from '../server/alerts.js';
import { AGENT_ROLE, AGENT_SCOPES, COLLECTOR_ROLE, ROLES, SESSION_ROLE, abilitiesOf, abilityTables, grantsThatMay, may } from '../server/people.js';
import { changesWithout, isHidden, isQueueItem, queueHidden, withoutQueue } from '../server/tracker/model.js';
import { answerSurface } from '../server/tracker/surface.js';

/** A task as the calls answer it, with only what these rules read. */
const task = (id, more = {}) => ({ id, title: id, goal: null, status: 'todo', waitsOn: [], doneCheck: null, planning: false, queue: {}, removed: false, proposed: false, ...more });

test('a queue item is a task that came from a queue (its queue names an id), or a planning item; a done check alone marks nothing', () => {
  assert.equal(isQueueItem(task('t-a', { queue: { id: 'nw-12' } })), true, 'pushed from a queue, with no done check');
  assert.equal(isQueueItem(task('t-b', { queue: { id: 'nw-12', plan_items: ['Checkout / Retry'] }, doneCheck: 'npm test passes' })), true, 'pushed from a queue, with its done check');
  assert.equal(isQueueItem(task('t-c', { planning: true })), true, 'a planning item, its queue empty');
  assert.equal(isQueueItem(task('t-d', { planning: true, queue: { id: 'nw-plan-move' } })), true, 'both');
  assert.equal(isQueueItem(task('t-e')), false, 'neither: an ordinary task');
  assert.equal(isQueueItem(task('t-f', { doneCheck: 'npm test passes' })), false, 'a done check alone: a plan’s deliverables carry one too');
  for (const status of ['done', 'doing', 'todo', 'qa']) {
    assert.equal(isQueueItem(task('t-g', { status, doneCheck: 'the receipts e2e passes', result: 'It passes', queue: {}, planning: false })), false, `a plan’s deliverable, ${status}`);
  }
  for (const id of ['', '   ', 12, 0, null, true, ['nw-12'], { id: 'nw-12' }]) {
    assert.equal(isQueueItem(task('t-h', { queue: { id }, doneCheck: 'x' })), false, `a queue whose id is ${JSON.stringify(id)} names none`);
  }
  assert.equal(isQueueItem(task('t-i', { queue: { plan_items: ['Checkout / Retry'], asserts: ['x'] } })), false, 'what a queue item carried, without its id, names none');
  for (const queue of [undefined, null]) assert.equal(isQueueItem(task('t-j', { queue, doneCheck: 'x' })), false, `no queue at all (${queue})`);
  assert.equal(isQueueItem(task('t-k', { planning: 'true', queue: {} })), false, 'planning is true or it isn’t');
  assert.equal(isQueueItem(task('t-l', { status: 'done', removed: true, queue: { id: 'nw-14' } })), true, 'removed or done, still the queue’s');
});

test('Juniper’s shape: the plan’s deliverables, with done checks and no queue, are everyone’s; the queue’s items and its planning items are not', () => {
  // As the live Tracker holds them on 2026-11-27: a deliverable is `queue: {}`, `planning: false`, a
  // done check, done or in progress; an `nw-NN` item names its id in `queue`; a planning item too.
  const tasks = [
    task('t-receipts', { goal: 'g-donations', status: 'done', doneCheck: 'the receipts e2e passes', result: 'It passes' }),
    task('t-donor-page', { goal: 'g-donations', status: 'doing', doneCheck: 'the donor page e2e passes' }),
    task('t-checkout', { goal: 'g-checkout', status: 'done', doneCheck: 'the checkout e2e passes' }),
    task('t-nw-12', { goal: 'g-checkout', queue: { id: 'nw-12', plan_items: ['Checkout / Card checkout'] }, doneCheck: 'npm test passes' }),
    task('t-nw-13', { goal: 'g-engine', queue: { id: 'nw-13' } }),
    task('t-nw-plan-move', { goal: 'g-engine', planning: true, queue: { id: 'nw-plan-move' } }),
    task('t-plan-later', { goal: 'g-engine', planning: true }),
    task('t-blank-id', { goal: 'g-blank', queue: { id: '  ' }, doneCheck: 'x' }),
    task('t-empty-id', { goal: 'g-blank', queue: { id: '' } }),
    task('t-number-id', { goal: 'g-blank', queue: { id: 12 } }),
  ];
  const hidden = queueHidden(tasks);
  assert.deepEqual([...hidden.tasks].sort(), ['t-nw-12', 't-nw-13', 't-nw-plan-move', 't-plan-later']);
  assert.deepEqual([...hidden.goals], ['g-engine'], 'the deliverables’ goals are shown; a goal of queue items alone is not');
  const shown = withoutQueue({ goals: ['g-donations', 'g-checkout', 'g-engine', 'g-blank'].map((id) => ({ id, name: id })), tasks, dates: [], waiting: [], run: null, weeks: [] }, hidden);
  assert.deepEqual(shown.tasks.map((t) => t.id), ['t-receipts', 't-donor-page', 't-checkout', 't-blank-id', 't-empty-id', 't-number-id']);
  assert.deepEqual(shown.goals.map((g) => g.id), ['g-donations', 'g-checkout', 'g-blank']);
  assert.deepEqual(shown.tasks.filter((t) => t.status === 'done').map((t) => t.id), ['t-receipts', 't-checkout'], 'the done ones are counted: a client sees progress');
});

test('queue.read is an ability: everyone who reads the plan has it but a client, so a client role’s read leaves the queue out', () => {
  assert.equal(may({ role: 'client' }, 'queue.read'), false);
  for (const role of ['team', 'admin', SESSION_ROLE]) assert.equal(may({ role }, 'queue.read'), true, role);
  for (const scope of AGENT_SCOPES.filter((s) => s !== 'client')) assert.equal(may({ role: AGENT_ROLE, scope }, 'queue.read'), true, `agent:${scope}: every agent scope of our own sees what it saw`);
  assert.deepEqual(AGENT_SCOPES.filter((scope) => !may({ role: AGENT_ROLE, scope }, 'queue.read')), ['client'], 'but the client scope, which reads as a client does');
  assert.equal(may({ role: COLLECTOR_ROLE }, 'queue.read'), false, 'the collector reads nothing');
  assert.equal(may({ role: 'client', email: 'kate@studio.example' }, 'queue.read', {}), false, 'a client is never staff, whatever their email');
  assert.equal(may({ role: 'team' }, 'queue.read', { mode: 'company' }), true, 'the company’s Tracker too');
  assert.deepEqual(ROLES.filter((role) => !may({ role }, 'queue.read')), ['client']);
});

test('every grant that may change items or own tasks may read the queue, so a write never meets a task its writer can’t see', () => {
  for (const ability of ['item.write', 'task.own']) {
    for (const grant of grantsThatMay(ability)) assert.ok(grantsThatMay('queue.read').includes(grant), `${grant} may ${ability}`);
  }
  assert.ok(!grantsThatMay('queue.read').includes('client'));
  assert.ok(grantsThatMay('comment.write').includes('client'), 'a client may comment, on what they see alone');
});

test('what a read without queue.read leaves out: every queue item, removed and proposed too, and each goal whose every task is one', () => {
  const tasks = [
    task('t-plain', { goal: 'g-mixed', doneCheck: 'the checkout e2e passes' }),
    task('t-queued', { goal: 'g-mixed', queue: { id: 'nw-12' }, doneCheck: 'the webhook test passes' }),
    task('t-plan', { goal: 'g-engine', planning: true }),
    task('t-gone', { goal: 'g-engine', queue: { id: 'nw-14' }, removed: true }),
    task('t-maybe', { queue: { id: 'nw-15' }, doneCheck: 'x', proposed: true }),
    task('t-old', { goal: 'g-kept', doneCheck: 'x', removed: true }),
  ];
  const hidden = queueHidden(tasks);
  assert.deepEqual([...hidden.tasks].sort(), ['t-gone', 't-maybe', 't-plan', 't-queued']);
  assert.deepEqual([...hidden.goals], ['g-engine'], 'a goal of queue items alone would show empty: it goes too; one with an ordinary task stays, removed or not');
  assert.equal(isHidden(hidden, 'tasks', 't-queued'), true);
  assert.equal(isHidden(hidden, 'tasks', 't-plain'), false);
  assert.equal(isHidden(hidden, 'goals', 'g-engine'), true);
  assert.equal(isHidden(hidden, 'goals', 'g-mixed'), false);
  assert.equal(isHidden(hidden, 'dates', 't-queued'), false, 'dates, and any kind a module adds, are never the queue’s');
  assert.equal(isHidden(hidden, 'bells', 'g-engine'), false);
  assert.deepEqual([...queueHidden([]).tasks, ...queueHidden([]).goals], []);
});

test('the one read without the queue: no queue item, no visible task waiting on one, no goal of them alone, and the run and the weeks naming none', () => {
  const read = {
    goals: [{ id: 'g-mixed', name: 'Checkout' }, { id: 'g-engine', name: 'Engineering' }, { id: 'g-empty', name: 'Later' }],
    tasks: [
      task('t-plain', { goal: 'g-mixed', waitsOn: ['t-queued', 't-other'] }),
      task('t-other', { goal: 'g-mixed', doneCheck: 'the refund e2e passes' }),
      task('t-queued', { goal: 'g-mixed', queue: { id: 'nw-12' }, doneCheck: 'the webhook test passes', waitsOn: ['t-other'] }),
      task('t-plan', { goal: 'g-engine', planning: true }),
    ],
    dates: [{ id: 'm-engine', kind: 'milestone', goal: 'g-engine' }, { id: 'm-mixed', kind: 'milestone', goal: 'g-mixed' }, { id: 'm-free', kind: 'milestone', goal: null }],
    // A kind a module adds (server/modules.js, `items`), passed on as it is.
    bells: [{ id: 'b-1', title: 'Brand assets' }],
    run: {
      note: 'Read two pull requests.',
      since: [{ pr: 1, task: 't-queued' }, { pr: 2, task: 't-plain' }, { pr: 3, task: null }],
      scope: [{ change: 'a', item: 't-plan' }, { change: 'b', item: 'g-engine' }, { change: 'c', item: 't-other' }, { change: 'd' }],
      unplanned: [{ pr: 4 }],
      // A field a module adds (server/modules.js, `run`), passed on as it is.
      bells: [{ n: 9 }],
    },
    weeks: [{ week: '2026-W47', summary: { summary: 'A week.', done: ['t-queued', 't-plain'], open: ['t-plan', 't-other'] }, writtenAt: '2026-11-23T23:00:00.000Z' }, { week: '2026-W46', summary: { summary: 'Older.', done: 'the agent wrote words here' }, writtenAt: '2026-11-16T23:00:00.000Z' }],
    agentKey: true,
    team: [{ id: 'p1', name: 'Ada' }],
    names: { p1: 'Ada' },
  };
  const hidden = queueHidden(read.tasks);
  const shown = withoutQueue(read, hidden);
  assert.deepEqual(shown.tasks.map((t) => t.id), ['t-plain', 't-other']);
  assert.ok(shown.tasks.every((t) => !isQueueItem(t)));
  assert.deepEqual(shown.tasks[0].waitsOn, ['t-other'], 'a visible task’s waitsOn names no queue item');
  assert.deepEqual(shown.goals.map((g) => g.id), ['g-mixed', 'g-empty'], 'an empty goal stays: it was empty for everyone');
  assert.deepEqual(shown.dates.map((d) => [d.id, d.goal]), [['m-engine', null], ['m-mixed', 'g-mixed'], ['m-free', null]], 'a date keeps its place, without a goal no one may see');
  assert.deepEqual(shown.bells, read.bells);
  assert.deepEqual(shown.run.since.map((s) => s.pr), [2, 3]);
  assert.deepEqual(shown.run.scope.map((s) => s.change), ['c', 'd']);
  assert.deepEqual([shown.run.note, shown.run.unplanned, shown.run.bells], [read.run.note, read.run.unplanned, read.run.bells]);
  assert.deepEqual(shown.weeks.map((w) => w.summary), [{ summary: 'A week.', done: ['t-plain'], open: ['t-other'] }, { summary: 'Older.', done: 'the agent wrote words here' }], 'a list of ids filtered; anything else as written');
  assert.deepEqual([shown.agentKey, shown.team, shown.names], [true, read.team, read.names], 'the rest as it was; the names are the store’s to work out');
  assert.deepEqual(read.tasks[0].waitsOn, ['t-queued', 't-other'], 'the read itself is left as it was');
  assert.equal(withoutQueue({ ...read, run: null }, hidden).run, null, 'no run yet');
});

test('an item’s changes without the queue: no change names a queue item it waited on, or a goal of them alone', () => {
  const hidden = { tasks: new Set(['t-queued']), goals: new Set(['g-engine']) };
  const changes = [
    { version: 2, before: { waitsOn: ['t-queued', 't-other'] } },
    { version: 3, before: { goal: 'g-engine', title: 'Old' } },
    { version: 4, before: { goal: 'g-mixed', removed: false } },
  ];
  assert.deepEqual(changesWithout(changes, hidden).map((c) => c.before), [{ waitsOn: ['t-other'] }, { goal: null, title: 'Old' }, { goal: 'g-mixed', removed: false }]);
  assert.deepEqual(changes[0].before.waitsOn, ['t-queued', 't-other'], 'a copy');
});

test('the alerts without the queue: none about a queue item or a goal of them alone; the rest, the agent’s without an item too, as they were', () => {
  const hidden = { tasks: new Set(['t-queued']), goals: new Set(['g-engine']) };
  const alerts = [
    { id: 'a1', item: { kind: 'tasks', id: 't-queued' } },
    { id: 'a2', item: { kind: 'tasks', id: 't-plain' } },
    { id: 'a3', item: { kind: 'goals', id: 'g-engine' } },
    { id: 'a4', item: { kind: 'dates', id: 'c-1' } },
    { id: 'a5', item: null },
  ];
  assert.deepEqual(alertsWithout(alerts, hidden).map((a) => a.id), ['a2', 'a4', 'a5']);
});

test('the surface narrowed to a key’s verbs (a module’s key, server/modules.js): it describes and invokes read and project, and nothing else', async () => {
  const READING = ['read', 'project'];
  const calls = [];
  const actions = { read: async () => (calls.push('read'), { status: 200, value: 'the plan' }), project: async () => (calls.push('project'), { status: 200, value: 'settings' }) };
  const described = await answerSurface({ op: 'describe' }, actions, READING);
  assert.deepEqual(Object.keys(described.verbs), ['read', 'project']);
  assert.deepEqual(await answerSurface({ op: 'invoke', verb: 'read' }, actions, READING), { output: 'the plan' });
  assert.deepEqual(await answerSurface({ op: 'invoke', verb: 'project' }, actions, READING), { output: 'settings' });
  for (const verb of ['add', 'change', 'run', 'alert', 'export']) {
    const answer = await answerSurface({ op: 'invoke', verb, input: {} }, actions, READING);
    assert.equal(answer.error.code, 'invalid', verb);
    assert.match(answer.error.message, /^There’s no verb .*: read, project\.$/, verb);
  }
  assert.deepEqual(calls, ['read', 'project']);
  assert.deepEqual(Object.keys((await answerSurface({ op: 'describe' }, actions)).verbs), ['read', 'project', 'export', 'add', 'change', 'run', 'alert'], 'the agent’s key, every verb as before');
});

test('the client role’s abilities: reading the plan without the queue and commenting, nothing more but what a module adds', () => {
  assert.deepEqual(abilityTables([]).roles.client, ['tracker.read', 'comment.write']);
  assert.deepEqual(abilitiesOf({ role: 'client' }).slice(0, 2), ['tracker.read', 'comment.write']);
  assert.equal(may({ role: 'client' }, 'queue.read'), false);
});
