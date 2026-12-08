// The Tracker's rules. Pure: the fields
// each kind takes and how they are checked, the answers, the agent's run, the
// daily copy and the import's plan. `store.js` holds the one read and the one
// item writer; `routes.js` and `agentRoutes.js` the calls.
import { isDate } from '../project.js';

/** A web address a task may link to: http or https, no spaces, at most 2,000 characters. */
function isWebAddress(text) {
  if (text.length > 2000 || /\s/.test(text)) return false;
  try {
    const url = new URL(text);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '';
  } catch {
    return false;
  }
}

const ISO_TIME = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

/** An instant written as an ISO 8601 time with its zone (an offset or `Z`) on a real date: `{ value }` (a Date, or null for null) or `{ error }`. */
function optionalTime(value, error) {
  if (value === null) return { value: null };
  const text = typeof value === 'string' ? value.trim() : '';
  const day = ISO_TIME.exec(text)?.[1];
  const at = Date.parse(text);
  if (!day || !isDate(day) || Number.isNaN(at)) return { error };
  return { value: new Date(at) };
}

/** The kinds of item, as the calls name them (`/api/tracker/{kind}`): the plain Tracker's (a module may add its own, `itemsOf`). */
export const TRACKER_KINDS = ['goals', 'tasks', 'dates'];
export const TRACKER_TASK_STATUSES = ['todo', 'doing', 'qa', 'approved', 'done', 'decide'];
/** The work is finished: ready for QA, approved, or done. A task that waited on it waits no longer. */
export const TRACKER_BUILT_STATUSES = ['qa', 'approved', 'done'];
export const TRACKER_PART_STATUSES = ['todo', 'doing', 'done'];
export const TRACKER_PRIORITIES = ['high', 'low'];
/** A date is a milestone on the road, its date its `target` (a module may add kinds of date, `itemsOf`). */
export const TRACKER_DATE_KINDS = ['milestone'];
export const TRACKER_DATE_STATUSES = ['open', 'done', 'dropped', 'hit'];
export const TRACKER_RUN_MODES = ['daily', 'plan'];

/** Each kind's word in a sentence. */
const TRACKER_NOUN = { goals: 'goal', tasks: 'task', dates: 'date' };
/** The prefix a new item's id takes (`items`, the Tracker's: `itemsOf`): `t-…`, `m-…`, `g-…`. */
export const trackerIdPrefix = (kind, value = {}, items = PLAIN_ITEMS) => items.prefix(kind, value);

/** An id the agent or an import names (`t-ask-client`, `t-x-ui-12`): a letter, a dash, then lower-case letters, digits and dashes, at most 100 characters. */
export const TRACKER_ID_RE = /^[a-z]-[a-z0-9][a-z0-9-]{0,97}$/;
const WEEK_RE = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;

const textField = (max, required = false) => ({ type: 'text', max, required });
const DATE = { type: 'date' };
const ID = { type: 'id' };
const BOOL = { type: 'bool' };
const choice = (values, { required = false } = {}) => ({ type: 'choice', values, required });
/** How a field is checked, for a module's own fields (`itemsOf`): text of at most `max`, a date, an id, true or false, one of `values`. */
export const FIELD = Object.freeze({ text: textField, DATE, ID, BOOL, choice });
const whole = (min, max) => ({ type: 'int', min, max });
const NAMES = { type: 'names' };
const OBJECT = { type: 'object' };
/** A field's value when it has none: false, an empty list, an empty object, or null. */
const emptyOf = (type) => (type === 'bool' ? false : ['parts', 'ids', 'names'].includes(type) ? [] : type === 'object' ? {} : null);

/**
 * Every field each kind takes, by its name in the calls, with the column it is
 * stored in and how it is checked. What is not here is the server's:
 * `id`, `version`, `setBy`, who and when.
 */
export const TRACKER_FIELDS = Object.freeze({
  goals: {
    name: { ...textField(200, true), column: 'name' },
    means: { ...textField(4000), column: 'means' },
    from: { ...DATE, column: 'from_date' },
    to: { ...DATE, column: 'to_date' },
    color: { ...whole(1, 8), column: 'color' },
    order: { ...whole(0, 999), column: 'sort' },
    note: { ...textField(1000), column: 'note' },
    src: { ...textField(500), column: 'src' },
  },
  tasks: {
    title: { ...textField(300, true), column: 'title' },
    what: { ...textField(4000), column: 'what' },
    goal: { ...ID, column: 'goal_id' },
    owner: { ...ID, column: 'owner_id' },
    status: { ...choice(TRACKER_TASK_STATUSES, { required: true }), column: 'status' },
    week: { type: 'week', column: 'week' },
    start: { ...DATE, column: 'start_date' },
    end: { ...DATE, column: 'end_date' },
    priority: { ...choice(TRACKER_PRIORITIES), column: 'priority' },
    note: { ...textField(1000), column: 'note' },
    parts: { type: 'parts', column: 'parts' },
    waitsOn: { type: 'ids', column: 'waits_on' },
    src: { ...textField(500), column: 'src' },
    url: { type: 'url', column: 'url' },
    extra: { ...BOOL, column: 'extra' },
    risk: { ...whole(1, 3), column: 'risk' },
    doneOn: { ...DATE, column: 'done_on' },
    inPlanFrom: { ...DATE, column: 'in_plan_from' },
    // What a session works it from: the check that says it is finished, that check's last result
    // and its day, the capabilities the work needs, the session that has it, whether it is a
    // planning item, and whatever else its queue item carried. What it needs first is `waitsOn`.
    doneCheck: { ...textField(2000), column: 'done_check' },
    result: { ...textField(1000), column: 'result' },
    resultOn: { ...DATE, column: 'result_on' },
    capabilities: { ...NAMES, column: 'capabilities' },
    session: { ...textField(200), column: 'session' },
    planning: { ...BOOL, column: 'planning' },
    queue: { ...OBJECT, column: 'queue' },
  },
  dates: {
    kind: { ...choice(TRACKER_DATE_KINDS, { required: true }), column: 'kind' },
    title: { ...textField(300, true), column: 'title' },
    notes: { ...textField(4000), column: 'notes' },
    target: { ...DATE, column: 'target' },
    until: { ...DATE, column: 'until' },
    status: { ...choice(TRACKER_DATE_STATUSES, { required: true }), column: 'status' },
    hitOn: { ...DATE, column: 'hit_on' },
    goal: { ...ID, column: 'goal_id' },
    source: { ...textField(500), column: 'source' },
  },
});

/** What a new item of each kind starts as, where the call leaves a field out. */
const TRACKER_DEFAULTS = { goals: {}, tasks: { status: 'todo' }, dates: { status: 'open' } };

/** A session's calls, refused in words (docs/API.md, "A session's work"). */
export const TRACKER_WORK_SAYS = Object.freeze({
  notTodo: 'Only a task that is to do can be taken.',
  proposed: 'It’s proposed, not in the plan yet.',
  taken: (who) => `${who} has it.`,
  someoneHas: 'Someone is doing it already.',
  waits: (titles) => `It waits on: ${titles.join('; ')}.`,
  noCheck: 'It has no done check, so nothing says it is finished. Give it one first.',
  noResult: 'Say the result of its done check, in a line of up to 1,000 characters.',
  notFinished: 'A finished task is done, or ready for QA (`qa`) or approved when `status` says so.',
  because: 'Say why (because), in up to 1,000 characters.',
  noBecause: 'Say why (because), in up to 1,000 characters: a change like this is kept with its reason.',
  notStatus: `A task’s status is one of ${TRACKER_TASK_STATUSES.join(', ')}.`,
  noResultYet: 'It has no result, so nothing says it is finished. Say the result of its done check (result).',
  checkWhy: 'Say why its done check changes (because): a check is decided before the work, so changing it is kept with its reason.',
  badAs: 'X-Tracker-As names the agent working under this key: 1 to 60 letters, digits, spaces and punctuation, on one line.',
});

/**
 * Why, as a call says it (`because`): `{ value }`, the words trimmed, or null when none was sent
 * and none is `required`; `{ error }` otherwise. At most 1,000 characters, as a result.
 */
export function parseBecause(body, { required = false } = {}) {
  const raw = body?.because;
  if (raw === undefined || raw === null) return required ? { error: TRACKER_WORK_SAYS.noBecause } : { value: null };
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.length > 1000) return { error: required ? TRACKER_WORK_SAYS.noBecause : TRACKER_WORK_SAYS.because };
  return { value: text };
}

/** A printable ASCII name, 1 to 60 characters once trimmed: what `X-Tracker-As` may say. */
const AS_RE = /^[\x20-\x7e]{1,60}$/;

/**
 * The agent working under a shared key, as its call names it (`X-Tracker-As`): `{ value }`, the
 * name trimmed or null when the call names none, or `{ error }`. Only a call made with a key names
 * one (`viaKey`); a person signed in on the page is themself, and a name beside a cookie is not read.
 */
export function parseActingAs(header, { viaKey }) {
  if (!viaKey || header === undefined) return { value: null };
  const text = typeof header === 'string' ? header.trim() : '';
  return AS_RE.test(text) ? { value: text } : { error: TRACKER_WORK_SAYS.badAs };
}

/** A task's `session` as a taker holds it: its person's name, and the agent's beside it when the call named one. */
export const sessionOf = (name, as = null) => (as ? `${name} (${as})` : name);

/**
 * Whether the caller (`{ id, name, as }`) holds a task that is being done (`doing`): its session is
 * theirs. **Two callers on one key are told apart only when both name themselves**: a task taken
 * without a name is its person's, which every agent on that key may finish; and a caller that names
 * none is that person, who may finish what any of its named agents took.
 */
export function holdsTask(task, { id, name, as = null }) {
  if (task.status !== 'doing' || !task.session) return false;
  if (task.session === sessionOf(name, as)) return true;
  if (task.owner !== id) return false;
  return task.session === name || (!as && task.session.startsWith(`${name} (`) && task.session.endsWith(')'));
}

/** A finish's body: `{ result }`, a line, and `status` when it isn't done yet (`qa`, `approved`). */
export function parseTaskResult(body) {
  const result = typeof body?.result === 'string' ? body.result.trim() : '';
  if (!result || result.length > 1000) return { error: TRACKER_WORK_SAYS.noResult };
  const status = body.status === undefined ? 'done' : body.status;
  return TRACKER_BUILT_STATUSES.includes(status) ? { value: { result, status } } : { error: TRACKER_WORK_SAYS.notFinished };
}

/**
 * A status change's body (`POST /api/tracker/tasks/:id/status`): `{ status, because, result? }`.
 * `because` is required; `result`, when sent, is a line as a finish's is. `{ value: { status,
 * because, result } }` (result null when none was sent) or `{ error }`.
 */
export function parseStatusChange(body) {
  if (!TRACKER_TASK_STATUSES.includes(body?.status)) return { error: TRACKER_WORK_SAYS.notStatus };
  const because = parseBecause(body, { required: true });
  if (because.error) return because;
  if (body.result === undefined || body.result === null) return { value: { status: body.status, because: because.value, result: null } };
  const result = typeof body.result === 'string' ? body.result.trim() : '';
  if (!result || result.length > 1000) return { error: TRACKER_WORK_SAYS.noResult };
  return { value: { status: body.status, because: because.value, result } };
}

/**
 * The next task a session may take, from the Tracker's one read, or null: the first ready one in
 * the plan's order, which is its goal's place on the road, then its start, then when it was added.
 * A ready task someone gave the caller (`mine`, their id: its owner) comes before any other.
 */
export function nextReadyTask({ goals, tasks }, mine = null) {
  const place = new Map(goals.map((g, i) => [g.id, [g.order ?? 9999, i]]));
  const key = (t) => [...(place.get(t.goal) ?? [10000, 0]), t.start ?? '9999-12-31', t.createdAt ?? '', t.id];
  const before = (a, b) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  };
  const ready = tasks.filter((t) => t.ready).sort(before);
  return (mine && ready.find((t) => t.owner === mine)) || ready[0] || null;
}

/** What a change made different: each changed field as it was before, by the calls' names. */
export function changedFrom(current, fields) {
  return Object.fromEntries(Object.keys(fields).filter((name) => JSON.stringify(current[name] ?? null) !== JSON.stringify(fields[name] ?? null)).map((name) => [name, current[name] ?? null]));
}

/**
 * A kept change as the calls answer it: who (`by`, and `as`, the agent that call named under a
 * shared key), when, what each changed field was before, and why (`reason`, as the caller said it;
 * `overrode`, the refusals that reason got past). Null for each the change has none of.
 */
export const trackerChangeAnswer = (row) => ({
  version: row.version,
  at: new Date(row.changed_at).toISOString(),
  by: row.changed_by ?? null,
  byName: row.changed_by_name ?? null,
  as: row.acting_as ?? null,
  setBy: row.set_by,
  before: row.before,
  reason: row.reason ?? null,
  overrode: row.overrode ?? null,
});

/** A list in words, its last joined by `last`: "a, b or c". */
export const listedWith = (last) => (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}` : items.join(''));
const listedOr = listedWith('or');

/** The words that name the kinds (`items`, the Tracker's: `itemsOf`): what isn't one, and what names an item. */
export const kindSays = (items = PLAIN_ITEMS) => ({
  badKind: `That isn’t a kind of item the Tracker holds: ${listedOr(items.kinds)}.`,
  item: `Name the item: kind (${listedOr(items.kinds)}) and id.`,
  commentItem: `Name the item the comment is on: kind (${listedOr(items.kinds)}) and id.`,
});

export const TRACKER_SAYS = Object.freeze({
  badKind: `That isn’t a kind of item the Tracker holds: ${listedOr(TRACKER_KINDS)}.`,
  noTitle: 'Give it a name first.',
  endsFirst: 'It ends before it starts. Check the dates.',
  milestoneDate: 'A milestone needs its date: a target.',
  badId: 'An id is a letter, a dash, then lower-case letters, digits and dashes (t-ask-client), at most 100 characters.',
  noVersion: 'Say which version you changed (ifVersion), so a change made since isn’t overwritten.',
  stale: 'Someone changed this since you opened it.',
  gone: 'There’s no such item in the Tracker.',
  noGoal: 'That goal isn’t in the Tracker.',
  notTeam: 'An owner must be one of the team.',
  noWaitsOn: 'A task can only wait on another task in the Tracker.',
  waitsOnItself: 'A task can’t wait on itself.',
  alreadyThere: 'An item with that id is already in the Tracker.',
  removed: 'It’s removed already: restore it first.',
  notRemoved: 'It isn’t removed.',
  personSet: 'A person set this; the agent leaves it.',
  badNote: 'A note on a removal is at most 1,000 characters.',
});

const sayField = (noun, name, rule) => `${noun[0].toUpperCase()}${noun.slice(1)}'s ${name} ${rule}.`;

/** One field's value as stored, or `{ error }`, said of a `noun`. `null` or `''` clears it, unless it is required. */
function trackerValue(noun, name, spec, raw) {
  const empty = raw === null || raw === '';
  if (spec.type === 'text') {
    if (empty || (typeof raw === 'string' && raw.trim() === '')) return spec.required ? { error: name === 'title' || name === 'name' ? TRACKER_SAYS.noTitle : sayField(noun, name, 'can’t be blank') } : { value: null };
    if (typeof raw !== 'string') return { error: sayField(noun, name, 'must be text') };
    const text = raw.trim();
    return text.length > spec.max ? { error: sayField(noun, name, `is at most ${spec.max} characters`) } : { value: text };
  }
  if (spec.type === 'choice') {
    if (empty) return spec.required ? { error: sayField(noun, name, `must be one of ${spec.values.join(', ')}`) } : { value: null };
    return spec.values.includes(raw) ? { value: raw } : { error: sayField(noun, name, `must be one of ${spec.values.join(', ')}`) };
  }
  if (empty) return { value: emptyOf(spec.type) };
  switch (spec.type) {
    case 'date':
      return isDate(raw) ? { value: raw } : { error: sayField(noun, name, 'must be a date, YYYY-MM-DD') };
    case 'week':
      return typeof raw === 'string' && WEEK_RE.test(raw) ? { value: raw } : { error: sayField(noun, name, 'must be a week, YYYY-Www') };
    case 'id':
      return typeof raw === 'string' && raw.length <= 100 ? { value: raw } : { error: sayField(noun, name, 'must be an id') };
    case 'int':
      return Number.isInteger(raw) && raw >= spec.min && raw <= spec.max ? { value: raw } : { error: sayField(noun, name, `must be a whole number from ${spec.min} to ${spec.max}`) };
    case 'bool':
      return typeof raw === 'boolean' ? { value: raw } : { error: sayField(noun, name, 'must be true or false') };
    case 'url':
      return typeof raw === 'string' && isWebAddress(raw.trim()) ? { value: raw.trim() } : { error: sayField(noun, name, 'must be a web address (https://…)') };
    case 'ids': {
      // Older items held one id as a string: a list from now on.
      const ids = typeof raw === 'string' ? [raw] : raw;
      if (!Array.isArray(ids) || ids.length > 50 || !ids.every((id) => typeof id === 'string' && id !== '' && id.length <= 100)) {
        return { error: sayField(noun, name, 'must be a list of up to 50 task ids') };
      }
      return { value: [...new Set(ids)] };
    }
    case 'names': {
      if (!Array.isArray(raw) || raw.length > 20 || !raw.every((n) => typeof n === 'string' && n.trim() !== '' && n.length <= 100)) {
        return { error: sayField(noun, name, 'must be a list of up to 20 names') };
      }
      return { value: [...new Set(raw.map((n) => n.trim()))] };
    }
    case 'object': {
      if (typeof raw !== 'object' || Array.isArray(raw) || JSON.stringify(raw).length > 20000) {
        return { error: sayField(noun, name, 'must be an object of at most 20,000 characters') };
      }
      return { value: raw };
    }
    case 'parts': {
      if (!Array.isArray(raw) || raw.length > 50) return { error: sayField(noun, name, 'must be a list of up to 50 parts') };
      const parts = [];
      for (const part of raw) {
        const t = typeof part?.t === 'string' ? part.t.trim() : null;
        if (t === null || !TRACKER_PART_STATUSES.includes(part.s ?? 'todo') || t.length > 100) {
          return { error: sayField(noun, name, `must each be { t: up to 100 characters, s: ${TRACKER_PART_STATUSES.join(', ')} }`) };
        }
        if (t) parts.push({ t, s: part.s ?? 'todo' });
      }
      return { value: parts };
    }
    default:
      return { error: sayField(noun, name, 'isn’t known') };
  }
}

/**
 * An item's fields from a call's body: `{ value: { fields, proposed, id } }`
 * or `{ error }`, in words. **`creating`** fills what a new item starts as and
 * needs its title; otherwise only what was sent is changed. `id` is taken only
 * when `allowId` (the agent and an import name their own ids). A name the
 * kind doesn't have is refused, never ignored.
 */
export function parseTrackerItem(kind, body, { creating = false, allowId = false, items = PLAIN_ITEMS } = {}) {
  const fields = Object.hasOwn(items.fields, kind) ? items.fields[kind] : null;
  if (!fields) return { error: kindSays(items).badKind };
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Send the item as a JSON object.' };
  const noun = items.nouns[kind];
  const meta = new Set(['proposed', 'ifVersion', ...(allowId && creating ? ['id'] : [])]);
  const unknown = Object.keys(body).find((key) => !fields[key] && !meta.has(key));
  if (unknown) return { error: `${unknown} isn’t a field of a ${noun}.` };
  const out = {};
  for (const [name, spec] of Object.entries(fields)) {
    const raw = body[name] === undefined && creating ? items.defaults[kind][name] : body[name];
    if (raw === undefined) {
      if (creating && spec.required) return { error: spec.type === 'text' ? TRACKER_SAYS.noTitle : sayField(noun, name, `must be one of ${spec.values.join(', ')}`) };
      continue;
    }
    const parsed = trackerValue(noun, name, spec, raw);
    if (parsed.error) return parsed;
    out[name] = parsed.value;
  }
  if (body.proposed !== undefined && typeof body.proposed !== 'boolean') return { error: 'proposed must be true or false.' };
  if (body.id !== undefined && meta.has('id') && !(typeof body.id === 'string' && TRACKER_ID_RE.test(body.id))) return { error: TRACKER_SAYS.badId };
  return { value: { fields: out, ...(body.proposed === undefined ? {} : { proposed: body.proposed }), ...(meta.has('id') && body.id ? { id: body.id } : {}) } };
}

/**
 * Why an item as it would be after a change can't be, or null: the
 * checks across fields, on the whole item (`item`, by the calls' names). Its
 * links (a goal, an owner, the tasks it waits on) are the writer's to check
 * against the tables.
 */
export function trackerItemRefusal(kind, item, items = PLAIN_ITEMS) {
  if (kind === 'tasks' && item.start && item.end && item.end < item.start) return TRACKER_SAYS.endsFirst;
  if (kind === 'goals' && item.from && item.to && item.to < item.from) return TRACKER_SAYS.endsFirst;
  if (kind === 'dates' && item.kind === 'milestone') {
    const refused = items.milestone(item);
    if (refused) return refused;
  }
  if (kind === 'tasks' && item.id && (item.waitsOn ?? []).includes(item.id)) return TRACKER_SAYS.waitsOnItself;
  return null;
}

/** Why a milestone can't be, or null: it needs its date (`target`), and an `until` not before it. */
const plainMilestone = (item) => {
  if (!item.target) return TRACKER_SAYS.milestoneDate;
  if (item.until && item.until < item.target) return TRACKER_SAYS.endsFirst;
  return null;
};

/** Which version a change was made from (`ifVersion`), or `{ error }`: every change to an item names one. */
export const parseIfVersion = (body) =>
  Number.isInteger(body?.ifVersion) && body.ifVersion >= 1 ? { value: body.ifVersion } : { error: TRACKER_SAYS.noVersion };

/** A removal's note: optional, at most 1,000 characters. `{ value }` (null for none) or `{ error }`. */
export function parseRemovalNote(body) {
  const note = body?.note;
  if (note === undefined || note === null || note === '') return { value: null };
  return typeof note === 'string' && note.trim().length <= 1000 ? { value: note.trim() || null } : { error: TRACKER_SAYS.badNote };
}

const isoOrNull = (v) => (v ? new Date(v).toISOString() : null);

/**
 * The tasks, each saying whether it is `ready` for a session to take: todo, in the plan (not
 * proposed, not removed), with a done check, and waiting on no task that is still open. A task
 * with no done check is not ready: nothing would say it is finished, so a session that took it
 * could never finish it. A task it waited on that was removed no longer holds it. Worked out here
 * on every read, never stored: a stored "ready" goes stale the moment a task it needs is reopened.
 */
export function withReady(tasks) {
  const open = new Set(tasks.filter((t) => !TRACKER_BUILT_STATUSES.includes(t.status) && !t.removed).map((t) => t.id));
  return tasks.map((t) => ({ ...t, ready: t.status === 'todo' && !t.removed && !t.proposed && Boolean(t.doneCheck) && !t.waitsOn.some((id) => open.has(id)) }));
}

/**
 * A stored row (`to_jsonb` of the kind's table) as the calls answer it: the
 * fields' names, dates `YYYY-MM-DD`, times ISO, `null` for none, `removed`
 * and who set it. Never anything not in `TRACKER_FIELDS` but the item's own facts.
 */
export function trackerItemAnswer(kind, row, items = PLAIN_ITEMS) {
  const out = { id: row.id };
  for (const [name, spec] of Object.entries(items.fields[kind])) {
    const v = row[spec.column];
    out[name] = spec.type === 'bool' ? v === true : v ?? emptyOf(spec.type);
  }
  if (kind === 'tasks') out.assignedBy = row.assigned_by ?? null;
  return {
    ...out,
    version: row.version,
    setBy: row.set_by,
    proposed: row.proposed === true,
    removed: row.removed_at != null,
    removedAt: isoOrNull(row.removed_at),
    removedBy: row.removed_by ?? null,
    removedNote: row.removed_note ?? null,
    createdAt: isoOrNull(row.created_at),
    createdBy: row.created_by ?? null,
    updatedAt: isoOrNull(row.updated_at),
    updatedBy: row.updated_by ?? null,
  };
}

// ---- engineering's queue (a client does not see the engineering queue) ----

/**
 * Whether a task is an item of engineering's queue: it came from a queue (its `queue` names the
 * queue item's `id`, as `launchpad-tracker push` writes it, in text that isn't blank), or it is a
 * planning item (`planning`). A done check alone marks nothing: a plan's deliverables carry one
 * too: a queue item is one that came from a queue, not one with a done check.
 * **The one test**: every read that leaves the queue out (a caller without `queue.read`,
 * people.js) asks this and nothing else.
 */
export const isQueueItem = (task) => (typeof task?.queue?.id === 'string' && task.queue.id.trim() !== '') || task?.planning === true;

/**
 * What a read without `queue.read` leaves out, from every task as the calls answer them (removed
 * and proposed ones too): `{ tasks, goals }`, two Sets of ids. The tasks are the queue's items; the
 * goals, each one that a queue item names and no other task does, which would show empty. A goal
 * with no task at all is left as it is: it is empty for everyone.
 */
export function queueHidden(tasks) {
  const hidden = new Set(tasks.filter(isQueueItem).map((t) => t.id));
  const shown = new Set(tasks.filter((t) => t.goal && !hidden.has(t.id)).map((t) => t.goal));
  return { tasks: hidden, goals: new Set(tasks.filter((t) => t.goal && hidden.has(t.id) && !shown.has(t.goal)).map((t) => t.goal)) };
}

/** Whether the item `kind` `id` is one `hidden` (`queueHidden`'s) leaves out: a task or a goal; an item of any other kind never. */
export const isHidden = (hidden, kind, id) => (kind === 'tasks' ? hidden.tasks.has(id) : kind === 'goals' ? hidden.goals.has(id) : false);

/** A closed week's summary (an object, `parseTrackerRun`'s) naming no task `hidden` leaves out among its targets done and open. */
const weekWithout = (summary, hidden) =>
  Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, ['done', 'open'].includes(k) && Array.isArray(v) ? v.filter((id) => !hidden.tasks.has(id)) : v]));

/**
 * The one read (`getTracker`'s answer) as a caller without `queue.read` reads it: no task `hidden`
 * takes and no goal; a visible task's `waitsOn` naming none of them; a date on a hidden goal kept,
 * without the goal; the agent's latest run matching no pull request to one (`since`) and pointing
 * at none (`scope`); each closed week's targets done and open naming none. Everything else, and the
 * read itself, as it was; who is named is the store's to work out.
 */
export function withoutQueue(tracker, hidden) {
  const task = (id) => hidden.tasks.has(id);
  // A run's `since` and `scope` are lists of objects (`parseTrackerRun`'s).
  const run = tracker.run && {
    ...tracker.run,
    since: tracker.run.since.filter((s) => !task(s.task)),
    scope: tracker.run.scope.filter((s) => !task(s.item) && !hidden.goals.has(s.item)),
  };
  return {
    ...tracker,
    goals: tracker.goals.filter((g) => !hidden.goals.has(g.id)),
    tasks: tracker.tasks.filter((t) => !task(t.id)).map((t) => ({ ...t, waitsOn: t.waitsOn.filter((id) => !task(id)) })),
    dates: tracker.dates.map((d) => (d.goal && hidden.goals.has(d.goal) ? { ...d, goal: null } : d)),
    run,
    weeks: tracker.weeks.map((w) => ({ ...w, summary: weekWithout(w.summary, hidden) })),
  };
}

/** An item's changes (`trackerChangeAnswer`'s) as a caller without `queue.read` reads them: no `before` naming a task it waited on, or a goal, that `hidden` takes. */
export const changesWithout = (changes, hidden) =>
  changes.map((c) => {
    const before = { ...c.before };
    if (Array.isArray(before.waitsOn)) before.waitsOn = before.waitsOn.filter((id) => !hidden.tasks.has(id));
    if (typeof before.goal === 'string' && hidden.goals.has(before.goal)) before.goal = null;
    return { ...c, before };
  });

/** A comment as the calls answer it. */
export const trackerCommentAnswer = (row) => ({
  id: row.id,
  kind: row.item_kind,
  itemId: row.item_id,
  author: row.author_id ?? null,
  body: row.body,
  resolved: row.resolved_at != null,
  resolvedAt: isoOrNull(row.resolved_at),
  resolvedBy: row.resolved_by ?? null,
  removed: row.removed_at != null,
  createdAt: isoOrNull(row.created_at),
  updatedAt: isoOrNull(row.updated_at),
  version: row.version,
});

/** A comment's body: 1 to 2,000 characters. */
export const TRACKER_COMMENT_MAX = 2000;
export const TRACKER_COMMENT_SAYS = Object.freeze({
  body: `A comment is 1 to ${TRACKER_COMMENT_MAX} characters.`,
  item: kindSays({ kinds: TRACKER_KINDS }).commentItem,
  notYours: 'Only its author can change or remove a comment.',
  gone: 'There’s no such comment.',
  resolved: 'resolved must be true or false.',
});

/** A new comment's item and words (on an item of a kind `items` holds): `{ value: { kind, itemId, body } }` or `{ error }`. */
export function parseTrackerComment(body, items = PLAIN_ITEMS) {
  if (!items.kinds.includes(body?.kind) || typeof body?.id !== 'string' || body.id === '' || body.id.length > 100) return { error: kindSays(items).commentItem };
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (!text || text.length > TRACKER_COMMENT_MAX) return { error: TRACKER_COMMENT_SAYS.body };
  return { value: { kind: body.kind, itemId: body.id, body: text } };
}

/** A change to a comment: its words (its author's alone) and whether it is resolved (anyone's). `{ value }` or `{ error }`. */
export function parseTrackerCommentChange(body) {
  const value = {};
  if (body?.body !== undefined) {
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    if (!text || text.length > TRACKER_COMMENT_MAX) return { error: TRACKER_COMMENT_SAYS.body };
    value.body = text;
  }
  if (body?.resolved !== undefined) {
    if (typeof body.resolved !== 'boolean') return { error: TRACKER_COMMENT_SAYS.resolved };
    value.resolved = body.resolved;
  }
  return Object.keys(value).length ? { value } : { error: 'Send the comment’s new words (body) or whether it is resolved.' };
}

/**
 * `entries` (`[key, value]` pairs) with each of `added` (`{ after, entry }`) placed right after the entry whose key is
 * its `after` (one added after another added one comes after that one), in their order; one whose `after` is none of
 * them at the end.
 */
export function placeAfter(entries, added) {
  const out = [];
  const placed = new Set();
  const put = (entry) => {
    out.push(entry);
    for (const a of added) {
      if (placed.has(a) || a.after !== entry[0]) continue;
      placed.add(a);
      put(a.entry);
    }
  };
  for (const entry of entries) put(entry);
  for (const a of added) {
    if (placed.has(a)) continue;
    placed.add(a);
    put(a.entry);
  }
  return out;
}

/**
 * The fields the Tracker's modules add to an agent's run (each module's `run.fields`, server/modules.js), in the
 * modules' order. `modules` is the Tracker's (`MODULES`), passed in by the calls: a module's own files may import
 * this file, so it never imports them.
 */
export const runFieldsOf = (modules = []) => modules.flatMap((m) => m.run?.fields ?? []);

/** A run field's value as the calls answer it: a time, or a list (none set: empty). */
const runFieldAnswer = (field, value) => (field.type === 'time' ? isoOrNull(value) : (value ?? []));

/**
 * The agent's run as the calls answer it: when, which mode, its
 * note, what it read and found, and what the modules add (`modules`), each after the field it names.
 */
export const trackerRunAnswer = (row, modules = []) =>
  row &&
  Object.fromEntries(
    placeAfter(
      [
        ['id', row.id],
        ['ranAt', isoOrNull(row.ran_at)],
        ['mode', row.mode],
        ['note', row.note ?? null],
        ['since', row.since ?? []],
        ['unplanned', row.unplanned ?? []],
        ['scope', row.scope ?? []],
        ['readNotes', row.read_notes ?? []],
        ['planned', row.planned ?? {}],
        ['weekKey', row.week_key ?? null],
        ['weekSummary', row.week_summary ?? null],
        ['lastPrCheck', isoOrNull(row.last_pr_check)],
      ],
      runFieldsOf(modules).map((f) => ({ after: f.after, entry: [f.name, runFieldAnswer(f, row[f.column])] })),
    ),
  );

// ---- the Tracker's agent ------------------------------------------

/**
 * The calls whose JSON body may be bigger than express's 100 KB (7.107,
 * 7.108): the Tracker's import (a whole Tracker export) and the agent's calls
 * (a run with all it found). `server.js`'s parser leaves them alone and each
 * parses its own, at `LARGE_JSON_LIMIT`.
 */
export const LARGE_JSON_PATHS = Object.freeze(['/api/tracker/import', '/api/agent/']);
export const LARGE_JSON_LIMIT = '5mb';
export const takesLargeJson = (path) => typeof path === 'string' && LARGE_JSON_PATHS.some((p) => path === p || (p.endsWith('/') && path.startsWith(p)));

/** What every key starts with, so one is recognised for what it is wherever it turns up. */
export const TRACKER_KEY_PREFIX = 'pmt_';
/** A key as the agent sends it: `Authorization: Bearer pmt_` and 64 hex characters (32 random bytes). */
const TRACKER_KEY_RE = /^Bearer (pmt_[0-9a-f]{64})$/;
/** The key in a request's `Authorization`, or null. A session's token never looks like one, nor one like it. */
export const trackerKeyOf = (authorization) => TRACKER_KEY_RE.exec(authorization ?? '')?.[1] ?? null;

export const TRACKER_AGENT_SAYS = Object.freeze({
  refused: 'The Tracker’s agent key is missing, wrong or revoked. An admin makes a new one in the Tracker.',
  noKey: 'There’s no live agent key.',
});

/** The live key as the Tracker's panel shows it: never the key, only its last 4 characters. */
export const trackerKeyAnswer = (row, names = {}) =>
  row && {
    last4: row.last4,
    createdBy: row.created_by ? { id: row.created_by, name: names[row.created_by] ?? null } : null,
    createdAt: isoOrNull(row.created_at),
    lastUsedAt: isoOrNull(row.last_used_at),
  };

const listOf = (v, max) => Array.isArray(v) && v.length <= max && v.every((x) => x && typeof x === 'object' && !Array.isArray(x));

/**
 * One run of the agent, as it reports it (`POST /api/tracker/agent/runs`):
 * when (`ranAt`, now when left out) and in which mode; its note; what it read
 * and found (`since`, `unplanned`, `scope`: lists of objects; `readNotes`, file
 * names; `planned`, a week to the summary it planned from); on a Monday the
 * closed week (`weekKey` and `weekSummary`); when it last checked pull
 * requests; and the fields the modules add (`modules`): a time, checked with
 * the run's own, or a list of objects (left out or null: none set), checked
 * after the run's own lists. `{ value }` (the columns) or `{ error }`.
 */
export function parseTrackerRun(body, modules = []) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Send the run as a JSON object.' };
  const added = runFieldsOf(modules);
  const known = ['ranAt', 'mode', 'note', 'since', 'unplanned', 'scope', 'readNotes', 'planned', 'weekKey', 'weekSummary', 'lastPrCheck', ...added.map((f) => f.name)];
  const unknown = Object.keys(body).find((k) => !known.includes(k));
  if (unknown) return { error: `${unknown} isn’t a field of a run.` };
  if (!TRACKER_RUN_MODES.includes(body.mode)) return { error: `A run's mode must be one of ${TRACKER_RUN_MODES.join(', ')}.` };
  const times = {};
  for (const key of ['ranAt', 'lastPrCheck', ...added.filter((f) => f.type === 'time').map((f) => f.name)]) {
    const time = optionalTime(body[key] ?? null, `A run's ${key} must be a time, ISO 8601, with its zone.`);
    if (time.error) return time;
    times[key] = time.value;
  }
  if (body.note !== undefined && body.note !== null && (typeof body.note !== 'string' || body.note.length > 4000)) return { error: 'A run’s note is text, at most 4,000 characters.' };
  for (const key of ['since', 'unplanned', 'scope']) {
    if (body[key] !== undefined && !listOf(body[key], 500)) return { error: `A run's ${key} must be a list of up to 500 objects.` };
  }
  for (const f of added.filter((a) => a.type === 'objects')) {
    if (body[f.name] !== undefined && body[f.name] !== null && !listOf(body[f.name], f.max)) return { error: f.error ?? `A run's ${f.name} must be a list of up to ${f.max} objects.` };
  }
  if (body.readNotes !== undefined && !(Array.isArray(body.readNotes) && body.readNotes.length <= 500 && body.readNotes.every((n) => typeof n === 'string' && n.length <= 300))) {
    return { error: 'A run’s readNotes must be a list of up to 500 file names.' };
  }
  if (body.planned !== undefined && !(body.planned && typeof body.planned === 'object' && !Array.isArray(body.planned) && Object.entries(body.planned).every(([k, v]) => WEEK_RE.test(k) && typeof v === 'string' && v.length <= 300))) {
    return { error: 'A run’s planned must say, for each week (YYYY-Www), the summary it was planned from.' };
  }
  const week = body.weekKey ?? null;
  if (week !== null && !WEEK_RE.test(week)) return { error: 'A run’s weekKey must be a week, YYYY-Www.' };
  const summary = body.weekSummary ?? null;
  if ((summary === null) !== (week === null) || (summary !== null && (typeof summary !== 'object' || Array.isArray(summary)))) {
    return { error: 'A closed week is a weekKey and its weekSummary (an object) together.' };
  }
  return {
    value: {
      ran_at: times.ranAt ?? new Date(),
      mode: body.mode,
      note: body.note ?? null,
      since: JSON.stringify(body.since ?? []),
      unplanned: JSON.stringify(body.unplanned ?? []),
      scope: JSON.stringify(body.scope ?? []),
      read_notes: body.readNotes ?? [],
      planned: JSON.stringify(body.planned ?? {}),
      week_key: week,
      week_summary: summary === null ? null : JSON.stringify(summary),
      last_pr_check: times.lastPrCheck,
      ...Object.fromEntries(added.map((f) => [f.column, f.type === 'time' ? times[f.name] : body[f.name] == null ? null : JSON.stringify(body[f.name])])),
    },
  };
}

const exported = (item, data) => ({ id: item.id, version: item.version, updatedAt: item.updatedAt, data });

// ---- the items: the plain Tracker's, and what modules add --------

/** A value an export's document left blank (`''`, or not there): null. */
export const blankToNull = (v) => (v === '' || v === undefined ? null : v);
/** An export document's `data`, the fields `names` alone, each blank one null: what an import reads of it. */
export const pickFields = (data, names) => Object.fromEntries(names.filter((n) => data[n] !== undefined).map((n) => [n, blankToNull(data[n])]));

/**
 * The items the plain Tracker holds (`itemsOf` adds the modules'): its `kinds`; each one's `fields`, what a new one
 * starts as (`defaults`) and its word (`nouns`); the prefix of a new item's id (`prefix`); why a milestone can't be
 * (`milestone`); where an item is on the page, as the MCP tools link it (`link`: a path, or '' for the page); each
 * kind's table and order, beyond the store's own (`tables`, `orders`); the export's collections of
 * items (`collections`, in order: each `{ name, kind, of, out, in }`, which items of the kind it holds, an item's
 * `data` from it without its id and version, and the fields an export document's `data` gives, given the items
 * these are); and how the agent's
 * surface and the MCP tools name them (`said`).
 */
const PLAIN_ITEMS = Object.freeze({
  kinds: TRACKER_KINDS,
  fields: TRACKER_FIELDS,
  defaults: TRACKER_DEFAULTS,
  nouns: TRACKER_NOUN,
  prefix: (kind) => ({ goals: 'g', tasks: 't', dates: 'm' })[kind],
  milestone: plainMilestone,
  link: (kind, item) => (kind === 'tasks' ? `/?task=${encodeURIComponent(item.id)}` : kind === 'goals' ? `/?goal=${encodeURIComponent(item.id)}` : ''),
  tables: {},
  orders: {},
  collections: [
    { name: 'goals', kind: 'goals', in: (data, items) => pickFields(data, Object.keys(items.fields.goals)) },
    {
      name: 'tasks',
      kind: 'tasks',
      in: (data, items) => {
        const fields = pickFields(data, Object.keys(items.fields.tasks));
        return { ...fields, status: fields.status ?? 'todo', waitsOn: data.waitsOn === undefined ? [] : data.waitsOn };
      },
    },
    {
      name: 'milestones',
      kind: 'dates',
      of: (d) => d.kind === 'milestone',
      // A milestone's `date` is its target; a free-text `when` is kept in its notes, so nothing is lost.
      out: ({ kind, target, ...rest }) => ({ ...rest, date: target, kind: 'target' }),
      in: (data) => ({
        kind: 'milestone',
        ...pickFields(data, ['title', 'until', 'status', 'hitOn', 'goal']),
        target: blankToNull(data.date),
        notes: [blankToNull(data.notes), blankToNull(data.when) && `When: ${data.when}`].filter(Boolean).join(' ') || null,
        source: blankToNull(data.src ?? data.source),
      }),
    },
  ],
  said: {
    kinds: 'goals, tasks or dates (a milestone on the road)',
    holds: 'goals, tasks and dates (milestones)',
    kind: 'goals, tasks or dates (milestones)',
    items: 'goals, tasks and dates',
  },
});

/**
 * The items a Tracker with `modules` holds: the plain Tracker's, then what each module's `items` makes of them (a
 * function of the items so far: server/modules.js).
 */
export const itemsOf = (modules = []) => modules.reduce((items, m) => (m.items ? Object.freeze(m.items(items)) : items), PLAIN_ITEMS);

/**
 * The daily copy (`GET /api/agent/export`), in the Tracker's export shape,
 * the one an import takes (kept in git as a dated `tracker/YYYY-MM-DD.json`, say): `takenAt`, `mode`, and
 * `collections`, each a list of `{ id, version, updatedAt, data }`. The items
 * go to their collections (`itemsOf`'s: a milestone's `date` its target); the
 * latest run is `meta/agent`; each closed week a
 * `weeks` entry; the team `people`. A run field a module gives a collection of
 * its own (`modules`, its `collection`) is that collection, by the field's
 * name, one entry to each of its objects, and is left out of `meta/agent`.
 * Owners and everyone named are this Tracker's person ids, the `people` collection's keys.
 */
export function trackerExport(tracker, takenAt, modules = []) {
  const strip = ({ id, version, ...rest }) => rest;
  const items = itemsOf(modules);
  const own = runFieldsOf(modules).filter((f) => f.collection);
  const meta = tracker.run && Object.fromEntries(Object.entries(tracker.run).filter(([key]) => key !== 'id' && !own.some((f) => f.name === key)));
  return {
    takenAt,
    mode: tracker.run?.mode ?? 'daily',
    collections: Object.fromEntries(
      placeAfter(
        [
          ...items.collections.map((c) => [c.name, tracker[c.kind].filter(c.of ?? (() => true)).map((x) => exported(x, (c.out ?? ((d) => d))(strip(x))))]),
          ['people', tracker.team.map((p, i) => ({ id: p.id, version: 1, updatedAt: null, data: { name: p.name, order: i + 1 } }))],
          ['weeks', tracker.weeks.map((w) => ({ id: w.week, version: 1, updatedAt: w.writtenAt, data: { ...w.summary, writtenAt: w.writtenAt } }))],
          ['meta', tracker.run ? [{ id: 'agent', version: 1, updatedAt: tracker.run.ranAt, data: meta }] : []],
        ],
        own.map((f) => ({ after: f.collection.after, entry: [f.name, (tracker.run?.[f.name] ?? []).map((x) => ({ id: f.collection.id(x), version: 1, updatedAt: null, data: x }))] })),
      ),
    ),
  };
}

// ---- the Tracker's import of an export ----------------------------

/** The collections an export may hold besides the items': the closed weeks, the agent's run, the team. */
const OTHER_COLLECTIONS = ['weeks', 'meta', 'people'];
/** Every collection an export may hold: the items' (`itemsOf`), then the others, with those of the modules' run fields (`collection`) where each says. */
const collectionsOf = (modules = []) =>
  placeAfter(
    [...itemsOf(modules).collections.map((c) => c.name), ...OTHER_COLLECTIONS].map((name) => [name]),
    runFieldsOf(modules).filter((f) => f.collection).map((f) => ({ after: f.collection.after, entry: [f.name] })),
  ).map(([name]) => name);
/** What an export is, said when one isn't (`modules`, the Tracker's: their collections are named too). */
export const trackerImportShape = (modules = []) => `Send a Tracker export: { takenAt, mode, collections: { ${collectionsOf(modules).join(', ')} } }, each a list of { id, version, updatedAt, data }.`;

export const TRACKER_IMPORT_SAYS = Object.freeze({
  shape: trackerImportShape(),
  people: 'people maps the export’s people keys to this Tracker’s people, by id: { "ari": "<person id>", … }.',
  replace: 'replace must be true or false.',
  notEmpty: 'The Tracker holds data already. Send replace: true to replace all of it with this export.',
  noUser: (key) => `people.${key} names no one in this Tracker.`,
});


const docsOf = (collections, name) => {
  const docs = collections[name] ?? [];
  return Array.isArray(docs) && docs.every((d) => d && typeof d.id === 'string' && d.data && typeof d.data === 'object') ? docs : null;
};

/**
 * Tasks in an order where each comes after the tasks it waits on (so each
 * link is to one written already), and the waits that can't be kept: on a
 * task not in the export, or closing a loop.
 */
function waitsInOrder(tasks) {
  const ids = new Set(tasks.map((t) => t.id));
  const dropped = [];
  const ordered = [];
  const state = new Map();
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const visit = (task) => {
    state.set(task.id, 'visiting');
    const kept = [];
    for (const wait of task.fields.waitsOn) {
      if (!ids.has(wait) || wait === task.id || state.get(wait) === 'visiting') {
        dropped.push({ kind: 'tasks', id: task.id, field: 'waitsOn', value: wait, why: ids.has(wait) ? 'closes a loop' : 'no such task in the export' });
        continue;
      }
      if (!state.has(wait)) visit(byId.get(wait));
      kept.push(wait);
    }
    task.fields.waitsOn = kept;
    state.set(task.id, 'done');
    ordered.push(task);
  };
  for (const task of tasks) if (!state.has(task.id)) visit(task);
  return { ordered, dropped };
}

/**
 * What a Tracker export becomes, worked out before anything is
 * written: `{ value: { items, runs, leftEmpty } }` or `{ error }`. `users` is
 * everyone the people map names, by id, with whether each may own a task (`team`).
 * - **The items' collections** (`itemsOf`'s: goals, tasks, milestones) go across, each by
 *   its own id, through `parseTrackerItem`'s checks; milestones are `dates` of
 *   kind `milestone`. Each keeps `removed`, `setBy`, `proposed`, its version,
 *   its dates and who made and changed it.
 * - **Who**: a people key through `people`, or an account id that a people entry
 *   names as its `uid`, through that entry's key; anyone unknown is no one.
 * - **What can't link is left empty and listed** (`leftEmpty`): an owner whose
 *   key isn't mapped or isn't the team's, a goal not in the export, a wait
 *   on a task not in it.
 * - **`meta/agent` and `weeks`** become runs: the agent's latest, and one
 *   `plan` run per closed week. A run field a module adds (`modules`) is read
 *   back from its own collection where it has one, else from `meta/agent`.
 */
export function planTrackerImport(body, users, modules = []) {
  const collections = body?.collections;
  if (!collections || typeof collections !== 'object' || Array.isArray(collections)) return { error: trackerImportShape(modules) };
  const docs = {};
  for (const name of collectionsOf(modules)) {
    docs[name] = docsOf(collections, name);
    if (!docs[name]) return { error: trackerImportShape(modules) };
  }
  const takenAt = typeof body.takenAt === 'string' && !Number.isNaN(Date.parse(body.takenAt)) ? body.takenAt : new Date().toISOString();
  const keyOfUid = new Map(docs.people.filter((p) => p.data.uid).map((p) => [p.data.uid, p.id]));
  const userOfKey = (key) => (typeof body.people?.[key] === 'string' && users.has(body.people[key]) ? body.people[key] : null);
  const whoOf = (x) => (typeof x !== 'string' || x === '' ? null : userOfKey(body.people?.[x] !== undefined ? x : keyOfUid.get(x)));

  const leftEmpty = [];
  const goalIds = new Set(docs.goals.map((g) => g.id));
  const spec = itemsOf(modules);
  const items = Object.fromEntries(spec.kinds.map((kind) => [kind, []]));
  for (const { name: collection, kind, in: fieldsOf } of spec.collections) {
    for (const doc of docs[collection]) {
      if (!TRACKER_ID_RE.test(doc.id)) return { error: `${collection} ${doc.id}: ${TRACKER_SAYS.badId}` };
      const raw = fieldsOf(doc.data, spec);
      if (raw.goal && !goalIds.has(raw.goal)) {
        leftEmpty.push({ kind, id: doc.id, field: 'goal', value: raw.goal, why: 'no such goal in the export' });
        raw.goal = null;
      }
      if (kind === 'tasks' && raw.owner) {
        const owner = userOfKey(raw.owner);
        if (!owner || !users.get(owner).team) leftEmpty.push({ kind, id: doc.id, field: 'owner', value: raw.owner, why: owner ? 'not one of the team' : 'not in the people map' });
        raw.owner = owner && users.get(owner).team ? owner : null;
      }
      const parsed = parseTrackerItem(kind, raw, { creating: true, items: spec });
      if (parsed.error) return { error: `${collection} ${doc.id}: ${parsed.error}` };
      const refused = trackerItemRefusal(kind, { ...parsed.value.fields, id: doc.id }, spec);
      if (refused) return { error: `${collection} ${doc.id}: ${refused}` };
      const d = doc.data;
      const changedAt = d.updatedAt ?? doc.updatedAt ?? takenAt;
      items[kind].push({
        id: doc.id,
        fields: parsed.value.fields,
        proposed: d.proposed === true,
        meta: {
          created_at: d.createdAt ?? changedAt,
          created_by: whoOf(d.createdBy),
          updated_at: changedAt,
          updated_by: whoOf(d.updatedBy),
          set_by: d.setBy === 'agent' ? 'agent' : 'person',
          version: Number.isInteger(doc.version) && doc.version >= 1 ? doc.version : 1,
          removed_at: d.removed === true ? d.removedAt ?? changedAt : null,
          removed_by: d.removed === true ? whoOf(d.removedBy) : null,
          ...(kind === 'tasks' ? { assigned_by: parsed.value.fields.owner ? whoOf(d.assignedBy) : null } : {}),
        },
      });
    }
  }
  const { ordered, dropped } = waitsInOrder(items.tasks);
  items.tasks = ordered;
  leftEmpty.push(...dropped);

  const runs = [];
  const agent = docs.meta.find((m) => m.id === 'agent')?.data;
  if (agent) {
    const asked = parseTrackerRun({
      mode: TRACKER_RUN_MODES.includes(agent.mode) ? agent.mode : 'daily',
      ranAt: agent.ranAt ?? takenAt,
      note: agent.note ?? null,
      since: agent.since ?? [],
      unplanned: agent.unplanned ?? [],
      scope: agent.scope ?? [],
      readNotes: agent.readNotes ?? [],
      planned: agent.planned ?? {},
      lastPrCheck: agent.lastPrCheck ?? null,
      ...Object.fromEntries(runFieldsOf(modules).map((f) => [f.name, f.collection ? docs[f.name].map((d) => d.data) : (agent[f.name] ?? null)])),
    }, modules);
    if (asked.error) return { error: `meta agent: ${asked.error}` };
    runs.push(asked.value);
  }
  for (const week of docs.weeks) {
    const asked = parseTrackerRun({ mode: 'plan', ranAt: week.data.writtenAt ?? week.updatedAt ?? takenAt, weekKey: week.id, weekSummary: week.data }, modules);
    if (asked.error) return { error: `weeks ${week.id}: ${asked.error}` };
    runs.push(asked.value);
  }
  return { value: { items, runs, leftEmpty } };
}

/** The import's people map and whether it replaces what is there: `{ value: { people, replace } }` or `{ error }`. */
export function parseTrackerImportOptions(body) {
  const people = body?.people ?? {};
  if (typeof people !== 'object' || Array.isArray(people) || Object.keys(people).length > 50 || !Object.values(people).every((id) => typeof id === 'string' && id !== '' && id.length <= 200)) {
    return { error: TRACKER_IMPORT_SAYS.people };
  }
  if (body?.replace !== undefined && typeof body.replace !== 'boolean') return { error: TRACKER_IMPORT_SAYS.replace };
  return { value: { people, replace: body?.replace === true } };
}
