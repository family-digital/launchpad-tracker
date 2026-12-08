// What every integration suite stands on: its own database on the test
// Postgres (made, migrated and dropped by the suite), the real app over real
// HTTP on a port of its own, a host key pair, and people signed in the way a
// host app signs them in: a link its own function signs, opened at /sign-in.
//
// The Postgres is TEST_DATABASE_URL's server (the database named there is
// only used to make the suite's own): `docker compose -f deploy/compose.test.yml up -d`
// starts one on 55432, the default here.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import pg from 'pg';

import { signInLink } from '../../host/sign-in-link.mjs';
import { createAlertStore } from '../../server/alertStore.js';
import { createAlerts } from '../../server/alertSweep.js';
import { createApp } from '../../server/app.js';
import { createDb } from '../../server/db.js';
import { DEFAULT_ENG_TIME_ZONE } from '../../server/eng.js';
import { MODULES } from '../../server/modules.js';
import { createStore } from '../../server/store.js';
import { createTrackerStore } from '../../server/tracker/store.js';
import { parseTrackerLinks } from '../../server/trackerLinks.js';
import { NAMES } from '../fixtures/eng-week.js';
import { hostPair } from '../fixtures/host-keys.js';
import { takeAnyNames } from './any-names.js';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tracker:tracker@127.0.0.1:55432/tracker'; // leak-check: allow-pattern (the test Postgres's user and password, not an email)
// A request's line and a refused sign-in's are the app working; a test shows only what went wrong.
process.env.LOG_LEVEL ??= 'error';

/**
 * A running Tracker over a database of its own: `{ base, db, config, host,
 * person, call, send, json, ok, agent, alerts, own, reset, queries, close }`. `name` names
 * the database (`pm_test_<name>_<random>`), so suites run side by side. `modules` are the
 * Tracker's modules (server/modules.js: this copy's, or a suite's stand-ins), and `start` starts
 * the ones a suite runs, each by its name: `async ({ config, db, base }) =>` its running part
 * (`own`, by its name), its settings put in `config.modules` by it.
 */
export async function startTracker(name, { sessionHours = 12, slackWebhookUrl = null, google = null, mail = null, modules = MODULES, start = {}, passwordThrottle, passwordQueue, mcpLimit, googleAtOnce, mode = 'project', engProject = null, engNames = NAMES, engTimeZone = DEFAULT_ENG_TIME_ZONE, help = null, hostSignsIn = true, trackerLinks = null, hostKey = 'ed25519', hostKeyNext = null, hostless = false, localOnly = false, now } = {}) {
  const dbName = `pm_test_${name}_${randomBytes(4).toString('hex')}`;
  const adminUrl = new URL(TEST_DATABASE_URL);
  const admin = new pg.Client(adminUrl.href);
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = `/${dbName}`;
  const db = createDb({ databaseUrl: url.href, max: 5 });
  await db.migrate();
  await takeAnyNames(db.pool);

  // Every query the app makes, counted, for the suites that hold a call to a fixed number.
  let counted = 0;
  const query = db.pool.query.bind(db.pool);
  db.pool.query = (...args) => {
    counted += 1;
    return query(...args);
  };

  // The host's key pair (Ed25519 unless a suite names ML-DSA-65, or `v2`: a key document, ML-DSA-65 and Ed25519 both),
  // and a second during a switch of keys, or none.
  const host = hostPair(hostKey);
  const hostNext = hostKeyNext ? hostPair(hostKeyNext) : null;
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const config = {
    appUrl: base,
    // `hostless`: a Tracker with no host app (none of HOST_* set), as a plain install starts.
    hostName: hostless ? null : 'Meridian',
    hostUrl: hostless ? null : 'https://app.example.com/office',
    // Whether the host's link signs people in (false: HOST_URL is only the project's home), and the team guide (`{ url, onSignIn }`, or none).
    hostSignsIn: hostless ? false : hostSignsIn,
    help,
    hostPublicKey: hostless ? null : host.publicKey,
    hostPublicKeyNext: hostless ? null : (hostNext?.publicKey ?? null),
    sessionMs: sessionHours * 3_600_000,
    secure: false,
    // `localOnly`: a Tracker this machine alone reaches (LOCAL_ONLY=yes), as the repository's compose.yml runs one.
    localOnly,
    // Under a folder whose name starts with a dot, as a checkout under `.claude/` is: the pages still serve.
    webDir: await mkdtemp(join(tmpdir(), '.pm-web-')),
    // A project's Tracker or the company's, and the one project whose engineering batches it takes.
    mode,
    engProject,
    // Engineering's names: the invented company's (tests/fixtures/eng-week.js), unless a suite gives others.
    engNames,
    // The time zone work's days are counted in: the default, unless a suite gives another.
    engTimeZone,
    // Every Tracker of ours (`trackerLinks(base)`, this Tracker's address given), read as TRACKER_LINKS is; or none.
    trackerLinks: trackerLinks ? parseTrackerLinks(JSON.stringify(trackerLinks(base))).value : null,
  };
  // The alerts: swept when a test says (`alerts.sweep(at)`), never by a timer; Slack is a suite's stand-in, or none.
  config.alerts = { hour: 13, slackWebhookUrl };
  // Our team's Google sign-in and the mail, each a suite's stand-in (tests/integration/stand-ins), or none.
  config.google = google;
  config.mail = mail;
  // The stores and the alerts hold what the suite's modules add (its items, settings and alerts), as the app does.
  const store = createStore(db, { modules });
  const trackerStore = createTrackerStore(db, { modules });
  const alerts = createAlerts({ config, alertStore: createAlertStore(db), store, trackerStore, modules });
  // The modules a suite starts (none unless it says), each with its settings and its stand-ins; every other is off.
  config.modules = {};
  const own = {};
  for (const [module, starts] of Object.entries(start)) own[module] = await starts({ config, db, base });
  const app = createApp({ config, db, store, trackerStore, alerts, modules, own, passwordThrottle, passwordQueue, mcpLimit, googleAtOnce, ...(now ? { now } : {}) });
  server.on('request', app);

  /** A link the host would make, for whoever and wherever a test names. */
  const link = ({ sub, name: who, role, next, ...rest }) => signInLink({ appUrl: base, privateKey: host.privateKey, sub, name: who, role, next, ...rest });

  /** Opens a sign-in link as a browser would: `{ status, location, cookie }`. */
  const open = async (href, cookie) => {
    const res = await fetch(href, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
    const set = res.headers.get('set-cookie');
    return { status: res.status, location: res.headers.get('location'), cookie: set ? set.split(';')[0] : null, setCookie: set };
  };

  let seq = 0;
  /** A person signed in through the host's link: `{ id, name, role, cookie, sub }`. */
  const person = async (who, role, { sub = `host-${++seq}-${randomBytes(3).toString('hex')}`, email } = {}) => {
    const signed = await open(link({ sub, name: who, role, email }));
    assert.equal(signed.status, 303, `${who} signs in`);
    assert.ok(signed.cookie, `${who} has a session`);
    const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: signed.cookie } })).json();
    return { ...me.person, cookie: signed.cookie, sub };
  };

  /** A call as `who` (a person, an agent, or no one), from the Tracker's own pages unless `origin` says otherwise. */
  const call = (who, path, init = {}, { origin = base } = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      redirect: 'manual',
      headers: {
        ...(who?.cookie ? { Cookie: who.cookie } : {}),
        ...(who?.key ? { Authorization: `Bearer ${who.key}` } : {}),
        ...(origin ? { Origin: origin } : {}),
        ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
  const send = (who, method, path, body, opts) => call(who, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, opts);
  const json = async (res) => ({ status: res.status, body: await res.json() });
  const ok = async (res, status = 200) => {
    const { status: got, body } = await json(res);
    assert.equal(got, status, JSON.stringify(body));
    return body;
  };

  /**
   * Everything a test made, gone: each test makes its own. Every table the migrations made is emptied (the ledger
   * aside), whichever made them; the project's one row is put back as the migration made it.
   */
  const tables = (await db.pool.query(`SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> 'schema_migrations' ORDER BY tablename`)).rows.map((r) => r.tablename);
  const reset = () => db.pool.query(`TRUNCATE ${tables.join(', ')} CASCADE; INSERT INTO project (id) VALUES (true)`);

  const close = async () => {
    await new Promise((resolve) => server.close(resolve));
    await db.close();
    const drop = new pg.Client(adminUrl.href);
    await drop.connect();
    await drop.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await drop.end();
  };

  return {
    base,
    databaseUrl: url.href,
    db,
    config,
    host,
    hostNext,
    link,
    open,
    person,
    call,
    send,
    json,
    ok,
    agent: (key) => ({ key }),
    alerts,
    own,
    reset,
    queries: { reset: () => (counted = 0), get count() { return counted; } },
    close,
  };
}
