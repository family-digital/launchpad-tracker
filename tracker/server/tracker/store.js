// The Tracker's queries. **One read** (`getTracker`), the
// people's and the agent's alike, a fixed number of queries; and **one item
// writer** (`saveTrackerItem`), for the people's calls, the agent's and the
// import: it locks the item, checks its version, who set it, the rules across
// fields and its links, then writes it and its version. The rules are
// `model.js`'s. **A caller without `queue.read`** (a client) is answered every
// read without engineering's queue (`queue: false`: `queueHidden`, `withoutQueue`),
// and a hidden item is, to them, no item.
import { refused } from '../db.js';
import { newId } from '../ids.js';
import { MODULES } from '../modules.js';
import { grantsThatMay } from '../people.js';
import {
  TRACKER_BUILT_STATUSES,
  TRACKER_COMMENT_SAYS,
  TRACKER_WORK_SAYS,
  changedFrom,
  changesWithout,
  holdsTask,
  isHidden,
  nextReadyTask,
  queueHidden,
  withoutQueue,
  trackerChangeAnswer,
  withReady,
  TRACKER_IMPORT_SAYS,
  TRACKER_SAYS,
  trackerCommentAnswer,
  trackerIdPrefix,
  trackerItemAnswer,
  trackerItemRefusal,
  trackerRunAnswer,
  runFieldsOf,
  itemsOf,
  sessionOf,
} from './model.js';

/** Each kind's table, never a caller's text: the plain Tracker's, and a module's kinds' (`itemsOf`, `tables`). */
const TRACKER_TABLES = Object.freeze({ goals: 'tracker_goals', tasks: 'tracker_tasks', dates: 'tracker_dates' });
/** The order each kind is read in: the plain Tracker's, or a module's (`itemsOf`, `orders`). */
const TRACKER_ORDER = Object.freeze({
  goals: 'sort NULLS LAST, from_date NULLS LAST, id',
  tasks: 'created_at, id',
  dates: 'kind, target NULLS LAST, id',
});
/** A module's table: lower-case letters and `_`. Its order: columns, `coalesce(…)`, `NULLS LAST` and commas, nothing else. */
const TABLE_RE = /^[a-z][a-z_]{0,62}$/;
const ORDER_RE = /^[a-z_(), ]+$/i;

/** Who may own a task: the grants with `task.own` (the roles, and agents that work the plan), as a query's parameter. */
const OWNER_GRANTS = grantsThatMay('task.own');
/** A person's grant (`grantOf`, people.js) in SQL: their role, and an agent's scope beside it. */
const GRANT = "(p.role || coalesce(':' || p.agent_scope, ''))";

/** A column a module names for a run field: lower-case letters and `_`, so it is never a caller's text in SQL. */
const COLUMN_RE = /^[a-z][a-z_]{0,62}$/;

/**
 * The Tracker's queries on `db` (`createDb`'s), with what the Tracker's modules add to an agent's run (`modules`,
 * `runFieldsOf`).
 */
export function createTrackerStore(db, { modules = MODULES } = {}) {
  const { pool } = db;
  // The kinds this Tracker holds (`itemsOf`), each one's table and order, and every table in the order a replacing
  // import empties them: comments and runs, every kind's but the goals', then the goals'.
  const spec = itemsOf(modules);
  const TABLES = { ...TRACKER_TABLES, ...spec.tables };
  const ORDER = { ...TRACKER_ORDER, ...spec.orders };
  for (const kind of spec.kinds) {
    if (!TABLE_RE.test(TABLES[kind] ?? '') || !ORDER_RE.test(ORDER[kind] ?? '')) throw new Error(`A kind’s table is lower-case letters and _, and its order columns: ${kind}`);
  }
  const ALL_TABLES = ['tracker_comments', 'tracker_runs', ...spec.kinds.filter((k) => k !== 'goals').map((k) => TABLES[k]), TABLES.goals];
  // A run field a module keeps from the latest run that set it (`latest`): the read takes it from that run.
  const latestSet = runFieldsOf(modules).filter((f) => f.latest);
  for (const f of latestSet) if (!COLUMN_RE.test(f.column)) throw new Error(`A run field’s column is lower-case letters and _: ${f.column}`);

  /**
   * Everything the Tracker shows, in one answer: the items of each kind it
   * holds (`itemsOf`), with removed items marked; the latest run, with each field a module
   * keeps from the latest run that set it; each closed week's summary, newest first; the
   * team (who can own a task) and the name of everyone an item names; and
   * whether the agent has a live key (`agentKey`), in the runs' own query.
   * `queue: false` (a caller without `queue.read`) leaves engineering's queue
   * out (`withoutQueue`), and names no one only a hidden item or its comments name.
   */
  async function getTracker({ queue = true } = {}) {
    const items = (kind) => pool.query(`SELECT to_jsonb(t) AS row FROM ${TABLES[kind]} t ORDER BY ${ORDER[kind]}`);
    const read = await Promise.all([
      ...spec.kinds.map(items),
      pool.query(
        `SELECT (SELECT to_jsonb(r) FROM tracker_runs r WHERE r.removed_at IS NULL ORDER BY ran_at DESC, id DESC LIMIT 1) AS latest,
                ${latestSet.map((f, i) => `(SELECT r.${f.column} FROM tracker_runs r WHERE r.removed_at IS NULL AND r.${f.column} IS NOT NULL ORDER BY ran_at DESC, id DESC LIMIT 1) AS set_${i},`).join('\n')}
                EXISTS (SELECT 1 FROM tracker_agent_keys k WHERE k.revoked_at IS NULL) AS keyed`,
      ),
      pool.query(
        `SELECT DISTINCT ON (week_key) week_key, week_summary, ran_at FROM tracker_runs
          WHERE week_key IS NOT NULL AND week_summary IS NOT NULL AND removed_at IS NULL ORDER BY week_key DESC, ran_at DESC`,
      ),
    ]);
    const [runs, weeks] = read.slice(spec.kinds.length);
    const latest = trackerRunAnswer(runs.rows[0].latest, modules);
    const answerOf = (kind, i) => read[i].rows.map((r) => trackerItemAnswer(kind, r.row, spec));
    const whole = {
      ...Object.fromEntries(spec.kinds.map((kind, i) => [kind, kind === 'tasks' ? withReady(answerOf(kind, i)) : answerOf(kind, i)])),
      run: latest ? { ...latest, ...Object.fromEntries(latestSet.map((f, i) => [f.name, runs.rows[0][`set_${i}`] ?? []])) } : null,
      // Whether the weekday agent has a live key here: without one it can't run, and the pages say it isn't set up.
      agentKey: runs.rows[0].keyed,
      weeks: weeks.rows.map((w) => ({ week: w.week_key, summary: w.week_summary, writtenAt: new Date(w.ran_at).toISOString() })),
    };
    const hidden = queue ? { tasks: new Set(), goals: new Set() } : queueHidden(whole.tasks);
    const answered = queue ? whole : withoutQueue(whole, hidden);
    const named = new Set();
    for (const kind of spec.kinds) {
      for (const item of answered[kind]) for (const id of [item.createdBy, item.updatedBy, item.removedBy, item.owner, item.assignedBy]) if (id) named.add(id);
    }
    // Comments' authors are named too: a client who comments isn't on the team. Not those of a hidden item's alone.
    const { rows: people } = await pool.query(
      `SELECT p.id, p.name, (${GRANT} = ANY($2::text[]) AND p.removed_at IS NULL) AS team FROM people p
        WHERE p.id = ANY($1::text[]) OR (${GRANT} = ANY($2::text[]) AND p.removed_at IS NULL)
           OR p.id IN (SELECT unnest(ARRAY[c.author_id, c.resolved_by]) FROM tracker_comments c
                        WHERE c.removed_at IS NULL AND NOT (c.item_kind = 'tasks' AND c.item_id = ANY($3::text[])) AND NOT (c.item_kind = 'goals' AND c.item_id = ANY($4::text[])))
        ORDER BY lower(p.name), p.id`,
      [[...named], OWNER_GRANTS, [...hidden.tasks], [...hidden.goals]],
    );
    return {
      ...answered,
      team: people.filter((p) => p.team).map((p) => ({ id: p.id, name: p.name })),
      names: Object.fromEntries(people.map((p) => [p.id, p.name])),
    };
  }

  /**
   * What a read without `queue.read` leaves out now (`queueHidden`, from every task, removed and
   * proposed ones too): `{ tasks, goals }`, Sets of ids. `client` a transaction's.
   */
  async function hiddenQueue(client = pool) {
    const { rows } = await client.query('SELECT to_jsonb(t) AS row FROM tracker_tasks t');
    return queueHidden(rows.map((r) => trackerItemAnswer('tasks', r.row, spec)));
  }

  /** Whether the item `kind` `id` is hidden from a caller who may not read the queue (`queue: false`); never from one who may. */
  const hiddenFrom = async (queue, kind, id, client = pool) => !queue && isHidden(await hiddenQueue(client), kind, id);

  /** One item, as the calls answer it, or null. `client` a transaction's, `lock` to hold it. */
  async function trackerItemOn(client, kind, id, { lock = false } = {}) {
    const { rows } = await client.query(`SELECT to_jsonb(t) AS row FROM ${TABLES[kind]} t WHERE t.id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
    return rows[0] ? trackerItemAnswer(kind, rows[0].row, spec) : null;
  }

  /**
   * One item, as the calls answer it, or null: what an alert names, checked and linked, and what a
   * module's record is about. `client` a transaction's, `lock` to hold it there for the transaction.
   */
  const getTrackerItem = (kind, id, { client = pool, lock = false } = {}) => trackerItemOn(client, kind, id, { lock });

  /**
   * Why an item's links can't be, as `TRACKER_SAYS`' words, or null: only what
   * the change names is checked. Its goal must be one in the Tracker, its
   * owner one of the team, and each task it newly waits on a task in the
   * Tracker (one it waited on already stays, removed or not).
   */
  async function trackerLinkRefusal(client, kind, fields, current) {
    const goal = fields.goal ?? null;
    const owner = kind === 'tasks' ? fields.owner ?? null : null;
    const waits = kind === 'tasks' && fields.waitsOn ? fields.waitsOn.filter((id) => !(current?.waitsOn ?? []).includes(id)) : [];
    if (!goal && !owner && !waits.length) return null;
    const { rows: [r] } = await client.query(
      `SELECT ($1::text IS NULL OR EXISTS (SELECT 1 FROM tracker_goals WHERE id = $1)) AS goal_ok,
              ($2::text IS NULL OR EXISTS (SELECT 1 FROM people p WHERE p.id = $2 AND ${GRANT} = ANY($4::text[]) AND p.removed_at IS NULL)) AS owner_ok,
              (SELECT count(*) FROM tracker_tasks WHERE id = ANY($3::text[])) = cardinality($3::text[]) AS waits_ok`,
      [goal, owner, waits, OWNER_GRANTS],
    );
    if (!r.goal_ok) return TRACKER_SAYS.noGoal;
    if (!r.owner_ok) return TRACKER_SAYS.notTeam;
    return r.waits_ok ? null : TRACKER_SAYS.noWaitsOn;
  }

  /**
   * The one item writer: adds an item (`create`, with `id` the agent's or an
   * import's, else a new one with the kind's prefix) or changes one, under a
   * lock on its row. `fields` are `parseTrackerItem`'s; `by` the person
   * (`{ userId }`), or `{ agent: true }`. A change names the version it was
   * made from (`ifVersion`). **The agent never changes what a person set.** A
   * person's write is `set_by: person`; the agent's `set_by: agent` with no
   * person, and what the agent adds is proposed unless it is extra done work.
   * A change of owner records who assigned it. `meta` is the import's alone:
   * an item's own who and when, as the artifact kept them. `why` is what the
   * change is kept with beside who: `{ reason, overrode }` (null for none), and
   * `by.as` the agent a call named under a shared key. **A change made with a
   * key (`keyed`) to a task's done check, once it has one, says why**: a check is
   * decided before the work. Answers `{ item }`, or `{ refused: { status, error,
   * item? } }` in words, `item` being the item as it is now for a stale version.
   */
  async function saveTrackerItem({ kind, id = null, fields, proposed, ifVersion = null, by, create = false, meta = null, why = null, keyed = false }, client = null) {
    const write = async (c) => {
      const table = TABLES[kind];
      const agent = by?.agent === true;
      const current = create ? null : await trackerItemOn(c, kind, id, { lock: true });
      if (create) {
        if (id && (await trackerItemOn(c, kind, id))) return { refused: { status: 409, error: TRACKER_SAYS.alreadyThere } };
      } else {
        if (!current) return { refused: { status: 404, error: TRACKER_SAYS.gone } };
        if (agent && current.setBy === 'person') return { refused: { status: 409, error: TRACKER_SAYS.personSet } };
        if (ifVersion !== current.version) return { refused: { status: 409, error: TRACKER_SAYS.stale, item: current } };
        if (current.removed) return { refused: { status: 409, error: TRACKER_SAYS.removed } };
        if (keyed && kind === 'tasks' && current.doneCheck && fields.doneCheck !== undefined && fields.doneCheck !== current.doneCheck && !why?.reason) {
          return { refused: { status: 400, error: TRACKER_WORK_SAYS.checkWhy } };
        }
      }
      const itemId = current?.id ?? id ?? `${trackerIdPrefix(kind, fields, spec)}-${newId()}`;
      const refusal = trackerItemRefusal(kind, { ...(current ?? {}), ...fields, id: itemId }, spec);
      if (refusal) return { refused: { status: 400, error: refusal } };
      const linked = await trackerLinkRefusal(c, kind, fields, current);
      if (linked) return { refused: { status: 400, error: linked } };

      const specs = spec.fields[kind];
      const values = Object.fromEntries(Object.entries(fields).map(([name, v]) => [specs[name].column, ['parts', 'object'].includes(specs[name].type) ? JSON.stringify(v) : v]));
      if (kind === 'tasks' && fields.owner !== undefined && fields.owner !== (current?.owner ?? null)) {
        values.assigned_by = fields.owner && !agent ? by.userId : null;
      }
      const who = agent ? null : by.userId;
      if (create) {
        const extraDone = kind === 'tasks' && fields.extra === true;
        Object.assign(values, {
          id: itemId,
          created_by: who,
          updated_by: who,
          set_by: agent ? 'agent' : 'person',
          proposed: proposed ?? (agent && !extraDone),
          ...(meta ?? {}),
        });
        const columns = Object.keys(values);
        const { rows } = await c.query(
          `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING to_jsonb(${table}) AS row`,
          columns.map((col) => values[col]),
        );
        return { item: trackerItemAnswer(kind, rows[0].row, spec) };
      }
      Object.assign(values, { updated_by: who, set_by: agent ? 'agent' : 'person', ...(proposed === undefined ? {} : { proposed }) });
      const columns = Object.keys(values);
      const { rows } = await c.query(
        `UPDATE ${table} SET ${columns.map((col, i) => `${col} = $${i + 2}`).join(', ')}, updated_at = now(), version = version + 1
          WHERE id = $1 RETURNING to_jsonb(${table}) AS row`,
        [itemId, ...columns.map((col) => values[col])],
      );
      await keepChange(c, {
        kind,
        id: itemId,
        version: rows[0].row.version,
        who,
        as: agent ? null : by.as,
        setBy: agent ? 'agent' : 'person',
        before: changedFrom(current, proposed === undefined ? fields : { ...fields, proposed }),
        ...why,
      });
      return { item: trackerItemAnswer(kind, rows[0].row, spec) };
    };
    return client ? write(client) : db.inTransaction(write);
  }

  /**
   * Removes an item, or brings it back: a soft removal, with who, when and an
   * optional note; its comments and the tasks that wait on it stay. A
   * person's alone. `{ item }` or `{ refused }`, as `saveTrackerItem`.
   */
  function setTrackerItemRemoved({ kind, id, removed, note = null, by }) {
    return db.inTransaction(async (c) => {
      const current = await trackerItemOn(c, kind, id, { lock: true });
      if (!current) return { refused: { status: 404, error: TRACKER_SAYS.gone } };
      if (current.removed === removed) return { refused: { status: 409, error: removed ? TRACKER_SAYS.removed : TRACKER_SAYS.notRemoved } };
      const table = TABLES[kind];
      const { rows } = await c.query(
        `UPDATE ${table} SET removed_at = CASE WHEN $2 THEN now() END, removed_by = CASE WHEN $2 THEN $3 END,
                removed_note = CASE WHEN $2 THEN $4 END, updated_by = $3, updated_at = now(), set_by = 'person', version = version + 1
          WHERE id = $1 RETURNING to_jsonb(${table}) AS row`,
        [id, removed, by.userId, note],
      );
      await keepChange(c, { kind, id, version: rows[0].row.version, who: by.userId, as: by.as, setBy: 'person', before: { removed: current.removed, removedNote: current.removedNote } });
      return { item: trackerItemAnswer(kind, rows[0].row, spec) };
    });
  }

  /**
   * A change kept, in the transaction that made it: the version it made, who (and the agent named
   * under their key, `as`), what each changed field was before, and why: the caller's `reason` and
   * the refusals it `overrode`, cut to what the column holds.
   */
  const keepChange = (c, { kind, id, version, who, as = null, setBy, before, reason = null, overrode = null }) =>
    c.query('INSERT INTO tracker_changes (kind, item_id, version, changed_by, set_by, before, reason, overrode, acting_as) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [
      kind,
      id,
      version,
      who,
      setBy,
      JSON.stringify(before),
      reason,
      overrode && overrode.length > 2000 ? `${overrode.slice(0, 1999)}\u2026` : overrode,
      as ?? null,
    ]);

  /**
   * An item's changes, oldest first, each with who made it. Null when there's no such item, or it
   * is hidden from a caller without `queue.read` (`queue: false`), whose changes name nothing hidden.
   */
  async function listTrackerChanges(kind, itemId, { queue = true } = {}) {
    if (!(await trackerItemOn(pool, kind, itemId))) return null;
    const hidden = queue ? null : await hiddenQueue();
    if (hidden && isHidden(hidden, kind, itemId)) return null;
    const { rows } = await pool.query(
      `SELECT c.*, p.name AS changed_by_name FROM tracker_changes c LEFT JOIN people p ON p.id = c.changed_by
        WHERE c.kind = $1 AND c.item_id = $2 ORDER BY c.version, c.id`,
      [kind, itemId],
    );
    const changes = rows.map(trackerChangeAnswer);
    return hidden ? changesWithout(changes, hidden) : changes;
  }

  /** The next task a session may take, or null (`nextReadyTask`): `personId`'s own first. */
  const nextTrackerTask = async (personId = null) => nextReadyTask(await getTracker(), personId);

  /**
   * A task taken by `caller` (`{ id, name, as }`), in the transaction `c` holding its row
   * (`current`, read under a lock): it becomes doing, its session the caller's (`sessionOf`), and
   * the caller its owner. Holding it already changes nothing. **A reason (`because`) gets past where
   * the task stands and what it waits on**: a task that isn't to do, one someone else has, one that
   * waits on a task still being built (its waits stay). The take is then kept with that reason and
   * the refusals it got past. Nothing gets past a task that is removed, proposed (not in the plan)
   * or has no done check. Refused without a reason, the refusal says whether one would do
   * (`overridable`); the first refusal is said, in the order the calls always said them.
   */
  async function takeHeld(c, current, { caller, because = null, by }) {
    const no = (error, status = 409, overridable = false) => ({ refused: { status, error, ...(overridable ? { overridable: true } : {}) } });
    if (!current) return no(TRACKER_SAYS.gone, 404);
    if (current.removed) return no(TRACKER_SAYS.removed);
    if (holdsTask(current, caller)) return { item: current };
    const stands = [];
    if (current.status === 'doing') stands.push(current.session ? TRACKER_WORK_SAYS.taken(current.session) : TRACKER_WORK_SAYS.someoneHas);
    else if (current.status !== 'todo') stands.push(TRACKER_WORK_SAYS.notTodo);
    const fatal = [current.proposed && TRACKER_WORK_SAYS.proposed, !current.doneCheck && TRACKER_WORK_SAYS.noCheck].filter(Boolean);
    const { rows } = await c.query('SELECT title FROM tracker_tasks WHERE id = ANY($1::text[]) AND status <> ALL($2::text[]) AND removed_at IS NULL ORDER BY title', [current.waitsOn, TRACKER_BUILT_STATUSES]);
    const waits = rows.length ? [TRACKER_WORK_SAYS.waits(rows.map((r) => r.title))] : [];
    if (fatal.length) return no(because ? fatal[0] : [...stands, ...fatal][0]);
    const past = [...stands, ...waits];
    if (past.length && !because) return no(past[0], 409, true);
    const fields = { status: 'doing', session: sessionOf(caller.name, caller.as), owner: caller.id };
    return saveTrackerItem({ kind: 'tasks', id: current.id, fields, ifVersion: current.version, by, why: { reason: because, overrode: past.length ? past.join(' ') : null } }, c);
  }

  /**
   * A task taken by a session (`takeHeld`), under a lock on its row, so of two sessions that ask
   * at once one is refused.
   */
  function takeTrackerTask({ id, caller, because = null, by }) {
    return db.inTransaction(async (c) => takeHeld(c, await trackerItemOn(c, 'tasks', id, { lock: true }), { caller, because, by }));
  }

  /**
   * A task finished by the session that has it, with the result of its done check in a line:
   * done on `day`, or ready for QA or approved when `status` says so, its result dated `day`.
   * **One the caller doesn't hold is taken first**, as `takeHeld` takes it (with `because`, which
   * the take is then kept with), and finished in the same transaction: two changes. Refused when
   * it has no done check (the check is decided before the work, so a task without one can't be
   * said to be finished), and when it can't be taken.
   */
  function finishTrackerTask({ id, caller, result, status = 'done', day, because = null, by }) {
    return db.inTransaction(async (c) => {
      let current = await trackerItemOn(c, 'tasks', id, { lock: true });
      if (!current) return { refused: { status: 404, error: TRACKER_SAYS.gone } };
      if (current.removed) return { refused: { status: 409, error: TRACKER_SAYS.removed } };
      let reason = because;
      if (!holdsTask(current, caller)) {
        const taken = await takeHeld(c, current, { caller, because, by });
        if (taken.refused) return taken;
        current = taken.item;
        reason = null;
      }
      if (!current.doneCheck) return { refused: { status: 409, error: TRACKER_WORK_SAYS.noCheck } };
      const fields = { status, result, resultOn: day, ...(status === 'done' ? { doneOn: day } : {}) };
      return saveTrackerItem({ kind: 'tasks', id, fields, ifVersion: current.version, by, why: { reason } }, c);
    });
  }

  /**
   * A task's status changed by `caller`, with the reason it gives (`because`), kept in its
   * changes. To `doing` is a take (`takeHeld`, the reason getting past where it stands). To `todo`
   * or `decide`, no one is doing it: its session is cleared (its owner stays). To `qa`, `approved`
   * or `done`, it is finished: it needs a done check and a result, `result` (dated `day`) or the
   * one it holds; done is dated `day` when it wasn't done. A `result` goes with any status, as the
   * check's last. The status it has, with no result, changes nothing.
   */
  function setTrackerTaskStatus({ id, caller, status, because, result = null, day, by }) {
    return db.inTransaction(async (c) => {
      const current = await trackerItemOn(c, 'tasks', id, { lock: true });
      const no = (error, code = 409) => ({ refused: { status: code, error } });
      if (!current) return no(TRACKER_SAYS.gone, 404);
      if (current.removed) return no(TRACKER_SAYS.removed);
      if (status === 'doing') {
        const taken = await takeHeld(c, current, { caller, because, by });
        if (taken.refused || !result) return taken;
        return saveTrackerItem({ kind: 'tasks', id, fields: { result, resultOn: day }, ifVersion: taken.item.version, by, why: { reason: because } }, c);
      }
      if (status === current.status && !result) return { item: current };
      const fields = { status, ...(result ? { result, resultOn: day } : {}) };
      if (TRACKER_BUILT_STATUSES.includes(status)) {
        if (!current.doneCheck) return no(TRACKER_WORK_SAYS.noCheck);
        if (!result && !current.result) return no(TRACKER_WORK_SAYS.noResultYet);
        if (status === 'done' && current.status !== 'done') fields.doneOn = day;
      } else {
        fields.session = null;
      }
      return saveTrackerItem({ kind: 'tasks', id, fields, ifVersion: current.version, by, why: { reason: because } }, c);
    });
  }

  /** An item's comments, oldest first, removed ones left out. Null when there's no such item, or it is hidden from the caller (`queue: false`). */
  async function listTrackerComments(kind, itemId, { queue = true } = {}) {
    if (await hiddenFrom(queue, kind, itemId)) return null;
    const { rows } = await pool.query(
      `SELECT EXISTS (SELECT 1 FROM ${TABLES[kind]} WHERE id = $2) AS found,
              coalesce((SELECT json_agg(to_jsonb(c) ORDER BY c.created_at, c.id) FROM tracker_comments c
                         WHERE c.item_kind = $1 AND c.item_id = $2 AND c.removed_at IS NULL), '[]') AS comments`,
      [kind, itemId],
    );
    return rows[0].found ? rows[0].comments.map(trackerCommentAnswer) : null;
  }

  /**
   * A person's comment on an item. `{ comment }`, or `{ refused }` for an item not there, or hidden
   * from the commenter (`queue: false`). `client` a transaction's (a module's that writes more).
   */
  async function addTrackerComment({ kind, itemId, body, by, queue = true }, client = pool) {
    if (await hiddenFrom(queue, kind, itemId, client)) return { refused: { status: 404, error: TRACKER_SAYS.gone } };
    const { rows } = await client.query(
      `INSERT INTO tracker_comments (id, item_kind, item_id, author_id, body, created_by, updated_by)
       SELECT $1, $2, $3, $4, $5, $4, $4 WHERE EXISTS (SELECT 1 FROM ${TABLES[kind]} WHERE id = $3)
       RETURNING to_jsonb(tracker_comments) AS row`,
      [`k-${newId()}`, kind, itemId, by.userId, body],
    );
    return rows[0] ? { comment: trackerCommentAnswer(rows[0].row) } : { refused: { status: 404, error: TRACKER_SAYS.gone } };
  }

  /**
   * A change to a comment: its words, or its removal, its author's alone;
   * resolving or reopening it, anyone's who may comment. Under a lock on it.
   * `{ comment }` or `{ refused }`; a comment on an item hidden from the
   * caller (`queue: false`) is, to them, no comment.
   */
  function changeTrackerComment({ id, change, by, queue = true }) {
    return db.inTransaction(async (c) => {
      const { rows: [found] } = await c.query('SELECT to_jsonb(c) AS row FROM tracker_comments c WHERE c.id = $1 AND c.removed_at IS NULL FOR UPDATE', [id]);
      if (!found || (await hiddenFrom(queue, found.row.item_kind, found.row.item_id, c))) return { refused: { status: 404, error: TRACKER_COMMENT_SAYS.gone } };
      const own = found.row.author_id === by.userId;
      if ((change.body !== undefined || change.remove) && !own) return { refused: { status: 403, error: TRACKER_COMMENT_SAYS.notYours } };
      const { rows } = await c.query(
        `UPDATE tracker_comments SET
                body = coalesce($2, body),
                resolved_at = CASE WHEN $3::boolean IS NULL THEN resolved_at WHEN $3 THEN coalesce(resolved_at, now()) END,
                resolved_by = CASE WHEN $3::boolean IS NULL THEN resolved_by WHEN $3 THEN coalesce(resolved_by, $4) END,
                removed_at = CASE WHEN $5 THEN now() ELSE removed_at END, removed_by = CASE WHEN $5 THEN $4 ELSE removed_by END,
                updated_by = $4, updated_at = now(), version = version + 1
          WHERE id = $1 RETURNING to_jsonb(tracker_comments) AS row`,
        [id, change.body ?? null, change.resolved ?? null, by.userId, change.remove === true],
      );
      return { comment: trackerCommentAnswer(rows[0].row) };
    });
  }

  /**
   * A new agent key: the live one revoked by `by` and this one stored, as its
   * hash and last 4 characters, in one transaction, so at most one is ever
   * live (a unique index says so too). Answers the new row.
   */
  function makeTrackerAgentKey({ keyHash, last4, by }) {
    return db.inTransaction(async (c) => {
      await c.query('UPDATE tracker_agent_keys SET revoked_at = now(), revoked_by = $1 WHERE revoked_at IS NULL', [by.userId]);
      const { rows } = await c.query(
        'INSERT INTO tracker_agent_keys (id, key_hash, last4, created_by) VALUES ($1, $2, $3, $4) RETURNING *',
        [newId(), keyHash, last4, by.userId],
      );
      return rows[0];
    });
  }

  /** The live agent key's row (never the key: it isn't kept), with its maker's name, or null. */
  async function getTrackerAgentKey() {
    const { rows } = await pool.query(
      'SELECT k.*, p.name AS created_by_name FROM tracker_agent_keys k LEFT JOIN people p ON p.id = k.created_by WHERE k.revoked_at IS NULL',
    );
    return rows[0] ?? null;
  }

  /** The live key revoked by `by`. Answers whether there was one. */
  async function revokeTrackerAgentKey(by) {
    const { rowCount } = await pool.query('UPDATE tracker_agent_keys SET revoked_at = now(), revoked_by = $1 WHERE revoked_at IS NULL', [by.userId]);
    return rowCount > 0;
  }

  /** A use of the live key stamped, at most once a minute; the condition is in SQL, so two calls at once write once. */
  async function touchTrackerAgentKey(id) {
    await pool.query(
      `UPDATE tracker_agent_keys SET last_used_at = now()
        WHERE id = $1 AND revoked_at IS NULL AND (last_used_at IS NULL OR last_used_at <= now() - interval '1 minute')`,
      [id],
    );
  }

  /** One run of the agent stored: `parseTrackerRun`'s columns. Answers it as the calls do. `client` a transaction's (the import's). */
  async function addTrackerRun(columns, client = pool) {
    const values = { id: `r-${newId()}`, ...columns, set_by: 'agent' };
    const names = Object.keys(values);
    const { rows } = await client.query(
      `INSERT INTO tracker_runs (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING to_jsonb(tracker_runs) AS row`,
      names.map((n) => values[n]),
    );
    return trackerRunAnswer(rows[0].row, modules);
  }

  /**
   * An artifact export written into the Tracker: `planTrackerImport`'s plan,
   * all of it or none, in one transaction holding the Tracker's tables.
   * Refused while they hold anything, unless `replace`, which empties them
   * first (comments and runs too). Every item goes through the one item
   * writer, with its own who and when (`meta`); each kind in turn, goals first, then tasks in
   * their plan's order, then the others, then the runs. Answers how many of
   * each, and what was left empty; throws a refusal, so nothing is kept.
   */
  function importTracker({ items, runs, leftEmpty }, { replace }) {
    return db.inTransaction(async (c) => {
      await c.query(`LOCK TABLE ${ALL_TABLES.join(', ')} IN EXCLUSIVE MODE`);
      const { rows: [held] } = await c.query(`SELECT ${ALL_TABLES.map((t) => `(SELECT count(*) FROM ${t})`).join(' + ')} AS n`);
      if (Number(held.n) > 0 && !replace) throw refused(409, TRACKER_IMPORT_SAYS.notEmpty);
      if (replace) for (const table of ALL_TABLES) await c.query(`DELETE FROM ${table}`);
      for (const kind of spec.kinds) {
        for (const { id, fields, proposed, meta } of items[kind]) {
          const saved = await saveTrackerItem({ kind, id, fields, proposed, meta, by: { userId: null }, create: true }, c);
          if (saved.refused) throw refused(saved.refused.status, `${kind} ${id}: ${saved.refused.error}`);
        }
      }
      for (const run of runs) await addTrackerRun(run, c);
      return {
        imported: { ...Object.fromEntries(spec.kinds.map((kind) => [kind, items[kind].length])), runs: runs.length },
        leftEmpty,
      };
    });
  }

  /** The people an import's people map names, by id, with whether each may own a task. */
  async function trackerImportUsers(ids) {
    const { rows } = await pool.query(`SELECT p.id, (${GRANT} = ANY($2::text[]) AND p.removed_at IS NULL) AS team FROM people p WHERE p.id = ANY($1::text[])`, [ids, OWNER_GRANTS]);
    return new Map(rows.map((r) => [r.id, { team: r.team }]));
  }

  return {
    getTracker,
    hiddenQueue,
    getTrackerItem,
    saveTrackerItem,
    listTrackerChanges,
    nextTrackerTask,
    takeTrackerTask,
    finishTrackerTask,
    setTrackerTaskStatus,
    setTrackerItemRemoved,
    listTrackerComments,
    addTrackerComment,
    changeTrackerComment,
    makeTrackerAgentKey,
    getTrackerAgentKey,
    revokeTrackerAgentKey,
    touchTrackerAgentKey,
    addTrackerRun,
    importTracker,
    trackerImportUsers,
  };
}
