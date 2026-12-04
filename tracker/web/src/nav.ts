import { useSyncExternalStore } from 'react';

/**
 * The pages' addresses, by the browser's own history: the path and query now,
 * followed as they change (`useLocation`), and a way to another one
 * (`navigate`). The Tracker has five pages and no nesting, so no router.
 */
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener('popstate', changed);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('popstate', changed);
  };
}

const snapshot = () => `${window.location.pathname}${window.location.search}`;

/** Goes to a path on the Tracker (`/week`, `/?task=t-1`), adding to the history unless `replace`. */
export function navigate(href: string, { replace = false }: { replace?: boolean } = {}) {
  if (href === snapshot()) return;
  if (replace) window.history.replaceState(null, '', href);
  else window.history.pushState(null, '', href);
  changed();
}

/** The path and the query now, kept current. */
export function useLocation(): { path: string; search: URLSearchParams } {
  const at = useSyncExternalStore(subscribe, snapshot, () => '/');
  const url = new URL(at, 'http://x');
  return { path: url.pathname, search: url.searchParams };
}
