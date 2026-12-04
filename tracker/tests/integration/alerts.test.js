// Alerts and the agent's surface over real HTTP against real Postgres, Slack
// a stand-in speaking its incoming-webhook protocol: the daily sweep raises
// what holds, resolves what doesn't, sends once (a failed send kept and tried
// again at the next sweep), once a day however many sweep; the page's list;
// the agent's alerts; and every verb of the surface. The rules themselves are
// `tests/alerts.test.js`'s. The Tracker here has no module: the alerts a module
// raises are its own suite's.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { addDays, dayOf } from '../../server/alerts.js';
import { startTracker } from './harness.js';
import { slackStandIn } from './stand-ins/slack.js';

const T = '/api/tracker';
const A = '/api/agent';

let t;
let slack;
before(async () => {
  slack = await slackStandIn();
  t = await startTracker('alerts', { slackWebhookUrl: slack.url, modules: [] });
});
after(async () => {
  await t.close();
  await slack.close();
});
beforeEach(async () => {
  await t.reset();
  slack.messages.length = 0;
  slack.refuse(null);
});

/** A sweep's moment: `n` days from today, at 13:00 UTC. */
const at = (n) => new Date(`${addDays(dayOf(new Date()), n)}T13:00:00Z`);
const D = (n) => addDays(dayOf(new Date()), n);
const list = async (who) => t.ok(await t.call(who, '/api/alerts'));

/** An admin and a key for the agent; the project's client named. */
async function setUp() {
  const ada = await t.person('Ada Admin', 'admin');
  await t.ok(await t.send(ada, 'PUT', '/api/project', { ifVersion: 0, name: 'Meridian', client: 'Meridian' }));
  const { key } = await t.ok(await t.send(ada, 'POST', `${T}/agent-key`), 201);
  return { ada, bot: t.agent(key) };
}

test('the sweep raises what holds, sends it as one Slack message linking each item, and does nothing more that day', async () => {
  const { ada, bot } = await setUp();
  const task = await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Port the road', end: D(-1), owner: ada.id }), 201);
  const other = await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Write the import', end: D(-3) }), 201);
  await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Done on time', end: D(-2), status: 'done' }), 201);
  // A milestone past its target raises nothing of its own: its tasks behind say it.
  await t.ok(await t.send(ada, 'POST', `${T}/dates`, { kind: 'milestone', title: 'Internal beta', target: D(-1) }), 201);
  await t.ok(await t.send(bot, 'POST', `${A}/tasks`, { title: 'A proposal', end: D(-5) }), 201);

  assert.deepEqual(await t.alerts.sweep(at(0)), { raised: 2, resolved: 0, sent: 2 });
  assert.equal(slack.messages.length, 1);
  const lines = slack.messages[0].text.split('\n');
  assert.equal(lines[0], '*Meridian Tracker*: 2 things need attention');
  assert.ok(lines.includes(`• Behind: <${t.base}/?task=${task.id}|“Port the road” was to end ${short(D(-1))} and isn’t done. Owner: Ada Admin.>`), lines.join('\n'));
  assert.ok(lines.includes(`• Behind: <${t.base}/?task=${other.id}|“Write the import” was to end ${short(D(-3))} and isn’t done.>`), lines.join('\n'));

  const shown = await list(ada);
  assert.deepEqual(shown.alerts.map((a) => [a.kind, a.item.id, a.raisedBy, Boolean(a.sentAt), a.resolvedAt]).sort(), [
    ['behind', task.id, 'rules', true, null], ['behind', other.id, 'rules', true, null],
  ].sort(), 'a proposal raises nothing until a person accepts it');
  assert.equal(shown.slack, true);
  assert.match(shown.sweptAt, /^\d{4}-/);

  assert.deepEqual(await t.alerts.sweep(at(0)), { skipped: 'swept already today' });
  assert.equal(slack.messages.length, 1, 'never sent twice');
});

test('the next day’s sweep resolves what no longer holds, keeps what does, and raises an alert once for its item and date', async () => {
  const { ada } = await setUp();
  const task = await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Port the road', end: D(-1) }), 201);
  const moved = await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Write the import', end: D(-2) }), 201);
  const open = await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Still behind', end: D(-3) }), 201);
  assert.equal((await t.alerts.sweep(at(0))).raised, 3);

  await t.ok(await t.send(ada, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 1, status: 'done' }));
  await t.ok(await t.send(ada, 'PATCH', `${T}/tasks/${moved.id}`, { ifVersion: 1, end: D(4) }));
  assert.deepEqual(await t.alerts.sweep(at(1)), { raised: 0, resolved: 2, sent: 0 });
  const shown = (await list(ada)).alerts;
  assert.deepEqual([shown[0].kind, shown[0].item.id, shown[0].resolvedAt], ['behind', open.id, null], 'open first');
  assert.deepEqual(shown.slice(1).map((a) => [a.item.id, Boolean(a.resolvedAt)]).sort(), [[task.id, true], [moved.id, true]].sort(), 'then the resolved');

  // Undone again on the same end date: raised once already, so not again.
  await t.ok(await t.send(ada, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 2, status: 'doing' }));
  assert.deepEqual(await t.alerts.sweep(at(2)), { raised: 0, resolved: 0, sent: 0 });
  // A new end, past too: a new alert.
  await t.ok(await t.send(ada, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 3, end: D(1) }));
  assert.equal((await t.alerts.sweep(at(3))).raised, 1);
  assert.equal(slack.messages.length, 2);
});

test('work in progress gone quiet is raised once enough working days pass', async () => {
  const { ada } = await setUp();
  const task = await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Write the import', status: 'doing' }), 201);
  assert.equal((await t.alerts.sweep(at(1))).raised, 0, 'a day later: still moving');
  assert.equal((await t.alerts.sweep(at(9))).raised, 1, 'nine days later: at least five working days');
  const [quiet] = (await list(ada)).alerts;
  assert.deepEqual([quiet.kind, quiet.item.id, quiet.href], ['quiet', task.id, `/?task=${task.id}`]);
});

test('a failed send is kept with Slack’s words and sent at the next sweep, once', async () => {
  const { ada } = await setUp();
  await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Port the road', end: D(-1) }), 201);
  slack.refuse('gone');
  assert.deepEqual(await t.alerts.sweep(at(0)), { raised: 1, resolved: 0, failed: 1, error: 'Slack refused the message: 404 no_service.' });
  const [kept] = (await list(ada)).alerts;
  assert.deepEqual([kept.sentAt, kept.sendError], [null, 'Slack refused the message: 404 no_service.']);
  assert.equal(slack.messages.length, 0);

  slack.refuse('down');
  assert.equal((await t.alerts.sweep(at(1))).error, 'Slack refused the message: 500 rollup_error.');
  slack.refuse(null);
  assert.deepEqual(await t.alerts.sweep(at(2)), { raised: 0, resolved: 0, sent: 1 });
  const [sent] = (await list(ada)).alerts;
  assert.deepEqual([Boolean(sent.sentAt), sent.sendError], [true, null]);
  assert.equal((await t.db.pool.query('SELECT send_tries FROM alerts')).rows[0].send_tries, 3);
  assert.deepEqual(await t.alerts.sweep(at(3)), { raised: 0, resolved: 0, sent: 0 });
  assert.equal(slack.messages.length, 1, 'sent once');
});

test('two pods sweeping at once sweep once', async () => {
  const { ada } = await setUp();
  await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Port the road', end: D(-1) }), 201);
  const both = await Promise.all([t.alerts.sweep(at(0)), t.alerts.sweep(at(0)), t.alerts.sweep(at(0))]);
  assert.equal(both.filter((r) => !r.skipped).length, 1, JSON.stringify(both));
  assert.equal(slack.messages.length, 1);
  assert.equal((await t.db.pool.query('SELECT count(*)::int AS n FROM alerts')).rows[0].n, 1);
});

test('the page’s list: open alerts and the last week’s resolved ones, to anyone who reads the Tracker; signed out, refused', async () => {
  const { ada } = await setUp();
  const kate = await t.person('Kate Client', 'client');
  await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Old', end: D(-1) }), 201);
  await t.alerts.sweep(at(0));
  assert.equal((await list(kate)).alerts.length, 1, 'a client reads them');
  assert.equal((await t.call(null, '/api/alerts')).status, 401);
  await t.db.pool.query("UPDATE alerts SET resolved_at = now() - interval '6 days'");
  assert.equal((await list(kate)).alerts.length, 1, 'resolved within the week: still listed');
  await t.db.pool.query("UPDATE alerts SET resolved_at = now() - interval '8 days'");
  assert.deepEqual((await list(kate)).alerts, [], 'resolved more than a week ago: gone from the list');
});

test('without a Slack channel, alerts are kept and shown, and nothing is sent', async () => {
  const quiet = await startTracker('alerts_no_slack');
  try {
    const ada = await quiet.person('Ada Admin', 'admin');
    await quiet.ok(await quiet.send(ada, 'POST', `${T}/tasks`, { title: 'Port the road', end: D(-1) }), 201);
    assert.deepEqual(await quiet.alerts.sweep(at(0)), { raised: 1, resolved: 0, sent: 0 });
    const shown = await quiet.ok(await quiet.call(ada, '/api/alerts'));
    assert.deepEqual([shown.slack, shown.alerts.length, shown.alerts[0].sentAt], [false, 1, null]);
  } finally {
    await quiet.close();
  }
});

// ---- the agent's alerts --------------------------------------------------------------------

test('the agent raises an alert once by its key, about an item or none, sent at once; resolves its own; refused in words', async () => {
  const { ada, bot } = await setUp();
  const goal = await t.ok(await t.send(ada, 'POST', `${T}/goals`, { name: 'Launch' }), 201);
  const promise = await t.ok(await t.send(ada, 'POST', `${T}/dates`, { kind: 'milestone', title: 'Video examples', target: D(10), goal: goal.id }), 201);
  const raised = await t.ok(await t.send(bot, 'POST', `${A}/alerts`, { key: 'promise:video', words: 'A promise from Monday’s meeting has no task.', item: { kind: 'dates', id: promise.id } }), 201);
  assert.deepEqual([raised.kind, raised.raisedBy, raised.key, raised.href, raised.item], ['agent', 'agent', 'agent:promise:video', `/?goal=${goal.id}`, { kind: 'dates', id: promise.id }], 'a milestone links to its goal');
  assert.match(raised.sentAt ?? '', /^\d{4}-/, 'sent at once');
  assert.equal(slack.messages.length, 1);
  assert.match(slack.messages[0].text, /• From the agent: <.*\/\?goal=g-[0-9a-f]+\|A promise from Monday’s meeting has no task\.>/);

  const again = await t.ok(await t.send(bot, 'POST', `${A}/alerts`, { key: 'promise:video', words: 'Said again.' }));
  assert.deepEqual([again.id, again.words], [raised.id, raised.words], 'the same key: nothing changes');
  assert.equal(slack.messages.length, 1);

  const loose = await t.ok(await t.send(bot, 'POST', `${A}/alerts`, { key: 'merge:undoes-plan', words: 'A merge undid planned work.' }), 201);
  assert.deepEqual([loose.item, loose.href], [null, '/']);

  const closed = await t.ok(await t.send(bot, 'POST', `${A}/alerts`, { key: 'promise:video', resolved: true }));
  assert.match(closed.resolvedAt, /^\d{4}-/);
  const refused = async (body, status, error) => assert.deepEqual(await t.json(await t.send(bot, 'POST', `${A}/alerts`, body)), { status, body: { error } }, JSON.stringify(body));
  await refused({ key: 'promise:video', resolved: true }, 404, 'There’s no open alert of the agent’s with that key.');
  await refused({ key: 'x', words: 'y', item: { kind: 'tasks', id: 't-nothing' } }, 404, 'That item isn’t in the Tracker.');
  await refused({ key: 'Bad Key', words: 'y' }, 400, 'An alert’s key is lower-case letters, digits and . _ : -, 1 to 120 of them, starting with a letter or digit: the same key for the same problem, so it is raised once.');
  assert.equal((await t.send(ada, 'POST', `${A}/alerts`, { key: 'k', words: 'w' })).status, 401, 'a person’s session is no key');
  assert.equal((await t.send(null, 'POST', `${A}/alerts`, { key: 'k', words: 'w' })).status, 401);

  // The rules' sweep leaves the agent's alerts alone.
  assert.deepEqual(await t.alerts.sweep(at(0)), { raised: 0, resolved: 0, sent: 0 });
  assert.equal((await list(ada)).alerts.find((a) => a.key === 'agent:merge:undoes-plan').resolvedAt, null);
});

// ---- the surface ------------------------------------------------------------------------------

const surface = (who, body) => t.send(who, 'POST', `${A}/surface`, body);
const invoke = async (who, verb, input) => {
  const res = await surface(who, { op: 'invoke', verb, input });
  assert.equal(res.status, 200, `${verb}: the protocol answers 200`);
  return res.json();
};

test('the surface describes its verbs behind the agent’s key; without it, a 401 the harness reads as the surface refusing', async () => {
  const { ada, bot } = await setUp();
  const described = await t.ok(await surface(bot, { op: 'describe' }));
  assert.deepEqual(Object.keys(described.verbs), ['read', 'project', 'export', 'add', 'change', 'run', 'alert']);
  for (const who of [null, ada, t.agent(`pmt_${'0'.repeat(64)}`)]) assert.equal((await surface(who, { op: 'describe' })).status, 401);
  assert.deepEqual(await t.ok(await surface(bot, { op: 'list' })), { error: { code: 'invalid', message: 'op must be describe or invoke, not "list".', retryable: false } });
  assert.equal((await invoke(bot, 'remove', {})).error.code, 'invalid');
});

test('every verb through the surface answers as its REST twin does, the same handlers', async () => {
  const { ada, bot } = await setUp();
  const mine = await t.ok(await t.send(ada, 'POST', `${T}/tasks`, { title: 'Ada’s own' }), 201);

  assert.deepEqual((await invoke(bot, 'read', {})).output, await t.ok(await t.call(bot, `${A}/tracker`)));
  assert.equal((await invoke(bot, 'project', {})).output.name, 'Meridian');
  assert.deepEqual(Object.keys((await invoke(bot, 'export', {})).output).sort(), ['collections', 'mode', 'takenAt']);

  const added = (await invoke(bot, 'add', { kind: 'tasks', id: 't-x-ui-12', fields: { title: 'Merged #12', status: 'done', extra: true } })).output;
  assert.deepEqual([added.id, added.setBy, added.proposed], ['t-x-ui-12', 'agent', false]);
  const proposal = (await invoke(bot, 'add', { kind: 'dates', fields: { kind: 'milestone', title: 'Logins', target: '2026-12-01' } })).output;
  assert.deepEqual([proposal.proposed, proposal.id.slice(0, 2)], [true, 'm-']);
  assert.equal((await invoke(bot, 'add', { kind: 'bells', fields: { title: 'Logins' } })).error.code, 'invalid', 'a kind only a module adds');

  const moved = (await invoke(bot, 'change', { kind: 'dates', id: proposal.id, ifVersion: 1, fields: { status: 'hit' } })).output;
  assert.deepEqual([moved.status, moved.version], ['hit', 2]);
  const stale = (await invoke(bot, 'change', { kind: 'dates', id: proposal.id, ifVersion: 1, fields: { status: 'dropped' } })).error;
  assert.deepEqual([stale.code, stale.message, stale.detail.item.version], ['conflict', 'Someone changed this since you opened it.', 2]);
  assert.deepEqual((await invoke(bot, 'change', { kind: 'tasks', id: mine.id, ifVersion: 1, fields: { status: 'done' } })).error, { code: 'conflict', message: 'A person set this; the agent leaves it.', retryable: false });
  assert.equal((await invoke(bot, 'change', { kind: 'tasks', id: 't-nothing', ifVersion: 1, fields: { status: 'done' } })).error.code, 'not_found');
  assert.deepEqual((await invoke(bot, 'add', { kind: 'tasks', fields: { title: 'x', colour: 'red' } })).error, { code: 'invalid', message: 'colour isn’t a field of a task.', retryable: false });
  assert.equal((await invoke(bot, 'add', { kind: 'tasks', id: 't-x-ui-12', fields: { title: 'again' } })).error.code, 'conflict');

  const run = (await invoke(bot, 'run', { mode: 'daily', note: 'Nothing new' })).output;
  assert.equal(run.note, 'Nothing new');
  assert.equal((await invoke(bot, 'run', { mode: 'weekly' })).error.code, 'invalid');

  const raised = (await invoke(bot, 'alert', { key: 'quiet:merge', words: 'Nothing merged this week.' })).output;
  assert.equal(raised.kind, 'agent');
  assert.equal((await invoke(bot, 'alert', { key: 'quiet:merge', resolved: true })).output.resolvedAt === null, false);
  assert.equal((await invoke(bot, 'alert', { key: 'gone', resolved: true })).error.code, 'not_found');

  const all = await t.ok(await t.call(ada, T));
  assert.deepEqual([all.tasks.find((x) => x.id === mine.id).status, all.run.note], ['todo', 'Nothing new'], 'the person’s item left as they set it');
});

/** "Nov 18". */
function short(day) {
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
}

test('Slack that never answers, or can’t be reached, is a failed send in words that never hold the webhook’s address', async () => {
  const { postToSlack } = await import('../../server/slack.js');
  slack.refuse('hang');
  assert.deepEqual(await postToSlack(slack.url, { text: 'x' }, { timeoutMs: 200 }), { error: 'Slack didn’t answer in time.' });
  const gone = await slackStandIn();
  const url = gone.url;
  await gone.close();
  const refused = await postToSlack(url, { text: 'x' });
  assert.deepEqual(refused, { error: 'Slack couldn’t be reached (ECONNREFUSED).' });
  assert.equal(JSON.stringify(refused).includes('T000'), false);
});
