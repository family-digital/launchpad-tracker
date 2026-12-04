import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import type { DataStatus, DataTone } from '../lib/eng-data.ts';
import { Chevron, Press } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { TT } from './theme.ts';
import { SMALL_BTN } from './ui.tsx';

/** Each tone's pill: quiet (the card's own ground, a dot) when all is well or there's nothing to say, tinted when not. */
const LOOK: Readonly<Record<DataTone, { pill: CSSProperties; dot: string }>> = {
  good: { pill: { background: TT.surface, color: TT.muted, borderColor: TT.line }, dot: TT.good },
  mute: { pill: { background: TT.sunk, color: TT.muted, borderColor: TT.line }, dot: TT.faint },
  warn: { pill: { background: TT.warnBg, color: TT.warn, borderColor: TT.warnFill }, dot: TT.warnFill },
  bad: { pill: { background: TT.badBg, color: TT.bad, borderColor: TT.bad }, dot: TT.bad },
};

/**
 * Engineering's data collection as a small pill at the head of every Engineering view:
 * a few words ("Data: 8 of 9 sources live") in its tone, and a
 * press that drops down everything the page said of it before (`children`: what the data covers, source by month,
 * and when each table was last sent), under the lines `status.says`. Closed until pressed; it closes on Escape (the
 * focus back on the pill) or a press outside, as the Tracker switcher does, and Tab goes from the pill into it.
 * While the summary loads, or when it couldn't, the pill says so and doesn't open.
 */
export function DataPill({ status, children }: { status: DataStatus; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const pillId = useId();
  const phone = usePhone();
  const ready = status.state !== 'loading' && status.state !== 'failed';
  const shown = open && ready;

  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => {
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
  }, [shown]);

  const look = LOOK[status.tone];
  return (
    <div ref={holder} data-lt-eng-data={status.state} style={{ position: 'relative', display: 'inline-flex', minWidth: 0, maxWidth: '100%' }}>
      <Press
        ref={button}
        id={pillId}
        className="lt-press lt-out"
        aria-expanded={ready ? shown : undefined}
        aria-controls={ready ? panelId : undefined}
        disabled={!ready}
        data-lt-eng-data-open
        data-lt-tone={status.tone}
        title={status.words}
        onClick={() => setOpen(!open)}
        style={{ ...SMALL_BTN, height: 28, maxWidth: '100%', borderRadius: 999, padding: '0 10px', fontSize: 12, gap: 6, ...look.pill }}>
        <i aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: look.dot, flexShrink: 0 }} />
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{status.words}</span>
        {ready ? <span aria-hidden style={{ display: 'inline-flex', transform: shown ? 'rotate(180deg)' : undefined }}><Chevron size={12} /></span> : null}
      </Press>
      {shown ? (
        <div
          id={panelId}
          role="region"
          aria-labelledby={pillId}
          data-lt-eng-data-panel
          style={{ position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 60, width: phone ? 'calc(100vw - 32px)' : 'min(760px, calc(100vw - 48px))', maxHeight: 'min(70vh, 560px)', overflowY: 'auto', background: TT.surface, border: `1px solid ${TT.line}`, borderRadius: 12, boxShadow: `0 16px 40px ${TT.shadow}`, padding: phone ? '12px' : '14px 16px', display: 'flex', flexDirection: 'column', gap: 12, textAlign: 'left' }}>
          {status.says.length ? (
            <div data-lt-eng-data-says style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: TT.ink }}>
              {status.says.map((line) => <p key={line} style={{ margin: 0 }}>{line}</p>)}
            </div>
          ) : null}
          {children}
        </div>
      ) : null}
    </div>
  );
}
