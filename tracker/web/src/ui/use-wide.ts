import { useSyncExternalStore } from 'react';

const subscribe = (change: () => void) => {
  window.addEventListener('resize', change);
  return () => window.removeEventListener('resize', change);
};

/** Whether the window is at least `breakpoint` pixels wide, following it as it changes. */
export function useWide(breakpoint = 1024) {
  return useSyncExternalStore(subscribe, () => window.innerWidth >= breakpoint, () => false);
}

/** Below this width the pages take their phone layout. */
export const PHONE_BELOW = 640;

/**
 * Whether the window is a phone's: narrower than `PHONE_BELOW`. Every part that lays itself out differently on a phone
 * asks this and picks its inline styles by it (fields one per row, a table's rows as cards, the header's presses under
 * Menu); nothing else changes, so the desktop layout is what it was.
 */
export function usePhone() {
  return !useWide(PHONE_BELOW);
}
