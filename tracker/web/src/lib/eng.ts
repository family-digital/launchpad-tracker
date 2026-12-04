/**
 * Engineering's rules for the pages (docs/API.md, "Engineering"): the ranges, the words for money, hours
 * and shares, who provides what, the portfolio rule, the sums the charts and tiles draw, the CSV,
 * and which accounts are people. Pure and tested as functions on values; types only from the API.
 */
import type { CostLine, CoverageRow, Dora, EngCosts, EngPr, EngProject, EngVelocity, Gap, LineKinds, UsageRow, VelocityDay, VelocityRow } from '../api/eng.ts';
import { MONTHS, MONTHS_LONG, WEEKDAYS, addDays, daysBetween, isDay, mondayOf, shortDay, utc, weekdayOf } from './dates.ts';

// ——— Engineering's names ———

/**
 * Engineering's names on a Tracker, the server's too (`config.engNames`, server/eng.js): our organizations, in the
 * order every page shows them (who pays a cost line of ours, whose projects and people are ours), and the sources of
 * cost, bills alone, in the order their colours take: a source keeps its colour on every chart, whatever else is
 * shown. The pages are built with them (`tracker/eng.tsx`).
 */
export type EngNames = { readonly organizations: readonly string[]; readonly sources: readonly string[] };

/** A Tracker's names where it gives none of its own, as the server's (`DEFAULT_ENG_NAMES`, server/eng.js). */
export const DEFAULT_ENG_NAMES: EngNames = Object.freeze({
  organizations: Object.freeze(['Our company']),
  sources: Object.freeze(['GitHub Actions', 'AWS', 'Anthropic', 'OpenAI']),
});

/** A list of names as the server takes one: 1 to 50 distinct names, each 1 to 100 characters, no space at an end. */
const namesList = (x: unknown, also: (name: string) => boolean = () => true): x is readonly string[] =>
  Array.isArray(x) &&
  x.length >= 1 &&
  x.length <= 50 &&
  new Set(x).size === x.length &&
  x.every((n) => typeof n === 'string' && n.trim() === n && n.length >= 1 && n.length <= 100 && also(n));

/**
 * The names the pages are built with: `setting` (`VITE_ENG_NAMES`, JSON `{ organizations, sources }`, either left
 * out for its default) where it is set, else the Tracker's own (`own`, `tracker/eng-names.ts`'s), else the defaults.
 * Names the server wouldn't take are thrown, saying so: the pages never show names the server refuses.
 */
export function engNamesFrom(setting: string | undefined, own: unknown): EngNames {
  let given: unknown = own ?? null;
  if (setting?.trim()) {
    try {
      given = JSON.parse(setting);
    } catch {
      throw new Error('VITE_ENG_NAMES must be JSON: { "organizations": [...], "sources": [...] }.');
    }
  }
  if (given === null) return DEFAULT_ENG_NAMES;
  const g = given as Record<string, unknown>;
  const organizations = g.organizations ?? DEFAULT_ENG_NAMES.organizations;
  const sources = g.sources ?? DEFAULT_ENG_NAMES.sources;
  const shaped = typeof given === 'object' && !Array.isArray(given) && Object.keys(g).every((k) => k === 'organizations' || k === 'sources');
  if (!shaped || !namesList(organizations, (n) => n !== 'client' && n !== 'other') || !namesList(sources)) {
    throw new Error('Engineering’s names are { organizations, sources }: each a list of 1 to 50 distinct names of 1 to 100 characters, no organization client or other.');
  }
  return Object.freeze({ organizations: Object.freeze([...organizations]), sources: Object.freeze([...sources]) });
}

/** Our organizations in words: "A", "A and B", "A, B and C". */
export function organizationsWords(names: EngNames) {
  const o = names.organizations;
  return o.length === 1 ? o[0] : `${o.slice(0, -1).join(', ')} and ${o[o.length - 1]}`;
}

// ——— Who provides what ———

/** The providers, in the order every page shows them: ours first, then the client's. */
export const providersOf = (names: EngNames): readonly string[] => [...names.organizations, 'client'];

/** Whether one of our organizations pays it: what the Portfolio counts. */
export const isOurs = (provider: string, names: EngNames) => names.organizations.includes(provider);

/** A provider's place in the fixed order; one our names don't hold (the client) goes last. */
export const providerSlot = (provider: string, names: EngNames) => {
  const i = names.organizations.indexOf(provider);
  return i < 0 ? names.organizations.length : i;
};

/**
 * A provider's colour among `colours` (theme.ts's `providers`): ours by their place, those past the last but one
 * taking the last but one; the client's always the last.
 */
export const providerColorSlot = (provider: string, names: EngNames, colours: number) =>
  isOurs(provider, names) ? Math.min(providerSlot(provider, names), colours - 2) : colours - 1;

/** A provider in words: the client by its name ("Northwind"), else "The client". */
export const providerName = (provider: string, client: string | null | undefined) => (provider === 'client' ? client?.trim() || 'The client' : provider);

/** A source's place in the fixed order (its colour's step); one our names don't hold is "Other", after them. */
export const sourceSlot = (source: string, names: EngNames) => {
  const i = names.sources.indexOf(source);
  return i < 0 ? names.sources.length : i;
};

/** A source's colour among `colours` (theme.ts's `sources`): by its place, those past the last taking the last. */
export const sourceColorSlot = (source: string, names: EngNames, colours: number) => Math.min(sourceSlot(source, names), colours - 1);

/**
 * What a subscription's use is priced at, never a bill: Claude Code on the subscription. Its API
 * list-price equivalent is usage (`/api/eng/usage`), shown under Velocity and never as a cost (the
 * owner: "I don't want to accidentally inflate the real costs"). Claude Code billed through an API
 * key is in Anthropic's bill, and stays.
 */
export const NOT_BILLS: readonly string[] = ['Claude Code'];

/** Costs are bills alone: any line or series of a subscription's list price is dropped, whatever an answer holds. */
export const billsOnly = <T extends { source: string }>(xs: readonly T[]) => xs.filter((x) => !NOT_BILLS.includes(x.source));

/** Sources in their fixed order, any others after them by name: a comparison of two. */
export const bySourceOrder = (names: EngNames) => (a: string, b: string) => sourceSlot(a, names) - sourceSlot(b, names) || a.localeCompare(b);

/**
 * The portfolio rule: the holistic view counts what our organizations pay, never what a client
 * pays, though our own spend on a client's project counts. The server leaves client lines out of
 * `?view=portfolio` already; the page holds to the rule again, so none can show there.
 */
export const portfolioLines = (lines: readonly CostLine[], names: EngNames) => lines.filter((l) => isOurs(l.provider, names));

// ——— Sums ———

// Sums keep a line's six decimals and are rounded to the cent where they are shown (usd), as the server rounds its
// sums once: rounding each step to the cent drifts (a week of a client's AWS lines, $36.0697, read $36.08).
const add = (a: number, b: number) => Math.round((a + b) * 1e6) / 1e6;
const sum = (xs: readonly number[]) => xs.reduce(add, 0);

/** One provider's spend over the range, by source: its total, how much of it is an estimate, and each source's. */
export type ProviderTotal = { provider: string; usd: number; estimated: number; sources: { source: string; usd: number; estimated: number }[] };

/** Each provider's spend (in the fixed order; a provider with no lines is left out), by source (in theirs). */
export function providerTotals(lines: readonly CostLine[], names: EngNames): ProviderTotal[] {
  const by = new Map<string, Map<string, { usd: number; estimated: number }>>();
  for (const l of lines) {
    const p = by.get(l.provider) ?? new Map();
    by.set(l.provider, p);
    const s = p.get(l.source) ?? { usd: 0, estimated: 0 };
    s.usd = add(s.usd, l.usd);
    if (l.estimated) s.estimated = add(s.estimated, l.usd);
    p.set(l.source, s);
  }
  return [...by.entries()]
    .sort(([a], [b]) => providerSlot(a, names) - providerSlot(b, names) || a.localeCompare(b))
    .map(([provider, m]) => {
      const sources = [...m.entries()].sort(([a], [b]) => bySourceOrder(names)(a, b)).map(([source, v]) => ({ source, ...v }));
      return { provider, usd: sum(sources.map((s) => s.usd)), estimated: sum(sources.map((s) => s.estimated)), sources };
    });
}

/** What we provide against what the client provides: the two sums the owner reads first. */
export function oursAndTheirs(lines: readonly CostLine[], names: EngNames) {
  const ours = sum(lines.filter((l) => isOurs(l.provider, names)).map((l) => l.usd));
  const theirs = sum(lines.filter((l) => !isOurs(l.provider, names)).map((l) => l.usd));
  return { ours, theirs, total: add(ours, theirs) };
}

/** Spend by source over the range, largest first. */
export function sourceTotals(lines: readonly CostLine[], names: EngNames): { source: string; usd: number; estimated: number }[] {
  const m = new Map<string, { usd: number; estimated: number }>();
  for (const l of lines) {
    const s = m.get(l.source) ?? { usd: 0, estimated: 0 };
    s.usd = add(s.usd, l.usd);
    if (l.estimated) s.estimated = add(s.estimated, l.usd);
    m.set(l.source, s);
  }
  return [...m.entries()].map(([source, v]) => ({ source, ...v })).sort((a, b) => b.usd - a.usd || bySourceOrder(names)(a.source, b.source));
}

/** A project's spend over the range, by provider: one row of the Portfolio's "By project". */
export type ProjectTotal = { id: string; name: string; shared: boolean; client: string | null; usd: number; byProvider: Record<string, number> };

/** Spend by project, largest first; a project the list doesn't name keeps its id as its name. */
export function projectTotals(lines: readonly CostLine[], projects: readonly EngProject[]): ProjectTotal[] {
  const named = new Map(projects.map((p) => [p.id, p]));
  const m = new Map<string, ProjectTotal>();
  for (const l of lines) {
    const p = named.get(l.project);
    const row = m.get(l.project) ?? { id: l.project, name: p?.name ?? l.project, shared: p?.shared ?? false, client: p?.client ?? null, usd: 0, byProvider: {} };
    row.usd = add(row.usd, l.usd);
    row.byProvider[l.provider] = add(row.byProvider[l.provider] ?? 0, l.usd);
    m.set(l.project, row);
  }
  return [...m.values()].sort((a, b) => b.usd - a.usd || a.name.localeCompare(b.name));
}

/** A chart's series: a key, its values per day. */
export type DaySeries = { key: string; values: number[] };

/**
 * One provider's spend each day, stacked by source (fixed order, bottom up): the series of
 * `/api/eng/costs` for that provider (or every one of `providers`), each source's days summed, and
 * each day's total. A source with nothing in the range is left out; the others keep their colours.
 */
export function dayStacks(costs: Pick<EngCosts, 'days' | 'series'>, providers: readonly string[], names: EngNames): { series: DaySeries[]; totals: number[] } {
  const n = costs.days.length;
  const m = new Map<string, number[]>();
  for (const s of costs.series) {
    if (!providers.includes(s.provider)) continue;
    const v = m.get(s.source) ?? new Array<number>(n).fill(0);
    for (let i = 0; i < n; i += 1) v[i] = add(v[i], Number(s.values[i]) || 0);
    m.set(s.source, v);
  }
  const series = [...m.entries()].filter(([, v]) => v.some((x) => x !== 0)).sort(([a], [b]) => bySourceOrder(names)(a, b)).map(([key, values]) => ({ key, values }));
  const totals = costs.days.map((_, i) => sum(series.map((s) => Math.max(0, s.values[i]))));
  return { series, totals };
}

// ——— Ranges ———

export type RangeKey = 'week' | '7d' | 'month' | '30d' | '90d' | 'quarter' | 'ytd' | 'custom';
export type Range = { key: RangeKey; from: string; to: string };
export const RANGE_KEYS: readonly RangeKey[] = ['week', '7d', 'month', '30d', '90d', 'quarter', 'ytd', 'custom'];
export const RANGE_LABEL: Readonly<Record<RangeKey, string>> = {
  week: 'This week', '7d': 'Last 7 days', month: 'This month', '30d': 'Last 30 days', '90d': 'Last 90 days', quarter: 'This quarter', ytd: 'Year to date', custom: 'Custom',
};
/** The longest range a page asks for: a year and a day. */
export const MAX_RANGE_DAYS = 366;
const PRESETS = new Set<string>(RANGE_KEYS.filter((k) => k !== 'custom'));

/** A preset's days, through today: from Monday, the last 7, 30 or 90, from the 1st, the quarter's first day, or January 1. */
export function presetRange(key: Exclude<RangeKey, 'custom'>, today: string): Range {
  const y = today.slice(0, 4);
  const m = Number(today.slice(5, 7));
  const from = key === 'week' ? mondayOf(today)
    : key === 'month' ? `${today.slice(0, 8)}01`
      : key === 'quarter' ? `${y}-${String(m - ((m - 1) % 3)).padStart(2, '0')}-01`
        : key === 'ytd' ? `${y}-01-01`
          : addDays(today, -(key === '30d' ? 29 : key === '90d' ? 89 : 6));
  return { key, from, to: today };
}

/** What's wrong with a custom range, in words, or null when it's whole. */
export function rangeError(from: string, to: string): string | null {
  if (!isDay(from) || !isDay(to) || Number.isNaN(utc(from)) || Number.isNaN(utc(to))) return 'Give both days.';
  if (to < from) return 'The first day comes after the last.';
  if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS) return 'A range is at most a year.';
  return null;
}

/** The range in the address (`?range=week`, or `?from=…&to=…`); the last 7 days when there is none, or it isn't whole. */
export function rangeOf(search: URLSearchParams, today: string): Range {
  const from = search.get('from') ?? '';
  const to = search.get('to') ?? '';
  if (from && to && !rangeError(from, to)) return { key: 'custom', from, to };
  const key = search.get('range') ?? '';
  return presetRange(PRESETS.has(key) ? (key as Exclude<RangeKey, 'custom'>) : '7d', today);
}

/** A range as the address carries it, the rest of the address kept. */
export function withRange(search: URLSearchParams, r: Range): string {
  const q = new URLSearchParams(search);
  for (const k of ['range', 'from', 'to']) q.delete(k);
  if (r.key === 'custom') {
    q.set('from', r.from);
    q.set('to', r.to);
  } else if (r.key !== '7d') q.set('range', r.key);
  return q.toString();
}

/** "Nov 18 – Nov 24, 2026", "Nov 24, 2026". */
export function rangeWords(r: { from: string; to: string }) {
  const year = r.to.slice(0, 4);
  return r.from === r.to ? `${shortDay(r.to)}, ${year}` : `${shortDay(r.from)}${r.from.slice(0, 4) !== year ? `, ${r.from.slice(0, 4)}` : ''} – ${shortDay(r.to)}, ${year}`;
}

/** Every day from one to another, both included. */
export function daysOf(from: string, to: string): string[] {
  const n = Math.max(0, daysBetween(from, to) + 1);
  return Array.from({ length: Math.min(n, MAX_RANGE_DAYS) }, (_, i) => addDays(from, i));
}

/** "Tue, Nov 18". */
export const dayWords = (day: string) => `${WEEKDAYS[weekdayOf(day)]}, ${shortDay(day)}`;

// ——— Days, weeks or months ———

/** How finely a chart of a range is cut: days up to about two months, weeks up to about six, months beyond. */
export type Grain = 'day' | 'week' | 'month';
export const grainOf = (days: number): Grain => (days <= 62 ? 'day' : days <= 186 ? 'week' : 'month');

/** A bar's span: its first and last day in the range, the days it holds (their places), and its words. */
export type Bucket = { from: string; to: string; at: number[]; label: string; title: string };

/**
 * The range's days cut into buckets: each day, each week (Monday to Sunday; the first and last as
 * much of their week as the range holds) or each calendar month. `label` is what the axis says,
 * `title` what a tooltip or a table says.
 */
export function bucketsOf(days: readonly string[], grain: Grain = grainOf(days.length)): Bucket[] {
  const out: Bucket[] = [];
  const keyOf = (d: string) => (grain === 'day' ? d : grain === 'week' ? mondayOf(d) : d.slice(0, 7));
  days.forEach((d, i) => {
    const last = out[out.length - 1];
    if (last && keyOf(last.from) === keyOf(d)) {
      last.to = d;
      last.at.push(i);
    } else out.push({ from: d, to: d, at: [i], label: '', title: '' });
  });
  for (const b of out) {
    if (grain === 'day') {
      b.label = shortDay(b.from);
      b.title = dayWords(b.from);
    } else if (grain === 'week') {
      b.label = shortDay(b.from);
      b.title = `Week of ${shortDay(mondayOf(b.from))}${b.from === b.to ? ` (${shortDay(b.from)})` : ` (${shortDay(b.from)}–${shortDay(b.to)})`}`;
    } else {
      const m = Number(b.from.slice(5, 7)) - 1;
      const whole = b.from.slice(8) === '01' && addDays(b.to, 1).slice(5, 7) !== b.to.slice(5, 7);
      b.label = MONTHS[m];
      b.title = `${MONTHS_LONG[m]} ${b.from.slice(0, 4)}${whole ? '' : ` (${shortDay(b.from)}–${shortDay(b.to)})`}`;
    }
  }
  return out;
}

/** A day's values summed into buckets. */
export const bucketed = (values: readonly number[], buckets: readonly Bucket[]) => buckets.map((b) => Math.round(b.at.reduce((a, i) => a + (Number(values[i]) || 0), 0) * 100) / 100);

/** "Each day", "Each week", "Each month". */
export const GRAIN_WORDS: Readonly<Record<Grain, { each: string; by: string }>> = {
  day: { each: 'Each day', by: 'day by day' },
  week: { each: 'Each week', by: 'week by week' },
  month: { each: 'Each month', by: 'month by month' },
};

// ——— Words for numbers ———

const grouped = (n: number, digits = 0) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Dollars: whole from $100 ("$1,450"), cents below it ("$47.40"); a credit has its minus ("−$12.00"). */
export function usd(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  const s = `$${a >= 100 ? grouped(Math.round(a)) : grouped(a, 2)}`;
  return n < 0 && s !== '$0.00' ? `−${s}` : s;
}

/** Dollars on an axis: "$0", "$250", "$1K", "$1.5K", "$12K", "$2.5M". */
export function usdShort(n: number): string {
  const a = Math.abs(n);
  const said = a >= 1e6 ? `${trim(a / 1e6)}M` : a >= 1000 ? `${trim(a / 1000)}K` : a >= 10 || a === 0 ? `${Math.round(a)}` : trim(a, 2);
  return `${n < 0 ? '−' : ''}$${said}`;
}
const trim = (x: number, digits = 1) => String(Number(x.toFixed(digits)));

/** A count in full ("1,234"), or short past 100,000 ("245K", "2.3M", "12.3B") where `short`. */
export function count(n: number, short = false): string {
  if (!Number.isFinite(n)) return '—';
  if (short && Math.abs(n) >= 999_950_000) return `${trim(n / 1e9)}B`; // what would round to "1000M"
  if (short && Math.abs(n) >= 1e6) return `${trim(n / 1e6)}M`;
  if (short && Math.abs(n) >= 1e5) return `${trim(n / 1e3, 0)}K`;
  return grouped(Math.round(n));
}

/** A share (0 to 1) as a percent: "42%", "<1%" for a sliver, "—" for none. */
export function pct(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  if (x > 0 && x < 0.005) return '<1%';
  return `${Math.round(x * 100)}%`;
}

/** Hours as a person says them: "35 min", "5.2 h", "3.1 days"; "—" for none. */
export function hours(h: number | null | undefined): string {
  if (h === null || h === undefined || !Number.isFinite(h)) return '—';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${trim(h)} h`;
  return `${trim(h / 24)} days`;
}

/** How long ago a moment was: "just now", "12 minutes ago", "3 hours ago", "2 days ago", then its day. */
export function agoWords(iso: string | null | undefined, now: Date): string {
  if (!iso) return 'never';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'never';
  const min = Math.round((now.getTime() - at.getTime()) / 60_000);
  if (min < 2) return 'just now';
  if (min < 90) return `${min} minutes ago`;
  const h = Math.round(min / 60);
  if (h < 36) return `${h} hours ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} days ago`;
  return `${MONTHS[at.getUTCMonth()]} ${at.getUTCDate()}${at.getUTCFullYear() !== now.getUTCFullYear() ? `, ${at.getUTCFullYear()}` : ''}`;
}

// ——— Freshness ———

/** The tables the collector sends, in words, in the order the page lists them. */
const TABLES: readonly [string, string][] = [['costs', 'Costs'], ['work', 'Work'], ['usage', 'Usage'], ['prs', 'Pull requests'], ['deploys', 'Deploys'], ['people', 'People'], ['projects', 'Projects']];

/** When each table last had a batch, in words, the tables the summary names (`eng_costs` or `costs`) in the page's order. */
export function freshnessOf(freshness: Record<string, string | null | undefined> | null | undefined, now: Date): { table: string; label: string; at: string | null; words: string }[] {
  const at = new Map(Object.entries(freshness ?? {}).map(([k, v]) => [k.replace(/^eng_/, ''), v ?? null]));
  return TABLES.filter(([k]) => at.has(k)).map(([k, label]) => ({ table: k, label, at: at.get(k) ?? null, words: agoWords(at.get(k), now) }));
}

/** Whether the collector has sent anything at all. */
export const hasData = (freshness: Record<string, string | null | undefined> | null | undefined) => Object.values(freshness ?? {}).some((v) => Boolean(v));

// ——— CSV ———

type Cell = string | number | boolean | null | undefined;

/**
 * Rows as CSV (RFC 4180): a field with a comma, a quote or a line break in quotes, its quotes
 * doubled; a text field that a spreadsheet would run as a formula (=, +, −, @, a tab or a return
 * first) starts with an apostrophe. Numbers go as they are. Lines end CRLF.
 */
export function toCsv(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  const cell = (v: Cell) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** The lines table as CSV: every line, the provider by name, its project by name, dollars to the cent. */
export function costLinesCsv(lines: readonly CostLine[], projects: readonly EngProject[]): string {
  const named = new Map(projects.map((p) => [p.id, p]));
  return toCsv(
    ['Project', 'Provider', 'Source', 'Category', 'Detail', 'Quantity', 'Unit', 'USD', 'Estimate'],
    lines.map((l) => {
      const p = named.get(l.project);
      return [p?.name ?? l.project, providerName(l.provider, p?.client), l.source, l.category, l.detail, l.quantity, l.unit, Math.round(l.usd * 100) / 100, l.estimated];
    }),
  );
}

/** A file's name for a range's download: `engineering-costs-2026-11-18-to-2026-11-24.csv`. */
export const csvName = (what: string, r: { from: string; to: string }) => `engineering-${what}-${r.from}-to-${r.to}.csv`;

// ——— Velocity ———

export type AccountKind = 'person' | 'agent' | 'bot';

/**
 * Whether an account is a person, an agent or a bot: the server's `kind` when it says, else by
 * login (GitHub's `[bot]` suffix is a bot; `claude` and a login ending `agent` are agents).
 */
export function accountKind(row: { key: string; kind?: AccountKind }): AccountKind {
  if (row.kind === 'person' || row.kind === 'agent' || row.kind === 'bot') return row.kind;
  const login = row.key.toLowerCase();
  if (/\[bot\]$/.test(login) || /-bot$/.test(login)) return 'bot';
  if (login === 'claude' || /agent$/.test(login)) return 'agent';
  return 'person';
}

const byOutput = (a: VelocityRow, b: VelocityRow) => b.prsMerged - a.prsMerged || b.commits - a.commits || linesAdded(b.lines) - linesAdded(a.lines) || a.name.localeCompare(b.name);

/** People and the accounts that aren't (agents and bots), each by PRs merged, then commits, lines and name. */
export function splitAccounts<T extends VelocityRow>(rows: readonly T[]): { people: T[]; agents: T[] } {
  return { people: rows.filter((r) => accountKind(r) === 'person').sort(byOutput), agents: rows.filter((r) => accountKind(r) !== 'person').sort(byOutput) };
}

/**
 * A velocity answer's people and its agents and bots. The server answers agents apart (`agents`),
 * its rows our people alone; an answer without `agents` is split by each row's kind.
 */
export function accountsOf(v: Pick<EngVelocity, 'rows' | 'agents'>): { people: VelocityRow[]; agents: VelocityRow[] } {
  if (!v.agents) return splitAccounts(v.rows);
  return { people: [...v.rows].sort(byOutput), agents: [...v.agents].sort(byOutput) };
}

/** A pull request's lines added: by kind where the collector sorted them (generated left out), else all it added. */
export const prLines = (pr: Pick<EngPr, 'additions' | 'kinds'>) => (pr.kinds ? pr.kinds.code + pr.kinds.tests + pr.kinds.docs + pr.kinds.config : pr.additions);

/**
 * One person's pull requests by project: how many merged and opened in the range, and their lines,
 * the most merged first; a project the list doesn't name keeps its id.
 */
export function prsByProject(prs: readonly EngPr[], projects: readonly EngProject[], from: string, to: string): { id: string; name: string; merged: number; opened: number; lines: number }[] {
  const named = new Map(projects.map((p) => [p.id, p.name]));
  const inRange = (at: string | null | undefined) => Boolean(at) && (at as string).slice(0, 10) >= from && (at as string).slice(0, 10) <= to;
  const m = new Map<string, { id: string; name: string; merged: number; opened: number; lines: number }>();
  for (const pr of prs) {
    const row = m.get(pr.project) ?? { id: pr.project, name: named.get(pr.project) ?? pr.project, merged: 0, opened: 0, lines: 0 };
    if (inRange(pr.mergedAt)) {
      row.merged += 1;
      row.lines += prLines(pr);
    }
    if (inRange(pr.createdAt)) row.opened += 1;
    m.set(pr.project, row);
  }
  return [...m.values()].sort((a, b) => b.merged - a.merged || b.lines - a.lines || a.name.localeCompare(b.name));
}

/** Lines added, every kind but removed: lines pushed straight to a branch (`other`) too. */
export const linesAdded = (l: Partial<LineKinds> | null | undefined) => (l?.code ?? 0) + (l?.tests ?? 0) + (l?.docs ?? 0) + (l?.config ?? 0) + (l?.other ?? 0);

/** The kinds of line, in the order the tables show them; lines pushed straight to a branch have no kind of their own. */
export const LINE_KINDS = [['code', 'Code'], ['tests', 'Tests'], ['docs', 'Docs'], ['config', 'Config'], ['other', 'Pushed straight'], ['removed', 'Removed']] as const;

/** What the day chart can show, and how each reads a day. */
export const MEASURES = {
  prsMerged: { label: 'PRs merged', feed: 'prs', of: (d: VelocityDay) => d.prsMerged ?? 0 },
  linesAdded: { label: 'Lines added', feed: 'lines', of: (d: VelocityDay) => d.linesAdded ?? linesAdded(d.lines) },
  commits: { label: 'Commits', feed: 'commits', of: (d: VelocityDay) => d.commits ?? 0 },
} as const satisfies Record<string, { label: string; feed: Feed; of: (d: VelocityDay) => number }>;
export type Measure = keyof typeof MEASURES;

/** One measure for every day of the range, a day with no row a zero. */
export function measureDays(days: readonly VelocityDay[], from: string, to: string, measure: Measure): number[] {
  const at = new Map(days.map((d) => [d.day, d]));
  return daysOf(from, to).map((day) => {
    const d = at.get(day);
    return d ? MEASURES[measure].of(d) : 0;
  });
}

/** DORA's measures in words: how often we deploy, how long a PR takes to merge, how many deploys fail. */
export function doraWords(dora: Dora | null | undefined, from: string, to: string) {
  const days = Math.max(1, daysBetween(from, to) + 1);
  const deploys = dora?.deploys ?? null;
  const perDay = dora?.deploysPerDay ?? (deploys === null ? null : deploys / days);
  const frequency = perDay === null ? '—' : perDay === 0 ? 'None' : perDay >= 1 ? `${trim(perDay)} a day` : `${trim(perDay * 7)} a week`;
  const rate = dora?.changeFailureRate ?? (deploys && dora?.failed !== undefined ? dora.failed / deploys : null);
  return {
    frequency,
    deploys: deploys === null ? null : deploys,
    lead: hours(dora?.leadTimeHours ?? null),
    failure: deploys === 0 ? '—' : pct(rate),
    failed: dora?.failed ?? null,
  };
}

// ——— Usage ———

/**
 * Claude Code's use summed by person or by project, the most tokens first: sessions, tokens and the
 * API list-price equivalent (never a cost, never summed into one).
 */
export function usageBy(rows: readonly UsageRow[], by: 'login' | 'project'): { key: string; name: string; sessions: number; tokens: number }[] {
  const m = new Map<string, { key: string; name: string; sessions: number; tokens: number }>();
  for (const r of rows) {
    const k = r[by];
    const x = m.get(k) ?? { key: k, name: by === 'login' ? r.name || r.login : r.project, sessions: 0, tokens: 0 };
    x.sessions += r.sessions || 0;
    x.tokens += tokensOf(r.tokens);
    m.set(k, x);
  }
  return [...m.values()].sort((a, b) => b.tokens - a.tokens || b.sessions - a.sessions || a.key.localeCompare(b.key));
}

/** Tokens of every kind together: the server's `total`, or a plain count. */
export const tokensOf = (t: UsageRow['tokens'] | null | undefined) => (typeof t === 'number' ? t : t?.total ?? 0);

/** The label the list-price equivalent carries wherever it shows. */
export const LIST_PRICE_LABEL = 'API list-price equivalent: not a cost (subscription)';

// ——— What the data covers ———

/** The charts a coverage source can speak for: the bills', Claude Code's use, PRs, commits, lines and deploys. */
export type Feed = 'costs' | 'usage' | 'prs' | 'commits' | 'lines' | 'deploys';
export const FEEDS: readonly Feed[] = ['costs', 'prs', 'commits', 'lines', 'deploys', 'usage'];

/**
 * Which charts each of the collector's coverage sources feeds: a fixed list, by the collector's own
 * names (`eng_coverage.source`: the collector's own sources, and the costs' `aws_costs/<company>` and
 * `vendor_costs/<vendor>`), as docs/API.md lists it ("Which charts each coverage source feeds").
 * `<name>/<part>` feeds what `<name>` feeds. A source the list doesn't name feeds no chart: the
 * coverage strip shows it, and no chart is hatched for it.
 */
export const COVERAGE_FEEDS: Readonly<Record<string, { label: string; feeds: readonly Feed[] }>> = {
  aws_costs: { label: 'AWS', feeds: ['costs'] },
  vendor_costs: { label: 'Vendor bills', feeds: ['costs'] },
  github_ci: { label: 'GitHub Actions', feeds: ['costs', 'deploys'] },
  github_code: { label: 'GitHub code', feeds: ['prs', 'commits', 'lines'] },
  claude_usage: { label: 'Claude Code usage', feeds: ['usage'] },
};
const familyOf = (source: string) => source.split('/')[0];

/** The charts a coverage source feeds, by the fixed list; none for a source it doesn't name. */
export const feedsOf = (source: string): readonly Feed[] => (Object.hasOwn(COVERAGE_FEEDS, familyOf(source)) ? COVERAGE_FEEDS[familyOf(source)].feeds : []);

/** Whether a coverage source feeds a chart that draws any of `feed`. */
export const feeds = (source: string, feed: Feed | readonly Feed[]) => feedsOf(source).some((f) => (typeof feed === 'string' ? f === feed : feed.includes(f)));

/**
 * A coverage source in words: `aws_costs/Northwind` "AWS (Northwind)", `vendor_costs/Anthropic`
 * "Anthropic", `github_code` "GitHub code"; one the list doesn't name, as it came.
 */
export function coverageName(source: string): string {
  const family = familyOf(source);
  if (!Object.hasOwn(COVERAGE_FEEDS, family)) return source;
  const part = source.slice(family.length + 1);
  if (!part) return COVERAGE_FEEDS[family].label;
  return family === 'vendor_costs' ? part : `${COVERAGE_FEEDS[family].label} (${part})`;
}

/** The coverage strip's order: the costs' sources first, then the work's, then usage, then any the list doesn't name; by name within each. */
export function coverageOrder(a: string, b: string): number {
  const rank = (s: string) => {
    const f = feedsOf(s);
    return f.length ? Math.min(...f.map((x) => FEEDS.indexOf(x))) : FEEDS.length;
  };
  return rank(a) - rank(b) || coverageName(a).localeCompare(coverageName(b));
}

/** A month's level in words, and whether it counts: a gap (`none`, or no row) never does; `partial` does, with its note. */
export type Cover = { kind: 'covered' | 'partial' | 'gap'; level: string; note: string | null };
export function coverOf(coverage: readonly CoverageRow[], gaps: readonly Gap[], source: string, month: string): Cover {
  if (gaps.some((g) => g.source === source && g.months.includes(month))) return { kind: 'gap', level: 'not collected', note: coverage.find((c) => c.source === source && c.month === month)?.note ?? null };
  const row = coverage.find((c) => c.source === source && c.month === month);
  if (!row) return { kind: 'covered', level: 'not described', note: null };
  if (row.level === 'none') return { kind: 'gap', level: 'not collected', note: row.note };
  return { kind: row.level === 'partial' ? 'partial' : 'covered', level: row.level, note: row.note };
}

/** Every month from one day's to another's, `YYYY-MM`. */
export function monthsOf(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const end = to.slice(0, 7);
  for (let k = 0; k < 400; k += 1) {
    const at = `${y}-${String(m).padStart(2, '0')}`;
    if (at > end) break;
    out.push(at);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** "Sep 2026". */
export const monthWords = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** A read's gaps for the sources that feed a chart: who has none in which months, as words ("AWS (Sep 2026, Oct 2026)"), or null for none. */
export function gapWords(gaps: readonly Gap[] | null | undefined, feed: Feed | readonly Feed[]): string | null {
  const mine = (gaps ?? []).filter((g) => feeds(g.source, feed) && g.months.length);
  return mine.length ? mine.map((g) => `${coverageName(g.source)} (${g.months.map(monthWords).join(', ')})`).join('; ') : null;
}

/**
 * What each bucket of a chart is missing, and what of it is partial: of the sources that feed the
 * chart (`COVERAGE_FEEDS`), those with a gap in any month the bucket spans, and the partial months'
 * notes, each source in words. A bucket missing a source is drawn hatched and said "not
 * collected", never as zero.
 */
export function bucketCover(buckets: readonly Bucket[], gaps: readonly Gap[] | null | undefined, coverage: readonly CoverageRow[] | null | undefined, feed: Feed | readonly Feed[]): { missing: string[]; partial: { source: string; note: string | null }[] }[] {
  const mine = (gaps ?? []).filter((g) => feeds(g.source, feed));
  const partial = (coverage ?? []).filter((c) => feeds(c.source, feed) && c.level === 'partial');
  return buckets.map((b) => {
    const months = monthsOf(b.from, b.to);
    return {
      missing: mine.filter((g) => g.months.some((m) => months.includes(m))).map((g) => coverageName(g.source)),
      partial: partial.filter((c) => months.includes(c.month.slice(0, 7))).map((c) => ({ source: coverageName(c.source), note: c.note })),
    };
  });
}

// ——— Mode and pages ———

export type TrackerMode = 'project' | 'company';

/**
 * Which Tracker this is: a project's, or the company's (`TRACKER_MODE=company`), as the server
 * says it (`/api/me`'s `mode`, or the summary's). Until it says, a project's.
 */
export function trackerMode(...said: unknown[]): TrackerMode {
  for (const s of said) {
    if (s && typeof s === 'object') {
      const o = s as { mode?: unknown; tracker?: { mode?: unknown } };
      const m = o.mode ?? o.tracker?.mode;
      if (m === 'company' || m === 'project') return m;
    }
  }
  return 'project';
}

export type EngView = 'engineering' | 'portfolio' | 'velocity';

/** The engineering pages a person sees: none without `eng.read`; a project's Engineering, or the company's Portfolio and Velocity. */
export const engViews = (mayRead: boolean, mode: TrackerMode): EngView[] => (!mayRead ? [] : mode === 'company' ? ['portfolio', 'velocity'] : ['engineering']);

// ——— Charts ———

/**
 * A chart's scale, rounded up to a step that reads (1, 2, 2.5 or 5 of a power of ten), with
 * about `ticks` lines: `{ max, step, ticks }`. Nothing to draw still gets a scale (0 to 1).
 */
export function niceScale(top: number, ticks = 4): { max: number; step: number; ticks: number[] } {
  const v = Number.isFinite(top) && top > 0 ? top : 1;
  const raw = v / ticks;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw - 1e-9) ?? 10 * p;
  const max = Math.round(Math.ceil(v / step - 1e-9) * step * 1e6) / 1e6;
  const out: number[] = [];
  for (let t = 0; t <= max + step / 2; t += step) out.push(Math.round(t * 1e6) / 1e6);
  return { max, step, ticks: out };
}

/** Which days of `n` get a label under a chart `width` wide: about one per `room` pixels, always the first and the last. */
export function dayLabelsAt(n: number, width: number, room = 64): number[] {
  if (n <= 0) return [];
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(width / room))));
  const out: number[] = [];
  for (let i = 0; i < n; i += every) out.push(i);
  if (out[out.length - 1] !== n - 1) {
    if (n - 1 - out[out.length - 1] <= every / 2 && out.length > 1) out.pop();
    out.push(n - 1);
  }
  return out;
}
