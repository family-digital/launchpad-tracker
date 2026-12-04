import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CoverageRow } from '../api/eng.ts';
import { GRACE_DAYS, LATE_HOURS, dataStatus, monthBefore } from './eng-data.ts';

const NOW = new Date('2026-12-10T15:00:00Z');
const hoursAgo = (h: number, now = NOW) => new Date(now.getTime() - h * 3_600_000).toISOString();
/** Every table sent `h` hours before `now`, as the summary answers it (`eng_` first, coverage's own too). */
const sent = (h: number | null, over: Record<string, string | null> = {}, now = NOW) => ({
  ...Object.fromEntries(['eng_projects', 'eng_people', 'eng_costs', 'eng_work', 'eng_usage', 'eng_prs', 'eng_coverage', 'eng_deploys'].map((t) => [t, h === null ? null : hoursAgo(h, now)])),
  ...over,
});
/** The collector's sources, each collected in every month given unless `level` says otherwise. */
const SOURCES = ['github_ci', 'aws_costs/Ridgeline Labs', 'aws_costs/Fernway Studio', 'vendor_costs/Anthropic', 'github_code', 'claude_usage'];
const covered = (months: readonly string[], level: (source: string, month: string) => string = () => 'full'): CoverageRow[] =>
  months.flatMap((month) => SOURCES.map((source) => ({ month, source, level: level(source, month), note: null })));

test('loading, and a summary that couldn’t be loaded: quiet, nothing judged', () => {
  const loading = dataStatus({}, NOW);
  assert.deepEqual([loading.state, loading.tone, loading.words, loading.says, loading.sources], ['loading', 'mute', 'Data: loading…', [], []]);
  const failed = dataStatus({ failed: true }, NOW);
  assert.deepEqual([failed.state, failed.tone, failed.words], ['failed', 'mute', 'Data: couldn’t load']);
  // A summary in hand outweighs a later failed read: the last answer stays.
  assert.equal(dataStatus({ summary: { freshness: sent(1), coverage: covered(['2026-12']) }, failed: true }, NOW).state, 'good');
});

test('nothing ever sent (a Tracker with no collector): said in a few words, never as a fault', () => {
  for (const summary of [{ freshness: sent(null) }, { freshness: {} }, { freshness: null }, {}]) {
    const s = dataStatus({ summary }, NOW);
    assert.deepEqual([s.state, s.tone, s.words], ['none', 'mute', 'Data: none yet']);
    assert.deepEqual(s.says, ['Nothing has been collected yet: the collector hasn’t sent a batch.']);
  }
});

test('every source collected this month and sent lately: good, its count in words', () => {
  const s = dataStatus({ summary: { freshness: sent(2), coverage: covered(['2026-11', '2026-12']) } }, NOW);
  assert.deepEqual([s.state, s.tone, s.month], ['good', 'good', '2026-12']);
  assert.equal(s.words, 'Data: 6 of 6 sources live');
  assert.deepEqual(s.says, ['6 of 6 sources are live: collected in Dec 2026 and sent in the last 2 days.']);
  // In the strip's order, by name: the costs' sources, then the work's, then usage.
  assert.deepEqual(s.sources.map((x) => [x.name, x.state]), [
    ['Anthropic', 'live'], ['AWS (Fernway Studio)', 'live'], ['AWS (Ridgeline Labs)', 'live'], ['GitHub Actions', 'live'], ['GitHub code', 'live'], ['Claude Code usage', 'live'],
  ]);
  // A partial month counts as collected, as the strip counts it; one source alone is said in the singular.
  const partial = dataStatus({ summary: { freshness: sent(2), coverage: covered(['2026-12'], (src) => (src === 'claude_usage' ? 'partial' : 'job-level')) } }, NOW);
  assert.equal(partial.state, 'good');
  const one = dataStatus({ summary: { freshness: sent(2), coverage: [{ month: '2026-12', source: 'github_code', level: 'full', note: null }] } }, NOW);
  assert.equal(one.words, 'Data: 1 of 1 source live');
  assert.equal(one.says[0], '1 of 1 source is live: collected in Dec 2026 and sent in the last 2 days.');
});

test('a source not collected in the latest month is off: failing, named, whatever the months before', () => {
  // Ridgeline Labs's AWS: collected last month, not this one (level none); OpenAI: no row this month at all.
  const coverage = [...covered(['2026-11', '2026-12'], (src, m) => (src === 'aws_costs/Ridgeline Labs' && m === '2026-12' ? 'none' : 'full')), { month: '2026-11', source: 'vendor_costs/OpenAI', level: 'full', note: null }];
  const s = dataStatus({ summary: { freshness: sent(1), coverage } }, NOW);
  assert.deepEqual([s.state, s.tone, s.words], ['failing', 'bad', 'Data: 5 of 7 sources live']);
  assert.deepEqual(s.says, ['5 of 7 sources are live: collected in Dec 2026 and sent in the last 2 days.', 'Not collected in Dec 2026: AWS (Ridgeline Labs), OpenAI.']);
  assert.deepEqual(s.sources.filter((x) => x.state === 'off').map((x) => x.source), ['aws_costs/Ridgeline Labs', 'vendor_costs/OpenAI']);
  // A gap in an earlier month is the strip's and the charts' to show, not a fault now.
  const old = dataStatus({ summary: { freshness: sent(1), coverage: covered(['2026-10', '2026-11', '2026-12'], (src, m) => (src === 'aws_costs/Ridgeline Labs' && m === '2026-10' ? 'none' : 'full')) } }, NOW);
  assert.equal(old.state, 'good');
});

test('a source whose table hasn’t come in two days is late: stale, a warning, the rest still live', () => {
  // Claude Code's use comes from a Mac, once a day: three days without it.
  const s = dataStatus({ summary: { freshness: sent(1, { eng_usage: hoursAgo(72) }), coverage: covered(['2026-12']) } }, NOW);
  assert.deepEqual([s.state, s.tone, s.words], ['stale', 'warn', 'Data: 5 of 6 sources live, 1 late']);
  assert.deepEqual(s.says, ['5 of 6 sources are live: collected in Dec 2026 and sent in the last 2 days.', 'Not sent in over 2 days: Claude Code usage.']);
  // Each source answers to the tables it feeds: GitHub code to work and pull requests, GitHub Actions to costs and deploys.
  const work = dataStatus({ summary: { freshness: sent(1, { eng_work: hoursAgo(60) }), coverage: covered(['2026-12']) } }, NOW);
  assert.deepEqual(work.sources.filter((x) => x.state === 'late').map((x) => x.source), ['github_code']);
  const costs = dataStatus({ summary: { freshness: sent(1, { eng_costs: hoursAgo(60) }), coverage: covered(['2026-12']) } }, NOW);
  assert.deepEqual(costs.sources.filter((x) => x.state === 'late').map((x) => x.name), ['Anthropic', 'AWS (Fernway Studio)', 'AWS (Ridgeline Labs)', 'GitHub Actions']);
  // The edge: exactly LATE_HOURS is not yet late; a minute past it is. A table never sent is no table late.
  assert.equal(dataStatus({ summary: { freshness: sent(1, { eng_usage: hoursAgo(LATE_HOURS) }), coverage: covered(['2026-12']) } }, NOW).state, 'good');
  assert.equal(dataStatus({ summary: { freshness: sent(1, { eng_usage: hoursAgo(LATE_HOURS + 1 / 60) }), coverage: covered(['2026-12']) } }, NOW).state, 'stale');
  assert.equal(dataStatus({ summary: { freshness: sent(1, { eng_usage: null, eng_deploys: null }), coverage: covered(['2026-12']) } }, NOW).state, 'good');
  // People and projects feed no source: late alone, they leave every source live.
  assert.equal(dataStatus({ summary: { freshness: sent(1, { eng_people: hoursAgo(90) }), coverage: covered(['2026-12']) } }, NOW).state, 'good');
});

test('off and late together: failing, both said; a source the list doesn’t name is judged on its coverage alone', () => {
  const coverage = [...covered(['2026-12'], (src) => (src === 'vendor_costs/Anthropic' ? 'none' : 'full')), { month: '2026-12', source: 'jira', level: 'full', note: null }];
  const s = dataStatus({ summary: { freshness: sent(1, { eng_usage: hoursAgo(80), eng_costs: hoursAgo(80) }), coverage } }, NOW);
  assert.deepEqual([s.state, s.tone], ['failing', 'bad']);
  assert.equal(s.words, 'Data: 2 of 7 sources live, 4 late');
  assert.deepEqual(s.says.slice(1), ['Not collected in Dec 2026: Anthropic.', 'Not sent in over 2 days: AWS (Fernway Studio), AWS (Ridgeline Labs), GitHub Actions, Claude Code usage.']);
  assert.equal(s.sources.find((x) => x.source === 'jira')?.state, 'live');
});

test('a month’s first days lean on the month before: the bills come a day late', () => {
  const at = (iso: string) => new Date(iso);
  const status = (coverage: CoverageRow[], now: Date) => dataStatus({ summary: { freshness: sent(1, {}, now), coverage } }, now);
  const coverage = covered(['2026-11', '2026-12'], (src, m) => (m === '2026-12' && src.startsWith('vendor_costs') ? 'none' : 'full'));
  for (let d = 1; d <= GRACE_DAYS; d += 1) assert.equal(status(coverage, at(`2026-12-0${d}T23:30:00Z`)).state, 'good', `Dec ${d}`);
  assert.equal(status(coverage, at(`2026-12-0${GRACE_DAYS + 1}T00:30:00Z`)).state, 'failing');
  // Not collected the month before either: off, grace or none.
  const never = covered(['2026-11', '2026-12'], (src) => (src.startsWith('vendor_costs') ? 'none' : 'full'));
  assert.equal(status(never, at('2026-12-02T08:00:00Z')).state, 'failing');
  // The grace is for this month alone: a latest month gone by is judged as it stands.
  const back = covered(['2026-10', '2026-11'], (src, m) => (m === '2026-11' && src === 'github_code' ? 'none' : 'full'));
  assert.equal(status(back, at('2026-12-02T08:00:00Z')).state, 'failing');
  // Across a year's turn.
  const jan = covered(['2026-12', '2027-01'], (src, m) => (m === '2027-01' && src === 'github_code' ? 'none' : 'full'));
  assert.equal(status(jan, at('2027-01-01T08:00:00Z')).state, 'good');
});

test('data with no coverage (an older collector): the tables alone, the newest batch in words', () => {
  const s = dataStatus({ summary: { freshness: sent(3), coverage: [] } }, NOW);
  assert.deepEqual([s.state, s.tone, s.words, s.says, s.month], ['good', 'good', 'Data: last sent 3 hours ago', [], null]);
  const late = dataStatus({ summary: { freshness: sent(3, { eng_usage: hoursAgo(100), eng_deploys: null }) } }, NOW);
  assert.deepEqual([late.state, late.tone, late.words], ['stale', 'warn', 'Data: last sent 3 hours ago']);
  assert.deepEqual(late.says, ['Not sent in over 2 days: usage.']);
});

test('the month before', () => {
  assert.equal(monthBefore('2026-12'), '2026-11');
  assert.equal(monthBefore('2027-01'), '2026-12');
  assert.equal(monthBefore('2026-10'), '2026-09');
});
