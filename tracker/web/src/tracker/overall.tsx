import { useState, type CSSProperties, type ReactNode } from 'react';

import { useAgentKey, useAgentKeyChange, useRemoveTrackerItem } from '../api/tracker.ts';
import type { TrackerTask } from '../api/types.ts';
import { MONTHS, longDay } from '../lib/dates.ts';
import { messageOf } from '../lib/format.ts';
import {
  DAY,
  T,
  agentStateOf,
  agentWords,
  attentionItems,
  attentionSum,
  bandOf,
  cap,
  dayAt,
  doneOn,
  extraDone,
  fmt,
  holdName,
  needsDecision,
  openByOwner,
  recentlyDone,
  removedItems,
  weekKey,
  weekName,
  type Attention,
  type Pace,
} from '../lib/tracker.ts';
import { capital } from '../lib/words.ts';
import { navigate } from '../nav.ts';
import { ConfirmDialog, FONT, HouseNote, Press } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { TrackerAlerts } from './alerts.tsx';
import { Key, useWidth } from './chart.tsx';
import { TrackerImport } from './import.tsx';
import { TrackerRoad } from './road.tsx';
import { INK, ON_INK, TT } from './theme.ts';
import { Empty, Foot, Head, LINK_BTN, Pill, SMALL_BTN, TCARD, TaskLine, Who, useTrackerCtx } from './ui.tsx';

const fmtT = (t: number | null | undefined) => (t !== null && t !== undefined && Number.isFinite(t) ? fmt(dayAt(t)) : '');

/**
 * Overall (the artifact's first tab), in its order: the band (where the road
 * stands against the plan's targets and any dates a module adds, and the
 * facts, over a calendar strip), Tasks done over time, Goals on the road,
 * Needs attention, the alerts (what the daily rules and the agent raised), the
 * panels (Needs a decision, Finished, Done not in the plan, Who's on what),
 * Removed with Restore, the import and the agent's key.
 */
export function TrackerOverall({ focus }: { focus: { task?: string; goal?: string; n?: number } }) {
  const ctx = useTrackerCtx();
  const attention = attentionItems(ctx.m);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <SetUp />
      <TrackerImport place="empty" />
      <Band attention={attention} />
      <Burn />
      <TrackerRoad focus={focus} />
      <NeedsAttention items={attention} />
      <TrackerAlerts />
      <div data-lt-tracker-panels style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 16 }}>
        <DecidePanel />
        <FinishedPanel />
        <ExtraPanel />
        <WhoPanel />
      </div>
      <RemovedBox />
      <TrackerImport place="foot" />
      {ctx.may('agent.key') ? <AgentKeyPanel /> : null}
    </div>
  );
}

/** A project never set up: its admin is asked to name it and give it its dates. */
function SetUp() {
  const { project, may, openSettings, m } = useTrackerCtx();
  if (project.version > 0 || !may('project.change')) return null;
  const lists = m.cal.lists.map((l) => `${l.list.of}’s`);
  const dates = lists.length ? `, the plan’s dates and ${lists.join(' and ')}` : ' and the plan’s dates';
  return (
    <section aria-labelledby="lt-tracker-setup" data-lt-tracker-section="setup" style={{ ...TCARD, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <h2 id="lt-tracker-setup" className="lt-h" style={{ fontSize: 15, fontWeight: 700, color: TT.ink }}>Set up the project</h2>
        <Foot>{`Its name and client, week 1, the weeks on hold${dates}. Every chart and state here is measured against them.`}</Foot>
      </div>
      <Press className="lt-press lt-out" aria-haspopup="dialog" onClick={openSettings} style={SMALL_BTN}>Project settings</Press>
    </section>
  );
}

/** The band: the headline and its sentence, the facts, and the calendar strip under them. */
function Band({ attention }: { attention: readonly Attention[] }) {
  const { m, pace } = useTrackerCtx();
  const b = bandOf(m, pace, attention);
  return (
    <section aria-labelledby="lt-tracker-h1" data-lt-tracker-section="band" data-lt-on-ink style={{ background: INK, color: '#fff', borderRadius: 16, padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 20, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.72)' }}>{b.label}</span>
          <p id="lt-tracker-h1" style={{ margin: 0, fontSize: 24, fontWeight: 700, lineHeight: '30px' }}>{b.headline}</p>
          <p style={{ margin: 0, fontSize: 14, lineHeight: '20px', color: 'rgba(255,255,255,0.82)' }}>{b.say}</p>
        </div>
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(120px, 1fr))', gap: '10px 22px' }}>
          {b.facts.map((f) => (
            <div key={f.label} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <dt style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.72)' }}>{f.label}</dt>
              <dd style={{ margin: 0, fontFamily: FONT.clock, fontSize: 26, fontWeight: 700, color: f.tone === 'bad' ? ON_INK.danger : f.tone === 'warn' ? ON_INK.warning : '#fff' }}>{f.value}</dd>
              <dd style={{ margin: 0, fontSize: 12, color: 'rgba(255,255,255,0.72)' }}>{f.line}</dd>
            </div>
          ))}
        </dl>
      </div>
      <Strip pace={pace} />
    </section>
  );
}

/**
 * Where a chart starts and ends: from `from` to the project's end with room
 * after it, stretched to show where done is heading (never past 70 days on),
 * and always past today.
 */
function chartSpan(from: number, end: number, today: number, late: number, after: number, room: number) {
  const b = Math.max(end + after * DAY, Math.min(late, end + 70 * DAY) + room * DAY, today + 7 * DAY);
  return { a: from, b: Math.max(b, from + 28 * DAY) };
}

/** The band's calendar strip: work so far, the estimate as a range, the plan's dates above the line, a module's below, the holds shaded. */
function Strip({ pace }: { pace: Pace }) {
  const { m, may, openSettings } = useTrackerCtx();
  const { cal } = m;
  const [box, width] = useWidth<HTMLDivElement>();
  const E = pace.est;
  const TODAY = T(m.today);
  const W = Math.max(320, width);
  const H = 122;
  const wide = W >= 700;
  const { a, b } = chartSpan(T(cal.start) - 3 * DAY, T(cal.end), TODAY, E?.late ?? 0, 18, 7);
  const x = (t: number) => 8 + ((Math.min(Math.max(t, a), b) - a) / (b - a)) * (W - 16);
  const y = 54;
  const ticks: ReactNode[] = [];
  for (let t = T(dayAt(a)) - (((new Date(a).getUTCDay() + 6) % 7) * DAY) + 7 * DAY; t <= b; t += 7 * DAY) {
    const d = new Date(t);
    const first = d.getUTCDate() <= 7;
    ticks.push(<line key={t} x1={x(t)} x2={x(t)} y1={y - (first ? 6 : 3)} y2={y + (first ? 6 : 3)} stroke="rgba(255,255,255,0.35)" />);
    if (first) ticks.push(<text key={`l${t}`} x={x(t)} y={y + 20} textAnchor="middle" fill="rgba(255,255,255,0.6)" fontSize={11}>{MONTHS[d.getUTCMonth()]}</text>);
  }
  const majors = cal.targets.filter((t) => t.major);
  const minors = cal.targets.filter((t) => !t.major);
  const { owners } = cal.words;
  const said = [
    `Calendar from ${longDay(cal.start)} to ${longDay(dayAt(b))}: today ${fmtT(TODAY)}.`,
    cal.targets.length ? `${cap(owners)} targets: ${cal.targets.map((t) => `${t.label} ${longDay(t.date)}`).join(', ')}.` : '',
    ...cal.lists.map(({ list, dates }) => (dates.length ? `${capital(list.of)}: ${dates.map((c) => `${c.label} ${longDay(c.date)}`).join(', ')}.` : '')),
    cal.holds.length === 1 ? `The ${holdName(cal.holds[0]).toLowerCase()} is shaded.` : cal.holds.length ? 'The holds are shaded.' : '',
    E ? `Done is heading for ${fmtT(E.early)} to ${E.late ? fmtT(E.late) : 'later'}, most likely ${fmtT(E.likely)}.` : pace.why,
  ].filter(Boolean).join(' ');
  return (
    <>
      <div ref={box} role="img" aria-label={said} style={{ width: '100%' }}>
        {width ? (
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} aria-hidden style={{ display: 'block', fontFamily: FONT.sans }}>
            {cal.holds.map((h) => <rect key={h.from} x={x(T(h.from))} y={y - 6} width={Math.max(0, x(T(h.to) + DAY) - x(T(h.from)))} height={12} fill="rgba(255,255,255,0.18)" />)}
            <line x1={x(a)} x2={x(b)} y1={y} y2={y} stroke="rgba(255,255,255,0.35)" />
            {ticks}
            <line x1={x(T(cal.start))} x2={x(TODAY)} y1={y} y2={y} stroke="#fff" strokeWidth={4} strokeLinecap="round" />
            {E && pace.remaining > 0 ? (
              <>
                <rect x={x(E.early)} y={y - 14} width={Math.max(2, x(E.late ?? b) - x(E.early))} height={28} rx={4} fill="rgba(255,255,255,0.16)" />
                <circle cx={x(E.likely)} cy={y} r={6} fill="#fff" />
                <text x={x(E.likely)} y={y + 64} textAnchor="middle" fill="#fff" fontSize={12} fontWeight={700}>Estimate ~{fmtT(E.likely)}</text>
              </>
            ) : null}
            {minors.map((t) => <line key={t.date + t.label} x1={x(T(t.date))} x2={x(T(t.date))} y1={y - 12} y2={y + 2} stroke="#fff" strokeWidth={1.5} />)}
            {majors.map((t, i) => {
              const dir = wide && majors.length > 1 && i === majors.length - 1 ? -1 : 1;
              const tx = x(T(t.date));
              return (
                <g key={t.date + t.label}>
                  <line x1={tx} x2={tx} y1={y - 40} y2={y + 8} stroke="#fff" strokeWidth={1.5} />
                  <path d={`M${tx} ${y - 40} l${dir * 11} 4 l${-dir * 11} 4z`} fill="#fff" />
                  <text x={tx + dir * 15} y={y - 30} textAnchor={dir > 0 ? 'start' : 'end'} fill="#fff" fontSize={12} fontWeight={700}>{wide ? `${t.label} ${fmt(t.date)}` : t.short}</text>
                  <text x={tx + dir * 15} y={y - 16} textAnchor={dir > 0 ? 'start' : 'end'} fill="rgba(255,255,255,0.7)" fontSize={11}>{wide ? `${cap(owners)} target` : ''}</text>
                </g>
              );
            })}
            {cal.lists.flatMap(({ list, dates }) => dates.map((c, i) => {
              const cx = x(T(c.date));
              const ty = y + (i % 2 ? 52 : 38);
              const last = i === dates.length - 1;
              return (
                <g key={list.key + c.date + c.label}>
                  <line x1={cx} x2={cx} y1={y + 4} y2={ty - 10} stroke="rgba(255,255,255,0.55)" strokeDasharray="2 2" />
                  <text x={cx} y={ty} textAnchor={last && dates.length > 1 ? 'end' : 'middle'} fill="rgba(255,255,255,0.75)" fontSize={11}>{wide ? `${i ? '' : `${list.mark}: `}${c.label} ${fmt(c.date)}` : `${c.short} ${fmt(c.date)}`}</text>
                </g>
              );
            }))}
            <line x1={x(TODAY)} x2={x(TODAY)} y1={y - 22} y2={y + 10} stroke={ON_INK.danger} strokeWidth={2} />
            <text x={x(TODAY)} y={y - 28} textAnchor="middle" fill={ON_INK.danger} fontSize={11} fontWeight={700}>Today</text>
          </svg>
        ) : <div style={{ height: H }} />}
      </div>
      {!cal.targets.length && !cal.lists.some((l) => l.dates.length) ? (
        <p data-lt-no-dates style={{ margin: 0, fontSize: 13, color: 'rgba(255,255,255,0.82)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {`No dates for the plan${cal.lists.map((l) => ` or ${l.list.of}`).join('')} yet, so nothing is measured against them.`}
          {may('project.change') ? <Press className="lt-press lt-bare" aria-haspopup="dialog" onClick={openSettings} style={{ ...LINK_BTN, color: '#fff' }}>Add them in Project settings</Press> : null}
        </p>
      ) : null}
    </>
  );
}

/** Rounds a chart's top up to a step that reads: 5, 10, 20, 25, 50, … */
function niceMax(v: number) {
  const steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  const st = steps.find((s) => v / s <= 5) ?? 1000;
  return { max: Math.max(st, Math.ceil(v / st) * st), step: st };
}

/**
 * Tasks done over time (the artifact's burn-up): done and the plan's size each
 * week, the plan's major dates and any a module adds, and where done is
 * heading at the recent pace as a cone. A pointer over it says each week's
 * numbers; the same numbers are a table in words under it.
 */
function Burn() {
  const { m, pace: M } = useTrackerCtx();
  const phone = usePhone();
  const { cal } = m;
  const [box, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<{ x: number; html: ReactNode; px: number } | null>(null);
  const E = M.est;
  const W = Math.max(320, width);
  const H = W < 560 ? 190 : 180;
  const mg = { l: 34, r: 16, t: 26, b: 28 };
  const TODAY = T(m.today);
  const late = E && M.remaining > 0 ? (E.late ?? E.likely + 21 * DAY) : 0;
  const { a, b } = chartSpan(T(cal.start), T(cal.end), TODAY, late, 10, 5);
  const x = (t: number) => mg.l + ((Math.min(Math.max(t, a), b) - a) / (b - a)) * (W - mg.l - mg.r);
  const { max: ymax, step } = niceMax(Math.max(1, M.scopeNow, ...M.points.map((p) => p.scope)) * 1.12);
  const y = (v: number) => mg.t + (1 - v / ymax) * (H - mg.t - mg.b);
  const pts = [
    ...M.points.map((p) => ({ t: p.t, html: <><b>{p.now ? `Today, ${fmtT(p.t)}` : `${weekName(cal, weekKey(dayAt(p.t)))}, from ${fmtT(p.t)}`}</b><br />{p.done} done · {p.scope} in the plan</> })),
    ...(E && M.remaining > 0 ? [{ t: E.likely, html: <><b>Most likely ~{fmtT(E.likely)}</b><br />all {M.scopeNow} done at {Math.round(E.mid * 10) / 10} a week<br />range {fmtT(E.early)} – {E.late ? fmtT(E.late) : 'later'}</> }] : []),
  ];
  const months: number[] = [];
  for (let t = Date.UTC(new Date(a).getUTCFullYear(), new Date(a).getUTCMonth() + 1, 1); t <= b;) {
    months.push(t);
    const d = new Date(t);
    t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }
  const grid: number[] = [];
  for (let v = 0; v <= ymax; v += step) grid.push(v);
  const label = `Tasks done: ${M.points[0]?.done ?? 0} on ${fmtT(M.points[0]?.t)}, ${M.doneNow} today, of ${M.scopeNow} in the plan.${E && M.remaining > 0 ? ` At ${E.lo} to ${E.hi} tasks a week, all done between ${fmtT(E.early)} and ${E.late ? fmtT(E.late) : 'later'}.` : ` ${M.why}.`}`;
  const move = (clientX: number, rect: DOMRect) => {
    const px = ((clientX - rect.left) / rect.width) * W;
    let best = pts[0];
    for (const p of pts) if (Math.abs(x(p.t) - px) < Math.abs(x(best.t) - px)) best = p;
    setTip({ x: x(best.t), html: best.html, px: Math.min(Math.max((x(best.t) / W) * rect.width, 90), rect.width - 90) });
  };
  const majors = cal.targets.filter((t) => t.major);
  return (
    <section aria-labelledby="lt-tracker-burn" data-lt-tracker-section="burn" style={TCARD}>
      <Head id="lt-tracker-burn" title="Tasks done over time" aside={
        <span style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, color: TT.muted }}>
          <Key line={TT.ink}>Done</Key>
          <Key line={TT.faint} dash>Tasks in the plan (it grows as work is added)</Key>
          {cal.lists.map(({ list, dates }) => (dates.length ? <Key key={list.key} line={TT.accent} dash>{list.title}</Key> : null))}
          {E && M.remaining > 0 ? <Key fill="rgba(90,93,238,0.18)">Where done is heading at {E.lo === E.hi ? Math.round(E.mid * 10) / 10 : `${E.lo}–${E.hi}`} tasks a week</Key> : null}
        </span>
      } />
      <div ref={box} style={{ position: 'relative' }}>
        {width ? (
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label={label} style={{ display: 'block', fontFamily: FONT.sans, fontSize: 11 }}>
            {grid.map((v) => (
              <g key={v}>
                <line x1={mg.l} x2={W - mg.r} y1={y(v)} y2={y(v)} stroke={v ? TT.hair : TT.line} />
                <text x={mg.l - 8} y={y(v) + 4} textAnchor="end" fill={TT.muted}>{v}</text>
              </g>
            ))}
            {months.map((t) => <text key={t} x={x(t)} y={H - 8} textAnchor="middle" fill={TT.muted}>{MONTHS[new Date(t).getUTCMonth()]}</text>)}
            {E && M.remaining > 0 ? <path d={`M${x(TODAY)} ${y(M.doneNow)} L${x(E.early)} ${y(M.scopeNow)} L${x(E.late ?? b)} ${y(M.scopeNow)}${E.late ? '' : ` L${x(b)} ${y(M.doneNow)}`} Z`} fill="rgba(90,93,238,0.14)" /> : null}
            <polyline points={`${M.points.map((p) => `${x(p.t)},${y(p.scope)}`).join(' ')} ${x(b)},${y(M.scopeNow)}`} fill="none" stroke={TT.faint} strokeWidth={1.5} strokeDasharray="5 4" />
            <polyline points={M.points.map((p) => `${x(p.t)},${y(p.done)}`).join(' ')} fill="none" stroke={TT.ink} strokeWidth={2.2} />
            {E && M.remaining > 0 ? <line x1={x(TODAY)} y1={y(M.doneNow)} x2={x(E.likely)} y2={y(M.scopeNow)} stroke={TT.accent} strokeWidth={1.5} strokeDasharray="3 3" /> : null}
            {M.points.map((p) => <circle key={p.t} cx={x(p.t)} cy={y(p.done)} r={p.now ? 5 : 3.5} fill={TT.ink} />)}
            {cal.holds.map((h) => <rect key={h.from} x={x(T(h.from))} y={mg.t} width={Math.max(0, x(T(h.to) + DAY) - x(T(h.from)))} height={H - mg.t - mg.b} fill={TT.hair} opacity={0.8} />)}
            {majors.map((t) => (
              <g key={t.date + t.label}>
                <line x1={x(T(t.date))} x2={x(T(t.date))} y1={mg.t - 8} y2={H - mg.b} stroke={TT.ink} strokeWidth={1.2} />
                <text x={x(T(t.date)) + 5} y={mg.t - 12} fill={TT.ink} fontWeight={700}>{W < 560 ? t.short : `${t.label} ${fmt(t.date)}`}</text>
              </g>
            ))}
            {cal.lists.flatMap(({ list, dates }) => dates.map((c, i) => {
              const last = i === dates.length - 1;
              return (
                <g key={list.key + c.date + c.label}>
                  <line x1={x(T(c.date))} x2={x(T(c.date))} y1={mg.t + 4} y2={H - mg.b} stroke={TT.accent} strokeDasharray="2 3" />
                  {/* The last is named at the foot, clear of "in the plan" at the top right. */}
                  <text x={x(T(c.date)) + (last ? -4 : 4)} y={last ? H - mg.b - 6 : mg.t + 14 + (i % 2) * 13} textAnchor={last ? 'end' : 'start'} fill={TT.accent}>{`${i ? '' : `${list.mark}: `}${c.short}`}</text>
                </g>
              );
            }))}
            <line x1={x(TODAY)} x2={x(TODAY)} y1={mg.t} y2={H - mg.b} stroke={TT.today} strokeWidth={1.5} />
            <text x={x(TODAY) - 8} y={y(M.doneNow) - 10} textAnchor="end" fill={TT.ink} fontWeight={700}>{M.doneNow} done</text>
            <text x={x(b) - 4} y={y(M.scopeNow) - 8} textAnchor="end" fill={TT.muted} fontWeight={700}>{M.scopeNow} in the plan</text>
            {tip ? <line x1={tip.x} x2={tip.x} y1={mg.t} y2={H - mg.b} stroke={TT.muted} strokeDasharray="2 2" /> : null}
            <rect
              x={mg.l}
              y={0}
              width={W - mg.l - mg.r}
              height={H}
              fill="transparent"
              onPointerMove={(e) => move(e.clientX, (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect())}
              onPointerDown={(e) => move(e.clientX, (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect())}
              onPointerLeave={() => setTip(null)}
            />
          </svg>
        ) : <div style={{ height: H }} />}
        {tip ? (
          <div aria-hidden style={{ position: 'absolute', top: 6, left: tip.px, transform: 'translateX(-50%)', background: TT.ink, color: TT.surface, borderRadius: 8, padding: '6px 10px', fontSize: 12, lineHeight: '16px', pointerEvents: 'none', whiteSpace: 'nowrap' }}>{tip.html}</div>
        ) : null}
      </div>
      {!M.scopeNow ? <Foot>No tasks in the plan yet. The chart draws itself as tasks are added and finished.</Foot> : !E && !M.need ? <Foot>{M.why}.</Foot> : null}
      <details style={{ marginTop: 8 }}>
        <summary style={{ fontSize: 13, color: TT.muted, cursor: 'pointer', ...(phone ? { padding: '12px 0' } : {}) }}>The numbers, week by week</summary>
        <table data-lt-tracker-burn-table style={{ marginTop: 8, borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr><th scope="col" style={TH}>Week</th><th scope="col" style={TH}>From</th><th scope="col" style={TH}>Done</th><th scope="col" style={TH}>In the plan</th></tr></thead>
          <tbody>
            {M.points.map((p) => (
              <tr key={p.t}>
                <td style={TD}>{p.now ? 'Today' : weekName(cal, weekKey(dayAt(p.t)))}</td>
                <td style={TD}>{fmtT(p.t)}</td>
                <td style={TD}>{p.done}</td>
                <td style={TD}>{p.scope}</td>
              </tr>
            ))}
            {E && M.remaining > 0 ? <tr><td style={TD}>Estimate</td><td style={TD}>{fmtT(E.likely)} (range {fmtT(E.early)} – {E.late ? fmtT(E.late) : 'later'})</td><td style={TD}>{M.scopeNow}</td><td style={TD}>{M.scopeNow}</td></tr> : null}
          </tbody>
        </table>
      </details>
    </section>
  );
}
const TH: CSSProperties = { textAlign: 'left', padding: '4px 14px 4px 0', fontWeight: 700, color: TT.muted, borderBottom: `1px solid ${TT.hair}` };
const TD: CSSProperties = { padding: '4px 14px 4px 0', color: TT.ink, fontFamily: FONT.sans };

/** Needs attention: the eight worst first, then all on a press; each row a press to its item. */
function NeedsAttention({ items }: { items: readonly Attention[] }) {
  const ctx = useTrackerCtx();
  const phone = usePhone();
  const { owners } = ctx.m.cal.words;
  const quiet = ctx.m.cal.parts.map((p) => p.quiet?.attention?.(ctx.m) ?? '').join('');
  const [all, setAll] = useState(false);
  const MAX = 8;
  const go = (x: Attention) =>
    x.go.kind === 'goal-row' ? ctx.openGoal(x.go.id) : x.go.kind === 'path' ? navigate(x.go.id) : x.go.kind === 'task-road' ? ctx.focusTask(x.go.id) : ctx.open(x.go.kind, x.go.id);
  return (
    <section aria-labelledby="lt-tracker-att" data-lt-tracker-section="attention">
      <Head id="lt-tracker-att" title="Needs attention" aside={
        <>
          <Foot>{attentionSum(ctx.m, items)}</Foot>
          {items.length > MAX ? <Press className="lt-press lt-bare" onClick={() => setAll(!all)} style={LINK_BTN}>{all ? 'Show fewer' : `Show all (${items.length})`}</Press> : null}
        </>
      } />
      <div style={{ ...TCARD, padding: '4px 16px' }}>
        {!items.length ? (
          <Empty title="Nothing needs attention" body={`Nothing is behind ${owners} targets${quiet}, and every open task is moving.`} />
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {(all ? items : items.slice(0, MAX)).map((x, i) => (
              <li key={`${x.go.id}-${i}`} style={{ borderTop: i ? `1px solid ${TT.hair}` : undefined }}>
                <Press className="lt-press lt-bare" title={`${x.t}${x.why ? `: ${x.why}` : ''}`} onClick={() => go(x)} style={{ width: '100%', display: 'grid', gridTemplateColumns: phone ? 'minmax(0,1fr) auto' : '130px minmax(0,1fr) 52px 112px', gap: phone ? '2px 10px' : 10, alignItems: 'center', padding: phone ? '10px 0' : '8px 0', textAlign: 'left' }}>
                  {/* Fixed columns, so every row's title, date and state line up under the one above; on a phone, its kind and state over its title and date. */}
                  <span style={{ fontSize: 12, fontWeight: 600, color: TT.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{x.k}{x.mark ? ` ${x.mark}` : ''}</span>
                  <span style={{ fontSize: 14, color: TT.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: phone ? 'normal' : 'nowrap', ...(phone ? { gridRow: 2, overflowWrap: 'anywhere' } : {}) }}>{x.t}</span>
                  <span style={{ fontFamily: FONT.clock, fontSize: 13, color: TT.muted, textAlign: 'right', ...(phone ? { gridRow: 2, gridColumn: 2 } : {}) }}>{fmt(x.d)}</span>
                  <span style={{ justifySelf: 'end', minWidth: 0, maxWidth: '100%', ...(phone ? { gridRow: 1, gridColumn: 2 } : {}) }}><Pill state={x.st} /></span>
                </Press>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

const PANEL: CSSProperties = { ...TCARD, display: 'flex', flexDirection: 'column', gap: 6 };
const ROW_SUB: CSSProperties = { fontSize: 12, color: TT.muted, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' };

/** A list capped at five, with "Show all". */
function Capped<X>({ items, render, none }: { items: readonly X[]; render: (x: X) => ReactNode; none: string }) {
  const [all, setAll] = useState(false);
  if (!items.length) return <p style={{ margin: 0, fontSize: 13, color: TT.faint }}>{none}</p>;
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {(all ? items : items.slice(0, 5)).map(render)}
      {items.length > 5 ? <li><Press className="lt-press lt-bare" onClick={() => setAll(!all)} style={LINK_BTN}>{all ? 'Show fewer' : `Show all (${items.length})`}</Press></li> : null}
    </ul>
  );
}

const TaskPress = ({ t }: { t: TrackerTask }) => {
  const ctx = useTrackerCtx();
  const phone = usePhone();
  return <Press className="lt-press lt-bare" onClick={() => ctx.focusTask(t.id)} style={{ fontSize: 14, color: TT.ink, textAlign: 'left', fontWeight: 600, ...(phone ? { minHeight: 40 } : {}) }}>{t.title}</Press>;
};

/** Needs a decision: open tasks that need a call, and why. */
function DecidePanel() {
  const { m } = useTrackerCtx();
  return (
    <section aria-labelledby="lt-tracker-decide" data-lt-tracker-section="decide" style={PANEL}>
      <Head id="lt-tracker-decide" level={3} title="Needs a decision" />
      <Capped items={needsDecision(m)} none="Nothing: every open task is moving and within its dates." render={({ t, why }) => {
        const g = t.goal ? m.goalById.get(t.goal) : undefined;
        return <li key={t.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}><TaskPress t={t} /><span style={ROW_SUB}>{g ? `${g.name} · ` : ''}{why}</span></li>;
      }} />
    </section>
  );
}

/** Finished in the last two weeks. */
function FinishedPanel() {
  const { m } = useTrackerCtx();
  return (
    <section aria-labelledby="lt-tracker-finished" data-lt-tracker-section="finished" style={PANEL}>
      <Head id="lt-tracker-finished" level={3} title="Finished in the last two weeks" />
      <Capped items={recentlyDone(m)} none="Nothing finished in the last two weeks yet." render={(t) => {
        const g = t.goal ? m.goalById.get(t.goal) : undefined;
        return <li key={t.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}><TaskPress t={t} /><span style={ROW_SUB}>{t.owner ? <Who id={t.owner} /> : null}{fmt(doneOn(m, t))}{g ? ` · ${g.name}` : ''}{t.extra ? <Pill tone="good">Extra</Pill> : null}</span></li>;
      }} />
    </section>
  );
}

/** Done, not in the plan: merges the agent matched to no task. */
function ExtraPanel() {
  const { m } = useTrackerCtx();
  return (
    <section aria-labelledby="lt-tracker-extra" data-lt-tracker-section="extra" style={PANEL}>
      <Head id="lt-tracker-extra" level={3} title="Done, not in the plan" />
      <Capped items={extraDone(m).slice(0, 30)} none={agentWords(agentStateOf(m.all)).extra} render={(t) => {
        const g = t.goal ? m.goalById.get(t.goal) : undefined;
        return (
          <li key={t.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 14, color: TT.ink }}>{t.url ? <><a href={t.url} target="_blank" rel="noopener noreferrer" style={{ color: TT.accent }}>{t.src || 'Pull request'}</a> </> : null}{t.title}</span>
            <span style={ROW_SUB}>{t.owner ? <Who id={t.owner} /> : null}{t.end ? `Merged ${fmt(t.end)}` : ''}{t.week ? ` · ${weekName(m.cal, t.week)}` : ''}{g ? ` · ${g.name}` : ''}</span>
          </li>
        );
      }} />
    </section>
  );
}

/** Who's on what: open tasks by owner, each opened to its list. */
function WhoPanel() {
  const { m } = useTrackerCtx();
  const phone = usePhone();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  return (
    <section aria-labelledby="lt-tracker-who" data-lt-tracker-section="who" style={PANEL}>
      <Head id="lt-tracker-who" level={3} title="Who’s on what" />
      <Foot>Open tasks by owner. Click a name for the list.</Foot>
      {!m.people.length ? <p style={{ margin: 0, fontSize: 13, color: TT.faint }}>No one on the team yet.</p> : null}
      {openByOwner(m).map((o) => {
        const key = o.id ?? '_none';
        const on = open.has(key);
        return (
          <div key={key}>
            <Press className="lt-press lt-bare" aria-expanded={on} disabled={!o.tasks.length} onClick={() => setOpen((s) => { const n = new Set(s); if (on) n.delete(key); else n.add(key); return n; })} style={{ width: '100%', display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr) auto', gap: 8, alignItems: 'center', padding: phone ? '10px 0' : '4px 0', textAlign: 'left', opacity: 1 }}>
              <Who id={o.id} />
              <span style={{ fontSize: 12, color: TT.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.tasks.length ? o.tasks.slice(0, 4).map((t) => t.title).join(' · ') : o.id ? 'Nothing open' : 'Every task has an owner'}</span>
              <span aria-hidden style={{ fontSize: 10, color: TT.muted }}>▸</span>
            </Press>
            {on ? <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{o.tasks.map((t) => <TaskLine key={t.id} t={t} mini />)}</ul> : null}
          </div>
        );
      })}
    </section>
  );
}

/** Removed: nothing is deleted; anything restores from here. */
function RemovedBox() {
  const { m, canWrite, toast } = useTrackerCtx();
  const restore = useRemoveTrackerItem();
  const items = removedItems(m.all, m.cal);
  return (
    <details data-lt-tracker-section="removed" style={TCARD}>
      <summary style={{ cursor: 'pointer' }}>
        <h3 className="lt-h" style={{ display: 'inline', fontSize: 15, fontWeight: 700, color: TT.ink }}>Removed</h3>{' '}
        <Foot>{items.length ? `${items.length} item${items.length > 1 ? 's' : ''}` : 'none'} · nothing is deleted{canWrite ? '; restore anything from here' : ''}</Foot>
      </summary>
      <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {!items.length ? <li style={{ fontSize: 13, color: TT.faint }}>Nothing removed.</li> : null}
        {items.map((it) => (
          <li key={`${it.kind}-${it.id}`} data-lt-removed={it.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 14, color: TT.ink }}>{it.title} <Foot>({it.label}{it.note ? `, ${it.note.toLowerCase()}` : ''})</Foot></span>
            <span style={ROW_SUB}>Removed by {it.by ? m.name(it.by) : 'Claude'}{it.at ? ` on ${fmt(it.at)}` : ''}</span>
            {canWrite ? (
              <Press
                className="lt-press lt-bare"
                aria-label={`Restore ${it.title}`}
                onClick={async () => {
                  try {
                    await restore.mutateAsync({ kind: it.kind, id: it.id, restore: true });
                    toast(`Restored ${it.label}`);
                  } catch (err) {
                    toast(messageOf(err, 'That didn’t save. Check your connection and try again.'));
                  }
                }}
                style={{ ...LINK_BTN, alignSelf: 'flex-start' }}>
                Restore
              </Press>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The agent's key: its last 4 characters, who made it and when it was last
 * used, with Make a new key and Revoke. A new key is shown once, with Copy;
 * one made over a live key asks first.
 */
function AgentKeyPanel() {
  const { toast } = useTrackerCtx();
  const key = useAgentKey(true);
  const change = useAgentKeyChange();
  const [made, setMade] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ what: 'make' | 'revoke'; from: HTMLElement | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = key.data ?? null;
  const run = async (what: 'make' | 'revoke') => {
    setAsking(null);
    setError(null);
    try {
      const answer = await change.mutateAsync(what);
      if (what === 'make' && answer && 'key' in answer) setMade(answer.key);
      else {
        setMade(null);
        toast('The agent’s key is revoked.');
      }
    } catch (err) {
      setError(messageOf(err, 'That didn’t work. Try again.'));
    }
  };
  return (
    <section aria-labelledby="lt-tracker-key" data-lt-tracker-section="agent-key" style={PANEL}>
      <Head id="lt-tracker-key" level={3} title="Agent key" />
      <Foot>The key the weekday Claude routine uses to keep the Tracker current. It opens this Tracker’s agent calls and nothing else; each Tracker makes its own.</Foot>
      {key.isPending ? <Foot>Loading…</Foot> : live ? (
        <span data-lt-agent-key style={{ fontSize: 14, color: TT.ink }}>
          Live key ending <b style={{ fontFamily: FONT.clock }}>{live.last4}</b>, made {live.createdBy ? `by ${live.createdBy.name ?? 'someone no longer here'}` : 'on the server'}{live.createdAt ? ` on ${fmt(live.createdAt)}` : ''} · {live.lastUsedAt ? `last used ${fmt(live.lastUsedAt)}` : 'not used yet'}
        </span>
      ) : <Foot>No live key: the routine can’t write until one is made.</Foot>}
      {made ? (
        <HouseNote tone="accent">
          <span style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <b>Copy it now: it won’t be shown again. Paste it into the routine’s settings.</b>
            <code data-lt-new-agent-key style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, wordBreak: 'break-all', background: TT.surface, color: TT.ink, padding: '6px 8px', borderRadius: 6 }}>{made}</code>
            <span style={{ display: 'flex', gap: 8 }}>
              <Press className="lt-press lt-out" onClick={async () => { try { await navigator.clipboard.writeText(made); toast('Copied'); } catch { toast('Select the key and copy it.'); } }} style={SMALL_BTN}>Copy</Press>
              <Press className="lt-press lt-out" onClick={() => setMade(null)} style={SMALL_BTN}>Done</Press>
            </span>
          </span>
        </HouseNote>
      ) : null}
      <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Press className="lt-press lt-out" aria-haspopup={live ? 'dialog' : undefined} disabled={change.isPending} onClick={(e) => (live ? setAsking({ what: 'make', from: e.currentTarget }) : void run('make'))} style={SMALL_BTN}>Make a new key</Press>
        {live ? <Press className="lt-press lt-out" aria-haspopup="dialog" disabled={change.isPending} onClick={(e) => setAsking({ what: 'revoke', from: e.currentTarget })} style={SMALL_BTN}>Revoke</Press> : null}
      </span>
      {error ? <HouseNote tone="danger" role="alert">{error}</HouseNote> : null}
      {asking ? (
        <ConfirmDialog
          title={asking.what === 'make' ? 'Make a new key?' : 'Revoke the agent’s key?'}
          says={asking.what === 'make' ? 'The routine’s current key stops working. Paste the new one into its settings.' : 'The routine’s key stops working at once, until a new one is made.'}
          confirm={asking.what === 'make' ? 'Make a new key' : 'Revoke'}
          destructive={asking.what === 'revoke'}
          returnTo={asking.from}
          onCancel={() => setAsking(null)}
          onConfirm={() => void run(asking.what)}
        />
      ) : null}
    </section>
  );
}
