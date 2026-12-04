// The one Postgres pool, and the only ways anything takes a connection: a
// query on the pool, `withClient`, `inTransaction` and the migrations.
import pg from 'pg';

import { log } from './log.js';
import { BASELINE, releasedFrom, schemaOf } from './schema.js';

/**
 * The migrations a database is migrated by (server/schema.js): a Tracker whose database was made before the
 * baseline keeps the migrations that made it (`./migrations.js`, which a copy of the Tracker may not have), then
 * every change since; any other starts at the baseline.
 */
export const MIGRATIONS = schemaOf(await releasedFrom(() => import('./migrations.js')));

// `date` columns as the `YYYY-MM-DD` they hold, not a Date at the server's
// midnight (which a zone west of UTC reads as the day before).
pg.types.setTypeParser(1082, (text) => text);

/** A key every replica's migrations wait on, so two starting at once never both migrate. */
const MIGRATION_LOCK = 4_242_017;
/** How long opening one connection may take before it fails, and ping's answer (ms). */
export const CONNECT_TIMEOUT_MS = 5000;
export const PING_TIMEOUT_MS = 2000;

/**
 * The database for `databaseUrl`: `{ pool, withClient, inTransaction,
 * migrate, ping, close }`. One per process; each test suite makes its own.
 */
export function createDb({ databaseUrl, databaseSsl = false, max = 10, connectTimeoutMs = CONNECT_TIMEOUT_MS, pingTimeoutMs = PING_TIMEOUT_MS }) {
  // When its Postgres restarts, a connection to it can be left talking to an address that no longer answers. A new
  // one that can't open in connectTimeoutMs fails; TCP keepalive, from 10 s idle, finds one that died under a query;
  // and ping (/healthz) gives up after pingTimeoutMs, the connection it was on thrown away. Without them a restart
  // held /healthz until the liveness probe restarted the pods.
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    ssl: databaseSsl,
    max,
    connectionTimeoutMillis: connectTimeoutMs,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  // An idle connection that dies (Postgres restarted) errors through the pool;
  // heard, the pool drops it and the next query opens a new one. Unheard, the
  // process would exit.
  pool.on('error', (err) => log.error('database connection lost', { err }));

  /** `use(client)` on one connection, given back after; a connection that died meanwhile is thrown away. */
  async function withClient(use) {
    const client = await pool.connect();
    let lost;
    const onError = (err) => {
      lost = err;
      log.error('database connection lost', { err });
    };
    client.on('error', onError);
    try {
      return await use(client);
    } finally {
      client.off('error', onError);
      client.release(lost);
    }
  }

  /** `write(client)` in one transaction: COMMIT and its answer, or ROLLBACK and its error. */
  function inTransaction(write) {
    return withClient(async (client) => {
      try {
        await client.query('BEGIN');
        const result = await write(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    });
  }

  /** Every migration the ledger hasn't recorded, in order, each in its own transaction, under the lock. */
  function migrate(list = MIGRATIONS) {
    return withClient(async (client) => {
      await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
      try {
        await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
          id integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
        const { rows } = await client.query('SELECT id, name FROM schema_migrations');
        const applied = new Set(rows.map((r) => r.id));
        // A database that started at the baseline holds everything up to its id, whichever list made the rest.
        const fromBaseline = rows.some((r) => r.id === BASELINE.id && r.name === BASELINE.name);
        for (const m of list) {
          if (applied.has(m.id) || (fromBaseline && m.id <= BASELINE.id)) continue;
          await client.query('BEGIN');
          try {
            await client.query(m.sql);
            await client.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [m.id, m.name]);
            await client.query('COMMIT');
            log.info('migrated', { id: m.id, name: m.name });
          } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
          }
        }
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
      }
    });
  }

  /** Whether the database answers. */
  const ping = () => pool.query({ text: 'SELECT 1', query_timeout: pingTimeoutMs }).then(() => true);

  return { pool, withClient, inTransaction, migrate, ping, close: () => pool.end() };
}

/** Waits for the database to answer, a second apart, up to `tries` times: a pod may start before Postgres does. */
export async function waitForDb(db, { tries = 60, waitMs = 1000 } = {}) {
  for (let i = 1; ; i += 1) {
    try {
      return await db.ping();
    } catch (err) {
      if (i >= tries) throw err;
      log.warn('waiting for the database', { try: i, message: err.message });
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

/** A refusal thrown from inside a transaction, so it rolls back, answered with its status and words. */
export const refused = (status, message) => Object.assign(new Error(message), { name: 'RefusedError', status });
