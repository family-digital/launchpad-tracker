// MCP served by every Tracker (docs/API.md, "MCP"): `POST /mcp`, the Streamable HTTP transport,
// stateless, one JSON-RPC message a request answered with one JSON object (no stream: the
// tools answer at once). Its caller is a key in `Authorization: Bearer`, an agent's (`pma_`) or a
// person's own (`pmp_`, a session's too), found by the app's own gate (app.js) with every rule a
// key has there (https alone for a key that works unattended, the company's Tracker's staff);
// never a cookie. The tools are `tools.js`'s, the same as the stdio server's, and **each of their
// calls runs inside this app**, as a request handed to it in-process with the caller's key: so a
// tool may do exactly what the key may do through the REST calls, checked by the same gates. The
// key never leaves the process. A key makes at most `MCP_PER_MINUTE` requests a minute here.
import { createServer, request } from 'node:http';
import { duplexPair } from 'node:stream';

import express from 'express';

import { log } from '../log.js';
import { MODULES, moduleMe } from '../modules.js';
import { personAnswer } from '../people.js';
import { JSONRPC, PROTOCOL_SAYS, PROTOCOL_VERSIONS, answerMessage, instructionsOf } from './protocol.js';
import { answerOf, createTools } from './tools.js';

export const MCP_PATH = '/mcp';
/** The largest request body taken: a tool's arguments are a few kilobytes at most. */
export const MCP_BODY_LIMIT = '64kb';
/** The most requests one key makes to `/mcp` in a minute (each tool call is one). */
export const MCP_PER_MINUTE = 120;
/** The versions spoken over HTTP: Streamable HTTP came with 2025-03-26 (2024-11-05's was HTTP+SSE, not served here). */
export const HTTP_VERSIONS = Object.freeze(PROTOCOL_VERSIONS.filter((v) => v >= '2025-03-26'));

export const MCP_SAYS = Object.freeze({
  noKey: 'Send a key: Authorization: Bearer pma_… (an agent’s, from People) or pmp_… (your own, from Claude Code on the Tracker’s page).',
  origin: 'That call came from a page of another site, so it wasn’t taken.',
  notJson: 'Send one JSON-RPC message as JSON (Content-Type: application/json).',
  tooBig: 'That’s more than 64 KB at once: send less.',
  unreadable: 'That request couldn’t be read.',
  batch: 'Send one JSON-RPC message a request: a batch isn’t taken.',
  version: `That MCP-Protocol-Version isn’t one spoken here: ${HTTP_VERSIONS.join(', ')}.`,
  tooMany: `That’s more than ${MCP_PER_MINUTE} calls in a minute from one key. Wait a moment and try again.`,
  noStream: 'MCP here is a POST of one JSON-RPC message, answered at once: there is no stream to open and no session to end.',
});

/** A refusal before any message is read: its status, and a JSON-RPC error without an id, as the transport says. A 401 names the scheme. */
export function mcpRefusal(res, status, message, code = -32000) {
  if (status === 401) res.setHeader('WWW-Authenticate', 'Bearer realm="tracker"');
  return res.status(status).json({ jsonrpc: '2.0', error: { code, message } });
}

/**
 * Requests counted by key in fixed minutes: `take(key)` answers 0 while the key is under
 * `perMinute` this minute, else the seconds until the next. Only this minute's counts are kept.
 */
export function createRateLimit({ perMinute, now = () => new Date() }) {
  let minute = null;
  const counts = new Map();
  return (key) => {
    const t = now().getTime();
    const m = Math.floor(t / 60_000);
    if (m !== minute) {
      minute = m;
      counts.clear();
    }
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return n > perMinute ? Math.ceil(((m + 1) * 60_000 - t) / 1000) : 0;
  };
}

/**
 * Calls into `app` in-process: `as(authorization)(method, path, body)` is a request handed to the
 * app's own handler over a stream pair (an `http.Server` takes any duplex as a connection), never
 * the network. It says it came over https: the request to /mcp did, or the gate refused it.
 */
export function innerCalls(app) {
  const server = createServer(app);
  return (authorization) => (method, path, body) =>
    new Promise((resolve, reject) => {
      const [client, side] = duplexPair();
      server.emit('connection', side);
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const headers = { authorization, 'x-forwarded-proto': 'https', ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}) };
      const call = request({ method, path, headers, createConnection: () => client }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          client.destroy();
          resolve(answerOf(res.statusCode, Buffer.concat(chunks).toString('utf8')));
        });
      });
      call.on('error', reject);
      call.end(payload ?? undefined);
    });
}

/** What a hosted tool says when one of its calls fails to run: our own fault, logged, never repeated to the client. */
export function hostedTrouble(err) {
  log.error('mcp tool failed', { err });
  return PROTOCOL_SAYS.ours;
}

/** A body that isn't JSON, too big, or unreadable, in the transport's words; anything else is ours, logged. */
export function mcpErrors(err, req, res, next) {
  if (err.type === 'entity.parse.failed') return mcpRefusal(res, 400, PROTOCOL_SAYS.notJson, JSONRPC.parse);
  if (err.type === 'entity.too.large') return mcpRefusal(res, 413, MCP_SAYS.tooBig);
  if (err.status >= 400 && err.status < 500) return mcpRefusal(res, err.status, MCP_SAYS.unreadable);
  log.error('mcp failed', { err, method: req.method });
  mcpRefusal(res, 500, PROTOCOL_SAYS.ours, JSONRPC.internal);
}

/** The endpoint, on `app` (before its last handlers). `limit` is how many requests a key makes a minute; `modules` this Tracker's; `now` the clock. */
export function mountMcp(app, { config, limit = MCP_PER_MINUTE, modules = MODULES, now = () => new Date() }) {
  const as = innerCalls(app);
  const take = createRateLimit({ perMinute: limit, now });
  const body = express.json({ limit: MCP_BODY_LIMIT, type: () => true });
  const instructions = instructionsOf(modules);

  // The endpoint's own address alone: the router would also take `/MCP` and `/mcp/`, which the
  // app's gate (app.js) doesn't read keys on, so they are no endpoint (a 404, or the pages).
  const exact = (req, res, next) => (req.path === MCP_PATH ? next() : next('route'));

  // Before its body is read: from no other site's page (the transport's rule against DNS
  // rebinding), with a key, under its limit, and JSON.
  const gate = (req, res, next) => {
    if (req.headers.origin !== undefined && req.headers.origin !== config.appUrl) return mcpRefusal(res, 403, MCP_SAYS.origin);
    if (!req.viaKey) return mcpRefusal(res, 401, MCP_SAYS.noKey);
    const wait = take(req.keyId);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      return mcpRefusal(res, 429, MCP_SAYS.tooMany);
    }
    if (!req.is('application/json')) return mcpRefusal(res, 415, MCP_SAYS.notJson);
    next();
  };

  app.post(MCP_PATH, exact, gate, body, async (req, res) => {
    const message = req.body;
    if (Array.isArray(message)) return mcpRefusal(res, 400, MCP_SAYS.batch, JSONRPC.invalid);
    // A client names the version it agreed on every request after initialize; one not spoken here is refused.
    const version = req.headers['mcp-protocol-version'];
    if (version !== undefined && message.method !== 'initialize' && !HTTP_VERSIONS.includes(version)) return mcpRefusal(res, 400, MCP_SAYS.version);
    const tools = createTools({
      api: as(req.headers.authorization),
      base: config.appUrl,
      me: personAnswer(req.person, config),
      here: moduleMe({ person: req.person, config }, modules),
      modules,
      trouble: hostedTrouble,
      now,
    });
    const answer = await answerMessage(message, { tools, versions: HTTP_VERSIONS, instructions, onError: hostedTrouble });
    if (!answer) return res.status(202).end();
    res.status(answer.error?.code === JSONRPC.invalid ? 400 : 200).json(answer);
  });

  // No stream to open (GET), no session to end (DELETE), nothing else.
  app.all(MCP_PATH, exact, (req, res) => {
    res.setHeader('Allow', 'POST');
    mcpRefusal(res, 405, MCP_SAYS.noStream);
  });

  app.use(MCP_PATH, mcpErrors);
}
