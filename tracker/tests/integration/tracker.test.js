// The Tracker over real HTTP against real Postgres, with this Tracker's
// roles: who may do
// what (a client reads and comments, the team changes items, an admin holds
// the agent's key and the import), the one read, adding, changing from the
// version read, claiming and assigning, removing and restoring each kind, the
// links checked, comments, the agent's key and calls, and the import. The
// rules themselves are `tests/tracker-model.test.js`'s. The Tracker here has
// no module: what a module adds is its own suite's (tests/integration/modules.test.js
// for a stand-in), and the scripts, which run with this copy's modules, are said
// in words that hold with any.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { after, before, beforeEach, test } from 'node:test';

import { parseTrackerRun } from '../../server/tracker/model.js';
import { createTrackerStore } from '../../server/tracker/store.js';
import { startTracker } from './harness.js';

const T = '/api/tracker';
const A = '/api/agent';
const NOT_ALLOWED = 'Your role in this project doesn’t let you do that.';
const KEY_REFUSED = 'The Tracker’s agent key is missing, wrong or revoked. An admin makes a new one in the Tracker.';

let t;
before(async () => {
  t = await startTracker('tracker', { modules: [] });
});
after(() => t.close());
beforeEach(() => t.reset());

const read = async (who) => t.ok(await t.call(who, T));

// ---- who may do what ------------------------------------------------------------------

test('signed out, every call is a 401; a client reads and comments, and is refused every change to an item in words', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const kate = await t.person('Kate Client', 'client');
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Ship the Tracker' }), 201);
  const writes = ['goals', 'tasks', 'dates'].flatMap((kind) => [
    ['POST', `${T}/${kind}`, {}], ['PATCH', `${T}/${kind}/${task.id}`, { ifVersion: 1 }], ['DELETE', `${T}/${kind}/${task.id}`], ['POST', `${T}/${kind}/${task.id}/restore`],
  ]);
  const admins = [['POST', `${T}/import`, {}], ['GET', `${T}/agent-key`], ['POST', `${T}/agent-key`], ['DELETE', `${T}/agent-key`], ['PUT', '/api/project', { ifVersion: 0 }]];
  const reads = [['GET', T], ['GET', `${T}/comments?kind=tasks&id=${task.id}`], ['POST', `${T}/comments`, { kind: 'tasks', id: task.id, body: 'x' }], ['GET', '/api/project']];
  for (const [method, path, body] of [...reads, ...writes, ...admins]) {
    assert.equal((await t.send(null, method, path, body)).status, 401, `${method} ${path} signed out`);
  }
  for (const [method, path, body] of [...writes, ...admins]) {
    assert.deepEqual(await t.json(await t.send(kate, method, path, body)), { status: 403, body: { error: NOT_ALLOWED } }, `${method} ${path}: a client`);
  }
  for (const [method, path, body] of admins) {
    assert.deepEqual(await t.json(await t.send(dev, method, path, body)), { status: 403, body: { error: NOT_ALLOWED } }, `${method} ${path}: the team`);
  }
  assert.equal((await read(kate)).tasks.length, 1, 'a client reads it all; nothing changed by trying');
  const said = await t.ok(await t.send(kate, 'POST', `${T}/comments`, { kind: 'tasks', id: task.id, body: 'Is this on for Monday?' }), 201);
  assert.equal(said.author, kate.id);
  const all = await read(dev);
  assert.equal(all.names[kate.id], 'Kate Client', 'a client who comments is named, though not on the team');
  assert.deepEqual(all.team.map((p) => p.name), ['Dev Lee']);
});

// ---- adding and reading -----------------------------------------------------------------

test('the team adds each kind of item; the one read answers them all, with the team and every name', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const kate = await t.person('Kate Client', 'client');
  const goal = await t.ok(await t.send(dev, 'POST', `${T}/goals`, { name: 'Content pipeline', means: 'The old audio in', color: 2, order: 1, from: '2026-11-16', to: '2026-12-01' }), 201);
  assert.match(goal.id, /^g-[0-9a-f]{12}$/);
  assert.deepEqual([goal.version, goal.setBy, goal.proposed, goal.removed, goal.createdBy, goal.updatedBy], [1, 'person', false, false, dev.id, dev.id]);
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, {
    title: 'Move the tracker', goal: goal.id, week: '2026-W47', start: '2026-11-19', end: '2026-11-21', priority: 'high', parts: [{ t: 'Tables', s: 'done' }, { t: 'Pages' }],
    risk: 2, url: 'https://github.com/example-org/meridian-app/pull/1',
  }), 201);
  assert.match(task.id, /^t-/);
  assert.deepEqual([task.status, task.owner, task.parts], ['todo', null, [{ t: 'Tables', s: 'done' }, { t: 'Pages', s: 'todo' }]]);
  const milestone = await t.ok(await t.send(dev, 'POST', `${T}/dates`, { kind: 'milestone', title: 'Birch demo', target: '2026-11-20', goal: goal.id }), 201);
  assert.match(milestone.id, /^m-/);
  assert.deepEqual([milestone.status, milestone.target, milestone.goal], ['open', '2026-11-20', goal.id]);
  assert.equal((await t.send(dev, 'POST', `${T}/bells`, { title: 'Brand assets' })).status, 404, 'a kind only a module adds: no such call');

  const all = await read(dev);
  assert.deepEqual(Object.keys(all), ['goals', 'tasks', 'dates', 'run', 'agentKey', 'weeks', 'team', 'names']);
  assert.deepEqual([all.goals.length, all.tasks.length, all.dates.length], [1, 1, 1]);
  assert.deepEqual(all.tasks[0], { ...task, ready: false }, 'the read alone says whether a task is ready: with no done check, it is not');
  assert.deepEqual([all.run, all.weeks], [null, []]);
  assert.deepEqual(all.team, [{ id: dev.id, name: 'Dev Lee' }], 'a client owns nothing');
  assert.deepEqual(all.names, { [dev.id]: 'Dev Lee' });
  assert.equal(kate.id in all.names, false);
});

test('the one read is a fixed number of queries, whether the Tracker holds one item of each kind or 25', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const fill = async (n) => {
    for (let i = 0; i < n; i += 1) {
      const goal = await t.ok(await t.send(dev, 'POST', `${T}/goals`, { name: `G${i}` }), 201);
      await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: `T${i}`, goal: goal.id, owner: dev.id }), 201);
      await t.ok(await t.send(dev, 'POST', `${T}/dates`, { kind: 'milestone', title: `M${i}`, target: '2026-12-01' }), 201);
    }
  };
  const countRead = async () => {
    t.queries.reset();
    await read(dev);
    return t.queries.count;
  };
  await fill(1);
  const one = await countRead();
  await fill(24);
  assert.equal(await countRead(), one);
});

test('the refusals in words: a field, the dates, a milestone’s one date, a goal not there, an owner not on the team, a task not there', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const kate = await t.person('Kate Client', 'client');
  const refused = async (kind, body, error) => assert.deepEqual(await t.json(await t.send(dev, 'POST', `${T}/${kind}`, body)), { status: 400, body: { error } }, JSON.stringify(body));
  await refused('tasks', {}, 'Give it a name first.');
  await refused('tasks', { title: 'x', removed: true }, 'removed isn’t a field of a task.');
  await refused('tasks', { title: 'x', id: 't-mine' }, 'id isn’t a field of a task.');
  await refused('tasks', { title: 'x', start: '2026-11-20', end: '2026-11-19' }, 'It ends before it starts. Check the dates.');
  await refused('dates', { kind: 'milestone', title: 'x' }, 'A milestone needs its date: a target.');
  await refused('dates', { kind: 'milestone', title: 'x', target: '2026-12-10', until: '2026-12-01' }, 'It ends before it starts. Check the dates.');
  await refused('dates', { kind: 'peal', title: 'x', target: '2027-01-01' }, "Date's kind must be one of milestone.");
  await refused('dates', { kind: 'milestone', title: 'x', rung: '2027-01-01' }, 'rung isn’t a field of a date.');
  await refused('tasks', { title: 'x', goal: 'g-nothing' }, 'That goal isn’t in the Tracker.');
  await refused('tasks', { title: 'x', owner: kate.id }, 'An owner must be one of the team.');
  await refused('tasks', { title: 'x', waitsOn: ['t-nothing'] }, 'A task can only wait on another task in the Tracker.');
  assert.equal((await t.send(dev, 'POST', `${T}/people`, { title: 'x' })).status, 404, 'not a kind: no such call');
  assert.deepEqual(await t.json(await t.call(dev, `${T}/tasks`, { method: 'POST', body: '{"title":', headers: { 'Content-Type': 'application/json' } })), { status: 400, body: { error: 'That isn’t JSON. Send the body as a JSON object.' } });
  assert.equal((await read(dev)).tasks.length, 0);
});

// ---- changing ------------------------------------------------------------------------------

test('a change names the version it was read at: a stale one is a 409 with the item as it is now', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const cy = await t.person('Cy Dev', 'team');
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Move the tracker' }), 201);
  assert.deepEqual(await t.json(await t.send(dev, 'PATCH', `${T}/tasks/${task.id}`, { status: 'doing' })), {
    status: 400, body: { error: 'Say which version you changed (ifVersion), so a change made since isn’t overwritten.' },
  });
  const moved = await t.ok(await t.send(cy, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 1, status: 'doing', note: 'started' }));
  assert.deepEqual([moved.version, moved.status, moved.note, moved.updatedBy, moved.createdBy], [2, 'doing', 'started', cy.id, dev.id]);
  const stale = await t.json(await t.send(dev, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 1, status: 'done' }));
  assert.deepEqual([stale.status, stale.body.error, stale.body.item], [409, 'Someone changed this since you opened it.', moved]);
  assert.equal((await t.send(dev, 'PATCH', `${T}/tasks/t-nothing`, { ifVersion: 1 })).status, 404);
  const cleared = await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 2, note: '' }));
  assert.equal(cleared.note, null, '"" clears a field');
  const proposed = await t.ok(await t.send(dev, 'POST', `${T}/goals`, { name: 'Maybe' }), 201);
  await t.db.pool.query('UPDATE tracker_goals SET proposed = true, set_by = $2 WHERE id = $1', [proposed.id, 'agent']);
  const accepted = await t.ok(await t.send(dev, 'PATCH', `${T}/goals/${proposed.id}`, { ifVersion: 1, proposed: false }));
  assert.deepEqual([accepted.proposed, accepted.setBy], [false, 'person'], 'accepted: a person set it now');
});

test('claiming and assigning: owner set to yourself or another of the team, who assigned it recorded; cleared, no one', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const cy = await t.person('Cy Dev', 'admin');
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Move the tracker' }), 201);
  const claimed = await t.ok(await t.send(cy, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 1, owner: cy.id }));
  assert.deepEqual([claimed.owner, claimed.assignedBy], [cy.id, cy.id], 'an admin owns tasks too');
  const assigned = await t.ok(await t.send(cy, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 2, owner: dev.id }));
  assert.deepEqual([assigned.owner, assigned.assignedBy], [dev.id, cy.id]);
  const same = await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 3, owner: dev.id, status: 'doing' }));
  assert.equal(same.assignedBy, cy.id, 'the same owner again changes nobody’s assigning');
  const none = await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 4, owner: null }));
  assert.deepEqual([none.owner, none.assignedBy], [null, null]);
  assert.deepEqual((await read(dev)).names, { [dev.id]: 'Dev Lee', [cy.id]: 'Cy Dev' });
});

test('removing and restoring: kept with who, when and a note; a removed item isn’t changed until restored', async () => {
  const dev = await t.person('Dev Lee', 'team');
  for (const [kind, body] of [['goals', { name: 'G' }], ['tasks', { title: 'T' }], ['dates', { kind: 'milestone', title: 'M', target: '2026-12-01' }]]) {
    const item = await t.ok(await t.send(dev, 'POST', `${T}/${kind}`, body), 201);
    const gone = await t.ok(await t.send(dev, 'DELETE', `${T}/${kind}/${item.id}`, { note: 'Done elsewhere' }));
    assert.deepEqual([gone.removed, gone.removedBy, gone.removedNote, gone.version], [true, dev.id, 'Done elsewhere', 2], kind);
    assert.equal((await read(dev))[kind].find((x) => x.id === item.id).removed, true, `${kind}: still read, marked`);
    assert.deepEqual(await t.json(await t.send(dev, 'DELETE', `${T}/${kind}/${item.id}`)), { status: 409, body: { error: 'It’s removed already: restore it first.' } });
    assert.equal((await t.send(dev, 'PATCH', `${T}/${kind}/${item.id}`, { ifVersion: 2 })).status, 409);
    const back = await t.ok(await t.send(dev, 'POST', `${T}/${kind}/${item.id}/restore`));
    assert.deepEqual([back.removed, back.removedNote, back.version], [false, null, 3], kind);
    assert.deepEqual(await t.json(await t.send(dev, 'POST', `${T}/${kind}/${item.id}/restore`)), { status: 409, body: { error: 'It isn’t removed.' } });
  }
  assert.deepEqual(await t.json(await t.send(dev, 'DELETE', `${T}/tasks/t-nothing`)), { status: 404, body: { error: 'There’s no such item in the Tracker.' } });
  assert.equal((await t.send(dev, 'DELETE', `${T}/tasks/t-x`, { note: 'x'.repeat(1001) })).status, 400);
});

test('a task keeps its done check, result, needs, capabilities and session, and answers whether it is ready', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const first = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The tables', doneCheck: 'npm run test:integration passes', capabilities: ['none'] }), 201);
  assert.deepEqual(
    [first.doneCheck, first.result, first.resultOn, first.capabilities, first.session, first.planning, first.queue],
    ['npm run test:integration passes', null, null, ['none'], null, false, {}],
  );
  const second = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, {
    title: 'The pages', waitsOn: [first.id], doneCheck: 'the e2e flow passes', capabilities: ['aws:example'], planning: true, queue: { budget: 'no rented machine', asserts: ['a page', 'a table'] },
  }), 201);
  assert.deepEqual([second.waitsOn, second.planning, second.queue], [[first.id], true, { budget: 'no rented machine', asserts: ['a page', 'a table'] }]);

  // Ready is worked out on the read: the first is, the second waits on it.
  const ready = async () => Object.fromEntries((await read(dev)).tasks.map((x) => [x.title, x.ready]));
  assert.deepEqual(await ready(), { 'The tables': true, 'The pages': false });

  // Taken by a session, it is no longer ready; finished with a result, the one that needed it is.
  const taken = await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${first.id}`, { ifVersion: 1, status: 'doing', session: 'studio-1' }));
  assert.deepEqual([taken.status, taken.session], ['doing', 'studio-1']);
  assert.deepEqual(await ready(), { 'The tables': false, 'The pages': false });
  const finished = await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${first.id}`, { ifVersion: 2, status: 'done', result: '87 tests pass', resultOn: '2026-11-22' }));
  assert.deepEqual([finished.status, finished.result, finished.resultOn, finished.doneCheck, finished.session], ['done', '87 tests pass', '2026-11-22', 'npm run test:integration passes', 'studio-1']);
  assert.deepEqual(await ready(), { 'The tables': false, 'The pages': true });

  // What was set is what is read back; a field cleared is empty again.
  const back = (await read(dev)).tasks.find((x) => x.id === second.id);
  assert.deepEqual([back.doneCheck, back.capabilities, back.queue.asserts], ['the e2e flow passes', ['aws:example'], ['a page', 'a table']]);
  const cleared = await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${second.id}`, { ifVersion: 1, capabilities: null, queue: null, doneCheck: '' }));
  assert.deepEqual([cleared.capabilities, cleared.queue, cleared.doneCheck], [[], {}, null]);
  assert.deepEqual(await t.json(await t.send(dev, 'PATCH', `${T}/tasks/${second.id}`, { ifVersion: 2, capabilities: 'aws' })), { status: 400, body: { error: "Task's capabilities must be a list of up to 20 names." } });
});

test('waits on: a list of tasks, checked when added; one it waited on already stays when it is removed', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const first = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'First' }), 201);
  const second = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Second', waitsOn: [first.id] }), 201);
  assert.deepEqual(second.waitsOn, [first.id]);
  assert.deepEqual(await t.json(await t.send(dev, 'PATCH', `${T}/tasks/${second.id}`, { ifVersion: 1, waitsOn: [second.id] })), { status: 400, body: { error: 'A task can’t wait on itself.' } });
  await t.ok(await t.send(dev, 'DELETE', `${T}/tasks/${first.id}`));
  const kept = await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${second.id}`, { ifVersion: 1, waitsOn: [first.id], note: 'still' }));
  assert.deepEqual(kept.waitsOn, [first.id]);
});

// ---- comments --------------------------------------------------------------------------------

test('comments: on an item, oldest first; resolved by anyone who may comment, changed or removed by their author alone', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const kate = await t.person('Kate Client', 'client');
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Move the tracker' }), 201);
  const one = await t.ok(await t.send(dev, 'POST', `${T}/comments`, { kind: 'tasks', id: task.id, body: 'Tables first?' }), 201);
  const two = await t.ok(await t.send(kate, 'POST', `${T}/comments`, { kind: 'tasks', id: task.id, body: 'Yes.' }), 201);
  assert.deepEqual([one.author, one.kind, one.itemId, one.resolved], [dev.id, 'tasks', task.id, false]);
  const list = async () => (await t.ok(await t.call(dev, `${T}/comments?kind=tasks&id=${task.id}`))).comments;
  assert.deepEqual((await list()).map((c) => c.body), ['Tables first?', 'Yes.']);
  const resolved = await t.ok(await t.send(kate, 'PATCH', `${T}/comments/${one.id}`, { resolved: true }));
  assert.deepEqual([resolved.resolved, resolved.resolvedBy], [true, kate.id], 'a client resolves a thread');
  assert.deepEqual(await t.json(await t.send(kate, 'PATCH', `${T}/comments/${one.id}`, { body: 'mine now' })), { status: 403, body: { error: 'Only its author can change or remove a comment.' } });
  assert.equal((await t.send(kate, 'DELETE', `${T}/comments/${one.id}`)).status, 403);
  assert.equal((await t.ok(await t.send(dev, 'PATCH', `${T}/comments/${one.id}`, { body: 'Tables first, then pages?' }))).body, 'Tables first, then pages?');
  await t.ok(await t.send(kate, 'DELETE', `${T}/comments/${two.id}`));
  assert.deepEqual((await list()).map((c) => c.id), [one.id]);
  assert.equal((await t.send(dev, 'PATCH', `${T}/comments/${two.id}`, { resolved: true })).status, 404, 'a removed comment');
  assert.deepEqual(await t.json(await t.send(dev, 'POST', `${T}/comments`, { kind: 'tasks', id: 't-nothing', body: 'x' })), { status: 404, body: { error: 'There’s no such item in the Tracker.' } });
  assert.equal((await t.call(dev, `${T}/comments?kind=tasks&id=t-nothing`)).status, 404);
  assert.equal((await t.call(dev, `${T}/comments?kind=people&id=x`)).status, 400);
  assert.equal((await t.send(dev, 'POST', `${T}/comments`, { kind: 'tasks', id: task.id, body: '' })).status, 400);
});

// ---- runs and weeks -----------------------------------------------------------------------------

test('the read: the latest run, and each closed week once', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const run = (id, at, extra = {}) => t.db.pool.query(
    `INSERT INTO tracker_runs (id, ran_at, mode, note, week_key, week_summary, set_by) VALUES ($1, $2, $3, $4, $5, $6, 'agent')`,
    [id, at, extra.mode ?? 'daily', extra.note ?? null, extra.week ?? null, extra.summary ? JSON.stringify(extra.summary) : null],
  );
  await run('r-1', '2026-11-16T18:00:00Z', { mode: 'plan', week: '2026-W46', summary: { summary: 'first' } });
  await run('r-2', '2026-11-17T18:00:00Z', { week: '2026-W46', summary: { summary: 'again' } });
  await run('r-3', '2026-11-18T18:00:00Z', { note: 'Nothing new' });
  const all = await read(dev);
  assert.deepEqual([all.run.id, all.run.note, all.run.mode, all.run.ranAt], ['r-3', 'Nothing new', 'daily', '2026-11-18T18:00:00.000Z']);
  assert.deepEqual(all.weeks, [{ week: '2026-W46', summary: { summary: 'again' }, writtenAt: '2026-11-17T18:00:00.000Z' }]);
});

test('a module’s run field kept from the latest run that set it: the read takes it from that run, in the same query', async () => {
  // A stand-in module's column, in this test's own database.
  await t.db.pool.query('ALTER TABLE tracker_runs ADD COLUMN IF NOT EXISTS bells jsonb');
  const bell = { name: 'bell', run: { fields: [{ name: 'bells', column: 'bells', after: 'planned', type: 'objects', max: 5, latest: true }] } };
  const store = createTrackerStore(t.db, { modules: [bell] });
  const ran = async (body) => store.addTrackerRun(parseTrackerRun({ mode: 'daily', ...body }, [bell]).value);
  assert.deepEqual((await ran({ ranAt: '2026-11-16T18:00:00Z', bells: [{ n: 1 }] })).bells, [{ n: 1 }]);
  await ran({ ranAt: '2026-11-17T18:00:00Z', bells: [{ n: 2 }] });
  assert.deepEqual((await ran({ ranAt: '2026-11-18T18:00:00Z', note: 'No bells' })).bells, [], 'none set on this run');
  t.queries.reset();
  const all = await store.getTracker();
  const counted = t.queries.count;
  assert.deepEqual([all.run.note, all.run.bells], ['No bells', [{ n: 2 }]], 'those of the latest run that set some');
  t.queries.reset();
  const plain = await createTrackerStore(t.db, { modules: [] }).getTracker();
  assert.equal(counted, t.queries.count, 'no query more for it');
  assert.equal('bells' in plain.run, false, 'without the module, none');
  assert.throws(() => createTrackerStore(t.db, { modules: [{ run: { fields: [{ name: 'x', column: 'x; DROP TABLE tracker_runs', latest: true }] } }] }), /lower-case letters and _/);
});

// ---- the agent's key and calls ------------------------------------------------------------------

test('the agent’s key: made by an admin and answered once, its hash kept; a new one revokes the old; revoked, nothing works', async () => {
  const boss = await t.person('Ada Admin', 'admin');
  const kate = await t.person('Kate Client', 'client');
  assert.deepEqual(await t.ok(await t.call(boss, `${T}/agent-key`)), { key: null });
  assert.deepEqual(await t.json(await t.send(boss, 'DELETE', `${T}/agent-key`)), { status: 404, body: { error: 'There’s no live agent key.' } });
  // Anyone who reads the plan reads whether the weekday agent has a key here (the pages say "isn't set up" without one), never the key.
  assert.equal((await read(kate)).agentKey, false);

  const first = await t.ok(await t.send(boss, 'POST', `${T}/agent-key`), 201);
  assert.match(first.key, /^pmt_[0-9a-f]{64}$/);
  assert.deepEqual([first.last4, first.createdBy, first.lastUsedAt], [first.key.slice(-4), { id: boss.id, name: 'Ada Admin' }, null]);
  const { rows } = await t.db.pool.query('SELECT key_hash FROM tracker_agent_keys');
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].key_hash, first.key, 'only its hash is kept');
  assert.equal(JSON.stringify(await t.ok(await t.call(boss, `${T}/agent-key`))).includes(first.key), false, 'never answered again');
  assert.equal(JSON.stringify(await read(boss)).includes(first.key), false);
  assert.equal((await read(kate)).agentKey, true);

  assert.equal((await t.call(t.agent(first.key), `${A}/tracker`)).status, 200);
  const shown = await t.ok(await t.call(boss, `${T}/agent-key`));
  assert.equal(shown.key.last4, first.last4);
  assert.match(shown.key.lastUsedAt, /^\d{4}-/, 'its use stamped');

  const second = await t.ok(await t.send(boss, 'POST', `${T}/agent-key`), 201);
  assert.deepEqual(await t.json(await t.call(t.agent(first.key), `${A}/tracker`)), { status: 401, body: { error: KEY_REFUSED } }, 'the old key stops working');
  assert.equal((await t.call(t.agent(second.key), `${A}/tracker`)).status, 200);
  assert.equal((await t.db.pool.query('SELECT count(*)::int AS n FROM tracker_agent_keys WHERE revoked_at IS NULL')).rows[0].n, 1);
  assert.deepEqual(await t.ok(await t.send(boss, 'DELETE', `${T}/agent-key`)), { revoked: true });
  assert.equal((await t.call(t.agent(second.key), `${A}/tracker`)).status, 401, 'revoked');
  assert.equal((await read(kate)).agentKey, false, 'revoked, it can’t run');
});

// scripts/agent-key.js, as it runs in the Tracker's container: the key made elsewhere, its hash and
// last 4 on stdin, the live key revoked; made by no one, so the panel says it was made on the server.
test('the agent’s key made by the script from its hash alone: the live one revoked, the new one working, no one its maker; anything else on stdin refused', async () => {
  const { createHash, randomBytes } = await import('node:crypto');
  const script = (args, input) => {
    const child = promisify(execFile)(process.execPath, ['scripts/agent-key.js', ...args], { env: { ...process.env, DATABASE_URL: t.databaseUrl } });
    child.child.stdin.end(input);
    return child;
  };
  const made = () => `pmt_${randomBytes(32).toString('hex')}`;
  const sent = (key) => `${createHash('sha256').update(key).digest('hex')} ${key.slice(-4)}\n`;
  const boss = await t.person('Ada Admin', 'admin');
  const onPage = await t.ok(await t.send(boss, 'POST', `${T}/agent-key`), 201);

  const key = made();
  const { stdout } = await script([], sent(key));
  assert.equal(stdout, `The agent’s key is the one ending in ${key.slice(-4)}; any key before it is revoked.\n`);
  assert.deepEqual(await t.json(await t.call(t.agent(onPage.key), `${A}/tracker`)), { status: 401, body: { error: KEY_REFUSED } }, 'the page’s key is revoked');
  assert.equal((await t.call(t.agent(key), `${A}/tracker`)).status, 200, 'the key whose hash was sent works');
  const shown = (await t.ok(await t.call(boss, `${T}/agent-key`))).key;
  assert.deepEqual([shown.last4, shown.createdBy], [key.slice(-4), null], 'made by no one: the panel says on the server');
  const { rows } = await t.db.pool.query('SELECT key_hash, revoked_by FROM tracker_agent_keys ORDER BY created_at');
  assert.deepEqual(rows.map((r) => r.revoked_by), [null, null], 'the page’s key revoked by no one');
  assert.ok(!JSON.stringify(rows).includes(key), 'only its hash is kept');

  const next = made();
  await script([], sent(next));
  assert.equal((await t.call(t.agent(key), `${A}/tracker`)).status, 401, 'run again, the last one is revoked');
  assert.equal((await t.call(t.agent(next), `${A}/tracker`)).status, 200);

  for (const input of ['', 'pmt_not-a-hash abcd', `${'A'.repeat(64)} abcd`, `${'a'.repeat(64)} abc`, `${'a'.repeat(64)}`, next]) {
    await assert.rejects(script([], input), (err) => err.code === 1 && /^usage: node scripts\/agent-key\.js/.test(err.stderr), JSON.stringify(input));
  }
  await assert.rejects(script(['--nonsense'], sent(made())), (err) => err.code === 1 && /^usage:/.test(err.stderr));
  assert.equal((await t.call(t.agent(next), `${A}/tracker`)).status, 200, 'a refused run changes nothing');

  assert.equal((await script(['--revoke'], '')).stdout, 'Revoked the live agent key.\n');
  assert.equal((await t.call(t.agent(next), `${A}/tracker`)).status, 401, 'revoked');
  assert.equal((await script(['--revoke'], '')).stdout, 'There was no live agent key.\n');
  const noDb = promisify(execFile)(process.execPath, ['scripts/agent-key.js', '--revoke'], { env: { ...process.env, DATABASE_URL: '' } });
  await assert.rejects(noDb, (err) => err.code === 1 && /DATABASE_URL is missing/.test(err.stderr));
});

test('the key opens only the agent’s calls: no session, so every other call is a 401; a missing or wrong key is a 401 in words', async () => {
  const boss = await t.person('Ada Admin', 'admin');
  const { key } = await t.ok(await t.send(boss, 'POST', `${T}/agent-key`), 201);
  for (const path of [T, '/api/project', `${T}/agent-key`]) {
    assert.equal((await t.call(t.agent(key), path)).status, 401, path);
  }
  assert.equal((await t.ok(await t.call(t.agent(key), '/api/me'))).person, null, 'the key is no one');
  for (const who of [null, t.agent(`pmt_${'0'.repeat(64)}`), t.agent('not-a-key'), boss]) {
    assert.deepEqual(await t.json(await t.call(who, `${A}/tracker`)), { status: 401, body: { error: KEY_REFUSED } }, String(who?.key ?? who?.name));
  }
});

test('the agent reads what people read, adds proposals by ids of its own, and never changes what a person set', async () => {
  const boss = await t.person('Ada Admin', 'admin');
  const { key } = await t.ok(await t.send(boss, 'POST', `${T}/agent-key`), 201);
  const bot = t.agent(key);
  const mine = await t.ok(await t.send(boss, 'POST', `${T}/tasks`, { title: 'Ada’s own' }), 201);
  assert.deepEqual(await t.ok(await t.call(bot, `${A}/tracker`)), await read(boss), 'one read for both');

  const proposal = await t.ok(await t.send(bot, 'POST', `${A}/tasks`, { id: 't-ask-client', title: 'Ask the client about the cleanup', status: 'todo', src: 'Weekly meeting, 16 Nov' }), 201);
  assert.deepEqual([proposal.id, proposal.setBy, proposal.proposed, proposal.createdBy, proposal.updatedBy], ['t-ask-client', 'agent', true, null, null]);
  const extra = await t.ok(await t.send(bot, 'POST', `${A}/tasks`, { id: 't-x-ui-12', title: 'Merged #12', status: 'done', extra: true, url: 'https://github.com/example-org/meridian-app/pull/12' }), 201);
  assert.equal(extra.proposed, false, 'extra done work isn’t a proposal');
  const made = await t.ok(await t.send(bot, 'POST', `${A}/dates`, { kind: 'milestone', title: 'Brand assets in', target: '2026-12-01' }), 201);
  assert.match(made.id, /^m-[0-9a-f]{12}$/, 'no id named: one is made');
  assert.equal(made.proposed, true);
  assert.deepEqual(await t.json(await t.send(bot, 'POST', `${A}/tasks`, { id: 't-ask-client', title: 'Again' })), { status: 409, body: { error: 'An item with that id is already in the Tracker.' } });

  const moved = await t.ok(await t.send(bot, 'PATCH', `${A}/tasks/${proposal.id}`, { ifVersion: 1, status: 'doing' }));
  assert.deepEqual([moved.status, moved.version, moved.setBy], ['doing', 2, 'agent']);
  assert.deepEqual(await t.json(await t.send(bot, 'PATCH', `${A}/tasks/${mine.id}`, { ifVersion: 1, status: 'done' })), { status: 409, body: { error: 'A person set this; the agent leaves it.' } });
  const accepted = await t.ok(await t.send(boss, 'PATCH', `${T}/tasks/${proposal.id}`, { ifVersion: 2, proposed: false }));
  assert.equal(accepted.setBy, 'person');
  assert.equal((await t.send(bot, 'PATCH', `${A}/tasks/${proposal.id}`, { ifVersion: 3, status: 'done' })).status, 409, 'once a person has set it, the agent leaves it');
  assert.equal((await t.send(bot, 'PATCH', `${A}/tasks/${extra.id}`, { status: 'done' })).status, 400, 'a version, as anyone');
  assert.equal((await t.send(bot, 'DELETE', `${A}/tasks/${extra.id}`)).status, 404, 'the agent removes nothing: no such call');
  assert.equal((await t.send(bot, 'POST', `${A}/tasks`, { title: 'From anywhere' }, { origin: 'https://evil.example' })).status, 201, 'the agent’s calls carry no cookie, so no Origin is asked');
});

test('the agent’s runs and its daily copy, in the export’s shape', async () => {
  const boss = await t.person('Ada Admin', 'admin');
  const { key } = await t.ok(await t.send(boss, 'POST', `${T}/agent-key`), 201);
  const bot = t.agent(key);
  await t.ok(await t.send(boss, 'POST', `${T}/dates`, { kind: 'milestone', title: 'Birch demo', target: '2026-11-20' }), 201);
  await t.ok(await t.send(boss, 'POST', `${T}/dates`, { kind: 'milestone', title: 'Internal beta', target: '2027-01-01', until: '2027-01-08' }), 201);
  const run = await t.ok(await t.send(bot, 'POST', `${A}/runs`, { mode: 'daily', ranAt: '2026-11-18T12:12:07Z', note: 'Nothing new', lastPrCheck: '2026-11-18T12:12:07Z' }), 201);
  assert.deepEqual([run.mode, run.note, run.ranAt, run.lastPrCheck], ['daily', 'Nothing new', '2026-11-18T12:12:07.000Z', '2026-11-18T12:12:07.000Z']);
  assert.equal((await t.send(bot, 'POST', `${A}/runs`, { mode: 'weekly' })).status, 400);
  assert.equal((await read(boss)).run.note, 'Nothing new');

  const copy = await t.ok(await t.call(bot, `${A}/export`));
  assert.deepEqual(Object.keys(copy).sort(), ['collections', 'mode', 'takenAt']);
  assert.deepEqual(Object.keys(copy.collections), ['goals', 'tasks', 'milestones', 'people', 'weeks', 'meta']);
  for (const list of Object.values(copy.collections)) for (const doc of list) assert.deepEqual(Object.keys(doc).sort(), ['data', 'id', 'updatedAt', 'version']);
  assert.deepEqual(copy.collections.milestones.map((m) => [m.data.title, m.data.date, m.data.kind, m.data.until ?? null]), [['Birch demo', '2026-11-20', 'target', null], ['Internal beta', '2027-01-01', 'target', '2027-01-08']]);
  assert.deepEqual(copy.collections.meta.map((m) => [m.id, m.data.note]), [['agent', 'Nothing new']]);
  assert.deepEqual(copy.collections.people.map((p) => p.data.name), ['Ada Admin']);
  assert.equal(JSON.stringify(copy).includes(key), false);
});

// ---- the import of an export -------------------------------------------------------------------

const EXPORT = new URL('../fixtures/export-sample.json', import.meta.url);
const exportOf = async () => JSON.parse(await readFile(EXPORT, 'utf8'));

test('the import: an invented daily export, its counts and a sample of its fields, all or nothing, refused over data unless replace', async () => {
  const ari = await t.person('Ari', 'admin');
  const noor = await t.person('Noor', 'client');
  const dev = await t.person('Dev Lee', 'team');
  const body = { ...(await exportOf()), people: { ari: ari.id, noor: noor.id } };
  assert.deepEqual(await t.json(await t.send(dev, 'POST', `${T}/import`, body)), { status: 403, body: { error: NOT_ALLOWED } }, 'the team doesn’t import');

  const done = await t.ok(await t.send(ari, 'POST', `${T}/import`, body), 201);
  assert.deepEqual(done.imported, { goals: 3, tasks: 23, dates: 1, runs: 1 }, 'a collection only a module reads is left');
  const owners = done.leftEmpty.filter((l) => l.field === 'owner');
  assert.ok(owners.some((l) => l.id === 't-noor-review' && l.value === 'noor' && l.why === 'not one of the team'));
  assert.ok(owners.some((l) => l.value === 'sam' && l.why === 'not in the people map'));
  assert.equal(owners.some((l) => l.value === 'ari'), false);

  const all = await read(ari);
  const task = all.tasks.find((x) => x.id === 't-write-home-copy');
  assert.deepEqual(
    [task.title, task.goal, task.owner, task.status, task.week, task.start, task.end, task.version, task.setBy, task.createdAt, task.createdBy, task.assignedBy],
    ['Write the home page copy', 'g-site', ari.id, 'done', '2026-W47', '2026-11-16', '2026-11-17', 1, 'person', '2026-11-17T17:00:00.000Z', null, null],
    'who and when kept; Claude is no one',
  );
  assert.equal(all.tasks.find((x) => x.id === 't-noor-review').owner, null, 'an owner not on the team left empty');
  assert.deepEqual(all.tasks.find((x) => x.id === 't-move-images').waitsOn, ['t-sam-resize'], 'an older single waitsOn becomes a list');
  assert.equal(all.dates.some((d) => d.id === 'p-send-sample-pages'), false, 'nor an item of it');
  const milestone = all.dates.find((d) => d.id === 'm-partner-demo');
  assert.deepEqual([milestone.kind, milestone.target, milestone.goal], ['milestone', '2026-11-20', 'g-demo'], 'a milestone with no kind is the plan’s target');
  assert.equal(all.goals.find((g) => g.id === 'g-site').name, 'The new website');
  assert.deepEqual([all.run.mode, all.run.ranAt, all.run.readNotes.length > 0, all.run.lastPrCheck], ['daily', '2026-11-17T18:05:00.000Z', true, '2026-11-18T12:12:07.000Z']);
  assert.equal(all.tasks.filter((x) => x.removed).length, (await exportOf()).collections.tasks.filter((x) => x.data.removed).length, 'removed kept');

  assert.deepEqual(await t.json(await t.send(ari, 'POST', `${T}/import`, body)), { status: 409, body: { error: 'The Tracker holds data already. Send replace: true to replace all of it with this export.' } });
  await t.ok(await t.send(ari, 'POST', `${T}/comments`, { kind: 'tasks', id: 't-noor-review', body: 'x' }), 201);
  const again = await t.ok(await t.send(ari, 'POST', `${T}/import`, { ...body, replace: true }), 201);
  assert.deepEqual(again.imported.tasks, 23);
  assert.equal((await t.db.pool.query('SELECT count(*)::int AS n FROM tracker_comments')).rows[0].n, 0, 'replaced: comments too');

  const broken = await exportOf();
  broken.collections.tasks.at(-1).data.status = 'blocked';
  const refused = await t.json(await t.send(ari, 'POST', `${T}/import`, { ...broken, people: { ari: ari.id }, replace: true }));
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /^tasks t-[a-z0-9-]+: Task's status must be one of todo, doing, qa, approved, done, decide\.$/);
  assert.equal((await read(ari)).tasks.length, 23, 'all or nothing: the earlier import stands');
  assert.deepEqual(await t.json(await t.send(ari, 'POST', `${T}/import`, { ...body, people: { ari: 'u-nobody' } })), { status: 400, body: { error: 'people.ari names no one in this Tracker.' } });
  assert.equal((await t.send(ari, 'POST', `${T}/import`, { collections: 'x' })).status, 400);
  assert.equal((await t.send(ari, 'POST', `${T}/import`, { ...body, replace: 'yes' })).status, 400);
});

test('the import takes what the export gives: a Tracker’s daily copy comes back as it went out', async () => {
  const ari = await t.person('Ari', 'admin');
  const dev = await t.person('Dev Lee', 'team');
  const { key } = await t.ok(await t.send(ari, 'POST', `${T}/agent-key`), 201);
  const goal = await t.ok(await t.send(ari, 'POST', `${T}/goals`, { name: 'The new website', color: 2 }), 201);
  const first = await t.ok(await t.send(ari, 'POST', `${T}/tasks`, { title: 'Write the copy', goal: goal.id, owner: dev.id, status: 'doing' }), 201);
  await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Lay out the page', goal: goal.id, waitsOn: [first.id], doneCheck: 'the page renders', capabilities: ['aws:example'], queue: { budget: 'none' } }), 201);
  const gone = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Dropped' }), 201);
  await t.ok(await t.send(dev, 'DELETE', `${T}/tasks/${gone.id}`));
  await t.ok(await t.send(ari, 'POST', `${T}/dates`, { kind: 'milestone', title: 'Launch', target: '2026-12-01', goal: goal.id }), 201);
  await t.ok(await t.send(t.agent(key), 'POST', `${A}/runs`, { mode: 'daily', ranAt: '2026-11-18T12:12:07Z', note: 'Nothing new' }), 201);
  const before = await read(ari);

  const copy = await t.ok(await t.call(t.agent(key), `${A}/export`));
  const people = Object.fromEntries(copy.collections.people.map((p) => [p.id, p.id]));
  const done = await t.ok(await t.send(ari, 'POST', `${T}/import`, { ...copy, people, replace: true }), 201);
  assert.deepEqual(done.imported, { goals: 1, tasks: 3, dates: 1, runs: 1 });
  assert.deepEqual(done.leftEmpty, [], 'every link came in');
  const after = await read(ari);
  for (const kind of ['goals', 'tasks', 'dates']) assert.deepEqual(after[kind], before[kind], kind);
  assert.deepEqual([after.run.mode, after.run.ranAt, after.run.note], [before.run.mode, before.run.ranAt, before.run.note]);
});

test('tracker-import.js: the same import from files, people by the host’s id or their own; refused over data unless --replace', async () => {
  const run = (args) => promisify(execFile)(process.execPath, ['scripts/tracker-import.js', ...args], { env: { ...process.env, DATABASE_URL: t.databaseUrl } });
  const ari = await t.person('Ari', 'admin', { sub: 'host-user-ari' });
  const dir = await mkdtemp(join(tmpdir(), 'tracker-import-'));
  const people = join(dir, 'people.json');
  await writeFile(people, JSON.stringify({ ari: 'host-user-ari' }));
  const file = EXPORT.pathname;

  for (const args of [[], [file], [file, '--people'], [file, '--people', people, '--force']]) {
    await assert.rejects(run(args), (err) => err.stderr.includes('usage: node scripts/tracker-import.js <export.json> --people <people.json> [--replace] [--settings <settings.json>]'), JSON.stringify(args));
  }
  const made = await run([file, '--people', people]);
  // The script imports with this copy's modules: the dates and any kind they add, as they count them.
  assert.match(made.stdout, /^Imported 3 goals, 23 tasks, \d+ dates(, \d+ [a-z]+)* and 1 runs\.\n/);
  assert.match(made.stdout, /Left empty: tasks t-noor-review's owner \(noor\): not in the people map\./);
  assert.equal((await read(ari)).tasks.find((x) => x.id === 't-write-home-copy').owner, ari.id, 'mapped by the host’s id');
  await assert.rejects(run([file, '--people', people]), (err) => err.stderr.includes('The Tracker holds data already'));
  await writeFile(people, JSON.stringify({ ari: ari.id }));
  assert.match((await run([file, '--people', people, '--replace'])).stdout, /^Imported 3 goals/);
  await writeFile(people, JSON.stringify({ ari: 'nobody' }));
  await assert.rejects(run([file, '--people', people, '--replace']), (err) => err.stderr.includes('people.ari: no one here has that id; they sign in once first.'));
});
