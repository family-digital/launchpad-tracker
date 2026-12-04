/**
 * Engineering's data collection in a few words, for a pill at the
 * top: how many of the sources the collector describes are live, which are late and which aren't collected, and the
 * tone the pill takes. The words the pill and its drop-down say; the strip and the times each table was last sent are
 * the summary's own, under it. Pure, tested as a function on values: the summary's `freshness` and `coverage`, and now.
 */
import type { CoverageRow } from '../api/eng.ts';
import { type Feed, agoWords, coverageName, coverageOrder, feedsOf, freshnessOf, hasData, monthWords } from './eng.ts';

/**
 * A table not sent for longer than this is late. GitHub's tables come every hour, the bills every 6 hours and Claude
 * Code's use once a day, so two days is a run missed more than once, never one slow run.
 */
export const LATE_HOURS = 48;

/**
 * In a month's first days a source still counts as live on the month before: the bills come a day late, and a new
 * month holds no commits until its first, so the 1st would otherwise read as nothing collected.
 */
export const GRACE_DAYS = 3;

/** The table each chart's data comes in (`freshnessOf`'s names): a source is late when a table it feeds is. */
const TABLE_OF: Readonly<Record<Feed, string>> = { costs: 'costs', usage: 'usage', prs: 'prs', commits: 'work', lines: 'work', deploys: 'deploys' };

/** Loading, couldn't load, nothing ever sent, or what came: every source live, some late, some not collected. */
export type DataState = 'loading' | 'failed' | 'none' | 'good' | 'stale' | 'failing';
/** The pill's tone: quiet when all is well or there is nothing to say, a warning's when late, a fault's when off. */
export type DataTone = 'good' | 'warn' | 'bad' | 'mute';

/** A source the collector describes: live (collected this month and sent lately), late (not sent lately), or off (not collected this month). */
export type SourceState = { source: string; name: string; state: 'live' | 'late' | 'off' };

export type DataStatus = {
  state: DataState;
  tone: DataTone;
  /** The pill's words, one short line: "Data: 8 of 9 sources live". */
  words: string;
  /** What the drop-down says first, a sentence a line. */
  says: string[];
  sources: SourceState[];
  /** The month the sources are judged on (`YYYY-MM`), the latest the coverage describes; null with none. */
  month: string | null;
};

const HOUR = 3_600_000;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const list = (xs: readonly string[]) => xs.join(', ');

/** The month before `YYYY-MM`. */
export function monthBefore(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * The state of Engineering's data collection, from the summary (`GET /api/eng/summary`'s `freshness` and `coverage`)
 * or the want of one: still loading, or failed to load. Nothing ever sent is "none", said plainly and never as a fault
 * (a Tracker with no collector). Otherwise each source the coverage names is judged on the latest month it describes
 * (the month before too, in a month's first `GRACE_DAYS`): not collected there is off; collected, but a table it feeds
 * not sent in `LATE_HOURS`, is late; else live. A table never sent is no table late: it may have nothing to send.
 * Any source off makes the state failing, else any late stale, else good. With no coverage at all, the tables alone
 * say it: when the newest batch came, late if any table is.
 */
export function dataStatus(
  { summary, failed = false }: { summary?: { freshness?: Record<string, string | null | undefined> | null; coverage?: readonly CoverageRow[] | null } | null; failed?: boolean },
  now: Date,
): DataStatus {
  if (!summary) {
    return failed
      ? { state: 'failed', tone: 'mute', words: 'Data: couldn’t load', says: [], sources: [], month: null }
      : { state: 'loading', tone: 'mute', words: 'Data: loading…', says: [], sources: [], month: null };
  }
  if (!hasData(summary.freshness)) {
    return {
      state: 'none',
      tone: 'mute',
      words: 'Data: none yet',
      says: ['Nothing has been collected yet: the collector hasn’t sent a batch.'],
      sources: [],
      month: null,
    };
  }
  const tables = freshnessOf(summary.freshness, now);
  const late = new Set(tables.filter((t) => t.at && now.getTime() - Date.parse(t.at) > LATE_HOURS * HOUR).map((t) => t.table));
  const sinceWords = `${LATE_HOURS / 24} days`;
  const coverage = summary.coverage ?? [];
  if (!coverage.length) {
    const newest = tables.reduce<string | null>((m, t) => (t.at && (!m || Date.parse(t.at) > Date.parse(m)) ? t.at : m), null);
    const lateLabels = tables.filter((t) => late.has(t.table)).map((t) => t.label.toLowerCase());
    return {
      state: late.size ? 'stale' : 'good',
      tone: late.size ? 'warn' : 'good',
      words: `Data: last sent ${agoWords(newest, now)}`,
      says: late.size ? [`Not sent in over ${sinceWords}: ${list(lateLabels)}.`] : [],
      sources: [],
      month: null,
    };
  }
  const month = coverage.reduce((m, r) => (r.month.slice(0, 7) > m ? r.month.slice(0, 7) : m), '');
  const early = month === now.toISOString().slice(0, 7) && now.getUTCDate() <= GRACE_DAYS;
  const collected = (source: string, m: string) => coverage.some((r) => r.source === source && r.month.slice(0, 7) === m && r.level !== 'none');
  const sources: SourceState[] = [...new Set(coverage.map((r) => r.source))].sort(coverageOrder).map((source) => {
    const name = coverageName(source);
    if (!collected(source, month) && !(early && collected(source, monthBefore(month)))) return { source, name, state: 'off' };
    return { source, name, state: feedsOf(source).some((f) => late.has(TABLE_OF[f])) ? 'late' : 'live' };
  });
  const live = sources.filter((s) => s.state === 'live');
  const lateOnes = sources.filter((s) => s.state === 'late');
  const off = sources.filter((s) => s.state === 'off');
  const total = sources.length;
  const state: DataState = off.length ? 'failing' : lateOnes.length ? 'stale' : 'good';
  const says = [
    `${live.length} of ${total} ${plural(total, 'source is', 'sources are')} live: collected in ${monthWords(month)} and sent in the last ${sinceWords}.`,
    ...(off.length ? [`Not collected in ${monthWords(month)}: ${list(off.map((s) => s.name))}.`] : []),
    ...(lateOnes.length ? [`Not sent in over ${sinceWords}: ${list(lateOnes.map((s) => s.name))}.`] : []),
  ];
  return {
    state,
    tone: state === 'failing' ? 'bad' : state === 'stale' ? 'warn' : 'good',
    words: `Data: ${live.length} of ${total} ${plural(total, 'source', 'sources')} live${lateOnes.length ? `, ${lateOnes.length} late` : ''}`,
    says,
    sources,
    month,
  };
}
