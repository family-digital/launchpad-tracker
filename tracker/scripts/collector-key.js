#!/usr/bin/env node
/**
 * A key for the collector (docs/API.md, "Engineering"), which pushes engineering's batches to this
 * Tracker (`POST /api/eng/batch`), made by whoever runs the Tracker: the collector is a person of
 * the role `collector`, made here if there is none of that name, whose one ability is to send
 * batches, and the key (`pmc_…`) a personal key of theirs, kept as its SHA-256 alone. It is taken
 * over https alone, or from this machine. Needs only DATABASE_URL.
 *
 *   node scripts/collector-key.js --name collector < key-hash
 *   node scripts/collector-key.js --name collector --revoke
 *
 * Stdin is the key's SHA-256 and its last 4 characters, `<64 hex> <4 characters>`, made on your own
 * machine, so the key never reaches the node. With nothing on stdin a key is made here and printed,
 * this once. `--revoke` revokes every live key of the collector of that name, and makes none.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

import { createDb } from '../server/db.js';
import { hashToken } from '../server/ids.js';
import { COLLECTOR_ROLE } from '../server/people.js';
import { COLLECTOR_KEY_PREFIX } from '../server/personalKeys.js';
import { createPersonalKeyStore } from '../server/personalKeyStore.js';
import { createStore } from '../server/store.js';

const USAGE = 'usage: node scripts/collector-key.js --name <the collector\'s name> [--revoke] [< "<key sha-256> <last 4>"]';

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: { name: { type: 'string' }, revoke: { type: 'boolean' } } }));
  } catch {
    throw new Error(USAGE);
  }
  const name = values.name?.trim();
  if (!name || name.length > 200) throw new Error(USAGE);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing: the Tracker’s Postgres.');
  let key = null;
  let keyHash;
  let last4;
  if (!values.revoke) {
    let given = '';
    if (!process.stdin.isTTY) for await (const chunk of process.stdin) given += chunk;
    given = given.trim();
    if (given) {
      const sent = /^([0-9a-f]{64}) (\S{4})$/.exec(given);
      if (!sent) throw new Error(USAGE);
      [, keyHash, last4] = sent;
    } else {
      key = `${COLLECTOR_KEY_PREFIX}${randomBytes(32).toString('hex')}`;
      keyHash = hashToken(key);
      last4 = key.slice(-4);
    }
  }
  const db = createDb({ databaseUrl: process.env.DATABASE_URL, databaseSsl: process.env.DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false, max: 2 });
  try {
    await db.migrate();
    const keys = createPersonalKeyStore(db);
    if (values.revoke) {
      const revoked = await keys.revokeWorkerKeys({ name, role: COLLECTOR_ROLE });
      console.log(`Revoked ${revoked} live key${revoked === 1 ? '' : 's'} of the collector ${name}.`);
      return;
    }
    const { person, made } = await createStore(db).sessionWorker({ name, role: COLLECTOR_ROLE });
    const done = await keys.makeKey({ personId: person.id, keyHash, last4, label: 'collector' });
    if (done.refused) throw new Error(`${done.refused.error} (--revoke revokes them all.)`);
    console.log(`${made ? 'Made' : 'Found'} the collector ${person.name}; its new key ends in ${last4}.`);
    if (key) console.log(`The key, shown this once: ${key}`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
