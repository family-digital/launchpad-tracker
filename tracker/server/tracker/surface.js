// The agent's surface: the Tracker as an agent runtime that drives its tools as
// surfaces reaches it. One `POST` of JSON to `/api/agent/surface`, behind the
// agent's key:
//
//   { "op": "describe" }                    -> { description, verbs: { name: { description, input_schema } } }
//   { "op": "invoke", "verb", "input" }     -> { output } | { error: { code, message, retryable, detail? } }
//
// Both answer 200: a runtime takes any other status for the surface being
// down, not for the call's own answer. The verbs are the agent's actions
// (`agentActions.js`), the same handlers its REST calls use; this is only
// their descriptions for a model, their input schemas (JSON Schema 2020-12,
// which a runtime may check before a call leaves it, and the actions' own
// rules check here), and the mapping of an answer to the protocol's.
import { ALERT_WORDS_MAX } from '../alerts.js';
import { MODULES } from '../modules.js';
import { TRACKER_ID_RE, TRACKER_RUN_MODES, itemsOf, listedWith, placeAfter, runFieldsOf } from './model.js';

const NOTHING = Object.freeze({ type: 'object', properties: {}, additionalProperties: false });

const TYPE_SAID = { text: 'text', date: 'YYYY-MM-DD', id: 'an id', bool: 'true/false', week: 'YYYY-Www', url: 'https://…', parts: '[{ t, s: todo|doing|done }]', ids: 'a list of task ids' };
/** Each kind's fields, from the one table of them (`itemsOf`'s `fields`), as a model reads them. */
const fieldsSaid = (items) =>
  items.kinds.map((kind) => {
    const fields = Object.entries(items.fields[kind]).map(([name, spec]) => {
      const type = spec.type === 'choice' ? spec.values.join('|') : spec.type === 'int' ? `${spec.min}–${spec.max}` : TYPE_SAID[spec.type];
      return `${name} (${type}${spec.required ? ', required' : ''})`;
    });
    return `${kind}: ${fields.join(', ')}`;
  }).join('. ');

/** A list in words: "a, b and c". */
const listed = listedWith('and');

/**
 * The surface's own description, and each verb's: what it does, for whoever calls it (often a model), on a Tracker
 * with `modules` (server/modules.js). The kinds of item it holds and their fields are `itemsOf`'s. What a module adds
 * to the project's settings (`settings.said`) and to a run (`run.said`: words for the read and for the run;
 * `run.fields`: each one's schema, after the field it names) is said where it belongs.
 */
export function surfaceOf(modules = []) {
  const items = itemsOf(modules);
  const datesSaid = modules.flatMap((m) => m.settings?.datesSaid ?? []);
  const alertsSaid = modules.flatMap((m) => m.alerts?.said?.rules ?? []);
  const settingsSaid = modules.flatMap((m) => m.settings?.said ?? []);
  const readSaid = modules.flatMap((m) => m.run?.said?.read ?? []);
  const runSaid = modules.flatMap((m) => m.run?.said?.run ?? []);
  const fields = runFieldsOf(modules);
  return Object.freeze({
  description:
    `This project’s Tracker: its ${items.said.holds}, and the alerts that tell people something isn’t right. Read it before changing it. Every change you make is marked as yours; you never change an item a person set (it answers conflict), anything you add is a proposal a person accepts (except done work nobody planned: \`extra: true\`, \`status: done\`), and you remove nothing.`,
  verbs: {
    read: {
      description: `Everything on the Tracker: ${listed(items.kinds)} (removed and proposed ones marked), the latest run${readSaid.map((w) => ` ${w}`).join('')}, each closed week, the team (who may own a task: \`team\`, by id and name) and the name of everyone an item names (\`names\`). Each item has its \`version\`: send it as \`ifVersion\` to change it, and \`setBy\` (person or agent): you may change only what you set.`,
      input_schema: NOTHING,
    },
    project: {
      description: `The project’s settings: ${listed(['its name', 'the client', 'whose plan the targets are (`planOwner`)', 'week 1’s Monday (`start`)', 'holds (weeks that aren’t plan weeks)', 'the plan’s dates (`targets`)', ...settingsSaid])}. Read it to count weeks and to say ${['"behind target" (past the plan’s date)', ...datesSaid].join(' or ')}.`,
      input_schema: NOTHING,
    },
    export: {
      description: 'The daily copy of the Tracker ({ takenAt, mode, collections }), for a record kept in git; another Tracker’s import takes it.',
      input_schema: NOTHING,
    },
    add: {
      description: `Adds an item of one kind: ${items.said.kinds}. What you add is proposed (a person accepts it on the page) unless it is a task with extra: true and status: done (work merged that nobody planned). Give an id to keep one it has elsewhere (t-x-ui-12), else one is made. Answers the item. An id already in use is conflict; a field the kind doesn’t have, or a wrong value, is invalid with words saying which.`,
      input_schema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...items.kinds] },
          id: { type: 'string', pattern: TRACKER_ID_RE.source, description: 'The item’s id, a letter, a dash, then lower-case letters, digits and dashes (t-x-ui-12). Leave it out to have one made.' },
          fields: { type: 'object', description: `The item’s fields by name. ${fieldsSaid(items)}.` },
        },
        required: ['kind', 'fields'],
        additionalProperties: false,
      },
    },
    change: {
      description: 'Changes the fields given of an item you set (setBy: agent), from the version you read (ifVersion). A person’s item is conflict ("A person set this; the agent leaves it."); a version since is conflict with the item as it is now in detail.item: read it again and redo only what is still right. Status only moves forward. Answers the item.',
      input_schema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...items.kinds] },
          id: { type: 'string', minLength: 1, maxLength: 100 },
          ifVersion: { type: 'integer', minimum: 1, description: 'The item’s version when you read it.' },
          fields: { type: 'object', minProperties: 1, description: 'Only the fields to change, by name, as in add; null or "" clears one.' },
        },
        required: ['kind', 'id', 'ifVersion', 'fields'],
        additionalProperties: false,
      },
    },
    run: {
      description: `Records one run of yours: ${[
        'when (ranAt, now if left out) and its mode',
        'a note people read',
        'what you found (since: pull requests matched to tasks; unplanned: merges matching no task; scope: changes from meetings to look at)',
        'the meeting notes read (readNotes)',
        'the week planned from which notes (planned)',
        ...runSaid,
      ].join(', ')}, and on a Monday the closed week (weekKey with weekSummary). The page shows the latest run.`,
      input_schema: {
        type: 'object',
        properties: Object.fromEntries(
          placeAfter(
            Object.entries({
              mode: { type: 'string', enum: [...TRACKER_RUN_MODES] },
              ranAt: { type: 'string', description: 'ISO 8601 with its zone.' },
              note: { type: ['string', 'null'], maxLength: 4000 },
              since: { type: 'array', maxItems: 500, items: { type: 'object' } },
              unplanned: { type: 'array', maxItems: 500, items: { type: 'object' } },
              scope: { type: 'array', maxItems: 500, items: { type: 'object' } },
              readNotes: { type: 'array', maxItems: 500, items: { type: 'string', maxLength: 300 } },
              planned: { type: 'object', additionalProperties: { type: 'string', maxLength: 300 }, description: 'A week (YYYY-Www) to the meeting notes it was planned from.' },
              weekKey: { type: ['string', 'null'], pattern: '^[0-9]{4}-W[0-9]{2}$' },
              weekSummary: { type: ['object', 'null'] },
              lastPrCheck: { type: ['string', 'null'] },
            }),
            fields.map((f) => ({ after: f.after, entry: [f.name, f.schema] })),
          ),
        ),
        required: ['mode'],
        additionalProperties: false,
      },
    },
    alert: {
      description: `Raises an alert: something isn’t right that people should know today (a promise in a meeting nothing tracks, a merge that undoes planned work, a date that can’t be met). It shows on the Tracker and goes to the project’s Slack channel at once. Give the same key for the same problem (it is raised once; again changes nothing), words a person reads (no one’s name but an item’s owner, nothing about anyone’s performance), and the item it is about, if any. To close one you raised, send its key with resolved: true. The daily rules already alert on ${listed([...alertsSaid, 'tasks past their end', 'work in progress gone quiet'])}: don't repeat those.`,
      input_schema: {
        type: 'object',
        properties: {
          key: { type: 'string', pattern: '^[a-z0-9][a-z0-9._:-]{0,119}$', description: 'The same key for the same problem, e.g. promise:2026-11-16:video-examples.' },
          words: { type: 'string', minLength: 1, maxLength: ALERT_WORDS_MAX },
          item: {
            type: 'object',
            properties: { kind: { type: 'string', enum: [...items.kinds] }, id: { type: 'string', minLength: 1, maxLength: 100 } },
            required: ['kind', 'id'],
            additionalProperties: false,
          },
          resolved: { type: 'boolean' },
        },
        required: ['key'],
        additionalProperties: false,
      },
    },
  },
  });
}

/** This Tracker's surface (`surfaceOf` its modules). */
export const SURFACE = surfaceOf(MODULES);

/** A refusal's status as the protocol's code. */
export function errorCode(status) {
  if (status === 400 || status === 413) return 'invalid';
  if (status === 401 || status === 403) return 'denied';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 503) return 'unavailable';
  return 'failed';
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const invalid = (message) => ({ error: { code: 'invalid', message, retryable: false } });

/** An action's answer (`{ status, value }` or `{ status, error, item? }`) in the protocol's form. */
export function protocolAnswer(done) {
  if (!done.error) return { output: done.value };
  return { error: { code: errorCode(done.status), message: done.error, retryable: done.status >= 500, ...(done.item ? { detail: { item: done.item } } : {}) } };
}

/**
 * One request to the surface, answered: `describe`, or a verb `invoke`d
 * through `actions` (`createAgentActions`'s). What isn't a request of the
 * protocol is `invalid` in words. `verbs` are those this caller is offered
 * (a reading turn's key: `read` and `project`; null, every verb); any other is no verb to them. `surface` is the
 * Tracker's (`surfaceOf` its modules).
 */
export async function answerSurface(body, actions, offered = null, surface = SURFACE) {
  const verbs = offered ?? Object.keys(surface.verbs);
  if (!isObject(body)) return invalid('Send { "op": "describe" } or { "op": "invoke", "verb", "input" }.');
  if (body.op === 'describe') return { description: surface.description, verbs: Object.fromEntries(verbs.map((v) => [v, surface.verbs[v]])) };
  if (body.op !== 'invoke') return invalid(`op must be describe or invoke, not ${JSON.stringify(body.op ?? null)}.`);
  const { verb } = body;
  const input = body.input ?? {};
  if (typeof verb !== 'string' || !verbs.includes(verb)) return invalid(`There’s no verb ${JSON.stringify(verb ?? null)}: ${verbs.join(', ')}.`);
  if (!isObject(input)) return invalid(`${verb}'s input must be an object.`);
  const allowed = Object.keys(surface.verbs[verb].input_schema.properties);
  const unknown = Object.keys(input).find((k) => !allowed.includes(k));
  if (unknown) return invalid(`${unknown} isn’t an input of ${verb}${allowed.length ? `: ${allowed.join(', ')}` : ''}.`);
  switch (verb) {
    case 'read':
    case 'project':
    case 'export':
      return protocolAnswer(await actions[verb]());
    case 'add':
      if (!isObject(input.fields)) return invalid('add needs fields: an object of the item’s fields.');
      return protocolAnswer(await actions.add(input.kind, { ...input.fields, ...(input.id === undefined ? {} : { id: input.id }) }));
    case 'change':
      if (!isObject(input.fields)) return invalid('change needs fields: an object of the fields to change.');
      if (typeof input.id !== 'string' || !input.id) return invalid('change needs the item’s id.');
      return protocolAnswer(await actions.change(input.kind, input.id, { ...input.fields, ifVersion: input.ifVersion }));
    case 'run':
      return protocolAnswer(await actions.run(input));
    default:
      return protocolAnswer(await actions.alert(input));
  }
}
