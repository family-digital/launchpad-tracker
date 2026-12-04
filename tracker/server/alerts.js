// What isn't right, as rules (docs/API.md, "Alerts"). Pure: from the Tracker's
// one read, the project's settings and today, the alerts that hold, each with
// a stable key (its kind, its item and the date it concerns) so it is raised
// once and resolved once it no longer holds; where an alert's link goes; the
// Slack message a sweep sends; and the agent's own alert, checked. Each rule
// agrees with what the pages show (web/src/lib/tracker.ts): the same items
// count (neither removed nor proposed), the same states. A module may add rules
// of its own (server/modules.js, `alerts`): `modules`, the Tracker's.
import { isHidden, itemsOf } from './tracker/model.js';

/** Every kind of alert the plain Tracker has: the two its rules raise, and the agent's. */
export const ALERT_KINDS = Object.freeze(['behind', 'quiet', 'agent']);
/** Every kind of alert on a Tracker with `modules`: each module's (`alerts.kinds`), then the plain Tracker's. */
export const alertKindsOf = (modules = []) => [...modules.flatMap((m) => Object.keys(m.alerts?.kinds ?? {})), ...ALERT_KINDS];
/** A task in progress with no change for this many working days has gone quiet. */
export const QUIET_WORKDAYS = 5;

const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const utc = (day) => Date.parse(`${day}T00:00:00Z`);

/** A moment's day in UTC, `YYYY-MM-DD`: the day a sweep runs for. */
export const dayOf = (date) => new Date(date).toISOString().slice(0, 10);
/** The day `n` days after `day`. */
export const addDays = (day, n) => dayOf(utc(day) + n * DAY_MS);
/** "Nov 22". */
export const shortDay = (day) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;

const inHold = (day, holds) => holds.some((h) => day >= h.from && day <= h.to);

/**
 * The working days after `from` up to and including `to`: Monday to Friday,
 * outside the project's holds (no one is expected to move work in a holiday
 * hold). Counting stops at `cap`, so a change long ago costs no more than one
 * last week.
 */
export function workdaysAfter(from, to, holds = [], cap = Infinity) {
  let n = 0;
  for (let d = addDays(from, 1); d <= to && n < cap; d = addDays(d, 1)) {
    const weekday = new Date(utc(d)).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !inHold(d, holds)) n += 1;
  }
  return n;
}

/** Counted by the rules: neither removed nor only proposed (the pages' `live`). */
export const live = (x) => !x.removed && !x.proposed;

/**
 * Where an alert's item is on the Tracker, as a path its pages open: a task on the road, a goal's row; an item of a
 * module's where its `alerts.href` says; any other date opens its goal on the road (or the road).
 */
export function alertHref(itemKind, item, modules = []) {
  if (!itemKind || !item) return '/';
  const id = encodeURIComponent(item.id);
  if (itemKind === 'tasks') return `/?task=${id}`;
  if (itemKind === 'goals') return `/?goal=${id}`;
  for (const m of modules) {
    const href = m.alerts?.href?.(itemKind, item);
    if (href) return href;
  }
  return item.goal ? `/?goal=${encodeURIComponent(item.goal)}` : '/';
}

/** An alert of `kind` on `item` (of `itemKind`), keyed by what it `concerns`, linked where `alertHref` says on a Tracker with `modules`. */
const alertOf = (modules) => (kind, itemKind, item, concerns, words) => ({
  key: `${kind}:${itemKind}:${item.id}:${concerns}`,
  kind,
  itemKind,
  itemId: item.id,
  words,
  href: alertHref(itemKind, item, modules),
});

/**
 * The alerts that hold on `today` (`YYYY-MM-DD`, UTC), from `tracker` (the one
 * read's answer: its items and names) and `project` (its settings: the client's
 * name, the holds), on a Tracker with `modules`. Each:
 * `{ key, kind, itemKind, itemId, words, href }`. Each module's (`alerts.hold`,
 * given these and `alert`, `live`, `shortDay` and `addDays`) first, then:
 * - **behind**: a task past its own `end`, not done.
 * - **quiet**: a task in progress with no change for `QUIET_WORKDAYS` working days.
 */
export function alertsThatHold({ tracker, project = {}, today, modules = [] }) {
  const holds = Array.isArray(project.holds) ? project.holds : [];
  const owner = (t) => (t.owner && tracker.names?.[t.owner] ? ` Owner: ${tracker.names[t.owner]}.` : '');
  const tasks = (tracker.tasks ?? []).filter(live);
  const alert = alertOf(modules);
  const out = modules.flatMap((m) => m.alerts?.hold?.({ tracker, project, today, alert, live, shortDay, addDays }) ?? []);

  for (const t of tasks) {
    if (t.status === 'done') continue;
    if (t.end && t.end < today) out.push(alert('behind', 'tasks', t, t.end, `“${t.title}” was to end ${shortDay(t.end)} and isn’t done.${owner(t)}`));
    if (t.status === 'doing' && t.updatedAt) {
      const changed = dayOf(t.updatedAt);
      if (workdaysAfter(changed, today, holds, QUIET_WORKDAYS) >= QUIET_WORKDAYS) {
        out.push(alert('quiet', 'tasks', t, changed, `“${t.title}” has been in progress with no change since ${shortDay(changed)}.${owner(t)}`));
      }
    }
  }
  return out;
}

/**
 * What a sweep does to the alerts the rules raised: `holding` (what holds
 * now) against `open` (the rules' alerts not yet resolved, `{ key }`) and
 * `known` (every key ever raised, resolved or not). Raises what holds and was
 * never raised (an alert is raised once, so one resolved by hand or by an
 * earlier sweep isn't raised again for the same item and date), and resolves
 * what is open and no longer holds.
 */
export function sweepPlan({ holding, open, known }) {
  const now = new Set(holding.map((a) => a.key));
  const ever = new Set(known);
  return {
    raise: holding.filter((a) => !ever.has(a.key)),
    resolve: open.filter((a) => !now.has(a.key)).map((a) => a.key),
  };
}

/** Whether a sweep is due at `now`: from `hour` (UTC) on, each day. Whether today's has run is the store's to say. */
export const sweepDue = (now, hour) => new Date(now).getUTCHours() >= hour;

const SLACK_KIND = { behind: 'Behind', quiet: 'Gone quiet', agent: 'From the agent' };
/** Slack's mrkdwn treats these three as markup; everything else is text (api.slack.com/reference/surfaces/formatting#escaping). */
const slackText = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** Slack shows a message's `text` up to 40,000 characters; one sweep's stays well inside, its tail a link to the rest. */
const SLACK_MAX = 3500;

/**
 * One sweep's alerts as one Slack message (an incoming webhook's body):
 * each alert a line, its kind's word (a module's, `alerts.kinds`, for its own),
 * its words linking to its item on the Tracker at `appUrl`. Past `SLACK_MAX`
 * characters, the rest is one line linking to the Tracker.
 */
export function slackMessage({ alerts, appUrl, projectName, modules = [] }) {
  const said = { ...SLACK_KIND, ...Object.assign({}, ...modules.map((m) => m.alerts?.kinds ?? {})) };
  const head = `*${slackText(projectName)}*: ${alerts.length === 1 ? 'one thing needs' : `${alerts.length} things need`} attention`;
  const lines = [];
  let length = head.length;
  for (const [i, a] of alerts.entries()) {
    const line = `• ${said[a.kind]}: <${appUrl}${a.href}|${slackText(a.words)}>`;
    if (length + line.length + 1 > SLACK_MAX) {
      lines.push(`…and ${alerts.length - i} more on <${appUrl}/|the Tracker>`);
      break;
    }
    lines.push(line);
    length += line.length + 1;
  }
  return { text: [head, ...lines].join('\n') };
}

const KEY_RE = /^[a-z0-9][a-z0-9._:-]{0,119}$/;
export const ALERT_WORDS_MAX = 500;
/** What an alert's item is, on a Tracker whose items are `items` (`itemsOf`). */
const itemSaid = (items) => `An alert’s item is { kind: ${items.kinds.length > 1 ? `${items.kinds.slice(0, -1).join(', ')} or ${items.kinds.at(-1)}` : items.kinds[0]}, id }.`;

export const ALERT_SAYS = Object.freeze({
  shape: 'Send the alert as a JSON object: { key, words, item?, resolved? }.',
  key: 'An alert’s key is lower-case letters, digits and . _ : -, 1 to 120 of them, starting with a letter or digit: the same key for the same problem, so it is raised once.',
  words: `An alert’s words are what a person reads: 1 to ${ALERT_WORDS_MAX} characters.`,
  item: itemSaid(itemsOf()),
  resolved: 'resolved must be true or false.',
  noItem: 'That item isn’t in the Tracker.',
  noAlert: 'There’s no open alert of the agent’s with that key.',
});

/**
 * The agent's alert: `{ value: { key, words, itemKind, itemId, resolved } }`
 * or `{ error }`. Its key is the agent's (kept as `agent:<key>`, apart from the
 * rules' keys); raising one already raised changes nothing; `resolved: true`
 * resolves the open one with that key, and needs no words.
 */
export function parseAgentAlert(body, items = itemsOf()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: ALERT_SAYS.shape };
  const unknown = Object.keys(body).find((k) => !['key', 'words', 'item', 'resolved'].includes(k));
  if (unknown) return { error: `${unknown} isn’t a field of an alert.` };
  if (typeof body.key !== 'string' || !KEY_RE.test(body.key)) return { error: ALERT_SAYS.key };
  if (body.resolved !== undefined && typeof body.resolved !== 'boolean') return { error: ALERT_SAYS.resolved };
  const resolved = body.resolved === true;
  const words = typeof body.words === 'string' ? body.words.trim() : '';
  if (!resolved && (!words || words.length > ALERT_WORDS_MAX)) return { error: ALERT_SAYS.words };
  let item = null;
  if (body.item !== undefined && body.item !== null) {
    const { kind, id } = body.item;
    if (typeof body.item !== 'object' || !items.kinds.includes(kind) || typeof id !== 'string' || !id || id.length > 100 || Object.keys(body.item).some((k) => k !== 'kind' && k !== 'id')) {
      return { error: itemSaid(items) };
    }
    item = { kind, id };
  }
  return { value: { key: `agent:${body.key}`, words: words || null, itemKind: item?.kind ?? null, itemId: item?.id ?? null, resolved } };
}

const iso = (v) => (v ? new Date(v).toISOString() : null);

/**
 * The alerts (`alertAnswer`'s) a caller without `queue.read` reads, and the sweep's Slack message
 * says (a client does not see the engineering queue): none about an item
 * `hidden` (`queueHidden`'s, tracker/model.js) leaves out. An alert about no item stays.
 */
export const alertsWithout = (alerts, hidden) => alerts.filter((a) => !a.item || !isHidden(hidden, a.item.kind, a.item.id));

/** A stored alert as the calls answer it. */
export const alertAnswer = (row) => ({
  id: row.id,
  key: row.key,
  kind: row.kind,
  item: row.item_kind ? { kind: row.item_kind, id: row.item_id } : null,
  words: row.words,
  href: row.href,
  raisedBy: row.raised_by,
  raisedAt: iso(row.raised_at),
  resolvedAt: iso(row.resolved_at),
  sentAt: iso(row.sent_at),
  sendError: row.send_error ?? null,
});
