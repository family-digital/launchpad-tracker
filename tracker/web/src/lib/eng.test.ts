import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CostLine, VelocityRow } from '../api/eng.ts';
import {
  LIST_PRICE_LABEL,
  bucketCover,
  coverOf,
  COVERAGE_FEEDS,
  coverageName,
  coverageOrder,
  feeds,
  feedsOf,
  gapWords,
  linesAdded,
  monthWords,
  monthsOf,
  bucketed,
  bucketsOf,
  grainOf,
  tokensOf,
  billsOnly,
  usageBy,
  accountKind,
  accountsOf,
  prLines,
  prsByProject,
  agoWords,
  costLinesCsv,
  count,
  csvName,
  dayLabelsAt,
  dayStacks,
  daysOf,
  doraWords,
  engViews,
  freshnessOf,
  hasData,
  hours,
  isOurs,
  DEFAULT_ENG_NAMES,
  engNamesFrom,
  organizationsWords,
  providerColorSlot,
  providerSlot,
  providersOf,
  sourceColorSlot,
  type EngNames,
  measureDays,
  niceScale,
  oursAndTheirs,
  pct,
  portfolioLines,
  presetRange,
  projectTotals,
  providerName,
  providerTotals,
  rangeError,
  rangeOf,
  rangeWords,
  sourceSlot,
  sourceTotals,
  splitAccounts,
  toCsv,
  trackerMode,
  usd,
  usdShort,
  withRange,
} from './eng.ts';

/** Engineering's names at an invented company of two organizations, as the server's tests have them (tests/fixtures/eng-week.js). */
const NAMES: EngNames = {
  organizations: ['Fernway Studio', 'Ridgeline Labs'],
  sources: ['GitHub Actions', 'AWS', 'Anthropic', 'OpenAI', 'RunPod', 'Nimbus'],
};

const line = (o: Partial<CostLine>): CostLine => ({ project: 'rainier', provider: 'Fernway Studio', source: 'Anthropic', category: 'api', detail: '', usd: 0, quantity: null, unit: null, estimated: false, ...o });

/** Rainier Books's week, after the spec's check: our Anthropic bill (late, so estimated) and Actions, Ridgeline Labs's AWS, and the client's own AWS and GitHub. */
const LINES: CostLine[] = [
  line({ source: 'Anthropic', category: 'api', detail: 'Claude Code · ci-review key', usd: 2600, quantity: 500_000_000, unit: 'tokens', estimated: true }),
  line({ source: 'GitHub Actions', category: 'minutes', detail: 'fernway/rainier-checks', usd: 42.5 }),
  line({ provider: 'Ridgeline Labs', source: 'AWS', category: 'EC2', detail: 'prod', usd: 120.25 }),
  line({ provider: 'client', source: 'AWS', category: 'EC2', detail: 'rainier-prod', usd: 50 }),
  line({ provider: 'client', source: 'GitHub Actions', category: 'minutes', detail: 'Rainier-Books', usd: 0 }),
  line({ project: 'fernway-shared', source: 'AWS', category: 'S3', detail: 'fernway', usd: 300 }),
];

const row = (o: Partial<VelocityRow>): VelocityRow => ({
  key: 'x', name: 'X', company: 'Fernway Studio', prsMerged: 0, prsOpened: 0, commits: 0, directPushes: 0,
  lines: { code: 0, tests: 0, docs: 0, config: 0, removed: 0 }, reviewsGiven: 0, reviewsReceived: 0, claudeShare: null, medianMergeHours: null, activeDays: 0, ...o,
});

test('Engineering’s names: the build’s setting where it is set, else the Tracker’s own, else the defaults; any the server wouldn’t take refused', () => {
  const own = { organizations: ['Fernway Studio'], sources: ['AWS'] };
  assert.deepEqual(engNamesFrom(undefined, undefined), DEFAULT_ENG_NAMES);
  assert.deepEqual(engNamesFrom('', own), own);
  assert.deepEqual(engNamesFrom('  ', null), DEFAULT_ENG_NAMES);
  assert.deepEqual(engNamesFrom(JSON.stringify(NAMES), own), NAMES, 'the setting comes first');
  assert.deepEqual(engNamesFrom('{"organizations":["Ridgeline Labs"]}', own), { organizations: ['Ridgeline Labs'], sources: DEFAULT_ENG_NAMES.sources }, 'either left out is its default');
  assert.deepEqual(engNamesFrom(undefined, { sources: ['AWS'] }), { organizations: DEFAULT_ENG_NAMES.organizations, sources: ['AWS'] });
  assert.ok(Object.isFrozen(engNamesFrom(undefined, own).organizations));
  assert.throws(() => engNamesFrom('{', null), /VITE_ENG_NAMES must be JSON/);
  for (const wrong of [
    [],
    'Fernway Studio',
    { organizations: [] },
    { organizations: ['client'] },
    { organizations: ['other'] },
    { organizations: ['A', 'A'] },
    { organizations: [' A'] },
    { organizations: [''] },
    { organizations: ['x'.repeat(101)] },
    { organizations: Array.from({ length: 51 }, (_, i) => `O${i}`) },
    { organizations: [7] },
    { sources: 'AWS' },
    { sources: ['AWS', 'AWS'] },
    { teams: ['A'] },
  ]) {
    assert.throws(() => engNamesFrom(undefined, wrong), /Engineering’s names are/, JSON.stringify(wrong));
  }
  assert.equal(organizationsWords(NAMES), 'Fernway Studio and Ridgeline Labs');
  assert.equal(organizationsWords(DEFAULT_ENG_NAMES), 'Our company');
  assert.equal(organizationsWords({ organizations: ['A', 'B', 'C'], sources: [] }), 'A, B and C');
  assert.deepEqual(providersOf(NAMES), ['Fernway Studio', 'Ridgeline Labs', 'client']);
});

test('a provider’s and a source’s colour: by place, the client’s always the last, any past the colours sharing the last but one', () => {
  assert.deepEqual(['Fernway Studio', 'Ridgeline Labs', 'client', 'Rainier Books'].map((p) => providerColorSlot(p, NAMES, 3)), [0, 1, 2, 2]);
  assert.deepEqual(['Our company', 'client'].map((p) => providerColorSlot(p, DEFAULT_ENG_NAMES, 3)), [0, 2]);
  const many = { organizations: ['A', 'B', 'C', 'D'], sources: [] };
  assert.deepEqual(['A', 'B', 'C', 'D', 'client'].map((p) => providerColorSlot(p, many, 3)), [0, 1, 1, 1, 2]);
  assert.deepEqual(['Fernway Studio', 'Ridgeline Labs', 'client'].map((p) => providerSlot(p, NAMES)), [0, 1, 2]);
  assert.deepEqual(['GitHub Actions', 'Nimbus', 'Vercel'].map((x) => sourceColorSlot(x, NAMES, 7)), [0, 5, 6]);
  assert.deepEqual(['GitHub Actions', 'Vercel'].map((x) => sourceColorSlot(x, DEFAULT_ENG_NAMES, 7)), [0, 4]);
  assert.equal(sourceColorSlot('Vercel', NAMES, 4), 3, 'past the colours, the last');
});

test('the portfolio rule: only what Fernway Studio or Ridgeline Labs pays, our spend on a client’s project included', () => {
  const kept = portfolioLines(LINES, NAMES);
  assert.deepEqual(kept.map((l) => l.provider), ['Fernway Studio', 'Fernway Studio', 'Ridgeline Labs', 'Fernway Studio']);
  assert.ok(kept.some((l) => l.project === 'rainier'), 'our Claude Code on Rainier Books work counts');
  assert.equal(kept.some((l) => l.provider === 'client'), false);
  assert.equal(isOurs('client', NAMES), false);
  assert.equal(isOurs('Ridgeline Labs', NAMES), true);
  assert.equal(isOurs('Rainier Books', NAMES), false, 'a provider the rule doesn’t name is never ours');
});

test('what we provide against what the client provides, and each provider by source in the fixed orders', () => {
  assert.deepEqual(oursAndTheirs(LINES, NAMES), { ours: 3062.75, theirs: 50, total: 3112.75 });
  const t = providerTotals(LINES, NAMES);
  assert.deepEqual(t.map((p) => [p.provider, p.usd, p.estimated]), [['Fernway Studio', 2942.5, 2600], ['Ridgeline Labs', 120.25, 0], ['client', 50, 0]]);
  assert.deepEqual(t[0].sources.map((s) => s.source), ['GitHub Actions', 'AWS', 'Anthropic'], 'sources in their colours’ order, not by amount');
  assert.deepEqual(t[2].sources.map((s) => [s.source, s.usd]), [['GitHub Actions', 0], ['AWS', 50]]);
  assert.deepEqual(providerTotals([], NAMES), []);
  // Sums keep the lines' decimals and are rounded once, where shown, as the server rounds its own: five
  // lines of $0.004 are $0.02, not $0.00 (each step rounded to the cent drifted a week of AWS a cent off).
  const tiny = Array.from({ length: 5 }, (_, i) => line({ provider: 'client', source: 'AWS', category: `c${i}`, usd: 0.004 }));
  assert.equal(usd(providerTotals(tiny, NAMES)[0].usd), '$0.02');
  assert.equal(usd(oursAndTheirs(tiny, NAMES).theirs), '$0.02');
  assert.equal(usd(sourceTotals([...tiny, line({ source: 'AWS', usd: 36.0657 })], NAMES)[0].usd), '$36.09');
});

test('sums by source and by project, largest first, a project the list doesn’t name kept by its id', () => {
  assert.deepEqual(sourceTotals(LINES, NAMES).map((s) => [s.source, s.usd]), [['Anthropic', 2600], ['AWS', 470.25], ['GitHub Actions', 42.5]]);
  const p = projectTotals(portfolioLines(LINES, NAMES), [{ id: 'rainier', name: 'Rainier Books', client: 'Rainier Books', shared: false }]);
  assert.deepEqual(p.map((r) => [r.name, r.usd, r.shared]), [['Rainier Books', 2762.75, false], ['fernway-shared', 300, false]]);
  assert.deepEqual(p[0].byProvider, { 'Fernway Studio': 2642.5, 'Ridgeline Labs': 120.25 });
});

test('a provider’s days stacked by source: sources summed, empty ones left out, the rest in their order', () => {
  const costs = {
    days: ['2026-11-18', '2026-11-19', '2026-11-20'],
    series: [
      { provider: 'Fernway Studio' as const, source: 'GitHub Actions', values: [1, 2, 0] },
      { provider: 'Fernway Studio' as const, source: 'Anthropic', values: [10, 0, 5.5] },
      { provider: 'Fernway Studio' as const, source: 'Nimbus', values: [0, 0, 0] },
      { provider: 'Ridgeline Labs' as const, source: 'AWS', values: [4, 4, 4] },
      { provider: 'client' as const, source: 'AWS', values: [1, 1, 1] },
    ],
  };
  const fern = dayStacks(costs, ['Fernway Studio'], NAMES);
  assert.deepEqual(fern.series.map((s) => s.key), ['GitHub Actions', 'Anthropic']);
  assert.deepEqual(fern.totals, [11, 2, 5.5]);
  const ours = dayStacks(costs, ['Fernway Studio', 'Ridgeline Labs'], NAMES);
  assert.deepEqual(ours.series.map((s) => s.key), ['GitHub Actions', 'AWS', 'Anthropic']);
  assert.deepEqual(ours.totals, [15, 6, 9.5], 'the client’s AWS isn’t in ours');
  assert.deepEqual(dayStacks({ days: ['2026-11-18'], series: [] }, ['client'], NAMES), { series: [], totals: [0] });
});

test('sources keep a fixed place, whatever is shown; one the list doesn’t name is Other', () => {
  assert.equal(sourceSlot('GitHub Actions', NAMES), 0);
  assert.equal(sourceSlot('Nimbus', NAMES), 5);
  assert.equal(sourceSlot('Vercel', NAMES), 6);
  assert.equal(sourceSlot('Claude Code', NAMES), 6, 'a subscription is no source of cost');
  assert.equal(providerName('client', 'Rainier Books'), 'Rainier Books');
  assert.equal(providerName('client', null), 'The client');
  assert.equal(providerName('client', '  '), 'The client');
  assert.equal(providerName('Ridgeline Labs', 'Rainier Books'), 'Ridgeline Labs');
});

test('the ranges: this week from Monday, the last seven days, this month from the 1st, all through today', () => {
  assert.deepEqual(presetRange('week', '2026-11-25'), { key: 'week', from: '2026-11-23', to: '2026-11-25' });
  assert.deepEqual(presetRange('week', '2026-11-23'), { key: 'week', from: '2026-11-23', to: '2026-11-23' }, 'on a Monday, just today');
  assert.deepEqual(presetRange('week', '2026-11-29'), { key: 'week', from: '2026-11-23', to: '2026-11-29' }, 'a Sunday is the end of its week');
  assert.deepEqual(presetRange('7d', '2026-11-25'), { key: '7d', from: '2026-11-19', to: '2026-11-25' });
  assert.deepEqual(presetRange('month', '2026-11-25'), { key: 'month', from: '2026-11-01', to: '2026-11-25' });
  assert.deepEqual(presetRange('7d', '2026-03-03'), { key: '7d', from: '2026-02-25', to: '2026-03-03' }, 'across a month');
  assert.deepEqual(presetRange('30d', '2026-11-25'), { key: '30d', from: '2026-10-27', to: '2026-11-25' });
  assert.deepEqual(presetRange('90d', '2026-11-25'), { key: '90d', from: '2026-08-28', to: '2026-11-25' });
  assert.deepEqual(presetRange('quarter', '2026-11-25'), { key: 'quarter', from: '2026-10-01', to: '2026-11-25' });
  assert.deepEqual(presetRange('quarter', '2026-03-31'), { key: 'quarter', from: '2026-01-01', to: '2026-03-31' });
  assert.deepEqual(presetRange('quarter', '2026-04-01'), { key: 'quarter', from: '2026-04-01', to: '2026-04-01' });
  assert.deepEqual(presetRange('ytd', '2026-11-25'), { key: 'ytd', from: '2026-01-01', to: '2026-11-25' });
  assert.equal(daysOf(presetRange('ytd', '2026-12-31').from, '2026-12-31').length, 365, 'a whole year is in reach');
});

test('the range in the address: a custom one when whole, else a preset, else the last 7 days', () => {
  const today = '2026-11-25';
  assert.deepEqual(rangeOf(new URLSearchParams(''), today), presetRange('7d', today));
  assert.deepEqual(rangeOf(new URLSearchParams('range=month'), today), presetRange('month', today));
  assert.deepEqual(rangeOf(new URLSearchParams('range=year'), today), presetRange('7d', today));
  assert.deepEqual(rangeOf(new URLSearchParams('range=ytd'), today), presetRange('ytd', today));
  assert.deepEqual(rangeOf(new URLSearchParams('range=quarter'), today), presetRange('quarter', today));
  assert.deepEqual(rangeOf(new URLSearchParams('from=2026-11-18&to=2026-11-24'), today), { key: 'custom', from: '2026-11-18', to: '2026-11-24' });
  assert.deepEqual(rangeOf(new URLSearchParams('from=2026-11-24&to=2026-11-18&range=week'), today), presetRange('week', today), 'backwards is no range');
  assert.equal(withRange(new URLSearchParams('project=rainier&range=week'), { key: 'custom', from: '2026-11-18', to: '2026-11-24' }), 'project=rainier&from=2026-11-18&to=2026-11-24');
  assert.equal(withRange(new URLSearchParams('from=2026-11-18&to=2026-11-24'), presetRange('7d', today)), '', 'the default says nothing');
  assert.equal(withRange(new URLSearchParams(''), presetRange('month', today)), 'range=month');
});

test('a custom range is checked in words', () => {
  assert.equal(rangeError('2026-11-18', '2026-11-24'), null);
  assert.equal(rangeError('2026-11-18', '2026-11-18'), null);
  assert.equal(rangeError('', '2026-11-24'), 'Give both days.');
  assert.equal(rangeError('2026-11-24', '2026-11-18'), 'The first day comes after the last.');
  assert.equal(rangeError('2025-11-24', '2026-11-24'), null, 'a year and a day');
  assert.equal(rangeError('2025-11-23', '2026-11-24'), 'A range is at most a year.');
});

test('a range and its days in words', () => {
  assert.equal(rangeWords({ from: '2026-11-18', to: '2026-11-24' }), 'Nov 18 – Nov 24, 2026');
  assert.equal(rangeWords({ from: '2026-11-24', to: '2026-11-24' }), 'Nov 24, 2026');
  assert.equal(rangeWords({ from: '2025-12-29', to: '2026-01-04' }), 'Dec 29, 2025 – Jan 4, 2026');
  assert.deepEqual(daysOf('2026-02-27', '2026-03-02'), ['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  assert.deepEqual(daysOf('2026-03-02', '2026-03-01'), []);
});

test('money: whole dollars from $100, cents below, a credit with its minus; short on an axis', () => {
  assert.equal(usd(1450.4), '$1,450');
  assert.equal(usd(2600), '$2,600');
  assert.equal(usd(99.999), '$100.00');
  assert.equal(usd(47.4), '$47.40');
  assert.equal(usd(0), '$0.00');
  assert.equal(usd(-0.001), '$0.00', 'no minus on nothing');
  assert.equal(usd(-12), '−$12.00');
  assert.equal(usd(Number.NaN), '—');
  assert.deepEqual([0, 250, 1000, 1500, 12_000, 1_250_000, 2.5, -500].map((n) => usdShort(n)), ['$0', '$250', '$1K', '$1.5K', '$12K', '$1.3M', '$2.5', '−$500']);
});

test('counts, shares and hours as a person says them', () => {
  assert.equal(count(1234), '1,234');
  assert.equal(count(2_345_678, true), '2.3M');
  assert.equal(count(999_999_999, true), '1B');
  assert.equal(count(999_900_000, true), '999.9M');
  assert.equal(count(2_468_000_000, true), '2.5B', 'a week of Claude Code tokens reads in billions, not "2468M"');
  assert.equal(count(12_345_678_901, true), '12.3B');
  assert.equal(count(245_400, true), '245K');
  assert.equal(count(99_999, true), '99,999');
  assert.deepEqual([0, 0.004, 0.42, 1, null, undefined].map((x) => pct(x)), ['0%', '<1%', '42%', '100%', '—', '—']);
  assert.deepEqual([0.25, 0.001, 5.24, 47.9, 74, null].map((h) => hours(h)), ['15 min', '1 min', '5.2 h', '47.9 h', '3.1 days', '—']);
});

test('freshness: when each table was last sent, in words, and whether anything ever was', () => {
  const now = new Date('2026-11-25T15:00:00Z');
  assert.equal(agoWords('2026-11-25T14:59:30Z', now), 'just now');
  assert.equal(agoWords('2026-11-25T14:48:00Z', now), '12 minutes ago');
  assert.equal(agoWords('2026-11-25T12:00:00Z', now), '3 hours ago');
  assert.equal(agoWords('2026-11-23T15:00:00Z', now), '2 days ago');
  assert.equal(agoWords('2026-10-01T15:00:00Z', now), 'Oct 1');
  assert.equal(agoWords('2025-10-01T15:00:00Z', now), 'Oct 1, 2025');
  assert.equal(agoWords(null, now), 'never');
  assert.equal(agoWords('not a time', now), 'never');
  assert.deepEqual(freshnessOf({ eng_work: '2026-11-25T12:00:00Z', eng_costs: null, other: 'x' }, now).map((f) => [f.label, f.words]), [['Costs', 'never'], ['Work', '3 hours ago']]);
  assert.deepEqual(freshnessOf(undefined, now), []);
  assert.equal(hasData({ costs: null, work: null }), false);
  assert.equal(hasData({}), false);
  assert.equal(hasData({ costs: null, work: '2026-11-25T12:00:00Z' }), true);
});

test('CSV: quoted where it must be, formulas defused, numbers as they are', () => {
  assert.equal(toCsv(['a', 'b'], [['plain', 1.5], ['with, comma', -2], ['say "hi"', null], ['two\nlines', true], ['=HYPERLINK("x")', false], ['@sum', undefined], ['-1', 0]]),
    'a,b\r\nplain,1.5\r\n"with, comma",-2\r\n"say ""hi""",\r\n"two\nlines",yes\r\n"\'=HYPERLINK(""x"")",no\r\n\'@sum,\r\n\'-1,0\r\n');
  const csv = costLinesCsv(LINES.slice(0, 4), [{ id: 'rainier', name: 'Rainier Books', client: 'Rainier Books', shared: false }]);
  assert.equal(csv.split('\r\n')[0], 'Project,Provider,Source,Category,Detail,Quantity,Unit,USD,Estimate');
  assert.equal(csv.split('\r\n')[1], 'Rainier Books,Fernway Studio,Anthropic,api,Claude Code · ci-review key,500000000,tokens,2600,yes');
  assert.equal(csv.split('\r\n')[4], 'Rainier Books,Rainier Books,AWS,EC2,rainier-prod,,,50,no', 'the client provider by its name');
  assert.equal(csvName('costs', { from: '2026-11-18', to: '2026-11-24' }), 'engineering-costs-2026-11-18-to-2026-11-24.csv');
});

test('agents and bots are told from people, by the server’s kind first, else by login', () => {
  assert.equal(accountKind({ key: 'mateo' }), 'person');
  assert.equal(accountKind({ key: 'claude' }), 'agent');
  assert.equal(accountKind({ key: 'rook-agent' }), 'agent');
  assert.equal(accountKind({ key: 'dependabot[bot]' }), 'bot');
  assert.equal(accountKind({ key: 'claude', kind: 'person' }), 'person', 'the server’s word wins');
  const { people, agents } = splitAccounts([
    row({ key: 'b', name: 'Bea', prsMerged: 3 }),
    row({ key: 'claude', name: 'Claude', prsMerged: 40 }),
    row({ key: 'a', name: 'Al', prsMerged: 3, lines: { code: 10, tests: 0, docs: 0, config: 0, removed: 0 } }),
    row({ key: 'renovate[bot]', name: 'renovate', prsMerged: 1 }),
  ]);
  assert.deepEqual(people.map((r) => r.key), ['a', 'b']);
  assert.deepEqual(agents.map((r) => r.key), ['claude', 'renovate[bot]']);
});

test('a measure for every day of the range, a day with no row a zero', () => {
  const days = [{ day: '2026-11-18', prsMerged: 4, commits: 9, lines: { code: 100, tests: 20, docs: 5, config: 1, removed: 50 } }, { day: '2026-11-20', linesAdded: 7 }];
  assert.deepEqual(measureDays(days, '2026-11-18', '2026-11-20', 'prsMerged'), [4, 0, 0]);
  assert.deepEqual(measureDays(days, '2026-11-18', '2026-11-20', 'linesAdded'), [126, 0, 7]);
  assert.deepEqual(measureDays(days, '2026-11-18', '2026-11-20', 'commits'), [9, 0, 0]);
});

test('DORA in words: how often, how long, how many failed', () => {
  assert.deepEqual(doraWords({ deploys: 14, failed: 2, leadTimeHours: 5.25 }, '2026-11-18', '2026-11-24'), { frequency: '2 a day', deploys: 14, lead: '5.3 h', failure: '14%', failed: 2 });
  assert.equal(doraWords({ deploys: 3, failed: 0 }, '2026-11-18', '2026-11-24').frequency, '3 a week');
  assert.equal(doraWords({ deploys: 3, deploysPerDay: 0.5 }, '2026-11-18', '2026-11-24').frequency, '3.5 a week', 'the server’s frequency wins');
  assert.deepEqual(doraWords({ deploys: 0, failed: 0 }, '2026-11-18', '2026-11-24'), { frequency: 'None', deploys: 0, lead: '—', failure: '—', failed: 0 });
  assert.equal(doraWords(null, '2026-11-18', '2026-11-24').frequency, '—');
  assert.equal(doraWords({ deploys: 10, changeFailureRate: 0.25 }, '2026-11-18', '2026-11-24').failure, '25%');
});

test('which Tracker this is, and the pages a person sees: none without eng.read', () => {
  assert.equal(trackerMode({ person: null, host: {} }), 'project');
  assert.equal(trackerMode({ mode: 'company' }), 'company');
  assert.equal(trackerMode({ tracker: { mode: 'company' } }), 'company');
  assert.equal(trackerMode(null, { mode: 'company' }), 'company', 'the summary’s, when /api/me says nothing');
  assert.equal(trackerMode({ mode: 'other' }), 'project');
  assert.deepEqual(engViews(false, 'company'), []);
  assert.deepEqual(engViews(false, 'project'), []);
  assert.deepEqual(engViews(true, 'project'), ['engineering']);
  assert.deepEqual(engViews(true, 'company'), ['portfolio', 'velocity']);
});

test('a chart’s scale reads: 1, 2, 2.5 or 5 of a power of ten', () => {
  assert.deepEqual(niceScale(1450), { max: 1500, step: 500, ticks: [0, 500, 1000, 1500] });
  assert.deepEqual(niceScale(2600), { max: 3000, step: 1000, ticks: [0, 1000, 2000, 3000] });
  assert.deepEqual(niceScale(9), { max: 10, step: 2.5, ticks: [0, 2.5, 5, 7.5, 10] });
  assert.deepEqual(niceScale(0.42), { max: 0.6, step: 0.2, ticks: [0, 0.2, 0.4, 0.6] }, 'cents get a scale of cents');
  assert.deepEqual(niceScale(0), { max: 1, step: 0.25, ticks: [0, 0.25, 0.5, 0.75, 1] }, 'nothing still gets a scale');
  assert.deepEqual(niceScale(1000), { max: 1000, step: 250, ticks: [0, 250, 500, 750, 1000] }, 'a round top stays');
});

test('day labels under a chart: about one per 64 pixels, the first and the last always', () => {
  assert.deepEqual(dayLabelsAt(7, 700), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(dayLabelsAt(31, 640), [0, 4, 8, 12, 16, 20, 24, 30]);
  assert.deepEqual(dayLabelsAt(30, 320), [0, 6, 12, 18, 24, 29]);
  assert.deepEqual(dayLabelsAt(1, 300), [0]);
  assert.deepEqual(dayLabelsAt(0, 300), []);
});

test('the server’s agents are apart already; an answer without them is split by kind', () => {
  const people = [row({ key: 'jo', name: 'Jo', prsMerged: 2 }), row({ key: 'al', name: 'Al', prsMerged: 5 })];
  const agents = [row({ key: 'claude', name: 'Claude', prsMerged: 40 })];
  assert.deepEqual(Object.values(accountsOf({ rows: people, agents })).map((xs) => xs.map((r) => r.key)), [['al', 'jo'], ['claude']]);
  assert.deepEqual(Object.values(accountsOf({ rows: [...people, ...agents] })).map((xs) => xs.map((r) => r.key)), [['al', 'jo'], ['claude']]);
  assert.deepEqual(accountsOf({ rows: [], agents: [] }), { people: [], agents: [] });
});

test('a person’s pull requests by project: merged and opened in the range, lines by kind without the generated', () => {
  const pr = (project: string, createdAt: string, mergedAt: string | null, kinds?: { code: number; tests: number; docs: number; config: number; gen: number }) =>
    ({ repo: `fern/${project}`, number: 1, project, title: '', url: 'https://x', author: 'jo', createdAt, mergedAt, additions: 1000, deletions: 0, kinds });
  const rows = prsByProject([
    pr('northwind', '2026-11-17T10:00:00Z', '2026-11-18T10:00:00Z', { code: 10, tests: 5, docs: 1, config: 1, gen: 900 }),
    pr('northwind', '2026-11-19T10:00:00Z', null),
    pr('launchpad', '2026-11-20T10:00:00Z', '2026-11-20T12:00:00Z'),
    pr('launchpad', '2026-11-21T10:00:00Z', '2026-11-22T12:00:00Z'),
    pr('launchpad', '2026-11-10T10:00:00Z', '2026-11-30T12:00:00Z'),
  ], [{ id: 'northwind', name: 'Northwind booking', client: 'Northwind', shared: false }], '2026-11-18', '2026-11-24');
  assert.deepEqual(rows, [
    { id: 'launchpad', name: 'launchpad', merged: 2, opened: 2, lines: 2000 },
    { id: 'northwind', name: 'Northwind booking', merged: 1, opened: 1, lines: 17 },
  ]);
  assert.equal(prLines({ additions: 50 }), 50);
});

test('costs are bills alone: a subscription’s list price never counts, Claude Code billed by an API key does', () => {
  const lines = [
    line({ source: 'Claude Code', category: 'opus', detail: 'list price', usd: 2600, estimated: true }),
    line({ source: 'Anthropic', category: 'api', detail: 'Claude Code · ci-review key', usd: 52.4 }),
    line({ source: 'AWS', usd: 10 }),
  ];
  assert.deepEqual(billsOnly(lines).map((l) => [l.source, l.usd]), [['Anthropic', 52.4], ['AWS', 10]]);
  assert.deepEqual(oursAndTheirs(billsOnly(lines), NAMES), { ours: 62.4, theirs: 0, total: 62.4 }, 'no estimate inflates a total');
  assert.deepEqual(billsOnly([{ provider: 'Fernway Studio', source: 'Claude Code', values: [1] }, { provider: 'Fernway Studio', source: 'Nimbus', values: [2] }]).map((s) => s.source), ['Nimbus'], 'nor a series');
});

test('Claude Code usage by person or by project, the most tokens first, its list price never summed', () => {
  const rows = [
    { project: 'northwind', login: 'jo', tool: 'Claude Code', sessions: 4, tokens: 900, listUsd: 30 },
    { project: 'launchpad', login: 'jo', tool: 'Claude Code', sessions: 1, tokens: 100, listUsd: 3 },
    { project: 'northwind', login: 'sam', tool: 'Claude Code', sessions: 6, tokens: 2000, listUsd: 70 },
  ];
  assert.deepEqual(usageBy(rows, 'login'), [{ key: 'sam', name: 'sam', sessions: 6, tokens: 2000 }, { key: 'jo', name: 'jo', sessions: 5, tokens: 1000 }]);
  assert.deepEqual(usageBy(rows, 'project'), [{ key: 'northwind', name: 'northwind', sessions: 10, tokens: 2900 }, { key: 'launchpad', name: 'launchpad', sessions: 1, tokens: 100 }]);
  assert.equal(Object.keys(usageBy(rows, 'login')[0]).includes('listUsd'), false);
  assert.equal(LIST_PRICE_LABEL, 'API list-price equivalent: not a cost (subscription)');
});

test('a long range is cut into weeks past about two months and months past about six', () => {
  assert.deepEqual([1, 62, 63, 186, 187, 366].map(grainOf), ['day', 'day', 'week', 'week', 'month', 'month']);
  const days = daysOf('2026-11-18', '2026-12-02');
  const weeks = bucketsOf(days, 'week');
  assert.deepEqual(weeks.map((b) => [b.from, b.to, b.at.length]), [['2026-11-18', '2026-11-22', 5], ['2026-11-23', '2026-11-29', 7], ['2026-11-30', '2026-12-02', 3]], 'Monday to Sunday, the ends as much as the range holds');
  assert.deepEqual(weeks.map((b) => b.title), ['Week of Nov 16 (Nov 18–Nov 22)', 'Week of Nov 23 (Nov 23–Nov 29)', 'Week of Nov 30 (Nov 30–Dec 2)']);
  assert.deepEqual(weeks.map((b) => b.label), ['Nov 18', 'Nov 23', 'Nov 30']);
  const months = bucketsOf(daysOf('2026-01-01', '2026-03-10'), 'month');
  assert.deepEqual(months.map((b) => [b.label, b.title, b.at.length]), [['Jan', 'January 2026', 31], ['Feb', 'February 2026', 28], ['Mar', 'March 2026 (Mar 1–Mar 10)', 10]]);
  const one = bucketsOf(['2026-11-18', '2026-11-19']);
  assert.deepEqual(one.map((b) => [b.label, b.title]), [['Nov 18', 'Wed, Nov 18'], ['Nov 19', 'Thu, Nov 19']], 'days stay days');
  assert.deepEqual(bucketed([1, 2, 3, 4, 5, 6.5, 7, 8, 9, 10, 11, 12, 13, 14, 15], weeks), [15, 63.5, 42]);
  assert.deepEqual(bucketsOf([]), []);
});

test('usage tokens as the server answers them (every kind, and their total), or a plain count', () => {
  const tokens = (total: number) => ({ input: 1, output: 1, cacheRead: total - 3, cacheWrite: 1, total });
  assert.equal(tokensOf(tokens(500)), 500);
  assert.equal(tokensOf(42), 42);
  assert.equal(tokensOf(null), 0);
  const rows = [
    { project: 'northwind', login: 'jo', name: 'Jo Park', tool: 'Claude Code', sessions: 4, tokens: tokens(900) },
    { project: 'launchpad', login: 'jo', name: 'Jo Park', tool: 'Claude Code', sessions: 1, tokens: tokens(100) },
  ];
  assert.deepEqual(usageBy(rows, 'login'), [{ key: 'jo', name: 'Jo Park', sessions: 5, tokens: 1000 }]);
});

test('lines pushed straight to a branch count as added, a kind of their own', () => {
  assert.equal(linesAdded({ code: 10, tests: 5, docs: 1, config: 1, other: 100, removed: 50 }), 117);
  assert.equal(linesAdded({ code: 10, tests: 5, docs: 1, config: 1, removed: 50 }), 17, 'none sent, none counted');
});

test('what the data covers: a gap is never covered, partial counts with its note, each source speaks for its own charts', () => {
  const coverage = [
    { month: '2026-09', source: 'aws_costs/Ridgeline Labs', level: 'none', note: 'Billing export started in October' },
    { month: '2026-10', source: 'aws_costs/Ridgeline Labs', level: 'full', note: null },
    { month: '2026-10', source: 'claude_usage', level: 'partial', note: 'Claude usage from Oct 25: transcripts are kept 30 days' },
    { month: '2026-11', source: 'github_code', level: 'full', note: null },
  ];
  const gaps = [{ source: 'aws_costs/Ridgeline Labs', months: ['2026-09'] }, { source: 'github_code', months: ['2026-09', '2026-10'] }];
  assert.deepEqual(coverOf(coverage, gaps, 'aws_costs/Ridgeline Labs', '2026-09'), { kind: 'gap', level: 'not collected', note: 'Billing export started in October' });
  assert.deepEqual(coverOf(coverage, gaps, 'aws_costs/Ridgeline Labs', '2026-10'), { kind: 'covered', level: 'full', note: null });
  assert.deepEqual(coverOf(coverage, gaps, 'claude_usage', '2026-10').kind, 'partial');
  assert.deepEqual(coverOf(coverage, [], 'aws_costs/Ridgeline Labs', '2026-09').kind, 'gap', 'a month of level none is a gap, whatever the answer’s gaps say');
  assert.deepEqual(monthsOf('2025-11-20', '2026-02-03'), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.deepEqual(monthsOf('2026-11-18', '2026-11-24'), ['2026-11']);
  assert.equal(monthWords('2026-09'), 'Sep 2026');
  assert.equal(gapWords(gaps, 'costs'), 'AWS (Ridgeline Labs) (Sep 2026)');
  assert.equal(gapWords(gaps, 'prs'), 'GitHub code (Sep 2026, Oct 2026)');
  assert.equal(gapWords(gaps, ['deploys', 'prs']), 'GitHub code (Sep 2026, Oct 2026)', 'a chart of several feeds names the gaps of any');
  assert.equal(gapWords(gaps, 'deploys'), null, 'GitHub code feeds no deploys');
  assert.equal(gapWords(gaps, 'usage'), null);
  assert.equal(gapWords(undefined, 'costs'), null);
  const weeks = bucketsOf(daysOf('2026-09-28', '2026-10-27'), 'week');
  const cover = bucketCover(weeks, gaps, coverage, 'costs');
  assert.deepEqual(cover.map((c) => c.missing), [['AWS (Ridgeline Labs)'], [], [], [], []], 'a week that reaches into a gap month is missing it');
  assert.deepEqual(bucketCover(weeks, gaps, coverage, 'usage').map((c) => c.partial.length), [1, 1, 1, 1, 1], 'partial months carry their note');
  assert.deepEqual(bucketCover(weeks, gaps, coverage, 'usage')[0].partial, [{ source: 'Claude Code usage', note: 'Claude usage from Oct 25: transcripts are kept 30 days' }]);
  assert.deepEqual(bucketCover(weeks, gaps, [{ ...coverage[2], month: '2026-10-01' }], 'usage')[4].partial.length, 1, 'a month sent as its first day is that month');
});

test('which charts each coverage source feeds: the fixed list of docs/API.md, by the collector’s names', () => {
  // docs/API.md, "Which charts each coverage source feeds": bills feed costs, claude_usage usage,
  // GitHub code PRs, commits and lines, CI deploys (and GitHub Actions' bill, which its jobs make).
  assert.deepEqual(
    Object.fromEntries(Object.entries(COVERAGE_FEEDS).map(([k, v]) => [k, [...v.feeds].sort()])),
    {
      aws_costs: ['costs'],
      vendor_costs: ['costs'],
      github_ci: ['costs', 'deploys'],
      github_code: ['commits', 'lines', 'prs'],
      claude_usage: ['usage'],
    },
  );
  // A family's part feeds what the family does: a collector's coverage rows name the organization or vendor.
  for (const s of ['aws_costs', 'aws_costs/Fernway Studio', 'aws_costs/Client A', 'vendor_costs', 'vendor_costs/Anthropic', 'vendor_costs/RunPod']) {
    assert.deepEqual(feedsOf(s), ['costs'], s);
    assert.equal(feeds(s, 'costs'), true, s);
    for (const f of ['usage', 'prs', 'commits', 'lines', 'deploys'] as const) assert.equal(feeds(s, f), false, `${s} feeds no ${f}`);
  }
  assert.deepEqual([...feedsOf('claude_usage')], ['usage']);
  assert.deepEqual([...feedsOf('github_code')].sort(), ['commits', 'lines', 'prs']);
  assert.equal(feeds('github_code', 'deploys'), false);
  assert.equal(feeds('github_ci', 'deploys'), true);
  assert.equal(feeds('github_ci', 'prs'), false);
  // The pages' old guesses are no source of the collector's: they feed nothing, and nor does a source the list doesn't name.
  for (const s of ['AWS', 'GitHub Actions', 'Claude Code', 'GitHub', 'github_pipelines', 'ci_live', '', 'toString', 'constructor', '__proto__']) assert.deepEqual(feedsOf(s), [], s);
  assert.equal(feeds('toString', 'costs'), false);
  // In words, and in the strip's order: costs, then the work, then usage, then the unknown.
  assert.deepEqual(['github_code', 'claude_usage', 'aws_costs/Ridgeline Labs', 'vendor_costs/Anthropic', 'aws_costs', 'mystery', 'github_ci', 'vendor_costs'].map(coverageName),
    ['GitHub code', 'Claude Code usage', 'AWS (Ridgeline Labs)', 'Anthropic', 'AWS', 'mystery', 'GitHub Actions', 'Vendor bills']);
  assert.deepEqual(['mystery', 'claude_usage', 'github_code', 'vendor_costs/OpenAI', 'github_ci', 'aws_costs/Ridgeline Labs', 'aws_costs'].sort(coverageOrder),
    ['aws_costs', 'aws_costs/Ridgeline Labs', 'github_ci', 'vendor_costs/OpenAI', 'github_code', 'claude_usage', 'mystery']);
});
