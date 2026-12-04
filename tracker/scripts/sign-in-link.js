#!/usr/bin/env node
/**
 * A sign-in link made by hand, as the host app makes one, for a person to
 * open within a minute: before the host app makes them itself, for the first
 * admin of a new deployment, and for trying a role.
 *
 *   APP_URL=https://tracker.example.com TRACKER_SIGNING_KEY=… \
 *     node scripts/sign-in-link.js --name "Ada" --role admin [--sub ada] [--email …] [--next /week]
 *
 * `--sub` is the host's id for the person (the name, lower-cased, when left
 * out): use the id the host app will use, so the person stays one person once
 * it does. `--email`, when the host would vouch for it, is how the same person
 * is found again however they next come in (an invite, Google). Prints the
 * link and nothing else.
 */
import { parseArgs } from 'node:util';

import { readPrivateKey, signInLink } from '../host/sign-in-link.mjs';

const USAGE = 'usage: node scripts/sign-in-link.js --name <name> --role admin|team|client [--sub <host id>] [--email <email>] [--next <path>]';

try {
  const { values } = parseArgs({ options: { name: { type: 'string' }, role: { type: 'string' }, sub: { type: 'string' }, email: { type: 'string' }, next: { type: 'string' } } });
  if (!values.name || !['admin', 'team', 'client'].includes(values.role)) throw new Error(USAGE);
  if (!process.env.APP_URL) throw new Error('APP_URL is missing: the Tracker’s address, as its own APP_URL says it.');
  console.log(
    signInLink({
      appUrl: process.env.APP_URL,
      privateKey: readPrivateKey(process.env.TRACKER_SIGNING_KEY),
      sub: values.sub ?? values.name.trim().toLowerCase(),
      name: values.name,
      role: values.role,
      email: values.email,
      next: values.next,
    }),
  );
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
