// A project plan's TOML, the record the plan tool this repo was (v0.1.0) kept in a project's
// docs/project-plan.toml, as a Tracker: an export in the import's own format (`planTrackerImport`)
// and the project's settings. Pure: `scripts/plan-export.js` reads the TOML and hands it here as
// plain values, its dates `YYYY-MM-DD`.
//
// What becomes what, a plan's TOML into a Tracker:
//   workstream        a goal: `intro` its means, `note` its note, its span its items' weeks
//   workstream.item   a task in that goal: `spec` its what, `notes` its note, `weeks` its start,
//                     end and week, its status, risk and owner
//                     its done check, last result (with its day) and session the task's own
//                     fields; why and decision under What, in words; its own `from` and `to`
//                     its span, in place of its weeks
//   milestone         a milestone (a date), on its own date or by its week's Friday; an input
//                     (what the client supplies) says so in its notes; done is hit, on done_on
//   dependency, decision
//                     what a module of the Tracker's makes of them (server/modules.js, `plan`);
//                     with none that takes them, they are said not to be kept
//   title, summary, client, team, start, break, phase
//                     the project's settings: its name, summary, client, whose plan, week 1 and
//                     holds; the phases in the summary and in each item's source
// Nothing is left out unsaid: a field the plan tool didn't know is refused (it was a typo there
// too), and whatever the Tracker has no field for is written into a note or a source in words.
import { isDate, parseProjectSettings } from '../project.js';
import { TRACKER_ID_RE, placeAfter, planTrackerImport } from './model.js';

const DAY_MS = 86_400_000;
const at = (day) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day, n) => dayOf(at(day) + n * DAY_MS);
/** Monday 0 … Sunday 6. */
const weekdayOf = (day) => (new Date(at(day)).getUTCDay() + 6) % 7;
export const mondayOf = (day) => addDays(day, -weekdayOf(day));

/** A day's ISO week, `2026-W47`, as the Tracker keys a task's week. */
export function isoWeek(day) {
  const thursday = addDays(day, 3 - weekdayOf(day));
  const year = Number(thursday.slice(0, 4));
  const week = 1 + Math.floor((at(thursday) - at(`${year}-01-01`)) / (7 * DAY_MS));
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Prose as the plan wrote it (wrapped however it fit) as paragraphs of single spaces, as the plan tool did. */
export const clean = (text) =>
  String(text ?? '')
    .trim()
    .split(/\n\s*\n/)
    .map((p) => p.split(/\s+/).filter(Boolean).join(' '))
    .filter(Boolean)
    .join('\n\n');

/** An id's words: lower-case letters and digits joined by dashes, at most `max` long, cut at a word. */
export function slug(text, max = 60) {
  const s = String(text).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length <= max) return s || 'x';
  return s.slice(0, max).replace(/-[^-]*$/, '') || s.slice(0, max);
}

const uniqueId = (prefix, text, taken) => {
  const base = `${prefix}-${slug(text)}`;
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  taken.add(id);
  return id;
};

/**
 * The plan's calendar, its own rules (the plan tool's): week 1 is the week of the start date, from
 * its Monday; a week with three or more of its working days in a break isn't a plan week; a
 * phase's weeks count from its `start_week`.
 */
export function planCalendar({ start, breaks = [], phases = [] }) {
  const first = mondayOf(start);
  const inBreak = (monday) => breaks.some((b) => [0, 1, 2, 3, 4].filter((k) => addDays(monday, k) >= b.from && addDays(monday, k) <= b.to).length >= 3);
  const mondays = [];
  /** The Monday of plan week `week` (1 or later). */
  const monday = (week) => {
    let next = mondays.length ? addDays(mondays.at(-1), 7) : first;
    while (mondays.length < week) {
      if (!inBreak(next)) mondays.push(next);
      next = addDays(next, 7);
    }
    return mondays[week - 1];
  };
  const offset = (phase) => {
    const p = phases.find((x) => x.number === phase);
    return p ? p.start_week - 1 : 0;
  };
  return { first, inBreak, monday, friday: (week) => addDays(monday(week), 4), offset };
}

/**
 * A dependency's `needed`, in the plan's words, as a day when the words name a plan week:
 * "End of week 2" or "Week 7" its Friday, "Early in week 3" its Monday, "Before week 1" the
 * Friday before it, "Weeks 2–3" the Monday it's first needed; each may name its phase ("End of
 * phase 2 week 8"). Anything else ("By launch") is null: the words are kept in the note.
 */
export function neededDay(text, cal, phaseNumbers) {
  const t = String(text ?? '').trim().toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ');
  const week = (phase, n) => (phase !== undefined && !phaseNumbers.has(Number(phase)) ? null : Number(n) + cal.offset(phase === undefined ? null : Number(phase)));
  const rules = [
    [/^(?:end of |by )?(?:phase (\d+) )?week (\d+)$/, (w) => cal.friday(w)],
    [/^early in (?:phase (\d+) )?week (\d+)$/, (w) => cal.monday(w)],
    [/^before (?:phase (\d+) )?week (\d+)$/, (w) => addDays(cal.monday(w), -3)],
    [/^(?:phase (\d+) )?weeks (\d+)-(\d+)$/, (w) => cal.monday(w)],
  ];
  for (const [re, dayOfWeek] of rules) {
    const m = re.exec(t);
    if (!m) continue;
    const w = week(m[1], m[2]);
    return w !== null && w >= 1 && w <= 520 ? dayOfWeek(w) : null;
  }
  return null;
}

/**
 * A parsed TOML's dates as the text the converter reads. smol-toml's dates are Dates whose
 * `toISOString` is the TOML's own: `YYYY-MM-DD` for a day, an ISO time for a time.
 */
export const plainDates = (value) => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(plainDates);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plainDates(v)]));
  return value;
};

// ---- reading the plan ------------------------------------------------------------------------

const KEYS = {
  plan: ['title', 'summary', 'client', 'team', 'start', 'break', 'phase', 'milestone', 'dependency', 'workstream', 'decision'],
  break: ['name', 'from', 'to'],
  phase: ['number', 'name', 'start_week'],
  milestone: ['id', 'name', 'kind', 'phase', 'week', 'date', 'status', 'done_on', 'notes'],
  dependency: ['name', 'source', 'needed', 'blocks', 'risk', 'status', 'notes'],
  workstream: ['name', 'phase', 'note', 'intro', 'item'],
  item: ['name', 'weeks', 'from', 'to', 'status', 'risk', 'owner', 'spec', 'notes', 'done', 'result', 'updated', 'why', 'decision', 'session'],
  decision: ['name', 'meaning'],
};
const ITEM_STATUSES = { todo: 'todo', started: 'doing', done: 'done', blocked: 'todo' };
const MILESTONE_STATUSES = { todo: 'open', done: 'hit' };
const DEPENDENCY_STATUSES = ['open', 'asked', 'received', 'late'];
const WEEKS_RE = /^(\d+)(?:\s*[-–]\s*(\d+))?$/;

/** One table's reader: each field checked as it is taken, and every problem named with where it is. */
function reader(raw, where, kind, problems) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    problems.push(`${where}: should be a table`);
    return null;
  }
  const unknown = Object.keys(raw).filter((k) => !KEYS[kind].includes(k));
  if (unknown.length) problems.push(`${where}: ${unknown.join(', ')} ${unknown.length === 1 ? 'isn’t a field' : 'aren’t fields'} of ${kind === 'item' ? 'an item' : `a ${kind}`}`);
  const missing = (key, required) => {
    if (raw[key] !== undefined) return false;
    if (required) problems.push(`${where}: ${key} is missing`);
    return true;
  };
  return {
    text(key, { required = true } = {}) {
      if (missing(key, required)) return '';
      if (typeof raw[key] !== 'string') return problems.push(`${where}: ${key} should be text`), '';
      const value = clean(raw[key]);
      if (!value && required) problems.push(`${where}: ${key} is empty`);
      return value;
    },
    whole(key, { required = true, min = 1, max = 520 } = {}) {
      if (missing(key, required)) return null;
      if (!Number.isInteger(raw[key]) || raw[key] < min || raw[key] > max) return problems.push(`${where}: ${key} should be a whole number from ${min} to ${max}`), null;
      return raw[key];
    },
    day(key, { required = true } = {}) {
      if (missing(key, required)) return null;
      if (!isDate(raw[key])) return problems.push(`${where}: ${key} should be a date, YYYY-MM-DD`), null;
      return raw[key];
    },
    oneOf(key, allowed, fallback) {
      if (raw[key] === undefined && fallback !== undefined) return fallback;
      if (!allowed.includes(raw[key])) return problems.push(`${where}: ${key} should be one of ${allowed.join(', ')}`), null;
      return raw[key];
    },
    tables(key) {
      if (raw[key] === undefined) return [];
      if (!Array.isArray(raw[key])) return problems.push(`${where}: ${key} should be a list of tables ([[${key}]])`), [];
      return raw[key];
    },
  };
}

/** The plan, read and checked: `{ value }` or `{ error }` naming every problem, as the plan tool did. */
export function readPlan(raw) {
  const problems = [];
  const top = reader(raw, 'the plan', 'plan', problems);
  if (!top) return { error: problems.join('; ') };
  const plan = {
    title: top.text('title'),
    summary: top.text('summary', { required: false }),
    client: top.text('client', { required: false }),
    team: top.text('team', { required: false }),
    start: top.day('start'),
  };
  plan.breaks = top.tables('break').map((b, i) => {
    const t = reader(b, `break ${i + 1}`, 'break', problems);
    if (!t) return null;
    const found = { name: t.text('name'), from: t.day('from'), to: t.day('to') };
    if (found.from && found.to && found.to < found.from) problems.push(`break ${i + 1} (${found.name}): it ends before it starts`);
    return found;
  });
  plan.phases = top.tables('phase').map((p, i) => {
    const t = reader(p, `phase ${i + 1}`, 'phase', problems);
    return t && { number: t.whole('number', { max: 99 }), name: t.text('name'), start_week: t.whole('start_week') };
  });
  const numbers = new Set(plan.phases.filter(Boolean).map((p) => p.number));
  const phaseOf = (t, where, required) => {
    const n = t.whole('phase', { required, max: 99 });
    if (n !== null && !numbers.has(n)) problems.push(`${where}: there is no phase ${n}`);
    return n;
  };
  const seen = new Set();
  plan.milestones = top.tables('milestone').map((m, i) => {
    const where = `milestone ${m?.id ?? i + 1}`;
    const t = reader(m, where, 'milestone', problems);
    if (!t) return null;
    const found = {
      id: t.text('id'),
      name: t.text('name'),
      kind: t.oneOf('kind', ['milestone', 'input']),
      phase: phaseOf(t, where, true),
      week: t.whole('week'),
      date: t.day('date', { required: false }),
      status: t.oneOf('status', Object.keys(MILESTONE_STATUSES), 'todo'),
      done_on: t.day('done_on', { required: false }),
      notes: t.text('notes', { required: false }),
    };
    if (seen.has(found.id)) problems.push(`${where}: its id is used more than once`);
    seen.add(found.id);
    if (found.status === 'done' && !found.done_on) problems.push(`${where}: it’s done, so done_on should say the day it was`);
    if (found.status === 'todo' && found.done_on) problems.push(`${where}: done_on is set but its status isn’t done`);
    return found;
  });
  plan.dependencies = top.tables('dependency').map((d, i) => {
    const where = `dependency ${i + 1}${typeof d?.name === 'string' ? ` (${clean(d.name)})` : ''}`;
    const t = reader(d, where, 'dependency', problems);
    return t && {
      name: t.text('name'),
      source: t.text('source'),
      needed: t.text('needed'),
      blocks: t.text('blocks', { required: false }),
      risk: t.whole('risk', { max: 3 }),
      status: t.oneOf('status', DEPENDENCY_STATUSES),
      notes: t.text('notes', { required: false }),
    };
  });
  plan.workstreams = top.tables('workstream').map((w, i) => {
    const where = `workstream ${typeof w?.name === 'string' ? clean(w.name) : i + 1}`;
    const t = reader(w, where, 'workstream', problems);
    if (!t) return null;
    return {
      name: t.text('name'),
      phase: phaseOf(t, where, false),
      note: t.text('note', { required: false }),
      intro: t.text('intro', { required: false }),
      items: t.tables('item').map((it, j) => {
        const at = `${where}, item ${typeof it?.name === 'string' ? clean(it.name) : j + 1}`;
        const u = reader(it, at, 'item', problems);
        if (!u) return null;
        const weeksText = u.text('weeks', { required: false });
        let weeks = null;
        if (weeksText) {
          const m = WEEKS_RE.exec(weeksText);
          const from = m ? Number(m[1]) : 0;
          const to = m ? Number(m[2] ?? m[1]) : 0;
          if (!m || from < 1 || to < from || to > 520) problems.push(`${at}: weeks should look like "3" or "3-6", running forwards from week 1`);
          else weeks = [from, to];
        }
        // An item's own dates, the plan tool's `from` and `to` (v0.2.0), are its span as they are.
        const from = u.day('from', { required: false });
        const to = u.day('to', { required: false });
        if (from && to && to < from) problems.push(`${at}: it ends before it starts`);
        return {
          name: u.text('name'),
          weeks,
          dates: from || to ? [from ?? to, to ?? from] : null,
          status: u.oneOf('status', Object.keys(ITEM_STATUSES), 'todo'),
          risk: u.whole('risk', { required: false, max: 3 }),
          owner: u.text('owner', { required: false }),
          spec: u.text('spec', { required: false }),
          notes: u.text('notes', { required: false }),
          done: u.text('done', { required: false }),
          result: u.text('result', { required: false }),
          updated: u.day('updated', { required: false }),
          why: u.text('why', { required: false }),
          decision: u.text('decision', { required: false }),
          session: u.text('session', { required: false }),
        };
      }),
    };
  });
  plan.decisions = top.tables('decision').map((d, i) => {
    const t = reader(d, `decision ${i + 1}`, 'decision', problems);
    return t && { name: t.text('name'), meaning: t.text('meaning') };
  });
  return problems.length ? { error: `The plan doesn’t load: ${problems.join('; ')}.` } : { value: plan };
}

// ---- the Tracker it becomes ----------------------------------------------------------------

/** The Tracker's limits on what it keeps here (TRACKER_FIELDS, PROJECT_SAYS). */
const LIMIT = { note: 1000, name: 100, summary: 300 };

/** Text cut to `max` at a word, with an ellipsis, when it's longer. */
const cut = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…`);

/**
 * A plan (its TOML, parsed) as a Tracker: `{ value: { export, settings, people, said } }` or
 * `{ error }`. `export` is what `planTrackerImport` takes (and `scripts/tracker-import.js`, and the
 * Tracker's own Import); `settings` the project's, for `PUT /api/project`; `people` the people map
 * to fill in, one key per owner the plan names; `said` what was made of anything that didn't fit
 * a field of its own, in words. `client` names who supplies the inputs when the plan doesn't.
 * `modules`, the Tracker's: what each makes of the plan's dependencies and decisions (`plan`).
 */
export function planToTracker(raw, { takenAt = new Date().toISOString(), client: clientName = '', modules = [] } = {}) {
  const read = readPlan(raw);
  if (read.error) return read;
  const plan = read.value;
  const said = [];
  const client = clean(clientName) || plan.client;
  const who = client || 'the client';
  const cal = planCalendar(plan);
  const numbers = new Set(plan.phases.map((p) => p.number));
  const phaseName = (n) => {
    if (n === null) return 'no phase';
    const p = plan.phases.find((x) => x.number === n);
    return p.name.toLowerCase() === `phase ${n}` ? p.name : `Phase ${n} (${p.name})`;
  };
  const doc = (id, data) => ({ id, version: 1, updatedAt: takenAt, data: { ...data, createdAt: takenAt, updatedAt: takenAt, setBy: 'person', proposed: false } });
  const range = (a, b) => (a === b ? `week ${a}` : `weeks ${a}–${b}`);

  // Owners: each a people key, for the import's people map.
  const owners = new Map();
  const ownerIds = new Set();
  for (const w of plan.workstreams) for (const item of w.items) if (item.owner && !owners.has(item.owner)) owners.set(item.owner, uniqueId('p', item.owner, ownerIds).slice(2));

  const goals = [];
  const tasks = [];
  const goalIds = new Set();
  const taskIds = new Set();
  plan.workstreams.forEach((w, i) => {
    const goal = uniqueId('g', w.name, goalIds);
    const off = cal.offset(w.phase);
    const spans = [];
    for (const item of w.items) {
      const span = item.dates
        ? { start: item.dates[0], end: item.dates[1] }
        : item.weeks ? { start: cal.monday(item.weeks[0] + off), end: cal.friday(item.weeks[1] + off) } : null;
      if (span) spans.push(span);
      // Its done check, last result and session are the task's own fields. The Tracker has no
      // field for why it is there or the decision behind it, so each is said under What.
      const said = [item.why && `Why: ${item.why}`, item.decision && `Decision: ${item.decision}`].filter(Boolean);
      let what = [item.spec, ...said].filter(Boolean).join('\n\n');
      let note = [item.status === 'blocked' ? 'Blocked, as the plan has it.' : '', item.notes].filter(Boolean).join(' ');
      if (note.length > LIMIT.note) {
        what = [what, `Notes: ${note}`].filter(Boolean).join('\n\n');
        note = 'The plan’s notes on this are longer than a note holds: they’re under What, after the spec.';
      }
      tasks.push(doc(uniqueId('t', item.name, taskIds), {
        title: item.name,
        what,
        goal,
        owner: item.owner ? owners.get(item.owner) : '',
        status: ITEM_STATUSES[item.status],
        week: span ? isoWeek(span.start) : '',
        start: span?.start ?? '',
        end: span?.end ?? '',
        priority: '',
        note,
        parts: [],
        waitsOn: [],
        doneCheck: item.done ?? '',
        result: item.result ?? '',
        resultOn: item.updated ?? '',
        session: item.session ?? '',
        risk: item.risk,
        src: `The plan: ${phaseName(w.phase)}, ${item.weeks ? range(...item.weeks) : item.dates ? `${item.dates[0]} to ${item.dates[1]}` : 'not scheduled'}`,
      }));
    }
    const from = spans.map((s) => s.start).sort()[0] ?? '';
    const to = spans.map((s) => s.end).sort().at(-1) ?? '';
    goals.push(doc(goal, {
      name: w.name,
      means: w.intro,
      from,
      to,
      color: (i % 8) + 1,
      order: i + 1,
      note: w.note,
      src: `The plan: ${phaseName(w.phase)}`,
    }));
  });

  const dateIds = new Set();
  const milestones = plan.milestones.map((m) => {
    const id = TRACKER_ID_RE.test(`m-${m.id}`) && !dateIds.has(`m-${m.id}`) ? (dateIds.add(`m-${m.id}`), `m-${m.id}`) : uniqueId('m', m.name, dateIds);
    const due = m.date ?? cal.friday(m.week + cal.offset(m.phase));
    return doc(id, {
      title: m.name,
      date: due,
      kind: 'target',
      status: MILESTONE_STATUSES[m.status],
      hitOn: m.done_on ?? '',
      notes: [m.kind === 'input' ? `An input: ${who} supplies it.` : '', m.notes].filter(Boolean).join(' '),
      src: `The plan: ${phaseName(m.phase)}, week ${m.week}, ${m.date ? 'on a day of its own' : 'by its Friday'}`,
    });
  });

  // What the modules make of the plan's dependencies and decisions: collections of the export's own, each after the
  // one it names, and words; what none takes is said not to be kept.
  const made = modules.flatMap((m) => (m.plan ? [m.plan({ plan, doc, uniqueId, neededDay, cal, numbers, client, cut, noteMax: LIMIT.note })] : []));
  for (const m of made) said.push(...m.said);
  const taken = new Set(made.flatMap((m) => m.takes));
  const dropped = [['dependencies', plan.dependencies.length], ['decisions', plan.decisions.length]].filter(([part, n]) => n && !taken.has(part));
  const one = dropped.length === 1 && dropped[0][1] === 1;
  if (dropped.length) said.push(`The plan’s ${dropped.map(([part, n]) => `${n} ${n === 1 ? part.replace(/ies$/, 'y').replace(/s$/, '') : part}`).join(' and ')} ${one ? 'isn’t' : 'aren’t'} kept: this Tracker has no place for ${one ? 'it' : 'them'}.`);

  const phases = plan.phases.slice().sort((a, b) => a.start_week - b.start_week);
  const phasesText = phases.length > 1 ? phases.map((p) => `${p.name} from week ${p.start_week}.`).join(' ') : '';
  const summary = [plan.summary, phasesText].filter(Boolean).join(' ');
  if (summary.length > LIMIT.summary) said.push(`The summary is cut to the Tracker’s ${LIMIT.summary} characters; the whole of it is in the plan.`);
  if (plan.title.length > LIMIT.name) said.push(`The plan’s title is cut to a project name’s ${LIMIT.name} characters.`);
  const holds = plan.breaks.map((b) => ({ from: b.from, to: b.to, label: cut(b.name, 100) }));
  // The Tracker takes a week out when its Monday is in a hold; the plan, when three of its working days are.
  for (const b of plan.breaks) {
    for (let monday = mondayOf(b.from); monday <= b.to; monday = addDays(monday, 7)) {
      const tracker = monday >= b.from && monday <= b.to;
      if (tracker !== cal.inBreak(monday)) said.push(`The week of ${monday} is ${cal.inBreak(monday) ? 'in' : 'out of'} the plan’s ${b.name} but ${tracker ? 'in' : 'out of'} the Tracker’s hold (a Monday in it), so the Tracker numbers the weeks after it one ${tracker ? 'lower' : 'higher'} than the plan does; the items’ dates are the plan’s.`);
    }
  }
  if (plan.start !== cal.first) said.push(`The plan starts on ${plan.start}; the Tracker’s week 1 starts on that week’s Monday, ${cal.first}.`);

  const people = [...owners].map(([name, key], i) => doc(key, { name, order: i + 1 }));
  const exported = {
    takenAt,
    mode: 'daily',
    from: `The plan: ${plan.title}`,
    collections: Object.fromEntries(
      placeAfter(
        [['goals', goals], ['tasks', tasks], ['milestones', milestones], ['people', people], ['weeks', []], ['meta', []]],
        made.flatMap((m) => m.collections),
      ),
    ),
  };
  const settings = { name: cut(plan.title, LIMIT.name), summary: cut(summary, LIMIT.summary), client, planOwner: plan.team, start: cal.first, holds };
  // What's made is checked as the import and the settings will check it, so it never fails there.
  const imports = planTrackerImport(exported, new Map(), modules);
  if (imports.error) return { error: `The plan can’t be a Tracker as it is: ${imports.error}` };
  const saves = parseProjectSettings({ ...settings, ifVersion: 0 }, modules);
  if (saves.error) return { error: `The plan’s settings can’t be the project’s: ${saves.error}` };
  return {
    value: {
      export: exported,
      settings,
      people: Object.fromEntries([...owners].map(([name, key]) => [key, `<${name}: their id here, a login’s id or their email>`])),
      said,
    },
  };
}
