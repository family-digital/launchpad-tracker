// The project's settings (docs/API.md, "The project's settings"): its name, whose plan
// it is and its dates, the holds, week 1, each deployment's to set, and the settings
// the Tracker's modules add (each module's `settings`, server/modules.js).
// Pure: the checks and the answer; the store keeps them. The modules are passed in by
// the calls (`modules`, the Tracker's): a module's own files may import this file.

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date written `YYYY-MM-DD`: not `2026-02-30`, which `Date` reads as March 2. */
export const isDate = (v) =>
  typeof v === 'string' && DATE_ONLY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const isMonday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay() === 1;

/** What a project is before anyone sets it (version 0). */
export const PROJECT_DEFAULTS = Object.freeze({
  name: 'The project',
  summary: '',
  client: '',
  planOwner: '',
  start: null,
  paceFrom: null,
  holds: [],
  targets: [],
});

export const PROJECT_LIMITS = Object.freeze({ holds: 10, targets: 12 });

/**
 * What the project calls things the pages name, where it calls them something else: a client (`client`, the role and
 * the people who read as one), and any word a module adds (`settings.words`). Each a word or a few, up to 30
 * characters, lower case as it reads mid-sentence; empty, or the setting left out, is today's word. A project that
 * sets none has no `words` at all, so its settings read as they always have.
 */
export const PROJECT_WORDS = Object.freeze(['client']);
const WORD_RE = /^[\p{L}][\p{L}\p{N} '’-]{0,29}$/u;
/** The words a project may set on a Tracker with `modules`: the plain Tracker's, then each module's. */
export const projectWordsOf = (modules = []) => [...PROJECT_WORDS, ...modules.flatMap((m) => m.settings?.words ?? [])];

/** The `words` a body sends (`known`, those it may set): `{ value }` (null for none set) or `{ error }`. */
function wordsOf(raw, known) {
  if (raw === undefined || raw === null) return { value: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return fail(`words is an object: { ${known.join(', ')} }, each a word or a few.`);
  const unknown = Object.keys(raw).find((k) => !known.includes(k));
  if (unknown) return fail(`${unknown} isn’t one of the words: ${known.length > 1 ? `${known.slice(0, -1).join(', ')} and ${known.at(-1)} are` : `${known[0]} is`}.`);
  const words = {};
  for (const key of known) {
    const value = raw[key] === undefined || raw[key] === null ? '' : trimmed(raw[key]);
    if (value === null || (value && !WORD_RE.test(value))) return fail(`words.${key} is a word or a few, letters first, up to 30 characters.`);
    words[key] = value;
  }
  return { value: known.some((k) => words[k]) ? words : null };
}

export const PROJECT_SAYS = Object.freeze({
  shape: 'Send the project’s settings as a JSON object.',
  noVersion: 'Say which version you changed (ifVersion), so a change made since isn’t overwritten.',
  stale: 'Someone changed the project’s settings since you opened them.',
  name: 'Give the project a name, up to 100 characters.',
  startMonday: 'Week 1 starts on a Monday: pick the Monday of the first week.',
});

const TEXTS = { summary: 300, client: 100, planOwner: 100 };

/** The text settings the modules add (`settings.texts`: a name to its most characters), in the modules' order. */
const addedTexts = (modules) => modules.flatMap((m) => Object.entries(m.settings?.texts ?? {}));
/**
 * The lists of dates the modules add (`settings.lists`: a name to `{ max, label }`, each row a date, a label and a short
 * one, as a target's, called `label` in what is refused), in the modules' order.
 */
const addedLists = (modules) => modules.flatMap((m) => Object.entries(m.settings?.lists ?? {}));

/**
 * What a project is before anyone sets it, on a Tracker with `modules`: after the project's own, each module's lists
 * empty, then its text settings empty.
 */
export const projectDefaultsOf = (modules = []) =>
  Object.freeze({
    ...PROJECT_DEFAULTS,
    ...Object.fromEntries(modules.flatMap((m) => [...Object.keys(m.settings?.lists ?? {}).map((key) => [key, []]), ...Object.keys(m.settings?.texts ?? {}).map((key) => [key, ''])])),
  });

const fail = (error) => ({ error });
const trimmed = (v) => (typeof v === 'string' ? v.trim() : null);

/** One list's rows (holds, targets or a module's list), at most `max`, checked and in date order. */
function datedList(name, raw, row, max = PROJECT_LIMITS[name]) {
  if (raw === undefined || raw === null) return { value: [] };
  if (!Array.isArray(raw) || raw.length > max) return fail(`${name} is a list of at most ${max}.`);
  const out = [];
  for (const [i, item] of raw.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return fail(`${name} ${i + 1} must be an object.`);
    const checked = row(item, i + 1);
    if (checked.error) return checked;
    out.push(checked.value);
  }
  return { value: out.sort((a, b) => (a.date ?? a.from).localeCompare(b.date ?? b.from)) };
}

const labelled = (name, { major = false } = {}) => (item, n) => {
  const unknown = Object.keys(item).find((k) => !['date', 'label', 'short', ...(major ? ['major'] : [])].includes(k));
  if (unknown) return fail(`${unknown} isn’t a field of ${name} ${n}.`);
  if (!isDate(item.date)) return fail(`${name} ${n}’s date must be a date, YYYY-MM-DD.`);
  const label = trimmed(item.label);
  if (!label || label.length > 100) return fail(`${name} ${n} needs a label, up to 100 characters.`);
  const short = trimmed(item.short) || label.slice(0, 30);
  if (short.length > 30) return fail(`${name} ${n}’s short label is at most 30 characters.`);
  if (major && item.major !== undefined && typeof item.major !== 'boolean') return fail(`${name} ${n}’s major must be true or false.`);
  return { value: { date: item.date, label, short, ...(major ? { major: item.major === true } : {}) } };
};

const hold = (item, n) => {
  const unknown = Object.keys(item).find((k) => !['from', 'to', 'label'].includes(k));
  if (unknown) return fail(`${unknown} isn’t a field of hold ${n}.`);
  if (!isDate(item.from) || !isDate(item.to)) return fail(`Hold ${n} needs from and to dates, YYYY-MM-DD.`);
  if (item.to < item.from) return fail(`Hold ${n} ends before it starts. Check the dates.`);
  const label = trimmed(item.label ?? '') ?? '';
  if (label.length > 100) return fail(`Hold ${n}’s label is at most 100 characters.`);
  return { value: { from: item.from, to: item.to, label } };
};

/**
 * The settings a `PUT /api/project` sends: `{ value: { settings, ifVersion } }`
 * or `{ error }` in words. Every field is checked; one not here is refused,
 * never ignored; one left out takes its default. `modules`: the Tracker's,
 * whose text settings are checked after the project's own.
 */
export function parseProjectSettings(body, modules = []) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(PROJECT_SAYS.shape);
  const known = new Set([...Object.keys(projectDefaultsOf(modules)), 'words', 'ifVersion', 'version', 'updatedAt', 'updatedBy']);
  const lists = addedLists(modules).map(([key, { max, label }]) => [key, labelled(label), max]);
  const unknown = Object.keys(body).find((k) => !known.has(k));
  if (unknown) return fail(`${unknown} isn’t one of the project’s settings.`);
  if (!Number.isInteger(body.ifVersion) || body.ifVersion < 0) return fail(PROJECT_SAYS.noVersion);

  const name = trimmed(body.name ?? PROJECT_DEFAULTS.name);
  if (!name || name.length > 100) return fail(PROJECT_SAYS.name);
  const settings = { name };
  for (const [key, max] of [...Object.entries(TEXTS), ...addedTexts(modules)]) {
    const value = body[key] === undefined || body[key] === null ? '' : trimmed(body[key]);
    if (value === null || value.length > max) return fail(`${key} is text, at most ${max} characters.`);
    settings[key] = value;
  }
  for (const key of ['start', 'paceFrom']) {
    const value = body[key] ?? null;
    if (value !== null && value !== '' && !isDate(value)) return fail(`${key} must be a date, YYYY-MM-DD.`);
    settings[key] = value || null;
  }
  if (settings.start && !isMonday(settings.start)) return fail(PROJECT_SAYS.startMonday);
  for (const [key, check, max] of [['holds', hold], ['targets', labelled('target', { major: true })], ...lists]) {
    const list = datedList(key, body[key], check, max);
    if (list.error) return list;
    settings[key] = list.value;
  }
  const words = wordsOf(body.words, projectWordsOf(modules));
  if (words.error) return words;
  if (words.value) settings.words = words.value;
  return { value: { settings, ifVersion: body.ifVersion } };
}

/**
 * The stored settings as the calls answer them: defaults under what was saved, so a setting added later reads as its
 * default; `modules`, the Tracker's, whose settings are among them.
 */
export const projectAnswer = (row, modules = []) => ({
  ...projectDefaultsOf(modules),
  ...(row?.settings ?? {}),
  version: row?.version ?? 0,
  updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
  updatedBy: row?.updated_by ?? null,
});
