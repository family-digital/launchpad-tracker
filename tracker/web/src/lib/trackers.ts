import type { Me, TrackerLink } from '../api/types.ts';

/**
 * Every Tracker the team runs, as staff move between them (one product, many Trackers), pure: who is
 * shown the list, which entries the switcher and the company's front door show, and the one kind of link each opens.
 * The server sends the list to staff alone; the page asks the same ability again, so a list a page was somehow given
 * is still shown to no one else. The Trackers are apart so that no client sees another's.
 */

/** The list for the person signed in: `/api/me`'s `trackers` when they hold `trackers.read`, each with a link it can open; else none. */
/** A Tracker's id in the list, under whichever name the list gives it (`id`, or `contract`, its first). */
export const trackerIdOf = (t: TrackerLink): string => ('id' in t ? t.id : t.contract);

export function trackersOf(me: Me | undefined | null): TrackerLink[] {
  if (!me?.person?.abilities.includes('trackers.read') || !Array.isArray(me.trackers)) return [];
  return me.trackers.filter((t) => trackerHref(t.url) !== null);
}

/**
 * A Tracker's address as a link, when it is one: an origin over https, or over http on this machine (the browser
 * flows' Trackers); else null, and it is not shown. The server holds the list to the same at start.
 */
export function trackerHref(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  return (u.protocol === 'https:' || (u.protocol === 'http:' && local)) && !u.username && !u.password ? u.origin : null;
}

/** The switcher is shown when there is another Tracker to go to. */
export const switcherShown = (list: readonly TrackerLink[]) => list.some((t) => !t.current);

/** The front door's list: every other Tracker, in the list's order (the company's own is where the person already is). */
export const projectTrackers = (list: readonly TrackerLink[]) => list.filter((t) => !t.current);

/** A Tracker's address as people read it: its host (`website.tracker.example.com`). */
export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Whose people read a Tracker, in a word: a client's, or the team's alone. */
export const readerWords = (t: Pick<TrackerLink, 'client'>) => (t.client ? 'Client' : 'Internal');

/**
 * A light sign of each project's activity on the company's front door, from the company's own engineering data
 * (velocity by project, whose rows are keyed by the collector's project id): PRs merged over the last seven days,
 * matched by the Tracker's id, which is its project's id where the collector runs. A Tracker with no such project shows none.
 */
export function activityWords(id: string, rows: readonly { key: string; prsMerged: number }[] | undefined): string | null {
  const row = rows?.find((r) => r.key === id);
  if (!row) return null;
  return row.prsMerged === 0 ? 'No PRs merged in the last 7 days' : `${row.prsMerged} PR${row.prsMerged === 1 ? '' : 's'} merged in the last 7 days`;
}
