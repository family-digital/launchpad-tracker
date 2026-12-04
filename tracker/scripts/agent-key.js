#!/usr/bin/env node
/**
 * The Tracker's agent key (`pmt_…`), made without the
 * page: what an admin's "Make a new key" on the Overall tab does, the live key revoked and the new
 * one kept as its SHA-256 alone, in one transaction. Needs only DATABASE_URL.
 *
 *   node scripts/agent-key.js < key-hash
 *   node scripts/agent-key.js --revoke
 *
 * Stdin is the key's SHA-256 and its last 4 characters, `<64 hex> <4 characters>`, as
 * you make them on your own machine, so the key never reaches the server and
 * this script never sees it: there is no way to make one here. `--revoke` revokes the live key and
 * makes none. Either way the panel says the key was made, or revoked, on the server: no person
 * did it.
 */
import { parseArgs } from 'node:util';

import { createDb } from '../server/db.js';
import { createTrackerStore } from '../server/tracker/store.js';

const USAGE = 'usage: node scripts/agent-key.js < "<key sha-256> <last 4>"  |  node scripts/agent-key.js --revoke';
const NO_ONE = { userId: null };

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: { revoke: { type: 'boolean' } } }));
  } catch {
    throw new Error(USAGE);
  }
  let sent = null;
  if (!values.revoke) {
    let given = '';
    if (!process.stdin.isTTY) for await (const chunk of process.stdin) given += chunk;
    sent = /^([0-9a-f]{64}) (\S{4})$/.exec(given.trim());
    if (!sent) throw new Error(USAGE);
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing: the Tracker’s Postgres.');
  const db = createDb({ databaseUrl: process.env.DATABASE_URL, databaseSsl: process.env.DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false, max: 2 });
  try {
    await db.migrate();
    const store = createTrackerStore(db);
    if (values.revoke) {
      console.log((await store.revokeTrackerAgentKey(NO_ONE)) ? 'Revoked the live agent key.' : 'There was no live agent key.');
      return;
    }
    const [, keyHash, last4] = sent;
    const made = await store.makeTrackerAgentKey({ keyHash, last4, by: NO_ONE });
    console.log(`The agent’s key is the one ending in ${made.last4}; any key before it is revoked.`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
