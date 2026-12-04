// The modules: what a Tracker runs beyond the plan's own pages, each a file in `modules/` beside this one. A copy of
// the Tracker without that folder, or with it empty, runs without any. Each file's default export is one module; they
// are read once, in their files' order by name, when this file is first imported, so every table built from them
// (who may do what, the settings, the calls) is built once and stays as it is while the Tracker runs.
//
// A module says what it adds, each part optional:
//
// - `abilities`: what it adds to what each role may do (server/people.js, `abilityTables`): `client` (and so to
//   everyone who may do what a client may), `team`, `session`, `scopes` (an agent scope's own, by name),
//   `newScopes({ read })` (agent scopes of its own, each with its abilities, given what the `read` scope holds to
//   build on; offered before `client`, which is last) and `notOnCompany` (what no one may do on the company's
//   Tracker).
// - `readConfig(env)`: its settings, `{ value }` (null where it is off) or `{ errors }`; kept as `config.modules[name]`.
// - `me({ person, config })`: what `/api/me` adds to its answer.
// - `start({ config, db })`: its running part, put together once at start (`own`, below): null where it is off.
// - `mount(app, { config, db, store, trackerStore, alerts, needs, now, own })`: its calls, after the Tracker's own.
// - `surface`: a key of its own that may reach the agent's surface (server/tracker/agentRoutes.js), as
//   `{ claims(authorization), caller(own, authorization), verbs }`: `claims` says whether a key is of its kind,
//   `caller` the person it reads as (null: refused), `verbs` the surface's verbs it is offered.
// - `tools(helpers)`: tools for the MCP server (server/mcp/tools.js, `createTools`), each with `after`, the name of
//   the tool it comes after (none: at the end), and `offered(here)`, whether this Tracker offers it. `helpers` holds
//   the call to the Tracker (`api`), its address, the clock, how a tool answers, and the item's kind and id as the
//   Tracker's tools take them (`schema`).
// - `instructions`: a sentence the MCP server adds to what it tells every client at the start
//   (server/mcp/protocol.js).
// - `settings`: settings of the project's own (server/project.js): `texts`, each text setting's name to its most
//   characters (empty unless set, checked after the project's own); `lists`, each list of dates' name to `{ max,
//   label }` (rows as a target's, after the project's own lists, empty unless set); `words`, words a project may call
//   something else (after `client`); `said`, a few words for them among those the agent's surface says the settings
//   hold, and `datesSaid`, a state its dates give an item, in words (server/tracker/surface.js).
// - `items(spec)`: the kinds of item the Tracker holds with its own (server/tracker/model.js, `itemsOf`): given the
//   spec so far (the plain Tracker's: goals, tasks and dates), the spec with what it adds, each kind's fields and
//   their columns, defaults, noun, id prefix, link, table and order, the export's collections and the words for them.
// - `alerts`: alerts of its own (server/alerts.js): `kinds`, each kind's word in the Slack message; `hold({ tracker,
//   project, today, alert, live, shortDay, addDays })`, the alerts that hold (`alert(kind, itemKind, item, concerns,
//   words)` makes one), before the plain Tracker's; `href(itemKind, item)`, where an item of its own opens (undefined:
//   as the plain Tracker opens it); `said`, its rules in words, for the agent's surface (`rules`) and the MCP alerts
//   tool (`tools`).
// - `plan(made)`: what a plan's TOML makes for it (server/tracker/planImport.js): given the plan read and the import's
//   helpers, `{ takes, collections, said }`, the plan's parts it takes (`dependencies`, `decisions`), collections of
//   the export's own (`{ after, entry: [name, docs] }`) and what it made of anything in words.
// - `run`: what it adds to an agent's run (server/tracker/model.js, `runFieldsOf`): `fields`, each `{ name, column,
//   after, type, schema }`, its name in the calls, its column of `tracker_runs` (lower-case letters and `_`), the
//   field it comes after in a run's answer and its schema, its type: `time` (ISO 8601 with its zone, or null, checked
//   with the run's own times) or `objects` (a list of up to `max` objects, left out or null for none set, checked
//   after the run's own lists, refused in `error`'s words). An `objects` field may say `latest` (the Tracker's read
//   takes it from the latest run that set it) and `collection: { after, id(object) }` (the daily copy holds it as a
//   collection of its own, by its name, after the collection `after`, one entry to an object; the import reads it
//   back from there). `said`: a few words for the read's run (`read`) and the run verb (`run`), on the agent's
//   surface.
//
// The rules that read these (server/project.js, server/tracker/model.js) are passed the modules by the calls, never
// importing this file: a module's own files may import them, and a module whose files import this one, directly or
// not, would wait on itself while the Tracker starts.
import { readdirSync } from 'node:fs';

const DIR = new URL('./modules/', import.meta.url);

/** The files in `dir` that are modules: `*.js`, by name; none when there is no such folder. */
export function moduleFiles(dir = DIR) {
  let names;
  try {
    names = readdirSync(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return names.filter((name) => name.endsWith('.js') && !name.startsWith('.')).sort();
}

/** The modules in `dir`, each named by its file (`ask.js` is `ask`), frozen. */
export async function loadModules(dir = DIR) {
  const found = [];
  for (const file of moduleFiles(dir)) {
    const { default: module } = await import(new URL(file, dir).href);
    found.push(Object.freeze({ ...module, name: file.slice(0, -'.js'.length) }));
  }
  return Object.freeze(found);
}

/** The modules this Tracker has. */
export const MODULES = await loadModules();

/** Each module's settings from `env`, by its name, and every setting that is missing or wrong. */
export function readModuleConfig(env, modules = MODULES) {
  const value = {};
  const errors = [];
  for (const module of modules) {
    const read = module.readConfig ? module.readConfig(env) : { value: null };
    if (read.errors) errors.push(...read.errors);
    value[module.name] = read.value ?? null;
  }
  return { value, errors };
}

/** What `/api/me` adds for `person` under `config`, every module's. */
export const moduleMe = ({ person, config }, modules = MODULES) => Object.assign({}, ...modules.map((m) => m.me?.({ person, config }) ?? {}));

/** Each module's running part, by its name, put together once at start (null for one with none). */
export async function startModules({ config, db }, modules = MODULES) {
  const own = {};
  for (const module of modules) own[module.name] = module.start ? await module.start({ config, db }) : null;
  return own;
}
