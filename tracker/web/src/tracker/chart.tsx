import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';

import type { CoverageRow, Gap } from '../api/eng.ts';

import { bucketCover, bucketed, bucketsOf, dayLabelsAt, grainOf, niceScale, type Feed } from '../lib/eng.ts';
import { announce } from '../ui/announcer.tsx';
import { FONT } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { TT } from './theme.ts';

/**
 * The Tracker's charts, drawn as its first one is (Overall's "Tasks done over time"): SVG sized to
 * its box, the theme's hairline grid and muted axis words, a dark tooltip that says every series at
 * the place pointed at, a key above, and the same numbers as a table under it. Marks are thin
 * (columns at most 24px, a 4px rounded end, square at the base), touching fills are parted by 2px
 * of the card's own colour, and text never takes a series' colour: a swatch beside it does.
 * Every chart is also read from the keyboard: it takes the focus, the arrow keys move along it,
 * and what it shows is said aloud.
 */

/** Measures a box's width, for a drawing sized to it. */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** A key's entry: a short line (a line's) or a band (an area's), and its words. */
export const Key = ({ line, fill, dash = false, children }: { line?: string; fill?: string; dash?: boolean; children: ReactNode }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
    <i aria-hidden style={{ width: 16, height: fill ? 8 : 0, borderTop: line ? `2px ${dash ? 'dashed' : 'solid'} ${line}` : undefined, background: fill }} />
    {children}
  </span>
);

/** A series' swatch: the mark's own shape, a small rounded box for a column or a bar. */
export const Swatch = ({ color }: { color: string }) => <i aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: color, flexShrink: 0, display: 'inline-block' }} />;

/** A chart's key: one entry per series, in the order the marks are drawn. */
export const Legend = ({ items, label }: { items: readonly { key: string; label: string; color: string }[]; label?: string }) => (
  <span role="list" aria-label={label ?? 'Key'} data-lt-legend style={{ display: 'flex', gap: '4px 14px', flexWrap: 'wrap', fontSize: 12, color: TT.muted }}>
    {items.map((i) => <span role="listitem" key={i.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Swatch color={i.color} />{i.label}</span>)}
  </span>
);

/** A chart's table's cells, as the first chart's. */
export const CHART_TH: CSSProperties = { textAlign: 'left', padding: '4px 14px 4px 0', fontWeight: 700, color: TT.muted, borderBottom: `1px solid ${TT.hair}`, whiteSpace: 'nowrap' };
export const CHART_TD: CSSProperties = { padding: '4px 14px 4px 0', color: TT.ink, fontFamily: FONT.sans, whiteSpace: 'nowrap' };
export const NUM: CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

/**
 * A box a wide table scrolls sideways in, reachable from the keyboard (WCAG 2.1.1): it takes the
 * focus, named, so the arrow keys scroll it wherever the table has nothing to focus.
 */
export function Scroll({ label, children, style, fits = false }: { label: string; children: ReactNode; style?: CSSProperties; fits?: boolean }) {
  // On a phone a table takes the width its words need, one line a cell, and scrolls sideways in its box, rather than
  // squeezing its words a letter to a line; one drawn to fit its box (`fits`) keeps to it.
  const phone = usePhone();
  return (
    <div role="region" aria-label={label} tabIndex={0} style={{ overflowX: 'auto', ...style }}>
      {phone && !fits ? <div style={{ width: 'max-content', minWidth: '100%' }}>{children}</div> : children}
    </div>
  );
}

/** The same numbers as a table, under the chart, closed until asked for. */
export function TableView({ summary, children }: { summary: string; children: ReactNode }) {
  const phone = usePhone();
  return (
    <details data-lt-table-view style={{ marginTop: 8 }}>
      <summary style={{ fontSize: 13, color: TT.muted, cursor: 'pointer', ...(phone ? { padding: '12px 0' } : {}) }}>{summary}</summary>
      <Scroll label={summary} style={{ marginTop: 8 }}>{children}</Scroll>
    </details>
  );
}

/** One row of a tooltip: the series' line, its value first and strong, then its name. */
export type TipRow = { key: string; color: string; value: string; label: string; on?: boolean };

/** The dark box that says what is pointed at: a heading, then a row per series. Drawn only; the same words are said aloud. */
export function Tip({ x, side, title, rows, foot }: { x: number | string; side: 'left' | 'right'; title: string; rows: readonly TipRow[]; foot?: string | readonly string[] }) {
  return (
    <div aria-hidden data-lt-chart-tip style={{ position: 'absolute', top: 4, left: x, transform: side === 'left' ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)', zIndex: 4, background: TT.ink, color: TT.surface, borderRadius: 8, padding: '7px 10px', fontSize: 12, lineHeight: '17px', pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: `0 6px 18px ${TT.shadow}` }}>
      <b style={{ display: 'block', marginBottom: rows.length ? 3 : 0 }}>{title}</b>
      {rows.map((r) => (
        <span key={r.key} style={{ display: 'flex', alignItems: 'center', gap: 6, opacity: r.on === false ? 0.72 : 1 }}>
          <i style={{ width: 12, height: 0, borderTop: `3px solid ${r.color}`, borderRadius: 2 }} />
          <b style={{ fontVariantNumeric: 'tabular-nums' }}>{r.value}</b>
          <span style={{ opacity: 0.85 }}>{r.label}</span>
        </span>
      ))}
      {(typeof foot === 'string' ? [foot] : foot ?? []).map((f) => <span key={f} style={{ display: 'block', marginTop: 3, opacity: 0.85, whiteSpace: 'normal', maxWidth: 320 }}>{f}</span>)}
    </div>
  );
}

/** A tip's words, said aloud when the keyboard moves along a chart. */
const tipWords = (title: string, rows: readonly TipRow[], foot?: string | readonly string[]) => [title, ...rows.map((r) => `${r.label} ${r.value}`), ...(typeof foot === 'string' ? [foot] : foot ?? [])].filter(Boolean).join('. ');

/** A gap's look: hatched at 45°, in the card's line colour, so a month with no data never reads as zero. */
export const HATCH = `repeating-linear-gradient(45deg, ${TT.line} 0 2px, transparent 2px 6px)`;

/** A column with a rounded top: 4px corners (less on a sliver), square at the base. */
const topRounded = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + h}Z`;
};

export type ColumnSeries = { key: string; label: string; color: string; values: readonly number[] };

/**
 * Columns by day, each stacked by series from the base up in the order given (a source's fixed
 * order): the theme's grid, the day under each few columns. A long range is cut into weeks (past
 * about two months) or months (past about six), each column their sum (`bucketsOf`). A pointer
 * over a column, or the arrow keys once the chart has the focus, shows it: its total and every
 * series in it. `max` shares one scale between charts set side by side (small multiples), so their
 * columns compare: give it from the same buckets.
 */
export function Columns({ days, series, max, height = 170, format, axis, label, total = 'in all', id, gaps, coverage, feed }: {
  days: readonly string[];
  series: readonly ColumnSeries[];
  max?: number;
  height?: number;
  format: (n: number) => string;
  axis: (n: number) => string;
  label: string;
  total?: string;
  id?: string;
  /** Where the data doesn't reach, and how deep it goes, for the sources this chart draws (`feed`). */
  gaps?: readonly Gap[];
  coverage?: readonly CoverageRow[];
  feed?: Feed;
}) {
  const hatchId = `lt-hatch-${useId().replace(/:/g, '')}`;
  const [box, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const grain = grainOf(days.length);
  const buckets = bucketsOf(days, grain);
  const sums = series.map((x) => ({ ...x, values: bucketed(x.values, buckets) }));
  const cover = feed ? bucketCover(buckets, gaps, coverage, feed) : buckets.map(() => ({ missing: [] as string[], partial: [] as { source: string; note: string | null }[] }));
  const n = buckets.length;
  const totals = buckets.map((_, i) => sums.reduce((s, x) => s + Math.max(0, x.values[i] ?? 0), 0));
  const scale = niceScale(max ?? Math.max(0, ...totals));
  const W = Math.max(280, width);
  const H = height;
  const mg = { l: 46, r: 8, t: 8, b: 24 };
  const plotW = W - mg.l - mg.r;
  const plotH = H - mg.t - mg.b;
  const band = n ? plotW / n : plotW;
  const barW = Math.max(2, Math.min(24, band * 0.62));
  const y = (v: number) => mg.t + (1 - v / scale.max) * plotH;
  const cx = (i: number) => mg.l + band * (i + 0.5);
  const labels = dayLabelsAt(n, plotW, n > 10 ? 56 : 44);
  const tipOf = (i: number) => {
    const rows = [...sums].reverse().filter((s) => (s.values[i] ?? 0) !== 0).map((s) => ({ key: s.key, color: s.color, value: format(s.values[i] ?? 0), label: s.label }));
    const { missing, partial } = cover[i];
    const foot = [
      ...(missing.length ? [`Not collected: ${missing.join(', ')}`] : []),
      ...partial.map((p) => `${p.source}, partial${p.note ? `: ${p.note}` : ''}`),
      ...(!totals[i] && !missing.length ? [`Nothing this ${grain}`] : []),
    ];
    const title = !totals[i] && missing.length ? `${buckets[i].title}: not collected` : `${buckets[i].title}: ${format(totals[i])}${series.length > 1 ? ` ${total}` : ''}`;
    return { title, rows: series.length > 1 ? rows : [], foot };
  };
  const show = (i: number | null, say = false) => {
    setAt(i);
    if (say && i !== null) {
      const t = tipOf(i);
      announce(tipWords(t.title, t.rows, t.foot));
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (!n) return;
    const go = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'Home' ? -n : e.key === 'End' ? n : 0;
    if (!go && e.key !== 'Escape') return;
    e.preventDefault();
    if (e.key === 'Escape') return show(null);
    show(Math.min(n - 1, Math.max(0, (at ?? (go > 0 ? -1 : n)) + go)), true);
  };
  const tip = at !== null && at < n ? tipOf(at) : null;
  return (
    <div
      ref={box}
      id={id}
      tabIndex={0}
      role="group"
      aria-label={`${label} The left and right arrow keys read each ${grain}.`}
      data-lt-chart="columns"
      onKeyDown={onKey}
      onBlur={() => setAt(null)}
      style={{ position: 'relative', borderRadius: 6 }}>
      {width ? (
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} aria-hidden style={{ display: 'block', fontFamily: FONT.sans, fontSize: 11, overflow: 'visible' }}>
          <defs>
            <pattern id={hatchId} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1={0} y1={0} x2={0} y2={6} stroke={TT.line} strokeWidth={2} />
            </pattern>
          </defs>
          {cover.map((c, i) => (c.missing.length ? <rect key={`gap${i}`} data-lt-gap={buckets[i].from} x={mg.l + band * i + 1} y={mg.t} width={Math.max(1, band - 2)} height={plotH} fill={`url(#${hatchId})`} /> : null))}
          {scale.ticks.map((v) => (
            <g key={v}>
              <line x1={mg.l} x2={W - mg.r} y1={y(v)} y2={y(v)} stroke={v ? TT.hair : TT.line} />
              <text x={mg.l - 6} y={y(v) + 4} textAnchor="end" fill={TT.muted} style={{ fontVariantNumeric: 'tabular-nums' }}>{axis(v)}</text>
            </g>
          ))}
          {at !== null ? <rect x={mg.l + band * at} y={mg.t} width={band} height={plotH} fill={TT.sunk} /> : null}
          {buckets.map((b, i) => {
            let base = y(0);
            const top = sums.reduce((k, s, j) => ((s.values[i] ?? 0) > 0 ? j : k), -1);
            return (
              <g key={b.from} data-lt-day={b.from}>
                {sums.map((s, j) => {
                  const v = Math.max(0, s.values[i] ?? 0);
                  if (!v) return null;
                  const h = (v / scale.max) * plotH;
                  const yTop = base - h;
                  base = yTop;
                  const x = cx(i) - barW / 2;
                  // 2px of the card's colour parts a segment from the one above it.
                  return j === top ? <path key={s.key} d={topRounded(x, yTop, barW, h)} fill={s.color} /> : <rect key={s.key} x={x} y={yTop + Math.min(2, h)} width={barW} height={Math.max(0, h - 2)} fill={s.color} />;
                })}
              </g>
            );
          })}
          {labels.map((i) => <text key={i} x={cx(i)} y={H - 6} textAnchor="middle" fill={TT.muted}>{buckets[i].label}</text>)}
          {buckets.map((b, i) => (
            <rect key={b.from} x={mg.l + band * i} y={0} width={band} height={H} fill="transparent" onPointerEnter={() => show(i)} onPointerMove={() => at !== i && show(i)} onPointerDown={() => show(i)} onPointerLeave={() => setAt(null)} />
          ))}
        </svg>
      ) : <div style={{ height: H }} />}
      {tip && at !== null && width ? <Tip x={cx(at)} side={cx(at) > W * 0.6 ? 'left' : 'right'} title={tip.title} rows={tip.rows} foot={tip.foot} /> : null}
    </div>
  );
}

export type BarPart = { key: string; label: string; color: string; value: number };
export type BarRow = { key: string; label: string; note?: string; parts: readonly BarPart[]; onPress?: () => void; pressHint?: string };

/**
 * Ranked bars, a row each: its name, its bar (stacked by part where it has several, parted by
 * 2px, the end rounded, square at the base), and its amount at the tip. One scale for every row.
 * A pointer over a bar, or the row's press in focus, shows its parts. A row with a press opens
 * what it names.
 */
export function Bars({ rows, format, label, id }: { rows: readonly BarRow[]; format: (n: number) => string; label: string; id?: string }) {
  const [at, setAt] = useState<{ row: number; part: string | null } | null>(null);
  const [box, width] = useWidth<HTMLDivElement>();
  const phone = usePhone();
  const totals = rows.map((r) => r.parts.reduce((s, p) => s + Math.max(0, p.value), 0));
  const max = Math.max(0, ...totals) || 1;
  const multi = rows.some((r) => r.parts.length > 1);
  const tipOf = (i: number, part: string | null) => ({
    title: `${rows[i].label}: ${format(totals[i])}`,
    rows: multi ? rows[i].parts.filter((p) => p.value).map((p) => ({ key: p.key, color: p.color, value: format(p.value), label: p.label, on: part === null || part === p.key })) : [],
  });
  return (
    <div ref={box} id={id} role="list" aria-label={label} data-lt-chart="bars" style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 6 }}>
      {rows.map((r, i) => {
        const name = (
          <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <span style={{ fontSize: 13, color: r.onPress ? TT.accentText : TT.ink, textDecoration: r.onPress ? 'underline' : undefined, textUnderlineOffset: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 260 }}>{r.label}</span>
            {r.note ? <span style={{ fontSize: 11, color: TT.muted }}>{r.note}</span> : null}
          </span>
        );
        const tip = at?.row === i ? tipOf(i, at.part) : null;
        return (
          <div role="listitem" key={r.key} data-lt-bar={r.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 220px) minmax(80px, 1fr) minmax(64px, max-content)', columnGap: 12, alignItems: 'center' }}>
            {r.onPress ? (
              <button
                type="button"
                className="lt-bare lt-press"
                onClick={r.onPress}
                onFocus={() => { setAt({ row: i, part: null }); const t = tipOf(i, null); announce(tipWords(t.title, t.rows)); }}
                onBlur={() => setAt(null)}
                title={r.pressHint}
                style={{ textAlign: 'left', minWidth: 0, borderRadius: 4, ...(phone ? { minHeight: 40 } : {}) }}>
                {name}
                <span className="lt-sr">, {format(totals[i])}{r.pressHint ? `. ${r.pressHint}` : ''}</span>
              </button>
            ) : name}
            <span aria-hidden style={{ position: 'relative', display: 'flex', alignItems: 'center', height: 24 }} onPointerLeave={() => setAt(null)}>
              <span style={{ display: 'flex', gap: 2, height: 12, width: `${(totals[i] / max) * 100}%`, minWidth: totals[i] ? 2 : 0 }}>
                {r.parts.filter((p) => p.value > 0).map((p, j, shown) => (
                  <span
                    key={p.key}
                    data-lt-bar-part={p.key}
                    onPointerEnter={() => setAt({ row: i, part: p.key })}
                    style={{ flex: `${p.value} 1 0`, minWidth: 1, background: p.color, borderRadius: j === shown.length - 1 ? '0 4px 4px 0' : 0, opacity: at?.row === i && at.part && at.part !== p.key ? 0.55 : 1 }}
                  />
                ))}
              </span>
              {tip && width ? <Tip x={`${(totals[i] / max) * 100}%`} side={totals[i] / max > 0.6 ? 'left' : 'right'} title={tip.title} rows={tip.rows} /> : null}
            </span>
            <span style={{ fontFamily: FONT.clock, fontSize: 14, color: TT.ink, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{format(totals[i])}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * One whole split into its parts, as a thin bar (8px, no words on it): the figures are beside it.
 * A pointer over a part says its name, amount and share; the bar's name says them all.
 */
export function SplitBar({ parts, format, label, height = 8 }: { parts: readonly BarPart[]; format: (n: number) => string; label: string; height?: number }) {
  const [at, setAt] = useState<string | null>(null);
  const shown = parts.filter((p) => p.value > 0);
  const whole = shown.reduce((s, p) => s + p.value, 0);
  const share = (v: number) => (whole ? `${Math.round((v / whole) * 100)}%` : '');
  const said = `${label}: ${shown.map((p) => `${p.label} ${format(p.value)} (${share(p.value)})`).join(', ') || 'nothing'}.`;
  const on = shown.find((p) => p.key === at);
  let left = 0;
  const offsets = new Map(shown.map((p) => { const o = left; left += p.value; return [p.key, o] as const; }));
  return (
    <div style={{ position: 'relative' }} onPointerLeave={() => setAt(null)}>
      <div role="img" aria-label={said} data-lt-split style={{ display: 'flex', gap: 2, height, borderRadius: height, overflow: 'hidden', background: whole ? undefined : TT.hair }}>
        {shown.map((p) => <span key={p.key} data-lt-split-part={p.key} onPointerEnter={() => setAt(p.key)} style={{ flex: `${p.value} 1 0`, minWidth: 2, background: p.color, opacity: at && at !== p.key ? 0.6 : 1 }} />)}
      </div>
      {on ? (
        <div style={{ position: 'absolute', top: height + 2, left: `${((offsets.get(on.key) ?? 0) + on.value / 2) / whole * 100}%` }}>
          <Tip x={0} side={(offsets.get(on.key) ?? 0) + on.value / 2 > whole * 0.6 ? 'left' : 'right'} title={on.label} rows={[{ key: on.key, color: on.color, value: format(on.value), label: `${share(on.value)} of ${format(whole)}` }]} />
        </div>
      ) : null}
    </div>
  );
}

/** A figure on its own: its name, the number (the Tracker's figure face), and a line under it. */
export function Stat({ label, value, line, id }: { label: string; value: string; line?: ReactNode; id?: string }) {
  return (
    <div id={id} data-lt-stat={label} style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: TT.muted }}>{label}</span>
      <span style={{ fontFamily: FONT.clock, fontSize: 28, fontWeight: 700, lineHeight: '34px', color: TT.ink }}>{value}</span>
      {line ? <span style={{ fontSize: 12, color: TT.muted }}>{line}</span> : null}
    </div>
  );
}
