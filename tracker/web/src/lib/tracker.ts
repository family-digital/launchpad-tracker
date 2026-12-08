/**
 * The Tracker's rules. What is stored is the server's; everything the page works out is
 * here, never stored: the project's weeks, each item's state ("Behind target"
 * past the plan's date, "Missed" past a date a module holds it to), what needs attention,
 * the pace and where done is heading, a task's chain, its flags.
 *
 * **The project's calendar is its settings** (`calendarOf`): week 1, the holds
 * that aren't plan weeks, the plan's dates and the lists of dates a module adds, and whose plan
 * and which client the words name. Pure, so the rules are tested without a
 * browser (`tracker.test.ts`); the pages are `tracker/*.tsx`.
 *
 * **A module adds its part of the rules** (`RulesPart`, its `rules` in `src/modules`): the pages hand the parts of
 * the modules shown to `calendarOf`, and every rule reads them from the calendar. With none, the rules are the plan's.
 */
import type { ProjectSettings, TrackerData, TrackerDate, TrackerGoal, TrackerItem, TrackerKind, TrackerTask } from '../api/types.ts';
import { DAY_MS, MONTHS, MONTHS_LONG, WEEKDAYS, addDays, daysBetween, isDay, longDay, mondayOf, shortDay, utc } from './dates.ts';
import { plural } from './format.ts';
import type { AddedList } from './project-settings.ts';
import { wordsOf } from './words.ts';

/* ---- the project's calendar ----------------------------------------------------------- */

/** What a project's settings are before anyone saves them (`version: 0`), as the server answers. */
export const DEFAULT_SETTINGS: ProjectSettings = Object.freeze({
  name: 'The project',
  summary: '',
  client: '',
  planOwner: '',
  start: null,
  paceFrom: null,
  holds: [],
  targets: [],
  version: 0,
  updatedAt: null,
  updatedBy: null,
});

export type Hold = { from: string; to: string; label: string };
export type PlanDate = { date: string; label: string; short: string; major: boolean };
/** A date of a list a module adds: its day, its name and its short name. */
export type ListDate = { date: string; label: string; short: string };

/**
 * A module's part of the rules (its `rules`, `src/modules`): pure, each part optional, handed to `calendarOf` for the
 * modules shown.
 *
 * - `lists`: lists of the project's dates it adds (its settings' `lists`). The calendar holds each in date order,
 *   after the plan's dates; the charts reach the last of them, and draw them dashed, below the plan's.
 * - `course`: where done is heading once past the plan's last date, against its own dates. Returns a sentence, or
 *   null to leave it to the plan's words.
 * - `band`: its part of the band (`BandPart`).
 * - `kinds`: the kinds of item it adds, each a collection of the Tracker's answer (`TrackerData`).
 * - `days`: the days its fields on the plan's items name, read with theirs where week 1 isn't set.
 * - `missed`: a task past a date the module holds it to (`Miss`), or null.
 * - `flags`: a task's flags of its own, before the plan's (`Flag.road`: drawn on the road too).
 * - `apart`: a task set apart from the plan, its bar drawn dashed on the road.
 * - `origin`: what a task's source says of it, a sentence, where no pull request matches it; or null.
 * - `milestone`: milestones of its own (`MilestonePart`).
 * - `attention`: what needs attention of its own, after the goals' (`goals`) and after the milestones' (`milestones`).
 * - `quiet`: its words where nothing needs attention, after "behind the plan's targets" (`attention`), and before
 *   "behind or gone quiet" where there are no alerts (`alerts`).
 * - `proposals`: what the agent proposed of its own, still waiting on a person, after the plan's.
 * - `proposal`: what a proposal says and its flags, for one of its own; null for the plan's.
 * - `kindLabel`: an item's kind in words, for one of its own; null for the plan's.
 * - `removed`: its removed items, with the plan's in Removed.
 * - `groupings`: ways the scope breaks apart of its own (`Grouping`), after the plan's but the month.
 * - `search`: the words of a task's of its own a search reads, and what the search box names them (`searchWords`).
 * - `mark`: a short mark of its own beside an item's title (`Chip`), or null.
 * - `owed`: a kind of thing owed of its own in Scope's By when (`OwedPart`).
 */
export type RulesPart = {
  lists?: readonly AddedList[];
  course?: (cal: Calendar, likely: number) => string | null;
  band?: BandPart;
  kinds?: readonly string[];
  days?: (data: Pick<TrackerData, 'goals' | 'tasks' | 'dates'>) => readonly (string | null | undefined)[];
  missed?: (m: Model, t: TrackerTask) => Miss | null;
  flags?: (m: Model, t: TrackerTask) => Flag[];
  apart?: (t: TrackerTask) => boolean;
  origin?: (t: TrackerTask) => string | null;
  milestone?: MilestonePart;
  attention?: { goals?: (m: Model) => Attention[]; milestones?: (m: Model) => Attention[] };
  quiet?: { attention?: (m: Model) => string; alerts?: string };
  proposals?: (m: Model) => Proposal[];
  proposal?: (m: Model, p: Proposal) => { say: string; flags: Flag[] } | null;
  kindLabel?: (kind: string, item?: { kind?: string }) => string | null;
  removed?: (all: TrackerData) => Removed[];
  groupings?: readonly Grouping[];
  search?: (m: Model, t: TrackerTask) => readonly (string | null | undefined)[];
  searchWords?: string;
  mark?: (kind: 'tasks' | 'dates', item: TrackerTask | TrackerDate) => string | null;
  owed?: OwedPart;
};

/** A task past a date a module holds it to: why it needs a call, its flag, and why its goal is missed. */
export type Miss = { why: string; flag: string; goal: string };

/**
 * Milestones a module owns (`owns`): dated by its own field where the plan's target is empty (`day`), drawn outlined
 * on the road and first among the labels, "Missed" once past, and named in its words: what needs attention calls
 * one `kind` with `why`, the road says `aria` in its label and `title` before its name.
 */
export type MilestonePart = {
  owns: (x: TrackerDate) => boolean;
  day: (x: TrackerDate) => string | null;
  words: { kind: string; why: string; aria: string; title: string };
};

/**
 * The project's calendar, as every rule reads it (`calendarOf`): week 1's
 * Monday, the holds (and the Mondays they take out of the plan's weeks), the
 * plan's dates and each list of dates a module adds, in date order, the last day the charts
 * reach, the words the page names the plan and the client with, and the modules' parts of the rules (`parts`).
 */
export type Calendar = {
  name: string;
  start: string;
  paceFrom: string;
  holds: Hold[];
  holdWeeks: string[];
  targets: PlanDate[];
  lists: { list: AddedList; dates: ListDate[] }[];
  end: string;
  words: {
    /** "Sam’s plan", or "the plan". */
    plan: string;
    /** "Sam’s", or "the plan’s": before dates, targets, a target. */
    owners: string;
    /** "Sam", or "the plan": a target's owner in a legend. */
    owner: string;
    /** "Northwind", or "the client" (the project's word for one). */
    client: string;
  };
  parts: readonly RulesPart[];
};

const byDate = <X extends { date: string }>(xs: readonly X[]) => xs.filter((x) => isDay(x.date)).slice().sort((p, q) => p.date.localeCompare(q.date));

/** Every day the items name: goals' spans, tasks' dates, dates' targets and ends, and the days a module's fields name (`RulesPart.days`). */
function itemDays(data: Pick<TrackerData, 'goals' | 'tasks' | 'dates'> | null | undefined, parts: readonly RulesPart[]): string[] {
  if (!data) return [];
  const days: (string | null | undefined)[] = [];
  for (const g of data.goals) days.push(g.from, g.to);
  for (const t of data.tasks) days.push(t.start, t.end);
  for (const d of data.dates) days.push(d.target, d.until);
  for (const p of parts) days.push(...(p.days?.(data) ?? []));
  return days.filter(isDay);
}

/**
 * The calendar of a project's settings on `today`. With no `start`, week 1 is
 * the Monday of the earliest day an item names, or this week's; with no
 * `paceFrom`, the pace counts from week 1. A week is a hold week when its
 * Monday falls in a hold. The charts reach the latest of the plan's dates and
 * the modules' (`parts`), or, with none, the latest day an item names and four weeks
 * from today, whichever is later.
 */
export function calendarOf(
  settings: ProjectSettings | null | undefined,
  data: Pick<TrackerData, 'goals' | 'tasks' | 'dates'> | null | undefined,
  today: string,
  parts: readonly RulesPart[] = [],
): Calendar {
  const s = settings ?? DEFAULT_SETTINGS;
  const days = itemDays(data, parts);
  const start = mondayOf(isDay(s.start) ? s.start : [...days, today].sort()[0]);
  const holds = (s.holds ?? []).filter((h) => isDay(h.from) && isDay(h.to) && h.from <= h.to).slice().sort((p, q) => p.from.localeCompare(q.from));
  const mondays = new Set<string>();
  for (const h of holds) {
    let mon = mondayOf(h.from);
    if (mon < h.from) mon = addDays(mon, 7);
    for (; mon <= h.to; mon = addDays(mon, 7)) mondays.add(mon);
  }
  const targets = byDate(s.targets ?? []).map((t) => ({ ...t, major: t.major === true }));
  const all = s as unknown as Readonly<Record<string, unknown>>;
  const lists = parts.flatMap((p) => p.lists ?? []).map((list) => ({ list, dates: byDate(Array.isArray(all[list.key]) ? (all[list.key] as ListDate[]) : []) }));
  const planned = [...targets.map((t) => t.date), ...lists.flatMap((l) => l.dates.map((c) => c.date))].sort();
  const end = planned.at(-1) ?? [addDays(today, 28), ...days].sort().at(-1) ?? today;
  const owner = (s.planOwner ?? '').trim();
  const client = (s.client ?? '').trim();
  return {
    name: (s.name ?? '').trim() || DEFAULT_SETTINGS.name,
    start,
    paceFrom: isDay(s.paceFrom) ? s.paceFrom : start,
    holds,
    holdWeeks: [...mondays].sort(),
    targets,
    lists,
    end,
    words: {
      plan: owner ? `${owner}’s plan` : 'the plan',
      owners: owner ? `${owner}’s` : 'the plan’s',
      owner: owner || 'the plan',
      client: client || `the ${wordsOf(s).client}`,
    },
    parts,
  };
}

/** A day's place on a timeline, in milliseconds; NaN for none. */
export const T = (day: string | null | undefined) => (day ? utc(day) : NaN);
/** A timeline's place back to its day. */
export const dayAt = (t: number) => new Date(t).toISOString().slice(0, 10);
export const DAY = DAY_MS;
/** "Nov 19", or "" for none. */
export const fmt = (day: string | null | undefined) => (day ? shortDay(day.slice(0, 10)) : '');
/** "Thu Nov 19". */
export const fmtW = (day: string) => `${WEEKDAYS[new Date(T(day)).getUTCDay()]} ${shortDay(day)}`;
/** A timeline's moment as "Nov 19", or "" for none. */
export const fmtT = (t: number | null) => (t !== null && Number.isFinite(t) ? fmt(dayAt(t)) : '');
/** Whole days from `today` to `day`: negative once it has passed. */
export const daysFrom = (day: string, today: string) => daysBetween(today, day.slice(0, 10));

/** The hold a day falls in, or null. */
export const holdOf = (cal: Calendar, day: string) => cal.holds.find((h) => day >= h.from && day <= h.to) ?? null;
/** A hold's name: its label, or "Hold". */
export const holdName = (h: Hold) => h.label.trim() || 'Hold';

/** A day's ISO week, "2026-W47". */
export function weekKey(day: string): string {
  const t = T(day);
  const wd = (new Date(t).getUTCDay() + 6) % 7;
  const thu = t + (3 - wd) * DAY;
  const y = new Date(thu).getUTCFullYear();
  const jan4 = Date.UTC(y, 0, 4);
  const jan4Mon = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY;
  return `${y}-W${String(1 + Math.round((thu - jan4Mon - 3 * DAY) / (7 * DAY))).padStart(2, '0')}`;
}

/** The Monday an ISO week starts on. */
export function weekMonday(key: string): string {
  const [y, w] = key.split('-W').map(Number);
  return addDays(mondayOf(dayAt(Date.UTC(y, 0, 4))), (w - 1) * 7);
}

/** The project's own week number (week 1 from `start`, hold weeks not counted), or null for a hold week. */
export function projWeek(cal: Calendar, key: string): number | null {
  const mon = weekMonday(key);
  if (cal.holdWeeks.includes(mon)) return null;
  const raw = 1 + Math.round(daysBetween(cal.start, mon) / 7);
  return raw - cal.holdWeeks.filter((w) => w >= cal.start && w < mon).length;
}

/** "Week 5", a hold's name, "Before week 1", or "" for none. */
export function weekName(cal: Calendar, key: string | null | undefined): string {
  if (!key) return '';
  const n = projWeek(cal, key);
  if (n === null) {
    const h = holdOf(cal, weekMonday(key));
    return h ? holdName(h) : 'Hold';
  }
  return n < 1 ? 'Before week 1' : `Week ${n}`;
}

/** A span of working days on from a moment, skipping every hold it would run into. */
export function addWork(cal: Calendar, from: number, days: number): number {
  let t = from + days * DAY;
  for (const h of cal.holds) {
    const hs = T(h.from);
    const he = T(h.to) + DAY;
    if (from >= hs && from < he) t += he - from;
    else if (from < hs && t >= hs) t += he - hs;
  }
  return t;
}

/* ---- the model: what the page reads, worked out once per answer ----------------------- */

export const STATUS: Readonly<Record<TrackerTask['status'], string>> = { todo: 'Not started', doing: 'In progress', qa: 'Ready for QA', approved: 'Approved', done: 'Done', decide: 'Needs a decision' };
/** The states in the order work passes through them, a decision last: a legend's order. */
export const STATUS_ORDER = ['todo', 'doing', 'qa', 'approved', 'done', 'decide'] as const satisfies readonly TrackerTask['status'][];

/** Every state a pill says, its tone and its words. */
export type PillState = 'done' | 'ontrack' | 'atrisk' | 'missed' | 'behind' | 'notasks' | 'dropped' | 'open' | 'hit' | 'late' | 'decide' | 'asked' | 'received';
export type Tone = 'good' | 'info' | 'warn' | 'bad' | 'mute';
export const STATE_PILL: Readonly<Record<PillState, readonly [Tone, string]>> = {
  done: ['good', 'Done'], ontrack: ['info', 'On track'], atrisk: ['warn', 'At risk'], missed: ['bad', 'Missed'], behind: ['warn', 'Behind target'],
  notasks: ['mute', 'No tasks yet'], dropped: ['mute', 'Dropped'], open: ['info', 'Open'], hit: ['good', 'Hit'],
  late: ['bad', 'Late'], decide: ['warn', 'Needs a decision'], asked: ['info', 'Asked'], received: ['good', 'Received'],
};
/** A task's status as a pill's tone. */
export const statusTone = (s: TrackerTask['status']): Tone => (s === 'done' || s === 'approved' ? 'good' : s === 'decide' ? 'warn' : s === 'doing' || s === 'qa' ? 'info' : 'mute');

/** Not proposed and not removed: what counts. */
export const live = <X extends { proposed: boolean; removed: boolean }>(xs: readonly X[]) => xs.filter((x) => !x.proposed && !x.removed);

export type Model = {
  today: string;
  thisWeek: string;
  cal: Calendar;
  goals: TrackerGoal[];
  tasks: TrackerTask[];
  milestones: TrackerDate[];
  all: TrackerData;
  goalById: Map<string, TrackerGoal>;
  taskById: Map<string, TrackerTask>;
  people: { id: string; name: string }[];
  name: (id: string | null | undefined) => string;
};

/** The goals in their order: `order`, then their start. */
const goalSort = (p: TrackerGoal, q: TrackerGoal) => (p.order ?? 99) - (q.order ?? 99) || (p.from || '9').localeCompare(q.from || '9');

/** The model of one read (`GET /api/tracker`) on `today` (the device's day), in the project's calendar. */
export function modelOf(all: TrackerData, today: string, cal: Calendar): Model {
  // Each kind a module adds that this Tracker's answer doesn't hold is read as empty.
  const held = cal.parts.flatMap((p) => p.kinds ?? []).filter((k) => !Array.isArray((all as unknown as Record<string, unknown>)[k]));
  return {
    today,
    thisWeek: weekKey(today),
    cal,
    goals: live(all.goals).sort(goalSort),
    tasks: live(all.tasks),
    milestones: live(all.dates.filter((d) => d.kind === 'milestone')),
    all: held.length ? ({ ...all, ...Object.fromEntries(held.map((k) => [k, []])) } as TrackerData) : all,
    goalById: new Map(all.goals.map((g) => [g.id, g])),
    taskById: new Map(all.tasks.map((t) => [t.id, t])),
    people: all.team,
    name: (id) => (id ? all.names[id] ?? 'Someone no longer here' : ''),
  };
}

/** A person's colour, by their place on the team (1–5, the same each time); 0 for no one. */
export const personSlot = (m: Model, id: string | null | undefined) => {
  const i = id ? m.people.findIndex((p) => p.id === id) : -1;
  return i < 0 ? 0 : (i % 5) + 1;
};
/** One's initial, for the round, filled chips. */
export const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase();

/* ---- states -------------------------------------------------------------------------------- */

/** Past a date a module holds it to (`RulesPart.missed`): what is said of it, or null. */
export function missOf(m: Model, t: TrackerTask): Miss | null {
  for (const p of m.cal.parts) {
    const miss = p.missed?.(m, t);
    if (miss) return miss;
  }
  return null;
}
/** Past a date a module holds it to. */
export const taskMissed = (m: Model, t: TrackerTask) => missOf(m, t) !== null;
/** Past its own end, the plan's date for it. */
export const taskBehind = (m: Model, t: TrackerTask) => t.status !== 'done' && Boolean(t.end) && daysFrom(t.end!, m.today) < 0;

export const tasksOf = (m: Model, goalId: string) => m.tasks.filter((t) => t.goal === goalId);

export function goalState(m: Model, g: TrackerGoal): PillState {
  const ts = tasksOf(m, g.id);
  if (!ts.length) return 'notasks';
  const open = ts.filter((t) => t.status !== 'done');
  if (!open.length) return 'done';
  if (open.some((t) => taskMissed(m, t))) return 'missed';
  if ((g.to && daysFrom(g.to, m.today) < 0) || open.some((t) => taskBehind(m, t))) return 'behind';
  if (g.to && daysFrom(g.to, m.today) <= 7 && open.some((t) => t.status === 'todo' || !t.owner || t.status === 'decide')) return 'atrisk';
  if (open.some((t) => t.status === 'decide')) return 'atrisk';
  return 'ontrack';
}

/** Whether a module sets a task apart from the plan (`RulesPart.apart`). */
export const isApart = (cal: Pick<Calendar, 'parts'>, t: TrackerTask) => cal.parts.some((p) => p.apart?.(t) === true);
/** What a module says of a task from its source (`RulesPart.origin`), or null. */
export const originOf = (cal: Pick<Calendar, 'parts'>, t: TrackerTask) => cal.parts.map((p) => p.origin?.(t)).find(Boolean) ?? null;

/** The module that owns a milestone (`RulesPart.milestone`), or null for the plan's own. */
export const msPartOf = (cal: Pick<Calendar, 'parts'>, x: TrackerDate): MilestonePart | null => cal.parts.map((p) => p.milestone).find((ms) => ms?.owns(x)) ?? null;
/** A milestone's day: its target (the plan's), else the day a module gives it. */
export const msDate = (cal: Pick<Calendar, 'parts'>, x: TrackerDate) => x.target ?? cal.parts.map((p) => p.milestone?.day(x)).find(Boolean) ?? '';

export function msState(m: Model, x: TrackerDate): PillState {
  if (x.status === 'hit') return 'hit';
  const end = x.until || msDate(m.cal, x);
  if (end && daysFrom(end, m.today) < 0) return msPartOf(m.cal, x) ? 'missed' : 'behind';
  return 'open';
}

/* ---- parts, priority, flags ------------------------------------------------------------- */

export const partsOf = (t: TrackerTask) => (Array.isArray(t.parts) ? t.parts.filter((p) => p && p.t) : []);
export const progressText = (t: TrackerTask) => {
  const ps = partsOf(t);
  return ps.length ? `${ps.filter((p) => p.s === 'done').length} of ${ps.length} parts done` : '';
};
export const PART_LABEL = { done: 'Done', doing: 'In progress', todo: 'Pending' } as const;
export const prioRank = (t: TrackerTask) => (t.priority === 'high' ? 0 : t.priority === 'low' ? 2 : 1);
/** Open first, soonest end first, then by title. */
export const byWork = (p: TrackerTask, q: TrackerTask) =>
  Number(p.status === 'done') - Number(q.status === 'done') || (p.end || '9').localeCompare(q.end || '9') || String(p.title).localeCompare(String(q.title));
/** A path in a template's folder (`recommendations/04-ssh.md`): no scheme, not from the root, not a fragment alone, no spaces. */
const FOLDER_PATH_RE = /^(?![a-z][a-z0-9+.-]*:)(?![/\\#])[^\s]{1,500}$/i;

/**
 * Where a task's page is, as the task's panel shows it: its link (`url`, saying `src`, or "Pull request" when it says
 * nothing), what it says without one (`src`), or, for a task pushed from a template's plan without the folder's address
 * (`launchpad-tracker push` without `--base-url`), its page's path in the template's folder (its queue item's
 * `reference`, else a `url` written relative to the folder), as text, for the person to open in their own copy. Null for
 * none. A path is never a link: it means nothing to the browser.
 */
export function pageOf(t: TrackerTask): { href: string | null; text: string } | null {
  if (t.url) return { href: t.url, text: t.src || 'Pull request' };
  if (t.src) return { href: null, text: t.src };
  const path = [t.queue?.reference, t.queue?.url].find((p): p is string => typeof p === 'string' && FOLDER_PATH_RE.test(p.trim()));
  return path ? { href: null, text: path.trim() } : null;
}

/** A task Claude matched from a pull request. */
export const isAgentMatch = (t: TrackerTask) => t.setBy === 'agent' && Boolean(t.url || /#\d+/.test(t.src || ''));

/** A flag: a pill in its tone, a short mark set apart (`chip`), or a pill set apart (`aside`); `road`, drawn on the road too. */
export type Flag = { tone: Tone | 'aside' | 'chip'; text: string; title?: string; road?: boolean };

/** A task's flags, in the artifact's order: a module's (`RulesPart.flags`), risk 3, missed or behind, needs an owner, extra. */
export function taskFlags(m: Model, t: TrackerTask): Flag[] {
  const { plan } = m.cal.words;
  const flags: Flag[] = m.cal.parts.flatMap((p) => p.flags?.(m, t) ?? []);
  if (Number(t.risk) === 3) flags.push({ tone: 'warn', text: 'Risk 3', title: `Risk, from ${plan} (1 to 3)`, road: true });
  const miss = missOf(m, t);
  if (miss) flags.push({ tone: 'bad', text: miss.flag });
  else if (taskBehind(m, t)) flags.push({ tone: 'warn', text: 'Behind target' });
  const weekday = (new Date(T(m.today)).getUTCDay() + 6) % 7;
  if (t.week === m.thisWeek && !t.owner && t.status !== 'done' && weekday >= 2) flags.push({ tone: 'warn', text: 'Needs an owner' });
  if (t.extra) flags.push({ tone: 'good', text: 'Extra: done, not in the plan' });
  return flags;
}

/* ---- waits on ---------------------------------------------------------------------------- */

export const waitsOf = (t: TrackerTask | undefined) => (t ? t.waitsOn.filter(Boolean) : []);
export const unblocksOf = (m: Model, id: string) => m.tasks.filter((t) => waitsOf(t).includes(id)).map((t) => t.id);
/** A task, what it waits on and what it unblocks: what lights up when it is chosen on the road. */
export const chainOf = (m: Model, id: string) => new Set([id, ...waitsOf(m.taskById.get(id)), ...unblocksOf(m, id)]);
export const taskTitle = (m: Model, id: string) => m.taskById.get(id)?.title ?? 'A removed task';

/* ---- pace: finished tasks per week, and where done is heading ------------------------------ */

const dayOfIso = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10) : '');
/** The day a task finished: its own `doneOn`, else its end once passed, else when it last changed. */
export const doneOn = (m: Pick<Model, 'today'>, t: TrackerTask) =>
  t.status === 'done' ? t.doneOn || (t.end && t.end <= m.today ? t.end : '') || dayOfIso(t.updatedAt) || dayOfIso(t.createdAt) || m.today : '';
/** The day a task was in the plan from: the earliest of when it was added, its start and its finish. */
export const addedOn = (m: Pick<Model, 'today'>, t: TrackerTask) =>
  [t.inPlanFrom, dayOfIso(t.createdAt), t.start, doneOn(m, t)].filter(Boolean).sort()[0] || m.today;

export type Pace = {
  points: { t: number; done: number; scope: number; now?: true }[];
  doneNow: number;
  scopeNow: number;
  remaining: number;
  est: { lo: number; hi: number; mid: number; n: number; from: number; early: number; likely: number; late: number | null } | null;
  why: string;
  need?: number;
};

/**
 * The pace (the artifact's `paceModel`): done and the plan's size each Monday
 * since week 1, and, from two full weeks of finishes recorded here, where done
 * is heading at the last four weeks' pace (fastest, most likely, slowest),
 * not counting hold weeks.
 */
export function paceModel(m: Model): Pace {
  const { cal } = m;
  const tasks = m.tasks;
  const TODAY = T(m.today);
  const thisMon = T(mondayOf(m.today));
  const projMon = T(cal.start);
  const doneTs = tasks.map((t) => T(doneOn(m, t))).filter(Number.isFinite);
  const addTs = tasks.map((t) => T(addedOn(m, t))).filter(Number.isFinite);
  const points: Pace['points'] = [];
  for (let w = projMon; w <= thisMon && w < TODAY; w += 7 * DAY) points.push({ t: w, done: doneTs.filter((x) => x < w).length, scope: addTs.filter((x) => x <= w).length });
  const doneNow = tasks.filter((t) => t.status === 'done').length;
  const scopeNow = tasks.length;
  points.push({ t: TODAY, done: doneNow, scope: scopeNow, now: true });
  const recorded = doneTs.filter((x) => x >= T(cal.paceFrom));
  const first = Math.max(projMon, T(cal.paceFrom), T(mondayOf(dayAt(Math.min(TODAY, ...recorded)))));
  const weeks: { w: number; n: number }[] = [];
  for (let w = first; w + 7 * DAY <= thisMon; w += 7 * DAY) if (!holdOf(cal, dayAt(w))) weeks.push({ w, n: doneTs.filter((x) => x >= w && x < w + 7 * DAY).length });
  const last = weeks.slice(-4);
  const remaining = scopeNow - doneNow;
  const M: Pace = { points, doneNow, scopeNow, remaining, est: null, why: '' };
  if (!scopeNow) return { ...M, why: 'No tasks in the plan yet' };
  if (last.length < 2) return { ...M, why: 'Not enough weeks yet for an estimate', need: first + 14 * DAY };
  const ns = last.map((x) => x.n);
  const lo = Math.min(...ns);
  const hi = Math.max(...ns);
  const mid = ns.reduce((a, b) => a + b, 0) / ns.length;
  if (mid <= 0) return { ...M, why: 'Nothing finished in the last weeks, so no estimate' };
  const at = (p: number) => (p > 0 ? addWork(cal, TODAY, Math.ceil((remaining / p) * 7)) : null);
  return { ...M, est: { lo, hi, mid, n: last.length, from: last[0].w, early: at(hi) as number, likely: at(mid) as number, late: at(lo) } };
}

/** A goal's own finish at its own pace over the same weeks; null with no pace yet or nothing left. */
export function goalForecast(m: Model, g: TrackerGoal, pace: Pace): number | null {
  if (!pace.est) return null;
  const ts = tasksOf(m, g.id);
  const left = ts.filter((t) => t.status !== 'done').length;
  if (!left) return null;
  const thisMon = T(mondayOf(m.today));
  const doneIn = ts.filter((t) => { const d = T(doneOn(m, t)); return Number.isFinite(d) && d >= pace.est!.from && d < thisMon; }).length;
  if (!doneIn) return null;
  return addWork(m.cal, T(m.today), Math.ceil((left / (doneIn / pace.est.n)) * 7));
}

/* ---- what needs attention --------------------------------------------------------------- */

/** Tasks that need a call: marked so, past a date a module holds it to, a week's target past its end, or in progress and untouched a week. */
export function needsDecision(m: Model): { t: TrackerTask; why: string }[] {
  const out: { t: TrackerTask; why: string }[] = [];
  for (const t of m.tasks.filter((x) => x.status !== 'done')) {
    let why = '';
    const miss = t.status === 'decide' ? null : missOf(m, t);
    if (t.status === 'decide') why = 'Marked “needs a decision”';
    else if (miss) why = miss.why;
    else if (t.week && t.end && daysFrom(t.end, m.today) < 0) why = `A week’s target past its end, ${fmt(t.end)}`;
    else if (t.owner && t.status === 'doing' && t.updatedAt && daysBetween(dayOfIso(t.updatedAt), m.today) > 7) why = `In progress, no change since ${fmt(dayOfIso(t.updatedAt))}`;
    if (why) out.push({ t, why });
  }
  return out.sort((p, q) => Number(p.t.status !== 'decide') - Number(q.t.status !== 'decide') || (p.t.end || '9').localeCompare(q.t.end || '9'));
}

/**
 * One thing that needs attention: its kind (`k`) with a module's short mark beside it (`mark`), its title, its state,
 * its day and why, and where a press on it goes: a goal's row, a task on the road, an item's editor, or an address of
 * the Tracker's (`path`, its `id`).
 */
export type Attention = { k: string; mark?: string | null; t: string; st: 'missed' | 'behind' | 'late' | 'decide'; d: string | null; why: string; go: { kind: TrackerKind | 'goal-row' | 'task-road' | 'path'; id: string } };

/** What needs attention, worst first: missed, behind the plan's dates, late, tasks needing a call; a module's (`RulesPart.attention`) among them. */
export function attentionItems(m: Model): Attention[] {
  const { plan } = m.cal.words;
  const items: Attention[] = [];
  for (const g of m.goals) {
    const st = goalState(m, g);
    if (st === 'missed' || st === 'behind') {
      const miss = st === 'missed' ? tasksOf(m, g.id).filter((t) => t.status !== 'done').map((t) => missOf(m, t)).find(Boolean) : null;
      items.push({ k: 'Goal', t: g.name, st, d: g.to, why: miss ? miss.goal : g.to && daysFrom(g.to, m.today) < 0 ? `${cap(plan)} ends it on ${fmt(g.to)}` : 'Some of its tasks are past their end', go: { kind: 'goal-row', id: g.id } });
    }
  }
  for (const p of m.cal.parts) items.push(...(p.attention?.goals?.(m) ?? []));
  for (const x of m.milestones) {
    const st = msState(m, x);
    const own = msPartOf(m.cal, x);
    if (st === 'missed' || st === 'behind') items.push({ k: own ? own.words.kind : 'Milestone', t: x.title, st, d: msDate(m.cal, x), why: own ? own.words.why : `A target in ${plan}`, go: { kind: 'dates', id: x.id } });
  }
  for (const p of m.cal.parts) items.push(...(p.attention?.milestones?.(m) ?? []));
  for (const { t, why } of needsDecision(m)) items.push({ k: 'Task', t: t.title, st: taskMissed(m, t) ? 'missed' : 'decide', d: t.end, why, go: { kind: 'task-road', id: t.id } });
  const rank = { missed: 0, behind: 1, late: 2, decide: 3 };
  return items.sort((p, q) => rank[p.st] - rank[q.st] || (p.d || '9').localeCompare(q.d || '9'));
}

/** The attention list's tally: "2 missed · 1 behind target · …". */
export function attentionSum(m: Model, items: readonly Attention[]): string {
  const n = (st: Attention['st']) => items.filter((x) => x.st === st).length;
  return ([[n('missed'), 'missed'], [n('behind'), 'behind target'], [n('late'), `late from ${m.cal.words.client}`], [n('decide'), 'need a decision']] as const)
    .filter(([k]) => k)
    .map(([k, l]) => `${k} ${l}`)
    .join(' · ');
}

/** A sentence's first letter made a capital: "the plan" at a sentence's start. */
export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/* ---- the band: the headline, its sentence and the four facts ------------------------------ */

export type Fact = { label: string; value: string; line: string; tone: Tone | null };
export type Band = { label: string; headline: string; say: string; facts: Fact[] };

/**
 * A module's part of the band (`RulesPart.band`), from what needs attention counted by state (`n`):
 *
 * - `holds`: whether the plan holds something of the module's, so that with no goal it isn't empty.
 * - `empty`: what the band says of an empty plan, in place of the plan's words.
 * - `rule`: words added to the band's rule, after "what we aim for".
 * - `headline`: the headline when things are past the module's dates (null when none is), in place of where done is heading.
 * - `behind`: words after the headline that counts what is behind the plan's targets.
 * - `facts`: its facts, after the plan's.
 */
export type BandPart = {
  holds?: (m: Model) => boolean;
  empty?: string;
  rule?: string;
  headline?: (n: (st: Attention['st']) => number) => string | null;
  behind?: string;
  facts?: (m: Model, n: (st: Attention['st']) => number) => Fact[];
};

/**
 * Where done is heading against the project's dates (the artifact's
 * headline): the first of the plan's dates it reaches in time, how far past
 * the one before; past them all, against a module's dates (`RulesPart.course`), else the plan's last.
 */
export function courseOf(cal: Calendar, likely: number): string {
  const { targets, words } = cal;
  const i = targets.findIndex((t) => likely <= T(t.date));
  if (i === 0) return `On course for ${targets[0].label} on ${longDay(targets[0].date)}.`;
  if (i > 0) {
    const prev = targets[i - 1];
    const over = Math.round((likely - T(prev.date)) / DAY);
    return `On course for ${targets[i].label} by ${longDay(targets[i].date)}. ${over <= 3 ? 'Just' : `About ${over} days`} past ${prev.label} on ${longDay(prev.date)}.`;
  }
  for (const p of cal.parts) {
    const said = p.course?.(cal, likely);
    if (said) return said;
  }
  const lastT = targets.at(-1);
  if (lastT) return `At this pace, past ${words.owners} ${lastT.label}: around ${fmtT(likely)}.`;
  return `At this pace, done around ${fmtT(likely)}.`;
}

/** The holds still ahead of `today`, as the estimate's sentence names them: "the holiday hold", "the holds", or "". */
function holdsAhead(cal: Calendar, today: string): string {
  const ahead = cal.holds.filter((h) => h.to >= today);
  if (!ahead.length) return '';
  return ahead.length === 1 ? `, not counting the ${holdName(ahead[0]).toLowerCase()}` : ', not counting the holds';
}

export function bandOf(m: Model, pace: Pace, attention: readonly Attention[]): Band {
  const { cal } = m;
  const { owners } = cal.words;
  const done = m.tasks.filter((t) => t.status === 'done').length;
  const n = (st: Attention['st']) => attention.filter((x) => x.st === st).length;
  const behindN = n('behind');
  const bands = cal.parts.flatMap((p) => (p.band ? [p.band] : []));
  const rule = `Measured against ${owners} dates, what we aim for${bands.map((p) => p.rule ?? '').join('')}.`;
  let headline: string;
  let say: string;
  if (!m.goals.length && !bands.some((p) => p.holds?.(m))) {
    headline = 'The plan is empty so far.';
    say = bands.find((p) => p.empty)?.empty ?? 'Add the first goal with + Add. Every task and target lives here.';
  } else {
    // A module's headline, where things are past its dates, before the plan's.
    const worse = bands.map((p) => p.headline?.(n)).find(Boolean);
    const riskH = worse || (behindN ? `${plural(behindN, 'thing', 'things')} behind ${owners} targets.${bands.map((p) => p.behind ?? '').join('')}` : `On track for ${owners} dates.`);
    const E = pace.est;
    if (E && pace.remaining > 0) {
      headline = worse ? riskH : courseOf(cal, E.likely);
      say = `At the last ${E.n} weeks’ pace, the remaining ${plural(pace.remaining, 'task', 'tasks')} finish around ${fmtT(E.likely)} (${fmtT(E.early)} to ${E.late ? fmtT(E.late) : 'later'})${holdsAhead(cal, m.today)}. ${rule}`;
    } else {
      headline = riskH;
      say = `${rule}${pace.why ? ` ${pace.why}${pace.need ? `; the first estimate comes on ${fmtT(pace.need)}.` : '.'}` : ''}`;
    }
  }
  return {
    label: `${cal.name} · ${fmtW(m.today)} · ${weekName(cal, m.thisWeek)}`,
    headline,
    say,
    facts: [
      { label: 'Tasks done', value: `${done} / ${m.tasks.length}`, line: 'across all goals', tone: null },
      { label: 'Behind target', value: String(behindN), line: `past ${owners} dates`, tone: behindN ? 'warn' : null },
      ...bands.flatMap((p) => p.facts?.(m, n) ?? []),
    ],
  };
}

/* ---- goals on the road ------------------------------------------------------------------- */

/** A goal that starts after the next hold: folded under "Later" until opened. With no hold ahead, none is. */
export function isLaterGoal(m: Pick<Model, 'cal' | 'today'>, g: TrackerGoal): boolean {
  const next = m.cal.holds.find((h) => h.to >= m.today);
  return Boolean(next && g.from && g.from > next.from);
}
/** The road's order: goals with no end first, then by end, then by `order`. */
export const roadOrder = (goals: readonly TrackerGoal[]) => {
  const key = (g: TrackerGoal) => (g.to ? `1${g.to}` : '0');
  return goals.slice().sort((p, q) => key(p).localeCompare(key(q)) || (p.order ?? 99) - (q.order ?? 99));
};
/** Where a goal starts on the road: its first task's date, else its own start. */
export function goalStart(m: Model, id: string): number {
  const ds = tasksOf(m, id).filter((t) => t.start || t.end).map((t) => T(t.start || t.end)).filter(Number.isFinite);
  if (ds.length) return Math.min(...ds);
  return T(m.goalById.get(id)?.from);
}

/** The road's span, a Monday to past the last date (and never past the project's end plus 45 days), as the artifact draws it. */
export function roadSpan(m: Model): { a: number; b: number } {
  const TODAY = T(m.today);
  const dates = [TODAY - 14 * DAY, T(m.cal.end) + 10 * DAY];
  for (const g of m.goals) dates.push(T(g.from), T(g.to));
  for (const t of m.tasks) dates.push(T(t.start), T(t.end));
  for (const x of m.milestones) dates.push(T(msDate(m.cal, x)));
  const known = dates.filter(Number.isFinite);
  const cap45 = T(m.cal.end) + 45 * DAY;
  const a = T(mondayOf(dayAt(Math.min(...known))));
  return { a, b: Math.max(a + 7 * DAY, Math.min(cap45, Math.max(...known) + 7 * DAY)) };
}

/** The ruler's months and Mondays across the road; a month in another year than the road's first day names its year. */
export function rulerOf(a: number, b: number): { months: { t: number; label: string }[]; mondays: { t: number; label: string }[] } {
  const months: { t: number; label: string }[] = [];
  const mondays: { t: number; label: string }[] = [];
  const year = new Date(a).getUTCFullYear();
  let lastMo = -1;
  for (let t = a; t <= b; t += 7 * DAY) {
    const d = new Date(t);
    if (d.getUTCMonth() !== lastMo) {
      lastMo = d.getUTCMonth();
      months.push({ t, label: `${MONTHS[lastMo]}${d.getUTCFullYear() !== year ? ` ${d.getUTCFullYear()}` : ''}` });
    }
    mondays.push({ t, label: String(d.getUTCDate()) });
  }
  return { months, mondays };
}

export type RulerFlag = { label: string; t: number; kind: 'now' | 'target' | 'added' | 'hold' };

/**
 * The ruler's flags, most important first: today, the plan's major dates, each
 * list of dates a module adds (`added`: its last, then its others), then the holds. One that would overlap a placed
 * one is left out.
 */
export function rulerFlags(m: Model, a: number, b: number, x: (t: number) => number): RulerFlag[] {
  const { cal } = m;
  const all: [string, number, RulerFlag['kind']][] = [
    ['Today', T(m.today), 'now'],
    ...cal.targets.filter((t) => t.major).map((t) => [t.short, T(t.date), 'target'] as [string, number, RulerFlag['kind']]),
    ...cal.lists.flatMap(({ dates }) => [...dates.slice(-1), ...dates.slice(0, -1)].map((c) => [c.short, T(c.date), 'added'] as [string, number, RulerFlag['kind']])),
    ...cal.holds.map((h) => ['Hold', T(h.from), 'hold'] as [string, number, RulerFlag['kind']]),
  ];
  const placed: number[] = [];
  const out: RulerFlag[] = [];
  for (const [label, t, kind] of all) {
    const px = x(t);
    if (!Number.isFinite(t) || t < a || t > b || placed.some((p) => Math.abs(p - px) < 52)) continue;
    placed.push(px);
    out.push({ label, t, kind });
  }
  return out;
}

/* ---- this week ------------------------------------------------------------------------- */

/**
 * A week's targets laid out Monday to Friday by goal (the artifact's
 * `renderWeek`): each goal a lane, each task a clip from its start to its end
 * within the week, packed into as few rows as fit.
 */
export function weekLanes(m: Model, week: string): { goal: TrackerGoal | null; goalId: string | null; tasks: TrackerTask[]; clips: { t: TrackerTask; s: number; e: number; row: number }[] }[] {
  const mon = weekMonday(week);
  const ts = m.tasks.filter((t) => t.week === week);
  const gids = [...new Set(ts.map((t) => t.goal))];
  const ordered = [...m.goals.filter((g) => gids.includes(g.id)).map((g) => g.id), ...gids.filter((id) => !id || !m.goalById.get(id) || !m.goals.some((g) => g.id === id))];
  return [...new Set(ordered)].map((gid) => {
    const lt = ts.filter((t) => t.goal === gid);
    const rows: number[] = [];
    const clips = lt
      .map((t) => {
        let s = t.start ? daysBetween(mon, t.start) : 0;
        let e = t.end ? daysBetween(mon, t.end) : 4;
        s = Math.min(4, Math.max(0, s));
        e = Math.min(4, Math.max(s, e));
        return { t, s, e };
      })
      .sort((p, q) => p.s - q.s || q.e - p.e)
      .map(({ t, s, e }) => {
        let row = rows.findIndex((end) => end < s);
        if (row < 0) {
          row = rows.length;
          rows.push(-1);
        }
        rows[row] = e;
        return { t, s, e, row };
      });
    return { goal: gid ? m.goalById.get(gid) ?? null : null, goalId: gid, tasks: lt, clips };
  });
}

/** Which day of the shown week is today (0–4), 9 for a week past, -1 for one ahead. */
export const todayIndex = (week: string, thisWeek: string, today: string) =>
  week === thisWeek ? daysBetween(weekMonday(week), today) : week < thisWeek ? 9 : -1;

/** The week's title: "Week 5, this week · Nov 16–Nov 20". */
export const weekTitle = (cal: Calendar, week: string, thisWeek: string) => {
  const mon = weekMonday(week);
  return `${weekName(cal, week)}${week === thisWeek ? ', this week' : ''} · ${fmt(mon)}–${fmt(addDays(mon, 4))}`;
};

/** A tab's name for this week: "Current week – 5", or "Current week – holiday hold" in a hold. */
export function currentWeekTab(cal: Calendar, today: string): string {
  const key = weekKey(today);
  const n = projWeek(cal, key);
  return `Current week – ${n === null ? weekName(cal, key).toLowerCase() : n < 1 ? 'before week 1' : n}`;
}

/* ---- proposals, removed, finished -------------------------------------------------------- */

export type Proposal = { kind: TrackerKind; item: Exclude<TrackerItem, TrackerGoal> };
/** What the agent proposed, still waiting on a person: tasks, dates, then a module's (`RulesPart.proposals`). */
export const proposals = (m: Model): Proposal[] => [
  ...m.all.tasks.filter((t) => t.proposed && !t.removed).map((item) => ({ kind: 'tasks' as const, item })),
  ...m.all.dates.filter((c) => c.proposed && !c.removed).map((item) => ({ kind: 'dates' as const, item })),
  ...m.cal.parts.flatMap((p) => p.proposals?.(m) ?? []),
];

/**
 * What a proposal other than a task says under its title, and its flags: a module's words for one of its own
 * (`RulesPart.proposal`), else a milestone's, with where it came from.
 */
export function proposalWords(m: Model, p: Proposal): { say: string; flags: Flag[] } {
  for (const part of m.cal.parts) {
    const own = part.proposal?.(m, p);
    if (own) return own;
  }
  const source = (p.item as TrackerDate).source;
  return { say: `Milestone${source ? ` · from ${source}` : ''}`, flags: [] };
}

export type Removed = { kind: TrackerKind; id: string; title: string; label: string; note: string | null; by: string | null; at: string | null };
const KIND_LABEL: Readonly<Record<string, string>> = { goals: 'goal', tasks: 'task', dates: 'date' };
/** An item's kind in words: a module's for one of its own (`RulesPart.kindLabel`), a milestone, a goal, a task. */
export const kindLabel = (cal: Pick<Calendar, 'parts'>, kind: string, item?: { kind?: string }) =>
  cal.parts.map((p) => p.kindLabel?.(kind, item)).find(Boolean) ?? (kind === 'dates' && item?.kind === 'milestone' ? 'milestone' : KIND_LABEL[kind] ?? kind);

/** Every removed item, newest removal first, a module's among them (`RulesPart.removed`): nothing is deleted. */
export function removedItems(all: TrackerData, cal: Pick<Calendar, 'parts'> = { parts: [] }): Removed[] {
  const out: Removed[] = [];
  for (const g of all.goals.filter((x) => x.removed)) out.push({ kind: 'goals', id: g.id, title: g.name, label: 'goal', note: g.removedNote, by: g.removedBy, at: g.removedAt });
  for (const t of all.tasks.filter((x) => x.removed)) out.push({ kind: 'tasks', id: t.id, title: t.title, label: 'task', note: t.removedNote, by: t.removedBy, at: t.removedAt });
  for (const d of all.dates.filter((x) => x.removed)) out.push({ kind: 'dates', id: d.id, title: d.title, label: kindLabel(cal, 'dates', d), note: d.removedNote, by: d.removedBy, at: d.removedAt });
  for (const p of cal.parts) out.push(...(p.removed?.(all) ?? []));
  return out.sort((p, q) => String(q.at ?? '').localeCompare(String(p.at ?? '')));
}

/** The plan's kinds of item and the modules' (`RulesPart.kinds`): the collections of the Tracker's answer they are. */
export const kindsOf = (cal: Pick<Calendar, 'parts'>): string[] => ['goals', 'tasks', 'dates', ...cal.parts.flatMap((p) => p.kinds ?? [])];
/** An item of any kind by its id, or null. */
export const itemById = (m: Model, id: string) =>
  kindsOf(m.cal).flatMap((k) => ((m.all as unknown as Record<string, { id: string }[] | undefined>)[k] ?? [])).find((x) => x.id === id) ?? null;

/** Tasks finished in the last two weeks, newest first. */
export const recentlyDone = (m: Model) => {
  const from = addDays(m.today, -14);
  return m.tasks.filter((t) => t.status === 'done' && doneOn(m, t) >= from).sort((p, q) => doneOn(m, q).localeCompare(doneOn(m, p)));
};

/** Done work that wasn't in the plan (the agent's `extra`), latest first. */
export const extraDone = (m: Model) => m.tasks.filter((t) => t.extra).sort((p, q) => String(q.end ?? '').localeCompare(String(p.end ?? '')));

/** Open tasks by owner, the team's order then no owner; in progress first. */
export function openByOwner(m: Model): { id: string | null; name: string; tasks: TrackerTask[] }[] {
  const open = m.tasks.filter((t) => t.status !== 'done');
  const known = new Set(m.people.map((p) => p.id));
  const sort = (xs: TrackerTask[]) => xs.sort((p, q) => Number(q.status === 'doing') - Number(p.status === 'doing') || byWork(p, q));
  return [
    ...m.people.map((p) => ({ id: p.id, name: p.name, tasks: sort(open.filter((t) => t.owner === p.id)) })),
    { id: null, name: 'No owner', tasks: sort(open.filter((t) => !t.owner || !known.has(t.owner))) },
  ];
}

/** "In 3 days", "today", "2 days ago". */
export const relDays = (day: string, today: string) => {
  const n = daysFrom(day, today);
  return n < 0 ? `${-n} days ago` : n === 0 ? 'today' : `in ${n} days`;
};

/* ---- the scope tab ------------------------------------------------------------------------ */

/** The day a task's work is due: its end, else the Friday of its week; null with neither. */
export const taskDue = (t: Pick<TrackerTask, 'end' | 'week'>): string | null => t.end ?? (t.week ? addDays(weekMonday(t.week), 4) : null);

/** The ways the scope breaks apart, each by its name on the page: the plan's own. */
export const SCOPE_BY = { goal: 'Goal', status: 'Status', owner: 'Owner', risk: 'Risk', month: 'Due' } as const;
export type ScopeBy = string;
export type ScopeGroup = { key: string; label: string; tasks: TrackerTask[] };

/**
 * A way of breaking the scope apart a module adds (`RulesPart.groupings`): its key and name, a task's group (`keyOf`),
 * a group's name (`label`), and where a group comes (`rank`: a place, then its words).
 */
export type Grouping = {
  key: string;
  name: string;
  keyOf: (m: Model, t: TrackerTask) => string;
  label: (key: string) => string;
  rank: (key: string) => [number, string];
};

/** The ways the scope breaks apart, in order, each [its key, its name]: the plan's, a module's after Risk. */
export const scopeWays = (cal: Pick<Calendar, 'parts'>): [string, string][] => {
  const own = Object.entries(SCOPE_BY);
  const added = cal.parts.flatMap((p) => p.groupings ?? []).map((g): [string, string] => [g.key, g.name]);
  return [...own.slice(0, -1), ...added, ...own.slice(-1)];
};

const monthName = (day: string) => `${MONTHS_LONG[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

/**
 * The scope's pieces (`tasks`, all of them unless a search or a filter has left some out) in
 * groups, each a way of breaking it apart: by goal in the road's order, by status in the order
 * work passes through them, by owner, by risk with the riskiest first, by a module's way (`Grouping`),
 * or by the month each is due. Every piece is in one group; a group
 * with nothing in it is left out, and what has no goal, owner, risk or date comes last.
 */
export function scopeGroups(m: Model, by: ScopeBy, tasks: readonly TrackerTask[] = m.tasks): ScopeGroup[] {
  const live = new Set(m.goals.map((g) => g.id));
  const way = m.cal.parts.flatMap((p) => p.groupings ?? []).find((g) => g.key === by);
  const keyOf = (t: TrackerTask): string =>
    by === 'goal' ? (t.goal && live.has(t.goal) ? t.goal : '')
      : by === 'status' ? t.status
        : by === 'owner' ? (t.owner && m.all.names[t.owner] ? t.owner : '')
          : by === 'risk' ? (t.risk ? String(t.risk) : '')
            : way ? way.keyOf(m, t)
              : (taskDue(t) ?? '').slice(0, 7);
  const label = (key: string): string =>
    by === 'goal' ? (key ? m.goalById.get(key)!.name : 'No goal')
      : by === 'status' ? STATUS[key as TrackerTask['status']]
        : by === 'owner' ? (key ? m.name(key) : 'No owner')
          : by === 'risk' ? (key ? `Risk ${key}` : 'No risk set')
            : way ? way.label(key)
              : (key ? monthName(`${key}-01`) : 'No date');
  const groups = new Map<string, TrackerTask[]>();
  for (const t of tasks) { const k = keyOf(t); groups.set(k, [...(groups.get(k) ?? []), t]); }
  const goalAt = new Map(m.goals.map((g, i) => [g.id, i]));
  // Where a group comes: a place, then its words; what has nothing set is placed last.
  const rank = (key: string): [number, string] =>
    by === 'goal' ? [goalAt.get(key) ?? 1e6, '']
      : by === 'status' ? [STATUS_ORDER.indexOf(key as TrackerTask['status']), '']
        : by === 'risk' ? [key ? -Number(key) : 1, '']
          : way ? way.rank(key)
            : [key ? 0 : 1, by === 'owner' ? label(key).toLowerCase() : key];
  const order = (p: string, q: string) => { const [x, y] = [rank(p), rank(q)]; return x[0] - y[0] || x[1].localeCompare(y[1], 'en', { numeric: true }); };
  const due = (p: TrackerTask, q: TrackerTask) => (taskDue(p) ?? '9').localeCompare(taskDue(q) ?? '9') || p.title.localeCompare(q.title);
  return [...groups.keys()].sort(order).map((key) => ({ key, label: label(key), tasks: (groups.get(key) as TrackerTask[]).slice().sort(due) }));
}

/** Whether a search finds a piece: in its title, specification, note, done check, a module's words (`RulesPart.search`), goal or owner. Nothing typed finds everything. */
export function scopeMatches(m: Model, t: TrackerTask, q: string): boolean {
  const words = q.trim().toLowerCase();
  if (!words) return true;
  return [t.title, t.what, t.note, t.doneCheck, ...m.cal.parts.flatMap((p) => p.search?.(m, t) ?? []), t.goal ? m.goalById.get(t.goal)?.name : '', m.name(t.owner)].some((x) => String(x ?? '').toLowerCase().includes(words));
}

/** What the scope's search box names that it reads: "titles, specifications, …, owners". */
export const searchWords = (cal: Pick<Calendar, 'parts'>) => ['titles', 'specifications', ...cal.parts.flatMap((p) => (p.searchWords ? [p.searchWords] : [])), 'owners'].join(', ');

/** A module's short mark beside an item's title (`RulesPart.mark`), or null. */
export const markOf = (cal: Pick<Calendar, 'parts'>, kind: 'tasks' | 'dates', item: TrackerTask | TrackerDate) => cal.parts.map((p) => p.mark?.(kind, item)).find(Boolean) ?? null;

/** One thing owed by a day: a milestone, a piece of the work, or a module's (`OwedPart`). */
export type Owed = {
  kind: string;
  id: string;
  title: string;
  /** A module's short mark beside its title. */
  mark: string | null;
  day: string | null;
  /** Where the day comes from, for a module's. */
  why: string;
  done: boolean;
  /** Past its day and not done. */
  late: boolean;
  state: PillState | null;
  task: TrackerTask | null;
  /** The address a press on it goes to, for a module's: else it opens its editor. */
  go?: string;
};

/**
 * A kind of thing owed: its key, its name (its pill), what the list's choice calls them (`tick`) and what its empty
 * words do (`words`), and its pill's tone.
 */
export type OwedKind = { kind: string; name: string; tick: string; words: string; tone: Tone };
/** A kind of thing owed a module adds (`RulesPart.owed`), with its things owed (`items`). On one day, its come first. */
export type OwedPart = OwedKind & { items: (m: Model) => Owed[] };

/** The kinds of things owed, in order: a module's, the milestones, the work. */
export const owedKinds = (cal: Pick<Calendar, 'parts'>): OwedKind[] => [
  ...cal.parts.flatMap((p) => (p.owed ? [{ kind: p.owed.kind, name: p.owed.name, tick: p.owed.tick, words: p.owed.words, tone: p.owed.tone }] : [])),
  { kind: 'milestone', name: 'Milestone', tick: 'Milestones', words: 'the milestones', tone: 'warn' },
  { kind: 'work', name: 'Work', tick: 'The work', words: 'the tasks', tone: 'mute' },
];

/**
 * Everything owed, by when: a module's things owed (`OwedPart`), the milestones and the work, soonest
 * first, and on one day a module's before the milestones and the work. What has no day comes last.
 */
export function owedItems(m: Model): Owed[] {
  const past = (day: string | null) => Boolean(day) && daysFrom(day as string, m.today) < 0;
  const rank = new Map(owedKinds(m.cal).map((k, i) => [k.kind, i]));
  const added = m.cal.parts.flatMap((p) => p.owed?.items(m) ?? []);
  const milestones = m.milestones.map((x): Owed => {
    const day = msDate(m.cal, x) || null;
    const done = x.status === 'hit';
    return { kind: 'milestone', id: x.id, title: x.title, mark: markOf(m.cal, 'dates', x), day, why: '', done, late: !done && past(x.until || day), state: msState(m, x), task: null };
  });
  const work = m.tasks.map((t): Owed => {
    const day = taskDue(t);
    const done = t.status === 'done';
    return { kind: 'work', id: t.id, title: t.title, mark: markOf(m.cal, 'tasks', t), day, why: '', done, late: !done && past(day), state: null, task: t };
  });
  return [...added, ...milestones, ...work].sort((p, q) => (p.day ?? '9').localeCompare(q.day ?? '9') || (rank.get(p.kind) ?? 0) - (rank.get(q.kind) ?? 0) || p.title.localeCompare(q.title));
}

/** What is owed, week by week in the project's own weeks; what has no day in a last group. */
export function owedByWeek(m: Model, items: readonly Owed[]): { week: string | null; label: string; items: Owed[] }[] {
  const weeks = new Map<string, Owed[]>();
  for (const o of items) { const k = o.day ? weekKey(o.day) : ''; weeks.set(k, [...(weeks.get(k) ?? []), o]); }
  return [...weeks.keys()].sort((p, q) => (p || '9').localeCompare(q || '9')).map((k) => ({
    week: k || null,
    label: k ? `${weekName(m.cal, k)} · week of ${fmt(weekMonday(k))}` : 'No date yet',
    items: weeks.get(k) as Owed[],
  }));
}

/* ---- the weekday agent ------------------------------------------------------------------ */

/**
 * Whether the weekday agent works this Tracker, as the pages say it: `off` with no live key of its own here (it can't
 * run, whatever an earlier run or an import left), `waiting` with one and no run yet, `on` once it has run. A server
 * that doesn't say whether there is a key is taken to have one.
 */
export type AgentState = 'off' | 'waiting' | 'on';
export const agentStateOf = (all: Pick<TrackerData, 'run' | 'agentKey'>): AgentState => (all.agentKey === false ? 'off' : all.run ? 'on' : 'waiting');

/**
 * What each part the weekday agent fills says when it holds nothing, true for `state`: where the agent can't run, that
 * it isn't set up, never what it would do. `canWrite`, whether the reader may add a target themselves.
 */
export function agentWords(state: AgentState, { canWrite = false }: { canWrite?: boolean } = {}) {
  if (state === 'off') {
    const off = 'isn’t set up on this Tracker';
    return {
      since: `The weekday agent that reads the pull requests ${off}.`,
      proposed: `The weekday agent that drafts the week from Monday’s meeting ${off}.`,
      extra: `The weekday agent that finds merges matching no task ${off}.`,
      targets: canWrite ? 'Add this week’s targets yourself.' : 'Targets set for this week show here.',
    };
  }
  const ran = state === 'on';
  return {
    since: ran ? 'No pull requests merged or opened since the last run.' : 'The weekday agent hasn’t run yet.',
    proposed: 'Nothing waiting. After Monday’s meeting summary is in, the agent’s draft of the week shows here.',
    extra: ran ? 'Nothing: every merge matched a task.' : 'The weekday agent hasn’t run yet. After its first run, merges that match no task show here.',
    targets: `The agent drafts them from Monday’s meeting summary under “Proposed by Claude”${canWrite ? ', or add one yourself' : ''}.`,
  };
}
