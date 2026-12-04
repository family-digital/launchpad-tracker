#!/usr/bin/env node
// The Tracker the browser tests drive: the real server and the built pages,
// over a database of the run's own on the test Postgres (TEST_DATABASE_URL),
// with a key pair made for the run. The private half is written where the
// tests read it (e2e/.state/run-<port>.json, never committed), so they sign people in
// as a host app would. Databases left by earlier runs on this port are dropped first;
// Engineering's names are the invented company's (tests/fixtures/eng-week.js, `NAMES`), the server's (ENG_NAMES) and
// the pages' alike: the pages are built with them (VITE_ENG_NAMES) for the run, beside its state, unless WEB_DIR
// serves another build of the pages; E2E_STANDINS=1 adds Google, mail and each module's
// stand-ins (e2e/modules/);
// TRACKER_MODE=company makes it the company's Tracker (the config runs one of each).
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';

import pg from 'pg';
import { build } from 'vite';

import { createDb } from '../server/db.js';
import { NAMES } from '../tests/fixtures/eng-week.js';
import { takeAnyNames } from '../tests/integration/any-names.js';
import { oidcStandIn } from '../tests/integration/stand-ins/oidc.mjs';
import { smtpStandIn } from '../tests/integration/stand-ins/smtp.mjs';

import { flowModules } from './lib/modules.js';
import { E2E_PORT, STATE } from './lib/state.js';

const testDb = new URL(process.env.TEST_DATABASE_URL || 'postgres://tracker:tracker@127.0.0.1:55432/tracker'); // leak-check: allow-pattern (the test Postgres's user and password, not an email)
const admin = new pg.Client(testDb.href);
await admin.connect();
for (const { datname } of (await admin.query('SELECT datname FROM pg_database WHERE datname LIKE $1', [`pm_e2e_${E2E_PORT}_%`])).rows) {
  await admin.query(`DROP DATABASE IF EXISTS ${datname} WITH (FORCE)`);
}
const name = `pm_e2e_${E2E_PORT}_${randomBytes(4).toString('hex')}`;
await admin.query(`CREATE DATABASE ${name}`);
await admin.end();

const databaseUrl = new URL(testDb.href);
databaseUrl.pathname = `/${name}`;
// Migrated before the server starts, so the run's names hold on it as on the suites' (tests/integration/any-names.js).
const db = createDb({ databaseUrl: databaseUrl.href, max: 1 });
await db.migrate();
await takeAnyNames(db.pool);
await db.close();
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
// A second host key, ML-DSA-65, as a host moving to a post-quantum key gives it (HOST_PUBLIC_KEY_NEXT): flow 04 signs in with it.
const next = generateKeyPairSync('ml-dsa-65');
const appUrl = `http://127.0.0.1:${E2E_PORT}`;
// The other ways in (E2E_STANDINS=1): Google and mail, each a stand-in on its own port (tests/integration/stand-ins),
// and a mailbox the flows read what was sent from (GET /messages).
const standIns = {};
if (process.env.E2E_STANDINS === '1') {
  const google = await oidcStandIn({ clientId: 'e2e-client', clientSecret: 'e2e-secret' });
  const smtp = await smtpStandIn();
  const mailbox = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(smtp.messages)));
  await new Promise((resolve) => mailbox.listen(0, '127.0.0.1', resolve));
  Object.assign(standIns, { google: google.url, mailbox: `http://127.0.0.1:${mailbox.address().port}/messages` });
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: 'e2e-client',
    GOOGLE_CLIENT_SECRET: 'e2e-secret',
    GOOGLE_DOMAINS: 'ours.example',
    GOOGLE_ADMINS: 'ada@ours.example',
    GOOGLE_ISSUER: google.url,
    SMTP_URL: smtp.url,
    MAIL_FROM: 'Tracker <tracker@ours.example>',
  });
  // Each module's stand-ins (e2e/modules/, one file a module; none in a copy without that folder): its settings for the
  // run, from its default export (none for a module that needs no stand-in).
  for (const module of await flowModules()) Object.assign(process.env, await module.default?.({ appUrl }));
}
await mkdir(new URL('.', STATE), { recursive: true });
await writeFile(STATE, JSON.stringify({ appUrl, databaseUrl: databaseUrl.href, privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), privateKeyNext: next.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), ...standIns }));

// Engineering (docs/API.md, "Engineering"): our staff are ours.example's (Google's stand-in domain too); a project's Tracker
// takes the batches of its own project, Northwind's; the company's (TRACKER_MODE=company) takes every project's.
// The project's Tracker is a client's: its host's link signs people in, and the team guide (the one its image is
// built with, HELP_URL_DEFAULT, as ours is) is for its staff alone. The company's is internal, as our overlays set it: its host signs no one in, and its
// sign-in pages show the guide too.
const company = process.env.TRACKER_MODE === 'company';
process.env.HELP_URL_DEFAULT ??= 'https://guide.example.com/tracker.html';
if (company) Object.assign(process.env, { HOST_SIGNS_IN: process.env.HOST_SIGNS_IN ?? 'no', HELP_ON_SIGN_IN: process.env.HELP_ON_SIGN_IN ?? 'yes' });
// Every Tracker of ours (server/trackerLinks.js), as an overlay of ours gives each the same list: the run's two (the
// company's answers on the port after the project's), and two no flow opens, a client's and one of our own.
const projectPort = company ? E2E_PORT - 1 : E2E_PORT;
process.env.TRACKER_LINKS ??= JSON.stringify([
  { id: 'company', name: 'Example Studio (Portfolio, Velocity)', url: `http://127.0.0.1:${projectPort + 1}`, client: false },
  { id: 'northwind', name: 'Northwind', url: `http://127.0.0.1:${projectPort}`, client: true },
  { id: 'launchpad', name: 'Launchpad', url: `http://127.0.0.1:${projectPort + 8}`, client: false },
  { id: 'acme', name: 'Acme', url: `http://127.0.0.1:${projectPort + 9}`, client: true },
]);
Object.assign(process.env, {
  ENG_PROJECT: company ? '' : (process.env.ENG_PROJECT ?? 'northwind'),
  DATABASE_URL: databaseUrl.href,
  APP_URL: appUrl,
  PORT: String(E2E_PORT),
  HOST_NAME: 'Meridian',
  HOST_URL: 'https://app.example.com/office',
  HOST_PUBLIC_KEY: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  HOST_PUBLIC_KEY_NEXT: next.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn',
});
// The pages, built with the run's names into a folder of this port's own (the project's and the company's Trackers
// build side by side), unless WEB_DIR names a build already.
process.env.ENG_NAMES = JSON.stringify(NAMES);
if (!process.env.WEB_DIR) {
  const outDir = new URL(`./.state/web-${E2E_PORT}/`, import.meta.url).pathname;
  process.env.VITE_ENG_NAMES = process.env.ENG_NAMES;
  await build({ configFile: new URL('../web/vite.config.ts', import.meta.url).pathname, build: { outDir }, logLevel: 'warn' });
  delete process.env.VITE_ENG_NAMES;
  process.env.WEB_DIR = outDir;
}
await import('../server/index.js');
