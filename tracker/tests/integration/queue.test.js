// A client does not see the engineering queue,
// over real HTTP against real Postgres: every read a client reaches (the one
// read, an item's changes and comments, the alerts, the MCP tools on their own key)
// holds no task that came from a queue (its `queue` names an id) and no planning item, no visible
// task waits on one, and no total counts one; a client's read or comment of a hidden task is
// answered as if there were none. A plan's deliverable, with a done check and no queue, is the
// client's to see, counted, its goal shown. The team's, an admin's, a session's and every agent's
// reads are as they were. The sweep's Slack message names none, and the team still sees each on
// the page. The rules are `tests/queue.test.js`'s.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';

import { addDays, dayOf } from '../../server/alerts.js';
import { createPersonalKeyStore } from '../../server/personalKeyStore.js';
import { AGENT_SCOPES } from '../../server/people.js';
import { createStore } from '../../server/store.js';
import { TRACKER_COMMENT_SAYS, TRACKER_SAYS, isQueueItem } from '../../server/tracker/model.js';
import { createTrackerStore } from '../../server/tracker/store.js';
import { startTracker } from './harness.js';
import { slackStandIn } from './stand-ins/slack.js';

const T = '/api/tracker';
const A = '/api/agent';
const NOT_ALLOWED = 'Your role in this project doesn’t let you do that.';
/** What every queue item here is called, as Juniper's are ("nw-12: …"): no read a client makes may hold it. */
const QUEUE_WORDS = /nw-1\d|npm test passes|plan the refunds/;

let t;
let slack;
before(async () => {
  slack = await slackStandIn();
  t = await startTracker('queue', { slackWebhookUrl: slack.url });
});
after(async () => {
  await t.close();
  await slack.close();
});
beforeEach(async () => {
  await t.reset();
  slack.messages.length = 0;
});

const D = (n) => addDays(dayOf(new Date()), n);
const read = async (who) => t.ok(await t.call(who, T));
const personalKey = async (who) => ({ key: (await t.ok(await t.send(who, 'POST', '/api/me/keys', { label: 'Claude Code' }), 201)).key });

/**
 * A Tracker with engineering's queue in it, as Juniper's has: a goal with an ordinary task and
 * a queue item, a goal of queue items alone, an empty goal; a task waiting on a queue item; a planning
 * item; a removed and a proposed queue item; a milestone on the queue's goal; the agent's run and a
 * closed week naming them; comments on them, one by a client before the task became a queue item;
 * and the sweep's alerts on a queue item and on an ordinary task.
 */
async function setUp() {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const kate = await t.person('Kate Client', 'client');
  const lu = await t.person('Lu Client', 'client');
  await t.ok(await t.send(ada, 'PUT', '/api/project', { ifVersion: 0, name: 'Juniper', client: 'Juniper' }));
  const { key: agentKey } = await t.ok(await t.send(ada, 'POST', `${T}/agent-key`), 201);
  const bot = t.agent(agentKey);
  const add = async (kind, body) => t.ok(await t.send(ada, 'POST', `${T}/${kind}`, body), 201);

  const checkout = await add('goals', { name: 'Checkout', order: 1 });
  const engine = await add('goals', { name: 'Engineering queue', order: 2 });
  const later = await add('goals', { name: 'Later', order: 3 });
  // Lu comments on the webhook task while it is an ordinary one; pushed from the queue (its queue names
  // its id), it is the queue's.
  const webhook = await add('tasks', { title: 'nw-12: retry the card webhook', goal: checkout.id, end: D(-2), owner: dev.id });
  const luSaid = await t.ok(await t.send(lu, 'POST', `${T}/comments`, { kind: 'tasks', id: webhook.id, body: 'Is the webhook retried?' }), 201);
  const queued = await t.ok(await t.send(ada, 'PATCH', `${T}/tasks/${webhook.id}`, { queue: { id: 'nw-12' }, doneCheck: 'npm test passes', ifVersion: webhook.version }));
  const other = await add('tasks', { title: 'Refund flow', goal: checkout.id });
  const first = await add('tasks', { title: 'Card checkout', goal: checkout.id, status: 'doing', end: D(-1), waitsOn: [queued.id] });
  const plain = await t.ok(await t.send(ada, 'PATCH', `${T}/tasks/${first.id}`, { waitsOn: [queued.id, other.id], ifVersion: first.version }));
  const planning = await add('tasks', { title: 'nw-13: plan the refunds', goal: engine.id, planning: true });
  const gone = await add('tasks', { title: 'nw-14: an old check', doneCheck: 'npm test passes', queue: { id: 'nw-14' } });
  await t.ok(await t.send(ada, 'DELETE', `${T}/tasks/${gone.id}`));
  const proposed = await t.ok(await t.send(bot, 'POST', `${A}/tasks`, { title: 'nw-15: a proposed check', doneCheck: 'npm test passes', queue: { id: 'nw-15' } }), 201);
  const milestone = await add('dates', { kind: 'milestone', title: 'The queue drained', target: D(30), goal: engine.id });
  // Monday's plan run closes a week; the day's run after it is the latest.
  await t.ok(await t.send(bot, 'POST', `${A}/runs`, { mode: 'plan', ranAt: new Date(Date.now() - 60_000).toISOString(), weekKey: '2026-W47', weekSummary: { summary: 'A week.', done: [queued.id], open: [plain.id, planning.id] } }), 201);
  await t.ok(await t.send(bot, 'POST', `${A}/runs`, {
    mode: 'daily',
    note: 'Read two pull requests.',
    since: [{ kind: 'merged', pr: 41, title: 'Retry the webhook', task: queued.id }, { kind: 'merged', pr: 42, title: 'Checkout', task: plain.id }],
    scope: [{ change: 'Refunds planned', item: planning.id }],
  }), 201);
  const devSaid = await t.ok(await t.send(dev, 'POST', `${T}/comments`, { kind: 'tasks', id: queued.id, body: 'It retries three times.' }), 201);
  await t.ok(await t.send(dev, 'POST', `${T}/comments`, { kind: 'goals', id: engine.id, body: 'The queue’s goal.' }), 201);
  await t.ok(await t.send(kate, 'POST', `${T}/comments`, { kind: 'tasks', id: plain.id, body: 'When does checkout ship?' }), 201);
  await t.alerts.sweep(new Date(`${D(0)}T13:00:00Z`));
  return { ada, dev, kate, lu, bot, checkout, engine, later, queued, other, plain, planning, gone, proposed, milestone, luSaid, devSaid };
}

/** Every task in a read is an ordinary one, and no word of the queue is anywhere in it. */
function holdsNoQueue(answer, where) {
  for (const task of answer.tasks ?? []) assert.equal(isQueueItem(task), false, `${where}: ${task.title}`);
  assert.doesNotMatch(JSON.stringify(answer), QUEUE_WORDS, where);
}

test('a client’s read of every route that returns tasks holds no task from a queue (its queue names an id) and none with planning true', async () => {
  const s = await setUp();
  const mine = await read(s.kate);
  assert.deepEqual(mine.tasks.map((x) => x.id), [s.other.id, s.plain.id], 'the ordinary tasks alone: no queue item, removed, proposed or planning');
  holdsNoQueue(mine, 'GET /api/tracker');
  assert.deepEqual(mine.goals.map((g) => g.id), [s.checkout.id, s.later.id], 'no goal of queue items alone; an empty goal as it was');
  assert.equal(mine.dates.find((d) => d.id === s.milestone.id).goal, null, 'a milestone keeps its place, without the queue’s goal');
  assert.deepEqual(mine.run.since.map((x) => x.pr), [42], 'the run’s matches name no queue item');
  assert.deepEqual(mine.run.scope, []);
  assert.deepEqual(mine.weeks[0].summary, { summary: 'A week.', done: [], open: [s.plain.id] });
  assert.ok(!Object.hasOwn(mine.names, s.lu.id), 'no one named only by what is hidden (Lu commented on the queue item alone)');
  assert.equal(mine.names[s.kate.id], 'Kate Client', 'a commenter on what is shown is named');

  // One item's changes, and its comments: those of a visible task, without the queue.
  const changes = await t.ok(await t.call(s.kate, `${T}/changes?kind=tasks&id=${s.plain.id}`));
  assert.deepEqual(changes.changes.map((c) => c.before.waitsOn), [[]], 'it waited on the queue item alone before: a change names none');
  holdsNoQueue(changes, 'GET /api/tracker/changes');
  holdsNoQueue(await t.ok(await t.call(s.kate, `${T}/comments?kind=tasks&id=${s.plain.id}`)), 'GET /api/tracker/comments');

  // The alerts: the ordinary task's, not the queue item's.
  const alerts = await t.ok(await t.call(s.kate, '/api/alerts'));
  assert.deepEqual(alerts.alerts.map((a) => a.item), [{ kind: 'tasks', id: s.plain.id }]);
  holdsNoQueue(alerts, 'GET /api/alerts');

  // A key of their own reads what their session does.
  const key = await personalKey(s.kate);
  assert.deepEqual(await read(key), mine);
});

test('a visible task’s waitsOn names none of them', async () => {
  const s = await setUp();
  assert.deepEqual((await read(s.kate)).tasks.find((x) => x.id === s.plain.id).waitsOn, [s.other.id]);
  assert.deepEqual((await read(s.dev)).tasks.find((x) => x.id === s.plain.id).waitsOn, [s.queued.id, s.other.id], 'the team’s as it is');
});

test('totals a client sees leave them out: the plan in brief, its goals, the alerts', async () => {
  const s = await setUp();
  const overview = async (who) => {
    const { key } = await personalKey(who);
    return mcpTool(key, 'tracker_overview', {});
  };
  const kates = await overview(s.kate);
  assert.match(kates, /^Juniper \(for Juniper\): 2 goals, 2 tasks \(0 done, 1 in progress, 1 not started, 0 to decide\)\./);
  assert.match(kates, /Open alerts \(1\):/);
  assert.doesNotMatch(kates, QUEUE_WORDS);
  const devs = await overview(s.dev);
  assert.match(devs, /^Juniper \(for Juniper\): 3 goals, 4 tasks \(0 done, 1 in progress, 3 not started, 0 to decide\)\./, 'the team’s counts every one');
  assert.match(devs, /Open alerts \(2\):/);
  assert.match(devs, /1 proposal from the agent/);
  assert.doesNotMatch(kates, /proposal/, 'the proposal was a queue item: none waits for a client to see');
});

test('Juniper’s shape: a plan’s deliverable, with a done check and no queue, is a client’s and a client key’s to see, counted, its goal shown; a queue’s item is not', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const kate = await t.person('Kate Client', 'client');
  await t.ok(await t.send(ada, 'PUT', '/api/project', { ifVersion: 0, name: 'Juniper', client: 'Juniper' }));
  const add = async (body) => t.ok(await t.send(ada, 'POST', `${T}/tasks`, body), 201);
  const donations = await t.ok(await t.send(ada, 'POST', `${T}/goals`, { name: 'Donations', order: 1 }), 201);
  const engine = await t.ok(await t.send(ada, 'POST', `${T}/goals`, { name: 'Engineering queue', order: 2 }), 201);
  // As the live Tracker holds them (2026-11-27): a deliverable is `queue: {}`, `planning: false` and
  // a done check, done or in progress. Every done and in-progress one was hidden by the first rule.
  const receipts = await add({ title: 'Donor receipts', goal: donations.id, status: 'done', doneCheck: 'the receipts e2e passes', result: 'It passes' });
  const donorPage = await add({ title: 'Donor page', goal: donations.id, status: 'doing', owner: dev.id, doneCheck: 'the donor page e2e passes' });
  // An `nw-NN` item names its id in its queue, with no done check here; a planning item is the
  // queue's with its queue empty; a queue whose id is blank or not text names none.
  const queued = await add({ title: 'nw-12: retry the card webhook', goal: donations.id, queue: { id: 'nw-12', plan_items: ['Donations / Donor page'] } });
  const planning = await add({ title: 'nw-13: plan the refunds', goal: engine.id, planning: true });
  const blanks = [];
  for (const [i, id] of ['', '  ', 12].entries()) blanks.push(await add({ title: `Gift aid ${i + 1}`, goal: donations.id, queue: { id }, doneCheck: 'the gift aid e2e passes' }));
  assert.deepEqual([receipts, donorPage, queued, planning].map((x) => [x.queue, x.planning]), [[{}, false], [{}, false], [{ id: 'nw-12', plan_items: ['Donations / Donor page'] }, false], [{}, true]]);
  const answerer = (await t.ok(await t.send(ada, 'POST', '/api/agents', { name: 'Channel answerer', scope: 'client' }), 201)).key;

  const kates = await read(kate);
  assert.deepEqual(kates.tasks.map((x) => x.id).sort(), [receipts.id, donorPage.id, ...blanks.map((x) => x.id)].sort(), 'the deliverables, done and in progress, and the tasks whose queue names no id');
  assert.deepEqual(kates.goals.map((g) => g.id), [donations.id], 'the deliverables’ goal is shown; the planning item’s alone is not');
  holdsNoQueue(kates, 'GET /api/tracker');
  assert.deepEqual(await read({ key: answerer }), kates, 'a client-scope key reads the same');

  // Counted in their totals: the plan in brief, by a client's own key and by the client-scope key.
  const totals = /^Juniper \(for Juniper\): 1 goals, 5 tasks \(1 done, 1 in progress, 3 not started, 0 to decide\)\./;
  for (const key of [(await personalKey(kate)).key, answerer]) {
    const overview = await mcpTool(key, 'tracker_overview', {});
    assert.match(overview, totals);
    assert.doesNotMatch(overview, QUEUE_WORDS);
    assert.match(await mcpTool(key, 'tracker_item', { kind: 'tasks', id: receipts.id }), /"doneCheck": "the receipts e2e passes"/);
    assert.deepEqual(await mcpCall(key, 'tracker_item', { kind: 'tasks', id: queued.id }), { content: [{ type: 'text', text: TRACKER_SAYS.gone }], isError: true });
  }
  assert.match(await mcpTool((await personalKey(dev)).key, 'tracker_overview', {}), /: 2 goals, 7 tasks \(1 done, 1 in progress, 5 not started, 0 to decide\)\./, 'the team’s counts every one');

  // A deliverable is an item to them: its changes and comments; a queue item and a planning item are none.
  for (const who of [kate, { key: answerer }]) {
    assert.equal((await t.call(who, `${T}/changes?kind=tasks&id=${receipts.id}`)).status, 200);
    assert.equal((await t.call(who, `${T}/comments?kind=tasks&id=${donorPage.id}`)).status, 200);
    for (const id of [queued.id, planning.id, engine.id]) assert.equal((await t.call(who, `${T}/comments?kind=${id === engine.id ? 'goals' : 'tasks'}&id=${id}`)).status, 404, id);
  }
});

test('a client’s get/comment on a hidden task is a 404, as for a task that isn’t there; the team’s are as they were', async () => {
  const s = await setUp();
  const gone = { status: 404, body: { error: TRACKER_SAYS.gone } };
  const noComment = { status: 404, body: { error: TRACKER_COMMENT_SAYS.gone } };
  for (const [kind, id] of [['tasks', s.queued.id], ['tasks', s.planning.id], ['tasks', s.gone.id], ['tasks', s.proposed.id], ['goals', s.engine.id], ['tasks', 't-not-there']]) {
    assert.deepEqual(await t.json(await t.call(s.kate, `${T}/comments?kind=${kind}&id=${id}`)), gone, `comments on ${kind} ${id}`);
    assert.deepEqual(await t.json(await t.call(s.kate, `${T}/changes?kind=${kind}&id=${id}`)), gone, `changes of ${kind} ${id}`);
    assert.deepEqual(await t.json(await t.send(s.kate, 'POST', `${T}/comments`, { kind, id, body: 'What is this?' })), gone, `a comment on ${kind} ${id}`);
  }
  // A comment on a hidden task, by its id: resolving someone's, or changing or removing one's own (Lu's, from before).
  assert.deepEqual(await t.json(await t.send(s.kate, 'PATCH', `${T}/comments/${s.devSaid.id}`, { resolved: true })), noComment);
  assert.deepEqual(await t.json(await t.send(s.lu, 'PATCH', `${T}/comments/${s.luSaid.id}`, { body: 'Changed.' })), noComment);
  assert.deepEqual(await t.json(await t.send(s.lu, 'DELETE', `${T}/comments/${s.luSaid.id}`)), noComment);
  assert.deepEqual(await t.json(await t.send(s.kate, 'PATCH', `${T}/comments/k-not-there`, { resolved: true })), noComment, 'the same as for a comment that isn’t there');
  // Anything else a client would do to it is refused for their role, as for any task, there or not.
  for (const id of [s.queued.id, 't-not-there']) {
    assert.deepEqual(await t.json(await t.send(s.kate, 'PATCH', `${T}/tasks/${id}`, { title: 'Mine', ifVersion: 1 })), { status: 403, body: { error: NOT_ALLOWED } });
    assert.deepEqual(await t.json(await t.send(s.kate, 'POST', `${T}/tasks/${id}/take`)), { status: 403, body: { error: NOT_ALLOWED } });
  }
  // The team reads and comments on them as before; nothing a client tried was kept.
  const comments = await t.ok(await t.call(s.dev, `${T}/comments?kind=tasks&id=${s.queued.id}`));
  assert.deepEqual(comments.comments.map((c) => [c.body, c.resolved]), [['Is the webhook retried?', false], ['It retries three times.', false]]);
  assert.equal((await t.ok(await t.call(s.dev, `${T}/changes?kind=tasks&id=${s.queued.id}`))).changes.length, 1);
  await t.ok(await t.send(s.dev, 'POST', `${T}/comments`, { kind: 'tasks', id: s.planning.id, body: 'Next week.' }), 201);
  await t.ok(await t.send(s.dev, 'PATCH', `${T}/comments/${s.devSaid.id}`, { resolved: true }));
  // Once a task leaves the queue (its queue's id cleared), a client reads it and its comments again,
  // though it keeps its done check.
  const now = (await read(s.dev)).tasks.find((x) => x.id === s.queued.id);
  const left = await t.ok(await t.send(s.ada, 'PATCH', `${T}/tasks/${s.queued.id}`, { queue: {}, ifVersion: now.version }));
  assert.equal(left.doneCheck, 'npm test passes');
  assert.equal((await t.ok(await t.call(s.kate, `${T}/comments?kind=tasks&id=${s.queued.id}`))).comments.length, 2);
  assert.ok((await read(s.kate)).tasks.some((x) => x.id === s.queued.id));
});

test('team and admin reads are unchanged; a session’s and every agent scope’s too', async () => {
  const s = await setUp();
  // A session (scripts/session-key.js's person, with a personal key) works the queue; and an agent of every scope there is.
  const worker = await createStore(t.db).sessionWorker({ name: 'juniper session' });
  const sessionKey = `pmp_${randomBytes(32).toString('hex')}`;
  await createPersonalKeyStore(t.db).makeKey({ personId: worker.person.id, keyHash: createHash('sha256').update(sessionKey).digest('hex'), last4: sessionKey.slice(-4), label: 'session' });
  const agents = {};
  for (const scope of AGENT_SCOPES.filter((s) => s !== 'client')) agents[scope] = (await t.ok(await t.send(s.ada, 'POST', '/api/agents', { name: `Bot ${scope}`, scope }), 201)).key;

  const whole = JSON.parse(JSON.stringify(await createTrackerStore(t.db).getTracker()));
  assert.deepEqual(await read(s.dev), whole, 'the team’s read is the whole Tracker');
  assert.deepEqual(await read(s.ada), whole, 'an admin’s too');
  assert.deepEqual(whole.tasks.map((x) => x.id).sort(), [s.queued.id, s.other.id, s.plain.id, s.planning.id, s.gone.id, s.proposed.id].sort());
  assert.deepEqual(whole.goals.map((g) => g.id), [s.checkout.id, s.engine.id, s.later.id]);
  assert.deepEqual(whole.tasks.find((x) => x.id === s.plain.id).waitsOn, [s.queued.id, s.other.id]);
  assert.deepEqual(whole.run.since.map((x) => x.pr), [41, 42]);
  assert.match(JSON.stringify(whole), QUEUE_WORDS);
  assert.equal((await t.ok(await t.call(s.dev, '/api/alerts'))).alerts.length, 2);
  assert.equal((await t.ok(await t.call(s.dev, `${T}/comments?kind=goals&id=${s.engine.id}`))).comments.length, 1);
  assert.deepEqual(await read({ key: sessionKey }), whole, 'a session’s read');
  // Every agent scope reads it all, as it did: the channel's reader names the item a message is about.
  for (const [scope, key] of Object.entries(agents)) assert.deepEqual(await read({ key }), whole, `an agent of scope ${scope}`);
  // The weekday agent's own calls, its read and the daily copy, hold the queue.
  assert.deepEqual(await t.ok(await t.call(s.bot, `${A}/tracker`)), whole);
  assert.match(JSON.stringify(await t.ok(await t.call(s.bot, `${A}/export`))), QUEUE_WORDS);
  // A client's session or key opens none of the agent's calls: the daily copy is no client's.
  const kateKey = await personalKey(s.kate);
  for (const who of [s.kate, kateKey]) assert.equal((await t.call(who, `${A}/export`)).status, 401);
});

test('MCP reads with a client’s own key: the plan, a search, an item and the alerts hold no queue item; a hidden item is no item', async () => {
  const s = await setUp();
  const { key } = await personalKey(s.kate);
  for (const [name, args] of [['tracker_overview', {}], ['tracker_alerts', {}], ['tracker_find', { text: 'checkout' }], ['tracker_item', { kind: 'tasks', id: s.plain.id }]]) {
    assert.doesNotMatch(await mcpTool(key, name, args), QUEUE_WORDS, name);
  }
  assert.equal(await mcpTool(key, 'tracker_find', { text: 'nw-12' }), 'Nothing on the Tracker holds “nw-12”.');
  assert.match(await mcpTool(key, 'tracker_item', { kind: 'tasks', id: s.plain.id }), new RegExp(`"waitsOn": \\[\\s*"${s.other.id}"\\s*\\]`));
  for (const [kind, id] of [['tasks', s.queued.id], ['tasks', s.planning.id], ['goals', s.engine.id]]) {
    assert.deepEqual(await mcpCall(key, 'tracker_item', { kind, id }), { content: [{ type: 'text', text: TRACKER_SAYS.gone }], isError: true }, `${kind} ${id}`);
    assert.deepEqual(await mcpCall(key, 'tracker_comment', { kind, id, body: 'What is this?' }), { content: [{ type: 'text', text: TRACKER_SAYS.gone }], isError: true }, `a comment on ${kind} ${id}`);
  }
  // The team's key finds and opens them as before.
  const { key: devKey } = await personalKey(s.dev);
  assert.match(await mcpTool(devKey, 'tracker_find', { text: 'nw-12' }), new RegExp(s.queued.id));
  assert.match(await mcpTool(devKey, 'tracker_item', { kind: 'tasks', id: s.queued.id }), /It retries three times\./);
});

test('the sweep’s Slack message names no queue item; the team sees its alert on the page, never sent, and it goes once the task leaves the queue', async () => {
  const s = await setUp();
  assert.equal(slack.messages.length, 1);
  assert.match(slack.messages[0].text, /^\*Juniper Tracker\*: one thing needs attention\n• Behind: <[^|]+\?task=[^|]+\|“Card checkout” was to end/);
  assert.doesNotMatch(slack.messages[0].text, QUEUE_WORDS);
  const queuedAlert = (await t.ok(await t.call(s.dev, '/api/alerts'))).alerts.find((a) => a.item?.id === s.queued.id);
  assert.deepEqual([queuedAlert.kind, queuedAlert.sentAt, queuedAlert.sendError], ['behind', null, null], 'on the team’s page, not sent');
  // The agent's own alert on a queue item goes nowhere either; on an ordinary task it goes at once.
  await t.ok(await t.send(s.bot, 'POST', `${A}/alerts`, { key: 'merge-undoes-retry', words: 'A merge undoes nw-12’s retry.', item: { kind: 'tasks', id: s.queued.id } }), 201);
  assert.equal(slack.messages.length, 1);
  await t.ok(await t.send(s.bot, 'POST', `${A}/alerts`, { key: 'checkout-slips', words: 'Checkout slips a week.', item: { kind: 'tasks', id: s.plain.id } }), 201);
  assert.equal(slack.messages.length, 2);
  assert.match(slack.messages[1].text, /Checkout slips a week\./);
  assert.doesNotMatch(slack.messages[1].text, QUEUE_WORDS);
  // Its queue's id cleared (its done check kept), the task is the client's to see too: what was held
  // goes with the next message.
  const now = (await read(s.dev)).tasks.find((x) => x.id === s.queued.id);
  await t.ok(await t.send(s.ada, 'PATCH', `${T}/tasks/${s.queued.id}`, { queue: null, ifVersion: now.version }));
  await t.alerts.sendUnsent();
  assert.equal(slack.messages.length, 3);
  assert.match(slack.messages[2].text, /2 things need attention/);
});

let seq = 0;
/** One MCP tool called over `/mcp` with `key`: its result. */
async function mcpCall(key, name, args) {
  const res = await fetch(`${t.base}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: 'tools/call', params: { name, arguments: args } }),
  });
  assert.equal(res.status, 200);
  return (await res.json()).result;
}
/** A tool's text, which must not be a refusal. */
async function mcpTool(key, name, args) {
  const result = await mcpCall(key, name, args);
  assert.ok(!result.isError, `${name}: ${JSON.stringify(result)}`);
  return result.content.map((c) => c.text).join('\n');
}
