import { createContext, useContext, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';

import { useEngCosts, useEngPrs, useEngSummary, useEngUsage, useEngVelocity, type CostLine, type CoverageRow, type Gap, type EngAsk, type EngCosts, type EngProject, type EngSummary, type EngVelocity, type VelocityRow } from '../api/eng.ts';
import type { TrackerLink } from '../api/types.ts';
import { dayOf } from '../lib/dates.ts';
import { dataStatus } from '../lib/eng-data.ts';
import {
  LINE_KINDS,
  MEASURES,
  RANGE_KEYS,
  RANGE_LABEL,
  costLinesCsv,
  count,
  csvName,
  dayStacks,
  dayWords,
  daysOf,
  doraWords,
  engNamesFrom,
  freshnessOf,
  hasData,
  hours,
  isOurs,
  linesAdded,
  measureDays,
  organizationsWords,
  oursAndTheirs,
  pct,
  portfolioLines,
  bucketed,
  bucketsOf,
  grainOf,
  GRAIN_WORDS,
  billsOnly,
  usageBy,
  coverOf,
  coverageName,
  coverageOrder,
  gapWords,
  monthWords,
  monthsOf,
  bucketCover,
  type Feed,
  tokensOf,
  LIST_PRICE_LABEL,
  presetRange,
  projectTotals,
  providerColorSlot,
  providerName,
  providerSlot,
  providerTotals,
  providersOf,
  rangeError,
  rangeOf,
  rangeWords,
  sourceColorSlot,
  sourceSlot,
  sourceTotals,
  accountsOf,
  prsByProject,
  toCsv,
  usd,
  usdShort,
  withRange,
  type EngView,
  type Measure,
  type Range,
  type TrackerMode,
} from '../lib/eng.ts';
import { projectTrackers } from '../lib/trackers.ts';
import { navigate, useLocation } from '../nav.ts';
import { FONT, HouseNote, LoadFailedCard, LoadingCard, Press } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { Bars, CHART_TD, CHART_TH, Columns, HATCH, Legend, NUM, Scroll, SplitBar, Stat, Swatch, TableView, Tip } from './chart.tsx';
import { DataPill } from './eng-data.tsx';
import { TT } from './theme.ts';
import { FrontDoor } from './trackers.tsx';
import { Foot, Head, LINK_BTN, Pill, SMALL_BTN, TCARD } from './ui.tsx';

/**
 * Engineering's names on this Tracker, as its pages are built: `VITE_ENG_NAMES` where the build sets it, else the
 * Tracker's own (`eng-names.ts`, a file a copy may not have), else the defaults (lib/eng.ts, `engNamesFrom`).
 */
const OWN_NAMES = import.meta.glob<{ ENG_NAMES: unknown }>('./eng-names.ts', { eager: true });
const NAMES = engNamesFrom(import.meta.env.VITE_ENG_NAMES, Object.values(OWN_NAMES)[0]?.ENG_NAMES);

/**
 * Engineering (docs/API.md, "Engineering"), staff alone (`eng.read`). A project's Tracker has one page,
 * Engineering: what the project cost, split by who provides it (our organizations, the
 * client), and its team's velocity. The company's Tracker has two: Portfolio (what every service
 * and project of ours cost us, client-provided costs left out) and Velocity (by person, project and
 * the company, with a page per person). The range is in the address, so a view can be sent on. The Portfolio opens
 * with the company's front door: every project's Tracker (`trackers`, staff's alone).
 */
export function EngBody({ view, mode, mayRead, trackers = [] }: { view: EngView; mode: TrackerMode; mayRead: boolean; trackers?: readonly TrackerLink[] }) {
  const { search } = useLocation();
  const [today] = useState(() => dayOf(new Date()));
  const range = rangeOf(search, today);
  if (!mayRead) return <NoAccess />;
  const project = search.get('project');
  if (view === 'engineering') return <ProjectView range={range} today={today} mode={mode} />;
  if (view === 'portfolio') return project ? <ProjectView range={range} today={today} mode={mode} project={project} /> : <PortfolioView range={range} today={today} trackers={trackers} />;
  const login = search.get('login');
  return login ? <PersonView range={range} today={today} login={login} /> : <VelocityView range={range} today={today} project={project} />;
}

/** The address with some of its query changed (null takes one out). */
function hrefWith(path: string, search: URLSearchParams, change: Record<string, string | null>) {
  const q = new URLSearchParams(search);
  for (const [k, v] of Object.entries(change)) {
    if (v === null) q.delete(k);
    else q.set(k, v);
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** A link inside the Tracker that moves without a reload. */
function Go({ href, children, style }: { href: string; children: ReactNode; style?: CSSProperties }) {
  // On a phone a finger's target: 40px tall.
  const phone = usePhone();
  return (
    <a href={href} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); navigate(href); }} style={{ ...LINK_BTN, ...(phone ? { display: 'inline-flex', alignItems: 'center', minHeight: 40 } : {}), ...style }}>
      {children}
    </a>
  );
}

/** Without `eng.read`: the page isn't in the tabs, and its address says so. */
function NoAccess() {
  return (
    <section aria-labelledby="lt-eng-no" data-lt-eng-section="no-access" style={{ maxWidth: 640 }}>
      <HouseNote tone="neutral">
        <h2 id="lt-eng-no" className="lt-h" style={{ fontSize: 17, fontWeight: 700, margin: '0 0 4px' }}>You don’t have access to this page</h2>
        <p style={{ margin: 0, color: TT.muted }}>What engineering costs and how fast the team goes is for the team and admins.</p>
        <p style={{ margin: '10px 0 0' }}><Go href="/">Go to Overall</Go></p>
      </HouseNote>
    </section>
  );
}

const CHOSEN: CSSProperties = { background: TT.ink, color: TT.surface, borderColor: TT.ink };

/** A row of presses, one chosen (`aria-pressed`): a range, a measure, a grouping. */
function Choice<K extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [K, string])[]; value: K; onChange: (k: K) => void }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {options.map(([k, words]) => (
        <Press key={k} className="lt-press lt-out" aria-pressed={value === k} onClick={() => onChange(k)} style={{ ...SMALL_BTN, borderRadius: 999, ...(value === k ? CHOSEN : {}) }}>
          {words}
        </Press>
      ))}
    </div>
  );
}

/**
 * The one row of filters, above everything it scopes: the range (this week, the last 7 days, this
 * month, or two days of one's own), the range in words, and, at its end, the data's pill: how much
 * of the data is collected, which drops down what the data covers and when the collector last sent
 * each table (`DataPill`).
 */
function RangeBar({ range, today, summary, children }: { range: Range; today: string; summary: { data?: EngSummary; isError: boolean }; children?: ReactNode }) {
  const { path, search } = useLocation();
  const [custom, setCustom] = useState(range.key === 'custom');
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [error, setError] = useState<string | null>(null);
  const fromId = useId();
  const toId = useId();
  const go = (r: Range) => navigate(`${path}${withRange(search, r) ? `?${withRange(search, r)}` : ''}`);
  const pick = (k: Range['key']) => {
    if (k === 'custom') {
      setCustom(true);
      setFrom(range.from);
      setTo(range.to);
      return;
    }
    setCustom(false);
    setError(null);
    go(presetRange(k, today));
  };
  const apply = (f: string, t: string) => {
    const said = rangeError(f, t);
    setError(said);
    if (!said) go({ key: 'custom', from: f, to: t });
  };
  const now = new Date();
  const fresh = freshnessOf(summary.data?.freshness, now);
  const field: CSSProperties = { height: 32, borderRadius: 8, border: `1px solid ${TT.line}`, background: TT.surface, color: TT.ink, padding: '0 8px', fontSize: 13, fontFamily: FONT.sans };
  return (
    <div data-lt-eng-filters style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <Choice label="Range" options={RANGE_KEYS.map((k) => [k, RANGE_LABEL[k]] as const)} value={custom ? 'custom' : range.key} onChange={pick} />
        {custom ? (
          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, color: TT.muted }}>
            <label htmlFor={fromId}>From</label>
            <input id={fromId} className="lt-input" type="date" value={from} max={today} onChange={(e) => { setFrom(e.target.value); apply(e.target.value, to); }} style={field} />
            <label htmlFor={toId}>to</label>
            <input id={toId} className="lt-input" type="date" value={to} max={today} onChange={(e) => { setTo(e.target.value); apply(from, e.target.value); }} style={field} />
          </span>
        ) : null}
        <b data-lt-eng-range style={{ fontSize: 13, color: TT.ink, fontFamily: FONT.clock, letterSpacing: 0.2 }}>{rangeWords(range)}</b>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', minWidth: 0, maxWidth: '100%' }}>
          {children}
          <DataPill status={dataStatus({ summary: summary.data, failed: summary.isError }, now)}>
            <CoverageStrip summary={summary.data} range={range} />
            {fresh.length ? (
              <Foot style={{ fontSize: 12 }}>
                <span data-lt-eng-freshness>Last sent: {fresh.map((f) => `${f.label.toLowerCase()} ${f.words}`).join(' · ')}</span>
              </Foot>
            ) : null}
          </DataPill>
        </span>
      </div>
      <div aria-live="polite">{error ? <p role="alert" style={{ margin: 0, fontSize: 13, color: TT.bad }}>{error}</p> : null}</div>
    </div>
  );
}

/** Nothing has ever come: the page says so (when each table was last sent, never, is the data's pill's). */
function NoData() {
  return (
    <section aria-labelledby="lt-eng-none" data-lt-eng-section="no-data" style={TCARD}>
      <h2 id="lt-eng-none" className="lt-h" style={{ fontSize: 16, fontWeight: 700, color: TT.ink }}>No engineering data yet; the collector hasn’t sent any</h2>
      <p style={{ margin: '6px 0 0', fontSize: 13, color: TT.muted }}>
        Costs, work and deploys show here once the collector sends its first batch.
      </p>
    </section>
  );
}

/** A read that hasn't come yet, failed, or came: loading, a retry, or what it holds (dimmed while a new range loads). */
function Loaded<T>({ q, what, children }: { q: { data?: T; isPending: boolean; isError: boolean; isPlaceholderData?: boolean; refetch: () => unknown }; what: string; children: (data: T) => ReactNode }) {
  if (q.isPending) return <LoadingCard>{`Loading ${what}…`}</LoadingCard>;
  if (q.isError && !q.data) return <LoadFailedCard text={`The ${what} couldn’t be loaded. Check your connection and try again.`} onRetry={() => void q.refetch()} />;
  if (!q.data) return null;
  return <div aria-busy={q.isPlaceholderData || undefined} style={{ display: 'flex', flexDirection: 'column', gap: 20, opacity: q.isPlaceholderData ? 0.6 : 1, transition: 'opacity 140ms ease' }}>{children(q.data)}</div>;
}

/** A file made in the page and handed to the browser to keep (a UTF-8 mark first, so spreadsheets read it right). */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const sourceColor = (s: string) => TT.sources[sourceColorSlot(s, NAMES, TT.sources.length)];
const providerColor = (p: string) => TT.providers[providerColorSlot(p, NAMES, TT.providers.length)];
/** What an estimate is, now that costs are bills alone (docs/API.md, "Engineering"). */
const NOT_FINAL = 'A bill the vendor reports late, or one worked out from its usage';
/** An amount, "~" first when any of it is an estimate. */
const money = (n: number, estimated = 0) => `${estimated ? '~' : ''}${usd(n)}`;

// ——— What the data covers ———

/** What each source's data covers, a month (the summary's `coverage`), for every chart under a view. */
const Coverage = createContext<readonly CoverageRow[]>([]);

/** A chart's word on where its data doesn't reach: those months are hatched and said "not collected", never zero. */
function GapNote({ gaps, feed }: { gaps?: readonly Gap[] | null; feed: Feed | readonly Feed[] }) {
  const words = gapWords(gaps, feed);
  if (!words) return null;
  return (
    <p data-lt-gap-note={typeof feed === 'string' ? feed : feed.join(' ')} style={{ margin: '0 0 8px', display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, color: TT.muted }}>
      <i aria-hidden style={{ width: 14, height: 10, borderRadius: 2, border: `1px solid ${TT.line}`, background: HATCH, flexShrink: 0 }} />
      <span>Not collected: {words}. Those months are hatched, not counted as nothing.</span>
    </p>
  );
}

const COVER_LOOK: Readonly<Record<'covered' | 'partial' | 'gap', CSSProperties>> = {
  covered: { background: TT.accentSoft, color: TT.ink, borderColor: TT.accent },
  partial: { background: TT.surface, color: TT.ink, borderColor: TT.accent, borderStyle: 'dashed' },
  gap: { background: HATCH, color: TT.muted, borderColor: TT.line },
};

/**
 * How deep each source's data goes, a month of the range at a time (source × month, by level): what
 * a figure above or below rests on. A month with nothing is hatched and "not collected"; a partial
 * month counts, its note on a pointer or the focus. The strip is a table, so it reads as one. It is
 * drawn in the data's pill's drop-down, at the head of every Engineering view, not as a card.
 */
function CoverageStrip({ summary, range }: { summary?: EngSummary; range: Range }) {
  const [at, setAt] = useState<{ source: string; month: string } | null>(null);
  const coverage = summary?.coverage ?? [];
  if (!coverage.length) return null;
  const months = monthsOf(range.from, range.to);
  const sources = [...new Set(coverage.map((c) => c.source))].sort(coverageOrder);
  const gaps = summary?.gaps ?? [];
  const words = (c: ReturnType<typeof coverOf>) => (c.kind === 'gap' ? 'Not collected' : c.level) + (c.note ? `: ${c.note}` : '');
  return (
    <section aria-labelledby="lt-eng-coverage" data-lt-eng-coverage style={{ minWidth: 0 }}>
      <Head id="lt-eng-coverage" title="What the data covers" level={3} aside={
        <span style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, color: TT.muted }}>
          {(['covered', 'partial', 'gap'] as const).map((k) => (
            <span key={k} style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }}>
              <i aria-hidden style={{ width: 14, height: 10, borderRadius: 2, border: '1px solid', ...COVER_LOOK[k] }} />{k === 'covered' ? 'Collected' : k === 'partial' ? 'Partial (counted)' : 'Not collected'}
            </span>
          ))}
        </span>
      } />
      <Scroll label="What the data covers, by source and month" fits>
        <table data-lt-coverage style={{ borderCollapse: 'separate', borderSpacing: 3, fontSize: 11, width: '100%', tableLayout: 'fixed' }}>
          <thead>
            <tr><th scope="col" style={{ ...CHART_TH, width: 130, borderBottom: 'none' }}>Source</th>{months.map((m) => <th key={m} scope="col" style={{ ...CHART_TH, borderBottom: 'none', fontWeight: 600, textAlign: 'center', padding: '2px 0' }}>{monthWords(m)}</th>)}</tr>
          </thead>
          <tbody>
            {sources.map((src) => (
              <tr key={src} data-lt-coverage-source={src}>
                <th scope="row" style={{ ...CHART_TD, fontWeight: 600, fontSize: 12, padding: '0 8px 0 0' }}>{coverageName(src)}</th>
                {months.map((m) => {
                  const c = coverOf(coverage, gaps, src, m);
                  const on = at?.source === src && at.month === m;
                  return (
                    <td key={m} data-lt-coverage-cell={c.kind} tabIndex={c.note ? 0 : undefined} onPointerEnter={() => setAt({ source: src, month: m })} onPointerLeave={() => setAt(null)} onFocus={() => setAt({ source: src, month: m })} onBlur={() => setAt(null)}
                      style={{ position: 'relative', height: 22, padding: '0 4px', border: '1px solid', borderRadius: 4, textAlign: 'center', ...COVER_LOOK[c.kind] }}>
                      <span style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.kind === 'gap' ? 'not collected' : c.level}</span>
                      <span className="lt-sr">{c.note ? `: ${c.note}` : ''}</span>
                      {on ? <div style={{ position: 'absolute', left: '50%', top: 0 }}><Tip x={0} side="right" title={`${coverageName(src)}, ${monthWords(m)}`} rows={[]} foot={words(c)} /></div> : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
    </section>
  );
}

// ——— A project: what it cost, by who provides it, and its team ———

/**
 * One project's engineering: the project's own Tracker (`/engineering`), or the company's with a
 * project picked from the Portfolio (`/portfolio?project=…`), every provider shown either way.
 */
function ProjectView({ range, today, mode, project }: { range: Range; today: string; mode: TrackerMode; project?: string }) {
  const { search } = useLocation();
  const ask: EngAsk = { from: range.from, to: range.to, project: project ?? null };
  const summary = useEngSummary(ask);
  const costs = useEngCosts(ask);
  const own = summary.data?.projects.find((p) => (project ? p.id === project : true));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }} data-lt-eng-view="project">
      {project ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Go href={hrefWith('/portfolio', search, { project: null })}>← Portfolio</Go>
          <h2 className="lt-h" style={{ fontSize: 22, fontWeight: 700, color: TT.ink }}>{own?.name ?? project}</h2>
          <Foot>Every provider: what we provide and what {own?.client ? own.client : 'the client'} provides.</Foot>
        </div>
      ) : null}
      <RangeBar range={range} today={today} summary={summary} />
      <Loaded q={summary} what="engineering summary">
        {(s) => (!hasData(s.freshness) ? <NoData /> : (
          <Coverage.Provider value={s.coverage ?? []}>
            <Loaded q={costs} what="costs">
              {(c) => <ProjectCosts costs={c} range={range} projects={s.projects} client={own?.client ?? null} />}
            </Loaded>
            <TeamVelocity ask={ask} range={range} title="The team’s velocity" personLinks={mode === 'company'} projects={s.projects} />
          </Coverage.Provider>
        ))}
      </Loaded>
    </div>
  );
}

/** A project's costs: who provides what, each provider by source, each day, and every line. */
function ProjectCosts({ costs, range, projects, client }: { costs: EngCosts; range: Range; projects: readonly EngProject[]; client: string | null }) {
  // Costs are bills alone: a subscription's list price never shows here, whatever the answer holds.
  const lines = billsOnly(costs.lines);
  const series = billsOnly(costs.series);
  if (!lines.length && !series.some((s) => s.values.some((v) => v))) {
    return (
      <section aria-labelledby="lt-eng-cost" data-lt-eng-section="cost" style={TCARD}>
        <Head id="lt-eng-cost" title="What it cost" />
        <Foot>Nothing was spent in this range.</Foot>
      </section>
    );
  }
  return (
    <>
      <WhoProvides lines={lines} client={client} gaps={costs.gaps} />
      <ProviderTiles lines={lines} client={client} />
      <Daily costs={{ ...costs, series }} providers={providersOf(NAMES)} client={client} />
      <LinesTable lines={lines} projects={projects} range={range} withProject={false} client={client} />
    </>
  );
}

/**
 * What we provide against what the client provides, the owner's first question: two sides, ours
 * (our organizations') and the client's (its own accounts), each its sum, and one bar of the
 * whole split by provider under them.
 */
function WhoProvides({ lines, client, gaps }: { lines: readonly CostLine[]; client: string | null; gaps?: readonly Gap[] }) {
  const { ours, theirs, total } = oursAndTheirs(lines, NAMES);
  const byProvider = providerTotals(lines, NAMES);
  const ourParts = byProvider.filter((p) => isOurs(p.provider, NAMES));
  const theirParts = byProvider.filter((p) => !isOurs(p.provider, NAMES));
  const clientName = providerName('client', client);
  // Each side's "~" is its own: the client's estimated bill doesn't mark ours, nor ours theirs.
  const ourEstimate = ourParts.reduce((s, p) => s + p.estimated, 0);
  const theirEstimate = theirParts.reduce((s, p) => s + p.estimated, 0);
  const side: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, flex: '1 1 260px', padding: '4px 0' };
  return (
    <section aria-labelledby="lt-eng-who" data-lt-eng-section="providers" style={TCARD}>
      <Head id="lt-eng-who" title="What it cost, by who provides it" aside={<Foot>{usd(total)} in all</Foot>} />
      <GapNote gaps={gaps} feed="costs" />
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'stretch' }}>
        <div data-lt-eng-side="ours" style={side}>
          <span style={{ fontSize: 12, fontWeight: 700, color: TT.muted, textTransform: 'uppercase', letterSpacing: 0.6 }}>We provide</span>
          <span style={{ fontFamily: FONT.clock, fontSize: 40, fontWeight: 700, lineHeight: '44px', color: TT.ink }}>{money(ours, ourEstimate)}</span>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {ourParts.length ? ourParts.map((p) => (
              <li key={p.provider} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: TT.ink }}>
                <Swatch color={providerColor(p.provider)} />{p.provider}
                <span style={{ fontFamily: FONT.clock, fontSize: 14, marginLeft: 'auto' }}>{money(p.usd, p.estimated)}</span>
              </li>
            )) : <li style={{ fontSize: 13, color: TT.muted }}>Nothing of ours in this range.</li>}
          </ul>
        </div>
        <div aria-hidden style={{ width: 1, background: TT.line, alignSelf: 'stretch' }} />
        <div data-lt-eng-side="theirs" style={side}>
          <span style={{ fontSize: 12, fontWeight: 700, color: TT.muted, textTransform: 'uppercase', letterSpacing: 0.6 }}>{client ? `${clientName} provides` : 'The client provides'}</span>
          <span style={{ fontFamily: FONT.clock, fontSize: 40, fontWeight: 700, lineHeight: '44px', color: TT.ink }}>{money(theirs, theirEstimate)}</span>
          <span style={{ fontSize: 13, color: TT.muted }}>
            {theirParts.length
              ? `On its own accounts: ${theirParts.flatMap((p) => p.sources.map((s) => s.source)).join(', ')}.`
              : client ? `Nothing on ${clientName}’s own accounts in this range.` : 'No client: everything here is ours.'}
          </span>
        </div>
      </div>
      <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <SplitBar label="Who provides it" format={usd} parts={byProvider.map((p) => ({ key: p.provider, label: providerName(p.provider, client), color: providerColor(p.provider), value: p.usd }))} />
        <Legend label="Providers" items={byProvider.map((p) => ({ key: p.provider, label: `${providerName(p.provider, client)}${isOurs(p.provider, NAMES) ? '' : ' (the client’s own)'}`, color: providerColor(p.provider) }))} />
      </div>
    </section>
  );
}

/** A tile per provider: its sum, its share of the whole, and its sources, an estimate marked "~". */
function ProviderTiles({ lines, client }: { lines: readonly CostLine[]; client: string | null }) {
  const byProvider = providerTotals(lines, NAMES);
  const whole = byProvider.reduce((s, p) => s + p.usd, 0);
  const estimated = byProvider.some((p) => p.estimated);
  return (
    <section aria-labelledby="lt-eng-tiles" data-lt-eng-section="tiles">
      <Head id="lt-eng-tiles" title="Each provider, by source" />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 16 }}>
        {byProvider.map((p) => (
          <article key={p.provider} data-lt-eng-tile={p.provider} aria-label={providerName(p.provider, client)} style={{ ...TCARD, borderTop: `4px solid ${providerColor(p.provider)}`, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Stat label={isOurs(p.provider, NAMES) ? `${p.provider} provides` : `${providerName(p.provider, client)} provides`} value={money(p.usd, p.estimated)} line={`${whole ? pct(p.usd / whole) : '—'} of the whole${p.estimated ? ` · ${usd(p.estimated)} of it an estimate` : ''}`} />
            <SplitBar label={`${providerName(p.provider, client)} by source`} format={usd} parts={p.sources.map((s) => ({ key: s.source, label: s.source, color: sourceColor(s.source), value: s.usd }))} />
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
              {p.sources.map((s) => (
                <li key={s.source} data-lt-eng-source={s.source} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: TT.ink }}>
                  <Swatch color={sourceColor(s.source)} />
                  {s.source}
                  {s.estimated ? <Pill tone="mute" title={NOT_FINAL}>Estimate</Pill> : null}
                  <span style={{ fontFamily: FONT.clock, fontSize: 14, marginLeft: 'auto' }}>{money(s.usd, s.estimated)}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      {estimated ? <Foot style={{ display: 'block', marginTop: 8 }}>~ marks an amount that isn’t final: {NOT_FINAL.toLowerCase()}.</Foot> : null}
    </section>
  );
}

/**
 * Each day (week, month), by source: a chart per provider, one under another on one scale, so the
 * days line up and what we spend reads against what the client spends. A source keeps its colour
 * in each. A long range is cut into weeks or months, the table under it the same.
 */
function Daily({ costs, providers, client, ours = false }: { costs: EngCosts; providers: readonly string[]; client: string | null; ours?: boolean }) {
  const grain = grainOf(costs.days.length);
  const buckets = bucketsOf(costs.days, grain);
  const panels = providers
    .map((p) => {
      const st = dayStacks(costs, [p], NAMES);
      return { provider: p, series: st.series, totals: bucketed(st.totals, buckets) };
    })
    .filter((p) => p.series.length);
  const max = Math.max(0, ...panels.flatMap((p) => p.totals));
  const sources = [...new Set(panels.flatMap((p) => p.series.map((s) => s.key)))].sort((a, b) => sourceSlot(a, NAMES) - sourceSlot(b, NAMES));
  const words = GRAIN_WORDS[grain];
  const coverage = useContext(Coverage);
  const cover = bucketCover(buckets, costs.gaps, coverage, 'costs');
  return (
    <section aria-labelledby="lt-eng-daily" data-lt-eng-section="daily" data-lt-grain={grain} style={TCARD}>
      <Head id="lt-eng-daily" title={`${words.each}, by source${ours ? ' (ours)' : ''}`} aside={<Legend label="Sources" items={sources.map((s) => ({ key: s, label: s, color: sourceColor(s) }))} />} />
      <GapNote gaps={costs.gaps} feed="costs" />
      {!panels.length ? <Foot>Nothing was spent in this range.</Foot> : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {panels.map((p) => {
          const name = providerName(p.provider, client);
          const sum = p.totals.reduce((a, b) => a + b, 0);
          return (
            <div key={p.provider} data-lt-eng-daily={p.provider}>
              <h3 className="lt-h" style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 700, color: TT.ink, marginBottom: 4 }}>
                <Swatch color={providerColor(p.provider)} />{isOurs(p.provider, NAMES) ? `${name} provides` : `${name} provides (its own accounts)`}
                <span style={{ fontFamily: FONT.clock, fontWeight: 600, color: TT.muted }}>{usd(sum)}</span>
              </h3>
              <Columns
                days={costs.days}
                max={max}
                height={panels.length > 1 ? 140 : 180}
                series={p.series.map((s) => ({ key: s.key, label: s.key, color: sourceColor(s.key), values: s.values }))}
                format={usd}
                axis={usdShort}
                gaps={costs.gaps}
                coverage={coverage}
                feed="costs"
                label={`${name}: ${usd(sum)} over ${costs.days.length} days, by source, ${words.by}.`}
              />
            </div>
          );
        })}
      </div>
      {panels.length > 1 ? <Foot style={{ display: 'block', marginTop: 6 }}>One scale for every provider, so they compare; the numbers are in the table.</Foot> : null}
      {panels.length ? (
        <TableView summary={`The numbers, ${words.by}`}>
          {panels.map((p) => (
            <table key={p.provider} data-lt-eng-daily-table={p.provider} style={{ borderCollapse: 'collapse', fontSize: 13, marginBottom: 12 }}>
              <caption style={{ textAlign: 'left', fontWeight: 700, color: TT.ink, padding: '4px 0' }}>{providerName(p.provider, client)}</caption>
              <thead><tr><th scope="col" style={CHART_TH}>{grain === 'day' ? 'Day' : grain === 'week' ? 'Week' : 'Month'}</th>{p.series.map((s) => <th key={s.key} scope="col" style={{ ...CHART_TH, ...NUM }}>{s.key}</th>)}<th scope="col" style={{ ...CHART_TH, ...NUM }}>Total</th></tr></thead>
              <tbody>
                {buckets.map((bk, i) => (
                  <tr key={bk.from}><th scope="row" style={{ ...CHART_TD, fontWeight: 400 }}>{bk.title}{cover[i].missing.length ? <span style={{ color: TT.muted }}> (not collected: {cover[i].missing.join(', ')})</span> : null}</th>{p.series.map((s) => <td key={s.key} style={{ ...CHART_TD, ...NUM }}>{cover[i].missing.includes(s.key) ? 'Not collected' : usd(bucketed(s.values, [bk])[0])}</td>)}<td style={{ ...CHART_TD, ...NUM, fontWeight: 700 }}>{cover[i].missing.length && !p.totals[i] ? 'Not collected' : `${usd(p.totals[i])}${cover[i].missing.length ? ' (part)' : ''}`}</td></tr>
                ))}
              </tbody>
            </table>
          ))}
        </TableView>
      ) : null}
    </section>
  );
}

const TH: CSSProperties = { textAlign: 'left', padding: '10px 14px', fontSize: 11, fontWeight: 700, color: TT.muted, borderBottom: `1px solid ${TT.hair}`, whiteSpace: 'nowrap', background: TT.head };
const TD: CSSProperties = { padding: '8px 14px', verticalAlign: 'top', color: TT.ink, borderTop: `1px solid ${TT.hair}` };
const TDN: CSSProperties = { ...TD, textAlign: 'right', fontFamily: FONT.clock, fontSize: 14, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
const THN: CSSProperties = { ...TH, textAlign: 'right' };

/** Every line of the range, ours first then the client's, the largest first in each; a CSV of them all. */
function LinesTable({ lines, projects, range, withProject, client }: { lines: readonly CostLine[]; projects: readonly EngProject[]; range: Range; withProject: boolean; client: string | null }) {
  const [all, setAll] = useState(false);
  const MAX = 25;
  const named = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const rows = useMemo(() => [...lines].sort((a, b) => providerSlot(a.provider, NAMES) - providerSlot(b.provider, NAMES) || b.usd - a.usd), [lines]);
  const shown = all ? rows : rows.slice(0, MAX);
  return (
    <section aria-labelledby="lt-eng-lines" data-lt-eng-section="lines" style={{ ...TCARD, padding: 0 }}>
      <div style={{ padding: '14px 16px 4px' }}>
        <Head id="lt-eng-lines" title="Every line" aside={
          <>
            <Foot>{count(rows.length)} {rows.length === 1 ? 'line' : 'lines'}</Foot>
            <Press className="lt-press lt-out" data-lt-eng-csv onClick={() => download(csvName('costs', range), costLinesCsv(rows, projects))} style={SMALL_BTN} disabled={!rows.length}>Download CSV</Press>
          </>
        } />
      </div>
      {!rows.length ? <div style={{ padding: '0 16px 14px' }}><Foot>No lines in this range.</Foot></div> : (
        <div>
        <Scroll label="Every line">
          <table data-lt-eng-lines style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr>
                {withProject ? <th scope="col" style={TH}>Project</th> : null}
                <th scope="col" style={TH}>Provider</th>
                <th scope="col" style={TH}>Source</th>
                <th scope="col" style={TH}>What</th>
                <th scope="col" style={THN}>Quantity</th>
                <th scope="col" style={THN}>Cost</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => {
                const p = named.get(l.project);
                return (
                  <tr key={`${l.project}|${l.provider}|${l.source}|${l.category}|${l.detail}`} data-lt-eng-line={l.provider}>
                    {withProject ? <td style={TD}>{p?.name ?? l.project}{p?.shared ? <span style={{ color: TT.muted }}> (shared)</span> : null}</td> : null}
                    <td style={TD}><span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}><Swatch color={providerColor(l.provider)} />{providerName(l.provider, p?.client ?? client)}</span></td>
                    <td style={TD}><span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}><Swatch color={sourceColor(l.source)} />{l.source}</span></td>
                    <td style={{ ...TD, overflowWrap: 'anywhere', minWidth: 160 }}>{l.category}{l.detail ? <span style={{ color: TT.muted }}> · {l.detail}</span> : null}</td>
                    <td style={TDN}>{l.quantity === null ? '—' : `${count(l.quantity, true)}${l.unit ? ` ${l.unit}` : ''}`}</td>
                    <td style={TDN}>{l.estimated ? <><Pill tone="mute" title={NOT_FINAL}>Estimate</Pill> </> : null}{money(l.usd, l.estimated ? 1 : 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </Scroll>
          {rows.length > MAX ? (
            <div style={{ padding: '10px 16px 14px' }}>
              <Press className="lt-press lt-bare" onClick={() => setAll(!all)} style={LINK_BTN}>{all ? 'Show fewer' : `Show all ${count(rows.length)} lines`}</Press>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

// ——— The company's Portfolio: ours alone ———

/**
 * Portfolio: what every service and project of ours cost our organizations. Client-provided
 * costs are left out, said in so many words, their sum on the side for context. By project (a
 * press opens that project with every provider shown), by provider, by source and by day. Above the range, the front
 * door: every project's Tracker, which no range changes.
 */
function PortfolioView({ range, today, trackers }: { range: Range; today: string; trackers: readonly TrackerLink[] }) {
  const { search } = useLocation();
  const ask: EngAsk = { from: range.from, to: range.to, project: null };
  const summary = useEngSummary(ask);
  const costs = useEngCosts(ask, 'portfolio');
  const pickId = useId();
  const open = (id: string) => navigate(hrefWith('/portfolio', search, { project: id }));
  const phone = usePhone();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }} data-lt-eng-view="portfolio">
      {projectTrackers(trackers).length ? <FrontDoor trackers={trackers} /> : null}
      <RangeBar range={range} today={today} summary={summary}>
        {summary.data?.projects.length ? (
          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', marginLeft: 'auto', fontSize: 13, color: TT.muted }}>
            <label htmlFor={pickId}>Open a project</label>
            <select id={pickId} className="lt-input" value="" onChange={(e) => e.target.value && open(e.target.value)} style={{ height: phone ? 40 : 32, minWidth: 0, maxWidth: '100%', borderRadius: 8, border: `1px solid ${TT.line}`, background: TT.surface, color: TT.ink, fontSize: 13, padding: '0 8px' }}>
              <option value="">Choose…</option>
              {[...summary.data.projects].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}{p.shared ? ' (shared)' : ''}</option>)}
            </select>
          </span>
        ) : null}
      </RangeBar>
      <Loaded q={summary} what="engineering summary">
        {(s) => (!hasData(s.freshness) ? <NoData /> : (
          <Coverage.Provider value={s.coverage ?? []}>
            <Loaded q={costs} what="costs">
              {(c) => <PortfolioCosts costs={c} summary={s} range={range} onOpen={open} />}
            </Loaded>
          </Coverage.Provider>
        ))}
      </Loaded>
    </div>
  );
}

function PortfolioCosts({ costs, summary, range, onOpen }: { costs: EngCosts; summary: EngSummary; range: Range; onOpen: (id: string) => void }) {
  // The rule, held again here: whatever the answer holds, a client's line never counts in the Portfolio.
  const lines = portfolioLines(billsOnly(costs.lines), NAMES);
  const series = billsOnly(costs.series).filter((s) => isOurs(s.provider, NAMES));
  const ours = lines.reduce((a, l) => a + l.usd, 0);
  const leftOut = costs.dropped?.usd ?? summary.costs.byProvider.client ?? Math.max(0, summary.costs.total - summary.costs.ours);
  const byProject = projectTotals(lines, summary.projects);
  const bySource = sourceTotals(lines, NAMES);
  const byProvider = providerTotals(lines, NAMES);
  const estimated = byProvider.reduce((a, p) => a + p.estimated, 0);
  return (
    <>
      <section aria-labelledby="lt-eng-ours" data-lt-eng-section="portfolio" style={TCARD}>
        <Head id="lt-eng-ours" title="What our services and projects cost us" />
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 320px' }}>
            <span style={{ fontFamily: FONT.clock, fontSize: 48, fontWeight: 700, lineHeight: '52px', color: TT.ink }} data-lt-eng-ours>{money(ours, estimated)}</span>
            <p style={{ margin: 0, fontSize: 14, color: TT.ink }}>{`Counts only what ${organizationsWords(NAMES)} pay, on our own work and on clients’ projects alike. `}<b>Client-provided costs are left out.</b></p>
            <GapNote gaps={costs.gaps} feed="costs" />
            <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginTop: 8 }}>
              {byProvider.map((p) => <Stat key={p.provider} label={p.provider} value={money(p.usd, p.estimated)} line={ours ? `${pct(p.usd / ours)} of ours` : undefined} />)}
            </div>
          </div>
          <aside data-lt-eng-left-out aria-label="Left out" style={{ flex: '0 1 260px', border: `1px dashed ${TT.line}`, borderRadius: 10, padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: TT.muted }}>Left out, for context</span>
            <span style={{ fontFamily: FONT.clock, fontSize: 24, fontWeight: 700, color: TT.muted }}>{usd(leftOut)}</span>
            <span style={{ fontSize: 12, color: TT.muted }}>What clients paid on their own accounts in this range. Not counted above.</span>
          </aside>
        </div>
      </section>

      <section aria-labelledby="lt-eng-projects" data-lt-eng-section="by-project" style={TCARD}>
        <Head id="lt-eng-projects" title="By project" aside={<Legend label="Providers" items={byProvider.map((p) => ({ key: p.provider, label: p.provider, color: providerColor(p.provider) }))} />} />
        {!byProject.length ? <Foot>Nothing of ours was spent in this range.</Foot> : (
          <Bars
            label="Our spend by project"
            format={usd}
            rows={byProject.map((p) => ({
              key: p.id,
              label: p.name,
              note: p.shared ? 'Shared: costs no bill splits by project' : p.client ? `${p.client}’s project` : 'Our own',
              parts: Object.entries(p.byProvider).sort(([a], [b]) => providerSlot(a, NAMES) - providerSlot(b, NAMES)).map(([prov, v]) => ({ key: prov, label: prov, color: providerColor(prov), value: v })),
              onPress: () => onOpen(p.id),
              pressHint: 'Opens the project with every provider',
            }))}
          />
        )}
        <TableView summary="The numbers, by project">
          <table data-lt-eng-projects-table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr><th scope="col" style={CHART_TH}>Project</th>{byProvider.map((p) => <th key={p.provider} scope="col" style={{ ...CHART_TH, ...NUM }}>{p.provider}</th>)}<th scope="col" style={{ ...CHART_TH, ...NUM }}>Ours</th></tr></thead>
            <tbody>
              {byProject.map((p) => <tr key={p.id}><th scope="row" style={{ ...CHART_TD, fontWeight: 400 }}>{p.name}</th>{byProvider.map((b) => <td key={b.provider} style={{ ...CHART_TD, ...NUM }}>{usd(p.byProvider[b.provider] ?? 0)}</td>)}<td style={{ ...CHART_TD, ...NUM, fontWeight: 700 }}>{usd(p.usd)}</td></tr>)}
            </tbody>
          </table>
        </TableView>
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16 }}>
        <section aria-labelledby="lt-eng-sources" data-lt-eng-section="by-source" style={TCARD}>
          <Head id="lt-eng-sources" title="By source" />
          {!bySource.length ? <Foot>Nothing in this range.</Foot> : (
            <Bars label="Our spend by source" format={usd} rows={bySource.map((s) => ({ key: s.source, label: s.source, note: s.estimated ? `~ ${usd(s.estimated)} an estimate` : undefined, parts: [{ key: s.source, label: s.source, color: sourceColor(s.source), value: s.usd }] }))} />
          )}
          <TableView summary="The numbers, by source">
            <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr><th scope="col" style={CHART_TH}>Source</th><th scope="col" style={{ ...CHART_TH, ...NUM }}>Ours</th><th scope="col" style={{ ...CHART_TH, ...NUM }}>Of it an estimate</th></tr></thead>
              <tbody>{bySource.map((s) => <tr key={s.source}><th scope="row" style={{ ...CHART_TD, fontWeight: 400 }}>{s.source}</th><td style={{ ...CHART_TD, ...NUM }}>{usd(s.usd)}</td><td style={{ ...CHART_TD, ...NUM }}>{s.estimated ? usd(s.estimated) : '—'}</td></tr>)}</tbody>
            </table>
          </TableView>
        </section>
        <ProviderTiles lines={lines} client={null} />
      </div>

      <Daily costs={{ ...costs, series }} providers={NAMES.organizations} client={null} ours />
      <LinesTable lines={lines} projects={summary.projects} range={range} withProject client={null} />
    </>
  );
}

// ——— Velocity ———

/** The figures at the head of a velocity view, from its people's rows: people, PRs merged, lines, commits, reviews. */
function VelocityFigures({ rows, one = false, people }: { rows: readonly VelocityRow[]; one?: boolean; people?: number }) {
  const t = rows.reduce((a, r) => ({ prs: a.prs + r.prsMerged, opened: a.opened + r.prsOpened, lines: a.lines + linesAdded(r.lines), removed: a.removed + (r.lines?.removed ?? 0), commits: a.commits + r.commits, pushes: a.pushes + r.directPushes, given: a.given + r.reviewsGiven }), { prs: 0, opened: 0, lines: 0, removed: 0, commits: 0, pushes: 0, given: 0 });
  return (
    <div data-lt-eng-figures style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))', gap: 16 }}>
      {one ? <Stat label="Active days" value={count(rows.reduce((a, r) => a + r.activeDays, 0))} line="with work in this range" /> : <Stat label="People" value={people === undefined ? '—' : count(people)} line="with work in this range" />}
      <Stat label="PRs merged" value={count(t.prs)} line={`${count(t.opened)} opened`} />
      <Stat label="Lines added" value={count(t.lines, true)} line={`${count(t.removed, true)} removed`} />
      <Stat label="Commits" value={count(t.commits)} line={`${count(t.pushes)} pushed straight to a branch`} />
      <Stat label="Reviews given" value={count(t.given)} line={t.given ? undefined : 'None given in this range'} />
      {one && rows[0] ? <Stat label="Claude share" value={pct(rows[0].claudeShare)} line="of commits, with a Claude co-author" /> : null}
      {one && rows[0] ? <Stat label="Median merge" value={hours(rows[0].medianMergeHours)} line="PR opened to merged" /> : null}
    </div>
  );
}

/** DORA's measures the data supports, and the one it doesn't yet. */
function DoraFigures({ v, range }: { v: EngVelocity; range: Range }) {
  const d = doraWords(v.dora, range.from, range.to);
  return (
    <section aria-labelledby="lt-eng-dora" data-lt-eng-section="dora" style={TCARD}>
      <Head id="lt-eng-dora" title="Delivery (DORA)" level={3} />
      <GapNote gaps={v.gaps} feed={['deploys', 'prs']} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))', gap: 16 }}>
        <Stat label="Deploy frequency" value={d.frequency} line={d.deploys === null ? undefined : `${count(d.deploys)} deploys in this range`} />
        <Stat label="Lead time" value={d.lead} line="Median, PR opened to merged" />
        <Stat label="Change failure rate" value={d.failure} line={d.failed === null ? 'Failed deploys of all deploys' : `${count(d.failed)} failed`} />
      </div>
      <Foot style={{ display: 'block', marginTop: 8 }}>Time to restore isn’t measured yet.</Foot>
    </section>
  );
}

/** Output each day (week, month), one measure at a time (no second scale): PRs merged, lines added or commits. */
function OutputByDay({ days, range, whose = '', gaps }: { days: EngVelocity['days']; range: Range; whose?: string; gaps?: readonly Gap[] }) {
  const coverage = useContext(Coverage);
  const [measure, setMeasure] = useState<Measure>('prsMerged');
  const all = daysOf(range.from, range.to);
  const grain = grainOf(all.length);
  const buckets = bucketsOf(all, grain);
  const values = measureDays(days, range.from, range.to, measure);
  const label = MEASURES[measure].label;
  const measures = Object.keys(MEASURES) as Measure[];
  const each = Object.fromEntries(measures.map((k) => [k, bucketed(measureDays(days, range.from, range.to, k), buckets)]));
  const feed = MEASURES[measure].feed;
  const missing = Object.fromEntries(measures.map((k) => [k, bucketCover(buckets, gaps, coverage, MEASURES[k].feed).map((c) => c.missing)]));
  return (
    <section aria-labelledby="lt-eng-output" data-lt-eng-section="output" data-lt-grain={grain} style={TCARD}>
      <Head id="lt-eng-output" title={`${whose}${whose ? 'output' : 'Output'} ${GRAIN_WORDS[grain].each.toLowerCase()}`} level={3} aside={<Choice label="Measure" options={measures.map((k) => [k, MEASURES[k].label] as const)} value={measure} onChange={setMeasure} />} />
      <GapNote gaps={gaps} feed={feed} />
      <Columns days={all} series={[{ key: measure, label, color: TT.accent, values }]} gaps={gaps} coverage={coverage} feed={feed} format={(n) => `${count(n)} ${label.toLowerCase()}`} axis={(n) => count(n, true)} label={`${label}: ${count(values.reduce((a, b) => a + b, 0))} in all, ${GRAIN_WORDS[grain].by}.`} />
      <TableView summary={`The numbers, ${GRAIN_WORDS[grain].by}`}>
        <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr><th scope="col" style={CHART_TH}>{grain === 'day' ? 'Day' : grain === 'week' ? 'Week' : 'Month'}</th>{measures.map((k) => <th key={k} scope="col" style={{ ...CHART_TH, ...NUM }}>{MEASURES[k].label}</th>)}</tr></thead>
          <tbody>
            {buckets.map((bk, i) => (
              <tr key={bk.from}><th scope="row" style={{ ...CHART_TD, fontWeight: 400 }}>{bk.title}</th>{measures.map((k) => <td key={k} style={{ ...CHART_TD, ...NUM }}>{missing[k][i].length && !each[k][i] ? 'Not collected' : count(each[k][i])}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </TableView>
    </section>
  );
}

/** The people filter's choices: everyone, or one of our organizations. */
const COMPANIES: readonly (readonly [string, string])[] = [['all', 'Everyone'], ...NAMES.organizations.map((o) => [o, o] as const)];
type CompanyKey = string;
type TableKind = 'people' | 'agents' | 'projects' | 'companies';
const FIRST: Readonly<Record<TableKind, string>> = { people: 'Person', agents: 'Account', projects: 'Project', companies: 'Company' };

/**
 * Output, a row each: our people (with their company, which a filter narrows), the agents' and
 * bots' apart, each project (with its own DORA), or each company. PRs merged, lines by kind,
 * commits, reviews given, the share of commits with a Claude co-author, the median hours from
 * opened to merged, the days with work. In the company's Tracker a person's name opens their page
 * and a project's its team.
 */
function OutputTable({ rows, title, id, personLinks, kind, range, excluded }: { rows: readonly (VelocityRow & { dora?: EngVelocity['dora'] })[]; title: string; id: string; personLinks: boolean; kind: TableKind; range: Range; excluded?: EngVelocity['excluded'] }) {
  const { search } = useLocation();
  const [company, setCompany] = useState<CompanyKey>('all');
  const shown = company === 'all' || kind !== 'people' ? rows : rows.filter((r) => r.company === company);
  const dora = kind === 'projects';
  const csv = () => download(csvName(kind, range), toCsv(
    [kind === 'people' || kind === 'agents' ? 'Login' : 'Id', 'Name', 'Company', 'PRs merged', 'PRs opened', ...LINE_KINDS.map(([, l]) => `Lines: ${l.toLowerCase()}`), 'Commits', 'Direct pushes', 'Reviews given', 'Reviews received', 'Claude share', 'Median merge hours', 'Active days', ...(dora ? ['Deploys', 'Failed deploys'] : [])],
    shown.map((r) => [r.key, r.name, r.company, r.prsMerged, r.prsOpened, ...LINE_KINDS.map(([k]) => r.lines?.[k] ?? 0), r.commits, r.directPushes, r.reviewsGiven, r.reviewsReceived, r.claudeShare, r.medianMergeHours, r.activeDays, ...(dora ? [r.dora?.deploys ?? null, r.dora?.failed ?? null] : [])]),
  ));
  const name = (r: VelocityRow) =>
    personLinks && kind === 'people' ? <Go href={hrefWith('/velocity', search, { login: r.key, project: null, by: null })}>{r.name}</Go>
      : kind === 'projects' ? <Go href={hrefWith('/velocity', search, { project: r.key, by: null })}>{r.name}</Go> : r.name;
  return (
    <section aria-labelledby={id} data-lt-eng-section={kind} style={{ ...TCARD, padding: 0 }}>
      <div style={{ padding: '14px 16px 4px' }}>
        <Head id={id} title={title} level={3} aside={
          <>
            {kind === 'people' ? <Choice label="Company" options={COMPANIES} value={company} onChange={setCompany} /> : null}
            <Press className="lt-press lt-out" onClick={csv} style={SMALL_BTN} disabled={!shown.length}>Download CSV</Press>
          </>
        } />
        {kind === 'agents' ? <Foot style={{ display: 'block', marginBottom: 8 }}>Shown apart from people, and not counted as anyone’s output. An agent that pushes as a person counts as that person.</Foot> : null}
      </div>
      {!shown.length ? <div style={{ padding: '0 16px 14px' }}><Foot>{kind === 'agents' ? 'No agents or bots worked in this range.' : kind === 'people' ? 'No one in this range.' : 'No work in this range.'}</Foot></div> : (
        <Scroll label={title}>
          <table data-lt-eng-people={kind} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr>
                <th scope="col" style={TH}>{FIRST[kind]}</th>
                {kind === 'people' ? <th scope="col" style={TH}>Company</th> : null}
                <th scope="col" style={THN}>PRs merged</th>
                {LINE_KINDS.map(([k, l]) => <th key={k} scope="col" style={THN}>{l}</th>)}
                <th scope="col" style={THN}>Commits</th>
                <th scope="col" style={THN}>Reviews given</th>
                <th scope="col" style={THN}>Claude share</th>
                <th scope="col" style={THN}>Median merge</th>
                <th scope="col" style={THN}>Active days</th>
                {dora ? <><th scope="col" style={THN}>Deploys</th><th scope="col" style={THN}>Change failure</th></> : null}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} data-lt-eng-person={r.key}>
                  <th scope="row" style={{ ...TD, fontWeight: 600, textAlign: 'left' }}>
                    {name(r)}
                    {(kind === 'people' || kind === 'agents') && r.name !== r.key ? <span style={{ display: 'block', fontWeight: 400, fontSize: 12, color: TT.muted }}>{r.key}</span> : null}
                  </th>
                  {kind === 'people' ? <td style={{ ...TD, whiteSpace: 'nowrap' }}>{r.company ?? '—'}</td> : null}
                  <td style={TDN}>{count(r.prsMerged)}</td>
                  {LINE_KINDS.map(([k]) => <td key={k} style={TDN}>{count(r.lines?.[k] ?? 0)}</td>)}
                  <td style={TDN}>{count(r.commits)}</td>
                  <td style={TDN}>{count(r.reviewsGiven)}</td>
                  <td style={TDN}>{pct(r.claudeShare)}</td>
                  <td style={TDN}>{hours(r.medianMergeHours)}</td>
                  <td style={TDN}>{count(r.activeDays)}</td>
                  {dora ? <><td style={TDN}>{r.dora?.deploys === undefined ? '—' : count(r.dora.deploys)}</td><td style={TDN}>{doraWords(r.dora, range.from, range.to).failure}</td></> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
      {excluded?.accounts ? (
        <div style={{ padding: '10px 16px 14px' }}>
          <Foot>Not counted: {count(excluded.accounts)} other {excluded.accounts === 1 ? 'account' : 'accounts'} ({count(excluded.prsMerged)} PRs merged), a client’s people or logins the collector doesn’t know.</Foot>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Claude Code's use (`/api/eng/usage`): sessions and tokens by person (or by project), and each
 * person's on each project. It runs on a subscription, so it is usage and never a cost (the owner:
 * "I don't want to accidentally inflate the real costs"): its API list-price equivalent shows only
 * on each row, labelled so, and is summed nowhere.
 */
function UsageSection({ ask, range, by, login, names, projects }: { ask: EngAsk; range: Range; by: 'login' | 'project'; login?: string; names: ReadonlyMap<string, string>; projects: readonly EngProject[] }) {
  const u = useEngUsage(ask, login);
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? id;
  return (
    <section aria-labelledby="lt-eng-usage" data-lt-eng-section="usage" style={TCARD}>
      <Head id="lt-eng-usage" title="Claude Code usage" level={3} aside={<Foot>On the subscription: usage, not a cost</Foot>} />
      <Loaded q={u} what="Claude Code usage">
        {(data) => {
          const note = <GapNote gaps={data.gaps} feed="usage" />;
          const rows = [...(login ? data.rows.filter((r) => r.login === login) : data.rows)].sort((a, b) => tokensOf(b.tokens) - tokensOf(a.tokens) || b.sessions - a.sessions);
          const who = (r: { login: string; name?: string }) => r.name || names.get(r.login) || r.login;
          if (!rows.length) return <>{note}<Foot>No Claude Code sessions in this range.</Foot></>;
          const groups = usageBy(rows, by);
          const label = (k: string, name: string) => (by === 'login' ? (name !== k ? name : names.get(k) ?? k) : projectName(k));
          const manyProjects = new Set(rows.map((r) => r.project)).size > 1;
          const listed = rows.some((r) => typeof r.listUsd === 'number');
          const csv = () => download(csvName('claude-code-usage', range), toCsv(
            ['Login', 'Person', 'Project', 'Tool', 'Sessions', 'Tokens', ...(listed ? [LIST_PRICE_LABEL] : [])],
            rows.map((r) => [r.login, who(r), projectName(r.project), r.tool, r.sessions, tokensOf(r.tokens), ...(listed ? [r.listUsd ?? null] : [])]),
          ));
          return (
            <>
              {note}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))', gap: 16 }}>
                <Stat label="Sessions" value={count(rows.reduce((a, r) => a + (r.sessions || 0), 0))} />
                <Stat label="Tokens" value={count(rows.reduce((a, r) => a + tokensOf(r.tokens), 0), true)} line="input, output and cache" />
                {login ? null : <Stat label={by === 'login' ? 'Using it' : 'Projects using it'} value={count(groups.length)} line={by === 'login' ? 'people and agents in this range' : 'in this range'} />}
              </div>
              {groups.length > 1 ? (
                <Bars label={`Tokens by ${by === 'login' ? 'person' : 'project'}`} format={(n) => `${count(n, true)} tokens`} rows={groups.map((g) => ({ key: g.key, label: label(g.key, g.name), note: `${count(g.sessions)} ${g.sessions === 1 ? 'session' : 'sessions'}`, parts: [{ key: 'tokens', label: 'Tokens', color: TT.accent, value: g.tokens }] }))} />
              ) : null}
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Press className="lt-press lt-out" onClick={csv} style={SMALL_BTN}>Download CSV</Press>
              </div>
              <Scroll label="Claude Code usage, each row">
                <table data-lt-eng-usage style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th scope="col" style={TH}>Person</th>
                      {manyProjects || by === 'project' ? <th scope="col" style={TH}>Project</th> : null}
                      <th scope="col" style={THN}>Sessions</th>
                      <th scope="col" style={THN}>Tokens</th>
                      {listed ? <th scope="col" style={{ ...THN, whiteSpace: 'normal', minWidth: 180 }}>{LIST_PRICE_LABEL}</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={`${r.login}|${r.project}|${r.tool}`} data-lt-eng-usage-row={r.login}>
                        <th scope="row" style={{ ...TD, fontWeight: 600, textAlign: 'left' }}>{who(r)}</th>
                        {manyProjects || by === 'project' ? <td style={TD}>{projectName(r.project)}</td> : null}
                        <td style={TDN}>{count(r.sessions)}</td>
                        <td style={TDN}>{count(tokensOf(r.tokens), true)}</td>
                        {listed ? <td style={{ ...TDN, color: TT.muted }}>{typeof r.listUsd === 'number' ? usd(r.listUsd) : '—'}</td> : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
              <Foot>Costs are bills alone. Claude Code billed through an API key is in Anthropic’s bill, under costs.</Foot>
            </>
          );
        }}
      </Loaded>
    </section>
  );
}

/** A team's velocity: a project's (the project's own Tracker, or one picked in the company's), by person. */
function TeamVelocity({ ask, range, title, personLinks, projects }: { ask: EngAsk; range: Range; title: string; personLinks: boolean; projects: readonly EngProject[] }) {
  const v = useEngVelocity(ask, 'person');
  return (
    <section aria-labelledby="lt-eng-velocity" data-lt-eng-section="velocity" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Head id="lt-eng-velocity" title={title} />
      <Loaded q={v} what="velocity">
        {(data) => <VelocityBody v={data} ask={ask} projects={projects} range={range} personLinks={personLinks} />}
      </Loaded>
    </section>
  );
}

/** By person (a team, or everyone) or by company: the figures, DORA, each day, the rows, the agents apart. */
function VelocityBody({ v, ask, projects, range, personLinks, by = 'person', people: headcount }: { v: EngVelocity; ask: EngAsk; projects: readonly EngProject[]; range: Range; personLinks: boolean; by?: 'person' | 'company'; people?: number }) {
  const { people, agents } = accountsOf(v);
  const names = new Map([...people, ...agents].map((r) => [r.key, r.name]));
  return (
    <>
      <div style={TCARD}><VelocityFigures rows={people} people={by === 'person' ? people.length : headcount} /></div>
      <DoraFigures v={v} range={range} />
      <OutputByDay days={v.days} range={range} gaps={v.gaps} />
      {by === 'company'
        ? <OutputTable rows={people} title="By company" id="lt-eng-companies" personLinks={false} kind="companies" range={range} excluded={v.excluded} />
        : <OutputTable rows={people} title="By person" id="lt-eng-people" personLinks={personLinks} kind="people" range={range} excluded={v.excluded} />}
      {agents.length ? <OutputTable rows={agents} title="Agents and bots" id="lt-eng-agents" personLinks={false} kind="agents" range={range} /> : null}
      <UsageSection ask={ask} range={range} by="login" names={names} projects={projects} />
    </>
  );
}

const BY = [['person', 'People'], ['project', 'Projects'], ['company', 'The company']] as const;

/**
 * The company's Velocity: by person (each a page of their own), by project (each project's team a
 * press away) or for the company as a whole. Our organizations' people only.
 */
function VelocityView({ range, today, project }: { range: Range; today: string; project: string | null }) {
  const { search } = useLocation();
  const byAsked = search.get('by');
  const by: 'person' | 'project' | 'company' = project ? 'person' : byAsked === 'project' || byAsked === 'company' ? byAsked : 'person';
  const ask: EngAsk = { from: range.from, to: range.to, project };
  const summary = useEngSummary(ask);
  const v = useEngVelocity(ask, by);
  const name = project ? summary.data?.projects.find((p) => p.id === project)?.name ?? project : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }} data-lt-eng-view="velocity">
      {project ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Go href={hrefWith('/velocity', search, { project: null, by: 'project' })}>← Every project</Go>
          <h2 className="lt-h" style={{ fontSize: 22, fontWeight: 700, color: TT.ink }}>{name}: its team</h2>
        </div>
      ) : null}
      <RangeBar range={range} today={today} summary={summary}>
        {project ? null : <span style={{ marginLeft: 'auto' }}><Choice label="Group by" options={BY} value={by} onChange={(k) => navigate(hrefWith('/velocity', search, { by: k === 'person' ? null : k }))} /></span>}
      </RangeBar>
      <Loaded q={summary} what="engineering summary">
        {(s) => (!hasData(s.freshness) ? <NoData /> : (
          <Coverage.Provider value={s.coverage ?? []}>
          <Loaded q={v} what="velocity">
            {(data) => (by === 'project' ? <ProjectsVelocity v={data} ask={ask} projects={s.projects} range={range} /> : <VelocityBody v={data} ask={ask} projects={s.projects} range={range} personLinks by={by} people={s.velocity.people} />)}
          </Loaded>
          </Coverage.Provider>
        ))}
      </Loaded>
    </div>
  );
}

/** Each project's output, a row each with its own DORA; a project's name opens its team. */
function ProjectsVelocity({ v, ask, projects, range }: { v: EngVelocity; ask: EngAsk; projects: readonly EngProject[]; range: Range }) {
  const { search } = useLocation();
  const rows = [...v.rows].sort((a, b) => b.prsMerged - a.prsMerged || a.name.localeCompare(b.name));
  return (
    <>
      <section aria-labelledby="lt-eng-by-project" data-lt-eng-section="projects-chart" style={TCARD}>
        <Head id="lt-eng-by-project" title="PRs merged, by project" level={3} />
        {!rows.length ? <Foot>No work in this range.</Foot> : (
          <Bars label="PRs merged by project" format={(n) => count(n)} rows={rows.map((r) => ({ key: r.key, label: r.name, parts: [{ key: 'prs', label: 'PRs merged', color: TT.accent, value: r.prsMerged }], onPress: () => navigate(hrefWith('/velocity', search, { project: r.key, by: null })), pressHint: 'Opens the project’s team' }))} />
        )}
        <TableView summary="The numbers, by project">
          <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr><th scope="col" style={CHART_TH}>Project</th><th scope="col" style={{ ...CHART_TH, ...NUM }}>PRs merged</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.key}><th scope="row" style={{ ...CHART_TD, fontWeight: 400 }}>{r.name}</th><td style={{ ...CHART_TD, ...NUM }}>{count(r.prsMerged)}</td></tr>)}</tbody>
          </table>
        </TableView>
      </section>
      <OutputTable rows={rows} title="Each project" id="lt-eng-projects-rows" personLinks={false} kind="projects" range={range} excluded={v.excluded} />
      <OutputByDay days={v.days} range={range} whose="The company’s " gaps={v.gaps} />
      <UsageSection ask={ask} range={range} by="project" names={new Map()} projects={projects} />
    </>
  );
}

/** One person's page: their output over time, by project (from their pull requests), and the pull requests. */
function PersonView({ range, today, login }: { range: Range; today: string; login: string }) {
  const { search } = useLocation();
  const ask: EngAsk = { from: range.from, to: range.to, project: null };
  const summary = useEngSummary(ask);
  const self = useEngVelocity(ask, 'person', login);
  const prs = useEngPrs(ask, login);
  const me = self.data ? [...self.data.rows, ...(self.data.agents ?? [])].find((r) => r.key === login) : undefined;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }} data-lt-eng-view="person">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Go href={hrefWith('/velocity', search, { login: null })}>← Everyone</Go>
        <h2 className="lt-h" style={{ fontSize: 22, fontWeight: 700, color: TT.ink }} data-lt-eng-person-name>{me?.name ?? login}</h2>
        <Foot>{me?.company ? `${me.company} · ${login}` : login}</Foot>
      </div>
      <RangeBar range={range} today={today} summary={summary} />
      <Coverage.Provider value={summary.data?.coverage ?? []}>
      <Loaded q={self} what="their output">
        {(v) => (
          <>
            {me ? <div style={TCARD}><VelocityFigures one rows={[me]} /></div> : <div style={TCARD}><Foot>No work by {login} in this range.</Foot></div>}
            <OutputByDay days={v.days} range={range} whose="Their " gaps={v.gaps} />
            <UsageSection ask={ask} range={range} by="project" login={login} names={new Map(me ? [[login, me.name]] : [])} projects={summary.data?.projects ?? []} />
          </>
        )}
      </Loaded>
      <Loaded q={prs} what="their pull requests">
        {(p) => {
          const byProject = prsByProject(p.rows, summary.data?.projects ?? [], range.from, range.to);
          return (
            <>
              <section aria-labelledby="lt-eng-their-projects" data-lt-eng-section="their-projects" style={TCARD}>
                <Head id="lt-eng-their-projects" title="By project" level={3} aside={<Foot>From their pull requests</Foot>} />
                {!byProject.length ? <Foot>No pull requests in this range.</Foot> : (
                  <Bars label="Their PRs merged by project" format={(n) => count(n)} rows={byProject.map((r) => ({ key: r.id, label: r.name, note: `${count(r.lines, true)} lines · ${count(r.opened)} opened`, parts: [{ key: 'prs', label: 'PRs merged', color: TT.accent, value: r.merged }] }))} />
                )}
                <TableView summary="The numbers, by project">
                  <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead><tr><th scope="col" style={CHART_TH}>Project</th><th scope="col" style={{ ...CHART_TH, ...NUM }}>PRs merged</th><th scope="col" style={{ ...CHART_TH, ...NUM }}>PRs opened</th><th scope="col" style={{ ...CHART_TH, ...NUM }}>Lines added</th></tr></thead>
                    <tbody>{byProject.map((r) => <tr key={r.id}><th scope="row" style={{ ...CHART_TD, fontWeight: 400 }}>{r.name}</th><td style={{ ...CHART_TD, ...NUM }}>{count(r.merged)}</td><td style={{ ...CHART_TD, ...NUM }}>{count(r.opened)}</td><td style={{ ...CHART_TD, ...NUM }}>{count(r.lines)}</td></tr>)}</tbody>
                  </table>
                </TableView>
              </section>
              <section aria-labelledby="lt-eng-prs" data-lt-eng-section="prs" style={{ ...TCARD, padding: 0 }}>
                <div style={{ padding: '14px 16px 4px' }}><Head id="lt-eng-prs" title="Pull requests" level={3} aside={<Foot>{count(p.rows.length)}{p.truncated ? ' (the newest)' : ''}</Foot>} /></div>
                {!p.rows.length ? <div style={{ padding: '0 16px 14px' }}><Foot>None in this range.</Foot></div> : (
                  <Scroll label="Pull requests">
                    <table data-lt-eng-prs style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <thead><tr><th scope="col" style={TH}>Pull request</th><th scope="col" style={TH}>Repository</th><th scope="col" style={TH}>Merged</th><th scope="col" style={THN}>Lines</th></tr></thead>
                      <tbody>
                        {p.rows.slice(0, 100).map((r) => (
                          <tr key={`${r.repo}#${r.number}`}>
                            <td style={{ ...TD, overflowWrap: 'anywhere' }}><a href={r.url} target="_blank" rel="noopener noreferrer" style={{ color: TT.accentText }}>#{r.number}</a> {r.title}</td>
                            <td style={{ ...TD, whiteSpace: 'nowrap', color: TT.muted }}>{r.repo}</td>
                            <td style={{ ...TD, whiteSpace: 'nowrap' }}>{r.mergedAt ? dayWords(dayOf(new Date(r.mergedAt))) : <span style={{ color: TT.muted }}>Open</span>}</td>
                            <td style={TDN}>+{count(r.additions)} −{count(r.deletions)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {p.rows.length > 100 ? <div style={{ padding: '10px 16px 14px' }}><Foot>The newest 100 of {count(p.rows.length)}.</Foot></div> : null}
                  </Scroll>
                )}
              </section>
            </>
          );
        }}
      </Loaded>
      </Coverage.Provider>
    </div>
  );
}
