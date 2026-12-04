// What the Tracker's MCP tools say back to a model, pure: the plan in brief,
// an item's link, a search over the items, a person's own tasks. The Tracker
// answers the data; these only shape it into words a model reads. `items` are
// the kinds of item the Tracker holds (`itemsOf`): their words and links.
import { itemsOf } from '../tracker/model.js';

const PLAIN = itemsOf();

/** A day's ISO week, "2026-W47" (the Tracker's `week` field). */
export function weekKey(day) {
  const t = Date.parse(`${day}T00:00:00Z`);
  const wd = (new Date(t).getUTCDay() + 6) % 7;
  const thu = t + (3 - wd) * 86_400_000;
  const y = new Date(thu).getUTCFullYear();
  const jan4 = Date.UTC(y, 0, 4);
  const jan4Mon = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * 86_400_000;
  return `${y}-W${String(1 + Math.round((thu - jan4Mon - 3 * 86_400_000) / (7 * 86_400_000))).padStart(2, '0')}`;
}

/** An item's address on the Tracker's page. */
export const linkOf = (base, kind, item, items = PLAIN) => `${base}${items.link(kind, item)}`;

const titleOf = (item) => item.title ?? item.name ?? item.id;

/** The alerts still open (`GET /api/alerts`' answer), each with its words, kind and full link. */
export const openAlerts = (alerts, base) =>
  alerts.filter((a) => !a.resolvedAt).map((a) => ({ words: a.words, kind: a.kind, raisedAt: a.raisedAt, link: a.href ? (a.href.startsWith('/') ? `${base}${a.href}` : a.href) : null }));
const live = (items) => items.filter((i) => !i.removed && !i.proposed);

/** The plan in brief: the project, this week's work by owner, how much is done, what was proposed, the open alerts, the agent's last word. */
export function overviewOf({ tracker, project, alerts, base, today, items = PLAIN }) {
  const names = tracker.names ?? {};
  const tasks = live(tracker.tasks);
  const week = weekKey(today);
  const thisWeek = tasks.filter((t) => t.week === week);
  const count = (list, status) => list.filter((t) => t.status === status).length;
  const lines = [`${project.name}${project.client ? ` (for ${project.client})` : ''}: ${tracker.goals.filter((g) => !g.removed).length} goals, ${tasks.length} tasks (${count(tasks, 'done')} done, ${count(tasks, 'doing')} in progress, ${count(tasks, 'todo')} not started, ${count(tasks, 'decide')} to decide).`];
  lines.push('', `This week (${week}): ${thisWeek.length ? '' : 'nothing planned.'}`);
  for (const t of thisWeek) lines.push(`- [${t.status}] ${t.title}${t.owner ? `, ${names[t.owner] ?? 'someone'}` : ', no owner'} (${linkOf(base, 'tasks', t)})`);
  const proposed = items.kinds.flatMap((kind) => tracker[kind]).filter((i) => i.proposed && !i.removed).length;
  if (proposed) lines.push('', `${proposed} proposal${proposed === 1 ? '' : 's'} from the agent waiting for someone to accept or drop.`);
  const open = openAlerts(alerts, base);
  lines.push('', open.length ? `Open alerts (${open.length}):` : 'No open alerts.');
  for (const a of open.slice(0, 10)) lines.push(`- ${a.words}${a.link ? ` (${a.link})` : ''}`);
  if (tracker.run?.note) lines.push('', `The agent's last run (${tracker.run.ranAt?.slice(0, 10)}): ${tracker.run.note}`);
  return lines.join('\n');
}

/** Items whose words hold every word of `text`, any kind, removed ones left out: `[{ kind, id, title, status, link }]`, at most 25. */
export function findIn(tracker, text, base, items = PLAIN) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const found = [];
  for (const kind of items.kinds) {
    for (const item of tracker[kind]) {
      if (item.removed) continue;
      const hay = [item.title, item.name, item.what, item.means, item.note, item.notes, item.id].filter(Boolean).join(' ').toLowerCase();
      if (words.every((w) => hay.includes(w))) found.push({ kind, id: item.id, title: titleOf(item), status: item.status ?? null, proposed: item.proposed === true, link: linkOf(base, kind, item, items) });
    }
  }
  return found.slice(0, 25);
}

/** One item and its comments, in words. */
export function itemOf({ tracker, kind, id, comments, base, items = PLAIN }) {
  const item = tracker[kind]?.find((i) => i.id === id);
  if (!item) return null;
  const names = tracker.names ?? {};
  const shown = Object.fromEntries(Object.entries(item).filter(([, v]) => v !== null && v !== false && !(Array.isArray(v) && !v.length)));
  const lines = [`${items.nouns[kind]} ${id}: ${titleOf(item)} (${linkOf(base, kind, item, items)})`, JSON.stringify(shown, null, 2)];
  lines.push('', comments.length ? 'Comments:' : 'No comments.');
  for (const c of comments) lines.push(`- ${names[c.author] ?? 'Someone'}${c.resolved ? ' (resolved)' : ''}: ${c.body}`);
  return lines.join('\n');
}

/** A task as the work tools answer it: what a model needs to take it and finish it. */
export const taskBrief = (task, base) => ({
  id: task.id,
  title: task.title,
  status: task.status,
  ready: task.ready === true,
  doneCheck: task.doneCheck ?? null,
  what: task.what ?? null,
  goal: task.goal ?? null,
  end: task.end ?? null,
  waitsOn: task.waitsOn ?? [],
  link: linkOf(base, 'tasks', task),
});

/** The tasks of the work still to finish, in the order to look at them: being done, ready, to do, to decide, then built and waiting on someone. */
const WORK_ORDER = ['doing', 'ready', 'todo', 'decide', 'qa', 'approved'];
const placeOf = (task) => WORK_ORDER.indexOf(task.status === 'todo' && task.ready ? 'ready' : task.status);

/** `personId`'s own tasks not done and not removed, `taskBrief`s in `WORK_ORDER`, at most 50. */
export function myTasksOf(tracker, personId, base) {
  return tracker.tasks
    .filter((t) => t.owner === personId && !t.removed && t.status !== 'done')
    .sort((a, b) => placeOf(a) - placeOf(b))
    .slice(0, 50)
    .map((t) => taskBrief(t, base));
}
