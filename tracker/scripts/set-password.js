#!/usr/bin/env node
/**
 * A person's password set, by whoever runs the Tracker (docs/API.md,
 * "Passwords"): for the person with that email, or a new one with a name and
 * role. Their sessions end, and they sign in on the Tracker's page with their
 * email and the new password. Needs only DATABASE_URL.
 *
 *   node scripts/set-password.js --email ada@example.com --name Ada --role admin < hash
 *
 * Stdin is the password's hash (`scrypt$…`, as `hashPassword` makes it), or
 * the password itself, which is hashed here. Never on the command line, which
 * every user of the machine can read. Make the hash on your own machine
 * (`hashPassword`, server/passwords.js) and send only that, so the password
 * never reaches the server. With nothing on stdin, a password is made here
 * (`makePassword`, as People makes one) and printed, this once, for its person
 * to sign in with and change under Password: the first admin of a Tracker on
 * your own machine. Prints who now has a password.
 */
import { parseArgs } from 'node:util';

import { createDb } from '../server/db.js';
import { PASSWORD_HASH_RE, hashPassword, makePassword, passwordProblem } from '../server/passwords.js';
import { ROLES, emailOf } from '../server/people.js';
import { createStore } from '../server/store.js';

const USAGE = `usage: node scripts/set-password.js --email <email> [--name <name>] [--role ${ROLES.join('|')}] [< password-or-hash]`;

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' } } }));
  } catch {
    throw new Error(USAGE);
  }
  const email = emailOf(values.email);
  if (!email) throw new Error(USAGE);
  const name = values.name?.trim() || null;
  if (name && name.length > 200) throw new Error('A name is up to 200 characters.');
  if (values.role !== undefined && !ROLES.includes(values.role)) throw new Error(USAGE);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing: the Tracker’s Postgres.');
  let given = '';
  if (!process.stdin.isTTY) for await (const chunk of process.stdin) given += chunk;
  given = given.replace(/\r?\n$/, '');
  // Nothing given: one made here, shown once below.
  const made = given ? null : makePassword();
  if (made) given = made;
  let passwordHash = given;
  if (!PASSWORD_HASH_RE.test(given)) {
    const problem = passwordProblem(given);
    if (problem) throw new Error(`Stdin is the password or its hash: ${problem}`);
    passwordHash = await hashPassword(given);
  }
  const db = createDb({ databaseUrl: process.env.DATABASE_URL, databaseSsl: process.env.DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false, max: 2 });
  try {
    await db.migrate();
    const done = await createStore(db).setPassword({ email, name, role: values.role ?? null, passwordHash });
    if (done.refused) throw new Error(`No one here has ${email}: give --name and --role to make them.`);
    const { person } = done;
    console.log(`${done.made ? 'Made' : 'Set the password of'} ${person.name} (${person.email}), ${person.role}: they sign in with their email and that password.`);
    if (made) console.log(`The password, shown this once: ${made}`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
