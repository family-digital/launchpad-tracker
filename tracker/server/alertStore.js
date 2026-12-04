// The alerts' queries (migration 4). The rules are `alerts.js`'s; the sweep
// and the sending are `alertSweep.js`'s.
import { sweepPlan } from './alerts.js';
import { newId } from './ids.js';

/** The key every pod's sweep tries for, so one sweeps at a time. */
const SWEEP_LOCK = 4_242_018;

/** The alerts' queries on `db` (`createDb`'s). */
export function createAlertStore(db) {
  const { pool } = db;

  /**
   * One day's sweep, once across every pod: under a lock no other sweep holds
   * (another pod sweeping now is `{ skipped }`), and only if the day hasn't
   * been swept. `holding()` is what the rules say holds now, asked for inside
   * the lock. Raises what holds and was never raised, resolves the rules'
   * open alerts that no longer hold, records the day. Answers `{ raised,
   * resolved }` (counts) or `{ skipped }`.
   */
  function runSweep({ day, holding }) {
    return db.inTransaction(async (c) => {
      const { rows: [{ locked }] } = await c.query('SELECT pg_try_advisory_xact_lock($1) AS locked', [SWEEP_LOCK]);
      if (!locked) return { skipped: 'another sweep is running' };
      const { rowCount: swept } = await c.query('SELECT 1 FROM alert_sweeps WHERE day = $1', [day]);
      if (swept) return { skipped: 'swept already today' };
      const now = await holding();
      const { rows } = await c.query(
        `SELECT key, resolved_at FROM alerts WHERE raised_by = 'rules' AND (resolved_at IS NULL OR key = ANY($1::text[]))`,
        [now.map((a) => a.key)],
      );
      const plan = sweepPlan({ holding: now, open: rows.filter((r) => !r.resolved_at), known: rows.map((r) => r.key) });
      if (plan.raise.length) {
        const col = (f) => plan.raise.map(f);
        await c.query(
          `INSERT INTO alerts (id, key, kind, item_kind, item_id, words, href, raised_by)
           SELECT id, key, kind, item_kind, item_id, words, href, 'rules'
             FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[]) AS a(id, key, kind, item_kind, item_id, words, href)
           ON CONFLICT (key) DO NOTHING`,
          [col(() => newId()), col((a) => a.key), col((a) => a.kind), col((a) => a.itemKind), col((a) => a.itemId), col((a) => a.words), col((a) => a.href)],
        );
      }
      if (plan.resolve.length) {
        await c.query(`UPDATE alerts SET resolved_at = now() WHERE key = ANY($1::text[]) AND resolved_at IS NULL`, [plan.resolve]);
      }
      await c.query('INSERT INTO alert_sweeps (day, raised, resolved) VALUES ($1, $2, $3)', [day, plan.raise.length, plan.resolve.length]);
      return { raised: plan.raise.length, resolved: plan.resolve.length };
    });
  }

  /**
   * Every open alert not yet sent, given to `send(rows)` at once (one Slack
   * message), each held while it is sent so no other pod sends it too. `send`
   * answers `{ ok: true }` (they're marked sent) or `{ error }` (kept unsent,
   * the error recorded, tried again at the next sweep). Those about an item
   * `except` names (`{ tasks, goals }`, Sets of ids: engineering's queue) are
   * left as they are, unsent. Answers `{ sent }` or `{ failed, error }`.
   */
  function sendUnsent(send, { except }) {
    return db.inTransaction(async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM alerts WHERE sent_at IS NULL AND resolved_at IS NULL
            AND NOT (item_kind IS NOT DISTINCT FROM 'tasks' AND item_id = ANY($1::text[])) AND NOT (item_kind IS NOT DISTINCT FROM 'goals' AND item_id = ANY($2::text[]))
          ORDER BY raised_at, id FOR UPDATE SKIP LOCKED`,
        [[...except.tasks], [...except.goals]],
      );
      if (!rows.length) return { sent: 0 };
      const done = await send(rows);
      const ids = rows.map((r) => r.id);
      if (done.ok) {
        await c.query('UPDATE alerts SET sent_at = now(), send_error = NULL, send_tries = send_tries + 1 WHERE id = ANY($1::text[])', [ids]);
        return { sent: rows.length };
      }
      await c.query('UPDATE alerts SET send_error = $2, send_tries = send_tries + 1 WHERE id = ANY($1::text[])', [ids, done.error]);
      return { failed: rows.length, error: done.error };
    });
  }

  /**
   * The agent's alert raised, once by its key: a key raised before (open or
   * resolved) changes nothing. Answers `{ row, raised }`.
   */
  async function raiseAgentAlert({ key, words, itemKind, itemId, href }) {
    const { rows } = await pool.query(
      `INSERT INTO alerts (id, key, kind, item_kind, item_id, words, href, raised_by) VALUES ($1, $2, 'agent', $3, $4, $5, $6, 'agent')
       ON CONFLICT (key) DO NOTHING RETURNING *`,
      [newId(), key, itemKind, itemId, words, href],
    );
    return rows[0] ? { row: rows[0], raised: true } : { row: await alertByKey(key), raised: false };
  }

  /** An alert by its key, as it is now; null when there's none. */
  async function alertByKey(key) {
    const { rows } = await pool.query('SELECT * FROM alerts WHERE key = $1', [key]);
    return rows[0] ?? null;
  }

  /** The agent's open alert with this key resolved; null when there's none. */
  async function resolveAgentAlert(key) {
    const { rows } = await pool.query(
      `UPDATE alerts SET resolved_at = now() WHERE key = $1 AND raised_by = 'agent' AND resolved_at IS NULL RETURNING *`,
      [key],
    );
    return rows[0] ?? null;
  }

  /** The open alerts, newest first, then those resolved in the last 7 days; and when the last sweep ran. */
  async function listAlerts() {
    const [alerts, swept] = await Promise.all([
      pool.query(
        `SELECT * FROM alerts WHERE resolved_at IS NULL OR resolved_at > now() - interval '7 days'
          ORDER BY resolved_at IS NOT NULL, raised_at DESC, id LIMIT 500`,
      ),
      pool.query('SELECT max(swept_at) AS at FROM alert_sweeps'),
    ]);
    return { rows: alerts.rows, sweptAt: swept.rows[0].at };
  }

  return { runSweep, sendUnsent, raiseAgentAlert, alertByKey, resolveAgentAlert, listAlerts };
}
