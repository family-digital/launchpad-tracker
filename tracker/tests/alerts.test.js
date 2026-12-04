// What isn't right (`server/alerts.js`), the alerts' settings
// (`server/config.js`'s `readAlerts`) and the agent's surface
// (`server/tracker/surface.js`). Pure: the sweep, Slack and the calls are
// `integration/alerts.test.js`'s.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ALERT_KINDS,
  ALERT_SAYS,
  QUIET_WORKDAYS,
  addDays,
  alertAnswer,
  alertHref,
  alertKindsOf,
  alertsThatHold,
  parseAgentAlert,
  shortDay,
  slackMessage,
  sweepDue,
  sweepPlan,
  workdaysAfter,
} from '../server/alerts.js';
import { readAlerts } from '../server/config.js';
import { MODULES } from '../server/modules.js';
import { SURFACE, answerSurface, errorCode, protocolAnswer, surfaceOf } from '../server/tracker/surface.js';
import { TRACKER_KINDS, itemsOf } from '../server/tracker/model.js';

const TODAY = '2026-11-19'; // a Thursday
const base = { removed: false, proposed: false, version: 1, updatedAt: '2026-11-19T09:00:00.000Z' };
const task = (id, x = {}) => ({ ...base, id, title: `Task ${id}`, status: 'todo', owner: null, end: null, ...x });
const milestone = (id, x = {}) => ({ ...base, id, kind: 'milestone', title: `Milestone ${id}`, status: 'open', target: null, until: null, goal: null, ...x });
const tracker = (x = {}) => ({ goals: [], tasks: [], dates: [], names: {}, ...x });
const hold = (x, project = {}, today = TODAY, modules = []) => alertsThatHold({ tracker: tracker(x), project, today, modules });
const kinds = (alerts) => alerts.map((a) => `${a.kind}:${a.itemId}`);

/**
 * A stand-in module with alerts of its own: a bell past its day is `rung`, linked to the bell's page; it adds the
 * `bells` kind of item, so an alert may be about one.
 */
const bell = {
  name: 'bell',
  items: (spec) => ({ ...spec, kinds: [...spec.kinds, 'bells'] }),
  alerts: {
    kinds: { rung: 'Rung' },
    hold: ({ tracker: x, today, alert, live, shortDay }) => (x.bells ?? []).filter(live).filter((b) => b.day < today).map((b) => alert('rung', 'bells', b, b.day, `“${b.title}” rang ${shortDay(b.day)}.`)),
    href: (itemKind, item) => (itemKind === 'bells' ? `/bells?b=${encodeURIComponent(item.id)}` : undefined),
    said: { rules: ['bells rung'], tools: ['a bell rung'] },
  },
};

test('a plain Tracker’s dates raise no alert of their own: a milestone past its target is the road’s to show', () => {
  assert.deepEqual(ALERT_KINDS, ['behind', 'quiet', 'agent']);
  assert.deepEqual(hold({ dates: [milestone('m-1', { target: '2026-11-01' }), milestone('m-2', { target: TODAY })] }), []);
});

test('a module’s rules hold first, with its own kinds, keys and links; without the module, none', () => {
  const x = { bells: [{ ...base, id: 'b 1', title: 'Noon', day: '2026-11-18' }, { ...base, id: 'b-2', title: 'Late', day: TODAY }, { ...base, id: 'b-3', title: 'Gone', day: '2026-11-01', removed: true }], tasks: [task('t-late', { end: '2026-11-18' })] };
  const alerts = hold(x, {}, TODAY, [bell]);
  assert.deepEqual(kinds(alerts), ['rung:b 1', 'behind:t-late'], 'the module’s first; nothing removed');
  assert.deepEqual(alerts[0], { key: 'rung:bells:b 1:2026-11-18', kind: 'rung', itemKind: 'bells', itemId: 'b 1', words: '“Noon” rang Nov 18.', href: '/bells?b=b%201' });
  assert.equal(alerts[1].href, '/?task=t-late', 'the plain Tracker’s items link as they do without it');
  assert.deepEqual(kinds(hold(x)), ['behind:t-late']);
  assert.deepEqual(alertKindsOf([bell]), ['rung', 'behind', 'quiet', 'agent']);
  assert.deepEqual(alertKindsOf(), ALERT_KINDS);
});

test('a task past its end and not done is behind, once per task, its owner named when there is one', () => {
  const tasks = [task('t-late', { end: '2026-11-18', owner: 'p1' }), task('t-today', { end: TODAY }), task('t-done', { end: '2026-11-01', status: 'done' }), task('t-none')];
  const alerts = hold({ tasks, names: { p1: 'Ari' } });
  assert.deepEqual(kinds(alerts), ['behind:t-late']);
  assert.equal(alerts[0].words, '“Task t-late” was to end Nov 18 and isn’t done. Owner: Ari.');
  assert.equal(alerts[0].href, '/?task=t-late');
  assert.equal(alerts[0].key, 'behind:tasks:t-late:2026-11-18', 'its end in the key: a new end is a new alert');
});

test('work in progress with no change for five working days has gone quiet; the weekend and the project’s holds don’t count', () => {
  const at = (day) => `${day}T15:00:00.000Z`;
  const tasks = [
    task('t-quiet', { status: 'doing', updatedAt: at('2026-11-12') }), // Thu → Fri, Mon–Thu: 5 working days
    task('t-four', { status: 'doing', updatedAt: at('2026-11-13') }), // Fri → Mon–Thu: 4
    task('t-todo', { status: 'todo', updatedAt: at('2026-11-01') }),
  ];
  assert.deepEqual(kinds(hold({ tasks })), ['quiet:t-quiet']);
  assert.equal(hold({ tasks })[0].words, '“Task t-quiet” has been in progress with no change since Nov 12.');
  const holds = [{ from: '2026-11-16', to: '2026-11-17', label: 'Off' }];
  assert.deepEqual(kinds(hold({ tasks }, { holds })), [], 'two of those days were a hold');
  assert.equal(QUIET_WORKDAYS, 5);
});

test('nothing removed or only proposed ever alerts', () => {
  const gone = { removed: true };
  const maybe = { proposed: true };
  for (const x of [gone, maybe]) {
    const alerts = hold({
      dates: [milestone('m', { target: '2026-11-01', ...x })],
      tasks: [task('t', { end: '2026-11-01', ...x }), task('q', { status: 'doing', updatedAt: '2026-10-01T00:00:00Z', ...x })],
      bells: [{ ...base, id: 'b', title: 'B', day: '2026-11-01', ...x }],
    }, {}, TODAY, [bell]);
    assert.deepEqual(alerts, [], JSON.stringify(x));
  }
});

test('the same Tracker on the same day holds the same alerts with the same keys, whatever order its items come in', () => {
  const x = { tasks: [task('t-1', { end: '2026-11-01' }), task('t-2', { end: '2026-11-02' }), task('t-3', { status: 'doing', updatedAt: '2026-10-01T00:00:00Z' })] };
  const keys = (alerts) => alerts.map((a) => a.key).sort();
  assert.deepEqual(keys(hold(x)), keys(hold({ tasks: [...x.tasks].reverse() })));
});

test('a sweep raises what holds and was never raised, and resolves what is open and no longer holds', () => {
  const a = (key) => ({ key });
  assert.deepEqual(sweepPlan({ holding: [a('k1'), a('k2'), a('k3')], open: [a('k1'), a('k4')], known: ['k1', 'k3', 'k4'] }), { raise: [a('k2')], resolve: ['k4'] }, 'k3 was raised and resolved before: never again');
  assert.deepEqual(sweepPlan({ holding: [], open: [], known: [] }), { raise: [], resolve: [] });
});

test('the sweep is due from its hour on, in UTC', () => {
  assert.equal(sweepDue('2026-11-19T12:59:59Z', 13), false);
  assert.equal(sweepDue('2026-11-19T13:00:00Z', 13), true);
  assert.equal(sweepDue('2026-11-19T23:59:00Z', 13), true);
  assert.equal(sweepDue('2026-11-19T00:00:00Z', 0), true);
});

test('working days and short days, as the alerts count and say them', () => {
  assert.equal(workdaysAfter('2026-11-13', '2026-11-16'), 1, 'Fri to Mon: one');
  assert.equal(workdaysAfter('2026-11-19', '2026-11-19'), 0);
  assert.equal(workdaysAfter('2026-11-20', '2026-11-19'), 0, 'a change after today: none');
  assert.equal(workdaysAfter('2020-01-01', '2026-11-19', [], 5), 5, 'counting stops at the cap');
  assert.equal(shortDay('2027-01-01'), 'Jan 1');
});

test('an alert’s link opens its item on the Tracker’s pages', () => {
  assert.equal(alertHref('tasks', { id: 't a' }), '/?task=t%20a');
  assert.equal(alertHref('goals', { id: 'g-1' }), '/?goal=g-1');
  assert.equal(alertHref('dates', { id: 'm-1', kind: 'milestone', goal: 'g 1' }), '/?goal=g%201', 'a date opens its goal on the road');
  assert.equal(alertHref('dates', { id: 'm-1', kind: 'milestone', goal: null }), '/', 'one with no goal, the road');
  assert.equal(alertHref(null, null), '/');
  assert.equal(alertHref('bells', { id: 'b 1' }, [bell]), '/bells?b=b%201', 'a module’s item where the module says');
  assert.equal(alertHref('tasks', { id: 't-1' }, [bell]), '/?task=t-1', 'the plain Tracker’s, as it says, with a module');
  assert.equal(alertHref('dates', { id: 'm-1', goal: 'g-1' }, [bell]), '/?goal=g-1', 'one the module leaves, as the plain Tracker opens it');
});

test('one sweep is one Slack message: a line an alert, its words linking to its item, Slack’s markup escaped', () => {
  const alerts = [
    { kind: 'behind', words: 'A & B <now>', href: '/?task=t-1' },
    { kind: 'quiet', words: 'Still', href: '/?task=t-2' },
    { kind: 'agent', words: 'Look', href: '/' },
  ];
  assert.deepEqual(slackMessage({ alerts, appUrl: 'https://tracker.example.com', projectName: 'Meridian Tracker' }), {
    text: '*Meridian Tracker*: 3 things need attention\n• Behind: <https://tracker.example.com/?task=t-1|A &amp; B &lt;now&gt;>\n• Gone quiet: <https://tracker.example.com/?task=t-2|Still>\n• From the agent: <https://tracker.example.com/|Look>',
  });
  assert.match(slackMessage({ alerts: alerts.slice(2), appUrl: 'https://t.example', projectName: 'P' }).text, /^\*P\*: one thing needs attention\n/);
  assert.equal(slackMessage({ alerts: [{ kind: 'rung', words: 'Noon', href: '/bells' }], appUrl: 'https://t.example', projectName: 'P', modules: [bell] }).text, '*P*: one thing needs attention\n• Rung: <https://t.example/bells|Noon>', 'a module’s kind in its own word');
});

test('a sweep with more alerts than a message holds ends with a link to the rest', () => {
  const alerts = Array.from({ length: 60 }, (_, i) => ({ kind: 'behind', words: `“Task ${i}” was to end Nov 1 and isn’t done.`.padEnd(90, '.'), href: `/?task=t-${i}` }));
  const { text } = slackMessage({ alerts, appUrl: 'https://t.example', projectName: 'P' });
  assert.ok(text.length <= 3600, `${text.length}`);
  assert.match(text, /\n…and \d+ more on <https:\/\/t\.example\/\|the Tracker>$/);
  const shown = text.split('\n').filter((l) => l.startsWith('• ')).length;
  assert.equal(Number(/and (\d+) more/.exec(text)[1]) + shown, 60, 'none lost');
});

test('the agent’s alert: a key of its own, words a person reads, an item if any; resolving needs only the key', () => {
  assert.deepEqual(parseAgentAlert({ key: 'promise:2026-11-16:video', words: '  A promise nothing tracks. ', item: { kind: 'dates', id: 'c-1' } }), {
    value: { key: 'agent:promise:2026-11-16:video', words: 'A promise nothing tracks.', itemKind: 'dates', itemId: 'c-1', resolved: false },
  });
  assert.deepEqual(parseAgentAlert({ key: 'k1', resolved: true }), { value: { key: 'agent:k1', words: null, itemKind: null, itemId: null, resolved: true } });
  const cases = [
    [null, ALERT_SAYS.shape],
    [{ key: 'Bad Key', words: 'x' }, ALERT_SAYS.key],
    [{ key: 'k', words: '' }, ALERT_SAYS.words],
    [{ key: 'k', words: 'x'.repeat(501) }, ALERT_SAYS.words],
    [{ key: 'k', words: 'x', item: { kind: 'people', id: 'p' } }, ALERT_SAYS.item],
    [{ key: 'k', words: 'x', item: { kind: 'bells', id: 'b' } }, ALERT_SAYS.item],
    [{ key: 'k', words: 'x', item: { kind: 'tasks', id: 't', extra: 1 } }, ALERT_SAYS.item],
    [{ key: 'k', resolved: 'yes' }, ALERT_SAYS.resolved],
    [{ key: 'k', words: 'x', level: 'high' }, 'level isn’t a field of an alert.'],
  ];
  for (const [body, error] of cases) assert.deepEqual(parseAgentAlert(body), { error }, JSON.stringify(body));
  assert.equal(ALERT_SAYS.item, 'An alert’s item is { kind: goals, tasks or dates, id }.');
  const ringing = itemsOf([bell]);
  assert.equal(parseAgentAlert({ key: 'k', words: 'x', item: { kind: 'bells', id: 'b' } }, ringing).value.itemKind, 'bells', 'a kind a module adds');
  assert.deepEqual(parseAgentAlert({ key: 'k', words: 'x', item: { kind: 'people', id: 'p' } }, ringing), { error: 'An alert’s item is { kind: goals, tasks, dates or bells, id }.' });
});

test('a stored alert is answered with its item, link, who raised it and when, sent or not', () => {
  const row = { id: 'a1', key: 'k', kind: 'behind', item_kind: 'tasks', item_id: 't-1', words: 'w', href: '/?task=t-1', raised_by: 'rules', raised_at: '2026-11-19T13:00:00Z', resolved_at: null, sent_at: null, send_error: 'Slack refused the message: 404 no_service.' };
  assert.deepEqual(alertAnswer(row), { id: 'a1', key: 'k', kind: 'behind', item: { kind: 'tasks', id: 't-1' }, words: 'w', href: '/?task=t-1', raisedBy: 'rules', raisedAt: '2026-11-19T13:00:00.000Z', resolvedAt: null, sentAt: null, sendError: 'Slack refused the message: 404 no_service.' });
  assert.equal(alertAnswer({ ...row, item_kind: null, item_id: null }).item, null);
});

test('the alerts’ settings: 13 UTC and no Slack by default; an hour and an https webhook, or the deployment is told', () => {
  assert.deepEqual(readAlerts({}).value, { hour: 13, slackWebhookUrl: null });
  assert.deepEqual(readAlerts({ ALERT_HOUR: '0', SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T/B/x' }).value, { hour: 0, slackWebhookUrl: 'https://hooks.slack.com/services/T/B/x' });
  assert.equal(readAlerts({ SLACK_WEBHOOK_URL: 'http://127.0.0.1:9/hook' }).value.slackWebhookUrl, 'http://127.0.0.1:9/hook', 'a stand-in on this machine');
  for (const env of [{ ALERT_HOUR: '24' }, { ALERT_HOUR: '9.5' }, { ALERT_HOUR: '' }, { ALERT_HOUR: 'noon' }]) assert.match(readAlerts(env).errors[0], /^ALERT_HOUR/, JSON.stringify(env));
  for (const url of ['http://hooks.slack.com/services/x', 'not a url', 'https://hooks.slack.com/services/x?y=1']) assert.match(readAlerts({ SLACK_WEBHOOK_URL: url }).errors[0], /^SLACK_WEBHOOK_URL/, url);
});

// ---- the agent's surface ----------------------------------------------------------------

const NAME = /^[a-z][a-z0-9_]*$/;

test('the surface describes every verb for a model: a name the harness takes, words, and an object schema that refuses what it doesn’t name', () => {
  assert.deepEqual(Object.keys(SURFACE.verbs), ['read', 'project', 'export', 'add', 'change', 'run', 'alert']);
  assert.ok(SURFACE.description.length > 0 && SURFACE.description.length <= 4000);
  for (const [name, verb] of Object.entries(SURFACE.verbs)) {
    assert.match(name, NAME);
    assert.ok(verb.description.trim().length > 0 && verb.description.length <= 4000, name);
    assert.equal(verb.input_schema.type, 'object', name);
    assert.equal(verb.input_schema.additionalProperties, false, name);
    for (const required of verb.input_schema.required ?? []) assert.ok(required in verb.input_schema.properties, `${name}.${required}`);
  }
  assert.deepEqual(SURFACE.verbs.add.input_schema.properties.kind.enum, itemsOf(MODULES).kinds, 'this Tracker’s kinds');
  assert.deepEqual(surfaceOf().verbs.add.input_schema.properties.kind.enum, TRACKER_KINDS, 'with no module, the plain Tracker’s');
  for (const kind of itemsOf(MODULES).kinds) assert.match(SURFACE.verbs.add.input_schema.properties.fields.description, new RegExp(`${kind}: `));
  assert.match(SURFACE.verbs.add.input_schema.properties.fields.description, /title \(text, required\).*status \(todo\|doing\|qa\|approved\|done\|decide, required\)/);
});

test('the surface on a Tracker with no module: its words for the read, the settings and a run, and a run’s fields in order', () => {
  const plain = surfaceOf();
  assert.equal(plain.description.split(', and the alerts')[0], 'This project’s Tracker: its goals, tasks and dates (milestones)');
  assert.equal(plain.verbs.read.description.split('. Each item')[0], 'Everything on the Tracker: goals, tasks and dates (removed and proposed ones marked), the latest run, each closed week, the team (who may own a task: `team`, by id and name) and the name of everyone an item names (`names`)');
  assert.equal(plain.verbs.project.description, 'The project’s settings: its name, the client, whose plan the targets are (`planOwner`), week 1’s Monday (`start`), holds (weeks that aren’t plan weeks) and the plan’s dates (`targets`). Read it to count weeks and to say "behind target" (past the plan’s date).');
  assert.match(plain.verbs.alert.description, /The daily rules already alert on tasks past their end and work in progress gone quiet: don't repeat those\.$/);
  assert.match(plain.verbs.add.description, /^Adds an item of one kind: goals, tasks or dates \(a milestone on the road\)\. What you add/);
  assert.equal(plain.verbs.run.description, 'Records one run of yours: when (ranAt, now if left out) and its mode, a note people read, what you found (since: pull requests matched to tasks; unplanned: merges matching no task; scope: changes from meetings to look at), the meeting notes read (readNotes), the week planned from which notes (planned), and on a Monday the closed week (weekKey with weekSummary). The page shows the latest run.');
  assert.deepEqual(Object.keys(plain.verbs.run.input_schema.properties), ['mode', 'ranAt', 'note', 'since', 'unplanned', 'scope', 'readNotes', 'planned', 'weekKey', 'weekSummary', 'lastPrCheck']);
  assert.ok(Object.isFrozen(plain));
});

test('the surface on a Tracker with a module: its words where they belong, and its run fields’ schemas after the field each names', async () => {
  const BELLS = { name: 'bells', column: 'bells', after: 'planned', type: 'objects', max: 2, schema: { type: ['array', 'null'], maxItems: 2 } };
  const RUNG = { name: 'lastRung', column: 'last_rung', after: 'lastPrCheck', type: 'time', schema: { type: ['string', 'null'] } };
  const bell = { name: 'bell', settings: { texts: { bellTone: 20 }, said: 'the bell’s tone' }, run: { fields: [BELLS, RUNG], said: { read: 'with its bells', run: 'the bells you rang' } } };
  const ringing = surfaceOf([bell]);
  assert.match(ringing.verbs.read.description, /, the latest run with its bells, each closed week, /);
  assert.match(ringing.verbs.project.description, /, holds \(weeks that aren’t plan weeks\), the plan’s dates \(`targets`\) and the bell’s tone\. Read it/);
  const pealing = surfaceOf([{ ...bell, settings: { ...bell.settings, datesSaid: '"pealed" (past a peal’s)' }, alerts: { said: { rules: ['peals missed'] } } }]);
  assert.match(pealing.verbs.project.description, /to say "behind target" \(past the plan’s date\) or "pealed" \(past a peal’s\)\.$/);
  assert.match(pealing.verbs.alert.description, /already alert on peals missed, tasks past their end and work in progress gone quiet: don't/);
  assert.match(ringing.verbs.run.description, /, the week planned from which notes \(planned\), the bells you rang, and on a Monday the closed week /);
  assert.deepEqual(Object.keys(ringing.verbs.run.input_schema.properties), ['mode', 'ranAt', 'note', 'since', 'unplanned', 'scope', 'readNotes', 'planned', 'bells', 'weekKey', 'weekSummary', 'lastPrCheck', 'lastRung']);
  assert.equal(ringing.verbs.run.input_schema.properties.bells, BELLS.schema);
  assert.deepEqual(Object.keys(surfaceOf([{ name: 'quiet' }]).verbs.run.input_schema.properties), Object.keys(surfaceOf().verbs.run.input_schema.properties), 'a module that adds none: the same');

  // The surface it is given says what a run may hold: without the module, its field is no input.
  const ran = [];
  const actions = { run: async (input) => (ran.push(input), { status: 201, value: 'ran' }) };
  assert.deepEqual(await answerSurface({ op: 'invoke', verb: 'run', input: { mode: 'daily', bells: [] } }, actions, null, ringing), { output: 'ran' });
  const refused = await answerSurface({ op: 'invoke', verb: 'run', input: { mode: 'daily', bells: [] } }, actions, null, surfaceOf());
  assert.equal(refused.error.message, 'bells isn’t an input of run: mode, ranAt, note, since, unplanned, scope, readNotes, planned, weekKey, weekSummary, lastPrCheck.');
  assert.deepEqual(ran, [{ mode: 'daily', bells: [] }]);
  assert.equal((await answerSurface({ op: 'describe' }, actions, ['run'], ringing)).verbs.run, ringing.verbs.run);
});

test('a refusal’s status becomes the protocol’s code; a stale version carries the item as it is now', () => {
  assert.deepEqual([400, 401, 403, 404, 409, 413, 500, 503].map(errorCode), ['invalid', 'denied', 'denied', 'not_found', 'conflict', 'invalid', 'failed', 'unavailable']);
  assert.deepEqual(protocolAnswer({ status: 201, value: { id: 't' } }), { output: { id: 't' } });
  assert.deepEqual(protocolAnswer({ status: 409, error: 'Someone changed this since you opened it.', item: { id: 't', version: 2 } }), {
    error: { code: 'conflict', message: 'Someone changed this since you opened it.', retryable: false, detail: { item: { id: 't', version: 2 } } },
  });
  assert.equal(protocolAnswer({ status: 503, error: 'down' }).error.retryable, true);
});

test('the surface sends each verb to its action, in the action’s own form, and refuses what isn’t the protocol’s', async () => {
  const seen = [];
  const actions = Object.fromEntries(['read', 'project', 'export', 'add', 'change', 'run', 'alert'].map((n) => [n, async (...args) => (seen.push([n, ...args]), { status: 200, value: n })]));
  assert.deepEqual(await answerSurface({ op: 'invoke', verb: 'read', input: {} }, actions), { output: 'read' });
  await answerSurface({ op: 'invoke', verb: 'project' }, actions);
  await answerSurface({ op: 'invoke', verb: 'add', input: { kind: 'tasks', id: 't-x-1', fields: { title: 'T' } } }, actions);
  await answerSurface({ op: 'invoke', verb: 'add', input: { kind: 'tasks', fields: { title: 'U' } } }, actions);
  await answerSurface({ op: 'invoke', verb: 'change', input: { kind: 'tasks', id: 't-1', ifVersion: 3, fields: { status: 'doing' } } }, actions);
  await answerSurface({ op: 'invoke', verb: 'run', input: { mode: 'daily' } }, actions);
  await answerSurface({ op: 'invoke', verb: 'alert', input: { key: 'k', words: 'w' } }, actions);
  assert.deepEqual(seen, [
    ['read'], ['project'],
    ['add', 'tasks', { title: 'T', id: 't-x-1' }], ['add', 'tasks', { title: 'U' }],
    ['change', 'tasks', 't-1', { status: 'doing', ifVersion: 3 }],
    ['run', { mode: 'daily' }], ['alert', { key: 'k', words: 'w' }],
  ]);
  const described = await answerSurface({ op: 'describe' }, actions);
  assert.deepEqual(Object.keys(described).sort(), ['description', 'verbs']);
  const refused = async (body) => (await answerSurface(body, actions)).error;
  for (const body of [null, [], { op: 'list' }, { op: 'invoke', verb: 'remove' }, { op: 'invoke', verb: 'toString' }, { op: 'invoke', verb: 'read', input: [] }, { op: 'invoke', verb: 'read', input: { all: true } }, { op: 'invoke', verb: 'add', input: { kind: 'tasks' } }, { op: 'invoke', verb: 'change', input: { kind: 'tasks', ifVersion: 1, fields: {} } }]) {
    const error = await refused(body);
    assert.equal(error?.code, 'invalid', JSON.stringify(body));
    assert.ok(error.message.length > 0);
  }
  assert.equal(seen.length, 7, 'nothing refused reached an action');
});

// ---- the timer ----------------------------------------------------------------------------

test('the timer sweeps from the hour on, never before, and a failed sweep is logged and left for the next look', async () => {
  const { createAlerts } = await import('../server/alertSweep.js');
  const was = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = 'silent';
  try {
    const swept = [];
    const make = (clock, runSweep) =>
      createAlerts({
        config: { appUrl: 'https://t.example', alerts: { hour: 13, slackWebhookUrl: null } },
        alertStore: { runSweep: async (x) => (swept.push(x.day), runSweep(x)) },
        store: {},
        trackerStore: {},
        now: () => new Date(clock),
      });
    const early = make('2026-11-19T12:59:00Z', async () => ({ raised: 0, resolved: 0 }));
    early.start();
    early.stop();
    const due = make('2026-11-19T13:00:00Z', async () => ({ raised: 0, resolved: 0 }));
    due.start();
    due.stop();
    const failing = make('2026-11-20T15:00:00Z', async () => {
      throw new Error('database gone');
    });
    failing.start();
    failing.stop();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(swept, ['2026-11-19', '2026-11-20'], 'before 13:00 nothing; from it, that day');
  } finally {
    if (was === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = was;
  }
});
