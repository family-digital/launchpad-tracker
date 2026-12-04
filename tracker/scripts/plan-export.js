#!/usr/bin/env node
/**
 * A project plan's TOML (the plan tool's docs/project-plan.toml) as a Tracker's import, made on
 * your own machine, where the plan is (`server/tracker/planImport.js` says what becomes what):
 *
 *   node scripts/plan-export.js <project-plan.toml> --out <dir> [--client "Example Co"]
 *
 * writes three files into <dir>, and says what it made of anything without a field of its own:
 *   export.json    the plan as an export: the Tracker's Import (an admin, on the Overall tab)
 *                  takes it, as does `scripts/tracker-import.js`
 *   settings.json  the project's settings (its name, week 1, the holds…): the Settings dialog, or
 *                  `tracker-import.js … --settings settings.json`
 *   people.json    the people map: one key per owner the plan names, for you to fill in with who
 *                  they are in the Tracker; `{}` when it names none
 * The TOML is read by smol-toml, a dev dependency: this runs where the plan is, not in the image.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { parse } from 'smol-toml';

import { MODULES } from '../server/modules.js';
import { plainDates, planToTracker } from '../server/tracker/planImport.js';

const USAGE = 'usage: node scripts/plan-export.js <project-plan.toml> --out <dir> [--client <who supplies the inputs>] [--taken-at <ISO time>]';

async function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, client: { type: 'string' }, 'taken-at': { type: 'string' } } });
  } catch {
    throw new Error(USAGE);
  }
  const { values, positionals } = args;
  if (positionals.length !== 1 || !values.out) throw new Error(USAGE);
  let text;
  try {
    text = await readFile(positionals[0], 'utf8');
  } catch (err) {
    throw new Error(`Can’t read the plan (${positionals[0]}): ${err.message}`);
  }
  let raw;
  try {
    raw = plainDates(parse(text));
  } catch (err) {
    throw new Error(`The plan isn’t TOML: ${err.message}`);
  }
  const takenAt = values['taken-at'] ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(takenAt))) throw new Error('--taken-at is an ISO time, 2026-11-19T22:00:00Z.');
  const made = planToTracker(raw, { takenAt, client: values.client ?? '', modules: MODULES });
  if (made.error) throw new Error(made.error);
  const { export: body, settings, people, said } = made.value;
  await mkdir(values.out, { recursive: true });
  const write = (name, value) => writeFile(join(values.out, name), `${JSON.stringify(value, null, 2)}\n`);
  await write('export.json', body);
  await write('settings.json', settings);
  await write('people.json', people);
  const made_ = Object.entries(body.collections).filter(([name]) => !['people', 'weeks', 'meta'].includes(name)).map(([name, docs]) => `${docs.length} ${name}`);
  console.log(`Made ${made_.length > 1 ? `${made_.slice(0, -1).join(', ')} and ${made_.at(-1)}` : made_[0]}, in ${values.out}.`);
  for (const line of said) console.log(`Note: ${line}`);
  if (Object.keys(people).length) console.log(`Fill in people.json: ${Object.keys(people).join(', ')}, each by who they are in the Tracker.`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
