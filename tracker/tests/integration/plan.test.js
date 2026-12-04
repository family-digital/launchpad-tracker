// A plan's TOML into a running Tracker, as it is done for a project that kept one (Juniper):
// `scripts/plan-export.js` makes the export, the settings and the people map from the TOML, and
// `scripts/tracker-import.js` imports them, its owners by who they are here and its settings the
// project's, then the Tracker answers them. The rules are `tests/plan-import.test.js`'s. The scripts
// and the Tracker here run with this copy's modules, so what a module makes of the plan (its
// dependencies, its decisions) is counted as the scripts count it and checked in its own suite.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { after, before, beforeEach, test } from 'node:test';

import { startTracker } from './harness.js';

const PLAN = new URL('../fixtures/plan-small.toml', import.meta.url).pathname;
/** "a, b and c". */
const listed = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]);
/** The counts an `Imported …` line names, by kind: each must be what the Tracker then reads. */
const importedOf = (stdout) => Object.fromEntries([...stdout.split('\n')[0].matchAll(/(\d+) ([a-z]+)/g)].map(([, n, kind]) => [kind, Number(n)]));
const node = (script, args, env = {}) => promisify(execFile)(process.execPath, [script, ...args], { env: { ...process.env, ...env } });
/** A script run with `input` on its stdin, as `kubectl exec -i … < file` runs it: `{ code, stdout, stderr }`. */
const piped = (script, args, input, env) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });

let t;
before(async () => {
  t = await startTracker('plan');
});
after(() => t.close());
beforeEach(() => t.reset());

test('plan-export.js makes the export, the settings and the people map, and says what didn’t fit; a bad plan or call is refused in words', async () => {
  const out = await mkdtemp(join(tmpdir(), 'plan-export-'));
  const made = await node('scripts/plan-export.js', [PLAN, '--out', out, '--client', 'Example Co', '--taken-at', '2026-11-19T22:00:00Z']);
  const body = JSON.parse(await readFile(join(out, 'export.json'), 'utf8'));
  assert.deepEqual([body.collections.goals.length, body.collections.tasks.length, body.collections.milestones.length], [2, 5, 3], 'the plan’s goals, tasks and milestones');
  const counted = Object.entries(body.collections).filter(([name]) => !['people', 'weeks', 'meta'].includes(name)).map(([name, list]) => `${list.length} ${name}`);
  assert.ok(made.stdout.startsWith(`Made ${listed(counted)}, in ${out}.\n`), made.stdout);
  assert.match(made.stdout, /\nFill in people\.json: sam-lee, ana-diaz, each by who they are in the Tracker\.\n$/);
  assert.equal(body.takenAt, '2026-11-19T22:00:00Z');
  assert.equal(JSON.parse(await readFile(join(out, 'settings.json'), 'utf8')).start, '2026-11-16');
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(out, 'people.json'), 'utf8'))), ['sam-lee', 'ana-diaz']);

  const usage = 'usage: node scripts/plan-export.js <project-plan.toml> --out <dir>';
  for (const args of [[], [PLAN], [PLAN, '--out'], [PLAN, '--out', out, '--force']]) {
    await assert.rejects(node('scripts/plan-export.js', args), (err) => err.stderr.startsWith(usage), JSON.stringify(args));
  }
  const bad = join(out, 'bad.toml');
  await writeFile(bad, 'title = "x"\nstart = \n');
  await assert.rejects(node('scripts/plan-export.js', [bad, '--out', out]), (err) => err.stderr.startsWith('The plan isn’t TOML: '));
  await writeFile(bad, 'title = "x"\nstart = 2026-11-16\ncolour = "blue"\n');
  await assert.rejects(node('scripts/plan-export.js', [bad, '--out', out]), (err) => err.stderr === 'The plan doesn’t load: the plan: colour isn’t a field of a plan.\n');
  await assert.rejects(node('scripts/plan-export.js', [join(out, 'none.toml'), '--out', out]), (err) => err.stderr.startsWith('Can’t read the plan ('));
  await assert.rejects(node('scripts/plan-export.js', [PLAN, '--out', out, '--taken-at', 'soon']), (err) => err.stderr === '--taken-at is an ISO time, 2026-11-19T22:00:00Z.\n');
});

test('its export and settings import into a Tracker: owners by who they are here, the settings the project’s, all of it read back', async () => {
  const sam = await t.person('Sam Lee', 'team', { sub: 'host-sam' });
  const admin = await t.person('Robin', 'admin');
  const out = await mkdtemp(join(tmpdir(), 'plan-import-'));
  await node('scripts/plan-export.js', [PLAN, '--out', out]);
  await writeFile(join(out, 'people.json'), JSON.stringify({ 'sam-lee': 'host-sam' }));
  const files = [join(out, 'export.json'), '--people', join(out, 'people.json')];

  // Settings the Tracker refuses stop it before anything is written.
  await writeFile(join(out, 'bad-settings.json'), JSON.stringify({ name: 'Small plan', start: '2026-11-18' }));
  await assert.rejects(node('scripts/tracker-import.js', [...files, '--settings', join(out, 'bad-settings.json')], { DATABASE_URL: t.databaseUrl }),
    (err) => err.stderr === 'The settings: Week 1 starts on a Monday: pick the Monday of the first week.\n');
  assert.equal((await t.ok(await t.call(admin, "/api/tracker"))).tasks.length, 0);

  const done = await node('scripts/tracker-import.js', [...files, '--settings', join(out, 'settings.json')], { DATABASE_URL: t.databaseUrl });
  assert.match(done.stdout, /^Imported 2 goals, 5 tasks, \d+ dates(, \d+ [a-z]+)* and 0 runs\.\n/);
  assert.match(done.stdout, /\nLeft empty: tasks t-screenshots's owner \(ana-diaz\): not in the people map\.\n/);
  assert.match(done.stdout, /\nSaved the project's settings \(Small plan, week 1 2026-11-16, 2 holds\), version 1\.\n$/);

  const tracker = await t.ok(await t.call(admin, '/api/tracker'));
  const imported = Object.fromEntries(Object.entries(importedOf(done.stdout)).filter(([kind]) => kind !== 'runs'));
  assert.deepEqual(Object.fromEntries(Object.keys(imported).map((kind) => [kind, tracker[kind].length])), imported, 'what it said it imported is what is read');
  assert.equal(tracker.dates.filter((d) => d.kind === 'milestone').length, 3);
  const signIn = tracker.tasks.find((x) => x.id === 't-sign-in');
  assert.deepEqual([signIn.title, signIn.owner, signIn.status, signIn.goal, signIn.week, signIn.start, signIn.end, signIn.risk], ['Sign-in', sam.id, 'doing', 'g-accounts', '2026-W47', '2026-11-16', '2026-12-04', 2]);
  assert.equal(tracker.tasks.find((x) => x.id === 't-screenshots').owner, null);
  const input = tracker.dates.find((d) => d.id === 'm-brand-assets');
  assert.deepEqual([input.kind, input.target, input.status, input.hitOn], ['milestone', '2026-11-20', 'hit', '2026-11-18']);

  const project = await t.ok(await t.call(admin, '/api/project'));
  assert.deepEqual([project.name, project.client, project.planOwner, project.start, project.holds.map((h) => h.label), project.version], ['Small plan', 'Example Co', 'Example Studio', '2026-11-16', ['Thanksgiving', 'Holiday hold'], 1]);

  // Again, over what's there, only with --replace; the settings move on from the version they're at.
  await assert.rejects(node('scripts/tracker-import.js', files, { DATABASE_URL: t.databaseUrl }), (err) => err.stderr.includes('The Tracker holds data already'));
  const again = await node('scripts/tracker-import.js', [...files, '--replace', '--settings', join(out, 'settings.json')], { DATABASE_URL: t.databaseUrl });
  assert.match(again.stdout, /version 2\.\n$/);
});

test('in a pod, whose files are read-only, the export comes in on stdin, and the people map and settings as their own JSON', async () => {
  const admin = await t.person('Robin', 'admin');
  const out = await mkdtemp(join(tmpdir(), 'plan-stdin-'));
  await node('scripts/plan-export.js', [PLAN, '--out', out]);
  const env = { DATABASE_URL: t.databaseUrl };
  const settings = await readFile(join(out, 'settings.json'), 'utf8');
  const done = await piped('scripts/tracker-import.js', ['-', '--people', '{}', '--settings', settings], await readFile(join(out, 'export.json')), env);
  assert.equal(done.code, 0, done.stderr);
  assert.match(done.stdout, /^Imported 2 goals, 5 tasks, \d+ dates(, \d+ [a-z]+)* and 0 runs\.\n/);
  assert.equal((await t.ok(await t.call(admin, '/api/project'))).name, 'Small plan');
  const twice = await piped('scripts/tracker-import.js', ['-', '--people', '-'], '{}', env);
  assert.deepEqual([twice.code, twice.stderr], [1, 'Only one of them can come on stdin (-).\n']);
  const notJson = await piped('scripts/tracker-import.js', ['-', '--people', '{}'], 'nope', env);
  assert.equal(notJson.code, 1);
  assert.match(notJson.stderr, /^Can't read the export \(stdin\): /);
});
