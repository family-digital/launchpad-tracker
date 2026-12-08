// Engineering's calls over real HTTP against real Postgres (docs/API.md, "Engineering"): the
// collector's key, made by scripts/collector-key.js, sends a week of batches at an invented
// company (tests/fixtures/eng-week.js, its names `NAMES`); a batch re-sent replaces itself; a batch removes only
// inside the slices it covers, and one that covers none removes nothing; a project's Tracker
// takes its own project's alone; staff read the sums, and no one else does; the portfolio leaves
// the client's lines out; velocity counts our people alone, agents and bots apart.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { after, before, beforeEach, test } from 'node:test';

import { ENG_BATCH_MAX_ROWS, ENG_SAYS, ENG_TABLE_NAMES, todayOf } from '../../server/eng.js';
import { PEOPLE_SAYS } from '../../server/people.js';
import { KEY_SAYS } from '../../server/personalKeys.js';
import { COSTS, DEPLOYS, FROM, PRS, TO, USAGE, WEEK, WORK, batches } from '../fixtures/eng-week.js';
import { startTracker } from './harness.js';

const STAFF = ['fernway.*', 'ridgeline.example'];
const READS = ['/api/eng/summary', '/api/eng/costs', '/api/eng/velocity', '/api/eng/prs', '/api/eng/usage'];
const RANGE = `from=${FROM}&to=${TO}`;
const NOT_ALLOWED = PEOPLE_SAYS.notAllowed;

let company;
let project;
let bare;
before(async () => {
  company = await startTracker('eng_company', { mode: 'company' });
  project = await startTracker('eng_project', { engProject: 'rainier' });
  bare = await startTracker('eng_bare', {});
});
after(async () => {
  await company.close();
  await project.close();
  await bare.close();
});
beforeEach(async () => {
  await company.reset();
  await project.reset();
  await bare.reset();
});

const script = (on, args, input = '') => {
  const child = promisify(execFile)(process.execPath, ['scripts/collector-key.js', ...args], { env: { ...process.env, DATABASE_URL: on.databaseUrl } });
  child.child.stdin.end(input);
  return child;
};
/** The collector with a key of its own, as the script makes one: a caller as `t.call` takes one. */
async function collector(on, name = 'collector') {
  const { stdout } = await script(on, ['--name', name]);
  const key = /shown this once: (pmc_[0-9a-f]{64})/.exec(stdout)?.[1];
  assert.ok(key, stdout);
  return { key };
}
/** Every one of `list` sent, each answered as a batch is. */
async function send(on, who, list) {
  const answers = [];
  for (const batch of list) answers.push(await on.ok(await on.send(who, 'POST', '/api/eng/batch', batch)));
  return answers;
}
const staff = (on, role = 'admin', email = 'vera@fernway.example') => on.person('Vera', role, { email });
const read = async (on, who, path) => on.ok(await on.call(who, path));
const rows = async (on, table) => (await on.db.pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
const refuseBatch = async (on, who, body, error) => assert.deepEqual(await on.json(await on.send(who, 'POST', '/api/eng/batch', body)), { status: 400, body: { error } });
/** A batch's answer as `{ table, replaced, inserted }`, its slices left out. */
const counts = ({ table, replaced, inserted }) => ({ table, replaced, inserted });
/** The rows of `list` in `slice` (`{ provider, source }`, `{ repo }`, `{ login }`). */
const inSlice = (list, slice) => list.filter((r) => Object.entries(slice).every(([k, v]) => r[k] === v));
/** What a batch covering `b.covers` answers when the Tracker held `held` of its table before: each slice with the rows it removed. */
const coveredOf = (b, held) => (b.covers ?? []).map((slice) => ({ ...slice, replaced: inSlice(held, slice).length }));

// ---- Batches ------------------------------------------------------------------------------

test('the collector’s key sends a week, a table a batch; the same batch again replaces itself, and every batch is kept', async () => {
  const c = await collector(company);
  const week = batches();
  const answers = await send(company, c, week);
  assert.deepEqual(
    answers,
    week.map((b) => ({ table: b.table, replaced: 0, inserted: b.rows.length, covers: coveredOf(b, []) })),
  );
  assert.equal(await rows(company, 'eng_prs'), 400);

  // Again, as a collector does every day: the same rows, nothing doubled; each slice says what it replaced.
  const again = await send(company, c, week);
  assert.deepEqual(
    again,
    week.map((b) => ({ table: b.table, replaced: b.rows.length, inserted: b.rows.length, covers: coveredOf(b, b.rows) })),
  );
  assert.deepEqual(again.find((a) => a.table === 'eng_costs').covers.find((s) => s.provider === 'Ridgeline Labs'), { provider: 'Ridgeline Labs', source: 'AWS', replaced: 7 });
  for (const b of week) assert.equal(await rows(company, b.table), b.rows.length, b.table);
  const kept = (await company.db.pool.query('SELECT table_name, project, from_day, to_day, replaced, inserted, covers, key_id IS NOT NULL AS keyed FROM eng_batches ORDER BY at, table_name')).rows;
  assert.equal(kept.length, 16);
  assert.deepEqual(kept.at(-1), { table_name: 'eng_coverage', project: null, from_day: FROM, to_day: TO, replaced: 6, inserted: 6, covers: [], keyed: true });
  // Every batch is kept with the slices it covered and what it removed in each, as it answered.
  assert.deepEqual(kept.slice(8).map((k) => k.covers), again.map((a) => a.covers));

  // A day's batch replaces that day alone; a day with nothing left is emptied.
  const costs = week.find((b) => b.table === 'eng_costs');
  const oneDay = { ...costs, from: '2026-11-24', to: '2026-11-24', rows: [] };
  const lastDay = COSTS.filter((r) => r.day === '2026-11-24').length;
  assert.deepEqual((await send(company, c, [oneDay])).map(counts), [{ table: 'eng_costs', replaced: lastDay, inserted: 0 }]);
  assert.equal(await rows(company, 'eng_costs'), costs.rows.length - lastDay);
  // A project's batch on the company's Tracker replaces that project's rows alone.
  const rook = { ...costs, project: 'rook', rows: costs.rows.filter((r) => r.project === 'rook' && r.day !== '2026-11-24') };
  assert.deepEqual((await send(company, c, [rook])).map(counts), [{ table: 'eng_costs', replaced: rook.rows.length, inserted: rook.rows.length }]);
});

// ---- What a batch vouches for -------------------------------------------------------------
// The owner, 2026-11-27: "If we don't have data, don't push no data over top of data." A batch
// removes a row only inside the slices it covers; everything else it adds or updates.

/** The company's Tracker with the whole week, as a Mac that read everything sent it. */
async function aWeekSent() {
  const c = await collector(company);
  await send(company, c, batches());
  return c;
}
/** The rows of a table the Tracker holds, as `{ column: value }`, in a slice or all. */
const held = async (on, table, where = {}) => {
  const keys = Object.keys(where);
  const sql = `SELECT * FROM ${table}${keys.length ? ` WHERE ${keys.map((k, i) => `${k} = $${i + 1}`).join(' AND ')}` : ''}`;
  return (await on.db.pool.query(sql, Object.values(where))).rows;
};

test('a batch covering Fernway Studio’s AWS leaves Ridgeline Labs’s AWS untouched, though it holds none of it', async () => {
  const c = await aWeekSent();
  const before = await rows(company, 'eng_costs');
  const notFdAws = (r) => !(r.provider === 'Fernway Studio' && r.source === 'AWS');
  const othersBefore = (await held(company, 'eng_costs')).filter(notFdAws);
  // As the collector in AWS sent it on 2026-11-27, without Ridgeline Labs's keys: Fernway Studio's bill read, Ridgeline Labs's not.
  const fernAws = inSlice(COSTS, { provider: 'Fernway Studio', source: 'AWS' });
  const batch = { table: 'eng_costs', project: null, from: FROM, to: TO, covers: [{ provider: 'Fernway Studio', source: 'AWS' }], rows: fernAws };
  assert.deepEqual(await send(company, c, [batch]), [{ table: 'eng_costs', replaced: 7, inserted: 7, covers: [{ provider: 'Fernway Studio', source: 'AWS', replaced: 7 }] }]);
  assert.equal((await held(company, 'eng_costs', { provider: 'Ridgeline Labs', source: 'AWS' })).length, 7, 'Ridgeline Labs’s $700 is still there');
  assert.equal(await rows(company, 'eng_costs'), before);
  const admin = await staff(company);
  assert.deepEqual((await read(company, admin, `/api/eng/summary?${RANGE}`)).costs.bySource.AWS.byProvider, { 'Fernway Studio': 300, 'Ridgeline Labs': 700, client: 50 });

  // Every other bill's lines, Fernway Studio's Actions included, stay as they were: the batch said nothing of them.
  const byKey = (a, b) => JSON.stringify([a.day, a.project, a.provider, a.source, a.category, a.detail]).localeCompare(JSON.stringify([b.day, b.project, b.provider, b.source, b.category, b.detail]));
  assert.deepEqual((await held(company, 'eng_costs')).filter(notFdAws).sort(byKey), othersBefore.sort(byKey));
});

test('inside a covered slice, a row the batch no longer holds is removed: the sender read it whole, and it’s gone', async () => {
  const c = await aWeekSent();
  // A restated bill: Fernway Studio's AWS on the 24th is no longer billed.
  const fernAws = inSlice(COSTS, { provider: 'Fernway Studio', source: 'AWS' });
  const restated = { table: 'eng_costs', project: null, from: FROM, to: TO, covers: [{ provider: 'Fernway Studio', source: 'AWS' }], rows: fernAws.filter((r) => r.day !== '2026-11-24') };
  assert.deepEqual((await send(company, c, [restated])).map(counts), [{ table: 'eng_costs', replaced: 7, inserted: 6 }]);
  assert.deepEqual((await held(company, 'eng_costs', { provider: 'Fernway Studio', source: 'AWS' })).map((r) => r.day).sort(), WEEK.slice(0, 6));
  assert.equal((await held(company, 'eng_costs', { provider: 'Ridgeline Labs', source: 'AWS' })).length, 7);

  // A repository read whole: a PR that left is removed, its other PRs and every other repository's stay.
  const rook = inSlice(PRS, { repo: 'fernway/rook' });
  const prs = { table: 'eng_prs', project: null, from: FROM, to: TO, covers: [{ repo: 'fernway/rook' }], rows: rook.slice(1) };
  assert.deepEqual(await send(company, c, [prs]), [{ table: 'eng_prs', replaced: rook.length, inserted: rook.length - 1, covers: [{ repo: 'fernway/rook', replaced: rook.length }] }]);
  assert.equal((await held(company, 'eng_prs', { repo: 'fernway/rook' })).length, rook.length - 1);
  assert.equal(await rows(company, 'eng_prs'), PRS.length - 1);
  // A PR's day is the day it merged (Eastern): one of the repository's before the batch's days stays, covered or not.
  const early = { ...rook[0], merged_at: '2026-11-17T17:00:00.000Z', created_at: '2026-11-17T15:00:00.000Z' };
  await send(company, c, [{ ...prs, covers: undefined, rows: [early] }]);
  assert.deepEqual((await send(company, c, [{ ...prs, rows: [] }])).map(counts), [{ table: 'eng_prs', replaced: rook.length - 1, inserted: 0 }]);
  assert.deepEqual((await held(company, 'eng_prs', { repo: 'fernway/rook' })).map((r) => r.number), [rook[0].number]);

  // Work and deploys by repository; use by login: the same.
  const work = { table: 'eng_work', project: null, from: FROM, to: TO, covers: [{ repo: 'Rainier-Books/platform' }], rows: [] };
  assert.deepEqual((await send(company, c, [work])).map(counts), [{ table: 'eng_work', replaced: inSlice(WORK, { repo: 'Rainier-Books/platform' }).length, inserted: 0 }]);
  assert.equal(await rows(company, 'eng_work'), WORK.length - inSlice(WORK, { repo: 'Rainier-Books/platform' }).length);
  const deploys = { table: 'eng_deploys', project: null, from: FROM, to: TO, covers: [{ repo: 'fernway/rook' }], rows: [] };
  assert.deepEqual((await send(company, c, [deploys])).map(counts), [{ table: 'eng_deploys', replaced: 7, inserted: 0 }]);
  assert.equal(await rows(company, 'eng_deploys'), DEPLOYS.length - 7);
  const use = { table: 'eng_usage', project: null, login: 'adair', from: FROM, to: TO, covers: [{ login: 'adair' }], rows: [] };
  assert.deepEqual(await send(company, c, [use]), [{ table: 'eng_usage', replaced: 7, inserted: 0, covers: [{ login: 'adair', replaced: 7 }] }]);
  assert.equal(await rows(company, 'eng_usage'), USAGE.length - 7);

  // Covered on another project's batch, nothing of the covered slice outside that project is touched.
  const rookAws = { table: 'eng_costs', project: 'rook', from: FROM, to: TO, covers: [{ provider: 'Ridgeline Labs', source: 'AWS' }], rows: [] };
  assert.deepEqual(await send(company, c, [rookAws]), [{ table: 'eng_costs', replaced: 0, inserted: 0, covers: [{ provider: 'Ridgeline Labs', source: 'AWS', replaced: 0 }] }]);
  assert.equal((await held(company, 'eng_costs', { provider: 'Ridgeline Labs', source: 'AWS' })).length, 7);
});

test('a batch that covers nothing removes nothing: an old collector, or a run that fetched nothing, adds and updates alone', async () => {
  const c = await aWeekSent();
  const before = Object.fromEntries(await Promise.all(batches().map(async (b) => [b.table, await rows(company, b.table)])));
  // Every table empty, covering nothing: as a store that never fetched would send it, or a collector older than covers.
  const empty = batches(null, { covered: false }).map((b) => ({ ...b, rows: [] }));
  assert.deepEqual(await send(company, c, empty), empty.map((b) => ({ table: b.table, replaced: 0, inserted: 0, covers: [] })));
  for (const [table, n] of Object.entries(before)) assert.equal(await rows(company, table), n, table);
  // `covers: []` and `covers: null` say the same.
  for (const covers of [[], null]) assert.deepEqual((await send(company, c, [{ ...empty[2], covers }])).map(counts), [{ table: 'eng_costs', replaced: 0, inserted: 0 }]);

  // Rows it holds go in or are updated where they are; none it leaves out goes.
  const ridgeline = inSlice(COSTS, { provider: 'Ridgeline Labs', source: 'AWS' });
  const restated = { table: 'eng_costs', project: null, from: FROM, to: TO, rows: [{ ...ridgeline[0], usd: 200 }, { ...ridgeline[0], category: 'S3', usd: 1 }] };
  assert.deepEqual(await send(company, c, [restated]), [{ table: 'eng_costs', replaced: 0, inserted: 2, covers: [] }]);
  const now = await held(company, 'eng_costs', { provider: 'Ridgeline Labs', source: 'AWS' });
  assert.equal(now.length, 8);
  assert.equal(Number(now.find((r) => r.day === ridgeline[0].day && r.category === 'EC2').usd), 200);
  // And a week sent again without covers doubles nothing.
  await send(company, c, batches(null, { covered: false }));
  for (const [table, n] of Object.entries(before)) assert.equal(await rows(company, table), table === 'eng_costs' ? n + 1 : n, table);
  // Kept as covering nothing, never as unknown.
  assert.deepEqual((await company.db.pool.query("SELECT covers FROM eng_batches WHERE table_name = 'eng_costs' ORDER BY at DESC LIMIT 1")).rows, [{ covers: [] }]);
});

test('the company Tracker sums the week as its collector sent it: Rainier Books’s $50 AWS line in its project view, never in the portfolio', async () => {
  await send(company, await collector(company), batches());
  const admin = await staff(company);

  const all = await read(company, admin, `/api/eng/summary?${RANGE}`);
  assert.deepEqual([all.mode, all.range, all.project, all.view], ['company', { from: FROM, to: TO, days: 7 }, null, 'project']);
  assert.deepEqual(all.costs.byProvider, { 'Fernway Studio': 1252.4, 'Ridgeline Labs': 700, client: 50 });
  assert.deepEqual([all.costs.ours, all.costs.total], [1952.4, 2002.4]);
  assert.deepEqual(all.costs.bySource.AWS, { byProvider: { 'Fernway Studio': 300, 'Ridgeline Labs': 700, client: 50 }, ours: 1000, total: 1050 });
  assert.deepEqual(all.costs.bySource['GitHub Actions'], { byProvider: { 'Fernway Studio': 900, 'Ridgeline Labs': 0, client: 0 }, ours: 900, total: 900 });
  // Claude Code is a cost only where a bill says so: Anthropic's, through an API key. Its subscription's $2,600 is usage.
  assert.deepEqual(Object.keys(all.costs.bySource), ['AWS', 'Anthropic', 'GitHub Actions']);
  assert.deepEqual(all.costs.bySource.Anthropic.byProvider, { 'Fernway Studio': 52.4, 'Ridgeline Labs': 0, client: 0 });
  assert.equal(all.dropped, null);
  assert.deepEqual(all.projects.map((p) => p.id), ['planner', 'rainier', 'rook', 'fernway-shared', 'ridgeline-shared']);
  // Lines pushed straight to a branch count too: with them, every login's lines are the week's 800K.
  assert.deepEqual(all.velocity, { people: 3, prsMerged: 360, linesAdded: 360 * 1_700 + 120_000, commits: 360 * 3, reviews: 0, agents: { accounts: 2, prsMerged: 20, linesAdded: 20 * 1_700, commits: 20 * 3 } });
  assert.equal(all.velocity.linesAdded + all.velocity.agents.linesAdded + 20 * 1_700, 800_000);
  // How deep each source goes, and no gap in a week it covers.
  assert.deepEqual(all.coverage.map((c) => [c.source, c.month, c.level]), [
    ['AWS', '2026-10', 'billing-only'], ['AWS', '2026-11', 'billing-only'],
    ['Claude Code', '2026-10', 'partial'], ['Claude Code', '2026-11', 'full'],
    ['GitHub Actions', '2026-10', 'job-level'], ['GitHub Actions', '2026-11', 'job-level'],
  ]);
  assert.equal(all.coverage[2].note, 'Claude usage from Oct 25: transcripts are kept 30 days');
  assert.deepEqual(all.gaps, []);
  assert.ok(Object.values(all.freshness).every((at) => typeof at === 'string'), JSON.stringify(all.freshness));

  // The portfolio: ours alone, and it says what it left out.
  const portfolio = await read(company, admin, `/api/eng/summary?${RANGE}&view=portfolio`);
  assert.deepEqual(portfolio.costs.byProvider, { 'Fernway Studio': 1252.4, 'Ridgeline Labs': 700 });
  assert.deepEqual([portfolio.costs.ours, portfolio.costs.total], [1952.4, 1952.4]);
  assert.deepEqual(portfolio.dropped, { provider: 'client', lines: 2, usd: 50 });

  // Rainier Books's project view: what we provide beside what the client provides, its $50 AWS line among them.
  const rain = await read(company, admin, `/api/eng/costs?${RANGE}&project=rainier`);
  const aws = rain.lines.filter((l) => l.source === 'AWS');
  assert.deepEqual(aws, [{ project: 'rainier', provider: 'client', source: 'AWS', category: 'EC2', detail: 'rainier-prod', usd: 50, quantity: null, unit: null, estimated: false }]);
  assert.deepEqual(rain.days, WEEK);
  assert.deepEqual(rain.series.map((s) => [s.provider, s.source]), [['Fernway Studio', 'Anthropic'], ['Fernway Studio', 'GitHub Actions'], ['client', 'AWS'], ['client', 'GitHub Actions']]);
  assert.equal(Math.round(rain.series.find((s) => s.source === 'AWS').values.reduce((a, b) => a + b, 0) * 100) / 100, 50);
  assert.deepEqual(rain.lines.find((l) => l.detail === 'Rainier-Books/platform'), { project: 'rainier', provider: 'client', source: 'GitHub Actions', category: 'minutes', detail: 'Rainier-Books/platform', usd: 0, quantity: 2000, unit: 'minutes', estimated: false });
  const rainSummary = await read(company, admin, `/api/eng/summary?${RANGE}&project=rainier`);
  assert.deepEqual(rainSummary.costs.byProvider, { 'Fernway Studio': 192.4, 'Ridgeline Labs': 0, client: 50 });
  assert.deepEqual(rainSummary.projects.map((p) => [p.id, p.client]), [['rainier', 'Rainier Books']]);

  // The same project in the portfolio: our spend on it counts, the client's doesn't.
  const rainPortfolio = await read(company, admin, `/api/eng/costs?${RANGE}&project=rainier&view=portfolio`);
  assert.equal(rainPortfolio.lines.some((l) => l.provider === 'client'), false);
  assert.deepEqual(rainPortfolio.dropped, { provider: 'client', lines: 2, usd: 50 });
  assert.deepEqual(rainPortfolio.series.map((s) => s.provider), ['Fernway Studio', 'Fernway Studio']);
  const everything = await read(company, admin, `/api/eng/costs?${RANGE}&view=portfolio`);
  assert.equal(everything.lines.some((l) => l.provider === 'client'), false);
  assert.equal(everything.lines.find((l) => l.category === 'credits').usd, -40, 'a credit nets the Actions bill');
  const minutes = everything.lines.filter((l) => l.source === 'GitHub Actions' && l.unit === 'minutes').reduce((sum, l) => sum + l.quantity, 0);
  assert.equal(minutes, 38_000);

  // Without a range, the week to today where work is counted.
  const week = (await read(company, admin, '/api/eng/summary')).range;
  assert.deepEqual([week.to, week.days], [todayOf(new Date()), 7]);
});

test('velocity counts our people alone: a client’s people not at all, agents and bots apart, no reviews said as none', async () => {
  await send(company, await collector(company), batches());
  const admin = await staff(company);

  const people = await read(company, admin, `/api/eng/velocity?${RANGE}`);
  assert.deepEqual([people.by, people.login, people.project], ['person', null, null]);
  assert.deepEqual(people.rows.map((r) => [r.key, r.name, r.company, r.prsMerged, r.medianMergeHours, r.activeDays]), [
    ['mateo', 'Mateo Vance', 'Fernway Studio', 250, 3, 7],
    ['adair', 'Adair', 'Fernway Studio', 70, 8, 7],
    ['rina', 'Rina', 'Ridgeline Labs', 40, 5, 7],
  ]);
  const mateo = people.rows[0];
  assert.deepEqual([mateo.commits, mateo.directPushes, mateo.claudeShare, mateo.lines], [750, 10, 0.3333, { code: 250_000, tests: 100_000, docs: 50_000, config: 25_000, other: 120_000, removed: 75_000 }]);
  assert.equal(people.days.reduce((n, d) => n + d.linesAdded, 0), 360 * 1_700 + 120_000);
  // Each row's use of Claude Code: sessions and tokens, never its list price.
  assert.deepEqual(people.rows.map((r) => [r.key, r.usage]), [
    ['mateo', { sessions: 100, tokens: 546_100_000 }],
    ['adair', { sessions: 10, tokens: 16_150_000 }],
    ['rina', { sessions: 0, tokens: 0 }],
  ]);
  assert.deepEqual(people.totals.usage, { sessions: 110, tokens: 562_250_000 });
  assert.deepEqual(people.agents[0].usage, { sessions: 0, tokens: 0 });
  assert.deepEqual([people.totals.prsMerged, people.totals.reviewsGiven, people.totals.reviewsReceived, people.totals.medianMergeHours], [360, 0, 0, 3]);
  assert.deepEqual(people.agents.map((a) => [a.key, a.company, a.prsMerged, a.medianMergeHours]), [['claude', 'Fernway Studio', 15, 1], ['dependabot[bot]', 'other', 5, 0.5]]);
  assert.deepEqual(people.excluded, { accounts: 1, prsMerged: 20, commits: 60 });
  assert.equal(people.totals.prsMerged + people.agents.reduce((n, a) => n + a.prsMerged, 0) + people.excluded.prsMerged, 400, 'every merged PR is somewhere');
  assert.deepEqual(people.days.map((d) => d.day), WEEK);
  assert.equal(people.days.reduce((n, d) => n + d.prsMerged, 0), 360);
  assert.equal(people.days.every((d) => d.reviewsGiven === 0), true);
  assert.deepEqual(people.dora, { deploys: 33, ok: 30, failed: 3, blocked: 1, cancelled: 0, deploysPerDay: 4.71, leadTimeHours: 3, changeFailureRate: 0.0909, timeToRestoreHours: null });

  const byProject = await read(company, admin, `/api/eng/velocity?${RANGE}&by=project`);
  assert.deepEqual(byProject.rows.map((r) => [r.key, r.name, r.company, r.prsMerged]), [
    ['rook', 'Rook', 'Fernway Studio', 120],
    ['rainier', 'Rainier Books', 'Fernway Studio', 110],
    ['planner', 'Planner', 'Fernway Studio', 90],
    ['ridgeline-shared', 'Ridgeline Labs, shared', 'Ridgeline Labs', 40],
  ]);
  const rainRow = byProject.rows.find((r) => r.key === 'rainier');
  assert.deepEqual([rainRow.medianMergeHours, rainRow.dora.leadTimeHours, rainRow.dora.deploys, rainRow.dora.changeFailureRate], [8, 8, 19, 0.1579]);
  assert.deepEqual(rainRow.usage, { sessions: 30, tokens: 123_150_000 });

  const byCompany = await read(company, admin, `/api/eng/velocity?${RANGE}&by=company`);
  assert.deepEqual(byCompany.rows.map((r) => [r.key, r.prsMerged, r.medianMergeHours, r.usage.sessions]), [['Fernway Studio', 320, 3, 110], ['Ridgeline Labs', 40, 5, 0]]);
  assert.equal(byCompany.totals.prsMerged, 360);

  // A team: our people with work in one project's repositories.
  const team = await read(company, admin, `/api/eng/velocity?${RANGE}&project=rainier`);
  assert.deepEqual(team.rows.map((r) => [r.key, r.prsMerged]), [['adair', 70], ['mateo', 40]]);
  assert.deepEqual(team.excluded, { accounts: 1, prsMerged: 20, commits: 60 });

  // One person's page: theirs alone, and no DORA (a project's measure).
  const one = await read(company, admin, `/api/eng/velocity?${RANGE}&login=mateo&by=project`);
  assert.deepEqual([one.by, one.login, one.rows.map((r) => r.key), one.agents, one.dora], ['person', 'mateo', ['mateo'], [], null]);
  const agent = await read(company, admin, `/api/eng/velocity?${RANGE}&login=claude`);
  assert.deepEqual([agent.rows, agent.agents.map((a) => a.key)], [[], ['claude']]);
});

test('PRs: those opened or merged in the range, newest first, by project, person or words', async () => {
  await send(company, await collector(company), batches());
  const admin = await staff(company);
  const all = await read(company, admin, `/api/eng/prs?${RANGE}`);
  assert.deepEqual([all.rows.length, all.truncated], [400, false]);
  assert.deepEqual(Object.keys(all.rows[0]), ['repo', 'number', 'project', 'title', 'url', 'author', 'createdAt', 'mergedAt', 'mergedBy', 'additions', 'deletions', 'kinds', 'reviewers']);
  assert.ok(all.rows[0].mergedAt >= all.rows.at(-1).mergedAt);
  assert.equal((await read(company, admin, `/api/eng/prs?${RANGE}&login=mateo`)).rows.length, 250);
  assert.equal((await read(company, admin, `/api/eng/prs?${RANGE}&project=rainier`)).rows.length, 130);
  const first = PRS.find((p) => p.author === 'rina');
  const found = await read(company, admin, `/api/eng/prs?${RANGE}&q=${encodeURIComponent('rina’s change 1')}`);
  assert.ok(found.rows.some((r) => r.repo === first.repo && r.number === 1), JSON.stringify(found.rows.slice(0, 2)));
  assert.equal((await read(company, admin, `/api/eng/prs?${RANGE}&q=search-api`)).rows.length, 40);
  assert.equal((await read(company, admin, `/api/eng/prs?${RANGE}&q=100%25`)).rows.length, 0, 'a % is a %, not anything');
  assert.equal((await read(company, admin, `/api/eng/prs?${RANGE}&q=`)).rows.length, 400, 'no words is every PR, as when q is left out');
  assert.equal((await read(company, admin, `/api/eng/prs?from=2026-11-25&to=2026-11-30`)).rows.length, 0);
  // Its day is the Eastern day it was merged: noon Eastern on Nov 24 is in a range that ends then.
  assert.equal((await read(company, admin, '/api/eng/prs?from=2026-11-24&to=2026-11-24')).rows.length, PRS.filter((p) => p.merged_at.startsWith('2026-11-24')).length);
});

test('a Tracker whose work is counted in another time zone counts each PR’s day, and today, in it', async () => {
  // Tokyo is 14 hours ahead of Eastern in November: a PR merged at noon Eastern is merged at 2 a.m. the next day there.
  const tokyo = await startTracker('eng_tokyo', { mode: 'company', engTimeZone: 'Asia/Tokyo' });
  try {
    await send(tokyo, await collector(tokyo), batches());
    await send(company, await collector(company), batches());
    const admin = await tokyo.person('Ada', 'admin');
    const eastern = await company.person('Ada', 'admin');
    // A PR merged at noon Eastern on the 24th, opened before: on the 24th there, on the 25th in Tokyo.
    const pr = PRS.find((p) => p.merged_at === '2026-11-24T17:00:00.000Z' && p.created_at < '2026-11-24T05:00:00.000Z');
    assert.ok(pr);
    const has = async (tracker, who, d) => (await read(tracker, who, `/api/eng/prs?from=${d}&to=${d}`)).rows.some((r) => r.repo === pr.repo && r.number === pr.number);
    assert.deepEqual([await has(company, eastern, '2026-11-24'), await has(company, eastern, '2026-11-25')], [true, false], 'Eastern: on the day it merged');
    assert.equal(await has(tokyo, admin, '2026-11-25'), true, 'Tokyo: on the next day');
    const week = (await read(tokyo, admin, '/api/eng/summary')).range;
    assert.equal(week.to, todayOf(new Date(), 'Asia/Tokyo'));
  } finally {
    await tokyo.close();
  }
});

test('a project’s Tracker takes its own project’s batches alone, and shows what we and the client provide', async () => {
  const c = await collector(project);
  const answers = await send(project, c, batches('rainier'));
  assert.deepEqual(answers.map((a) => [a.table, a.inserted]), [['eng_projects', 1], ['eng_people', 3], ['eng_costs', 28], ['eng_work', 21], ['eng_usage', 14], ['eng_prs', 130], ['eng_deploys', 7], ['eng_coverage', 6]]);
  const refusedOther = { status: 403, body: { error: ENG_SAYS.notOurs } };
  for (const other of ['rook', null]) {
    const batch = { ...batches(other).find((b) => b.table === 'eng_costs') };
    assert.deepEqual(await project.json(await project.send(c, 'POST', '/api/eng/batch', batch)), refusedOther, String(other));
  }
  assert.equal(await rows(project, 'eng_costs'), 28, 'nothing of another project’s');

  // A Tracker that names no project takes no batch at all.
  const none = await collector(bare);
  assert.deepEqual(await bare.json(await bare.send(none, 'POST', '/api/eng/batch', batches('rainier')[0])), { status: 409, body: { error: ENG_SAYS.noProject } });

  const admin = await staff(project, 'team', 'rina@ridgeline.example');
  const summary = await read(project, admin, `/api/eng/summary?${RANGE}&project=rook`);
  assert.deepEqual([summary.mode, summary.project], ['project', 'rainier'], 'its own project, whatever is asked');
  assert.deepEqual(summary.costs.byProvider, { 'Fernway Studio': 192.4, 'Ridgeline Labs': 0, client: 50 });
  assert.ok((await read(project, admin, `/api/eng/costs?${RANGE}`)).lines.some((l) => l.provider === 'client' && l.source === 'AWS' && l.usd === 50));
  assert.deepEqual(await project.json(await project.call(admin, `/api/eng/costs?${RANGE}&view=portfolio`)), { status: 400, body: { error: ENG_SAYS.view } });
  const team = await read(project, admin, `/api/eng/velocity?${RANGE}`);
  assert.deepEqual([team.rows.map((r) => r.key), team.excluded.accounts, team.dora.deploys], [['adair', 'mateo'], 1, 19]);
});

test('Claude Code on a subscription is usage: sessions, tokens and a list price by project and person, never a cost', async () => {
  await send(company, await collector(company), batches());
  const admin = await staff(company);
  const all = await read(company, admin, `/api/eng/usage?${RANGE}`);
  assert.deepEqual([all.range.days, all.project, all.login, all.days.map((d) => d.day)], [7, null, null, WEEK]);
  assert.deepEqual(all.rows.map((r) => [r.project, r.login, r.tool, r.sessions, r.listUsd]), [
    ['rook', 'mateo', 'Claude Code', 50, 1200],
    ['planner', 'mateo', 'Claude Code', 30, 800],
    ['rainier', 'mateo', 'Claude Code', 20, 500],
    ['rainier', 'adair', 'Claude Code', 10, 100],
  ]);
  assert.deepEqual(all.rows[0].tokens, { input: 1_500_000, output: 1_000_000, cacheRead: 250_000_000, cacheWrite: 15_000_000, total: 267_500_000 });
  assert.deepEqual([all.rows[0].name, all.rows[0].company], ['Mateo Vance', 'Fernway Studio']);
  assert.deepEqual([all.totals.sessions, all.totals.tokens.total, all.totals.listUsd], [110, 562_250_000, 2600]);
  assert.equal(Math.round(all.days.reduce((n, d) => n + d.listUsd, 0) * 100) / 100, 2600);
  const rain = await read(company, admin, `/api/eng/usage?${RANGE}&project=rainier&login=adair`);
  assert.deepEqual([rain.rows.length, rain.totals.listUsd, rain.totals.sessions], [1, 100, 10]);
});

test('a usage list price, however large, enters no cost, no total and not ours, in any view', async () => {
  const c = await collector(company);
  await send(company, c, batches());
  const admin = await staff(company);
  const views = [`/api/eng/summary?${RANGE}`, `/api/eng/summary?${RANGE}&view=portfolio`, `/api/eng/summary?${RANGE}&project=rainier`, `/api/eng/costs?${RANGE}`, `/api/eng/costs?${RANGE}&view=portfolio`, `/api/eng/costs?${RANGE}&project=rainier`];
  const costsOf = async () => Promise.all(views.map(async (path) => {
    const { costs, series, lines, dropped } = await read(company, admin, path);
    return { costs, series, lines, dropped };
  }));
  const before = await costsOf();
  const huge = { table: 'eng_usage', project: null, from: FROM, to: TO, rows: USAGE.map((u) => ({ ...u, list_usd: 99_999_999 })) };
  assert.equal((await send(company, c, [huge]))[0].inserted, USAGE.length);
  assert.equal((await read(company, admin, `/api/eng/usage?${RANGE}`)).totals.listUsd, 99_999_999 * USAGE.length, 'it is kept, as usage');
  assert.deepEqual(await costsOf(), before);
  const summary = await read(company, admin, `/api/eng/summary?${RANGE}`);
  assert.deepEqual([summary.costs.ours, summary.costs.total], [1952.4, 2002.4]);
});

test('a read past what a source covers says so, by source and month; a coverage batch replaces its months alone', async () => {
  const c = await collector(company);
  await send(company, c, batches());
  const admin = await staff(company);
  const wide = 'from=2026-09-20&to=2026-11-24';
  const gaps = [{ source: 'AWS', months: ['2026-09'] }, { source: 'Claude Code', months: ['2026-09'] }, { source: 'GitHub Actions', months: ['2026-09'] }];
  for (const path of READS) assert.deepEqual((await read(company, admin, `${path}?${wide}`)).gaps, gaps, path);
  assert.deepEqual((await read(company, admin, `/api/eng/costs?${RANGE}`)).gaps, []);

  // September described: Actions there by its bill alone, AWS not at all. Key by key: October and November stay.
  const september = { table: 'eng_coverage', project: null, from: FROM, to: TO, rows: [
    { month: '2026-09', source: 'GitHub Actions', level: 'billing-only' },
    { month: '2026-09', source: 'AWS', level: 'none', note: 'the account was opened in October' },
  ] };
  assert.deepEqual(await send(company, c, [september]), [{ table: 'eng_coverage', replaced: 0, inserted: 2, covers: [] }]);
  const after = await read(company, admin, `/api/eng/summary?${wide}`);
  assert.deepEqual(after.gaps, [{ source: 'AWS', months: ['2026-09'] }, { source: 'Claude Code', months: ['2026-09'] }]);
  assert.equal(after.coverage.length, 8);
  assert.deepEqual(after.coverage.find((r) => r.source === 'AWS' && r.month === '2026-09'), { month: '2026-09', source: 'AWS', level: 'none', note: 'the account was opened in October' });
  // Sent again with a new level, it replaces its row.
  assert.deepEqual((await send(company, c, [{ ...september, rows: [{ month: '2026-09-01', source: 'AWS', level: 'billing-only' }] }])).map(counts), [{ table: 'eng_coverage', replaced: 1, inserted: 1 }]);
  assert.deepEqual((await read(company, admin, `/api/eng/velocity?${wide}`)).gaps, [{ source: 'Claude Code', months: ['2026-09'] }]);
  await refuseBatch(company, c, { ...september, rows: [{ month: '2026-09-02', source: 'AWS', level: 'x' }] }, 'Row 1: month must be a month, YYYY-MM (or its first day, YYYY-MM-01).');

  // A project's Tracker takes its project's coverage too.
  const pc = await collector(project);
  const answers = await send(project, pc, [{ ...batches('rainier').find((b) => b.table === 'eng_coverage') }]);
  assert.deepEqual(answers.map(counts), [{ table: 'eng_coverage', replaced: 0, inserted: 6 }]);
  const ours = await staff(project);
  assert.deepEqual((await read(project, ours, `/api/eng/summary?${RANGE}`)).coverage.length, 6);
  assert.deepEqual((await read(project, ours, '/api/eng/prs?from=2026-08-01&to=2026-08-31')).gaps.map((g) => g.months), [['2026-08'], ['2026-08'], ['2026-08']]);
});

test('each engineer’s machine sends its own use: a batch naming its login and covering it replaces that login’s rows alone', async () => {
  const c = await collector(project);
  const admin = await staff(project);
  const mine = (login) => USAGE.filter((u) => u.project === 'rainier' && u.login === login);
  const batch = (login, rows) => ({ table: 'eng_usage', project: 'rainier', login, from: FROM, to: TO, covers: [{ login }], rows });
  assert.deepEqual(await send(project, c, [batch('mateo', mine('mateo'))]), [{ table: 'eng_usage', replaced: 0, inserted: 7, covers: [{ login: 'mateo', replaced: 0 }] }]);
  assert.deepEqual((await send(project, c, [batch('adair', mine('adair'))])).map(counts), [{ table: 'eng_usage', replaced: 0, inserted: 7 }], 'the second machine wipes nothing of the first');
  const logins = async () => (await read(project, admin, `/api/eng/usage?${RANGE}`)).rows.map((r) => [r.login, r.sessions]);
  assert.deepEqual(await logins(), [['mateo', 20], ['adair', 10]]);
  // Sent again with fewer days, only that login's rows in the days are replaced.
  assert.deepEqual((await send(project, c, [batch('adair', mine('adair').slice(0, 2))])).map(counts), [{ table: 'eng_usage', replaced: 7, inserted: 2 }]);
  assert.deepEqual(await logins(), [['mateo', 20], ['adair', 4]]);
  // Without a login, a batch covering both is both logins'.
  const both = { ...batch('x', mine('mateo')), login: undefined, covers: [{ login: 'mateo' }, { login: 'adair' }] };
  assert.deepEqual(await send(project, c, [both]), [{ table: 'eng_usage', replaced: 9, inserted: 7, covers: [{ login: 'mateo', replaced: 7 }, { login: 'adair', replaced: 2 }] }]);
  assert.deepEqual(await logins(), [['mateo', 20]]);
  // A login's batch covering another login removes nothing of either: it holds its own login's alone.
  await send(project, c, [batch('adair', mine('adair'))]);
  assert.deepEqual((await send(project, c, [{ ...batch('adair', []), covers: [{ login: 'mateo' }] }])).map(counts), [{ table: 'eng_usage', replaced: 0, inserted: 0 }]);
  assert.deepEqual(await logins(), [['mateo', 20], ['adair', 10]]);
  assert.deepEqual((await project.db.pool.query("SELECT login FROM eng_batches WHERE table_name = 'eng_usage' ORDER BY at")).rows.map((r) => r.login), ['mateo', 'adair', 'adair', null, 'adair', 'adair']);
  // A row of another login's in a login's batch, or a login on another table, is refused.
  await refuseBatch(project, c, batch('adair', mine('mateo')), 'Row 1: login is not the batch’s login.');
  await refuseBatch(project, c, { ...batches('rainier').find((b) => b.table === 'eng_work'), login: 'adair' }, ENG_SAYS.loginTable);
  await refuseBatch(project, c, batch('not a login', []), ENG_SAYS.login);
});

test('covers changes none of the collector’s guards: its own project alone, its days, its login, its key; and a slice is said exactly', async () => {
  const c = await collector(project);
  await send(project, c, batches('rainier'));
  const before = await rows(project, 'eng_costs');
  const costs = batches('rainier').find((b) => b.table === 'eng_costs');
  // Another project's batch, or every project's, covering what this Tracker holds: refused, whatever it covers.
  for (const other of ['rook', null]) {
    const theirs = { ...batches(other).find((b) => b.table === 'eng_costs'), covers: costs.covers, rows: [] };
    assert.deepEqual(await project.json(await project.send(c, 'POST', '/api/eng/batch', theirs)), { status: 403, body: { error: ENG_SAYS.notOurs } }, String(other));
  }
  // Its rows still its project's and in its days, its keys still once.
  await refuseBatch(project, c, { ...costs, rows: [{ ...costs.rows[0], project: 'rook' }] }, 'Row 1: project is not the batch’s project.');
  await refuseBatch(project, c, { ...costs, rows: [{ ...costs.rows[0], day: '2026-11-25' }] }, 'Row 1: day is outside the batch’s from and to.');
  // A slice is the table's own, each column a value of its type, each once; a table by key covers nothing.
  await refuseBatch(project, c, { ...costs, covers: { provider: 'client', source: 'AWS' } }, ENG_SAYS.covers(['provider', 'source']));
  await refuseBatch(project, c, { ...costs, covers: [{ provider: 'client' }] }, ENG_SAYS.slice(1, 'source must be one of GitHub Actions, AWS, Anthropic, OpenAI, RunPod, Nimbus.'));
  await refuseBatch(project, c, { ...costs, covers: [{ provider: 'client', source: 'AWS', detail: 'rainier-prod' }] }, ENG_SAYS.slice(1, 'eng_costs has no slice by detail; its slices are { provider, source }.'));
  await refuseBatch(project, c, { ...costs, covers: [{ provider: 'Rainier Books', source: 'AWS' }] }, ENG_SAYS.slice(1, 'provider must be one of Fernway Studio, Ridgeline Labs, client.'));
  await refuseBatch(project, c, { ...costs, covers: [{ provider: 'client', source: 'AWS' }, { source: 'AWS', provider: 'client' }] }, ENG_SAYS.slice(2, 'it is slice 1 again.'));
  const work = batches('rainier').find((b) => b.table === 'eng_work');
  await refuseBatch(project, c, { ...work, covers: [{ repo: 'not a repo' }] }, ENG_SAYS.slice(1, 'repo must be a repository, owner/name.'));
  const people = batches('rainier').find((b) => b.table === 'eng_people');
  await refuseBatch(project, c, { ...people, covers: [] }, ENG_SAYS.coversTable(['eng_costs', 'eng_work', 'eng_usage', 'eng_prs', 'eng_deploys']));
  assert.equal(await rows(project, 'eng_costs'), before, 'nothing refused changed anything');

  // The key's own guards: over plain http a covered batch is refused before it is read, and a person can't send one.
  const post = (who, opts = {}) => project.call(who, '/api/eng/batch', { method: 'POST', body: JSON.stringify({ ...costs, rows: [] }), ...opts });
  assert.deepEqual(await project.json(await post(c, { headers: { 'X-Forwarded-Proto': 'http' } })), { status: 403, body: { error: KEY_SAYS.collectorPlainHttp } });
  assert.deepEqual(await project.json(await post(await staff(project))), { status: 403, body: { error: NOT_ALLOWED } });
  assert.equal(await rows(project, 'eng_costs'), before);
  // And what it may do, it does: its own project's covered slices emptied, in its own days.
  assert.deepEqual((await project.ok(await post(c))).replaced, before);
  assert.equal(await rows(project, 'eng_costs'), 0);
});

// ---- Who may ------------------------------------------------------------------------------

test('engineering is the team’s and admins’, at any email: a client, a signed-out caller and the collector read none of it', async () => {
  await send(project, await collector(project), batches('rainier'));
  const kate = await project.person('Kate', 'client', { email: 'kate@fernway.example' });
  const c = await collector(project, 'another collector');
  for (const path of READS) {
    for (const who of [kate, c]) assert.deepEqual(await project.json(await project.call(who, `${path}?${RANGE}`)), { status: 403, body: { error: NOT_ALLOWED } }, `${path} ${who.name ?? 'collector'}`);
    assert.equal((await project.call(null, path)).status, 401, path);
  }
  const abilities = async (who) => (await read(project, who, '/api/me')).person.abilities;
  assert.equal((await abilities(kate)).includes('eng.read'), false);
  assert.deepEqual(await abilities(c), ['eng.ingest']);

  // The team and admins, whatever their email, or none.
  for (const [role, email] of [['team', 'rina@ridgeline.example'], ['admin', 'adair@fernway-mail.example'], ['team', 'dev@rainier.example'], ['admin', 'pat@mail.example'], ['admin', undefined]]) {
    const person = await project.person(email ?? 'No email', role, { email });
    assert.ok((await abilities(person)).includes('eng.read'), email);
    for (const path of READS) assert.equal((await project.call(person, `${path}?${RANGE}`)).status, 200, `${path} ${email}`);
  }
  // Nor can a person send a batch: that is the collector’s alone.
  const ours = await staff(project);
  assert.deepEqual(await project.json(await project.send(ours, 'POST', '/api/eng/batch', batches('rainier')[0])), { status: 403, body: { error: NOT_ALLOWED } });
});

test('the collector’s key: https alone, its own and no one else’s, nothing but batches, and revoked by its script', async () => {
  const c = await collector(project);
  const batch = batches('rainier').find((b) => b.table === 'eng_deploys');
  const over = (proto) => ({ headers: { 'X-Forwarded-Proto': proto } });
  const post = (who, opts = {}) => project.call(who, '/api/eng/batch', { method: 'POST', body: JSON.stringify(batch), ...opts });

  // Over plain http (a proxy saying so, or no proxy and not this machine) it is refused, and nothing is kept.
  assert.deepEqual(await project.json(await post(c, over('http'))), { status: 403, body: { error: KEY_SAYS.collectorPlainHttp } });
  assert.equal(await rows(project, 'eng_deploys'), 0);
  assert.equal((await post(c, over('https'))).status, 200);
  assert.equal((await post(c)).status, 200, 'from this machine');

  // A key that isn't one, or a collector's key claimed with a person's prefix, is no one.
  const refused = { status: 401, body: { error: KEY_SAYS.collectorRefused } };
  assert.deepEqual(await project.json(await post({ key: 'pmc_short' })), refused);
  assert.deepEqual(await project.json(await post({ key: `pmc_${'0'.repeat(64)}` })), refused);
  assert.deepEqual(await project.json(await post({ key: c.key.replace('pmc_', 'pmp_') })), { status: 401, body: { error: KEY_SAYS.refused } });
  // A person's own key is never a collector's, even sent as one.
  const admin = await staff(project);
  const made = await project.ok(await project.send(admin, 'POST', '/api/me/keys', { label: 'laptop' }), 201);
  assert.deepEqual(await project.json(await post({ key: made.key.replace('pmp_', 'pmc_') })), refused);
  assert.deepEqual(await project.json(await post({ key: made.key })), { status: 403, body: { error: NOT_ALLOWED } });

  // It reads nothing of the project's, and makes no key.
  for (const path of ['/api/tracker', '/api/project', '/api/alerts', '/api/me/keys']) assert.equal((await project.call(c, path)).status, 403, path);
  assert.equal((await project.send(c, 'POST', '/api/me/keys', { label: 'more' })).status, 403);

  // Found again by its name, with a key from its hash; then every key of it revoked.
  const key = `pmc_${'ab'.repeat(32)}`;
  const { stdout } = await script(project, ['--name', 'collector'], `${createHash('sha256').update(key).digest('hex')} ${key.slice(-4)}\n`);
  assert.equal(stdout.trim(), 'Found the collector collector; its new key ends in abab.');
  assert.equal((await post({ key })).status, 200);
  assert.equal((await script(project, ['--name', 'collector', '--revoke'])).stdout.trim(), 'Revoked 2 live keys of the collector collector.');
  assert.deepEqual(await project.json(await post(c)), refused);
  assert.deepEqual(await project.json(await post({ key })), refused);
  assert.equal((await script(project, ['--name', 'nobody', '--revoke'])).stdout.trim(), 'Revoked 0 live keys of the collector nobody.');
  await assert.rejects(script(project, []), /usage/);
  await assert.rejects(script(project, ['--name', 'collector'], 'not a hash'), /usage/);
  await assert.rejects(script(project, ['--nme', 'collector']), /usage/);
  const people = (await project.db.pool.query("SELECT name, role FROM people WHERE role = 'collector'")).rows;
  assert.deepEqual(people, [{ name: 'collector', role: 'collector' }]);
});

test('no way in gives the collector’s role: not an invite, not a change of role, not the host’s link', async () => {
  const admin = await staff(project);
  assert.equal((await project.send(admin, 'POST', '/api/people/invites', { email: 'bot@fernway.example', name: 'Bot', role: 'collector' })).status, 400);
  assert.equal((await project.send(admin, 'POST', '/api/people/passwords', { email: 'bot@fernway.example', name: 'Bot', role: 'collector' })).status, 400);
  const invited = await project.ok(await project.send(admin, 'POST', '/api/people/invites', { email: 'pat@fernway.example', name: 'Pat', role: 'team' }), 201);
  assert.equal((await project.send(admin, 'PATCH', `/api/people/${invited.person.id}`, { role: 'collector' })).status, 400);
  const signed = await project.open(project.link({ sub: 'x', name: 'X', role: 'collector' }));
  assert.deepEqual([signed.status, signed.location], [303, '/sign-in-failed']);
});

test('a batch that’s wrong is refused in words, and changes nothing', async () => {
  const c = await collector(company);
  const week = batches();
  const costs = week.find((b) => b.table === 'eng_costs');
  const refuse = async (body, error, status = 400) => assert.deepEqual(await company.json(await company.send(c, 'POST', '/api/eng/batch', body)), { status, body: { error } });

  await refuse({ ...costs, table: 'people' }, ENG_SAYS.table(ENG_TABLE_NAMES));
  // A cost is a bill: a subscription's list price, sent as a cost, is refused.
  await refuse({ ...costs, rows: [{ ...costs.rows[0], source: 'Claude Code' }] }, 'Row 1: source must be one of GitHub Actions, AWS, Anthropic, OpenAI, RunPod, Nimbus.');
  await refuse({ ...costs, rows: [...costs.rows.slice(0, 2), { ...costs.rows[2], usd: '12.50' }] }, 'Row 3: usd must be a number from -1000000000 to 1000000000.');
  await refuse({ ...costs, rows: [{ ...costs.rows[0], day: '2026-11-25' }] }, 'Row 1: day is outside the batch’s from and to.');
  await refuse({ ...costs, rows: [costs.rows[0], costs.rows[0]] }, 'Row 2: its key (day, project, provider, source, category, detail) is row 1’s too.');
  await refuse({ ...costs, from: TO, to: FROM }, ENG_SAYS.order);
  const people = week.find((b) => b.table === 'eng_people');
  await refuse({ ...people, rows: Array.from({ length: ENG_BATCH_MAX_ROWS + 1 }, (_, i) => ({ login: `p${i}`, name: 'P', company: 'other', kind: 'person' })) }, ENG_SAYS.rows);
  const bad = await company.call(c, '/api/eng/batch', { method: 'POST', body: '{"table": ', headers: { 'Content-Type': 'application/json' } });
  assert.equal(bad.status, 400);
  for (const b of week) assert.equal(await rows(company, b.table), 0, b.table);
  assert.equal(await rows(company, 'eng_batches'), 0);

  // A batch of the most rows is taken whole.
  const most = Array.from({ length: ENG_BATCH_MAX_ROWS }, (_, i) => ({ login: `p${i}`, name: 'P', company: 'other', kind: 'person' }));
  assert.deepEqual(await company.ok(await company.send(c, 'POST', '/api/eng/batch', { ...people, rows: most })), { table: 'eng_people', replaced: 0, inserted: ENG_BATCH_MAX_ROWS, covers: [] });
});

test('a read that asks wrongly is refused in words', async () => {
  const admin = await staff(company);
  const refuse = async (query, error) => assert.deepEqual(await company.json(await company.call(admin, `/api/eng/velocity?${query}`)), { status: 400, body: { error } });
  await refuse('from=2026-11-31', ENG_SAYS.day('from'));
  await refuse('from=2025-01-01&to=2026-11-24', ENG_SAYS.span);
  await refuse(`${RANGE}&project=Raise%20Away`, ENG_SAYS.project);
  await refuse(`${RANGE}&by=team`, ENG_SAYS.by);
  await refuse(`${RANGE}&login=a%20b`, ENG_SAYS.login);
  await refuse(`${RANGE}&view=all`, ENG_SAYS.view);
  await refuse(`${RANGE}&q=${'x'.repeat(201)}`, ENG_SAYS.q);
  // A parameter given twice comes as a list, not words: refused, never read as one.
  await refuse(`${RANGE}&q=rook&q=rainier`, ENG_SAYS.q);
  await refuse(`${RANGE}&login=mateo&login=rina`, ENG_SAYS.login);
  // Nothing sent yet: every sum is nothing, said as such.
  const empty = await read(company, admin, `/api/eng/summary?${RANGE}`);
  assert.deepEqual([empty.costs.total, empty.velocity.people, empty.freshness.eng_costs, empty.projects], [0, 0, null, []]);
  const none = await read(company, admin, `/api/eng/velocity?${RANGE}`);
  assert.deepEqual([none.rows, none.totals.prsMerged, none.totals.medianMergeHours, none.dora.deploys, none.dora.changeFailureRate], [[], 0, null, 0, null]);
});
