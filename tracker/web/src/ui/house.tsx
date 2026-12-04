import { useEffect, useId, useRef, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';

import { TT, INK } from '../tracker/theme.ts';
import { keepTabInside } from './focus.ts';
import { usePhone } from './use-wide.ts';

/**
 * The house parts the Tracker's pages are drawn with (the house's own drop-down, dialogs and notes,
 * trimmed to what the Tracker uses): plain elements, but the browser's own controls (WCAG 2.1.1, 4.1.2). A press is
 * a `<button>` (`Press`); a dialog takes the focus, keeps Tab inside and gives the focus back.
 */

/** The faces: the house's sans for every word, a condensed face for dates and numbers, each falling back to the system's. */
export const FONT = {
  sans: "'DM Sans', system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  clock: "'Barlow Condensed', 'Roboto Condensed', 'Arial Narrow', system-ui, sans-serif",
};

/** The pages' side margin: 24px, or what centres a 1120px column. */
export const GUTTER = 'max(24px, calc((100% - 1120px) / 2))';
/** On a phone, 16px. */
export const PHONE_GUTTER = '16px';

/** The house's neutrals, for what is drawn light whatever the Tracker's theme (a dialog, a drop-down). */
export const GREY = {
  text: '#14202E',
  soft: '#56616D',
  faint: '#6E6B85',
  fainter: '#8B88A0',
  line: '#DDD9E7',
  border: '#CCD3D9',
  ground: '#F3F5F6',
  danger: '#B42318',
} as const;

/** What `.lt-page` draws with: its ink, which the hover rules read. */
const pageLook = { ['--lt-ink' as string]: INK } as CSSProperties;

/** A press drawn as a button (outlined, filled, or a drop-down's box), not a row or a link in the text. */
const DRAWN = /\blt-(out|primary|line)\b/;

/**
 * A press drawn exactly as the design's `div` was: a real `<button>` with the browser's own look taken off
 * (`.lt-bare`), so a keyboard reaches it, Enter and Space press it, and a screen reader says what it is. On a phone a
 * press drawn as a button is at least 40px each way, a finger's target.
 */
export function Press({ className, ref, style, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> }) {
  const phone = usePhone();
  const finger = phone && DRAWN.test(className ?? '');
  return <button ref={ref} type="button" className={className ? `lt-bare ${className}` : 'lt-bare'} style={finger ? { ...style, minHeight: 40, minWidth: 40 } : style} {...props} />;
}

/**
 * A modal dialog's shade and its box, as every dialog draws them; each adds its own colours and gap. `centered` is a
 * short question in the middle of the window (`ConfirmDialog`); the rest start near the top and the shade scrolls. On a
 * phone the box is 16px from the window's edges and scrolls inside itself, its parts one under another.
 */
export function useDialogFrame(maxWidth: number, { z = 80, centered = false }: { z?: number; centered?: boolean } = {}): { shade: CSSProperties; box: CSSProperties } {
  const phone = usePhone();
  const shade: CSSProperties = {
    position: 'fixed',
    inset: 0,
    zIndex: z,
    background: 'rgba(20,41,58,0.42)',
    display: 'flex',
    alignItems: centered ? 'center' : 'flex-start',
    justifyContent: 'center',
    padding: phone ? 16 : centered ? 'clamp(12px, 3vw, 28px)' : 'clamp(12px, 4vh, 48px) clamp(12px, 3vw, 28px)',
    ...(centered || phone ? {} : { overflow: 'auto' }),
  };
  const box: CSSProperties = phone
    ? // A grid of rows each its content's height, so nothing in it is squeezed as the box scrolls.
      { width: '100%', maxWidth, maxHeight: '100%', overflowY: 'auto', overscrollBehavior: 'contain', borderRadius: 12, boxShadow: '0 24px 60px rgba(20,41,58,0.3)', padding: 16, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gridAutoRows: 'max-content', alignContent: 'start' }
    : { width: '100%', maxWidth, borderRadius: 12, boxShadow: '0 24px 60px rgba(20,41,58,0.3)', padding: '20px 22px', display: 'flex', flexDirection: 'column' };
  return { shade, box };
}

/** The page's frame: the window's height, the house ground, and the ink the hover rules read. */
export function HousePage({ children }: { children: ReactNode }) {
  return (
    <div className="lt-page" style={{ height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative', overflow: 'hidden', background: GREY.ground, ...pageLook }}>
      {children}
    </div>
  );
}

/** What covers the window rather than the page (a dialog over its shade), drawn at the end of the document's body. */
export function OverPage({ children }: { children: ReactNode }) {
  return createPortal(<div className="lt-page" style={pageLook}>{children}</div>, document.body);
}

/**
 * "Are you sure", as a dialog in the middle of the window over a shade: a heading, one sentence saying exactly what
 * will happen, then the press that does it and Cancel. Escape and a press on the shade cancel; Tab stays inside. The
 * focus goes onto the press, or onto Cancel when the press is `destructive` (a stray Enter must not delete), and back
 * to `returnTo` once it closes.
 */
export function ConfirmDialog({ title, says, confirm, destructive = false, onConfirm, onCancel, returnTo }: {
  title: string;
  says: string;
  confirm: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  returnTo?: HTMLElement | null;
}) {
  const titleId = useId();
  const saysId = useId();
  const go = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    (destructive ? cancel : go).current?.focus();
    return () => {
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, [destructive, returnTo]);
  const frame = useDialogFrame(440, { z: 85, centered: true });
  return (
    <OverPage>
      <div data-lt-backdrop onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }} style={frame.shade}>
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={saysId}
          data-lt-confirm
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              onCancel();
            } else keepTabInside(e, e.currentTarget);
          }}
          style={{ ...frame.box, background: '#fff', gap: 12 }}>
          <h2 id={titleId} className="lt-h" style={{ fontFamily: FONT.sans, fontWeight: 600, fontSize: 17, lineHeight: '22px', color: GREY.text }}>{title}</h2>
          <p id={saysId} style={{ margin: 0, fontSize: 14, lineHeight: '20px', color: GREY.soft }}>{says}</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
            <Press ref={cancel} className="lt-press lt-out" onClick={onCancel} style={{ height: 34, borderRadius: 8, border: `1px solid ${GREY.line}`, background: '#fff', color: GREY.text, padding: '0 14px', fontSize: 13, fontWeight: 700 }}>
              Cancel
            </Press>
            <Press ref={go} className="lt-press lt-primary" onClick={onConfirm} style={{ height: 34, borderRadius: 8, background: destructive ? GREY.danger : INK, color: '#fff', padding: '0 16px', fontSize: 13, fontWeight: 700 }}>
              {confirm}
            </Press>
          </div>
        </div>
      </div>
    </OverPage>
  );
}

const alertIcon = (
  <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none', marginTop: 1 }}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5v5.5M12 16.5h.01" />
  </svg>
);

/**
 * A note in a box: neutral, the accent's, a warning or a danger, in the Tracker's colours (so it reads in its dark
 * theme too; every pair is AA). `role="alert"` for an error said as it appears.
 */
export function HouseNote({ tone = 'neutral', role, children, id }: { tone?: 'neutral' | 'accent' | 'warning' | 'danger'; role?: 'alert' | 'status'; children: ReactNode; id?: string }) {
  const look: Record<string, CSSProperties> = {
    neutral: { background: TT.head, borderColor: TT.line, color: TT.ink },
    accent: { background: TT.accentSoft, borderColor: TT.accent, color: TT.ink },
    warning: { background: TT.warnBg, borderColor: TT.warnFill, color: TT.ink },
    danger: { background: TT.badBg, borderColor: TT.bad, color: TT.ink },
  };
  return (
    <div id={id} role={role} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '14px 16px', borderRadius: 12, border: '1px solid', fontSize: 14, lineHeight: 1.45, ...look[tone] }}>
      {tone === 'danger' || tone === 'warning' ? alertIcon : null}
      <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{children}</div>
    </div>
  );
}

/** Something that didn't arrive: what failed and Try again. */
export function LoadFailedCard({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <HouseNote tone="danger" role="alert">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <span>{text}</span>
        <Press className="lt-press lt-out" onClick={onRetry} style={{ height: 32, borderRadius: 8, border: `1px solid ${TT.line}`, background: TT.surface, color: TT.ink, padding: '0 12px', fontSize: 13, fontWeight: 600 }}>
          Try again
        </Press>
      </div>
    </HouseNote>
  );
}

/** Loading, in a line with the house spinner. */
export function LoadingCard({ children }: { children: string }) {
  return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, color: TT.muted, padding: '14px 4px' }}>
      <span aria-hidden style={{ width: 14, height: 14, borderRadius: 999, border: `2px solid ${TT.line}`, borderTopColor: TT.ink, animation: 'ltspin 0.9s linear infinite', flexShrink: 0 }} />
      {children}
    </div>
  );
}

/** The chevron on a drop-down's box. */
export function Chevron({ size = 14 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" style={{ flex: 'none' }}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}
