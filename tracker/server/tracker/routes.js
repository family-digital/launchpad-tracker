// The Tracker's calls for people, under `/api/tracker`, each gated by the ability it needs (`needs`, app.js):
// reading by `tracker.read`, comments by `comment.write`, items by
// `item.write`, the agent's key by `agent.key`, the import by
// `tracker.import`. The one item writer is the store's `saveTrackerItem`.
// What is read, and commented on, leaves engineering's queue out for a caller
// without `queue.read` (a client does not see the
// engineering queue); every caller who may change an item may read it.
import { randomBytes } from 'node:crypto';

import express from 'express';

import { hashToken } from '../ids.js';
import { MODULES } from '../modules.js';
import { may } from '../people.js';
import { importTrackerExport } from './import.js';
import {
  LARGE_JSON_LIMIT,
  TRACKER_AGENT_SAYS,
  TRACKER_KEY_PREFIX,
  TRACKER_SAYS,
  itemsOf,
  kindSays,
  parseActingAs,
  parseBecause,
  parseIfVersion,
  parseRemovalNote,
  parseStatusChange,
  parseTrackerComment,
  parseTrackerCommentChange,
  parseTaskResult,
  parseTrackerItem,
  trackerKeyAnswer,
} from './model.js';

const BASE = '/api/tracker';

/**
 * A writer's answer as the call's: the item, or its refusal in words (a stale version's with the
 * item as it is now; one a reason would get past, `because`, saying so with `overridable`).
 */
export function answerSaved(res, saved, status = 200) {
  if (saved.refused) {
    const { status: code, error, item, overridable } = saved.refused;
    return res.status(code).json({ error, ...(item ? { item } : {}), ...(overridable ? { overridable: true } : {}) });
  }
  return res.status(status).json(saved.item);
}

/**
 * Who is calling, as the writers take it: `{ value: { caller, by } }`, `caller` being `{ id, name,
 * as }` (`as` the agent a call made with a key names in `X-Tracker-As`, under its person's key)
 * and `by` the writers' `{ userId, as }`; or `{ error }` for a name that can't be one.
 */
export function callerOf(req) {
  const as = parseActingAs(req.headers['x-tracker-as'], { viaKey: req.viaKey === true });
  if (as.error) return as;
  return { value: { caller: { id: req.person.id, name: req.person.name, as: as.value }, by: { userId: req.person.id, as: as.value } } };
}

/** A change's body (an object: it named its `ifVersion`) without its reason, which is kept with the change, not on the item. */
const withoutBecause = (body) => Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'because'));

/**
 * The calls, on `app`. `store` is the Tracker's queries; `needs(ability)` the gate; `config` the settings (who is staff);
 * `modules` this Tracker's (the kinds of item it holds, `itemsOf`).
 */
export function mountTracker(app, { store, needs, config, now = () => new Date(), modules = MODULES }) {
  const items = itemsOf(modules);
  const says = kindSays(items);
  const reads = needs('tracker.read');
  /** Whether the caller reads engineering's queue: `{ queue }`, as the store's reads take it. */
  const seen = (req) => ({ queue: may(req.person, 'queue.read', config) });
  const comments = needs('comment.write');
  const writes = needs('item.write');
  const keys = needs('agent.key');
  const today = () => now().toISOString().slice(0, 10);

  // Everything at once: each kind of item the Tracker holds (removed ones marked),
  // the latest run (with what modules keep of it), the closed weeks, the team, the names
  // of everyone an item names, and whether the agent has a live key.
  app.get(BASE, reads, async (req, res) => {
    res.json(await store.getTracker(seen(req)));
  });

  // A session's work, for anyone who may change items; a
  // session is who the call's key says, by name. The next task it may take, or null: a ready task
  // given to the caller comes first, so an agent or a session assigned work does that work first.
  app.get(`${BASE}/next`, writes, async (req, res) => {
    res.json({ task: await store.nextTrackerTask(req.person.id) });
  });

  // A task taken: doing, with the session's name (and the agent's, when the call names one), and
  // the caller its owner. Refused in words when it can't be; a reason (`because`) gets past where
  // it stands and what it waits on, and is kept with the take.
  app.post(`${BASE}/tasks/:id/take`, writes, async (req, res) => {
    const who = callerOf(req);
    if (who.error) return res.status(400).json({ error: who.error });
    const because = parseBecause(req.body);
    if (because.error) return res.status(400).json({ error: because.error });
    answerSaved(res, await store.takeTrackerTask({ id: req.params.id, ...who.value, because: because.value }));
  });

  // A task finished, with the result of its done check in a line: done today, or ready for QA or
  // approved. One the caller doesn't hold is taken first, as a take takes it.
  app.post(`${BASE}/tasks/:id/finish`, writes, async (req, res) => {
    const who = callerOf(req);
    if (who.error) return res.status(400).json({ error: who.error });
    const asked = parseTaskResult(req.body);
    if (asked.error) return res.status(400).json({ error: asked.error });
    const because = parseBecause(req.body);
    if (because.error) return res.status(400).json({ error: because.error });
    answerSaved(res, await store.finishTrackerTask({ id: req.params.id, ...who.value, ...asked.value, because: because.value, day: today() }));
  });

  // A task's status changed, with why: kept in its changes with the reason.
  app.post(`${BASE}/tasks/:id/status`, writes, async (req, res) => {
    const who = callerOf(req);
    if (who.error) return res.status(400).json({ error: who.error });
    const asked = parseStatusChange(req.body);
    if (asked.error) return res.status(400).json({ error: asked.error });
    answerSaved(res, await store.setTrackerTaskStatus({ id: req.params.id, ...who.value, ...asked.value, day: today() }));
  });

  // One item's changes, oldest first: who, when, and what each changed field was before.
  app.get(`${BASE}/changes`, reads, async (req, res) => {
    const { kind, id } = req.query;
    if (!items.kinds.includes(kind) || typeof id !== 'string' || !id) return res.status(400).json({ error: says.item });
    const found = await store.listTrackerChanges(kind, id, seen(req));
    if (!found) return res.status(404).json({ error: TRACKER_SAYS.gone });
    res.json({ changes: found });
  });

  // One item's comments, oldest first.
  app.get(`${BASE}/comments`, reads, async (req, res) => {
    const { kind, id } = req.query;
    if (!items.kinds.includes(kind) || typeof id !== 'string' || !id) return res.status(400).json({ error: says.item });
    const found = await store.listTrackerComments(kind, id, seen(req));
    if (!found) return res.status(404).json({ error: TRACKER_SAYS.gone });
    res.json({ comments: found });
  });

  // A comment on an item, by the person signed in.
  app.post(`${BASE}/comments`, comments, async (req, res) => {
    const asked = parseTrackerComment(req.body, items);
    if (asked.error) return res.status(400).json({ error: asked.error });
    const made = await store.addTrackerComment({ ...asked.value, by: { userId: req.person.id }, ...seen(req) });
    if (made.refused) return res.status(made.refused.status).json({ error: made.refused.error });
    res.status(201).json(made.comment);
  });

  // A comment changed: its words (its author's alone) or resolved and reopened (anyone's who may comment).
  app.patch(`${BASE}/comments/:id`, comments, async (req, res) => {
    const asked = parseTrackerCommentChange(req.body);
    if (asked.error) return res.status(400).json({ error: asked.error });
    const changed = await store.changeTrackerComment({ id: req.params.id, change: asked.value, by: { userId: req.person.id }, ...seen(req) });
    if (changed.refused) return res.status(changed.refused.status).json({ error: changed.refused.error });
    res.json(changed.comment);
  });

  // A comment removed: its author's alone.
  app.delete(`${BASE}/comments/:id`, comments, async (req, res) => {
    const changed = await store.changeTrackerComment({ id: req.params.id, change: { remove: true }, by: { userId: req.person.id }, ...seen(req) });
    if (changed.refused) return res.status(changed.refused.status).json({ error: changed.refused.error });
    res.json(changed.comment);
  });

  // The import of a Tracker export: a whole daily copy or a plan's, its people mapped to
  // this Tracker's, all or nothing; refused while the Tracker holds data,
  // unless it says `replace: true`. Its body is read here, at the larger limit.
  app.post(`${BASE}/import`, needs('tracker.import'), express.json({ limit: LARGE_JSON_LIMIT }), async (req, res) => {
    const done = await importTrackerExport(req.body ?? {}, { store, modules });
    if (done.error) return res.status(400).json({ error: done.error });
    res.status(201).json(done);
  });

  // The agent's key, made here by an admin, never set on the server: a new
  // one revokes the live one and is answered once; only its hash is kept. The
  // panel reads its last 4 characters, who made it and its last use.
  app.post(`${BASE}/agent-key`, keys, async (req, res) => {
    const key = `${TRACKER_KEY_PREFIX}${randomBytes(32).toString('hex')}`;
    const made = await store.makeTrackerAgentKey({ keyHash: hashToken(key), last4: key.slice(-4), by: { userId: req.person.id } });
    res.status(201).json({ key, ...trackerKeyAnswer(made, { [req.person.id]: req.person.name }) });
  });
  app.get(`${BASE}/agent-key`, keys, async (req, res) => {
    const live = await store.getTrackerAgentKey();
    res.json({ key: live ? trackerKeyAnswer(live, { [live.created_by]: live.created_by_name }) : null });
  });
  app.delete(`${BASE}/agent-key`, keys, async (req, res) => {
    if (!(await store.revokeTrackerAgentKey({ userId: req.person.id }))) return res.status(404).json({ error: TRACKER_AGENT_SAYS.noKey });
    res.json({ revoked: true });
  });

  // Each kind's own calls (`/api/tracker/tasks/:id`, …), so a log line names the kind.
  for (const kind of items.kinds) {
    // An item added, by a person: its id is made here.
    app.post(`${BASE}/${kind}`, writes, async (req, res) => {
      const asked = parseTrackerItem(kind, req.body, { creating: true, items });
      if (asked.error) return res.status(400).json({ error: asked.error });
      answerSaved(res, await store.saveTrackerItem({ kind, ...asked.value, by: { userId: req.person.id }, create: true }), 201);
    });

    // An item changed, from the version it was read at (`ifVersion`): a change
    // since is a 409 with the item as it is now. Claiming is `owner` set to
    // yourself, assigning to someone else; accepting a proposal is `proposed: false`.
    // Why (`because`) is kept with the change; a key that changes a task's done
    // check, once it has one, must say it.
    app.patch(`${BASE}/${kind}/:id`, writes, async (req, res) => {
      const who = callerOf(req);
      if (who.error) return res.status(400).json({ error: who.error });
      const version = parseIfVersion(req.body);
      if (version.error) return res.status(400).json({ error: version.error });
      const because = parseBecause(req.body);
      if (because.error) return res.status(400).json({ error: because.error });
      const asked = parseTrackerItem(kind, withoutBecause(req.body), { items });
      if (asked.error) return res.status(400).json({ error: asked.error });
      const why = { reason: because.value };
      answerSaved(res, await store.saveTrackerItem({ kind, id: req.params.id, ...asked.value, ifVersion: version.value, by: who.value.by, why, keyed: req.viaKey === true }));
    });

    // An item removed (kept, with who, when and an optional note), and brought back.
    app.delete(`${BASE}/${kind}/:id`, writes, async (req, res) => {
      const who = callerOf(req);
      if (who.error) return res.status(400).json({ error: who.error });
      const note = parseRemovalNote(req.body);
      if (note.error) return res.status(400).json({ error: note.error });
      answerSaved(res, await store.setTrackerItemRemoved({ kind, id: req.params.id, removed: true, note: note.value, by: who.value.by }));
    });
    app.post(`${BASE}/${kind}/:id/restore`, writes, async (req, res) => {
      const who = callerOf(req);
      if (who.error) return res.status(400).json({ error: who.error });
      answerSaved(res, await store.setTrackerItemRemoved({ kind, id: req.params.id, removed: false, by: who.value.by }));
    });
  }
}
