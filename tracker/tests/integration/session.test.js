// A session's work over real HTTP against real Postgres (docs/API.md, "A session's work"): a
// session is a person of its own role, made with its key by scripts/session-key.js; it reads the
// next ready task, takes it and finishes it with a result; what it may not do is refused in
// words; and every change to an item is kept with who made it and what it was.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { request } from 'node:http';
import { promisify } from 'node:util';
import { after, before, beforeEach, test } from 'node:test';

import { ROLE_ABILITIES } from '../../server/people.js';
import { KEY_SAYS } from '../../server/personalKeys.js';
import { TRACKER_SAYS, TRACKER_WORK_SAYS } from '../../server/tracker/model.js';
import { startTracker } from './harness.js';

const T = '/api/tracker';
const NOT_ALLOWED = 'Your role in this project doesn’t let you do that.';

let t;
before(async () => {
  t = await startTracker('session');
});
after(() => t.close());
beforeEach(() => t.reset());

const script = (args, input = '', on = t) => {
  const child = promisify(execFile)(process.execPath, ['scripts/session-key.js', ...args], { env: { ...process.env, DATABASE_URL: on.databaseUrl } });
  child.child.stdin.end(input);
  return child;
};
/** A session with a key of its own, as the script makes one (on `on`, this suite's Tracker unless given): `{ name, key }`, a caller as `t.call` takes one. */
async function session(name, on = t) {
  const { stdout } = await script(['--name', name], '', on);
  const key = /shown this once: (pmp_[0-9a-f]{64})/.exec(stdout)?.[1];
  assert.ok(key, stdout);
  return { name, key };
}
const today = () => new Date().toISOString().slice(0, 10);

test('a session’s key reads the next ready task, takes it and finishes it with a result', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const later = await t.ok(await t.send(dev, 'POST', `${T}/goals`, { name: 'Later', order: 2 }), 201);
  const first = await t.ok(await t.send(dev, 'POST', `${T}/goals`, { name: 'First', order: 1 }), 201);
  await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Of the later goal', goal: later.id, doneCheck: 'x' }), 201);
  const tables = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The tables', goal: first.id, start: '2026-11-23', doneCheck: 'npm run test:integration passes' }), 201);
  const pages = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The pages', goal: first.id, start: '2026-11-16', waitsOn: [tables.id], doneCheck: 'the browser flow passes' }), 201);

  const studio = await session('studio-1');
  const me = await t.ok(await t.call(studio, '/api/me'));
  assert.deepEqual([me.person.name, me.person.role, me.person.abilities], ['studio-1', 'session', [...ROLE_ABILITIES.session]]);

  // The next task: the first ready one in the plan's order. The pages start sooner but wait on the tables.
  const next = (await t.ok(await t.call(studio, `${T}/next`))).task;
  assert.deepEqual([next.id, next.title, next.doneCheck, next.ready], [tables.id, 'The tables', 'npm run test:integration passes', true]);

  const taken = await t.ok(await t.send(studio, 'POST', `${T}/tasks/${tables.id}/take`));
  assert.deepEqual([taken.status, taken.session, taken.updatedBy], ['doing', 'studio-1', me.person.id]);
  assert.deepEqual((await t.ok(await t.send(studio, 'POST', `${T}/tasks/${tables.id}/take`))).version, taken.version, 'taking what it has changes nothing');
  assert.equal((await t.ok(await t.call(studio, `${T}/next`))).task.title, 'Of the later goal', 'what waits on a task being done is not next');

  const done = await t.ok(await t.send(studio, 'POST', `${T}/tasks/${tables.id}/finish`, { result: ' 87 tests pass in CI ' }));
  assert.deepEqual([done.status, done.result, done.resultOn, done.doneOn, done.session], ['done', '87 tests pass in CI', today(), today(), 'studio-1']);
  assert.equal((await t.ok(await t.call(studio, `${T}/next`))).task.id, pages.id, 'finishing it readies the task that waited on it');

  // When nothing is ready, there is no next task.
  for (const task of (await t.ok(await t.call(dev, T))).tasks.filter((x) => x.status === 'todo')) await t.ok(await t.send(dev, 'DELETE', `${T}/tasks/${task.id}`));
  assert.deepEqual(await t.ok(await t.call(studio, `${T}/next`)), { task: null });

  // A session runs nothing of the project's, makes no key from a key, and a client takes nothing.
  assert.deepEqual(await t.json(await t.send(studio, 'POST', `${T}/agent-key`)), { status: 403, body: { error: NOT_ALLOWED } });
  assert.equal((await t.send(studio, 'POST', '/api/me/keys', { label: 'another' })).status, 403);
  const kate = await t.person('Kate Client', 'client');
  assert.deepEqual(await t.json(await t.call(kate, `${T}/next`)), { status: 403, body: { error: NOT_ALLOWED } });
  assert.deepEqual(await t.json(await t.send(kate, 'POST', `${T}/tasks/${pages.id}/take`)), { status: 403, body: { error: NOT_ALLOWED } });

  // No way in makes a session: the host's link, an invite and a change of role each refuse the role.
  const admin = await t.person('Ada Admin', 'admin');
  assert.equal((await t.send(admin, 'POST', '/api/people/invites', { email: 'bot@example.com', name: 'Bot', role: 'session' })).status, 400);
  assert.equal((await t.send(admin, 'PATCH', `/api/people/${dev.id}`, { role: 'session' })).status, 400);
});

test('a task without a done check is not next, cannot be taken and cannot be finished', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'No check yet' }), 201);
  const studio = await session('studio-1');
  assert.deepEqual(await t.ok(await t.call(studio, `${T}/next`)), { task: null }, 'a task with no done check is never next');
  assert.equal((await t.ok(await t.call(studio, T))).tasks[0].ready, false);
  assert.deepEqual(await t.json(await t.send(studio, 'POST', `${T}/tasks/${task.id}/take`)), { status: 409, body: { error: TRACKER_WORK_SAYS.noCheck } });

  // Given a check, it is next and taken; a person who then clears the check stops the finish.
  await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 1, doneCheck: 'make check passes' }));
  assert.equal((await t.ok(await t.call(studio, `${T}/next`))).task.id, task.id);
  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${task.id}/take`));
  await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 3, doneCheck: null }));
  assert.deepEqual(await t.json(await t.send(studio, 'POST', `${T}/tasks/${task.id}/finish`, { result: 'It works' })), { status: 409, body: { error: TRACKER_WORK_SAYS.noCheck } });
  for (const body of [{}, { result: '' }, { result: '   ' }, { result: 7 }, { result: 'x'.repeat(1001) }]) {
    assert.deepEqual(await t.json(await t.send(studio, 'POST', `${T}/tasks/${task.id}/finish`, body)), { status: 400, body: { error: TRACKER_WORK_SAYS.noResult } }, JSON.stringify(body));
  }
  assert.equal((await t.ok(await t.call(dev, T))).tasks[0].status, 'doing', 'it is still being done');

  // Given its check again, the session that has it finishes it.
  await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 4, doneCheck: 'make check passes' }));
  assert.equal((await t.ok(await t.send(studio, 'POST', `${T}/tasks/${task.id}/finish`, { result: 'It passes' }))).status, 'done');
  // Finished, it is no longer to do: finishing it again would take it again, which a reason alone gets past.
  assert.deepEqual(await t.json(await t.send(studio, 'POST', `${T}/tasks/${task.id}/finish`, { result: 'Again' })), { status: 409, body: { error: TRACKER_WORK_SAYS.notTodo, overridable: true } });
  assert.deepEqual(await t.json(await t.send(studio, 'POST', `${T}/tasks/t-nothing/finish`, { result: 'x' })), { status: 404, body: { error: 'There’s no such item in the Tracker.' } });
});

test('a task another session has cannot be taken', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const add = async (body) => t.ok(await t.send(dev, 'POST', `${T}/tasks`, { doneCheck: 'x', ...body }), 201);
  const task = await add({ title: 'The tables' });
  const [one, two] = [await session('studio-1'), await session('studio-2')];

  // Two ask at once: one has it, the other is told who does.
  const answers = await Promise.all([one, two].map(async (s) => t.json(await t.send(s, 'POST', `${T}/tasks/${task.id}/take`))));
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
  const [won, lost] = answers[0].status === 200 ? [one, two] : [two, one];
  assert.deepEqual(answers.find((a) => a.status === 409).body, { error: `${won.name} has it.`, overridable: true });
  assert.deepEqual(await t.json(await t.send(lost, 'POST', `${T}/tasks/${task.id}/finish`, { result: 'Mine' })), { status: 409, body: { error: `${won.name} has it.`, overridable: true } });

  // What a person is doing, what is done, proposed or removed, and what waits on an open task: each refused in words,
  // saying when a reason (`because`) would get past it.
  const refused = async (id, error, status = 409, overridable = false) =>
    assert.deepEqual(await t.json(await t.send(one, 'POST', `${T}/tasks/${id}/take`)), { status, body: { error, ...(overridable ? { overridable } : {}) } });
  await refused((await add({ title: 'A person’s', status: 'doing' })).id, TRACKER_WORK_SAYS.someoneHas, 409, true);
  await refused((await add({ title: 'Done', status: 'done' })).id, TRACKER_WORK_SAYS.notTodo, 409, true);
  await refused((await add({ title: 'To decide', status: 'decide' })).id, TRACKER_WORK_SAYS.notTodo, 409, true);
  const waiting = await add({ title: 'The pages', waitsOn: [task.id] });
  await refused(waiting.id, 'It waits on: The tables.', 409, true);
  await refused((await add({ title: 'Proposed', proposed: true })).id, TRACKER_WORK_SAYS.proposed);
  const gone = await add({ title: 'Removed' });
  await t.ok(await t.send(dev, 'DELETE', `${T}/tasks/${gone.id}`));
  await refused(gone.id, 'It’s removed already: restore it first.');
  await refused('t-nothing', 'There’s no such item in the Tracker.', 404);
  assert.deepEqual(await t.json(await t.send(one, 'POST', `${T}/tasks/${gone.id}/finish`, { result: 'x' })), { status: 409, body: { error: 'It’s removed already: restore it first.' } });

  // The same name asked for again is the same session with one more key; five live keys is the most.
  const again = await session('studio-1');
  assert.equal((await t.ok(await t.call(again, '/api/me'))).person.id, (await t.ok(await t.call(one, '/api/me'))).person.id);
  await assert.rejects(script([]), (err) => err.stderr.includes('usage: node scripts/session-key.js'));
  await assert.rejects(script(['--name', 'studio-3'], 'not a hash'), (err) => err.stderr.includes('usage: node scripts/session-key.js'));
  const sent = await script(['--name', 'studio-3'], `${'ab'.repeat(32)} wxyz\n`);
  assert.equal(sent.stdout, 'Made the session studio-3; its new key ends in wxyz.\n', 'a key hashed elsewhere is never printed');
});

test('a change to a task is kept with who made it and what it was', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The tables', doneCheck: 'make check passes' }), 201);
  const studio = await session('studio-1');
  const sid = (await t.ok(await t.call(studio, '/api/me'))).person.id;
  await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${task.id}`, { ifVersion: 1, title: 'The tables, all of them', note: 'Start here', doneCheck: 'make check passes' }));
  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${task.id}/take`));
  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${task.id}/finish`, { result: 'It passes' }));
  await t.ok(await t.send(dev, 'DELETE', `${T}/tasks/${task.id}`, { note: 'Twice in the plan' }));
  await t.ok(await t.send(dev, 'POST', `${T}/tasks/${task.id}/restore`));

  const { changes } = await t.ok(await t.call(studio, `${T}/changes?kind=tasks&id=${task.id}`));
  assert.deepEqual(
    changes.map((c) => [c.version, c.by, c.byName, c.setBy, c.before, c.as, c.reason, c.overrode]),
    [
      [2, dev.id, 'Dev Lee', 'person', { title: 'The tables', note: null }, null, null, null],
      [3, sid, 'studio-1', 'person', { status: 'todo', session: null, owner: null }, null, null, null],
      [4, sid, 'studio-1', 'person', { status: 'doing', result: null, resultOn: null, doneOn: null }, null, null, null],
      [5, dev.id, 'Dev Lee', 'person', { removed: false, removedNote: null }, null, null, null],
      [6, dev.id, 'Dev Lee', 'person', { removed: true, removedNote: 'Twice in the plan' }, null, null, null],
    ],
    'only what changed, as it was before; a field sent unchanged is not a change',
  );
  for (const c of changes) assert.match(c.at, /^\d{4}-\d\d-\d\dT/);

  // A client reads an ordinary task's, this one with its done check included (a plan's deliverables
  // carry one too); a queue item's (its queue names its id) are no client's (a
  // client does not see the engineering queue), as an item that isn't there has none; the item
  // must be named.
  const kate = await t.person('Kate Client', 'client');
  assert.equal((await t.ok(await t.call(kate, `${T}/changes?kind=tasks&id=${task.id}`))).changes.length, 5);
  const queued = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'pm-1: the pages', doneCheck: 'make check passes', queue: { id: 'pm-1' } }), 201);
  await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${queued.id}`, { ifVersion: 1, title: 'pm-1: the pages, all of them' }));
  assert.equal((await t.ok(await t.call(studio, `${T}/changes?kind=tasks&id=${queued.id}`))).changes.length, 1);
  assert.deepEqual(await t.json(await t.call(kate, `${T}/changes?kind=tasks&id=${queued.id}`)), { status: 404, body: { error: 'There’s no such item in the Tracker.' } });
  assert.deepEqual(await t.json(await t.call(kate, `${T}/changes?kind=tasks&id=t-nothing`)), { status: 404, body: { error: 'There’s no such item in the Tracker.' } });
  assert.equal((await t.call(kate, `${T}/changes?kind=people&id=x`)).status, 400);
  assert.equal((await t.call(kate, `${T}/changes?kind=tasks`)).status, 400);
});

test('a session that takes a task owns it and it is in progress', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The tables', owner: dev.id, doneCheck: 'the tests pass' }), 201);
  assert.equal(task.owner, dev.id);
  const studio = await session('studio-1');
  const me = (await t.ok(await t.call(studio, '/api/me'))).person;

  const taken = await t.ok(await t.send(studio, 'POST', `${T}/tasks/${task.id}/take`));
  assert.deepEqual([taken.status, taken.owner, taken.session], ['doing', me.id, 'studio-1']);
  // The page names its owner as it names anyone's.
  const read = await t.ok(await t.call(dev, T));
  assert.equal(read.tasks.find((x) => x.id === task.id).owner, me.id);
  assert.equal(read.names[me.id], 'studio-1');
  // What it was before is kept: the owner it took the task from.
  const { changes } = await t.ok(await t.call(dev, `${T}/changes?kind=tasks&id=${task.id}`));
  assert.deepEqual([changes.at(-1).by, changes.at(-1).before.owner, changes.at(-1).before.status], [me.id, dev.id, 'todo']);
});

test('a session finishes a task as done, or leaves it ready for QA or approved', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const add = async (title) => t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title, doneCheck: 'the tests pass' }), 201);
  const studio = await session('studio-1');
  const me = (await t.ok(await t.call(studio, '/api/me'))).person;

  // Finished with nothing more said, it is done, today, by the session.
  const tables = await add('The tables');
  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${tables.id}/take`));
  const done = await t.ok(await t.send(studio, 'POST', `${T}/tasks/${tables.id}/finish`, { result: '87 tests pass' }));
  assert.deepEqual([done.status, done.doneOn, done.result, done.resultOn, done.updatedBy], ['done', today(), '87 tests pass', today(), me.id]);

  // A project with a QA step leaves it ready for QA, and the session itself then approves it and marks it done.
  const pages = await add('The pages');
  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${pages.id}/take`));
  const built = await t.ok(await t.send(studio, 'POST', `${T}/tasks/${pages.id}/finish`, { result: 'the flow passes', status: 'qa' }));
  assert.deepEqual([built.status, built.doneOn], ['qa', null]);
  const approved = await t.ok(await t.send(studio, 'PATCH', `${T}/tasks/${pages.id}`, { status: 'approved', ifVersion: built.version }));
  const closed = await t.ok(await t.send(studio, 'PATCH', `${T}/tasks/${pages.id}`, { status: 'done', doneOn: today(), ifVersion: approved.version }));
  assert.deepEqual([approved.status, closed.status, closed.doneOn, closed.result], ['approved', 'done', today(), 'the flow passes']);
  // Who approved it and who marked it done stay in its changes.
  const { changes } = await t.ok(await t.call(dev, `${T}/changes?kind=tasks&id=${pages.id}`));
  assert.deepEqual(changes.slice(-2).map((c) => [c.by, c.before.status]), [[me.id, 'qa'], [me.id, 'approved']]);

  // It adds a task that is done already, and finishes one as approved; a person does the same.
  assert.equal((await t.ok(await t.send(studio, 'POST', `${T}/tasks`, { title: 'Done before it was written down', status: 'done' }), 201)).status, 'done');
  const keys = await add('The keys');
  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${keys.id}/take`));
  assert.equal((await t.ok(await t.send(studio, 'POST', `${T}/tasks/${keys.id}/finish`, { result: 'they turn', status: 'approved' }))).status, 'approved');
  assert.equal((await t.ok(await t.send(dev, 'PATCH', `${T}/tasks/${keys.id}`, { status: 'done', ifVersion: (await t.ok(await t.call(dev, T))).tasks.find((x) => x.id === keys.id).version }))).status, 'done');

  // A finish is finished: no other status goes with it.
  const roles = await add('The roles');
  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${roles.id}/take`));
  assert.deepEqual(await t.json(await t.send(studio, 'POST', `${T}/tasks/${roles.id}/finish`, { result: 'x', status: 'todo' })), { status: 400, body: { error: TRACKER_WORK_SAYS.notFinished } });
});

test('a task stops waiting once the one it waits on is ready for QA', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const tables = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The tables', doneCheck: 'the tests pass' }), 201);
  const pages = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The pages', waitsOn: [tables.id], doneCheck: 'the flow passes' }), 201);
  const studio = await session('studio-1');
  const ready = async () => Object.fromEntries((await t.ok(await t.call(dev, T))).tasks.map((x) => [x.title, x.ready]));

  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${tables.id}/take`));
  assert.deepEqual(await ready(), { 'The tables': false, 'The pages': false });
  assert.deepEqual(await t.json(await t.send(studio, 'POST', `${T}/tasks/${pages.id}/take`)), { status: 409, body: { error: TRACKER_WORK_SAYS.waits(['The tables']), overridable: true } });

  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${tables.id}/finish`, { result: 'they pass' }));
  assert.deepEqual(await ready(), { 'The tables': false, 'The pages': true });
  assert.equal((await t.ok(await t.send(studio, 'POST', `${T}/tasks/${pages.id}/take`))).status, 'doing');
});

test('a session’s key sent over plain http is refused', async () => {
  const dev = await t.person('Dev Lee', 'team');
  await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'The tables', doneCheck: 'the tests pass' }), 201);
  const studio = await session('studio-1');
  const over = (proto) => ({ headers: { 'X-Forwarded-Proto': proto } });
  const refused = { status: 403, body: { error: KEY_SAYS.plainHttp } };

  // What the proxy in front says decides: plain http is refused, reading and writing alike.
  assert.deepEqual(await t.json(await t.call(studio, `${T}/next`, over('http'))), refused);
  assert.deepEqual(await t.json(await t.call(studio, '/api/me', over('http'))), refused);
  assert.deepEqual(await t.json(await t.call(studio, `${T}/tasks`, { method: 'POST', body: JSON.stringify({ title: 'Another' }), ...over('http') })), refused);
  assert.equal((await t.ok(await t.call(dev, T))).tasks.length, 1, 'nothing was written');
  // Over https it works, and so does a call from the Tracker's own machine with no proxy.
  assert.equal((await t.ok(await t.call(studio, `${T}/next`, over('https')))).task.title, 'The tables');
  assert.equal((await t.ok(await t.call(studio, `${T}/next`))).task.title, 'The tables');
  // A person's own key by address is not held to this (the owner, 2026-11-20).
  const made = await t.ok(await t.send(dev, 'POST', '/api/me/keys', { label: 'laptop' }), 201);
  assert.equal((await t.ok(await t.call({ key: made.key }, `${T}/next`, over('http')))).task.title, 'The tables');
});

/** A call with `key` that names `host` in its `Host` header, as a caller who reached the Tracker at that address sends it (fetch sends its own). */
function callNaming(on, host, key, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, on.base), { headers: { Host: host, Authorization: `Bearer ${key}`, ...headers } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('on a Tracker this machine alone reaches (LOCAL_ONLY), a session’s key and an agent’s are taken over plain http when the call names this machine, and refused, saying why, when it names another', async () => {
  // As the repository's compose.yml runs one: its port bound to 127.0.0.1, this machine's calls come from the
  // container network's gateway, which looks to the Tracker like any address but loopback, and name localhost.
  const local = await startTracker('session_local', { localOnly: true });
  try {
    const ada = await local.person('Ada Admin', 'admin');
    await local.ok(await local.send(ada, 'POST', `${T}/tasks`, { title: 'The tables', doneCheck: 'the tests pass' }), 201);
    const studio = await session('studio-local', local);
    const { key: agentKey } = await local.ok(await local.send(ada, 'POST', '/api/agents', { name: 'Builder', scope: 'work' }), 201);
    const plain = { 'X-Forwarded-Proto': 'http' };
    // The pages are told, so Agents says how a program connects here.
    assert.equal((await local.ok(await local.call(null, '/api/me'))).localOnly, true);
    for (const host of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000', 'localhost']) {
      assert.equal((await callNaming(local, host, studio.key, `${T}/next`, plain)).body.task?.title, 'The tables', host);
      assert.equal((await callNaming(local, host, agentKey, T, plain)).status, 200, host);
    }
    // Writing too (fetch names 127.0.0.1 and the port).
    await local.ok(await local.call(studio, `${T}/tasks`, { method: 'POST', body: JSON.stringify({ title: 'Another' }), headers: plain }), 201);
    // A call naming any other address came, or could have come, across the network: refused, in words that say so.
    for (const host of ['192.0.2.10:3000', '192.0.2.10', 'made-up.example']) {
      assert.deepEqual(await callNaming(local, host, studio.key, `${T}/next`, plain), { status: 403, body: { error: `${KEY_SAYS.plainHttp} ${KEY_SAYS.notThisMachine}` } }, host);
      assert.deepEqual(await callNaming(local, host, agentKey, T, plain), { status: 403, body: { error: `${KEY_SAYS.agentPlainHttp} ${KEY_SAYS.notThisMachine}` } }, host);
    }
    // Over https, as a proxy in front says, what it names doesn't matter, as on any Tracker; nor from loopback with no proxy.
    assert.equal((await callNaming(local, '192.0.2.10:3000', studio.key, `${T}/next`, { 'X-Forwarded-Proto': 'https' })).status, 200);
    assert.equal((await callNaming(local, '192.0.2.10:3000', agentKey, T, { 'X-Forwarded-Proto': 'https' })).status, 200);
    assert.equal((await callNaming(local, '192.0.2.10:3000', studio.key, `${T}/next`)).status, 200);
    assert.equal((await local.ok(await local.call(ada, T))).tasks.length, 2);
  } finally {
    await local.close();
  }
  // This suite's Tracker, run without it, refuses them whatever they name, in its own words.
  const studio = await session('studio-2');
  assert.deepEqual(await callNaming(t, 'localhost:3000', studio.key, `${T}/next`, { 'X-Forwarded-Proto': 'http' }), { status: 403, body: { error: KEY_SAYS.plainHttp } });
});


// ---- Agents work the plan as people do,
// every change with its reason: a reason takes what waits or needs a decision, done takes what
// it finishes, a status changes with why, a done check changes with why, and agents sharing a key
// name themselves. What protects the record still refuses.

const changesOf = async (who, id) => (await t.ok(await t.call(who, `${T}/changes?kind=tasks&id=${id}`))).changes;
/** A call made with `who`'s key by the agent `as` working under it (`X-Tracker-As`). */
const sendAs = (who, as, method, path, body) => t.call(who, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers: { 'X-Tracker-As': as } });

test('a reason takes a task that waits, needs a decision or someone else has, and is kept with what it got past', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const add = async (body) => t.ok(await t.send(dev, 'POST', `${T}/tasks`, { doneCheck: 'the tests pass', ...body }), 201);
  const design = await add({ title: 'The design' });
  const listings = await add({ title: 'Listings', status: 'decide', waitsOn: [design.id] });
  const studio = await session('studio-1');
  const sid = (await t.ok(await t.call(studio, '/api/me'))).person.id;
  const take = (id, body) => t.send(studio, 'POST', `${T}/tasks/${id}/take`, body);

  // Without a reason it is refused, saying one would do; a reason that is no reason is refused.
  assert.deepEqual(await t.json(await take(listings.id)), { status: 409, body: { error: TRACKER_WORK_SAYS.notTodo, overridable: true } });
  for (const because of ['', '   ', 7, 'x'.repeat(1001)]) {
    assert.deepEqual(await t.json(await take(listings.id, { because })), { status: 400, body: { error: TRACKER_WORK_SAYS.because } }, JSON.stringify(because));
  }

  // With one, it is taken. Its waits stay listed, and the take is kept with the reason and with what it got past.
  const because = 'The owner decided to build ahead of the design (2026-11-30).';
  const taken = await t.ok(await take(listings.id, { because }));
  assert.deepEqual([taken.status, taken.session, taken.owner, taken.waitsOn], ['doing', 'studio-1', sid, [design.id]]);
  const kept = (await changesOf(dev, listings.id)).at(-1);
  assert.deepEqual(
    [kept.by, kept.byName, kept.as, kept.reason, kept.overrode, kept.before],
    [sid, 'studio-1', null, because, 'Only a task that is to do can be taken. It waits on: The design.', { status: 'decide', session: null, owner: null }],
  );
  assert.equal((await t.ok(await take(listings.id, { because: 'again' }))).version, taken.version, 'taking what it has changes nothing');
  assert.equal((await changesOf(dev, listings.id)).length, 1, 'and keeps nothing');

  // Another session's, and a person's: taken over with a reason, which says whose it was.
  const other = await session('studio-2');
  const theirs = await add({ title: 'Theirs' });
  await t.ok(await t.send(other, 'POST', `${T}/tasks/${theirs.id}/take`));
  assert.deepEqual(await t.json(await take(theirs.id)), { status: 409, body: { error: 'studio-2 has it.', overridable: true } });
  const over = await t.ok(await take(theirs.id, { because: 'studio-2 stopped at 14:00; its branch is picked up here' }));
  assert.deepEqual([over.session, over.owner], ['studio-1', sid]);
  assert.equal((await changesOf(dev, theirs.id)).at(-1).overrode, 'studio-2 has it.');
  const persons = await add({ title: 'A person’s', status: 'doing' });
  assert.equal((await t.ok(await take(persons.id, { because: 'Dev asked for it' }))).session, 'studio-1');
  assert.equal((await changesOf(dev, persons.id)).at(-1).overrode, TRACKER_WORK_SAYS.someoneHas);
  // One that is ready needs no reason; one given is kept, with nothing got past.
  const plain = await add({ title: 'Plain' });
  await t.ok(await take(plain.id, { because: 'Next in the plan' }));
  assert.deepEqual([(await changesOf(dev, plain.id)).at(-1).reason, (await changesOf(dev, plain.id)).at(-1).overrode], ['Next in the plan', null]);

  // Nothing gets past a task that is proposed, has no done check, is removed, or isn't there.
  const proposed = await add({ title: 'Proposed', proposed: true });
  assert.deepEqual(await t.json(await take(proposed.id, { because: 'x' })), { status: 409, body: { error: TRACKER_WORK_SAYS.proposed } });
  const unchecked = await add({ title: 'Unchecked', doneCheck: null, status: 'decide' });
  assert.deepEqual(await t.json(await take(unchecked.id)), { status: 409, body: { error: TRACKER_WORK_SAYS.notTodo } }, 'a reason would not do, so it does not say so');
  assert.deepEqual(await t.json(await take(unchecked.id, { because: 'x' })), { status: 409, body: { error: TRACKER_WORK_SAYS.noCheck } });
  const gone = await add({ title: 'Removed' });
  await t.ok(await t.send(dev, 'DELETE', `${T}/tasks/${gone.id}`));
  assert.deepEqual(await t.json(await take(gone.id, { because: 'x' })), { status: 409, body: { error: TRACKER_SAYS.removed } });
  assert.deepEqual(await t.json(await take('t-nothing', { because: 'x' })), { status: 404, body: { error: TRACKER_SAYS.gone } });
  const tasks = Object.fromEntries((await t.ok(await t.call(dev, T))).tasks.map((x) => [x.title, x.status]));
  assert.deepEqual([tasks.Proposed, tasks.Unchecked, tasks.Removed], ['todo', 'decide', 'todo'], 'none of them changed');

  // A client takes nothing, reason or not.
  const kate = await t.person('Kate Client', 'client');
  assert.equal((await t.send(kate, 'POST', `${T}/tasks/${plain.id}/take`, { because: 'x' })).status, 403);
});

test('done takes a task the caller doesn’t hold, and still never finishes one without a result or a done check', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const add = async (body) => t.ok(await t.send(dev, 'POST', `${T}/tasks`, { doneCheck: 'the tests pass', ...body }), 201);
  const studio = await session('studio-1');
  const sid = (await t.ok(await t.call(studio, '/api/me'))).person.id;
  const finish = (id, body) => t.send(studio, 'POST', `${T}/tasks/${id}/finish`, body);

  // Never taken, it is taken and finished at once: two changes, the take's and the finish's.
  const tables = await add({ title: 'The tables' });
  const done = await t.ok(await finish(tables.id, { result: '87 tests pass' }));
  assert.deepEqual([done.status, done.session, done.owner, done.result, done.resultOn, done.doneOn], ['done', 'studio-1', sid, '87 tests pass', today(), today()]);
  assert.deepEqual(
    (await changesOf(dev, tables.id)).map((c) => [c.by, c.before.status, c.reason, c.overrode]),
    [[sid, 'todo', null, null], [sid, 'doing', null, null]],
  );

  // One that needs a decision: refused, saying a reason would do; with one, taken with it and finished.
  const decided = await add({ title: 'Listings', status: 'decide' });
  assert.deepEqual(await t.json(await finish(decided.id, { result: 'It passes' })), { status: 409, body: { error: TRACKER_WORK_SAYS.notTodo, overridable: true } });
  const because = 'Built ahead of the design, on the owner’s word.';
  assert.equal((await t.ok(await finish(decided.id, { result: 'It passes', status: 'qa', because }))).status, 'qa');
  assert.deepEqual(
    (await changesOf(dev, decided.id)).map((c) => [c.before.status, c.reason, c.overrode]),
    [['decide', because, TRACKER_WORK_SAYS.notTodo], ['doing', null, null]],
    'the reason goes with the take it got past',
  );
  // Held already, a reason goes with the finish.
  const keys = await add({ title: 'The keys' });
  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${keys.id}/take`));
  await t.ok(await finish(keys.id, { result: 'They turn', because: 'Checked by hand as well' }));
  assert.equal((await changesOf(dev, keys.id)).at(-1).reason, 'Checked by hand as well');

  // Still refused: no result, before anything is taken; no done check, reason or not; a reason that is no reason.
  const untaken = await add({ title: 'Untaken' });
  for (const body of [{}, { result: '' }, { result: '  ' }, { because: 'x' }, { result: 'x'.repeat(1001) }]) {
    assert.deepEqual(await t.json(await finish(untaken.id, body)), { status: 400, body: { error: TRACKER_WORK_SAYS.noResult } }, JSON.stringify(body));
  }
  assert.deepEqual(await t.json(await finish(untaken.id, { result: 'x', status: 'todo' })), { status: 400, body: { error: TRACKER_WORK_SAYS.notFinished } });
  assert.deepEqual(await t.json(await finish(untaken.id, { result: 'x', because: '' })), { status: 400, body: { error: TRACKER_WORK_SAYS.because } });
  const bare = await add({ title: 'Bare', doneCheck: null });
  assert.deepEqual(await t.json(await finish(bare.id, { result: 'It works' })), { status: 409, body: { error: TRACKER_WORK_SAYS.noCheck } });
  assert.deepEqual(await t.json(await finish(bare.id, { result: 'It works', because: 'x' })), { status: 409, body: { error: TRACKER_WORK_SAYS.noCheck } });
  const statuses = Object.fromEntries((await t.ok(await t.call(dev, T))).tasks.map((x) => [x.title, x.status]));
  assert.deepEqual([statuses.Untaken, statuses.Bare], ['todo', 'todo'], 'a refused finish takes nothing');
});

test('a status changes with why, kept in the task’s changes; a finished status needs a done check and a result', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const studio = await session('studio-1');
  const sid = (await t.ok(await t.call(studio, '/api/me'))).person.id;
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Listings', doneCheck: 'the tests pass' }), 201);
  const status = (body, id = task.id, who = studio) => t.send(who, 'POST', `${T}/tasks/${id}/status`, body);
  const last = async () => (await changesOf(dev, task.id)).at(-1);

  // Why is required; a status is one of the six.
  for (const body of [{ status: 'decide' }, { status: 'decide', because: ' ' }]) assert.deepEqual(await t.json(await status(body)), { status: 400, body: { error: TRACKER_WORK_SAYS.noBecause } });
  for (const s of ['ready', 'blocked', '', undefined]) assert.deepEqual(await t.json(await status({ status: s, because: 'x' })), { status: 400, body: { error: TRACKER_WORK_SAYS.notStatus } });

  // To decide: kept with the reason. The status it has already changes nothing.
  const decided = await t.ok(await status({ status: 'decide', because: 'Waits on design set B' }));
  assert.deepEqual([decided.status, (await last()).reason, (await last()).before], ['decide', 'Waits on design set B', { status: 'todo' }]);
  assert.equal((await t.ok(await status({ status: 'decide', because: 'still' }))).version, decided.version);

  // To doing: taken, the reason getting past where it stood.
  const doing = await t.ok(await status({ status: 'doing', because: 'The owner said build now' }));
  assert.deepEqual([doing.status, doing.session, doing.owner], ['doing', 'studio-1', sid]);
  assert.deepEqual([(await last()).reason, (await last()).overrode], ['The owner said build now', TRACKER_WORK_SAYS.notTodo]);

  // Back to do: no one is doing it, so its session goes; its owner stays.
  const back = await t.ok(await status({ status: 'todo', because: 'Stopped for the night' }));
  assert.deepEqual([back.status, back.session, back.owner], ['todo', null, sid]);

  // Finished: never without a result, given or held; given, it is dated today, and done is dated today.
  assert.deepEqual(await t.json(await status({ status: 'done', because: 'Merged' })), { status: 409, body: { error: TRACKER_WORK_SAYS.noResultYet } });
  for (const result of ['', '  ', 'x'.repeat(1001)]) assert.deepEqual(await t.json(await status({ status: 'done', because: 'Merged', result })), { status: 400, body: { error: TRACKER_WORK_SAYS.noResult } });
  const qa = await t.ok(await status({ status: 'qa', because: 'Merged in #12', result: '87 tests pass' }));
  assert.deepEqual([qa.status, qa.result, qa.resultOn, qa.doneOn], ['qa', '87 tests pass', today(), null]);
  const done = await t.ok(await status({ status: 'done', because: 'QA passed on staging' }));
  assert.deepEqual([done.status, done.result, done.doneOn], ['done', '87 tests pass', today()], 'the result it holds says it is finished');
  assert.deepEqual([(await last()).reason, (await last()).before], ['QA passed on staging', { status: 'qa', doneOn: null }]);

  // No done check: never finished, reason and result or not.
  const bare = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Bare' }), 201);
  assert.deepEqual(await t.json(await status({ status: 'done', because: 'x', result: 'It works' }, bare.id)), { status: 409, body: { error: TRACKER_WORK_SAYS.noCheck } });
  assert.deepEqual(await t.json(await status({ status: 'doing', because: 'x' }, bare.id)), { status: 409, body: { error: TRACKER_WORK_SAYS.noCheck } });
  // A result goes with any status, as the check's last.
  const failed = await t.ok(await status({ status: 'todo', because: 'Its check fails on main', result: '3 of 87 fail' }));
  assert.deepEqual([failed.status, failed.result], ['todo', '3 of 87 fail']);
  // To doing with a result: taken, then the check's last result kept, each with the reason.
  const tried = await t.ok(await status({ status: 'doing', because: 'Trying it on staging', result: '86 of 87 pass' }));
  assert.deepEqual([tried.status, tried.session, tried.result], ['doing', 'studio-1', '86 of 87 pass']);
  assert.deepEqual((await changesOf(dev, task.id)).slice(-2).map((c) => [c.reason, c.before]), [
    ['Trying it on staging', { status: 'todo', session: null }],
    ['Trying it on staging', { result: '3 of 87 fail' }],
  ]);

  // Not there, removed; a person changes a status the same way, and a client doesn't.
  assert.deepEqual(await t.json(await status({ status: 'todo', because: 'x' }, 't-nothing')), { status: 404, body: { error: TRACKER_SAYS.gone } });
  await t.ok(await t.send(dev, 'DELETE', `${T}/tasks/${bare.id}`));
  assert.deepEqual(await t.json(await status({ status: 'todo', because: 'x' }, bare.id)), { status: 409, body: { error: TRACKER_SAYS.removed } });
  assert.equal((await t.ok(await status({ status: 'decide', because: 'Asked the client' }, task.id, dev))).status, 'decide');
  assert.deepEqual([(await last()).by, (await last()).reason], [dev.id, 'Asked the client']);
  const kate = await t.person('Kate Client', 'client');
  assert.equal((await status({ status: 'todo', because: 'x' }, task.id, kate)).status, 403);
});

test('a key that changes a task’s done check says why; any change keeps the reason it is given', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const studio = await session('studio-1');
  const check = 'pnpm --filter @juniper/web exec playwright test e2e/admin-listings.spec.ts';
  const task = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Listings', doneCheck: check }), 201);
  const patch = (body, who = studio) => t.send(who, 'PATCH', `${T}/tasks/${task.id}`, body);
  const version = async () => (await t.ok(await t.call(dev, T))).tasks.find((x) => x.id === task.id).version;

  // Without a reason, a key's change to the check is refused, and nothing changes.
  const fixed = check.replace('admin-listings', 'listings-admin');
  assert.deepEqual(await t.json(await patch({ ifVersion: 1, doneCheck: fixed })), { status: 400, body: { error: TRACKER_WORK_SAYS.checkWhy } });
  assert.deepEqual(await t.json(await patch({ ifVersion: 1, doneCheck: null })), { status: 400, body: { error: TRACKER_WORK_SAYS.checkWhy } }, 'nor cleared');
  assert.deepEqual(await t.json(await patch({ ifVersion: 1, doneCheck: fixed, because: '' })), { status: 400, body: { error: TRACKER_WORK_SAYS.because } });
  assert.equal(await version(), 1);
  // With one, it changes, kept with the reason.
  const because = 'The repository’s spec is web/e2e/listings-admin.spec.ts; the check named a file that isn’t there.';
  const changed = await t.ok(await patch({ ifVersion: 1, doneCheck: fixed, because }));
  assert.equal(changed.doneCheck, fixed);
  assert.deepEqual((await changesOf(dev, task.id)).at(-1), { ...(await changesOf(dev, task.id)).at(-1), reason: because, before: { doneCheck: check } });
  // Other fields need none, and keep one given; the check sent unchanged needs none.
  await t.ok(await patch({ ifVersion: 2, note: 'Started', doneCheck: fixed }));
  await t.ok(await patch({ ifVersion: 3, what: 'Listings and the weekly rotation', because: 'The scope, as the plan says it' }));
  assert.deepEqual((await changesOf(dev, task.id)).slice(-2).map((c) => [c.before, c.reason]), [[{ note: null }, null], [{ what: null }, 'The scope, as the plan says it']]);
  // A stale change is still a 409 with the item, reason or not.
  const stale = await t.json(await patch({ ifVersion: 1, note: 'x', because: 'x' }));
  assert.deepEqual([stale.status, stale.body.error, stale.body.item.version], [409, TRACKER_SAYS.stale, 4]);
  // A check given to a task with none needs no reason; a person on the page changes one without.
  const bare = await t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title: 'Bare' }), 201);
  assert.equal((await t.ok(await t.send(studio, 'PATCH', `${T}/tasks/${bare.id}`, { ifVersion: 1, doneCheck: 'make check passes' }))).doneCheck, 'make check passes');
  assert.equal((await t.ok(await patch({ ifVersion: 4, doneCheck: check }, dev))).doneCheck, check);
  // A reason is kept with a change, never on an item that is added.
  assert.deepEqual(await t.json(await t.send(studio, 'POST', `${T}/tasks`, { title: 'New', because: 'x' })), { status: 400, body: { error: 'because isn’t a field of a task.' } });
});

test('agents sharing a key name themselves: each change says which, and one doesn’t finish another’s', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const add = async (title) => t.ok(await t.send(dev, 'POST', `${T}/tasks`, { title, doneCheck: 'the tests pass' }), 201);
  const studio = await session('studio-1');
  const sid = (await t.ok(await t.call(studio, '/api/me'))).person.id;
  const [one, two, three] = [await add('One'), await add('Two'), await add('Three')];

  // Taken by one agent, the task is its: its session says so, and another agent on the key is told whose it is.
  const taken = await t.ok(await sendAs(studio, 'builder-a', 'POST', `${T}/tasks/${one.id}/take`));
  assert.deepEqual([taken.session, taken.owner], ['studio-1 (builder-a)', sid]);
  assert.deepEqual(await t.json(await sendAs(studio, 'builder-b', 'POST', `${T}/tasks/${one.id}/take`)), { status: 409, body: { error: 'studio-1 (builder-a) has it.', overridable: true } });
  assert.deepEqual(await t.json(await sendAs(studio, 'builder-b', 'POST', `${T}/tasks/${one.id}/finish`, { result: 'Mine' })), { status: 409, body: { error: 'studio-1 (builder-a) has it.', overridable: true } });
  assert.equal((await t.ok(await sendAs(studio, 'builder-a', 'POST', `${T}/tasks/${one.id}/finish`, { result: 'It passes' }))).status, 'done');
  assert.deepEqual(
    (await changesOf(dev, one.id)).map((c) => [c.by, c.byName, c.as]),
    [[sid, 'studio-1', 'builder-a'], [sid, 'studio-1', 'builder-a']],
    'the key’s person is who did it, and the agent is named beside it',
  );

  // The key's person, naming no agent, and its named agents: each may finish what the other took.
  await t.ok(await t.send(studio, 'POST', `${T}/tasks/${two.id}/take`));
  assert.equal((await t.ok(await sendAs(studio, 'builder-a', 'POST', `${T}/tasks/${two.id}/finish`, { result: 'It passes' }))).status, 'done');
  await t.ok(await sendAs(studio, 'builder-b', 'POST', `${T}/tasks/${three.id}/take`));
  assert.equal((await t.ok(await t.send(studio, 'POST', `${T}/tasks/${three.id}/finish`, { result: 'It passes' }))).status, 'done');
  assert.deepEqual((await changesOf(dev, three.id)).map((c) => c.as), ['builder-b', null]);

  // A status change, a change and a removal say the agent too.
  const four = await add('Four');
  await t.ok(await sendAs(studio, 'builder-c', 'POST', `${T}/tasks/${four.id}/status`, { status: 'decide', because: 'Waits on the client' }));
  await t.ok(await sendAs(studio, 'builder-c', 'PATCH', `${T}/tasks/${four.id}`, { ifVersion: 2, note: 'Asked in the channel' }));
  await t.ok(await sendAs(studio, 'builder-c', 'DELETE', `${T}/tasks/${four.id}`, { note: 'Twice in the plan' }));
  await t.ok(await sendAs(studio, 'builder-c', 'POST', `${T}/tasks/${four.id}/restore`));
  assert.deepEqual((await changesOf(dev, four.id)).map((c) => c.as), ['builder-c', 'builder-c', 'builder-c', 'builder-c']);

  // A name that can't be one is refused before anything changes; a person signed in is themself, whatever a header says.
  const five = await add('Five');
  for (const as of ['x'.repeat(61), ' ']) {
    assert.deepEqual(await t.json(await sendAs(studio, as, 'POST', `${T}/tasks/${five.id}/take`)), { status: 400, body: { error: TRACKER_WORK_SAYS.badAs } }, as);
  }
  for (const [method, path, body] of [
    ['PATCH', `${T}/tasks/${five.id}`, { ifVersion: 1, note: 'x' }],
    ['POST', `${T}/tasks/${five.id}/finish`, { result: 'x' }],
    ['POST', `${T}/tasks/${five.id}/status`, { status: 'decide', because: 'x' }],
    ['DELETE', `${T}/tasks/${five.id}`, undefined],
    ['POST', `${T}/tasks/${five.id}/restore`, undefined],
  ]) {
    assert.deepEqual(await t.json(await sendAs(studio, 'x'.repeat(61), method, path, body)), { status: 400, body: { error: TRACKER_WORK_SAYS.badAs } }, `${method} ${path}`);
  }
  assert.equal((await t.ok(await t.call(dev, T))).tasks.find((x) => x.id === five.id).version, 1);
  await t.ok(await sendAs(dev, 'builder-z', 'PATCH', `${T}/tasks/${five.id}`, { ifVersion: 1, note: 'By hand' }));
  assert.deepEqual((await changesOf(dev, five.id)).map((c) => [c.by, c.as]), [[dev.id, null]]);
  // A read is the same whatever name it carries.
  assert.equal((await t.ok(await t.call(studio, `${T}/next`, { headers: { 'X-Tracker-As': 'x'.repeat(61) } }))).task.id, five.id);
});
