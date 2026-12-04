import { useEffect, useRef, type KeyboardEvent } from 'react';

/** What the keyboard can stop on inside a panel. */
export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Tab kept inside a modal dialog (WCAG 2.4.3): from its last stop to its first, and Shift+Tab the other way, so the
 * keyboard cannot wander onto the page the dialog covers. The dialog's `onKeyDown`; Escape is the dialog's own.
 */
export function keepTabInside(event: KeyboardEvent, dialog: HTMLElement | null) {
  if (event.key !== 'Tab' || !dialog) return;
  const stops = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (!stops.length) return;
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/** Whether the focus fell out of the page (onto its body), as it does when the control that had it goes away. */
const focusDropped = () => !document.activeElement || document.activeElement === document.body;

/**
 * Focus follows a panel that opens in place (WCAG 2.4.3): into its first control as it opens, and back to what had
 * the focus before as it closes, or to `trigger`. Only a focus that fell out of the page is handed back: a person who
 * moved on to another control is left there.
 */
export function usePanelFocus<T extends HTMLElement = HTMLDivElement>(open: boolean) {
  const panel = useRef<T>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const before = useRef<Element | null>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    if (open) {
      before.current = document.activeElement;
      const el = panel.current;
      const first = el?.querySelector<HTMLElement>(FOCUSABLE);
      if (first) first.focus();
      else if (el) {
        el.tabIndex = -1;
        el.focus();
      }
    } else if (focusDropped()) {
      const back = before.current;
      if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus();
      else trigger.current?.focus();
    }
  }, [open]);
  return { panel, trigger };
}
