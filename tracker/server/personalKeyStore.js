// Personal keys' SQL (migration 5). The rules are `personalKeys.js`'s.
import { newId } from './ids.js';
import { KEY_SAYS, PERSONAL_KEYS_MAX } from './personalKeys.js';

/** The personal key queries on `db` (`createDb`'s). */
export function createPersonalKeyStore(db) {
  const { pool } = db;

  /** A key made for a person: `{ key }` (its row), or `{ refused }` when they hold the most already. Under a lock on the person. */
  function makeKey({ personId, keyHash, last4, label }) {
    return db.inTransaction(async (c) => {
      await c.query('SELECT 1 FROM people WHERE id = $1 FOR UPDATE', [personId]);
      const { rows: [held] } = await c.query('SELECT count(*)::int AS n FROM personal_keys WHERE person_id = $1 AND revoked_at IS NULL', [personId]);
      if (held.n >= PERSONAL_KEYS_MAX) return { refused: { status: 409, error: KEY_SAYS.tooMany } };
      const { rows } = await c.query(
        'INSERT INTO personal_keys (id, person_id, key_hash, last4, label) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [newId(), personId, keyHash, last4, label],
      );
      return { key: rows[0] };
    });
  }

  /** A person's live keys, newest first. */
  async function keysOf(personId) {
    const { rows } = await pool.query('SELECT * FROM personal_keys WHERE person_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC, id', [personId]);
    return rows;
  }

  /** One of a person's keys revoked. Answers whether there was one. */
  async function revokeKey(personId, id) {
    const { rowCount } = await pool.query('UPDATE personal_keys SET revoked_at = now() WHERE id = $1 AND person_id = $2 AND revoked_at IS NULL', [id, personId]);
    return rowCount > 0;
  }

  /**
   * The person a live key is theirs, as a session reads them, with an agent's scope (`scope`, null
   * for anyone else) and the key's id (`keyId`), or null (a revoked key, or a person whose access
   * was taken: an agent removed).
   * Its use is stamped at most once a minute, in the same statement.
   */
  async function personOfKey(keyHash) {
    const { rows: [found] } = await pool.query(
      `SELECT p.id, p.name, p.role, p.email, p.agent_scope AS scope, k.id AS key_id, (k.last_used_at IS NULL OR k.last_used_at <= now() - interval '1 minute') AS stale
         FROM personal_keys k JOIN people p ON p.id = k.person_id
        WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND p.removed_at IS NULL`,
      [keyHash],
    );
    if (!found) return null;
    // The condition again in SQL, so two calls at once write once.
    if (found.stale) await pool.query(`UPDATE personal_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at <= now() - interval '1 minute')`, [found.key_id]);
    return { id: found.id, name: found.name, role: found.role, email: found.email, scope: found.scope, keyId: found.key_id };
  }

  /** Every live key of the person of `role` named `name` (a session or a collector, as its script makes them) revoked. Answers how many. */
  async function revokeWorkerKeys({ name, role }) {
    const { rowCount } = await pool.query(
      'UPDATE personal_keys k SET revoked_at = now() FROM people p WHERE p.id = k.person_id AND p.role = $1 AND p.name = $2 AND k.revoked_at IS NULL',
      [role, name],
    );
    return rowCount;
  }

  return { makeKey, keysOf, revokeKey, personOfKey, revokeWorkerKeys };
}
