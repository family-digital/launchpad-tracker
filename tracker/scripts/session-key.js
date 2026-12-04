#!/usr/bin/env node
/**
 * A key for a session that works the plan (docs/API.md, "A session's work"), made by whoever
 * runs the Tracker: the session is a person of the role `session`, made here if there is none of
 * that name, and the key a personal key of theirs. Needs only DATABASE_URL.
 *
 *   node scripts/session-key.js --name "launchpad-tracker session" < key-hash
 *
 * Stdin is the key's SHA-256 and its last 4 characters, `<64 hex> <4 characters>`, as
 * you make them on your own machine, so the key never reaches the server.
 * With nothing on stdin a key is made here and printed, this once. A person's access taken away
 * on the People page ends every key of theirs.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

import { createDb } from '../server/db.js';
import { hashToken } from '../server/ids.js';
import { SESSION_ROLE } from '../server/people.js';
import { PERSONAL_KEY_PREFIX } from '../server/personalKeys.js';
import { createPersonalKeyStore } from '../server/personalKeyStore.js';
import { createStore } from '../server/store.js';

const USAGE = 'usage: node scripts/session-key.js --name <the session\'s name> [< "<key sha-256> <last 4>"]';

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: { name: { type: 'string' } } }));
  } catch {
    throw new Error(USAGE);
  }
  const name = values.name?.trim();
  if (!name || name.length > 200) throw new Error(USAGE);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing: the Tracker’s Postgres.');
  let given = '';
  if (!process.stdin.isTTY) for await (const chunk of process.stdin) given += chunk;
  given = given.trim();
  let key = null;
  let keyHash;
  let last4;
  if (given) {
    const sent = /^([0-9a-f]{64}) (\S{4})$/.exec(given);
    if (!sent) throw new Error(USAGE);
    [, keyHash, last4] = sent;
  } else {
    key = `${PERSONAL_KEY_PREFIX}${randomBytes(32).toString('hex')}`;
    keyHash = hashToken(key);
    last4 = key.slice(-4);
  }
  const db = createDb({ databaseUrl: process.env.DATABASE_URL, databaseSsl: process.env.DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false, max: 2 });
  try {
    await db.migrate();
    const { person, made } = await createStore(db).sessionWorker({ name });
    const done = await createPersonalKeyStore(db).makeKey({ personId: person.id, keyHash, last4, label: 'session' });
    if (done.refused) throw new Error(done.refused.error);
    console.log(`${made ? 'Made' : 'Found'} the session ${person.name}; its new key ends in ${last4}.`);
    if (key) console.log(`The key, shown this once: ${key}`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
