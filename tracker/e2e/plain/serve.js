#!/usr/bin/env node
// A plain install, as someone who has never seen ours starts one: the real server and the built pages over a
// database of the run's own on the test Postgres (TEST_DATABASE_URL), with nothing set but where its database is,
// where it is reached and its port. No setting of any deployment of ours, no stand-in, no key pair: the server is a
// child process given that environment alone, so nothing in this machine's environment reaches it. It runs from the
// files a copy publishes (EXPORT_LIST's `list`, where it names a program) copied apart, its pages built there from the exported sources alone
// and the packages installed here, so nothing that stays here (a module of ours, server/modules/, our names) is there to
// load or to build in.
//
// When the code refuses to start so, what it asked for is kept in the state file (`refused`) and it is started again
// with a neutral value for each setting it named (`filledIn`), so the done-state checks after the first can still say
// what they find. The first check fails while `refused` holds anything.
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { cp, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import pg from 'pg';

import { readConfig } from '../../server/config.js';
import { PLAIN_PORT, PLAIN_STATE } from './state.js';

// The test Postgres's own address, as CI and compose.test.yml make it: a user and password, not an email address.
const testDb = new URL(process.env.TEST_DATABASE_URL || 'postgres://tracker:tracker@127.0.0.1:55432/tracker'); // leak-check: allow-pattern
const admin = new pg.Client(testDb.href);
await admin.connect();
for (const { datname } of (await admin.query('SELECT datname FROM pg_database WHERE datname LIKE $1', [`pm_plain_${PLAIN_PORT}_%`])).rows) {
  await admin.query(`DROP DATABASE IF EXISTS ${datname} WITH (FORCE)`);
}
const name = `pm_plain_${PLAIN_PORT}_${randomBytes(4).toString('hex')}`;
await admin.query(`CREATE DATABASE ${name}`);
await admin.end();
const databaseUrl = new URL(testDb.href);
databaseUrl.pathname = `/${name}`;
const appUrl = `http://127.0.0.1:${PLAIN_PORT}`;

/** What a plain install sets: its database, its address and its port. Nothing else. */
const plain = { DATABASE_URL: databaseUrl.href, APP_URL: appUrl, PORT: String(PLAIN_PORT) };

/** A neutral value for each setting today's code may ask for at start, named by its message. */
const NEUTRAL = {
  HOST_NAME: () => 'Example app',
  HOST_URL: () => 'https://app.example.com',
  HOST_PUBLIC_KEY: () => generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
};

const read = readConfig(plain);
const refused = read.errors ?? [];
const filledIn = {};
for (const error of refused) {
  const setting = /^([A-Z][A-Z0-9_]+)\b/.exec(error)?.[1];
  if (setting && NEUTRAL[setting]) filledIn[setting] = NEUTRAL[setting]();
}

/** What a run makes inside `tracker/`, never a file of the Tracker's own: left out of a copy of the folder. */
const MADE = new Set(['node_modules', 'dist', 'coverage', 'test-results', 'playwright-report', '.state']);

/**
 * The files of `tracker/` a copy publishes, as paths from the repository: those the program EXPORT_LIST names
 * lists (`list`), or, with none named (every file is published), every file of the folder but what a run makes.
 */
async function trackerFiles(repo) {
  const tool = process.env.EXPORT_LIST;
  if (tool) {
    return execFileSync('python3', [tool, 'list'], { cwd: repo, encoding: 'utf8' }).split('\n').filter((file) => file.startsWith('tracker/'));
  }
  const found = await readdir(join(repo, 'tracker'), { recursive: true, withFileTypes: true });
  return found
    .filter((entry) => entry.isFile())
    .map((entry) => relative(repo, join(entry.parentPath, entry.name)))
    .filter((file) => !file.split(sep).some((part) => MADE.has(part)));
}

/**
 * The server as the export takes it: the exported files of `tracker/`, copied apart (beside the state file, never
 * committed, the run before's copy replaced), with the packages installed here and the pages built in the copy, from
 * its sources alone, with nothing of this machine's environment (no VITE_ setting). Answers the copy's `tracker/`
 * folder.
 */
async function exportedTracker() {
  const tracker = new URL('../../', import.meta.url).pathname;
  const repo = new URL('../../../', import.meta.url).pathname;
  const listed = await trackerFiles(repo);
  const root = new URL(PLAIN_STATE.href.replace(/\.json$/, '-copy/')).pathname;
  await rm(root, { recursive: true, force: true });
  for (const file of listed) await cp(join(repo, file), join(root, file));
  await symlink(join(tracker, 'node_modules'), join(root, 'tracker/node_modules'));
  const vite = join(root, 'tracker/node_modules/vite/bin/vite.js');
  execFileSync(process.execPath, [vite, 'build', '--config', 'web/vite.config.ts', '--logLevel', 'warn'], { cwd: join(root, 'tracker'), env: { PATH: process.env.PATH ?? '' }, stdio: 'inherit' });
  return join(root, 'tracker');
}

await mkdir(new URL('.', PLAIN_STATE), { recursive: true });
const copy = await exportedTracker();
await writeFile(PLAIN_STATE, JSON.stringify({ appUrl, databaseUrl: databaseUrl.href, tracker: copy, refused, filledIn: Object.keys(filledIn) }));

// The child's whole environment: the plain settings (and any filled in), what Node needs to run, and nothing more.
const env = { PATH: process.env.PATH ?? '', ...plain, ...filledIn, LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn' };
const server = spawn(process.execPath, ['server/index.js'], { cwd: copy, env, stdio: 'inherit' });
server.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.kill(signal));
