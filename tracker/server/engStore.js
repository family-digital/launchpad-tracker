// Engineering's SQL (migrations 10, `engineering`, and 15, `covered_slices`). The rules (what a
// batch may hold, what a read may ask, how answers are shaped) are `eng.js`'s; this keeps batches
// and sums what the pages read.
// Every table and column named here is a constant: nothing a caller sends is written into SQL. The one setting written
// into it, the time zone work's days are counted in, is a time zone's name alone (`ENG_TIME_ZONE_RE`).
import { DEFAULT_ENG_TIME_ZONE, ENG_TABLES, ENG_TABLE_NAMES, ENG_TIME_ZONE_RE, ENG_PRS_MAX, likePattern } from './eng.js';
import { newId } from './ids.js';

/** The SQL that counts days in the time zone `zone`: each table's statements and a range's first and last instant. */
function zoned(zone) {
  if (!ENG_TIME_ZONE_RE.test(zone)) throw new Error(`Engineering’s time zone isn’t a time zone’s name: ${zone}`);
  /** The day a row is on for a batch's days: its `day`, or a PR's (merged, else opened, where work is counted). */
  const DAY_OF = { eng_prs: `(coalesce(t.merged_at, t.created_at) AT TIME ZONE '${zone}')::date` };

  /**
   * Each table's statements (docs/API.md, "Batches"):
   *
   * - `cover`: the rows inside the slices a batch covers ($4, `[{ provider, source }]`), on its days
   *   ($1, $2), in its project ($3, every project's when null) and of its login ($5, a table by login),
   *   removed, and counted by slice. Nothing outside them is ever removed.
   * - `replace`: for a table by key, the rows the batch's keys overwrite.
   * - `insert`: the batch's rows; for a table by day an upsert, since a row outside the slices it
   *   covers may be there already (another sender's, or one it doesn't vouch for).
   */
  const STATEMENTS = Object.fromEntries(
    ENG_TABLE_NAMES.map((table) => {
      const spec = ENG_TABLES[table];
      const rows = `jsonb_populate_recordset(NULL::${table}, $1::jsonb)`;
      const byKey = spec.replaces === 'keys';
      const replace = byKey ? `DELETE FROM ${table} t USING ${rows} r WHERE ${spec.key.map((k) => `t.${k} = r.${k}`).join(' AND ')}` : null;
      const others = Object.keys(spec.columns).filter((c) => !spec.key.includes(c));
      const insert = byKey
        ? `INSERT INTO ${table} SELECT * FROM ${rows}`
        : `INSERT INTO ${table} SELECT * FROM ${rows} ON CONFLICT (${spec.key.join(', ')}) DO UPDATE SET ${others.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`;
      const cover = spec.slices
        ? `WITH gone AS (
             DELETE FROM ${table} t USING jsonb_to_recordset($4::jsonb) AS c(${spec.slices.map((k) => `${k} text`).join(', ')})
              WHERE ${DAY_OF[table] ?? 't.day'} BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR t.project = $3)${spec.byLogin ? ' AND ($5::text IS NULL OR t.login = $5)' : ''}
                AND ${spec.slices.map((k) => `t.${k} = c.${k}`).join(' AND ')}
              RETURNING ${spec.slices.map((k) => `t.${k}`).join(', ')})
           SELECT ${spec.slices.join(', ')}, count(*)::int AS n FROM gone GROUP BY ${spec.slices.join(', ')}`
        : null;
      return [table, { cover, replace, insert }];
    }),
  );
  /** The first and last instant of a range of work's days, in the zone work is counted in. */
  const SPAN = `($1::date)::timestamp AT TIME ZONE '${zone}'`;
  const SPAN_END = `(($2::date) + 1)::timestamp AT TIME ZONE '${zone}'`;
  /** PRs merged in a read's range and project ($1 to $3), and by its author too ($4). */
  const MERGED_RANGE = `pr.merged_at >= ${SPAN} AND pr.merged_at < ${SPAN_END} AND ($3::text IS NULL OR pr.project = $3)`;
  const MERGED_IN = `${MERGED_RANGE} AND ($4::text IS NULL OR pr.author = $4)`;
  return { STATEMENTS, SPAN, SPAN_END, MERGED_RANGE, MERGED_IN };
}

/** Work's sums, on eng_work `w`. */
const WORK_SUMS = `
  count(DISTINCT w.login)::int AS accounts,
  coalesce(sum(w.prs_merged), 0)::float8 AS prs_merged,
  coalesce(sum(w.prs_opened), 0)::float8 AS prs_opened,
  coalesce(sum(w.commits), 0)::float8 AS commits,
  coalesce(sum(w.direct_pushes), 0)::float8 AS direct_pushes,
  coalesce(sum(w.add_code), 0)::float8 AS add_code,
  coalesce(sum(w.add_tests), 0)::float8 AS add_tests,
  coalesce(sum(w.add_docs), 0)::float8 AS add_docs,
  coalesce(sum(w.add_config), 0)::float8 AS add_config,
  coalesce(sum(w.add_other), 0)::float8 AS add_other,
  coalesce(sum(w.del_total), 0)::float8 AS del_total,
  coalesce(sum(w.reviews_given), 0)::float8 AS reviews_given,
  coalesce(sum(w.reviews_received), 0)::float8 AS reviews_received,
  coalesce(sum(w.claude_commits), 0)::float8 AS claude_commits,
  count(DISTINCT w.day) FILTER (WHERE w.prs_opened + w.prs_merged + w.commits + w.direct_pushes + w.reviews_given > 0)::int AS active_days`;
/** Work in a read's range, project and login: $1 from, $2 to, $3 project, $4 login. */
const WORK_IN = `w.day BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR w.project = $3) AND ($4::text IS NULL OR w.login = $4)`;
/** Our people (whose work velocity counts, $5 our companies), and the agents and bots. */
const OUR_PEOPLE = (p) => `${p}.company = ANY($5::text[]) AND ${p}.kind = 'person'`;
const AGENTS = (p) => `${p}.kind <> 'person'`;
const MEDIAN_HOURS = `percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM pr.merged_at - pr.created_at) / 3600)`;
/** Use of tools in a read's range, project and login, on eng_usage `u`: $1 from, $2 to, $3 project, $4 login. */
const USAGE_IN = `u.day BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR u.project = $3) AND ($4::text IS NULL OR u.login = $4)`;
/** Its sessions and tokens, for velocity: never its list-price equivalent, which is no cost and no output. */
const USE_SUMS = `coalesce(sum(u.sessions), 0)::float8 AS sessions,
  coalesce(sum(u.input_tokens + u.output_tokens + u.cache_read_tokens + u.cache_write_tokens), 0)::float8 AS tokens`;
/** All of it, for the usage read. */
const USAGE_SUMS = `coalesce(sum(u.sessions), 0)::float8 AS sessions,
  coalesce(sum(u.input_tokens), 0)::float8 AS input_tokens, coalesce(sum(u.output_tokens), 0)::float8 AS output_tokens,
  coalesce(sum(u.cache_read_tokens), 0)::float8 AS cache_read_tokens, coalesce(sum(u.cache_write_tokens), 0)::float8 AS cache_write_tokens,
  coalesce(sum(u.list_usd), 0)::text AS list_usd`;

/** How velocity is grouped: by its key on work (`w`, its person `p`), on PRs (`pr`, its author `a`) and on use (`u`, its person `p`), and what each group is called. */
const GROUPS = {
  person: { work: 'w.login', name: 'max(p.name)', company: 'max(p.company)', pr: 'pr.author', usage: 'u.login' },
  project: {
    work: 'w.project',
    name: '(SELECT e.name FROM eng_projects e WHERE e.id = w.project)',
    company: '(SELECT e.owner FROM eng_projects e WHERE e.id = w.project)',
    pr: 'pr.project',
    usage: 'u.project',
  },
  company: { work: 'p.company', name: 'p.company', company: 'p.company', pr: 'a.company', usage: 'p.company' },
};

/** The engineering queries on `db` (`createDb`'s), work's days counted in `timeZone` (the Tracker's `ENG_TIME_ZONE`). */
export function createEngStore(db, { timeZone = DEFAULT_ENG_TIME_ZONE } = {}) {
  const { pool } = db;
  const { STATEMENTS, SPAN, SPAN_END, MERGED_RANGE, MERGED_IN } = zoned(timeZone);

  /**
   * A batch (`parseBatch`'s), all or nothing, one at a time per table: the rows inside the slices
   * it covers removed (on its days, in its project and login), for a table by key the rows its keys
   * overwrite, its rows put in or updated, and the batch kept (`keyId`, the collector's key; the
   * slices it covered and the rows removed in each). `{ table, replaced, inserted, covers: [{
   * ...slice, replaced }] }`. A batch that covers nothing removes nothing.
   */
  function saveBatch({ batch, keyId }) {
    const { table, project, login, from, to, covers, rows } = batch;
    const spec = ENG_TABLES[table];
    const { cover, replace, insert } = STATEMENTS[table];
    const sliceKey = (s) => JSON.stringify(spec.slices.map((k) => s[k]));
    return db.inTransaction(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`eng:${table}`]);
      const json = JSON.stringify(rows);
      const covered = covers.map((slice) => ({ ...slice, replaced: 0 }));
      let replaced = 0;
      if (covered.length > 0) {
        const { rows: gone } = await c.query(cover, [from, to, project, JSON.stringify(covers), ...(spec.byLogin ? [login] : [])]);
        const bySlice = new Map(covered.map((s) => [sliceKey(s), s]));
        for (const g of gone) {
          bySlice.get(sliceKey(g)).replaced = g.n;
          replaced += g.n;
        }
      }
      if (replace) replaced += (await c.query(replace, [json])).rowCount;
      const added = await c.query(insert, [json]);
      await c.query(
        'INSERT INTO eng_batches (id, key_id, table_name, project, login, from_day, to_day, replaced, inserted, covers) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)',
        [newId(), keyId, table, project, login, from, to, replaced, added.rowCount, JSON.stringify(covered)],
      );
      return { table, replaced, inserted: added.rowCount, covers: covered };
    });
  }

  /** Cost lines in a read's range and project; the portfolio's without the client's. */
  const COSTS_IN = `day BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR project = $3) AND (NOT $4::boolean OR provider <> 'client')`;
  const costArgs = (ask) => [ask.from, ask.to, ask.project, ask.view === 'portfolio'];

  /** What the portfolio leaves out: the client's lines (as `costs` sums them) and their dollars; null in the project view. */
  async function droppedOf(ask) {
    if (ask.view !== 'portfolio') return null;
    const { rows: [dropped] } = await pool.query(
      `SELECT count(*)::int AS lines, coalesce(sum(usd), 0)::text AS usd FROM (
         SELECT sum(usd) AS usd FROM eng_costs
          WHERE day BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR project = $3) AND provider = 'client'
          GROUP BY project, source, category, detail, unit) x`,
      [ask.from, ask.to, ask.project],
    );
    return dropped;
  }

  /** `summaryAnswer`'s values for a read (`parseEngQuery`'s `ask`), our people those of our organizations (`names`). */
  async function summary(ask, names) {
    const args = [ask.from, ask.to, ask.project, null];
    const work = (who, more = []) => pool.query(`SELECT ${WORK_SUMS} FROM eng_work w JOIN eng_people p ON p.login = w.login WHERE ${WORK_IN} AND ${who('p')}`, [...args, ...more]);
    const [projects, costs, people, agents, freshness, dropped] = await Promise.all([
      pool.query('SELECT id, name, client, owner, shared FROM eng_projects WHERE ($1::text IS NULL OR id = $1) ORDER BY shared, lower(name), id', [ask.project]),
      pool.query(`SELECT provider, source, sum(usd)::text AS usd FROM eng_costs WHERE ${COSTS_IN} GROUP BY provider, source`, costArgs(ask)),
      work(OUR_PEOPLE, [names.organizations]),
      work(AGENTS),
      pool.query('SELECT table_name, max(at) AS at FROM eng_batches WHERE ($1::text IS NULL OR project = $1 OR project IS NULL) GROUP BY table_name', [ask.project]),
      droppedOf(ask),
    ]);
    return { projects: projects.rows, costs: costs.rows, people: people.rows[0], agents: agents.rows[0], freshness: freshness.rows, dropped };
  }

  /** `costsAnswer`'s values: the dollars a day by provider and source, and the lines over the range, the largest first. */
  async function costs(ask) {
    const [perDay, lines, dropped] = await Promise.all([
      pool.query(`SELECT day, provider, source, sum(usd)::text AS usd FROM eng_costs WHERE ${COSTS_IN} GROUP BY day, provider, source`, costArgs(ask)),
      pool.query(
        `SELECT project, provider, source, category, detail, unit, sum(usd)::text AS usd, sum(quantity)::text AS quantity, bool_or(estimated) AS estimated
           FROM eng_costs WHERE ${COSTS_IN}
          GROUP BY project, provider, source, category, detail, unit
          ORDER BY sum(usd) DESC, project, provider, source, category, detail`,
        costArgs(ask),
      ),
      droppedOf(ask),
    ]);
    return { perDay: perDay.rows, lines: lines.rows, dropped };
  }

  /** `velocityAnswer`'s values for a read grouped by `ask.by`, our people those of our organizations (`names`). */
  async function velocity(ask, names) {
    const group = GROUPS[ask.by];
    const args = [ask.from, ask.to, ask.project, ask.login, names.organizations];
    const scope = [ask.from, ask.to, ask.project];
    const medians = (key, who) =>
      pool.query(
        `SELECT ${key} AS key, GROUPING(${key}) = 1 AS total, ${MEDIAN_HOURS} AS hours
           FROM eng_prs pr JOIN eng_people a ON a.login = pr.author
          WHERE ${MERGED_IN} AND ${who('a')}
          GROUP BY GROUPING SETS ((${key}), ())`,
        args,
      );
    const none = { rows: [] };
    const [work, ourMedians, usage, agents, agentMedians, agentUsage, excluded, perDay, deploys, leadTimes] = await Promise.all([
      pool.query(
        `SELECT ${group.work} AS key, GROUPING(${group.work}) = 1 AS total, ${group.name} AS name, ${group.company} AS company, ${WORK_SUMS}
           FROM eng_work w JOIN eng_people p ON p.login = w.login
          WHERE ${WORK_IN} AND ${OUR_PEOPLE('p')}
          GROUP BY GROUPING SETS ((${group.work}), ())`,
        args,
      ),
      medians(group.pr, OUR_PEOPLE),
      pool.query(
        `SELECT ${group.usage} AS key, GROUPING(${group.usage}) = 1 AS total, ${USE_SUMS}
           FROM eng_usage u JOIN eng_people p ON p.login = u.login
          WHERE ${USAGE_IN} AND ${OUR_PEOPLE('p')}
          GROUP BY GROUPING SETS ((${group.usage}), ())`,
        args,
      ),
      pool.query(
        `SELECT w.login AS key, max(p.name) AS name, max(p.company) AS company, ${WORK_SUMS}
           FROM eng_work w JOIN eng_people p ON p.login = w.login
          WHERE ${WORK_IN} AND ${AGENTS('p')}
          GROUP BY w.login`,
        args.slice(0, 4),
      ),
      pool.query(
        `SELECT pr.author AS key, false AS total, ${MEDIAN_HOURS} AS hours
           FROM eng_prs pr JOIN eng_people a ON a.login = pr.author
          WHERE ${MERGED_IN} AND ${AGENTS('a')}
          GROUP BY pr.author`,
        args.slice(0, 4),
      ),
      pool.query(
        `SELECT u.login AS key, false AS total, ${USE_SUMS}
           FROM eng_usage u JOIN eng_people p ON p.login = u.login
          WHERE ${USAGE_IN} AND ${AGENTS('p')}
          GROUP BY u.login`,
        args.slice(0, 4),
      ),
      pool.query(
        `SELECT count(DISTINCT w.login)::int AS accounts, coalesce(sum(w.prs_merged), 0)::float8 AS prs_merged, coalesce(sum(w.commits), 0)::float8 AS commits
           FROM eng_work w LEFT JOIN eng_people p ON p.login = w.login
          WHERE ${WORK_IN} AND (p.login IS NULL OR (p.kind = 'person' AND NOT p.company = ANY($5::text[])))`,
        args,
      ),
      pool.query(
        `SELECT w.day, ${WORK_SUMS} FROM eng_work w JOIN eng_people p ON p.login = w.login
          WHERE ${WORK_IN} AND ${OUR_PEOPLE('p')} GROUP BY w.day`,
        args,
      ),
      // DORA is a project's: a person's page has none.
      ask.login
        ? none
        : pool.query(
            `SELECT project AS key, GROUPING(project) = 1 AS total, coalesce(sum(ok), 0)::float8 AS ok, coalesce(sum(failed), 0)::float8 AS failed,
                    coalesce(sum(blocked), 0)::float8 AS blocked, coalesce(sum(cancelled), 0)::float8 AS cancelled
               FROM eng_deploys WHERE day BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR project = $3)
              GROUP BY GROUPING SETS ((project), ())`,
            scope,
          ),
      ask.login
        ? none
        : pool.query(
            `SELECT pr.project AS key, GROUPING(pr.project) = 1 AS total, ${MEDIAN_HOURS} AS hours
               FROM eng_prs pr WHERE ${MERGED_RANGE}
              GROUP BY GROUPING SETS ((pr.project), ())`,
            scope,
          ),
    ]);
    return {
      work: work.rows,
      medians: ourMedians.rows,
      usage: usage.rows,
      agents: agents.rows,
      agentMedians: agentMedians.rows,
      agentUsage: agentUsage.rows,
      excluded: excluded.rows[0],
      perDay: perDay.rows,
      deploys: deploys.rows,
      leadTimes: leadTimes.rows,
    };
  }

  /** `prsAnswer`'s rows: PRs opened or merged in the range, the newest first, one more than answered (so the answer knows it was cut). */
  async function prs(ask) {
    const { rows } = await pool.query(
      `SELECT repo, number, project, title, url, author, created_at, merged_at, merged_by, additions, deletions, kinds, reviewers
         FROM eng_prs pr
        WHERE ($3::text IS NULL OR pr.project = $3) AND ($4::text IS NULL OR pr.author = $4)
          AND ((pr.created_at >= ${SPAN} AND pr.created_at < ${SPAN_END}) OR (pr.merged_at >= ${SPAN} AND pr.merged_at < ${SPAN_END}))
          AND ($5::text IS NULL OR pr.title ILIKE $5 OR pr.repo ILIKE $5 OR pr.number::text = $6)
        ORDER BY coalesce(pr.merged_at, pr.created_at) DESC, pr.repo, pr.number
        LIMIT $7`,
      [ask.from, ask.to, ask.project, ask.login, ask.q ? likePattern(ask.q) : null, ask.q, ENG_PRS_MAX + 1],
    );
    return rows;
  }

  /**
   * `usageAnswer`'s values: a tool's use a day, and by project, login and tool over the range. It
   * is read here alone: no cost query reads eng_usage.
   */
  async function usage(ask) {
    const args = [ask.from, ask.to, ask.project, ask.login];
    const [perDay, rows] = await Promise.all([
      pool.query(`SELECT u.day, ${USAGE_SUMS} FROM eng_usage u WHERE ${USAGE_IN} GROUP BY u.day`, args),
      pool.query(
        `SELECT u.project, u.login, max(p.name) AS name, max(p.company) AS company, u.tool, ${USAGE_SUMS}
           FROM eng_usage u LEFT JOIN eng_people p ON p.login = u.login
          WHERE ${USAGE_IN}
          GROUP BY u.project, u.login, u.tool`,
        args,
      ),
    ]);
    return { perDay: perDay.rows, rows: rows.rows };
  }

  /** What each source's data covers, every month the collector has described. */
  async function coverage() {
    const { rows } = await pool.query('SELECT month, source, level, note FROM eng_coverage');
    return rows;
  }

  return { saveBatch, summary, costs, velocity, prs, usage, coverage };
}
