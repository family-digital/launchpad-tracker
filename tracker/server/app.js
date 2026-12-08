// The Tracker's server: its calls under `/api`, the host app's sign-in at
// `/sign-in`, and the pages (`dist/web`) on the same origin, so no call ever
// crosses one. Built by `createApp` from its parts, so a test builds it over
// its own database.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import express from 'express';

import { mountAgents } from './agentRoutes.js';
import { createAgentStore } from './agentStore.js';
import { mountAlerts } from './alertRoutes.js';
import { ENG_BATCH_PATH } from './eng.js';
import { mountEng } from './engRoutes.js';
import { createEngStore } from './engStore.js';
import { createGoogleClient } from './googleClient.js';
import { mountGoogle } from './googleRoutes.js';
import { hashToken } from './ids.js';
import { mountInvites } from './inviteRoutes.js';
import { mountPasswords } from './passwordRoutes.js';
import { log } from './log.js';
import { createMailer } from './mail.js';
import { MCP_PATH, mcpRefusal, mountMcp } from './mcp/http.js';
import { MODULES } from './modules.js';
import { PEOPLE_SAYS, admitted, httpsOnly, isAgent, may } from './people.js';
import { createPersonalKeyStore } from './personalKeyStore.js';
import { mountPersonalKeys } from './personalKeyRoutes.js';
import { KEY_PLAIN_HTTP, KEY_REFUSED, KEY_SAYS, cameOverPlainHttp, claimedKey, namesThisMachine } from './personalKeys.js';
import { mountPeople } from './routes.js';
import { sessionTokenOf } from './signIn.js';
import { mountTrackerAgent } from './tracker/agentRoutes.js';
import { takesLargeJson } from './tracker/model.js';
import { mountTracker } from './tracker/routes.js';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * What every answer carries. The pages load nothing from anywhere else and
 * run no inline script or stylesheet (CSP: the theme is a built stylesheet,
 * and React's style props are set through the CSSOM, which CSP allows), no
 * page of ours is framed, and no address is sent onward (a sign-in link
 * carries its token in its query).
 */
const securityHeaders = (secure) => (req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  if (req.path.startsWith('/api/') || req.path === '/sign-in' || req.path === MCP_PATH) res.setHeader('Cache-Control', 'no-store');
  next();
};

/** A line per request: method, path (never its query), status, time, and who. */
const requestLog = (req, res, next) => {
  if (req.path === '/healthz') return next();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    log.info('request', { method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms), person: req.person?.id });
  });
  next();
};

/**
 * The app. `config` is `readConfig`'s; `db` is `createDb`'s; `store` the
 * people and project queries; `trackerStore` the Tracker's; `alerts`
 * `createAlerts`'s; `engStore` engineering's; `now` the clock.
 */
export function createApp({
  config,
  db,
  store,
  trackerStore,
  alerts,
  // Google's side and the mailer: from the settings, or a test's own.
  google = config.google ? createGoogleClient(config.google) : null,
  mailer = createMailer(config.mail),
  // People's own keys for their Claude Code, and agents and their keys.
  keyStore = createPersonalKeyStore(db),
  agentStore = createAgentStore(db),
  // Engineering's batches and reads.
  engStore = createEngStore(db, { timeZone: config.engTimeZone }),
  // This Tracker's modules (server/modules.js; a test's own), and each one's running part by its name
  // (`startModules`): none for one not started.
  modules = MODULES,
  own = {},
  // Wrong password tries, by email (a test's own clock; this process's otherwise).
  passwordThrottle = undefined,
  // The most sign-ins checked or waiting at once (a test's own; passwords.js's otherwise).
  passwordQueue = undefined,
  // How many calls a key makes to /mcp a minute (a test's own; mcp/http.js's otherwise).
  mcpLimit = undefined,
  // The most Google sign-ins waiting on Google at once (a test's own; google.js's otherwise).
  googleAtOnce = undefined,
  now = () => new Date(),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders(config.secure));
  app.use(requestLog);

  // JSON bodies, up to 100 KB; the import's, the agent's and the collector's
  // batches are read by their own calls at a larger limit, and MCP's at a smaller one,
  // once the caller is good.
  app.use(express.json({ type: (req) => !takesLargeJson(req.path) && req.path !== ENG_BATCH_PATH && req.path !== MCP_PATH && Boolean(req.is('application/json')) }));

  /**
   * The person a key is theirs (`claimed`, `claimedKey`'s): `{ person, keyId }`, or `{ status,
   * error }` refusing it in words. **Each kind of key is its kind of person's alone**: a
   * collector's key is the collector's and an agent's an agent's, and neither has a key of any
   * other kind. A session, the collector and an agent work unattended, so their keys are taken
   * over https alone: one set up with the by-address URL fails at its first call (a person's own
   * key by address still works). On a Tracker this machine alone reaches (`localOnly`) such a key
   * is also taken over plain HTTP when the call names this machine in its `Host`; one naming any
   * other address came, or could have come, across the network, and is refused saying so. The
   * company's Tracker takes no agent's key.
   */
  async function keyCaller(req, claimed) {
    const found = claimed.key ? await keyStore.personOfKey(hashToken(claimed.key)) : null;
    const kind = found && (may(found, 'eng.ingest') ? 'collector' : isAgent(found) ? 'agent' : 'personal');
    if (!found || kind !== claimed.kind) return { status: 401, error: KEY_REFUSED[claimed.kind] };
    if (httpsOnly(found) && cameOverPlainHttp({ forwardedProto: req.headers['x-forwarded-proto'], remoteAddress: req.socket.remoteAddress })) {
      if (!config.localOnly) return { status: 403, error: KEY_PLAIN_HTTP[kind] };
      if (!namesThisMachine(req.headers.host)) return { status: 403, error: `${KEY_PLAIN_HTTP[kind]} ${KEY_SAYS.notThisMachine}` };
    }
    if (!admitted(found, config)) return { status: 403, error: KEY_SAYS.agentCompany };
    const { keyId, ...person } = found;
    return { person, keyId };
  }

  // Who is calling: the session's person, for the calls and the sign-in; or,
  // on a call (never the agent's), the person a personal key, an agent's key
  // or the collector's key is theirs, which then stands alone: a cookie beside
  // it is never read. MCP (`/mcp`) takes a person's own key or an agent's, and
  // never a cookie.
  app.use(async (req, res, next) => {
    const mcp = req.path === MCP_PATH;
    if (!mcp && !req.path.startsWith('/api/') && req.path !== '/sign-in' && !req.path.startsWith('/sign-in/')) return next();
    const claimed = claimedKey(req.headers.authorization);
    const keyed = mcp ? claimed && claimed.kind !== 'collector' : claimed && req.path.startsWith('/api/') && !req.path.startsWith('/api/agent/');
    if (keyed) {
      const caller = await keyCaller(req, claimed);
      if (caller.error) return mcp ? mcpRefusal(res, caller.status, caller.error) : res.status(caller.status).json({ error: caller.error });
      req.person = caller.person;
      req.keyId = caller.keyId;
      req.viaKey = true;
      return next();
    }
    if (mcp) return next();
    const token = sessionTokenOf(req.headers.cookie, { secure: config.secure });
    if (!token) return next();
    req.sessionHash = hashToken(token);
    const person = await store.sessionPerson(req.sessionHash);
    req.person = person;
    next();
  });

  // A change made with a session must come from our own pages: SameSite=Lax
  // keeps the cookie off another site's writes already, and this says so
  // again by the Origin every browser sends with one. The agent's calls, and a
  // person's or an agent's with their key, carry no cookie: a key in a header is
  // nothing a browser sends unasked, and it is its own gate. MCP checks the
  // Origin its own way (mcp/http.js), and reads no cookie.
  app.use((req, res, next) => {
    if (!UNSAFE.has(req.method) || req.path.startsWith('/api/agent/') || req.path === MCP_PATH || req.viaKey) return next();
    if (req.headers.origin !== config.appUrl) return res.status(403).json({ error: PEOPLE_SAYS.crossSite });
    next();
  });

  /** The gate: a session (`401`), and a role with `ability` (`403`). */
  const needs = (ability) => (req, res, next) => {
    if (!req.person) return res.status(401).json({ error: PEOPLE_SAYS.signedOut });
    if (!may(req.person, ability, config)) return res.status(403).json({ error: PEOPLE_SAYS.notAllowed });
    next();
  };

  app.get('/healthz', async (req, res) => {
    await db.ping();
    res.json({ ok: true });
  });

  mountPeople(app, { config, store, needs, modules, now });
  mountGoogle(app, { config, store, client: google, atOnce: googleAtOnce, now });
  mountInvites(app, { config, store, mailer, needs });
  mountPasswords(app, { config, store, needs, throttle: passwordThrottle, queue: passwordQueue });
  mountTracker(app, { store: trackerStore, needs, config, modules });
  mountAlerts(app, { alerts, needs, config });
  mountTrackerAgent(app, { trackerStore, store, alerts, modules, own, config, now });
  mountPersonalKeys(app, { keyStore, needs });
  mountAgents(app, { config, agentStore, needs });
  mountEng(app, { config, engStore, needs, now });
  mountMcp(app, { config, limit: mcpLimit, modules, now });
  // Each module's calls (server/modules.js), after the Tracker's own.
  for (const module of modules) module.mount?.(app, { config, db, store, trackerStore, alerts, needs, now, own: own[module.name] ?? null });

  app.use('/api', (req, res) => res.status(404).json({ error: 'There’s no such call.' }));

  // The pages: hashed assets cached for good, every other address the app's
  // one page (its routes are the pages' own), never cached.
  // Served from `root`, so a folder above it whose name starts with a dot (a
  // checkout under `.claude/`) isn't taken for a hidden file.
  app.use('/assets', express.static(join(config.webDir, 'assets'), { immutable: true, maxAge: '365d', index: false, fallthrough: false }));
  app.use(express.static(config.webDir, { index: false }));
  app.get('/{*path}', (req, res) => {
    if (!existsSync(join(config.webDir, 'index.html'))) return res.status(404).type('text/plain').send('The pages aren’t built: run npm run build.');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile('index.html', { root: config.webDir });
  });

  // A refusal thrown from a transaction answers its status and words; a body
  // that isn't JSON, or too big, says so; anything else is ours, logged, and
  // answered in words that don't repeat it.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.name === 'RefusedError') return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That isn’t JSON. Send the body as a JSON object.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That’s too big to send at once.' });
    if (err.status === 404 && req.path.startsWith('/assets/')) return res.status(404).type('text/plain').send('Not found.');
    log.error('request failed', { err, method: req.method, path: req.path });
    res.status(500).json({ error: 'Something went wrong on our side. Try again in a moment.' });
  });

  return app;
}
