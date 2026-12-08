// Engineering's rules (`server/eng.js`), as functions on values: what a collector's batch may hold,
// what a read may ask, and how the answers are shaped from the store's sums. The calls are
// integration/eng.test.js's.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ENG_BATCH_MAX_ROWS,
  ENG_MAX_COVERS,
  ENG_PRS_MAX,
  ENG_SAYS,
  ENG_SLICED_TABLES,
  ENG_TABLES,
  ENG_TABLE_NAMES,
  NO_COVERAGE,
  batchAnswer,
  DEFAULT_ENG_NAMES,
  DEFAULT_ENG_TIME_ZONE,
  cents,
  companiesOf,
  costsAnswer,
  coverageAnswer,
  daysBetween,
  doraAnswer,
  engNamesOf,
  engTimeZoneOf,
  gapsOf,
  likePattern,
  moneyOf,
  monthsBetween,
  parseBatch,
  parseCovers,
  parseEngQuery,
  parseRow,
  providersOf,
  prsAnswer,
  summaryAnswer,
  todayOf,
  tokensAnswer,
  usageAnswer,
  velocityAnswer,
} from '../server/eng.js';
import { mountEng } from '../server/engRoutes.js';
import { createEngStore } from '../server/engStore.js';
import { NAMES } from './fixtures/eng-week.js';

const COMPANY = { mode: 'company', engNames: NAMES };
const PROJECT = { mode: 'project', engProject: 'rainier', engNames: NAMES };
const cost = (more = {}) => ({ day: '2026-11-18', project: 'rainier', provider: 'client', source: 'AWS', category: 'EC2', usd: 50, ...more });
const batch = (more = {}) => ({ table: 'eng_costs', project: 'rainier', from: '2026-11-18', to: '2026-11-24', rows: [cost()], ...more });
const pr = (more = {}) => ({ repo: 'fernway/rook', number: 1, project: 'rook', url: 'https://github.com/fernway/rook/pull/1', author: 'mateo', created_at: '2026-11-18T10:00:00-05:00', ...more });

// ---- Names -------------------------------------------------------------------------------

test('engineering’s names: the defaults where a Tracker gives none, either part left out its default, wrong ones said', () => {
  assert.deepEqual(engNamesOf(undefined).value, DEFAULT_ENG_NAMES);
  assert.deepEqual(engNamesOf(null).value, DEFAULT_ENG_NAMES);
  assert.deepEqual(engNamesOf(NAMES).value, NAMES);
  assert.deepEqual(engNamesOf({ organizations: ['Alder Works'] }).value, { organizations: ['Alder Works'], sources: DEFAULT_ENG_NAMES.sources });
  assert.deepEqual(engNamesOf({ organizations: [], sources: [] }).errors.length, 2, 'every wrong one at once');
  assert.deepEqual(providersOf(NAMES), ['Fernway Studio', 'Ridgeline Labs', 'client']);
  assert.deepEqual(companiesOf(NAMES), ['Fernway Studio', 'Ridgeline Labs', 'client', 'other']);
});

test('the pages’ names are the server’s: the same defaults, and a list one takes the other takes', async () => {
  const pages = await import('../web/src/lib/eng.ts');
  assert.deepEqual(pages.DEFAULT_ENG_NAMES, DEFAULT_ENG_NAMES);
  assert.deepEqual(pages.providersOf(NAMES), providersOf(NAMES));
  const takes = (given) => {
    try {
      pages.engNamesFrom(undefined, given);
      return true;
    } catch {
      return false;
    }
  };
  for (const given of [
    NAMES,
    { organizations: ['A'] },
    { sources: ['AWS'] },
    {},
    [],
    'A',
    { organizations: [] },
    { organizations: ['client'] },
    { organizations: ['other'] },
    { organizations: ['A', 'A'] },
    { organizations: ['A '] },
    { organizations: ['x'.repeat(100)] },
    { organizations: ['x'.repeat(101)] },
    { organizations: Array.from({ length: 50 }, (_, i) => `O${i}`) },
    { organizations: Array.from({ length: 51 }, (_, i) => `O${i}`) },
    { sources: ['client', 'other'] },
    { sources: [] },
    { teams: [] },
  ]) {
    assert.equal(takes(given), engNamesOf(given).value !== undefined, JSON.stringify(given)?.slice(0, 80));
    if (takes(given)) assert.deepEqual(pages.engNamesFrom(undefined, given), engNamesOf(given).value);
  }
});

test('the calls are mounted on a Tracker whose settings hold its names, and on no other', () => {
  const app = { get() {}, post() {} };
  const needs = () => (req, res, next) => next();
  assert.throws(() => mountEng(app, { config: { mode: 'project' }, engStore: {}, needs, now: () => new Date() }), /no Engineering names/);
  assert.doesNotThrow(() => mountEng(app, { config: PROJECT, engStore: {}, needs, now: () => new Date() }));
});

test('a column of names is checked against the Tracker’s names, and its error says them', () => {
  const one = { organizations: ['Alder Works'], sources: ['AWS'] };
  assert.ok(parseRow('eng_costs', cost({ provider: 'Alder Works' }), one).value);
  assert.deepEqual(parseRow('eng_costs', cost({ provider: 'Fernway Studio' }), one), { error: 'provider must be one of Alder Works, client.' });
  assert.deepEqual(parseRow('eng_costs', cost({ source: 'Nimbus' }), one), { error: 'source must be one of AWS.' });
  assert.deepEqual(parseRow('eng_projects', { id: 'rainier', name: 'R' }, one), { error: 'owner is missing: one of Alder Works.' });
  assert.deepEqual(parseRow('eng_people', { login: 'x', name: 'X', company: 'Fernway Studio', kind: 'person' }, one), { error: 'company must be one of Alder Works, client, other.' });
  assert.deepEqual(parseCovers('eng_costs', [{ provider: 'Fernway Studio', source: 'AWS' }], one), { error: ENG_SAYS.slice(1, 'provider must be one of Alder Works, client.') });
  assert.ok(parseBatch(batch({ rows: [cost({ source: 'Nimbus' })] }), PROJECT).value, 'a batch is checked against its Tracker’s names');
  assert.equal(parseBatch(batch({ rows: [cost({ source: 'Nimbus' })] }), { ...PROJECT, engNames: undefined }).error, ENG_SAYS.row(1, `source must be one of ${DEFAULT_ENG_NAMES.sources.join(', ')}.`), 'none: the defaults');
  assert.deepEqual(moneyOf({ 'Alder Works': 2, client: 1 }, 'project', one), { byProvider: { 'Alder Works': 2, client: 1 }, ours: 2, total: 3 });
});

// ---- Rows --------------------------------------------------------------------------------

test('a row keeps every column of its table, its default where one is left out, null where it may be', () => {
  assert.deepEqual(parseRow('eng_costs', cost(), NAMES).value, { day: '2026-11-18', project: 'rainier', provider: 'client', source: 'AWS', category: 'EC2', detail: '', usd: 50, quantity: null, unit: null, estimated: false });
  const work = parseRow('eng_work', { day: '2026-11-18', project: 'rook', repo: 'fernway/rook', login: 'mateo', commits: 3, claude_commits: 2 }, NAMES).value;
  assert.deepEqual([work.commits, work.claude_commits, work.prs_merged, work.merge_hours_sum, work.add_other], [3, 2, 0, 0, 0]);
  assert.equal(Object.keys(work).length, Object.keys(ENG_TABLES.eng_work.columns).length);
  const made = parseRow('eng_prs', pr(), NAMES).value;
  assert.deepEqual([made.created_at, made.merged_at, made.title, made.kinds, made.reviewers], ['2026-11-18T15:00:00.000Z', null, '', { code: 0, tests: 0, docs: 0, config: 0, gen: 0 }, []]);
  made.kinds.code = 9;
  assert.equal(ENG_TABLES.eng_prs.columns.kinds.default.code, 0, 'a default is never shared');
  assert.deepEqual(parseRow('eng_prs', pr({ kinds: { code: 5 }, reviewers: ['a', 'dependabot[bot]'], merged_at: '2026-11-18T16:00:00Z', merged_by: 'b' }), NAMES).value.kinds, { code: 5, tests: 0, docs: 0, config: 0, gen: 0 });
  assert.deepEqual(parseRow('eng_people', { login: 'rina', name: 'Rina', email: ' Rina@Ridgeline.example ', company: 'Ridgeline Labs', kind: 'person' }, NAMES).value.email, 'rina@ridgeline.example');
  assert.equal(parseRow('eng_projects', { id: 'rainier', name: 'Rainier Books', client: null, owner: 'Fernway Studio' }, NAMES).value.shared, false);
  // A month's coverage is kept as its first day, written either way.
  for (const month of ['2026-10', '2026-10-01']) assert.deepEqual(parseRow('eng_coverage', { month, source: 'AWS', level: 'billing-only' }, NAMES).value, { month: '2026-10-01', source: 'AWS', level: 'billing-only', note: null });
  // A day's use of Claude Code may run to billions of cache tokens.
  assert.deepEqual(parseRow('eng_usage', { day: '2026-11-18', project: 'rook', login: 'mateo', tool: 'Claude Code', cache_read_tokens: 5_000_000_000, list_usd: 512.5 }, NAMES).value, {
    day: '2026-11-18', project: 'rook', login: 'mateo', tool: 'Claude Code', sessions: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 5_000_000_000, cache_write_tokens: 0, list_usd: 512.5,
  });
});

test('a row that isn’t its table’s is refused, saying which column and what it must be', () => {
  const cases = [
    ['eng_costs', null, 'a row is an object of its columns.'],
    ['eng_costs', [1], 'a row is an object of its columns.'],
    ['eng_costs', cost({ dollars: 3 }), 'eng_costs has no column dollars.'],
    ['eng_costs', cost({ usd: undefined }), 'usd is missing: a number from -1000000000 to 1000000000.'],
    ['eng_costs', cost({ usd: Number.NaN }), 'usd must be a number from -1000000000 to 1000000000.'],
    ['eng_costs', cost({ usd: 2e9 }), 'usd must be a number from -1000000000 to 1000000000.'],
    ['eng_costs', cost({ provider: 'Rainier Books' }), 'provider must be one of Fernway Studio, Ridgeline Labs, client.'],
    ['eng_costs', cost({ source: 'People' }), 'source must be one of GitHub Actions, AWS, Anthropic, OpenAI, RunPod, Nimbus.'],
    ['eng_costs', cost({ source: 'Claude Code' }), 'source must be one of GitHub Actions, AWS, Anthropic, OpenAI, RunPod, Nimbus.'],
    ['eng_usage', { day: '2026-11-18', project: 'rook', login: 'x', tool: 'Cursor' }, 'tool must be one of Claude Code.'],
    ['eng_usage', { day: '2026-11-18', project: 'rook', login: 'x', tool: 'Claude Code', input_tokens: 1.5 }, 'input_tokens must be a whole number, 0 or more.'],
    ['eng_usage', { day: '2026-11-18', project: 'rook', login: 'x', tool: 'Claude Code', cache_read_tokens: 2 ** 53 }, 'cache_read_tokens must be a whole number, 0 or more.'],
    ['eng_usage', { day: '2026-11-18', project: 'rook', login: 'x', tool: 'Claude Code', list_usd: -1 }, 'list_usd must be a number from 0 to 1000000000.'],
    ['eng_costs', cost({ day: '2026-02-30' }), 'day must be a day, YYYY-MM-DD.'],
    ['eng_costs', cost({ day: 20261118 }), 'day must be a day, YYYY-MM-DD.'],
    ['eng_costs', cost({ project: 'Rainier Books' }), 'project must be a project’s id.'],
    ['eng_costs', cost({ category: '' }), 'category must be text, 1 to 100 characters.'],
    ['eng_costs', cost({ estimated: 'yes' }), 'estimated must be true or false.'],
    ['eng_work', { day: '2026-11-18', project: 'rook', repo: 'rook', login: 'x' }, 'repo must be a repository, owner/name.'],
    ['eng_work', { day: '2026-11-18', project: 'rook', repo: 'a/b', login: 'has space' }, 'login must be a GitHub login.'],
    ['eng_work', { day: '2026-11-18', project: 'rook', repo: 'a/b', login: 'x', commits: -1 }, 'commits must be a whole number, 0 or more.'],
    ['eng_work', { day: '2026-11-18', project: 'rook', repo: 'a/b', login: 'x', commits: 1.5 }, 'commits must be a whole number, 0 or more.'],
    ['eng_work', { day: '2026-11-18', project: 'rook', repo: 'a/b', login: 'x', commits: 1, claude_commits: 2 }, 'claude_commits can’t be more than commits.'],
    ['eng_prs', pr({ number: 0 }), 'number must be a whole number, 1 or more.'],
    ['eng_prs', pr({ url: 'http://github.com/x' }), 'url must be an https address.'],
    ['eng_prs', pr({ url: 'not a url' }), 'url must be an https address.'],
    ['eng_prs', pr({ url: `https://x.example/${'a'.repeat(500)}` }), 'url must be an https address.'],
    ['eng_prs', pr({ created_at: '2026-11-18 10:00' }), 'created_at must be a time, ISO 8601 with its zone.'],
    ['eng_prs', pr({ created_at: '2026-11-18T10:00:00' }), 'created_at must be a time, ISO 8601 with its zone.'],
    ['eng_prs', pr({ created_at: '2026-13-18T10:00:00Z' }), 'created_at must be a time, ISO 8601 with its zone.'],
    ['eng_prs', pr({ merged_at: '2026-11-17T10:00:00Z' }), 'merged_at can’t be before created_at.'],
    ['eng_prs', pr({ merged_by: 'x' }), 'merged_by needs merged_at.'],
    ['eng_prs', pr({ kinds: { code: 1, binary: 2 } }), 'kinds must be an object of code, tests, docs, config and gen, each a whole number, 0 or more.'],
    ['eng_prs', pr({ kinds: { code: -1 } }), 'kinds must be an object of code, tests, docs, config and gen, each a whole number, 0 or more.'],
    ['eng_prs', pr({ kinds: [] }), 'kinds must be an object of code, tests, docs, config and gen, each a whole number, 0 or more.'],
    ['eng_prs', pr({ reviewers: ['a b'] }), 'reviewers must be a list of at most 100 GitHub logins.'],
    ['eng_prs', pr({ reviewers: 'a' }), 'reviewers must be a list of at most 100 GitHub logins.'],
    ['eng_people', { login: 'x', name: 'X', email: 'nope', company: 'client', kind: 'person' }, 'email must be an email address.'],
    ['eng_people', { login: 'x', name: 'X', company: 'client', kind: 'robot' }, 'kind must be one of person, agent, bot.'],
    ['eng_work', { day: '2026-11-18', project: 'rook', repo: 'a/b', login: 'x', add_other: -5 }, 'add_other must be a whole number, 0 or more.'],
    ['eng_coverage', { month: '2026-10-02', source: 'AWS', level: 'x' }, 'month must be a month, YYYY-MM (or its first day, YYYY-MM-01).'],
    ['eng_coverage', { month: '2026-13', source: 'AWS', level: 'x' }, 'month must be a month, YYYY-MM (or its first day, YYYY-MM-01).'],
    ['eng_coverage', { month: 202610, source: 'AWS', level: 'x' }, 'month must be a month, YYYY-MM (or its first day, YYYY-MM-01).'],
    ['eng_coverage', { month: '2026-10', source: '', level: 'x' }, 'source must be text, 1 to 100 characters.'],
    ['eng_coverage', { month: '2026-10', source: 'AWS' }, 'level is missing: text, 1 to 100 characters.'],
  ];
  for (const [table, row, error] of cases) assert.deepEqual(parseRow(table, row, NAMES), { error }, `${table} ${JSON.stringify(row)}`);
});

// ---- Batches -----------------------------------------------------------------------------

test('a batch names its table, its project, its days and its rows, and nothing else', () => {
  const cases = [
    [null, ENG_SAYS.shape],
    [[batch()], ENG_SAYS.shape],
    [batch({ extra: 1 }), ENG_SAYS.shape],
    [batch({ table: 'eng_batches' }), ENG_SAYS.table(ENG_TABLE_NAMES)],
    [batch({ table: 'constructor' }), ENG_SAYS.table(ENG_TABLE_NAMES)],
    [batch({ project: 'Rainier Books' }), ENG_SAYS.project],
    [batch({ project: 7 }), ENG_SAYS.project],
    [batch({ from: '2026-11-31' }), ENG_SAYS.day('from')],
    [batch({ to: undefined }), ENG_SAYS.day('to')],
    [batch({ from: '2026-11-25' }), ENG_SAYS.order],
    [batch({ from: '2025-11-23' }), ENG_SAYS.span],
    [batch({ rows: {} }), ENG_SAYS.rows],
    [batch({ rows: Array.from({ length: ENG_BATCH_MAX_ROWS + 1 }) }), ENG_SAYS.rows],
  ];
  for (const [body, error] of cases) assert.deepEqual(parseBatch(body, PROJECT), { status: 400, error }, JSON.stringify(body)?.slice(0, 120));
  assert.deepEqual(parseBatch(batch({ from: '2025-11-24' }), PROJECT).value.from, '2025-11-24', 'a year and a day is the most');
});

test('a batch of use may name its login, and then holds that login’s rows alone; no other table takes one', () => {
  const use = (login) => ({ day: '2026-11-18', project: 'rainier', login, tool: 'Claude Code', sessions: 1 });
  const usage = (more) => ({ table: 'eng_usage', project: 'rainier', from: '2026-11-18', to: '2026-11-24', rows: [use('rina')], ...more });
  assert.equal(parseBatch(usage(), PROJECT).value.login, null);
  assert.equal(parseBatch(usage({ login: 'rina' }), PROJECT).value.login, 'rina');
  assert.equal(parseBatch(usage({ login: null }), PROJECT).value.login, null);
  assert.deepEqual(parseBatch(usage({ login: 'adair' }), PROJECT), { status: 400, error: ENG_SAYS.row(1, 'login is not the batch’s login.') });
  assert.deepEqual(parseBatch(usage({ login: 'a b' }), PROJECT), { status: 400, error: ENG_SAYS.login });
  assert.deepEqual(parseBatch(usage({ login: 7 }), PROJECT), { status: 400, error: ENG_SAYS.login });
  assert.deepEqual(parseBatch(batch({ login: 'rina' }), PROJECT), { status: 400, error: ENG_SAYS.loginTable });
  // Coverage has no project: a project's Tracker takes its batch, named for its project.
  assert.ok(parseBatch({ table: 'eng_coverage', project: 'rainier', from: '2026-11-18', to: '2026-11-18', rows: [{ month: '2026-01', source: 'AWS', level: 'billing-only' }] }, PROJECT).value);
});

test('a project’s Tracker takes its own project’s batches alone; one that names none takes none; the company’s takes any', () => {
  assert.deepEqual(parseBatch(batch(), PROJECT).value.rows.length, 1);
  assert.deepEqual(parseBatch(batch({ project: 'rook', rows: [cost({ project: 'rook' })] }), PROJECT), { status: 403, error: ENG_SAYS.notOurs });
  assert.deepEqual(parseBatch(batch({ project: null }), PROJECT), { status: 403, error: ENG_SAYS.notOurs });
  assert.deepEqual(parseBatch(batch(), { mode: 'project' }), { status: 409, error: ENG_SAYS.noProject });
  assert.deepEqual(parseBatch(batch(), undefined), { status: 409, error: ENG_SAYS.noProject });
  assert.equal(parseBatch(batch({ project: null, rows: [cost(), cost({ project: 'rook' })] }), COMPANY).value.project, null);
  const { value } = parseBatch({ table: 'eng_people', from: '2026-11-18', to: '2026-11-24', rows: [] }, COMPANY);
  assert.deepEqual(value, { table: 'eng_people', project: null, login: null, from: '2026-11-18', to: '2026-11-24', covers: [], rows: [] }, 'project left out is every project');
});

test('a batch’s rows are its project’s, in its days, each key once', () => {
  const row = (n, what) => ({ status: 400, error: ENG_SAYS.row(n, what) });
  assert.deepEqual(parseBatch(batch({ rows: [cost(), cost({ usd: 'x' })] }), PROJECT), row(2, 'usd must be a number from -1000000000 to 1000000000.'));
  assert.deepEqual(parseBatch(batch({ rows: [cost({ project: 'rook' })] }), PROJECT), row(1, 'project is not the batch’s project.'));
  assert.deepEqual(parseBatch(batch({ rows: [cost({ day: '2026-11-25' })] }), PROJECT), row(1, 'day is outside the batch’s from and to.'));
  assert.deepEqual(parseBatch(batch({ rows: [cost({ day: '2026-11-17' })] }), PROJECT), row(1, 'day is outside the batch’s from and to.'));
  assert.deepEqual(parseBatch(batch({ rows: [cost(), cost({ detail: 'x' }), cost({ usd: 1 })] }), PROJECT), row(3, 'its key (day, project, provider, source, category, detail) is row 1’s too.'));
  // A project's own row is its id; people have no project; PRs aren't by day.
  const projects = { table: 'eng_projects', project: 'rainier', from: '2026-11-18', to: '2026-11-18' };
  assert.deepEqual(parseBatch({ ...projects, rows: [{ id: 'rook', name: 'Rook', owner: 'Fernway Studio' }] }, PROJECT), row(1, 'id is not the batch’s project.'));
  assert.ok(parseBatch({ ...projects, table: 'eng_people', rows: [{ login: 'x', name: 'X', company: 'client', kind: 'person' }] }, PROJECT).value);
  assert.ok(parseBatch({ ...projects, table: 'eng_prs', rows: [pr({ project: 'rainier', created_at: '2026-01-01T00:00:00Z' })] }, PROJECT).value);
  assert.deepEqual(parseBatch({ ...projects, table: 'eng_prs', rows: [pr({ project: 'rainier' }), pr({ project: 'rainier', title: 'again' })] }, PROJECT), row(2, 'its key (repo, number) is row 1’s too.'));
});

test('a batch says the slices it covers, each the table’s own and once; left out, it covers none', () => {
  // The slices: a bill by provider and source, work, PRs and deploys by repository, use by login; a table by key has none.
  assert.deepEqual(Object.fromEntries(ENG_SLICED_TABLES.map((t) => [t, ENG_TABLES[t].slices])), {
    eng_costs: ['provider', 'source'],
    eng_work: ['repo'],
    eng_usage: ['login'],
    eng_prs: ['repo'],
    eng_deploys: ['repo'],
  });
  for (const t of ['eng_projects', 'eng_people', 'eng_coverage']) assert.equal(ENG_TABLES[t].slices, undefined, t);

  assert.deepEqual(parseBatch(batch(), PROJECT).value.covers, [], 'left out: none');
  assert.deepEqual(parseBatch(batch({ covers: null }), PROJECT).value.covers, []);
  assert.deepEqual(parseBatch(batch({ covers: [{ source: 'AWS', provider: 'client' }, { provider: 'Ridgeline Labs', source: 'AWS' }] }), PROJECT).value.covers, [
    { provider: 'client', source: 'AWS' },
    { provider: 'Ridgeline Labs', source: 'AWS' },
  ]);
  // A row needn't be in a slice the batch covers: it is added or updated, and removes nothing.
  assert.equal(parseBatch(batch({ covers: [{ provider: 'Ridgeline Labs', source: 'AWS' }] }), PROJECT).value.rows.length, 1);
  assert.deepEqual(parseCovers('eng_work', [{ repo: 'fernway/rook' }], NAMES), { value: [{ repo: 'fernway/rook' }] });
  assert.deepEqual(parseCovers('eng_usage', [{ login: 'dependabot[bot]' }], NAMES), { value: [{ login: 'dependabot[bot]' }] });
  assert.equal(parseCovers('eng_prs', Array.from({ length: ENG_MAX_COVERS }, (_, i) => ({ repo: `a/r${i}` })), NAMES).value.length, ENG_MAX_COVERS);

  const slice = (n, what) => ({ error: ENG_SAYS.slice(n, what) });
  const cases = [
    ['eng_people', [], { error: ENG_SAYS.coversTable(ENG_SLICED_TABLES) }],
    ['eng_coverage', [{ source: 'AWS' }], { error: ENG_SAYS.coversTable(ENG_SLICED_TABLES) }],
    ['eng_costs', { provider: 'client', source: 'AWS' }, { error: ENG_SAYS.covers(['provider', 'source']) }],
    ['eng_costs', 'everything', { error: ENG_SAYS.covers(['provider', 'source']) }],
    ['eng_work', Array.from({ length: ENG_MAX_COVERS + 1 }, (_, i) => ({ repo: `a/r${i}` })), { error: ENG_SAYS.covers(['repo']) }],
    ['eng_costs', [null], slice(1, 'a slice is { provider, source }.')],
    ['eng_costs', [['client', 'AWS']], slice(1, 'a slice is { provider, source }.')],
    ['eng_costs', [{ provider: 'client', source: 'AWS' }, { provider: 'client' }], slice(2, 'source must be one of GitHub Actions, AWS, Anthropic, OpenAI, RunPod, Nimbus.')],
    ['eng_costs', [{ provider: 'client', source: null }], slice(1, 'source must be one of GitHub Actions, AWS, Anthropic, OpenAI, RunPod, Nimbus.')],
    ['eng_costs', [{ provider: 'Rainier Books', source: 'AWS' }], slice(1, 'provider must be one of Fernway Studio, Ridgeline Labs, client.')],
    ['eng_costs', [{ provider: 'client', source: 'Claude Code' }], slice(1, 'source must be one of GitHub Actions, AWS, Anthropic, OpenAI, RunPod, Nimbus.')],
    ['eng_costs', [{ provider: 'client', source: 'AWS', day: '2026-11-18' }], slice(1, 'eng_costs has no slice by day; its slices are { provider, source }.')],
    ['eng_costs', [{ provider: 'client', source: 'AWS' }, { source: 'AWS', provider: 'client' }], slice(2, 'it is slice 1 again.')],
    ['eng_work', [{ repo: 'rook' }], slice(1, 'repo must be a repository, owner/name.')],
    ['eng_work', [{ project: 'rook' }], slice(1, 'eng_work has no slice by project; its slices are { repo }.')],
    ['eng_usage', [{ login: 'a b' }], slice(1, 'login must be a GitHub login.')],
  ];
  for (const [table, covers, want] of cases) assert.deepEqual(parseCovers(table, covers, NAMES), want, `${table} ${JSON.stringify(covers)?.slice(0, 80)}`);
  // In a batch, a fault in covers is the batch's, before its rows are read.
  assert.deepEqual(parseBatch(batch({ covers: [{ provider: 'client' }], rows: [{}] }), PROJECT), { status: 400, error: ENG_SAYS.slice(1, 'source must be one of GitHub Actions, AWS, Anthropic, OpenAI, RunPod, Nimbus.') });
  assert.deepEqual(parseBatch({ table: 'eng_people', from: '2026-11-18', to: '2026-11-24', covers: [], rows: [] }, COMPANY), { status: 400, error: ENG_SAYS.coversTable(ENG_SLICED_TABLES) });
  // Its answer says what each slice removed.
  assert.deepEqual(batchAnswer({ table: 'eng_costs', replaced: 3, inserted: 2, covers: [{ provider: 'client', source: 'AWS', replaced: 3 }], extra: 1 }), {
    table: 'eng_costs', replaced: 3, inserted: 2, covers: [{ provider: 'client', source: 'AWS', replaced: 3 }],
  });
});

// ---- Reads -------------------------------------------------------------------------------

test('a read asks for a range of days, the week to today unless it says; a project on the company’s Tracker; a view; a grouping', () => {
  const today = '2026-11-24';
  const ask = (query, config = COMPANY) => parseEngQuery(query, config, { today });
  assert.deepEqual(ask({}).value, { from: '2026-11-18', to: '2026-11-24', project: null, view: 'project', by: 'person', login: null, q: null });
  assert.deepEqual(ask(undefined).value, ask({}).value);
  assert.deepEqual(ask({ from: '', to: '', project: '', view: '', by: '', login: '', q: '' }).value, ask({}).value, 'empty is left out');
  assert.deepEqual(ask({ to: '2026-11-04' }).value.from, '2026-10-29');
  assert.deepEqual(ask({ from: '2026-11-01' }).value, { ...ask({}).value, from: '2026-11-01' });
  assert.deepEqual(ask({ project: 'rainier', view: 'portfolio', by: 'company', q: '  rook ' }).value, { ...ask({}).value, project: 'rainier', view: 'portfolio', by: 'company', q: 'rook' });
  assert.deepEqual(ask({ login: 'mateo', by: 'project' }).value.by, 'person', 'one person is by person');
  assert.equal(ask({ q: '   ' }).value.q, null);
  // A project's Tracker is its project's, whatever is asked; the portfolio is the company's.
  assert.equal(ask({ project: 'rook' }, PROJECT).value.project, 'rainier');
  assert.equal(ask({}, { mode: 'project' }).value.project, null);
  for (const [query, error, config] of [
    [{ from: '2026-11-25' }, ENG_SAYS.order],
    [{ from: ['2026-11-01', '2026-11-02'] }, ENG_SAYS.day('from')],
    [{ to: 'today' }, ENG_SAYS.day('to')],
    [{ from: '2025-01-01' }, ENG_SAYS.span],
    [{ project: 'Rainier Books' }, ENG_SAYS.project],
    [{ project: ['rook'] }, ENG_SAYS.project],
    [{ view: 'portfolio' }, ENG_SAYS.view, PROJECT],
    [{ view: 'all' }, ENG_SAYS.view],
    [{ by: 'team' }, ENG_SAYS.by],
    [{ login: 'a b' }, ENG_SAYS.login],
    [{ login: ['a'] }, ENG_SAYS.login],
    [{ q: 'x'.repeat(201) }, ENG_SAYS.q],
    [{ q: ['x'] }, ENG_SAYS.q],
    [{ q: ['rook', 'rainier'] }, ENG_SAYS.q],
    [{ q: { length: 1 } }, ENG_SAYS.q],
    [{ view: ['project'] }, ENG_SAYS.view],
    [{ by: ['person'] }, ENG_SAYS.by],
  ]) assert.deepEqual(ask(query, config), { error }, JSON.stringify(query));
});

test('today is the day where work is counted, Eastern unless the Tracker counts it elsewhere', () => {
  assert.equal(todayOf(new Date('2026-11-25T03:00:00Z')), '2026-11-24');
  assert.equal(todayOf(new Date('2026-11-25T05:00:00Z')), '2026-11-25');
  assert.equal(todayOf(new Date('2026-07-01T03:59:00Z')), '2026-06-30', 'in summer too');
  assert.equal(todayOf(new Date('2026-11-25T03:00:00Z'), 'UTC'), '2026-11-25');
  assert.equal(todayOf(new Date('2026-11-24T16:00:00Z'), 'Asia/Tokyo'), '2026-11-25');
});

test('the time zone work is counted in: ENG_TIME_ZONE’s name, the default where unset; a name no zone has is refused', () => {
  assert.equal(DEFAULT_ENG_TIME_ZONE, 'America/New_York');
  for (const text of [undefined, null, '', '   ']) assert.deepEqual(engTimeZoneOf(text), { value: DEFAULT_ENG_TIME_ZONE }, String(text));
  for (const zone of ['UTC', 'Europe/Berlin', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5']) assert.deepEqual(engTimeZoneOf(` ${zone} `), { value: zone }, zone);
  const refused = { errors: ['ENG_TIME_ZONE must be a time zone’s name (America/New_York, Europe/Berlin, UTC): the one work’s days are counted in.'] };
  for (const text of ['Mars/Olympus', "UTC'; DROP TABLE eng_prs; --", 'Europe/', '/UTC', 'a/b/c/d', 'Eastern Time']) assert.deepEqual(engTimeZoneOf(text), refused, text);
});

test('the store counts in a time zone’s name alone', () => {
  assert.throws(() => createEngStore({ pool: {} }, { timeZone: "UTC' OR 1=1" }), /isn’t a time zone’s name/);
  assert.ok(createEngStore({ pool: {} }, { timeZone: 'Asia/Tokyo' }));
  assert.ok(createEngStore({ pool: {} }));
});

test('days run from one to the other, both in, across a month and a leap day', () => {
  assert.deepEqual(daysBetween('2028-02-28', '2028-03-01'), ['2028-02-28', '2028-02-29', '2028-03-01']);
  assert.deepEqual(daysBetween('2026-11-24', '2026-11-24'), ['2026-11-24']);
});

// ---- Answers -----------------------------------------------------------------------------

test('money is by provider, with ours and the total beside it; the portfolio has no client; to the cent, never -0', () => {
  assert.deepEqual(moneyOf({ 'Fernway Studio': '4200.004', 'Ridgeline Labs': 700, client: '50' }, 'project', NAMES), { byProvider: { 'Fernway Studio': 4200, 'Ridgeline Labs': 700, client: 50 }, ours: 4900, total: 4950 });
  assert.deepEqual(moneyOf({ 'Fernway Studio': 10, client: 50 }, 'portfolio', NAMES), { byProvider: { 'Fernway Studio': 10, 'Ridgeline Labs': 0 }, ours: 10, total: 10 });
  assert.deepEqual(moneyOf({}, 'project', NAMES), { byProvider: { 'Fernway Studio': 0, 'Ridgeline Labs': 0, client: 0 }, ours: 0, total: 0 });
  assert.ok(Object.is(cents(-0.001), 0));
  assert.equal(cents('-50.005'), -50);
  assert.equal(cents(null), 0);
});

const ask = { from: '2026-11-18', to: '2026-11-20', project: null, view: 'project', by: 'person', login: null, q: null };

test('the summary: projects, costs by provider and by source (never mixed), our people’s velocity and the agents’ apart, and how fresh each table is', () => {
  const at = new Date('2026-11-24T23:00:00Z');
  const answer = summaryAnswer({
    mode: 'company',
    ask,
    names: NAMES,
    projects: [{ id: 'rook', name: 'Rook', client: undefined, owner: 'Fernway Studio', shared: false }],
    costs: [
      { provider: 'Fernway Studio', source: 'AWS', usd: '300' },
      { provider: 'Ridgeline Labs', source: 'AWS', usd: '700' },
      { provider: 'client', source: 'AWS', usd: '50' },
      { provider: 'Fernway Studio', source: 'Claude Code', usd: '2600' },
    ],
    people: { accounts: 3, prs_merged: 360, commits: 1080, add_code: 10, add_tests: 5, add_docs: 2, add_config: 1, add_other: 100, reviews_given: 0 },
    agents: undefined,
    freshness: [{ table_name: 'eng_costs', at }],
    dropped: null,
  });
  assert.deepEqual(answer.range, { from: '2026-11-18', to: '2026-11-20', days: 3 });
  assert.deepEqual(answer.projects, [{ id: 'rook', name: 'Rook', client: null, owner: 'Fernway Studio', shared: false }]);
  assert.deepEqual(Object.keys(answer.costs.bySource), ['AWS', 'Claude Code']);
  assert.deepEqual(answer.costs.bySource.AWS, { byProvider: { 'Fernway Studio': 300, 'Ridgeline Labs': 700, client: 50 }, ours: 1000, total: 1050 });
  assert.deepEqual([answer.costs.ours, answer.costs.total, answer.dropped], [3600, 3650, null]);
  assert.deepEqual(answer.velocity, { people: 3, prsMerged: 360, linesAdded: 118, commits: 1080, reviews: 0, agents: { accounts: 0, prsMerged: 0, linesAdded: 0, commits: 0 } });
  assert.deepEqual(answer.freshness, { eng_projects: null, eng_people: null, eng_costs: at.toISOString(), eng_work: null, eng_usage: null, eng_prs: null, eng_deploys: null, eng_coverage: null });
  const portfolio = summaryAnswer({ mode: 'company', ask: { ...ask, view: 'portfolio' }, names: NAMES, projects: [], costs: [], people: undefined, agents: undefined, freshness: [], dropped: { lines: 2, usd: '50' } });
  assert.deepEqual([portfolio.view, portfolio.dropped, portfolio.velocity.people], ['portfolio', { provider: 'client', lines: 2, usd: 50 }, 0]);
});

test('costs: a value a day for each provider and source, zero on a day with none, ours first; the lines summed', () => {
  const answer = costsAnswer({
    ask,
    names: NAMES,
    perDay: [
      { day: '2026-11-19', provider: 'client', source: 'AWS', usd: '5' },
      { day: '2026-11-18', provider: 'Ridgeline Labs', source: 'AWS', usd: '140' },
      { day: '2026-11-18', provider: 'Fernway Studio', source: 'GitHub Actions', usd: '-7.15' },
      { day: '2026-11-18', provider: 'Fernway Studio', source: 'AWS', usd: '35.86' },
      { day: '2026-12-01', provider: 'Fernway Studio', source: 'AWS', usd: '1' },
    ],
    lines: [{ project: 'rainier', provider: 'client', source: 'AWS', category: 'EC2', detail: 'rainier-prod', unit: null, usd: '50.0000001', quantity: null, estimated: false }],
    dropped: null,
  });
  assert.deepEqual(answer.days, ['2026-11-18', '2026-11-19', '2026-11-20']);
  assert.deepEqual(answer.series, [
    { provider: 'Fernway Studio', source: 'AWS', values: [35.86, 0, 0] },
    { provider: 'Fernway Studio', source: 'GitHub Actions', values: [-7.15, 0, 0] },
    { provider: 'Ridgeline Labs', source: 'AWS', values: [140, 0, 0] },
    { provider: 'client', source: 'AWS', values: [0, 5, 0] },
  ]);
  assert.deepEqual(answer.lines, [{ project: 'rainier', provider: 'client', source: 'AWS', category: 'EC2', detail: 'rainier-prod', usd: 50, quantity: null, unit: null, estimated: false }]);
  assert.equal(costsAnswer({ ask, names: NAMES, perDay: [], lines: [{ project: 'x', provider: 'Ridgeline Labs', source: 'AWS', category: 'c', detail: '', unit: 'hours', usd: '1', quantity: '2.5', estimated: true }], dropped: null }).lines[0].quantity, 2.5);
});

test('velocity: our people by the grouping asked, their medians joined, the agents apart, every day of the range, DORA by project', () => {
  const work = (key, more = {}) => ({ key, total: false, name: key, company: 'Fernway Studio', prs_merged: 0, commits: 0, ...more });
  const answer = velocityAnswer({
    ask: { ...ask, by: 'project' },
    work: [work('rook', { prs_merged: 10, commits: 30, claude_commits: 20 }), work('rainier', { prs_merged: 10, commits: 40, name: null }), work('a', { prs_merged: 10, commits: 40 }), { key: null, total: true, prs_merged: 30, commits: 110, active_days: 3 }],
    medians: [{ key: 'rook', total: false, hours: 2.004 }, { key: null, total: true, hours: 3 }],
    usage: [{ key: 'rook', total: false, sessions: 4, tokens: 900 }, { key: null, total: true, sessions: 4, tokens: 900 }],
    agents: [work('claude', { prs_merged: 1 }), work('bot', { prs_merged: 5 })],
    agentMedians: [{ key: 'claude', total: false, hours: 1 }],
    agentUsage: [{ key: 'bot', total: false, sessions: 1, tokens: 10 }],
    excluded: undefined,
    perDay: [{ day: '2026-11-19', prs_merged: 4, add_code: 10, add_tests: 1, add_other: 5 }],
    deploys: [{ key: 'rook', total: false, ok: 9, failed: 1, blocked: 1, cancelled: 2 }, { key: null, total: true, ok: 9, failed: 1, blocked: 1, cancelled: 2 }],
    leadTimes: [{ key: 'rook', total: false, hours: 4 }, { key: null, total: true, hours: null }],
  });
  assert.deepEqual(answer.rows.map((r) => [r.key, r.name]), [['a', 'a'], ['rainier', 'rainier'], ['rook', 'rook']], 'most merged, then most commits, then by key; a project the collector didn’t name is called by its id');
  const rook = answer.rows.find((r) => r.key === 'rook');
  assert.deepEqual([rook.medianMergeHours, rook.claudeShare, rook.dora.deploys, rook.dora.changeFailureRate, rook.dora.leadTimeHours, rook.dora.deploysPerDay], [2, 0.6667, 10, 0.1, 4, 3.33]);
  assert.deepEqual([rook.usage, answer.rows[0].usage, answer.totals.usage], [{ sessions: 4, tokens: 900 }, { sessions: 0, tokens: 0 }, { sessions: 4, tokens: 900 }]);
  assert.deepEqual(rook.lines, { code: 0, tests: 0, docs: 0, config: 0, other: 0, removed: 0 });
  assert.deepEqual(answer.agents.map((a) => a.usage), [{ sessions: 1, tokens: 10 }, { sessions: 0, tokens: 0 }]);
  assert.deepEqual(answer.rows.find((r) => r.key === 'rainier').dora, { deploys: 0, ok: 0, failed: 0, blocked: 0, cancelled: 0, deploysPerDay: 0, leadTimeHours: null, changeFailureRate: null, timeToRestoreHours: null });
  assert.deepEqual([answer.totals.key, answer.totals.prsMerged, answer.totals.medianMergeHours, answer.totals.activeDays, answer.totals.claudeShare], ['total', 30, 3, 3, 0]);
  assert.deepEqual(answer.agents.map((a) => [a.key, a.medianMergeHours]), [['bot', null], ['claude', 1]]);
  assert.deepEqual(answer.excluded, { accounts: 0, prsMerged: 0, commits: 0 });
  assert.deepEqual(answer.days, [
    { day: '2026-11-18', prsMerged: 0, prsOpened: 0, commits: 0, linesAdded: 0, linesRemoved: 0, reviewsGiven: 0 },
    { day: '2026-11-19', prsMerged: 4, prsOpened: 0, commits: 0, linesAdded: 16, linesRemoved: 0, reviewsGiven: 0 },
    { day: '2026-11-20', prsMerged: 0, prsOpened: 0, commits: 0, linesAdded: 0, linesRemoved: 0, reviewsGiven: 0 },
  ]);
  assert.deepEqual([answer.dora.deploys, answer.dora.leadTimeHours], [10, null]);
  // By person, rows carry no DORA; one person's page has none at all; with no work, totals are nothing.
  const person = velocityAnswer({ ask: { ...ask, login: 'x' }, work: [work('x', { prs_merged: 1 })], medians: [], usage: [], agents: [], agentMedians: [], agentUsage: [], excluded: { accounts: 2, prs_merged: 3, commits: 4 }, perDay: [], deploys: [], leadTimes: [] });
  assert.deepEqual([person.rows[0].dora, person.dora, person.totals.prsMerged, person.totals.claudeShare, person.excluded], [undefined, null, 0, null, { accounts: 2, prsMerged: 3, commits: 4 }]);
});

test('usage: by project, person and tool, the most tokens first, every day, and all of it; its list price to the cent and never called a cost', () => {
  const row = (project, login, more = {}) => ({ project, login, name: null, company: undefined, tool: 'Claude Code', sessions: 1, input_tokens: '10', output_tokens: 5, cache_read_tokens: 100, cache_write_tokens: 1, list_usd: '1.006', ...more });
  const answer = usageAnswer({
    ask: { ...ask, login: 'x' },
    perDay: [{ day: '2026-11-19', sessions: 3, input_tokens: 30, output_tokens: 15, cache_read_tokens: 300, cache_write_tokens: 3, list_usd: '3.01' }],
    rows: [row('rook', 'x'), row('rainier', 'x', { cache_read_tokens: 1_000 }), row('rook', 'a'), row('rook', 'a', { tool: 'Claude Code ' })],
  });
  assert.deepEqual([answer.range.days, answer.login], [3, 'x']);
  assert.deepEqual(answer.rows.map((r) => [r.project, r.login, r.tool]), [['rainier', 'x', 'Claude Code'], ['rook', 'a', 'Claude Code'], ['rook', 'a', 'Claude Code '], ['rook', 'x', 'Claude Code']]);
  assert.deepEqual(answer.rows[1], { project: 'rook', login: 'a', name: 'a', company: null, tool: 'Claude Code', sessions: 1, tokens: { input: 10, output: 5, cacheRead: 100, cacheWrite: 1, total: 116 }, listUsd: 1.01 });
  assert.deepEqual(answer.days.map((d) => [d.day, d.sessions, d.tokens.total, d.listUsd]), [['2026-11-18', 0, 0, 0], ['2026-11-19', 3, 348, 3.01], ['2026-11-20', 0, 0, 0]]);
  assert.deepEqual(answer.totals, { sessions: 4, tokens: { input: 40, output: 20, cacheRead: 1_300, cacheWrite: 4, total: 1_364 }, listUsd: 4.02 });
  assert.equal(JSON.stringify(answer).includes('usd"'), false, 'no field of it is a cost’s');
  assert.deepEqual(tokensAnswer(undefined), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
});

test('months run across a year’s end; coverage is answered by source, then month', () => {
  assert.deepEqual(monthsBetween('2025-11-30', '2026-02-01'), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.deepEqual(monthsBetween('2026-11-18', '2026-11-24'), ['2026-11']);
  assert.deepEqual(coverageAnswer([{ month: '2026-11-01', source: 'AWS', level: 'billing-only', note: undefined }, { month: '2026-10-01', source: 'AWS', level: 'none', note: 'x' }, { month: '2026-10-01', source: 'Actions', level: 'job-level', note: null }]), [
    { month: '2026-10', source: 'Actions', level: 'job-level', note: null },
    { month: '2026-10', source: 'AWS', level: 'none', note: 'x' },
    { month: '2026-11', source: 'AWS', level: 'billing-only', note: null },
  ]);
});

test('a gap is a month of the range a source has no row for, or one of level none; a source never described has none', () => {
  const rows = [
    { month: '2026-10-01', source: 'Claude Code', level: 'partial', note: 'from Oct 25' },
    { month: '2026-11-01', source: 'Claude Code', level: 'full' },
    { month: '2026-11-01', source: 'AWS', level: NO_COVERAGE },
    { month: '2026-09-01', source: 'AWS', level: 'billing-only' },
  ];
  assert.deepEqual(gapsOf(rows, { from: '2026-09-20', to: '2026-11-24' }), [{ source: 'AWS', months: ['2026-10', '2026-11'] }, { source: 'Claude Code', months: ['2026-09'] }]);
  assert.deepEqual(gapsOf(rows, { from: '2026-10-25', to: '2026-10-31' }), [{ source: 'AWS', months: ['2026-10'] }], 'partial is coverage: what it lacks is its note’s to say');
  assert.deepEqual(gapsOf([], { from: '2026-01-01', to: '2026-11-24' }), []);
});

test('DORA: a deploy is one that succeeded or failed; the rate is failed of those; no days, no frequency', () => {
  assert.deepEqual(doraAnswer({ ok: 3, failed: 1, blocked: 5, cancelled: 5 }, 12.345, 7), { deploys: 4, ok: 3, failed: 1, blocked: 5, cancelled: 5, deploysPerDay: 0.57, leadTimeHours: 12.35, changeFailureRate: 0.25, timeToRestoreHours: null });
  assert.equal(doraAnswer(undefined, undefined, 0).deploysPerDay, 0);
});

test('PRs: the newest first as stored, at most the limit, saying when there were more', () => {
  const row = (number, merged) => ({ repo: 'a/b', number, project: 'rook', title: 't', url: 'https://x', author: 'x', created_at: new Date('2026-11-18T10:00:00Z'), merged_at: merged, merged_by: merged ? 'x' : undefined, additions: 1, deletions: 2, kinds: {}, reviewers: [] });
  const answer = prsAnswer({ ask, rows: [row(1, new Date('2026-11-18T12:00:00Z')), row(2, null)] });
  assert.deepEqual(answer.rows[0], { repo: 'a/b', number: 1, project: 'rook', title: 't', url: 'https://x', author: 'x', createdAt: '2026-11-18T10:00:00.000Z', mergedAt: '2026-11-18T12:00:00.000Z', mergedBy: 'x', additions: 1, deletions: 2, kinds: {}, reviewers: [] });
  assert.deepEqual([answer.rows[1].mergedAt, answer.rows[1].mergedBy, answer.truncated], [null, null, false]);
  const many = prsAnswer({ ask, rows: Array.from({ length: ENG_PRS_MAX + 1 }, (_, i) => row(i + 1, null)) });
  assert.deepEqual([many.rows.length, many.truncated], [ENG_PRS_MAX, true]);
});

test('a search’s words match anywhere, its own % _ and \\ as written', () => {
  assert.equal(likePattern('rook'), '%rook%');
  assert.equal(likePattern('100%_a\\b'), '%100\\%\\_a\\\\b%');
});
