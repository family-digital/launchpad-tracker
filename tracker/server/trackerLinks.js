// Every Tracker you run, so the team moves between them as one product: every Tracker's header has a switcher. The
// list is one setting, `TRACKER_LINKS`, a JSON array. Pure: the list read and checked at start, and what staff are
// sent of it.
//
// The Trackers are apart so that no client sees another's: the list goes to staff alone (`trackers.read`,
// server/people.js), never to a client, a session, an agent or the collector.

/** At most this many Trackers in the list. */
export const TRACKER_LINKS_MAX = 100;
/** A Tracker's id in the list: a short name of its own, lower-case. */
export const ID_RE = /^[a-z][a-z0-9-]{0,39}$/;
/** Each entry's keys, exactly these. */
export const LINK_KEYS = Object.freeze(['id', 'name', 'url', 'client']);
/**
 * The id's first name, still read: an entry gives its id as `id` or as `contract`, never both, and is answered under
 * the name it gave, so a list written before keeps its answer as it was.
 */
export const FIRST_ID_KEY = 'contract';
/** The name an entry gives its id under: `contract` where it gives that, else `id`. */
const idKeyOf = (entry) => (Object.hasOwn(entry, FIRST_ID_KEY) && !Object.hasOwn(entry, 'id') ? FIRST_ID_KEY : 'id');
const NAME_MAX = 100;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
// Control characters, which no name of a Tracker holds.
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/**
 * Whether `text` is a Tracker's address as APP_URL gives it: an origin alone (`https://tracker.example.com`, no
 * path, query or trailing slash), over https, or over http on this machine alone (the browser flows' Trackers).
 */
export function isTrackerOrigin(text) {
  if (typeof text !== 'string') return false;
  let url;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.origin !== text) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
}

/** What is wrong with one entry (`at` its place, from 1), or none. */
function faultsOf(entry, at) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [`TRACKER_LINKS entry ${at} isn’t an object: {"id", "name", "url", "client"}.`];
  const key = idKeyOf(entry);
  const id = entry[key];
  const said = typeof id === 'string' && ID_RE.test(id) ? `${at} (${id})` : `${at}`;
  const faults = [];
  const extra = Object.keys(entry).filter((k) => !LINK_KEYS.includes(k) && k !== FIRST_ID_KEY);
  if (extra.length) faults.push(`TRACKER_LINKS entry ${said} has keys no Tracker reads (${extra.join(', ')}): give id, name, url and client alone.`);
  if (Object.hasOwn(entry, 'id') && Object.hasOwn(entry, FIRST_ID_KEY)) faults.push(`TRACKER_LINKS entry ${said} gives both id and ${FIRST_ID_KEY}, the id’s first name: give id alone.`);
  else if (typeof id !== 'string' || !ID_RE.test(id)) faults.push(`TRACKER_LINKS entry ${said}: ${key} must be the Tracker’s id, a short name of its own (lower-case letters, digits and dashes; website).`);
  if (typeof entry.name !== 'string' || !entry.name.trim() || entry.name.trim() !== entry.name || entry.name.length > NAME_MAX || CONTROL_RE.test(entry.name)) {
    faults.push(`TRACKER_LINKS entry ${said}: name must be what staff call the Tracker, 1 to ${NAME_MAX} characters, with no space at either end.`);
  }
  if (!isTrackerOrigin(entry.url)) faults.push(`TRACKER_LINKS entry ${said}: url must be the Tracker’s APP_URL, an https origin with no path or trailing slash (https://tracker.example.com).`);
  if (typeof entry.client !== 'boolean') faults.push(`TRACKER_LINKS entry ${said}: client must be true (a Tracker a client’s people read) or false.`);
  return faults;
}

/**
 * The list from `TRACKER_LINKS`'s text: `{ value: null }` when it is unset or empty (no list: the Tracker shows no
 * switcher and no front door), `{ value }` the entries in their order, frozen, or `{ errors }`, every fault named
 * (an entry by its place and id), so a bad list is a start-up error, never a list half-taken.
 */
export function parseTrackerLinks(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { value: null };
  let list;
  try {
    list = JSON.parse(raw);
  } catch {
    return { errors: ['TRACKER_LINKS isn’t JSON: give the text of trackers.json, an array of {"id", "name", "url", "client"}.'] };
  }
  if (!Array.isArray(list)) return { errors: ['TRACKER_LINKS must be a JSON array of {"id", "name", "url", "client"}, one for each Tracker.'] };
  if (list.length > TRACKER_LINKS_MAX) return { errors: [`TRACKER_LINKS holds ${list.length} Trackers: at most ${TRACKER_LINKS_MAX}.`] };
  const errors = list.flatMap((entry, i) => faultsOf(entry, i + 1));
  for (const [said, valueOf] of [['id', (entry) => entry[idKeyOf(entry)]], ['url', (entry) => entry.url]]) {
    const seen = new Set();
    for (const entry of list) {
      const v = entry && typeof entry === 'object' ? valueOf(entry) : undefined;
      if (typeof v !== 'string') continue;
      if (seen.has(v)) errors.push(`TRACKER_LINKS names the ${said} ${v} twice: each Tracker once.`);
      seen.add(v);
    }
  }
  if (errors.length) return { errors };
  return { value: Object.freeze(list.map((entry) => Object.freeze({ [idKeyOf(entry)]: entry[idKeyOf(entry)], name: entry.name, url: entry.url, client: entry.client }))) };
}

/** The list as staff are sent it: every Tracker in its order, this one (`appUrl`) marked `current`. */
export const trackersAnswer = (links, appUrl) => links.map((link) => ({ ...link, current: link.url === appUrl }));
