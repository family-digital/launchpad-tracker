// The Tracker's agent: the routine keeping the Tracker current, by `Authorization: Bearer pmt_…` and
// no session, under `/api/agent/*`. Its key is made in the Tracker by an admin
// (`/api/tracker/agent-key`) and kept only as a hash; every deployment makes
// its own. **The key opens nothing else**: it is no session (a session's
// token never looks like one). Two ways in, one implementation: its REST
// calls and its surface (`/api/agent/surface`, a describe-and-invoke
// protocol, `surface.js`) both go through the agent's actions
// (`agentActions.js`): **it never changes what a person set**, what it adds is
// proposed unless it is extra done work, and it removes nothing.
//
// **A module's key** (server/modules.js, `surface`) reaches the surface as the
// person it reads as, not as the agent: it is offered the module's verbs of
// `read` and `project` alone, reads as its person does (without the queue for a
// client), and opens no other call.
import { timingSafeEqual } from 'node:crypto';

import express from 'express';

import { hashToken } from '../ids.js';
import { MODULES } from '../modules.js';
import { may } from '../people.js';
import { createAgentActions } from './agentActions.js';
import { LARGE_JSON_LIMIT, TRACKER_AGENT_SAYS, itemsOf, trackerKeyOf } from './model.js';
import { answerSurface, surfaceOf } from './surface.js';

const BASE = '/api/agent';

/** Whether a key's hash is the live key's, compared in constant time. */
const sameHash = (sentHash, liveHash) => {
  const sent = Buffer.from(sentHash);
  const live = Buffer.from(liveHash);
  return sent.length === live.length && timingSafeEqual(sent, live);
};

/** An action's answer as a REST call's: its value, or its refusal in words (a stale version's with the item as it is now). */
const answer = (res, done) => res.status(done.status).json(done.error ? { error: done.error, ...(done.item ? { item: done.item } : {}) } : done.value);

/**
 * The calls, on `app`. `trackerStore` is the Tracker's queries, `store` the
 * people and project queries, `alerts` `createAlerts`'s, `modules` this
 * Tracker's and `own` each one's running part by its name (server/modules.js);
 * `config` the settings (who is staff); `now` the clock.
 */
export function mountTrackerAgent(app, { trackerStore, store, alerts, modules = MODULES, own = {}, config, now = () => new Date() }) {
  const act = createAgentActions({ trackerStore, store, alerts, now, modules });
  const surface = surfaceOf(modules);

  // The agent's gate: the live key, by its hash, its use stamped at most once
  // a minute. Anything else is a 401 in words.
  const agentOnly = async (req, res, next) => {
    const key = trackerKeyOf(req.headers.authorization);
    const live = key ? await trackerStore.getTrackerAgentKey() : null;
    if (!live || !sameHash(hashToken(key), live.key_hash)) return res.status(401).json({ error: TRACKER_AGENT_SAYS.refused });
    await trackerStore.touchTrackerAgentKey(live.id);
    next();
  };
  // Its body, read once the key is good, at the larger limit.
  const body = express.json({ limit: LARGE_JSON_LIMIT });

  // The surface's gate: the agent's key, or a module's that claims it (`req.keyPerson`, whose read it answers,
  // and `req.keyVerbs`, the verbs it is offered). A key a module claims but doesn't know is refused in its words.
  const agentOrModuleKey = async (req, res, next) => {
    const keyed = modules.find((m) => m.surface?.claims(req.headers.authorization));
    if (!keyed) return agentOnly(req, res, next);
    req.keyPerson = await keyed.surface.caller(own[keyed.name] ?? null, req.headers.authorization);
    if (!req.keyPerson) return res.status(401).json({ error: keyed.surface.refused });
    req.keyVerbs = keyed.surface.verbs;
    next();
  };

  // The surface: describe, or one verb invoked; every answer a 200, as the protocol says. A module's key
  // is offered its verbs alone, its read its person's.
  app.post(`${BASE}/surface`, agentOrModuleKey, body, async (req, res) => {
    if (!req.keyPerson) return res.json(await answerSurface(req.body, act, null, surface));
    const reading = { read: () => act.read({ queue: may(req.keyPerson, 'queue.read', config) }), project: act.project };
    res.json(await answerSurface(req.body, reading, req.keyVerbs, surface));
  });

  app.get(`${BASE}/tracker`, agentOnly, async (req, res) => answer(res, await act.read()));
  app.get(`${BASE}/project`, agentOnly, async (req, res) => answer(res, await act.project()));
  app.get(`${BASE}/export`, agentOnly, async (req, res) => answer(res, await act.export()));
  app.post(`${BASE}/runs`, agentOnly, body, async (req, res) => answer(res, await act.run(req.body)));
  app.post(`${BASE}/alerts`, agentOnly, body, async (req, res) => answer(res, await act.alert(req.body)));

  for (const kind of itemsOf(modules).kinds) {
    // An item the agent adds, by the artifact's id if it names one (`t-x-ui-12`).
    app.post(`${BASE}/${kind}`, agentOnly, body, async (req, res) => answer(res, await act.add(kind, req.body)));
    // An item the agent changes: only one it set, from the version it read.
    app.patch(`${BASE}/${kind}/:id`, agentOnly, body, async (req, res) => answer(res, await act.change(kind, req.params.id, req.body ?? {})));
  }
}
