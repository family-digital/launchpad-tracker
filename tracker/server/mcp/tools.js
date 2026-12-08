// The Tracker's MCP tools, one definition for both ways a client reaches them: the stdio server
// on a person's own machine (`mcp/server.js`, over the network with `httpApi`) and the endpoint
// every Tracker serves (`http.js`, its calls run inside the Tracker's own app). **Every tool is
// the Tracker's own REST calls made with the caller's key**, so what a tool may do is exactly what
// the key may do: each tool names the ability it needs and is offered only to a key that has it,
// and the calls refuse the rest anyway. Its arguments are checked against its schema first
// (`schema.js`), then again by the calls. Node's own modules only.
import { MODULES } from '../modules.js';
import { THIS_MACHINE } from '../personalKeys.js';
import { itemsOf } from '../tracker/model.js';
import { argumentsRefusal } from './schema.js';
import { findIn, itemOf, myTasksOf, openAlerts, overviewOf, taskBrief } from './summary.js';
import { saidError } from './protocol.js';

/** An item's kind (of those a Tracker's `items` hold: `itemsOf`) and its id, as the tools take them; a module's tools are given them (`schema`). */
export const kindSchema = (items) => ({ type: 'string', enum: [...items.kinds], description: items.said.kind });
export const ID = { type: 'string', minLength: 1, maxLength: 100 };
const DAY = { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', description: 'a day, YYYY-MM-DD' };
const NONE = { type: 'object', properties: {}, additionalProperties: false };
/** Why, as a tool takes it: kept in the task's history with the change. */
const BECAUSE = { type: 'string', minLength: 1, maxLength: 1000, description: 'why, in your words: kept in the task’s history with the change' };
const TASK_STATUSES = ['todo', 'doing', 'qa', 'approved', 'done', 'decide'];
/** What a refusal a reason would get past adds, so the agent knows it may give one. */
const OVERRIDE_HINT = 'Say why (because) to do it anyway; the reason is kept in the task’s history.';

/** A tool's answer: its text, or its refusal in the Tracker's own words. */
const said = (text) => ({ content: [{ type: 'text', text }] });
const refused = (text) => ({ content: [{ type: 'text', text }], isError: true });

/** A call's answer as the tools read it, from its status and its body's text: `{ status, body }`, a body that isn't JSON kept as its first words. */
export function answerOf(status, text) {
  try {
    return { status, body: text ? JSON.parse(text) : null };
  } catch {
    return { status, body: { error: text.slice(0, 300) } };
  }
}

/**
 * Why a key may not be sent to the Tracker at `url`, in words, or null: it goes over https, or over plain http to this
 * machine alone (localhost, 127.0.0.1 or [::1]), so it never crosses the network readable. The session command line
 * (`src/launchpad_tracker/tracker.py`, `Tracker`) holds the same rule.
 */
export function keyAddressRefusal(url) {
  let parts = null;
  try {
    parts = new URL(url);
  } catch {
    // Said below, as any other address that isn't a Tracker's.
  }
  if (!parts || !['http:', 'https:'].includes(parts.protocol) || !parts.hostname) return `TRACKER_URL should be the Tracker’s address, https://…, not ${JSON.stringify(String(url))}.`;
  if (parts.protocol === 'http:' && !THIS_MACHINE.includes(parts.hostname)) return `${url} is not https: a key is never sent in the clear. Use its https address.`;
  return null;
}

/**
 * The Tracker at `url` over the network, as `key`'s person: `{ base, api }` for `createTools`. An address a key may
 * not go to (`keyAddressRefusal`) throws, before any call. `fetch` is a test's to give.
 */
export function httpApi({ url, key, fetch = globalThis.fetch }) {
  const refused = keyAddressRefusal(url);
  if (refused) throw new Error(refused);
  const base = new URL(url).origin;
  async function api(method, path, body) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return answerOf(res.status, await res.text());
  }
  return { base, api };
}

/**
 * The tools over a Tracker whose pages are at `base`, its calls made by `api(method, path, body)`
 * (`{ status, body }`) as the key's person. `me` is that person as `/api/me` answers them, when
 * the caller knows it already (else it is asked once), and `here` what this Tracker says of itself
 * as `/api/me` does (else `/api/me`'s answer), whose module tools (server/modules.js, `tools`) each
 * say whether this Tracker offers them, since a tool that can't work isn't offered. `trouble(err)`
 * says what a call that failed to run says (the Tracker unreachable, or our own fault). `modules`
 * are this Tracker's (a test's own), and `options` their tools' own, a test's to give.
 */
export function createTools({ api, base, me = null, here, trouble = (err) => `The Tracker couldn’t be reached: ${err.message}`, now = () => new Date(), modules = MODULES, ...options }) {
  const items = itemsOf(modules);
  const KIND = kindSchema(items);
  const ok = (answer, status = 200) => answer.status === status;
  const words = (answer) => answer.body?.error ?? `The Tracker answered ${answer.status}.`;
  /** A refusal's words, and the hint when a reason (`because`) would get past it. */
  const wordsOr = (answer) => (answer.body?.overridable ? `${words(answer)} ${OVERRIDE_HINT}` : words(answer));

  let person = me;
  let hereSaid = here;
  const whoAmI = async () => {
    if (person) return person;
    let answer;
    try {
      answer = await api('GET', '/api/me');
    } catch (err) {
      throw saidError(trouble(err));
    }
    if (!ok(answer) || !answer.body?.person) throw saidError(answer.status === 401 ? words(answer) : 'This key opens no one: make a new one on the Tracker’s page.');
    person = answer.body.person;
    hereSaid ??= answer.body;
    return person;
  };

  const TOOLS = [
    {
      name: 'tracker_overview',
      ability: 'tracker.read',
      description: 'The project in brief: its goals and tasks by status, this week’s work and who has it, proposals waiting, the open alerts and the agent’s last run. Start here.',
      inputSchema: NONE,
      async run() {
        const [tracker, project, alerts] = await Promise.all([api('GET', '/api/tracker'), api('GET', '/api/project'), api('GET', '/api/alerts')]);
        for (const a of [tracker, project, alerts]) if (!ok(a)) return refused(words(a));
        return said(overviewOf({ tracker: tracker.body, project: project.body, alerts: alerts.body.alerts, base, today: now().toISOString().slice(0, 10), items }));
      },
    },
    {
      name: 'tracker_alerts',
      ability: 'tracker.read',
      description: `What isn’t right on the project now: ${[...modules.flatMap((m) => m.alerts?.said?.tools ?? []), 'work behind target or gone quiet'].join(', ')}, and what the agent raised. Each with its link.`,
      inputSchema: NONE,
      async run() {
        const answer = await api('GET', '/api/alerts');
        if (!ok(answer)) return refused(words(answer));
        const open = openAlerts(answer.body.alerts, base);
        return said(open.length ? open.map((a) => `- ${a.words}${a.link ? ` (${a.link})` : ''}`).join('\n') : 'No open alerts.');
      },
    },
    {
      name: 'tracker_find',
      ability: 'tracker.read',
      description: `Finds ${items.said.items} whose words hold every word given. Answers each one’s kind, id, title, status and link.`,
      inputSchema: { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: 200 } }, required: ['text'], additionalProperties: false },
      async run({ text }) {
        const answer = await api('GET', '/api/tracker');
        if (!ok(answer)) return refused(words(answer));
        const found = findIn(answer.body, text, base, items);
        return said(found.length ? JSON.stringify(found, null, 2) : `Nothing on the Tracker holds “${text}”.`);
      },
    },
    {
      name: 'tracker_item',
      ability: 'tracker.read',
      description: 'One item, every field, with its comments.',
      inputSchema: { type: 'object', properties: { kind: KIND, id: ID }, required: ['kind', 'id'], additionalProperties: false },
      async run({ kind, id }) {
        const [tracker, comments] = await Promise.all([api('GET', '/api/tracker'), api('GET', `/api/tracker/comments?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`)]);
        if (!ok(tracker)) return refused(words(tracker));
        if (!ok(comments)) return refused(words(comments));
        const text = itemOf({ tracker: tracker.body, kind, id, comments: comments.body.comments, base, items });
        return text ? said(text) : refused('There’s no such item in the Tracker.');
      },
    },
    {
      name: 'tracker_comment',
      ability: 'comment.write',
      description: 'Comments on an item, as you: the team sees it on the item.',
      inputSchema: { type: 'object', properties: { kind: KIND, id: ID, body: { type: 'string', minLength: 1, maxLength: 2000 } }, required: ['kind', 'id', 'body'], additionalProperties: false },
      async run({ kind, id, body }) {
        const answer = await api('POST', '/api/tracker/comments', { kind, id, body });
        return ok(answer, 201) ? said(`Commented on ${kind} ${id}.`) : refused(words(answer));
      },
    },
    {
      name: 'tracker_add_task',
      ability: 'item.write',
      description: 'Adds a task, as you. Fields by the Tracker’s names: title (required), what, goal (a goal’s id), owner (a team member’s id, from tracker_overview’s or tracker_item’s data), status (todo, doing, qa for ready for QA, approved, done, decide), week (YYYY-Www), start and end (YYYY-MM-DD), priority (high, low), note, doneCheck (the check that says it is finished).',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 300 },
          what: { type: 'string', maxLength: 4000 },
          goal: ID,
          owner: ID,
          status: { type: 'string', enum: ['todo', 'doing', 'qa', 'approved', 'done', 'decide'] },
          week: { type: 'string', pattern: '^[0-9]{4}-W[0-9]{2}$', description: 'an ISO week, YYYY-Www' },
          start: DAY,
          end: DAY,
          priority: { type: 'string', enum: ['high', 'low'] },
          note: { type: 'string', maxLength: 1000 },
          doneCheck: { type: 'string', maxLength: 2000 },
        },
        required: ['title'],
        additionalProperties: false,
      },
      async run(fields) {
        const answer = await api('POST', '/api/tracker/tasks', fields);
        return ok(answer, 201) ? said(`Added task ${answer.body.id}: ${answer.body.title} (${base}/?task=${answer.body.id}).`) : refused(words(answer));
      },
    },
    {
      name: 'tracker_change',
      ability: 'item.write',
      description: 'Changes the fields given of an item, as you, from the version it has now (read first, so a change someone made since isn’t overwritten). Fields by the Tracker’s names; null or "" clears one. Accepting the agent’s proposal is { proposed: false }. because says why, kept in its history; changing a task’s done check once it has one needs it. A task’s status is better changed with tracker_task_status.',
      inputSchema: { type: 'object', properties: { kind: KIND, id: ID, fields: { type: 'object', minProperties: 1 }, because: BECAUSE }, required: ['kind', 'id', 'fields'], additionalProperties: false },
      async run({ kind, id, fields, because }) {
        const read = await api('GET', '/api/tracker');
        if (!ok(read)) return refused(words(read));
        const item = read.body[kind].find((i) => i.id === id);
        if (!item) return refused('There’s no such item in the Tracker.');
        const answer = await api('PATCH', `/api/tracker/${kind}/${encodeURIComponent(id)}`, { ...fields, ifVersion: item.version, ...(because ? { because } : {}) });
        if (ok(answer)) return said(`Changed ${kind} ${id}; it is version ${answer.body.version} now.`);
        return refused(answer.body?.item ? `${words(answer)} It is now: ${JSON.stringify(answer.body.item)}` : words(answer));
      },
    },
    {
      name: 'tracker_my_tasks',
      ability: 'task.own',
      description: 'Your tasks: those you own that aren’t done, being done first, then those ready to take. Each with its id, status, whether it is ready, its done check and its link.',
      inputSchema: NONE,
      async run() {
        const { id } = await whoAmI();
        const answer = await api('GET', '/api/tracker');
        if (!ok(answer)) return refused(words(answer));
        const mine = myTasksOf(answer.body, id, base);
        return said(mine.length ? JSON.stringify(mine, null, 2) : 'You own no task that isn’t done. tracker_next_task finds one ready to take.');
      },
    },
    {
      name: 'tracker_next_task',
      ability: 'item.write',
      description: 'The next task ready to take: one given to you first, else the first in the plan’s order. Ready means to do, in the plan, with a done check, and waiting on nothing still being built.',
      inputSchema: NONE,
      async run() {
        const answer = await api('GET', '/api/tracker/next');
        if (!ok(answer)) return refused(words(answer));
        return said(answer.body.task ? JSON.stringify(taskBrief(answer.body.task, base), null, 2) : 'Nothing is ready to take.');
      },
    },
    {
      name: 'tracker_take_task',
      ability: 'item.write',
      description:
        'Takes a task to work on: it becomes doing, with you its owner. A ready task is taken as it is; taking one you have changes nothing. Saying why (because) also takes one that waits on an open task (its waits stay), needs a decision, or someone else has; the reason is kept in its history. Nothing takes a task that is proposed, removed or has no done check.',
      inputSchema: { type: 'object', properties: { id: ID, because: BECAUSE }, required: ['id'], additionalProperties: false },
      async run({ id, because }) {
        const answer = await api('POST', `/api/tracker/tasks/${encodeURIComponent(id)}/take`, because ? { because } : undefined);
        if (!ok(answer)) return refused(wordsOr(answer));
        return said(`You have task ${id} now: ${answer.body.status}. It is finished when: ${answer.body.doneCheck}`);
      },
    },
    {
      name: 'tracker_finish_task',
      ability: 'item.write',
      description:
        'Finishes a task with its done check’s result in a line: done, or ready for QA (status qa) or approved where the project has those steps. One you haven’t taken is taken first, as tracker_take_task takes it (because says why, where taking it needs a reason). Never without a result, and never a task with no done check.',
      inputSchema: {
        type: 'object',
        properties: { id: ID, result: { type: 'string', minLength: 1, maxLength: 1000 }, status: { type: 'string', enum: ['done', 'qa', 'approved'] }, because: BECAUSE },
        required: ['id', 'result'],
        additionalProperties: false,
      },
      async run({ id, ...finish }) {
        const answer = await api('POST', `/api/tracker/tasks/${encodeURIComponent(id)}/finish`, finish);
        return ok(answer) ? said(`Finished task ${id}: ${answer.body.status}, “${answer.body.result}”.`) : refused(wordsOr(answer));
      },
    },
    {
      name: 'tracker_task_status',
      ability: 'item.write',
      description:
        'Changes a task’s status, saying why (because), which is kept in its history. doing takes it (as tracker_take_task with because); todo and decide leave no one doing it; qa, approved and done need a done check and a result (result, or the one it has). result also records the done check’s last result with any status.',
      inputSchema: {
        type: 'object',
        properties: { id: ID, status: { type: 'string', enum: TASK_STATUSES }, because: BECAUSE, result: { type: 'string', minLength: 1, maxLength: 1000 } },
        required: ['id', 'status', 'because'],
        additionalProperties: false,
      },
      async run({ id, ...change }) {
        const answer = await api('POST', `/api/tracker/tasks/${encodeURIComponent(id)}/status`, change);
        return ok(answer) ? said(`Task ${id} is ${answer.body.status} now, because: ${change.because}`) : refused(words(answer));
      },
    },
  ];
  // Each module's tools, each after the tool it names (none: at the end).
  const schema = { KIND, ID };
  for (const tool of modules.flatMap((m) => m.tools?.({ api, base, now, said, refused, ok, words, wordsOr, schema, options }) ?? [])) {
    const at = TOOLS.findIndex((t) => t.name === tool.after);
    TOOLS.splice(at === -1 ? TOOLS.length : at + 1, 0, tool);
  }

  return {
    /** Every tool's name and the ability it needs, whoever asks: the docs' table, held to by the tests. */
    abilities: () => Object.fromEntries(TOOLS.map((t) => [t.name, t.ability])),
    /** The tools this key's person may use: each one whose ability they have, and a module's only where this Tracker offers it. */
    async list() {
      const { abilities } = await whoAmI();
      return TOOLS.filter((t) => abilities.includes(t.ability) && (!t.offered || t.offered(hereSaid))).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
    },
    /** One tool run, its arguments checked first; a tool not offered to this person is refused. */
    async call(name, args) {
      const offered = (await this.list()).some((t) => t.name === name);
      const tool = TOOLS.find((t) => t.name === name);
      if (!offered) return refused(`There’s no tool ${String(name).slice(0, 100)} for you here.`);
      const wrong = argumentsRefusal(tool.inputSchema, args);
      if (wrong) return refused(wrong);
      try {
        return await tool.run(args);
      } catch (err) {
        return refused(trouble(err));
      }
    },
  };
}

