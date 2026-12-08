// Engineering's cost and velocity (docs/API.md, "Engineering"): the rules,
// pure. What a collector's batch may hold (its table, its project, its days, each row's columns and
// types), what the pages may ask (a range of days, a project, a view, a grouping), and how the
// answers are shaped from what the store sums. The SQL is `engStore.js`'s; the calls `engRoutes.js`.
import { emailOf, modeOf } from './people.js';

/** A project's id, as the collector names it (`northwind`, `acme-shared`). */
export const ENG_PROJECT_RE = /^[a-z0-9](?:[a-z0-9._-]{0,98}[a-z0-9])?$/;
/** A GitHub login (an agent's or a bot's too: `dependabot[bot]`). */
export const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(?:\[bot\])?$/;
/** A repository, `owner/name`. */
export const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

/**
 * Engineering's names on a Tracker (`config.engNames`, docs/API.md "Engineering"):
 * - `organizations`, ours, in the order every answer gives them: who pays a cost line of ours (the Portfolio's), who
 *   owns a project of ours, and whose people count toward velocity;
 * - `sources`, what a cost line is from, in the order the pages colour them: bills alone. People's time is not a cost,
 *   and nor is a subscription's list-price equivalent: Claude Code on a subscription is usage (`eng_usage`), never a
 *   cost; Claude Code billed through an API key is in its vendor's bill.
 * A Tracker without names of its own has these.
 */
export const DEFAULT_ENG_NAMES = Object.freeze({
  organizations: Object.freeze(['Our company']),
  sources: Object.freeze(['GitHub Actions', 'AWS', 'Anthropic', 'OpenAI']),
});
/** Who pays a cost line: one of ours, or the client (its own accounts). */
export const providersOf = (names) => Object.freeze([...names.organizations, 'client']);
/** Whose a person is: one of ours, the client's, or another's. Only ours count toward velocity; agents and bots are apart. */
export const companiesOf = (names) => Object.freeze([...names.organizations, 'client', 'other']);
/** The tools whose use `eng_usage` holds. */
export const USAGE_TOOLS = Object.freeze(['Claude Code']);
export const ACCOUNT_KINDS = Object.freeze(['person', 'agent', 'bot']);
/** A name an organization or a source can't be: the client and anyone else are no organization of ours. */
const NOT_ORGANIZATIONS = new Set(['client', 'other']);

/**
 * Engineering's names from what a Tracker gives (`{ organizations, sources }`, either left out for its default):
 * `{ value }`, frozen, or `{ errors }`. Each is a list of distinct names, 1 to 100 characters, at least one; an
 * organization is never `client` or `other`.
 */
export function engNamesOf(given) {
  if (given === undefined || given === null) return { value: DEFAULT_ENG_NAMES };
  if (typeof given !== 'object' || Array.isArray(given) || Object.keys(given).some((k) => k !== 'organizations' && k !== 'sources')) {
    return { errors: ['Engineering’s names are { organizations, sources }, each a list of names.'] };
  }
  const errors = [];
  const listOf = (key, also = () => true) => {
    const list = given[key] ?? DEFAULT_ENG_NAMES[key];
    const fine = Array.isArray(list) && list.length >= 1 && list.length <= 50 && new Set(list).size === list.length;
    if (fine && list.every((x) => typeof x === 'string' && x.trim() === x && x.length >= 1 && x.length <= 100 && also(x))) return Object.freeze([...list]);
    errors.push(`${key} is a list of 1 to 50 distinct names, each 1 to 100 characters${key === 'organizations' ? ', none of them client or other' : ''}.`);
    return null;
  };
  const value = { organizations: listOf('organizations', (x) => !NOT_ORGANIZATIONS.has(x)), sources: listOf('sources') };
  return errors.length ? { errors } : { value: Object.freeze(value) };
}

/** The most rows a batch holds, and the most days a batch or a read spans. */
export const ENG_BATCH_MAX_ROWS = 20_000;
export const ENG_MAX_DAYS = 366;
/** The most slices a batch's `covers` names (a slice a repository: a few hundred at most). */
export const ENG_MAX_COVERS = 1_000;
/** The batch's call, which reads its own body, up to this. */
export const ENG_BATCH_PATH = '/api/eng/batch';
export const ENG_BATCH_LIMIT = '16mb';
/**
 * The time zone work's days are counted in (the collector's `day` for work and use; a PR's day here; the pages'
 * today): a Tracker's `ENG_TIME_ZONE`, this where it sets none.
 */
export const DEFAULT_ENG_TIME_ZONE = 'America/New_York';
/** A time zone's name as the tz database writes it (`America/New_York`, `Europe/Berlin`, `UTC`): nothing else. */
export const ENG_TIME_ZONE_RE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;

/**
 * The time zone from `ENG_TIME_ZONE`'s text: `{ value }`, the default where it is unset or empty; `{ errors }` for a
 * name no time zone has here.
 */
export function engTimeZoneOf(text) {
  const zone = String(text ?? '').trim();
  if (!zone) return { value: DEFAULT_ENG_TIME_ZONE };
  let known = false;
  try {
    known = ENG_TIME_ZONE_RE.test(zone) && Boolean(new Intl.DateTimeFormat('en-CA', { timeZone: zone }));
  } catch {
    known = false;
  }
  if (!known) return { errors: ['ENG_TIME_ZONE must be a time zone’s name (America/New_York, Europe/Berlin, UTC): the one work’s days are counted in.'] };
  return { value: zone };
}
/** The most PRs one read answers. */
export const ENG_PRS_MAX = 2_000;

export const ENG_SAYS = Object.freeze({
  shape: 'Send a batch as { table, project, from, to, covers, rows }.',
  table: (tables) => `table is one of ${tables.join(', ')}.`,
  project: 'project is a project’s id (lower-case letters, digits, dots and dashes), or null for every project.',
  day: (name) => `${name} is a day, YYYY-MM-DD.`,
  order: 'from is on or before to.',
  span: `A range is at most ${ENG_MAX_DAYS} days.`,
  rows: `rows is a list of at most ${ENG_BATCH_MAX_ROWS.toLocaleString('en-US')} rows.`,
  noProject: 'This Tracker takes no engineering batches: it names no project (ENG_PROJECT).',
  login: 'login is a GitHub login.',
  loginTable: 'login is for an eng_usage batch alone: it replaces that login’s use, and no one else’s.',
  notOurs: 'This Tracker takes batches for its own project alone.',
  row: (n, what) => `Row ${n}: ${what}`,
  coversTable: (tables) => `covers is for ${tables.join(', ')} alone; any other table’s batch only adds and updates.`,
  covers: (slice) => `covers is a list of at most ${ENG_MAX_COVERS.toLocaleString('en-US')} slices, each { ${slice.join(', ')} }.`,
  slice: (n, what) => `Slice ${n}: ${what}`,
  view: 'view is project or portfolio; the portfolio is the company Tracker’s.',
  by: 'by is person, project or company.',
  q: 'q is up to 200 characters.',
});

// ---- Columns ----------------------------------------------------------------------------

const INT_MAX = 2_147_483_647;
const isDay = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Each column type: whether a value is one, and what it is kept as. A check answers the kept value
 * or `undefined` for no; `says` is what it must be, in words.
 */
const TYPES = {
  project: { says: 'a project’s id', check: (v) => (typeof v === 'string' && ENG_PROJECT_RE.test(v) ? v : undefined) },
  login: { says: 'a GitHub login', check: (v) => (typeof v === 'string' && LOGIN_RE.test(v) ? v : undefined) },
  repo: { says: 'a repository, owner/name', check: (v) => (typeof v === 'string' && REPO_RE.test(v) ? v : undefined) },
  day: { says: 'a day, YYYY-MM-DD', check: (v) => (isDay(v) ? v : undefined) },
  time: {
    says: 'a time, ISO 8601 with its zone',
    check: (v) => {
      if (typeof v !== 'string' || !TIME_RE.test(v)) return undefined;
      const t = new Date(v);
      return Number.isNaN(t.getTime()) ? undefined : t.toISOString();
    },
  },
  bool: { says: 'true or false', check: (v) => (typeof v === 'boolean' ? v : undefined) },
  email: { says: 'an email address', check: (v) => emailOf(v) ?? undefined },
  url: {
    says: 'an https address',
    check: (v) => {
      if (typeof v !== 'string' || v.length > 500) return undefined;
      try {
        return new URL(v).protocol === 'https:' ? v : undefined;
      } catch {
        return undefined;
      }
    },
  },
};
const text = (max, min = 1) => ({ says: `text, ${min} to ${max} characters`, check: (v) => (typeof v === 'string' && v.length >= min && v.length <= max ? v : undefined) });
const oneOf = (values) => ({ says: `one of ${values.join(', ')}`, check: (v) => (values.includes(v) ? v : undefined) });
/** One of a list of the Tracker's Engineering names (`listOf(names)`), said and checked against them. */
const named = (listOf) => ({ says: (names) => `one of ${listOf(names).join(', ')}`, check: (v, names) => (listOf(names).includes(v) ? v : undefined) });
/** What a column's type says it must be, with the Tracker's names. */
const saysOf = (type, names) => (typeof type.says === 'function' ? type.says(names) : type.says);
const count = { says: `a whole number, 0 or more`, check: (v) => (Number.isInteger(v) && v >= 0 && v <= INT_MAX ? v : undefined) };
const bigCount = { says: `a whole number, 0 or more`, check: (v) => (Number.isSafeInteger(v) && v >= 0 ? v : undefined) };
const amount = (min, max) => ({ says: `a number from ${min} to ${max}`, check: (v) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined) });
const MONTH_RE = /^(\d{4}-\d{2})(?:-01)?$/;
/** A month, `YYYY-MM` or its first day: kept as its first day. */
const month = { says: 'a month, YYYY-MM (or its first day, YYYY-MM-01)', check: (v) => (typeof v === 'string' && MONTH_RE.test(v) && isDay(`${MONTH_RE.exec(v)[1]}-01`) ? `${MONTH_RE.exec(v)[1]}-01` : undefined) };
const kinds = {
  says: 'an object of code, tests, docs, config and gen, each a whole number, 0 or more',
  check: (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const names = ['code', 'tests', 'docs', 'config', 'gen'];
    if (Object.keys(v).some((k) => !names.includes(k))) return undefined;
    const kept = {};
    for (const k of names) {
      const n = v[k] ?? 0;
      if (count.check(n) === undefined) return undefined;
      kept[k] = n;
    }
    return kept;
  },
};
const logins = {
  says: 'a list of at most 100 GitHub logins',
  check: (v) => (Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === 'string' && LOGIN_RE.test(x)) ? v : undefined),
};

const col = (type, more = {}) => ({ type, ...more });
const counter = col(count, { default: 0 });
const tokens = col(bigCount, { default: 0 });

/**
 * The tables a batch may fill (migration `engineering`): each one's columns, its key, whether its
 * rows are by day (`days`: each row falls in the batch's days) or by key alone (`keys`: a batch
 * overwrites the rows with its rows' keys), the column that names a row's project, if any, and its
 * `slices`: the columns a batch's `covers` names, the parts of the table one sender reads whole (a
 * bill's provider and source, a repository, a login). A batch removes a row only inside a slice it
 * covers, on its days and in its project; everything else it only adds or updates (docs/API.md,
 * "Batches"). A table with no slices is never emptied by a batch.
 */
export const ENG_TABLES = Object.freeze({
  eng_projects: {
    columns: {
      id: col(TYPES.project),
      name: col(text(200)),
      client: col(text(200), { nullable: true }),
      owner: col(named((names) => names.organizations)),
      shared: col(TYPES.bool, { default: false }),
    },
    key: ['id'],
    replaces: 'keys',
    projectColumn: 'id',
  },
  eng_people: {
    columns: {
      login: col(TYPES.login),
      name: col(text(200)),
      email: col(TYPES.email, { nullable: true }),
      company: col(named(companiesOf)),
      kind: col(oneOf(ACCOUNT_KINDS)),
    },
    key: ['login'],
    replaces: 'keys',
    projectColumn: null,
  },
  eng_costs: {
    columns: {
      day: col(TYPES.day),
      project: col(TYPES.project),
      provider: col(named(providersOf)),
      source: col(named((names) => names.sources)),
      category: col(text(100)),
      detail: col(text(300, 0), { default: '' }),
      usd: col(amount(-1e9, 1e9)),
      quantity: col(amount(-1e12, 1e12), { nullable: true }),
      unit: col(text(40), { nullable: true }),
      estimated: col(TYPES.bool, { default: false }),
    },
    key: ['day', 'project', 'provider', 'source', 'category', 'detail'],
    replaces: 'days',
    projectColumn: 'project',
    // One sender reads a bill whole: one organization's AWS, another's Actions.
    slices: ['provider', 'source'],
  },
  eng_work: {
    columns: {
      day: col(TYPES.day),
      project: col(TYPES.project),
      repo: col(TYPES.repo),
      login: col(TYPES.login),
      prs_opened: counter,
      prs_merged: counter,
      commits: counter,
      direct_pushes: counter,
      add_code: counter,
      add_tests: counter,
      add_docs: counter,
      add_config: counter,
      add_other: counter,
      del_total: counter,
      reviews_given: counter,
      reviews_received: counter,
      claude_commits: counter,
      merge_hours_sum: col(amount(0, 1e9), { default: 0 }),
      merge_hours_n: counter,
    },
    key: ['day', 'project', 'repo', 'login'],
    replaces: 'days',
    projectColumn: 'project',
    slices: ['repo'],
    check: (row) => (row.claude_commits > row.commits ? 'claude_commits can’t be more than commits.' : null),
  },
  eng_usage: {
    columns: {
      day: col(TYPES.day),
      project: col(TYPES.project),
      login: col(TYPES.login),
      tool: col(oneOf(USAGE_TOOLS)),
      sessions: counter,
      input_tokens: tokens,
      output_tokens: tokens,
      cache_read_tokens: tokens,
      cache_write_tokens: tokens,
      list_usd: col(amount(0, 1e9), { default: 0 }),
    },
    key: ['day', 'project', 'login', 'tool'],
    replaces: 'days',
    projectColumn: 'project',
    // Each engineer's machine sends its own use: a batch that names its login holds that login's alone.
    byLogin: true,
    slices: ['login'],
  },
  eng_prs: {
    columns: {
      repo: col(TYPES.repo),
      number: col({ says: 'a whole number, 1 or more', check: (v) => (Number.isInteger(v) && v >= 1 && v <= INT_MAX ? v : undefined) }),
      project: col(TYPES.project),
      title: col(text(500, 0), { default: '' }),
      url: col(TYPES.url),
      author: col(TYPES.login),
      created_at: col(TYPES.time),
      merged_at: col(TYPES.time, { nullable: true }),
      merged_by: col(TYPES.login, { nullable: true }),
      additions: counter,
      deletions: counter,
      kinds: col(kinds, { default: { code: 0, tests: 0, docs: 0, config: 0, gen: 0 } }),
      reviewers: col(logins, { default: [] }),
    },
    key: ['repo', 'number'],
    replaces: 'keys',
    projectColumn: 'project',
    // By key, and a covered repository's PRs whose day (merged, else opened, Eastern) is in the batch's days
    // and that the batch no longer holds are removed: a PR that left.
    slices: ['repo'],
    check: (row) => {
      if (row.merged_at !== null && row.merged_at < row.created_at) return 'merged_at can’t be before created_at.';
      if (row.merged_by !== null && row.merged_at === null) return 'merged_by needs merged_at.';
      return null;
    },
  },
  eng_coverage: {
    columns: {
      month: col(month),
      source: col(text(100)),
      level: col(text(100)),
      note: col(text(500, 0), { nullable: true }),
    },
    key: ['month', 'source'],
    replaces: 'keys',
    projectColumn: null,
  },
  eng_deploys: {
    columns: {
      day: col(TYPES.day),
      project: col(TYPES.project),
      repo: col(TYPES.repo),
      target: col(text(100)),
      ok: counter,
      failed: counter,
      blocked: counter,
      cancelled: counter,
    },
    key: ['day', 'project', 'repo', 'target'],
    replaces: 'days',
    projectColumn: 'project',
    slices: ['repo'],
  },
});
export const ENG_TABLE_NAMES = Object.freeze(Object.keys(ENG_TABLES));
/** The tables a batch's `covers` may name slices of. */
export const ENG_SLICED_TABLES = Object.freeze(ENG_TABLE_NAMES.filter((t) => ENG_TABLES[t].slices));

// ---- Days -------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
const dayOf = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** Every day from `from` to `to`, both in. */
export const daysBetween = (from, to) => {
  const days = [];
  for (let n = dayNumber(from); n <= dayNumber(to); n += 1) days.push(dayOf(n));
  return days;
};

/** `{ value: { from, to } }` for a range of days, or `{ error }`. */
function parseRange(from, to) {
  if (!isDay(to)) return { error: ENG_SAYS.day('to') };
  if (!isDay(from)) return { error: ENG_SAYS.day('from') };
  if (from > to) return { error: ENG_SAYS.order };
  if (dayNumber(to) - dayNumber(from) + 1 > ENG_MAX_DAYS) return { error: ENG_SAYS.span };
  return { value: { from, to } };
}

// ---- A batch ----------------------------------------------------------------------------

/**
 * One row of `table`, checked against the Tracker's Engineering names (`names`): `{ value }` (every column, its
 * default where left out) or `{ error }`.
 */
export function parseRow(table, row, names) {
  const spec = ENG_TABLES[table];
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { error: 'a row is an object of its columns.' };
  const unknown = Object.keys(row).find((k) => !Object.hasOwn(spec.columns, k));
  if (unknown !== undefined) return { error: `${table} has no column ${unknown.slice(0, 60)}.` };
  const value = {};
  for (const [name, column] of Object.entries(spec.columns)) {
    const given = row[name];
    if (given === undefined || given === null) {
      if (given === null && column.nullable) value[name] = null;
      else if (column.default !== undefined) value[name] = structuredClone(column.default);
      else if (column.nullable) value[name] = null;
      else return { error: `${name} is missing: ${saysOf(column.type, names)}.` };
      continue;
    }
    const kept = column.type.check(given, names);
    if (kept === undefined) return { error: `${name} must be ${saysOf(column.type, names)}.` };
    value[name] = kept;
  }
  const wrong = spec.check?.(value);
  return wrong ? { error: wrong } : { value };
}

/**
 * What a batch vouches for: `covers`, the slices of its table its sender read whole over the
 * batch's days, each `{ column: value }` of the table's `slices` (`{ provider, source }` for a
 * bill, `{ repo }`, `{ login }`). `{ value: [slice] }` or `{ error }`. Left out or `null`, it
 * covers nothing, and the batch removes nothing. A slice's values are checked against the Tracker's names (`names`).
 */
export function parseCovers(table, covers, names) {
  if (covers === undefined || covers === null) return { value: [] };
  const { slices, columns } = ENG_TABLES[table];
  if (!slices) return { error: ENG_SAYS.coversTable(ENG_SLICED_TABLES) };
  if (!Array.isArray(covers) || covers.length > ENG_MAX_COVERS) return { error: ENG_SAYS.covers(slices) };
  const kept = [];
  const seen = new Map();
  for (let i = 0; i < covers.length; i += 1) {
    const n = i + 1;
    const given = covers[i];
    if (!given || typeof given !== 'object' || Array.isArray(given)) return { error: ENG_SAYS.slice(n, `a slice is { ${slices.join(', ')} }.`) };
    const unknown = Object.keys(given).find((k) => !slices.includes(k));
    if (unknown !== undefined) return { error: ENG_SAYS.slice(n, `${table} has no slice by ${unknown.slice(0, 60)}; its slices are { ${slices.join(', ')} }.`) };
    const slice = {};
    for (const name of slices) {
      const value = given[name] === undefined || given[name] === null ? undefined : columns[name].type.check(given[name], names);
      if (value === undefined) return { error: ENG_SAYS.slice(n, `${name} must be ${saysOf(columns[name].type, names)}.`) };
      slice[name] = value;
    }
    const key = JSON.stringify(slices.map((k) => slice[k]));
    if (seen.has(key)) return { error: ENG_SAYS.slice(n, `it is slice ${seen.get(key)} again.`) };
    seen.set(key, n);
    kept.push(slice);
  }
  return { value: kept };
}

/**
 * A collector's batch, checked against the table it names and this Tracker (`config`, its names `config.engNames`): `{ value:
 * { table, project, login, from, to, covers, rows } }`, or `{ status, error }`. On a project's
 * Tracker its project is `ENG_PROJECT`, and nothing else; every row names the batch's project
 * (when it names one) and, where the table is by day, falls in its days; no two rows share a key.
 * A row needn't be in a slice the batch covers: one outside them is added or updated, never a
 * reason to remove another.
 */
export function parseBatch(body, config) {
  const bad = (error, status = 400) => ({ status, error });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad(ENG_SAYS.shape);
  if (Object.keys(body).some((k) => !['table', 'project', 'login', 'from', 'to', 'covers', 'rows'].includes(k))) return bad(ENG_SAYS.shape);
  const { table, project = null, login = null, from, to, rows } = body;
  if (typeof table !== 'string' || !Object.hasOwn(ENG_TABLES, table)) return bad(ENG_SAYS.table(ENG_TABLE_NAMES));
  if (project !== null && (typeof project !== 'string' || !ENG_PROJECT_RE.test(project))) return bad(ENG_SAYS.project);
  if (login !== null && !ENG_TABLES[table].byLogin) return bad(ENG_SAYS.loginTable);
  if (login !== null && (typeof login !== 'string' || !LOGIN_RE.test(login))) return bad(ENG_SAYS.login);
  const range = parseRange(from, to);
  if (range.error) return bad(range.error);
  const names = config?.engNames ?? DEFAULT_ENG_NAMES;
  const covers = parseCovers(table, body.covers, names);
  if (covers.error) return bad(covers.error);
  if (!Array.isArray(rows) || rows.length > ENG_BATCH_MAX_ROWS) return bad(ENG_SAYS.rows);
  if (modeOf(config) === 'project') {
    if (!config?.engProject) return bad(ENG_SAYS.noProject, 409);
    if (project !== config.engProject) return bad(ENG_SAYS.notOurs, 403);
  }
  const spec = ENG_TABLES[table];
  const kept = [];
  const keys = new Map();
  for (let i = 0; i < rows.length; i += 1) {
    const n = i + 1;
    const row = parseRow(table, rows[i], names);
    if (row.error) return bad(ENG_SAYS.row(n, row.error));
    const value = row.value;
    if (project !== null && spec.projectColumn && value[spec.projectColumn] !== project) return bad(ENG_SAYS.row(n, `${spec.projectColumn} is not the batch’s project.`));
    if (login !== null && value.login !== login) return bad(ENG_SAYS.row(n, 'login is not the batch’s login.'));
    if (spec.replaces === 'days' && (value.day < range.value.from || value.day > range.value.to)) return bad(ENG_SAYS.row(n, 'day is outside the batch’s from and to.'));
    const key = JSON.stringify(spec.key.map((k) => value[k]));
    if (keys.has(key)) return bad(ENG_SAYS.row(n, `its key (${spec.key.join(', ')}) is row ${keys.get(key)}’s too.`));
    keys.set(key, n);
    kept.push(value);
  }
  return { value: { table, project, login, ...range.value, covers: covers.value, rows: kept } };
}

// ---- What the pages ask -----------------------------------------------------------------

const VIEWS = ['project', 'portfolio'];
const BYS = ['person', 'project', 'company'];
const one = (v) => (typeof v === 'string' ? v : undefined);

/**
 * A read's question, from its query: `{ value: { from, to, project, view, by, login, q } }` or
 * `{ error }`. `from` and `to` default to the week to `today`. On the company's Tracker `project`
 * narrows to one project (none: every project); a project's Tracker holds its own alone, so its
 * project is `ENG_PROJECT` whatever is asked. The portfolio view is the company Tracker's. A
 * parameter given empty is one left out; one given twice is refused.
 */
export function parseEngQuery(query, config, { today }) {
  const q = query ?? {};
  const to = q.to === undefined || q.to === '' ? today : one(q.to);
  const from = q.from === undefined || q.from === '' ? (isDay(to) ? dayOf(dayNumber(to) - 6) : to) : one(q.from);
  const range = parseRange(from, to);
  if (range.error) return range;
  const company = modeOf(config) === 'company';
  let project = company ? null : (config?.engProject ?? null);
  if (company && q.project !== undefined && q.project !== '') {
    if (!one(q.project) || !ENG_PROJECT_RE.test(q.project)) return { error: ENG_SAYS.project };
    project = q.project;
  }
  const view = q.view === undefined || q.view === '' ? 'project' : q.view;
  if (!VIEWS.includes(view) || (view === 'portfolio' && !company)) return { error: ENG_SAYS.view };
  let login = null;
  if (q.login !== undefined && q.login !== '') {
    if (!one(q.login) || !LOGIN_RE.test(q.login)) return { error: ENG_SAYS.login };
    login = q.login;
  }
  const by = login ? 'person' : q.by === undefined || q.by === '' ? 'person' : q.by;
  if (!BYS.includes(by)) return { error: ENG_SAYS.by };
  let text = null;
  if (q.q !== undefined && q.q !== '') {
    // A query's value is a string, or an array when it is given twice (`?q=a&q=b`): only a string is words.
    if (typeof q.q !== 'string' || q.q.length > 200) return { error: ENG_SAYS.q };
    text = q.q.trim() || null;
  }
  return { value: { ...range.value, project, view, by, login, q: text } };
}

/** Today's day where work is counted (the pages' week ends there), from a clock's `Date`, in the Tracker's `zone`. */
export const todayOf = (now, zone = DEFAULT_ENG_TIME_ZONE) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// ---- The answers ------------------------------------------------------------------------

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
/** Dollars to the cent, never -0. */
export const cents = (v) => Math.round(num(v) * 100) / 100 || 0;
const fine = (v) => Math.round(num(v) * 1e6) / 1e6 || 0;
const hours = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : null);

export const rangeAnswer = ({ from, to }) => ({ from, to, days: daysBetween(from, to).length });

/**
 * Money as every answer gives it: by provider, never one sum across them but `ours` (our organizations', `names`)
 * and `total` (ours and the client's). The portfolio view has no client. `sums` is `{ provider: dollars }`.
 */
export function moneyOf(sums, view, names) {
  const providers = view === 'portfolio' ? names.organizations : providersOf(names);
  const byProvider = Object.fromEntries(providers.map((p) => [p, cents(sums[p])]));
  const ours = cents(names.organizations.reduce((sum, p) => sum + num(sums[p]), 0));
  const total = cents(providers.reduce((sum, p) => sum + num(sums[p]), 0));
  return { byProvider, ours, total };
}

/** What the portfolio left out, said in the answer: the client's lines and their dollars (`null` in the project view). */
export const droppedAnswer = (view, dropped) => (view === 'portfolio' ? { provider: 'client', lines: num(dropped?.lines), usd: cents(dropped?.usd) } : null);

/** Lines added, by kind; `other` is lines pushed straight to a branch, which have no kinds. */
const LINE_KINDS = ['code', 'tests', 'docs', 'config', 'other'];
const linesAdded = (w) => LINE_KINDS.reduce((sum, k) => sum + num(w[`add_${k}`]), 0);

/**
 * `GET /api/eng/summary`'s answer. `costs` are `[{ provider, source, usd }]`, `people` and
 * `agents` work's sums (`{ accounts, prs_merged, commits, add_*, reviews_given }`), `freshness`
 * `[{ table_name, at }]`, `names` the Tracker's Engineering names.
 */
export function summaryAnswer({ mode, ask, names, projects, costs, people, agents, freshness, dropped }) {
  const byProvider = {};
  const bySource = {};
  for (const { provider, source, usd } of costs) {
    byProvider[provider] = num(byProvider[provider]) + num(usd);
    bySource[source] ??= {};
    bySource[source][provider] = num(bySource[source][provider]) + num(usd);
  }
  const at = Object.fromEntries(freshness.map((f) => [f.table_name, new Date(f.at).toISOString()]));
  return {
    mode,
    range: rangeAnswer(ask),
    project: ask.project,
    view: ask.view,
    projects: projects.map((p) => ({ id: p.id, name: p.name, client: p.client ?? null, owner: p.owner, shared: Boolean(p.shared) })),
    costs: {
      ...moneyOf(byProvider, ask.view, names),
      bySource: Object.fromEntries(Object.keys(bySource).sort().map((s) => [s, moneyOf(bySource[s], ask.view, names)])),
    },
    dropped: droppedAnswer(ask.view, dropped),
    velocity: {
      people: num(people?.accounts),
      prsMerged: num(people?.prs_merged),
      linesAdded: linesAdded(people ?? {}),
      commits: num(people?.commits),
      reviews: num(people?.reviews_given),
      agents: { accounts: num(agents?.accounts), prsMerged: num(agents?.prs_merged), linesAdded: linesAdded(agents ?? {}), commits: num(agents?.commits) },
    },
    freshness: Object.fromEntries(ENG_TABLE_NAMES.map((t) => [t, at[t] ?? null])),
  };
}

/** A cost line as answered: its dollars and quantity as numbers. */
export const lineAnswer = (l) => ({
  project: l.project,
  provider: l.provider,
  source: l.source,
  category: l.category,
  detail: l.detail,
  usd: fine(l.usd),
  quantity: l.quantity === null || l.quantity === undefined ? null : fine(l.quantity),
  unit: l.unit ?? null,
  estimated: Boolean(l.estimated),
});

/**
 * `GET /api/eng/costs`'s answer: every day of the range, a series per provider and source (a value
 * a day, never one series across providers, in the order of `names`'s providers), and the lines summed over the range.
 */
export function costsAnswer({ ask, names, perDay, lines, dropped }) {
  const days = daysBetween(ask.from, ask.to);
  const at = new Map(days.map((d, i) => [d, i]));
  const series = new Map();
  for (const { day, provider, source, usd } of perDay) {
    const key = JSON.stringify([provider, source]);
    if (!series.has(key)) series.set(key, { provider, source, values: days.map(() => 0) });
    const i = at.get(day);
    if (i !== undefined) series.get(key).values[i] = cents(series.get(key).values[i] + num(usd));
  }
  const providers = providersOf(names);
  const order = (s) => [providers.indexOf(s.provider), s.source];
  const sorted = [...series.values()].sort((a, b) => {
    const [pa, sa] = order(a);
    const [pb, sb] = order(b);
    return pa - pb || sa.localeCompare(sb);
  });
  return { range: rangeAnswer(ask), project: ask.project, view: ask.view, days, series: sorted, lines: lines.map(lineAnswer), dropped: droppedAnswer(ask.view, dropped) };
}

/** Work's sums as a velocity row: `w` is the store's (`key`, `name`, `company`, the counters, `active_days`, `median_merge_hours`). */
export const workAnswer = (w) => ({
  key: w.key,
  name: w.name ?? w.key,
  company: w.company ?? null,
  prsMerged: num(w.prs_merged),
  prsOpened: num(w.prs_opened),
  commits: num(w.commits),
  directPushes: num(w.direct_pushes),
  lines: { code: num(w.add_code), tests: num(w.add_tests), docs: num(w.add_docs), config: num(w.add_config), other: num(w.add_other), removed: num(w.del_total) },
  reviewsGiven: num(w.reviews_given),
  reviewsReceived: num(w.reviews_received),
  claudeShare: share(num(w.claude_commits), num(w.commits)),
  medianMergeHours: hours(w.median_merge_hours),
  activeDays: num(w.active_days),
});

/**
 * DORA's measures the data holds (docs/API.md, "Engineering"): deploy frequency (deploys a
 * day; a deploy is one that succeeded or failed, not one blocked or cancelled), lead time (the
 * median hours from a PR opened to merged), change failure rate (failed ÷ deploys). Time to
 * restore isn't measured yet: always null.
 */
export function doraAnswer(deploys, leadTimeHours, days) {
  const ok = num(deploys?.ok);
  const failed = num(deploys?.failed);
  const total = ok + failed;
  return {
    deploys: total,
    ok,
    failed,
    blocked: num(deploys?.blocked),
    cancelled: num(deploys?.cancelled),
    deploysPerDay: days > 0 ? Math.round((total / days) * 100) / 100 : 0,
    leadTimeHours: hours(leadTimeHours),
    changeFailureRate: share(failed, total),
    timeToRestoreHours: null,
  };
}

const byWork = (a, b) => b.prsMerged - a.prsMerged || b.commits - a.commits || String(a.key).localeCompare(String(b.key));

/**
 * `GET /api/eng/velocity`'s answer, from the store's sums:
 *
 * - `work`: our people's work grouped by `ask.by` (a login, a project, a company), and the row with
 *   `total` for all of them together; `medians` the median hours from opened to merged of their PRs,
 *   grouped the same way;
 * - `usage`, `agentUsage`: their use of tools (sessions, tokens) grouped the same way;
 * - `agents`, `agentMedians`: the agents' and bots' work and medians by login, shown apart, never
 *   anyone's output;
 * - `excluded`: the work counted for no one (a client's people, and logins the collector didn't name);
 * - `perDay`: our people's work a day;
 * - `deploys`, `leadTimes`: by project, with the scope's own under `total` (every PR, whoever's).
 */
export function velocityAnswer({ ask, work, medians, usage, agents, agentMedians, agentUsage, excluded, perDay, deploys, leadTimes }) {
  const days = daysBetween(ask.from, ask.to);
  const keyed = (list) => new Map(list.map((x) => [x.total ? null : x.key, x]));
  const median = keyed(medians);
  const agentMedian = keyed(agentMedians);
  const used = keyed(usage);
  const agentUsed = keyed(agentUsage);
  const deployOf = keyed(deploys);
  const leadOf = keyed(leadTimes);
  const byDay = new Map(perDay.map((d) => [d.day, d]));
  const dora = (project) => doraAnswer(deployOf.get(project), leadOf.get(project)?.hours, days.length);
  // A row's median and its use of tools (sessions and tokens: never the list-price equivalent, which is no cost and no output).
  const withMedian = (w, medians, uses) => {
    const key = w.total ? null : w.key;
    const use = uses.get(key);
    return { ...workAnswer({ ...w, median_merge_hours: medians.get(key)?.hours ?? null }), usage: { sessions: num(use?.sessions), tokens: num(use?.tokens) } };
  };
  const total = work.find((w) => w.total) ?? { total: true };
  return {
    range: rangeAnswer(ask),
    project: ask.project,
    by: ask.by,
    login: ask.login,
    rows: work
      .filter((w) => !w.total)
      .map((w) => (ask.by === 'project' ? { ...withMedian(w, median, used), dora: dora(w.key) } : withMedian(w, median, used)))
      .sort(byWork),
    totals: withMedian({ ...total, key: 'total', name: 'Total', company: null }, median, used),
    agents: agents.map((w) => withMedian(w, agentMedian, agentUsed)).sort(byWork),
    excluded: { accounts: num(excluded?.accounts), prsMerged: num(excluded?.prs_merged), commits: num(excluded?.commits) },
    days: days.map((day) => {
      const d = byDay.get(day) ?? {};
      return { day, prsMerged: num(d.prs_merged), prsOpened: num(d.prs_opened), commits: num(d.commits), linesAdded: linesAdded(d), linesRemoved: num(d.del_total), reviewsGiven: num(d.reviews_given) };
    }),
    dora: ask.login ? null : dora(null),
  };
}

/** Every month a range touches, `YYYY-MM`. */
export const monthsBetween = (from, to) => {
  const months = [];
  let [y, m] = from.split('-').map(Number);
  for (let at = from.slice(0, 7); at <= to.slice(0, 7); at = `${y}-${String(m).padStart(2, '0')}`) {
    months.push(at);
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  }
  return months;
};

/** What each source's data covers, a month: `{ month: 'YYYY-MM', source, level, note }`, by source, then month. */
export const coverageAnswer = (rows) =>
  rows
    .map((r) => ({ month: String(r.month).slice(0, 7), source: r.source, level: r.level, note: r.note ?? null }))
    .sort((a, b) => a.source.localeCompare(b.source) || a.month.localeCompare(b.month));

/** The level that says a source has no data that month. */
export const NO_COVERAGE = 'none';

/**
 * Where a read's range goes past what a source's data covers: for every source the collector
 * describes (`eng_coverage`), the months of the range it has no row for, or a row of level
 * `none`. `[{ source, months: ['YYYY-MM'] }]`, by source; empty when every month is covered. A page
 * shows a gap as a gap, never as no activity.
 */
export function gapsOf(rows, { from, to }) {
  const months = monthsBetween(from, to);
  const covered = new Map();
  for (const r of coverageAnswer(rows)) {
    if (!covered.has(r.source)) covered.set(r.source, new Set());
    if (r.level !== NO_COVERAGE) covered.get(r.source).add(r.month);
  }
  return [...covered.entries()]
    .map(([source, has]) => ({ source, months: months.filter((m) => !has.has(m)) }))
    .filter((g) => g.months.length > 0);
}

/** A search's words as a LIKE pattern that matches them anywhere, its own `%`, `_` and `\\` taken as written. */
export const likePattern = (q) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

/** Tokens as answered: by kind, and their total. */
export const tokensAnswer = (u) => {
  const t = { input: num(u?.input_tokens), output: num(u?.output_tokens), cacheRead: num(u?.cache_read_tokens), cacheWrite: num(u?.cache_write_tokens) };
  return { ...t, total: t.input + t.output + t.cacheRead + t.cacheWrite };
};

/**
 * `GET /api/eng/usage`'s answer: a tool's use (Claude Code's) by project, login and tool over the
 * range, the most tokens first, every day's, and all of it together. `listUsd` is its API
 * list-price equivalent: **not a cost**, never in a cost field, a total or `ours` (the owner,
 * 2026-11-25: "I don't want to accidentally inflate the real costs").
 */
export function usageAnswer({ ask, perDay, rows }) {
  const byDay = new Map(perDay.map((d) => [d.day, d]));
  const use = (u) => ({ sessions: num(u?.sessions), tokens: tokensAnswer(u), listUsd: cents(u?.list_usd) });
  const answered = rows.map((r) => ({ project: r.project, login: r.login, name: r.name ?? r.login, company: r.company ?? null, tool: r.tool, ...use(r) }));
  const sum = (k) => rows.reduce((n, r) => n + num(r[k]), 0);
  return {
    range: rangeAnswer(ask),
    project: ask.project,
    login: ask.login,
    days: daysBetween(ask.from, ask.to).map((day) => ({ day, ...use(byDay.get(day)) })),
    rows: answered.sort((a, b) => b.tokens.total - a.tokens.total || a.project.localeCompare(b.project) || a.login.localeCompare(b.login) || a.tool.localeCompare(b.tool)),
    totals: use({ sessions: sum('sessions'), input_tokens: sum('input_tokens'), output_tokens: sum('output_tokens'), cache_read_tokens: sum('cache_read_tokens'), cache_write_tokens: sum('cache_write_tokens'), list_usd: sum('list_usd') }),
  };
}

/** A PR as answered. */
export const prAnswer = (p) => ({
  repo: p.repo,
  number: p.number,
  project: p.project,
  title: p.title,
  url: p.url,
  author: p.author,
  createdAt: new Date(p.created_at).toISOString(),
  mergedAt: p.merged_at ? new Date(p.merged_at).toISOString() : null,
  mergedBy: p.merged_by ?? null,
  additions: p.additions,
  deletions: p.deletions,
  kinds: p.kinds,
  reviewers: p.reviewers,
});

/** `GET /api/eng/prs`'s answer: the newest first, at most `ENG_PRS_MAX` (`truncated` when there were more). */
export const prsAnswer = ({ ask, rows }) => ({
  range: rangeAnswer(ask),
  project: ask.project,
  rows: rows.slice(0, ENG_PRS_MAX).map(prAnswer),
  truncated: rows.length > ENG_PRS_MAX,
});

/**
 * A batch's answer: the rows it removed (`replaced`: inside the slices it covered, and for a table
 * by key the rows its keys overwrote), the rows it put in or updated (`inserted`), and each slice it
 * covered with the rows removed there.
 */
export const batchAnswer = ({ table, replaced, inserted, covers }) => ({ table, replaced, inserted, covers });
