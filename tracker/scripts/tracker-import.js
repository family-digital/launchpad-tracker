#!/usr/bin/env node
/**
 * The Tracker from a Tracker export (another Tracker's `GET /api/agent/export`,
 * or a plan's, from `scripts/plan-export.js`), all or nothing, by the same
 * implementation as `POST /api/tracker/import` (`importTrackerExport`):
 *
 *   node scripts/tracker-import.js <export.json> --people <people.json> [--replace] [--settings <settings.json>]
 *
 * `people.json` maps the export's people keys to this Tracker's people, each
 * by their id here, any of their logins' ids (the host app's, Google's) or their
 * email: `{ "ari": "<id or email>", … }`. Only someone who has signed in
 * once, or been invited, is a person here. A key left out, or a person
 * who isn't on the team, leaves that owner empty; the output lists each one so.
 * It refuses a Tracker that holds data already, unless `--replace`. `--settings` also
 * replaces the project's settings once the import is in (a plan's, from `scripts/plan-export.js`,
 * or `GET /api/project`'s), checked as `PUT /api/project` checks them. Needs only
 * DATABASE_URL. Each file may instead be `-`, read from stdin (one of them), and the people
 * map and the settings may be their JSON itself. So in a cluster, where the pod's own files are
 * read-only, the export comes in on stdin:
 *
 *   kubectl -n <namespace> exec -i deploy/tracker -- node scripts/tracker-import.js - \
 *     --people '{}' --settings "$(cat settings.json)" < export.json
 */
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { createDb } from '../server/db.js';
import { createStore } from '../server/store.js';
import { MODULES } from '../server/modules.js';
import { parseProjectSettings } from '../server/project.js';
import { createTrackerStore } from '../server/tracker/store.js';
import { importTrackerExport } from '../server/tracker/import.js';

const USAGE = 'usage: node scripts/tracker-import.js <export.json> --people <people.json> [--replace] [--settings <settings.json>]';

/** A file's JSON: `-` is stdin, and text starting `{` is the JSON itself (a people map, the settings). */
const readJson = async (path, what) => {
  try {
    if (path === '-') {
      let text = '';
      for await (const chunk of process.stdin) text += chunk;
      return JSON.parse(text);
    }
    return JSON.parse(path.trimStart().startsWith('{') ? path : await readFile(path, 'utf8'));
  } catch (err) {
    throw new Error(`Can't read ${what} (${path === '-' ? 'stdin' : path}): ${err.message}`);
  }
};

async function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: { people: { type: 'string' }, replace: { type: 'boolean' }, settings: { type: 'string' } } });
  } catch {
    throw new Error(USAGE);
  }
  const { values, positionals } = args;
  if (positionals.length !== 1 || !values.people) throw new Error(USAGE);
  if ([positionals[0], values.people, values.settings].filter((p) => p === '-').length > 1) throw new Error('Only one of them can come on stdin (-).');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing: the Tracker’s Postgres.');
  const body = await readJson(positionals[0], 'the export');
  const named = await readJson(values.people, 'the people map');
  if (!named || typeof named !== 'object' || Array.isArray(named)) throw new Error('The people map is an object: { "ari": "<person id, login id or email>", … }.');
  // The settings are checked before anything is written, at whatever version the project is at then.
  const settings = values.settings ? parseProjectSettings({ ...(await readJson(values.settings, 'the settings')), ifVersion: 0 }, MODULES) : null;
  if (settings?.error) throw new Error(`The settings: ${settings.error}`);
  const db = createDb({ databaseUrl: process.env.DATABASE_URL, databaseSsl: process.env.DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false, max: 2 });
  try {
    await db.migrate();
    const store = createStore(db);
    const people = {};
    for (const [key, who] of Object.entries(named)) {
      if (typeof who !== 'string' || who === '') throw new Error(`people.${key} must be a person's id or the host app's id for them.`);
      const person = await store.findPerson(who);
      if (!person) throw new Error(`people.${key}: no one here has that id; they sign in once first.`);
      people[key] = person.id;
    }
    const done = await importTrackerExport({ ...body, people, replace: values.replace === true }, { store: createTrackerStore(db) });
    if (done.error) throw new Error(done.error);
    const counts = Object.entries(done.imported).map(([name, n]) => `${n} ${name}`);
    console.log(`Imported ${counts.slice(0, -1).join(', ')} and ${counts.at(-1)}.`);
    for (const left of done.leftEmpty) console.log(`Left empty: ${left.kind} ${left.id}'s ${left.field} (${left.value}): ${left.why}.`);
    if (settings) {
      const { version } = await store.getProject();
      const saved = await store.saveProject({ settings: settings.value.settings, ifVersion: version, by: { userId: null } });
      if (saved.refused) throw new Error(`The settings weren't saved: ${saved.refused.error}`);
      console.log(`Saved the project's settings (${saved.project.name}, week 1 ${saved.project.start ?? 'unset'}, ${saved.project.holds.length} holds), version ${saved.project.version}.`);
    }
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
