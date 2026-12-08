import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import type { TrackerGoal, TrackerTask } from '../api/types.ts';
import { MONTHS } from '../lib/dates.ts';
import {
  DAY,
  PART_LABEL,
  STATE_PILL,
  STATUS,
  T,
  chainOf,
  dayAt,
  fmt,
  goalForecast,
  goalStart,
  goalState,
  isAgentMatch,
  isApart,
  isLaterGoal,
  msDate,
  msPartOf,
  msState,
  originOf,
  pageOf,
  partsOf,
  roadOrder,
  roadSpan,
  rulerFlags,
  rulerOf,
  taskBehind,
  taskFlags,
  taskMissed,
  taskTitle,
  tasksOf,
  unblocksOf,
  waitsOf,
  weekName,
} from '../lib/tracker.ts';
import { readChoice, saveChoice } from '../ui/choices.ts';
import { FONT, Press } from '../ui/house.tsx';
import { useWide } from '../ui/use-wide.ts';
import { TrackerThread } from './editor.tsx';
import { TT } from './theme.ts';
import { Empty, Flags, Foot, Head, Pill, PrioPill, SMALL_BTN, SR, Spark, StatusDot, StatusPill, TCARD, Who, goalColor, statusFill, useTrackerCtx } from './ui.tsx';

const ZOOMS = [['all', 'Whole road'], ['8', '8 weeks'], ['4', '4 weeks'], ['1', '1 week']] as const;
type Zoom = (typeof ZOOMS)[number][0];
const ZMAX = 90;

const readZoom = (): Zoom => {
  const z = readChoice('zoom');
  return ZOOMS.some(([k]) => k === z) ? (z as Zoom) : '8';
};

/**
 * Goals on the road (the artifact's Gantt): each goal a row on its
 * real dates, its bar filled to its progress; opened, a row per task, each a
 * bar on its own dates, arrows joining what waits on what; milestones a row of
 * diamonds (the plan's targets solid, a module's outlined); goals starting
 * after the next hold folded under "Later". Zoom by the chips, the slider,
 * − and +, or Ctrl/⌘ with the wheel where you point; a mouse drags the road
 * along. **Clicking a goal or a task scrolls the road so its start sits at the
 * left, beside the names**, at any zoom. **A task's first click opens its
 * panel inline, under its row** (its parts and details, Edit, Claim, Comment
 * and Clear); a second click closes it. The page never jumps as the road
 * redraws: the rows stay mounted, only what changed moves.
 */
export function TrackerRoad({ focus }: { focus: { task?: string; goal?: string; n?: number } }) {
  const ctx = useTrackerCtx();
  const { m, pace, canWrite } = ctx;
  const { cal } = m;
  const { plan, owner } = cal.words;
  const scroller = useRef<HTMLDivElement>(null);
  const road = useRef<HTMLDivElement>(null);
  const bars = useRef(new Map<string, HTMLElement>());
  const heads = useRef(new Map<string, HTMLElement>());
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<Zoom>('8');
  const [ppdCur, setPpdCur] = useState<number | null>(null);
  const [openGoals, setOpenGoals] = useState<Set<string>>(() => new Set());
  const [showAll, setShowAll] = useState(false);
  const [laterOpen, setLaterOpen] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  // A goal in focus: the others fade, until it is pressed again, another is, or Escape.
  const [focusGoal, setFocusGoal] = useState<string | null>(null);
  useEffect(() => {
    if (!focusGoal || typeof window.addEventListener !== 'function') return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFocusGoal(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusGoal]);
  const [links, setLinks] = useState<{ d: string; hot: boolean; dim: boolean }[]>([]);
  const scrolledOnce = useRef(false);
  const tablet = useWide(640);
  const desk = useWide(1000);
  const hdr = desk ? 460 : tablet ? 290 : 150;

  useEffect(() => setZoom(readZoom()), []);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const goals = m.goals;
  const ms = m.milestones.filter((x) => msDate(m.cal, x));
  const { a, b } = roadSpan(m);
  const avail = Math.max(320, (width || 900) - hdr - 2);
  const fit = Math.max(2, avail / ((b - a) / DAY));
  const ZMIN = Math.min(fit, 6);
  const ppd = Math.min(ZMAX, Math.max(ZMIN, ppdCur ?? (zoom === 'all' ? fit : avail / (Number(zoom) * 7))));
  const W = Math.round(((b - a) / DAY) * ppd);
  const x = useCallback((t: number) => ((t - a) / DAY) * ppd, [a, ppd]);
  const TODAY = T(m.today);
  const sliderValue = Math.round((Math.log(ppd / ZMIN) / Math.log(ZMAX / ZMIN)) * 100);

  /** Bring a day to the road's left edge, right beside the names. */
  const roadScrollTo = useCallback((t: number) => {
    if (!Number.isFinite(t)) return;
    scroller.current?.scrollTo({ left: Math.max(0, ((t - a) / DAY) * ppd - 24), behavior: 'smooth' });
  }, [a, ppd]);

  // First drawn at a zoom, the road starts a week before today.
  useEffect(() => {
    if (scrolledOnce.current || !width || zoom === 'all' || ppdCur !== null) return;
    scrolledOnce.current = true;
    if (scroller.current) scroller.current.scrollLeft = Math.max(0, x(TODAY - 7 * DAY));
  }, [width, zoom, ppdCur, x, TODAY]);

  // A press on a goal puts it in focus and shows its tasks; a press on the goal in focus clears it and hides them.
  const toggleGoal = (id: string) => {
    const opening = focusGoal !== id;
    setFocusGoal(opening ? id : null);
    setOpenGoals((s) => { const n = new Set(s); if (opening) n.add(id); else n.delete(id); return n; });
    if (opening) roadScrollTo(goalStart(m, id));
  };
  const select = (id: string | null) => {
    setSel(id);
    const t = id ? m.taskById.get(id) : null;
    if (t && (t.start || t.end)) roadScrollTo(T(t.start || t.end));
  };

  // A jump here from elsewhere (attention, a task in a module's tab): open its goal, choose it, scroll to it.
  useEffect(() => {
    if (focus.task) {
      const t = m.taskById.get(focus.task);
      if (!t) return;
      if (t.goal) {
        setOpenGoals((s) => new Set(s).add(t.goal as string));
        const g = m.goalById.get(t.goal);
        if (g && isLaterGoal(m, g)) setLaterOpen(true);
      }
      setSel(t.id);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (t.start || t.end) roadScrollTo(T(t.start || t.end));
        const h = heads.current.get(t.id);
        if (h) { h.scrollIntoView({ block: 'center' }); h.focus({ preventScroll: true }); }
      }));
    } else if (focus.goal) {
      const g = m.goalById.get(focus.goal);
      if (!g) return;
      setOpenGoals((s) => new Set(s).add(g.id));
      if (isLaterGoal(m, g)) setLaterOpen(true);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        roadScrollTo(goalStart(m, g.id));
        const h = document.getElementById(`goal-row-${g.id}`);
        if (h) { h.scrollIntoView({ block: 'center' }); h.focus({ preventScroll: true }); }
      }));
    }
    // A jump is asked once, by its address.
  }, [focus.task, focus.goal, focus.n]);

  // The waits-on arrows, drawn from where the bars are once laid out.
  const chain = sel ? chainOf(m, sel) : null;
  useLayoutEffect(() => {
    const rm = road.current;
    if (!rm) return;
    const R = rm.getBoundingClientRect();
    const box = (n: HTMLElement) => { const r = n.getBoundingClientRect(); return { l: r.left - R.left, r: r.right - R.left, t: r.top - R.top, b: r.bottom - R.top }; };
    const out: { d: string; hot: boolean; dim: boolean }[] = [];
    for (const t of m.tasks) {
      for (const w of waitsOf(t)) {
        const from = bars.current.get(w);
        const to = bars.current.get(t.id);
        if (!from || !to) continue;
        const A = box(from);
        const B = box(to);
        let d: string;
        if (B.l > A.r + 6) {
          const sy = (A.t + A.b) / 2, ty = (B.t + B.b) / 2, mx = (A.r + B.l) / 2;
          d = `M${A.r},${sy} C${mx},${sy} ${mx},${ty} ${B.l - 2},${ty}`;
        } else {
          const down = B.t > A.b;
          // Each end stays on its bar: a bar too narrow for the usual inset is met in its middle.
          const sx = A.r - A.l < 28 ? (A.l + A.r) / 2 : Math.min(A.r - 14, Math.max(A.l + 14, B.l + 14));
          const tx = B.r - B.l < 36 ? (B.l + B.r) / 2 : B.l + 18;
          const sy = down ? A.b : A.t, ty = down ? B.t : B.b, my = (sy + ty) / 2;
          d = `M${sx},${sy} C${sx},${my} ${tx},${my} ${tx},${ty + (down ? -2 : 2)}`;
        }
        const hot = Boolean(sel && (w === sel || t.id === sel));
        out.push({ d, hot, dim: Boolean(sel) && !hot });
      }
    }
    setLinks((was) => (JSON.stringify(was) === JSON.stringify(out) ? was : out));
  });

  // Zoom around a point (a client x), keeping the day under it in place.
  const zoomTo = (next: number, clientX?: number) => {
    const sc = scroller.current;
    if (!sc) return;
    const r = sc.getBoundingClientRect();
    const px = clientX ?? r.left + hdr + (r.width - hdr) / 2;
    const off = Math.max(0, px - r.left - hdr);
    const day = (sc.scrollLeft + off) / ppd;
    const to = Math.min(ZMAX, Math.max(ZMIN, next));
    setPpdCur(to);
    requestAnimationFrame(() => { sc.scrollLeft = Math.max(0, day * to - off); });
  };
  useEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    const wheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      zoomTo(ppd * Math.exp(-e.deltaY * 0.0045), e.clientX);
    };
    sc.addEventListener('wheel', wheel, { passive: false });
    return () => sc.removeEventListener('wheel', wheel);
  });
  // A mouse drags the road along; a drag is never a click on a bar.
  const pan = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  const swallow = useRef(false);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = pan.current;
      const sc = scroller.current;
      if (!p || !sc) return;
      const dx = e.clientX - p.x;
      if (!p.moved && Math.abs(dx) > 4) p.moved = true;
      if (p.moved) sc.scrollLeft = p.left - dx;
    };
    const up = () => {
      if (pan.current?.moved) { swallow.current = true; setTimeout(() => { swallow.current = false; }, 0); }
      pan.current = null;
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    return () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
  }, []);

  const pickZoom = (z: Zoom) => {
    setZoom(z);
    setPpdCur(null);
    scrolledOnce.current = false;
    saveChoice('zoom', z);
  };

  const marks = (
    <>
      <div aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: Math.max(0, x(TODAY)), background: `color-mix(in oklch, ${TT.sunk} 55%, transparent)` }} />
      {cal.holds.map((h) => <div key={h.from} aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: x(T(h.from)), width: Math.max(0, x(T(h.to) + DAY) - x(T(h.from))), background: `repeating-linear-gradient(45deg, ${TT.hair}, ${TT.hair} 4px, transparent 4px, transparent 8px)` }} />)}
      {cal.targets.filter((t) => t.major).map((t) => <div key={t.date + t.label} aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: x(T(t.date)), borderLeft: `1.5px solid ${TT.ink}`, opacity: 0.35 }} />)}
      {cal.lists.flatMap(({ list, dates }) => dates.map((c) => <div key={list.key + c.date + c.label} aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: x(T(c.date)), borderLeft: `1.5px dashed ${TT.accent}`, opacity: 0.45 }} />))}
      <div aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: x(TODAY), borderLeft: `2px solid ${TT.today}` }} />
    </>
  );
  const ROW: CSSProperties = { display: 'flex', minHeight: 30, borderTop: `1px solid ${TT.hair}` };
  const HEADCELL: CSSProperties = { position: 'sticky', left: 0, zIndex: 3, width: hdr, minWidth: hdr, background: TT.surface, borderRight: `1px solid ${TT.line}`, boxSizing: 'border-box' };
  const track = (h: number, children: ReactNode) => <div style={{ position: 'relative', width: W, minWidth: W, height: h }}>{marks}{children}</div>;

  if (!goals.length && !ms.length) {
    return (
      <div>
        <Head title="Goals on the road" />
        <div style={TCARD}><Empty title="Nothing on the road yet" body="Goals, their tasks and milestones appear here on their dates." add={canWrite ? () => ctx.open('goals', null) : undefined} /></div>
      </div>
    );
  }

  const ruler = rulerOf(a, b);
  const flags = rulerFlags(m, a, b, x);
  const day = (x0: (typeof ms)[number]) => msDate(m.cal, x0);
  const later = ms.filter((x0) => T(day(x0)) > b);
  const vis = ms.filter((x0) => T(day(x0)) <= b && T(day(x0)) >= a);
  const msLabels = (() => {
    const lines: [number, number][][] = [[], []];
    const lab = new Map<string, { r: number; txt: string }>();
    const prio = (x0: (typeof vis)[number]) => (msPartOf(m.cal, x0) ? 0 : 1e13) + (T(day(x0)) < TODAY ? 5e12 : 0) + Math.abs(T(day(x0)) - TODAY);
    for (const x0 of vis.slice().sort((p, q) => prio(p) - prio(q))) {
      const px = x(T(day(x0)));
      const txt = x0.title.length > 26 ? `${x0.title.slice(0, 24).trimEnd()}…` : x0.title;
      const w = txt.length * 6.4 + 12;
      const sh = edgeShift(px, W);
      const L = px - w * sh, R = L + w;
      for (let r = 0; r < lines.length; r++) {
        if (!lines[r].some(([l, rr]) => L < rr && R > l)) { lines[r].push([L, R]); lab.set(x0.id, { r, txt }); break; }
      }
    }
    return lab;
  })();
  const ordered = roadOrder(goals);
  const nowG = ordered.filter((g) => !isLaterGoal(m, g));
  const laterG = ordered.filter((g) => isLaterGoal(m, g));
  bars.current.clear();
  heads.current.clear();

  const detailFor = (t: TrackerTask) => <TaskPanel key={`panel-${t.id}`} t={t} width={width} onClear={() => select(null)} onGo={(id) => ctx.focusTask(id)} />;

  const goalLine = (g: TrackerGoal) => {
    const open = showAll || openGoals.has(g.id);
    const all = tasksOf(m, g.id);
    const dn = all.filter((t) => t.status === 'done').length;
    const st = goalState(m, g);
    const fc = goalForecast(m, g, pace);
    const dated = all.filter((t) => t.start || t.end);
    const gs = g.from ? T(g.from) : Math.min(...dated.map((t) => T(t.start || t.end)));
    const ge = g.to ? T(g.to) : Math.max(...dated.map((t) => T(t.end || t.start)));
    const color = goalColor(g);
    const rowTitle = `${g.name}${g.means ? `: ${g.means}` : ''}${fc ? ` · heading for ~${fmt(dayAt(fc))} at its own pace` : ''}. Click to ${open ? 'hide' : 'show'} its tasks.`;
    const ts = all.slice().sort((p, q) => (p.start || p.end || '9').localeCompare(q.start || q.end || '9') || p.title.localeCompare(q.title));
    const faded = focusGoal !== null && focusGoal !== g.id;
    return (
      <div key={g.id} data-lt-goal-group={g.id} data-lt-faded={faded || undefined} style={{ opacity: faded ? 0.35 : 1, transition: 'opacity .15s' }}>
        <div style={ROW} data-lt-goal={g.id}>
          <Press
            id={`goal-row-${g.id}`}
            className="lt-press lt-bare"
            aria-expanded={open}
            title={rowTitle}
            onClick={() => toggleGoal(g.id)}
            style={{ ...HEADCELL, display: 'grid', gridTemplateColumns: hdr > 200 ? 'minmax(0,1fr) 44px 56px 110px' : 'minmax(0,1fr)', alignItems: 'center', gap: 8, padding: '4px 10px', textAlign: 'left' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <span aria-hidden style={{ fontSize: 10, color: TT.muted, transform: open ? 'rotate(90deg)' : undefined, transition: 'transform .12s' }}>▸</span>
              <i aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: color, flexShrink: 0 }} />
              <span style={{ fontSize: 13, fontWeight: 600, color: TT.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>
            </span>
            {hdr > 200 ? (
              <>
                <span style={{ fontFamily: FONT.clock, fontSize: 13, color: TT.muted }}>{dn}/{all.length}</span>
                <span style={{ fontFamily: FONT.clock, fontSize: 13, color: TT.muted }}>{g.to ? fmt(g.to) : '—'}</span>
                <span style={{ textAlign: 'right' }}><Pill state={st} /></span>
              </>
            ) : null}
          </Press>
          {track(30, Number.isFinite(gs) && Number.isFinite(ge) ? (() => {
            const left = x(gs);
            const w = Math.max(28, x(ge + DAY) - left);
            const tone = STATE_PILL[st][0];
            return (
              <Press
                className="lt-press lt-bare"
                // The label holds the bar's own words ("1/3"), so what is seen is what can be said to it (WCAG 2.5.3).
                aria-label={`${g.name}: ${dn}/${all.length} done, ${fmt(dayAt(gs))} – ${fmt(dayAt(ge))}, ${STATE_PILL[st][1]}`}
                title={`${g.name}: ${fmt(dayAt(gs))} – ${fmt(dayAt(ge))} · ${dn} of ${all.length} done · ${STATE_PILL[st][1]}${fc ? ` · heading for ~${fmt(dayAt(fc))}` : ''}`}
                onClick={() => { if (!swallow.current) toggleGoal(g.id); }}
                style={{ position: 'absolute', top: 7, left, width: w, height: 16, borderRadius: 5, background: `color-mix(in oklch, ${color} 22%, ${TT.surface})`, border: `1.5px solid ${tone === 'bad' ? TT.bad : tone === 'warn' ? TT.warnFill : color}`, overflow: 'hidden', display: 'flex', alignItems: 'center' }}>
                <i aria-hidden style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${all.length ? Math.round((100 * dn) / all.length) : 0}%`, background: color, opacity: 0.85 }} />
                <span style={{ position: 'relative', fontSize: 11, fontWeight: 700, color: TT.ink, paddingLeft: 6 }}>{w >= 44 ? `${dn}/${all.length}` : ''}</span>
              </Press>
            );
          })() : <span style={{ position: 'absolute', top: 7, left: 8 + Math.max(0, x(TODAY)), fontSize: 12, color: TT.faint }}>{all.length ? 'Its tasks have no dates yet' : 'No dates yet'}</span>)}
        </div>
        {open && !ts.length ? (
          <div style={ROW}><div style={{ ...HEADCELL, padding: '6px 28px', fontSize: 12, color: TT.faint }}>No tasks yet</div>{track(26, null)}</div>
        ) : null}
        {open ? ts.map((t) => {
          const off = chain ? !chain.has(t.id) : false;
          const on = sel === t.id;
          const label = `${t.title}, ${STATUS[t.status]}, ${t.owner ? m.name(t.owner) : 'no owner'}${isAgentMatch(t) ? ', matched by Claude' : ''}`;
          const tip = `${t.title} · ${STATUS[t.status]}${t.owner ? ` · ${m.name(t.owner)}` : ' · no owner'}${t.start || t.end ? ` · ${t.start && t.end && t.start !== t.end ? `${fmt(t.start)}–${fmt(t.end)}` : fmt(t.end || t.start)}` : ''}`;
          const late = taskBehind(m, t) || taskMissed(m, t);
          const fill = statusFill(t.status, color, TT.surface);
          return (
            <Fragment key={t.id}>
              <div style={{ ...ROW, opacity: off ? 0.35 : 1 }} data-lt-task-row={t.id}>
                <Press
                  ref={(n) => { if (n) heads.current.set(t.id, n); }}
                  className="lt-press lt-bare"
                  aria-pressed={on}
                  title={tip}
                  onClick={() => select(on ? null : t.id)}
                  style={{ ...HEADCELL, background: on ? `color-mix(in oklch, ${color} 12%, ${TT.surface})` : TT.surface, display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px 4px 28px', textAlign: 'left' }}>
                  <StatusDot status={t.status} />
                  {isAgentMatch(t) ? <Spark /> : null}
                  {/* Named by what it shows, its status (only its dot shows it) and its owner (the Who's own words, or here when there's no room for it). */}
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: TT.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}<span style={SR}>, {STATUS[t.status]}{t.owner ? (hdr > 200 ? '' : `, ${m.name(t.owner)}`) : ', no owner'}</span></span>
                  {hdr > 200 ? (
                    <span style={{ display: 'flex', gap: 4, alignItems: 'center', flexShrink: 0 }}>
                      {t.owner ? <Who id={t.owner} short /> : null}
                      <Flags flags={taskFlags(m, t).filter((f) => f.road)} />
                    </span>
                  ) : null}
                </Press>
                {track(26, t.start || t.end ? (() => {
                  const s0 = T(t.start || t.end);
                  const e0 = T(t.end || t.start) + DAY;
                  return (
                    <Press
                      ref={(n) => { if (n) bars.current.set(t.id, n); }}
                      className="lt-press lt-bare"
                      aria-pressed={on}
                      aria-label={label}
                      title={tip}
                      data-lt-task-bar={t.id}
                      onClick={() => { if (!swallow.current) select(on ? null : t.id); }}
                      style={{ position: 'absolute', top: 6, left: x(s0), width: Math.max(14, x(e0) - x(s0) - 2), height: 14, borderRadius: 4, background: fill, border: `1.5px ${isApart(m.cal, t) ? 'dashed' : 'solid'} ${late ? TT.bad : t.status === 'todo' ? color : fill}`, boxShadow: on ? `0 0 0 2px ${TT.ink}` : undefined }}
                    />
                  );
                })() : <span style={{ position: 'absolute', top: 5, left: 8 + Math.max(0, x(TODAY)), fontSize: 12, color: TT.faint }}>No dates</span>)}
              </div>
              {on ? detailFor(t) : null}
            </Fragment>
          );
        }) : null}
      </div>
    );
  };

  const focused = focusGoal ? m.goals.find((g) => g.id === focusGoal) : null;
  return (
    <div>
      <Head
        title="Goals on the road"
        aside={
          <>
            <div role="group" aria-label="Zoom" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <Press className="lt-press lt-out" aria-pressed={showAll} onClick={() => setShowAll(!showAll)} style={{ ...SMALL_BTN, borderRadius: 999 }}>Show tasks</Press>
              {ZOOMS.map(([z, label]) => (
                <Press key={z} className="lt-press lt-out" aria-pressed={ppdCur === null && zoom === z} onClick={() => pickZoom(z)} style={{ ...SMALL_BTN, borderRadius: 999, ...(ppdCur === null && zoom === z ? { background: TT.ink, color: TT.surface, borderColor: TT.ink } : {}) }}>{label}</Press>
              ))}
              <Press className="lt-press lt-out" aria-label="Zoom out" onClick={() => zoomTo(ppd / 1.4)} style={ZSTEP}>−</Press>
              <input type="range" min={0} max={100} step={1} aria-label="Zoom level" value={sliderValue} onChange={(e) => zoomTo(ZMIN * Math.pow(ZMAX / ZMIN, Number(e.target.value) / 100))} style={{ width: 90, height: 32, margin: 0 }} />
              <Press className="lt-press lt-out" aria-label="Zoom in" onClick={() => zoomTo(ppd * 1.4)} style={ZSTEP}>+</Press>
            </div>
            {canWrite ? (
              <>
                <Press className="lt-press lt-out" onClick={() => ctx.open('goals', null)} style={SMALL_BTN}>+ Goal</Press>
                <Press className="lt-press lt-out" onClick={() => ctx.open('milestone', null)} style={SMALL_BTN}>+ Milestone</Press>
              </>
            ) : null}
          </>
        }
      />
      {focused ? (
        <p data-lt-goal-focus style={{ margin: '0 2px 8px', fontSize: 13, color: TT.muted }}>
          Showing <b style={{ color: TT.ink }}>{focused.name}</b>:{' '}
          <Press className="lt-press lt-bare" onClick={() => setFocusGoal(null)} style={{ color: TT.accent, textDecoration: 'underline', fontSize: 13 }}>clear</Press>
        </p>
      ) : null}
      <div
        ref={scroller}
        data-lt-road
        role="region"
        aria-label="The road"
        tabIndex={0}
        onPointerDown={(e) => { if (e.pointerType === 'mouse' && e.button === 0) pan.current = { x: e.clientX, left: scroller.current?.scrollLeft ?? 0, moved: false }; }}
        style={{ ...TCARD, padding: 0, overflowX: 'auto', overflowY: 'hidden', position: 'relative' }}>
        <div ref={road} style={{ position: 'relative', width: hdr + W, minWidth: '100%' }}>
          {/* the ruler */}
          <div style={{ display: 'flex', height: 58 }}>
            <div style={{ ...HEADCELL, display: 'grid', gridTemplateColumns: hdr > 200 ? 'minmax(0,1fr) 44px 56px 110px' : 'minmax(0,1fr)', alignItems: 'end', gap: 8, padding: '0 10px 6px', fontSize: 11, fontWeight: 700, color: TT.muted }}>
              <span>Goal</span>
              {hdr > 200 ? <><span>Done</span><span>Ends</span><span style={{ textAlign: 'right' }}>State</span></> : null}
            </div>
            <div style={{ position: 'relative', width: W, minWidth: W, height: 58 }}>
              {ruler.months.map((mo) => <span key={`m${mo.t}`} style={{ position: 'absolute', top: 6, left: x(mo.t) + 2, transform: x(mo.t) > W - 60 ? 'translateX(calc(-100% - 4px))' : undefined, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', color: TT.ink }}>{mo.label}</span>)}
              {ppd * 7 >= 34 ? ruler.mondays.filter((d) => x(d.t) < W - 18).map((d) => <span key={`d${d.t}`} style={{ position: 'absolute', top: 24, left: x(d.t) + 2, fontFamily: FONT.clock, fontSize: 12, color: TT.muted }}>{d.label}</span>) : null}
              {flags.map((f) => (
                <span key={`${f.kind}-${f.label}-${f.t}`} style={{ position: 'absolute', top: 40, left: x(f.t), transform: `translateX(${-100 * edgeShift(x(f.t), W)}%)`, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', padding: '0 4px', borderRadius: 4, color: f.kind === 'now' ? TT.todayInk : f.kind === 'added' ? TT.accent : TT.ink, background: f.kind === 'now' ? TT.todayFill : TT.surface }}>{f.label}</span>
              ))}
            </div>
          </div>
          {/* milestones */}
          {ms.length ? (
            <div style={ROW}>
              <div style={{ ...HEADCELL, padding: '6px 10px', display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: TT.ink }}>Milestones</span>
                {later.length ? (
                  <span title={later.map((x0) => x0.title).join('; ')} style={{ fontSize: 11, color: TT.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    Later: {later.map((x0) => `${x0.title}, ${x0.until ? `${fmt(day(x0))}–${fmt(x0.until)}` : `${MONTHS[new Date(T(day(x0))).getUTCMonth()]} ${new Date(T(day(x0))).getUTCFullYear()}`}`).join('; ')}
                  </span>
                ) : null}
              </div>
              {track(58, vis.map((x0) => {
                const st = msState(m, x0);
                const px = x(T(day(x0)));
                const own = msPartOf(m.cal, x0);
                const c = Boolean(own);
                const L = msLabels.get(x0.id);
                return (
                  <Fragment key={x0.id}>
                    {x0.until ? <div aria-hidden style={{ position: 'absolute', top: 12, left: px, width: Math.max(4, x(Math.min(T(x0.until), b)) - px), height: 4, borderRadius: 2, background: c ? TT.accent : TT.ink, opacity: 0.35 }} /> : null}
                    <Press
                      className="lt-press lt-bare"
                      aria-label={`${x0.title}, ${fmt(day(x0))}, ${own ? own.words.aria : 'target'}, ${STATE_PILL[st][1]}`}
                      title={`${own ? own.words.title : `Target (${plan})`}: ${x0.title}, ${fmt(day(x0))}${x0.until ? `–${fmt(x0.until)}` : ''} · ${STATE_PILL[st][1]}${x0.notes ? `. ${x0.notes}` : ''}`}
                      onClick={() => ctx.open('dates', x0.id)}
                      style={{ position: 'absolute', top: 5, left: px - 8, width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <span aria-hidden style={{ width: 11, height: 11, transform: 'rotate(45deg)', background: c ? TT.surface : st === 'behind' ? TT.warnFill : st === 'hit' ? TT.good : TT.ink, border: `2px solid ${c ? (st === 'missed' ? TT.bad : TT.accent) : st === 'behind' ? TT.warnFill : st === 'hit' ? TT.good : TT.ink}` }} />
                    </Press>
                    {L ? <span aria-hidden style={{ position: 'absolute', top: 24 + L.r * 16, left: px, transform: `translateX(${-100 * edgeShift(px, W)}%)`, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', color: c ? TT.accent : st === 'behind' ? TT.warn : TT.ink }}>{L.txt}</span> : null}
                  </Fragment>
                );
              }))}
            </div>
          ) : null}
          {/* goals, and each opened one's tasks */}
          {nowG.map(goalLine)}
          {laterG.length ? (
            <>
              <div style={ROW}>
                <Press
                  className="lt-press lt-bare"
                  aria-expanded={laterOpen || laterG.some((g) => openGoals.has(g.id))}
                  onClick={() => {
                    const open = laterOpen || laterG.some((g) => openGoals.has(g.id));
                    setLaterOpen(!open);
                    if (open) setOpenGoals((s) => { const n = new Set(s); laterG.forEach((g) => n.delete(g.id)); return n; });
                  }}
                  style={{ ...HEADCELL, display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px', textAlign: 'left' }}>
                  <span aria-hidden style={{ fontSize: 10, color: TT.muted }}>▸</span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: TT.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Later: {laterG.map((g) => g.name).join(' · ')}</span>
                </Press>
                {track(30, laterOpen || laterG.some((g) => openGoals.has(g.id)) ? null : laterG.filter((g) => g.from && g.to).map((g) => (
                  <div key={g.id} title={g.name} style={{ position: 'absolute', top: 8, left: x(T(g.from)), width: Math.max(20, x(T(g.to) + DAY) - x(T(g.from))), height: 14, borderRadius: 5, background: goalColor(g), opacity: 0.55 }} />
                )))}
              </div>
              {laterOpen || laterG.some((g) => openGoals.has(g.id)) ? laterG.map(goalLine) : null}
            </>
          ) : null}
          <svg aria-hidden data-lt-road-links style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
            <defs>
              <marker id="lt-road-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill={TT.muted} /></marker>
              <marker id="lt-road-arrow-hot" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill={TT.accent} /></marker>
            </defs>
            {links.map((l, i) => <path key={i} d={l.d} fill="none" stroke={l.hot ? TT.accent : TT.muted} strokeWidth={l.hot ? 2 : 1.3} opacity={l.dim ? 0.25 : 1} markerEnd={`url(#${l.hot ? 'lt-road-arrow-hot' : 'lt-road-arrow'})`} />)}
          </svg>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, color: TT.muted, margin: '8px 2px 0' }}>
        <span title="Drag the road to move along it; Ctrl or ⌘ with the wheel zooms where you point.">Ends: {plan}. Click a goal for its tasks, a task for its chain.</span>
        <Legend fill={TT.accent}>In progress</Legend>
        <Legend fill={TT.qa}>Ready for QA</Legend>
        <Legend fill={TT.approved}>Approved</Legend>
        <Legend fill={TT.good}>Done</Legend>
        <Legend fill={TT.warnFill}>Needs a decision</Legend>
        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><i aria-hidden style={{ width: 9, height: 9, transform: 'rotate(45deg)', background: TT.ink }} />Target ({owner})</span>
        {m.cal.parts.flatMap((p) => (p.milestone ? [p.milestone.words.kind] : [])).map((k) => (
          <span key={k} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><i aria-hidden style={{ width: 9, height: 9, transform: 'rotate(45deg)', border: `2px solid ${TT.accent}` }} />{k}</span>
        ))}
        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><svg width="26" height="10" aria-hidden><path d="M1 5h19" stroke="currentColor" strokeWidth="1.3" /><path d="M19 1.5l5 3.5-5 3.5z" fill="currentColor" /></svg>Waits on</span>
      </div>
    </div>
  );
}

/** How far left of its point a label sits (0 to 1): centred, but kept inside the road at either end. */
const edgeShift = (px: number, width: number) => (px < 70 ? 0 : px > width - 70 ? 1 : 0.5);

/** The zoom's − and +: round, the chips' height, the glyph in the middle (the artifact's `.zstep`). */
const ZSTEP: CSSProperties = { ...SMALL_BTN, width: 32, padding: 0, borderRadius: 16, fontSize: 18 };

const Legend = ({ fill, children }: { fill: string; children: string }) => (
  <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><i aria-hidden style={{ width: 14, height: 8, borderRadius: 2, background: fill }} />{children}</span>
);

/**
 * A task's panel, opened under its row on the road: kept in view
 * at the road's left edge, the window's width wide. Its goal, dates and week;
 * its title, details, status, priority and flags, parts and note; Edit, Claim
 * it, Comment and Clear; why it shows this status; what it waits on and then
 * unblocks (each a press to it); who has it; then the modules' parts of it (`TrackerModule.TaskPart`).
 */
function TaskPanel({ t, width, onClear, onGo }: { t: TrackerTask; width: number; onClear: () => void; onGo: (id: string) => void }) {
  const ctx = useTrackerCtx();
  const { m, canWrite, canComment, me } = ctx;
  const { plan, owner } = m.cal.words;
  const [commenting, setCommenting] = useState(false);
  const g = t.goal ? m.goalById.get(t.goal) : undefined;
  const range = t.start && t.end && t.start !== t.end ? `${fmt(t.start)} – ${fmt(t.end)}` : fmt(t.start || t.end);
  // Its page: a link, or, pushed from a template's plan without the folder's address, its path there, as text.
  const page = pageOf(t);
  const src = page?.href ? <a href={page.href} target="_blank" rel="noopener noreferrer" style={{ color: TT.accent }}>{page.text}</a> : page?.text ?? '';
  const origin = originOf(m.cal, t);
  const why = isAgentMatch(t)
    ? { src, by: 'Matched by Claude from the pull requests. Wrong match? Change the status and Claude leaves it alone.' }
    : t.setBy === 'person'
      ? { src: src || 'Set on this page', by: 'Set by a person, so Claude never changes it back.' }
      : owner !== 'the plan' && t.src?.startsWith(owner)
        ? { src, by: `The status ${plan} gave it. Claude moves it forward when a pull request matches; a person’s change sticks.` }
        : origin
          ? { src, by: `${origin} No pull request matches it yet.` }
          : { src: src || STATUS[t.status], by: 'No pull request matches it yet.' };
  const rel = (ids: string[]) =>
    ids.length ? ids.map((id) => <Press key={id} className="lt-press lt-bare" onClick={() => onGo(id)} style={{ fontSize: 13, color: TT.accent, textDecoration: 'underline', textAlign: 'left' }}>{taskTitle(m, id)}{m.taskById.get(id)?.status === 'done' ? ' ✓' : ''}</Press>) : <span style={{ fontSize: 13, color: TT.faint }}>Nothing</span>;
  const LABEL: CSSProperties = { fontSize: 11, fontWeight: 700, color: TT.muted, display: 'block', marginBottom: 4 };
  return (
    <div data-lt-task-panel={t.id} aria-live="polite" style={{ borderTop: `1px solid ${TT.hair}`, background: TT.head }}>
      <div style={{ position: 'sticky', left: 0, width: Math.max(280, (width || 600) - 2), boxSizing: 'border-box', padding: '14px 16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 18 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
          <span style={{ fontSize: 12, color: TT.muted }}>{g ? g.name : 'No goal'}{range ? ` · ${range}` : ''}{t.week ? ` · ${weekName(m.cal, t.week)}` : ''}</span>
          <h3 className="lt-h" style={{ fontSize: 16, fontWeight: 700, color: TT.ink, margin: 0 }}>{t.title}</h3>
          {t.what ? <p style={{ margin: 0, fontSize: 14, color: TT.ink, whiteSpace: 'pre-wrap' }}>{t.what}</p> : null}
          {t.doneCheck ? <p data-lt-done-check style={{ margin: 0, fontSize: 13, color: TT.ink, whiteSpace: 'pre-wrap' }}><b>Done check:</b> {t.doneCheck}</p> : null}
          {t.result ? <p data-lt-result style={{ margin: 0, fontSize: 13, color: TT.ink, whiteSpace: 'pre-wrap' }}><b>Last result{t.resultOn ? ` (${fmt(t.resultOn)})` : ''}:</b> {t.result}{t.session ? ` · ${t.session}` : ''}</p> : null}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}><StatusPill t={t} /><PrioPill t={t} /><Flags flags={taskFlags(m, t)} /></div>
          {partsOf(t).length ? (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
              {partsOf(t).map((p, i) => <li key={i} style={{ fontSize: 13, color: p.s === 'done' ? TT.muted : TT.ink }}><span aria-hidden>{p.s === 'done' ? '✓' : p.s === 'doing' ? '◐' : '○'} </span>{p.t}<span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}> ({PART_LABEL[p.s]})</span></li>)}
            </ul>
          ) : null}
          {t.note ? <Foot>{t.note}</Foot> : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Press className="lt-press lt-out" onClick={() => ctx.open('tasks', t.id)} style={SMALL_BTN}>{canWrite ? 'Edit' : 'Open'}</Press>
            {canWrite && t.status !== 'done' && t.owner !== me ? <Press className="lt-press lt-out" onClick={() => ctx.claim(t)} style={SMALL_BTN}>Claim it</Press> : null}
            {canComment ? <Press className="lt-press lt-out" aria-expanded={commenting} onClick={() => setCommenting(!commenting)} style={SMALL_BTN}>Comment</Press> : null}
            <Press className="lt-press lt-out" onClick={onClear} style={SMALL_BTN}>Clear</Press>
          </div>
          {commenting ? <div style={{ ...TCARD, padding: '8px 12px' }}><TrackerThread kind="tasks" id={t.id} /></div> : null}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
          <div><span style={LABEL}>Why it shows this</span><span style={{ fontSize: 13, color: TT.ink }}>{why.src}</span> <span style={{ fontSize: 12, color: TT.muted, display: 'block' }}>{isAgentMatch(t) ? <Spark /> : null} {why.by}</span></div>
          <div><span style={LABEL}>Waits on</span><div style={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'flex-start' }}>{rel(waitsOf(t))}</div></div>
          <div><span style={LABEL}>Then unblocks</span><div style={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'flex-start' }}>{rel(unblocksOf(m, t.id))}</div></div>
          <div><span style={LABEL}>Who has it</span><Who id={t.owner} /></div>
          {ctx.modules.flatMap((mod) => (mod.TaskPart ? [mod.TaskPart] : [])).map((Part, i) => <Part key={i} t={t} label={LABEL} />)}
        </div>
      </div>
    </div>
  );
}

