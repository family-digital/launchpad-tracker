import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref, type RefObject } from 'react';

import { INK } from '../tracker/theme.ts';
import { usePanelFocus } from './focus.ts';
import { Chevron, GREY, Press } from './house.tsx';

/** One choice in a `SelectField`: what is stored and what is said. */
export type SelectOption<T> = { value: T; label: string };

/**
 * Closes a pop-over on a press outside `own`, on Escape, and when the keyboard's focus moves outside it
 * (WCAG 2.1.1, 2.4.7): left open, it would cover the control the focus went on to.
 */
function usePopDismiss(open: boolean, close: () => void, own: RefObject<HTMLElement | null>) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const outside = (target: EventTarget | null) => !own.current?.contains(target as Node | null);
    const press = (e: PointerEvent) => {
      if (outside(e.target)) latest.current();
    };
    const focus = (e: FocusEvent) => {
      if (outside(e.target)) latest.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        latest.current();
      }
    };
    const box = own.current;
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('focusin', focus);
    box?.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('focusin', focus);
      box?.removeEventListener('keydown', key);
    };
  }, [open, own]);
}

/** A pop-over: a dialog named `label`, taking the focus as it opens. */
function PopCard({ label, panel, children, style }: { label: string; panel?: Ref<HTMLDivElement>; children: ReactNode; style?: CSSProperties }) {
  return (
    <div ref={panel} role="dialog" aria-label={label} data-pop="1" style={{ position: 'absolute', zIndex: 30, background: '#fff', border: '1px solid #E6EAF0', borderRadius: 10, boxShadow: '0 12px 32px rgba(20,41,58,0.16)', padding: 6, display: 'flex', flexDirection: 'column', ...style }}>
      {children}
    </div>
  );
}

/** One choice in a pop-over, a radio: a `<button>`, so Space and Enter both choose. */
function MenuRow({ label, ticked, onPick }: { label: string; ticked: boolean; onPick: () => void }) {
  return (
    <Press role="radio" aria-checked={ticked} className="lt-press lt-quiet" onClick={onPick} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 7, background: ticked ? '#F4F6FA' : 'transparent' }}>
      <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, color: GREY.text }}>{label}</div>
      <div aria-hidden style={{ fontSize: 13, fontWeight: 700, color: INK }}>{ticked ? '✓' : ''}</div>
    </Press>
  );
}

/**
 * The app's own drop-down, drawn as a form field, never the browser's `<select>`: a box saying the choice opens a
 * pop-over under it of choices, the chosen one ticked. A pick closes it and hands the focus back to the box;
 * Escape, a press outside and Tab out close it too. `disabled` shows the choice and opens nothing (a reader's view).
 */
export function SelectField<T extends string | number | null>({ name, label, value, options, onChange, house = false, disabled = false }: {
  /** What the box is for, said with its choice ("Owner: Dana Lund"), and the pop-over's name. */
  name: string;
  /** The words over the box; left out where a group already names it. */
  label?: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  /** The house style's field: 44 high, its label 14/600. Left out, the smaller 36px field. */
  house?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const own = useRef<HTMLDivElement>(null);
  usePopDismiss(open, () => setOpen(false), own);
  const { panel, trigger } = usePanelFocus<HTMLDivElement>(open);
  const chosen = options.find((o) => o.value === value);
  const said = chosen?.label ?? 'Choose';
  const box: CSSProperties = house
    ? { height: 44, borderRadius: 8, border: `1px solid ${open ? INK : GREY.border}`, padding: '0 12px', gap: 10, fontSize: 15 }
    : { height: 36, borderRadius: 7, border: `1px solid ${open ? INK : GREY.line}`, padding: '0 10px', gap: 6, fontSize: 13 };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: house ? 6 : 4, minWidth: 0 }}>
      {label ? <span style={house ? { fontSize: 14, fontWeight: 600, color: GREY.text } : { fontSize: 11, fontWeight: 700, color: GREY.soft }}>{label}</span> : null}
      <div ref={own} style={{ position: 'relative', minWidth: 0 }}>
        <Press
          ref={trigger}
          className="lt-press lt-line"
          aria-label={`${name}: ${said}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen(!open)}
          style={{ ...box, width: '100%', boxSizing: 'border-box', background: disabled ? GREY.ground : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: GREY.text, textAlign: 'left', opacity: 1 }}>
          <span style={{ flex: house ? 1 : undefined, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: chosen ? undefined : GREY.soft }}>{said}</span>
          {disabled ? null : house ? <Chevron /> : <span aria-hidden style={{ color: GREY.fainter, fontSize: 11 }}>▾</span>}
        </Press>
        {open ? (
          <PopCard label={name} panel={panel} style={{ top: 'calc(100% + 4px)', left: 0, minWidth: '100%', width: 'max-content', maxWidth: 320, maxHeight: 280, overflow: 'auto' }}>
            {options.map((o) => (
              <MenuRow key={String(o.value)} label={o.label} ticked={o.value === value} onPick={() => { onChange(o.value); setOpen(false); }} />
            ))}
          </PopCard>
        ) : null}
      </div>
    </div>
  );
}
