import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';

import { useEngVelocity } from '../api/eng.ts';
import type { TrackerLink } from '../api/types.ts';
import { dayOf } from '../lib/dates.ts';
import { presetRange } from '../lib/eng.ts';
import { activityWords, hostOf, projectTrackers, readerWords, trackerHref, trackerIdOf } from '../lib/trackers.ts';
import { Press } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { TT } from './theme.ts';
import { Foot, Head, Pill, SMALL_BTN, TCARD } from './ui.tsx';

/**
 * Every Tracker the team runs, for staff (`trackers.read`; one product, many Trackers): the switcher
 * in every Tracker's header, and the company's front door on its Portfolio. Each is a plain link that opens in the
 * same tab; sign-in is each Tracker's own (Google makes it one press), and no session crosses between them. The list
 * comes from `/api/me` to staff alone, so neither is drawn for anyone else.
 */

/** What staff are told of signing in, in one line. */
const SIGN_IN_LINE = 'Each Tracker signs you in on its own: with Google, one press.';

/**
 * The switcher: "Switch Tracker", which opens the list, this Tracker marked and every other a link. On the desktop it
 * drops down from the header and closes on Escape (the focus back on it) or a press outside; on a phone it sits in
 * the header's Menu (`inline`) and opens in place, the Menu's own Escape closing both.
 */
export function TrackerSwitcher({ trackers, inline = false }: { trackers: readonly TrackerLink[]; inline?: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const headId = useId();

  useEffect(() => {
    if (!open || inline) return;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const press = (e: PointerEvent) => {
      if (!holder.current?.contains(e.target as Node | null)) setOpen(false);
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', press, true);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', press, true);
    };
  }, [open, inline]);

  const panel: CSSProperties = inline
    ? { display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 0 6px 8px', borderLeft: `2px solid ${TT.line}`, marginLeft: 6 }
    : { position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 60, width: 340, maxWidth: 'calc(100vw - 32px)', maxHeight: 'min(70vh, 520px)', overflowY: 'auto', background: TT.surface, border: `1px solid ${TT.line}`, borderRadius: 12, boxShadow: `0 16px 40px ${TT.shadow}`, padding: 8, display: 'flex', flexDirection: 'column', gap: 2 };

  return (
    <div ref={holder} data-lt-switcher style={{ position: 'relative', display: inline ? 'flex' : 'inline-flex', flexDirection: 'column', gap: 6 }}>
      <Press
        ref={button}
        className="lt-press lt-out"
        aria-expanded={open}
        aria-controls={panelId}
        data-lt-switcher-open
        onClick={() => setOpen(!open)}
        style={inline ? { ...SMALL_BTN, height: 44, justifyContent: 'flex-start', width: '100%' } : { ...SMALL_BTN, height: 36 }}>
        <TrackersIcon />
        Switch Tracker
        <Chevron up={open} />
      </Press>
      {open ? (
        <nav id={panelId} aria-labelledby={headId} data-lt-switcher-list style={panel}>
          <span id={headId} style={{ fontSize: 12, fontWeight: 700, color: TT.muted, padding: inline ? '2px 2px' : '4px 8px 2px' }}>Our Trackers</span>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {trackers.map((t) => <li key={trackerIdOf(t)}><SwitchRow t={t} inline={inline} /></li>)}
          </ul>
          <span style={{ fontSize: 12, color: TT.muted, padding: inline ? '4px 2px 0' : '6px 8px 4px', borderTop: `1px solid ${TT.hair}`, marginTop: 4 }}>{SIGN_IN_LINE}</span>
        </nav>
      ) : null}
    </div>
  );
}

/** One Tracker in the switcher: this one marked (no link), any other a link in the same tab. */
function SwitchRow({ t, inline }: { t: TrackerLink; inline: boolean }) {
  const row: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, minHeight: inline ? 44 : 40, padding: '6px 8px', borderRadius: 8, border: '1px solid transparent', textDecoration: 'none', color: TT.ink };
  const words = (
    <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <span style={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{t.name}</span>
      <span style={{ fontSize: 12, color: TT.muted, overflowWrap: 'anywhere' }}>{t.current ? 'This Tracker' : hostOf(t.url)}</span>
    </span>
  );
  const mark = t.client ? <Pill tone="info">Client</Pill> : null;
  if (t.current) {
    return (
      <span aria-current="page" data-lt-switcher-tracker={trackerIdOf(t)} data-lt-current style={{ ...row, background: TT.head }}>
        <Check />
        {words}
        {mark}
      </span>
    );
  }
  return (
    <a href={trackerHref(t.url) ?? undefined} className="lt-press lt-out" data-lt-switcher-tracker={trackerIdOf(t)} style={row}>
      <span aria-hidden style={{ width: 16, flexShrink: 0 }} />
      {words}
      {mark}
    </a>
  );
}

/**
 * The company's front door, at the head of its Portfolio: every project's Tracker by name, as a link in the same tab,
 * whether a client's people read it, and how busy it was this week (PRs merged in the last seven days, from the
 * company's own engineering data; none for a Tracker with no project there). It asks no other Tracker anything.
 */
export function FrontDoor({ trackers }: { trackers: readonly TrackerLink[] }) {
  const phone = usePhone();
  const [today] = useState(() => dayOf(new Date()));
  const week = presetRange('7d', today);
  const velocity = useEngVelocity({ from: week.from, to: week.to, project: null }, 'project');
  const rows = velocity.data?.rows;
  const list = projectTrackers(trackers);
  return (
    <section aria-labelledby="lt-front-door" data-lt-front-door style={TCARD}>
      <Head id="lt-front-door" title="Project Trackers" aside={<Foot>{list.length} Tracker{list.length === 1 ? '' : 's'}</Foot>} />
      <p style={{ margin: '-4px 2px 12px', fontSize: 13, color: TT.muted }}>Each project’s own Tracker: its plan, its week and its people. {SIGN_IN_LINE}</p>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(min(${phone ? 150 : 240}px, 100%), 1fr))`, gap: phone ? 8 : 10 }}>
        {list.map((t) => {
          const activity = activityWords(trackerIdOf(t), rows);
          return (
            <li key={trackerIdOf(t)} style={{ minWidth: 0, display: 'flex' }}>
              <a href={trackerHref(t.url) ?? undefined} className="lt-press lt-out" data-lt-front-door-tracker={trackerIdOf(t)} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4, padding: phone ? '10px 12px' : '12px 14px', borderRadius: 10, border: `1px solid ${TT.line}`, background: TT.surface, color: TT.ink, textDecoration: 'none' }}>
                <span style={{ fontSize: 15, fontWeight: 700, overflowWrap: 'anywhere' }}>{t.name}</span>
                <span style={{ fontSize: 12, color: TT.muted, overflowWrap: 'anywhere' }}>{hostOf(t.url)}</span>
                <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 2 }}>
                  <Pill tone={t.client ? 'info' : 'mute'}>{readerWords(t)}</Pill>
                  {activity ? <span data-lt-front-door-activity style={{ fontSize: 12, color: TT.muted }}>{activity}</span> : null}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The switcher's face: four squares, the Trackers side by side. */
const TrackersIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
    <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
  </svg>
);
const Chevron = ({ up }: { up: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ marginLeft: 'auto' }}>
    <path d={up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
  </svg>
);
const Check = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flexShrink: 0, color: TT.accent }}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);
