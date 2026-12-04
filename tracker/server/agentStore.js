// Agents' SQL (migration 11). The rules are `agents.js`'s. An agent is a person of the role
// `agent` with its scope (`people.agent_scope`), who made it (`invited_by`, the admin who added
// it, as for anyone an admin adds) and when (`created_at`); its key is a personal key of its own
// (`personal_keys`, its SHA-256 alone), at most one live at a time.
import { newId } from './ids.js';
import { AGENT_ROLE } from './people.js';
import { AGENTS_MAX, AGENT_SAYS } from './agents.js';

/** An agent as People lists it: who made it, and its live key. */
const AGENT_ROW = `SELECT p.id, p.name, p.agent_scope, p.created_at, p.invited_by, i.name AS invited_by_name,
         k.last4 AS key_last4, k.created_at AS key_created_at, k.last_used_at AS key_last_used_at
    FROM people p LEFT JOIN people i ON i.id = p.invited_by
    LEFT JOIN LATERAL (SELECT last4, created_at, last_used_at FROM personal_keys
                        WHERE person_id = p.id AND revoked_at IS NULL ORDER BY created_at DESC, id LIMIT 1) k ON true`;
const LIVE = `p.role = '${AGENT_ROLE}' AND p.removed_at IS NULL`;
/** Its one advisory lock: agents are added, counted and named one at a time. */
const AGENTS_LOCK = 'agents';
/** The label an agent's key is kept under. */
const KEY_LABEL = 'agent';

/** The agents' queries on `db` (`createDb`'s). */
export function createAgentStore(db) {
  const { pool } = db;
  const no = (status, error) => ({ refused: { status, error } });
  const agentOn = async (c, id) => (await c.query(`${AGENT_ROW} WHERE p.id = $1 AND ${LIVE}`, [id])).rows[0];
  const addKey = (c, personId, { keyHash, last4 }) =>
    c.query('INSERT INTO personal_keys (id, person_id, key_hash, last4, label) VALUES ($1, $2, $3, $4, $5)', [newId(), personId, keyHash, last4, KEY_LABEL]);

  /** Every live agent, by name. */
  async function listAgents() {
    const { rows } = await pool.query(`${AGENT_ROW} WHERE ${LIVE} ORDER BY lower(p.name), p.id`);
    return rows;
  }

  /**
   * An agent added by an admin (`by`), with its key's hash: `{ agent }` (its row), or `{ refused }`
   * when the Tracker holds the most already, or someone here (a person, a session, another agent)
   * has its name, said any way: a task's `session` is its taker's name, so two of one name could
   * finish each other's work.
   */
  function addAgent({ name, scope, by, keyHash, last4 }) {
    return db.inTransaction(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [AGENTS_LOCK]);
      const { rows: [held] } = await c.query(
        `SELECT (SELECT count(*)::int FROM people p WHERE ${LIVE}) AS agents,
                EXISTS (SELECT 1 FROM people WHERE lower(name) = lower($1) AND removed_at IS NULL) AS taken`,
        [name],
      );
      if (held.agents >= AGENTS_MAX) return no(409, AGENT_SAYS.tooMany);
      if (held.taken) return no(409, AGENT_SAYS.nameTaken(name));
      const id = newId();
      await c.query('INSERT INTO people (id, name, role, agent_scope, invited_by, signed_in_at) VALUES ($1, $2, $3, $4, $5, NULL)', [id, name, AGENT_ROLE, scope, by.userId]);
      await addKey(c, id, { keyHash, last4 });
      return { agent: await agentOn(c, id) };
    });
  }

  /** A live agent's scope changed: what its key may do from its next call. `{ agent }` or `{ refused }`. */
  async function changeAgentScope({ id, scope }) {
    const { rowCount } = await pool.query(`UPDATE people p SET agent_scope = $2 WHERE p.id = $1 AND ${LIVE}`, [id, scope]);
    return rowCount ? { agent: await agentOn(pool, id) } : no(404, AGENT_SAYS.gone);
  }

  /** A new key for a live agent, its live one revoked in the same transaction: the old stops at once. `{ agent }` or `{ refused }`. */
  function newAgentKey({ id, keyHash, last4 }) {
    return db.inTransaction(async (c) => {
      const { rows: [held] } = await c.query(`SELECT p.id FROM people p WHERE p.id = $1 AND ${LIVE} FOR UPDATE`, [id]);
      if (!held) return no(404, AGENT_SAYS.gone);
      await c.query('UPDATE personal_keys SET revoked_at = now() WHERE person_id = $1 AND revoked_at IS NULL', [id]);
      await addKey(c, id, { keyHash, last4 });
      return { agent: await agentOn(c, id) };
    });
  }

  /** A live agent removed: its keys revoked and it hidden from People; its tasks, changes and comments stay its. `{ removed: true }` or `{ refused }`. */
  function removeAgent({ id }) {
    return db.inTransaction(async (c) => {
      const { rowCount } = await c.query(`UPDATE people p SET removed_at = now() WHERE p.id = $1 AND ${LIVE}`, [id]);
      if (!rowCount) return no(404, AGENT_SAYS.gone);
      await c.query('UPDATE personal_keys SET revoked_at = now() WHERE person_id = $1 AND revoked_at IS NULL', [id]);
      return { removed: true };
    });
  }

  return { listAgents, addAgent, changeAgentScope, newAgentKey, removeAgent };
}
