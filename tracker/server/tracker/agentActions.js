// What the agent may do, once: the handlers both of its ways in share, its
// REST calls (`/api/agent/*`) and its surface (`/api/agent/surface`,
// `surface.js`). Each answers `{ status, value }`, or `{ status, error,
// item? }` (a refusal in words; `item` is the item as it is now for a stale
// version), and each way in says that in its own form. The rules are
// `model.js`'s and `alerts.js`'s; the one item writer is the store's.
import { parseAgentAlert } from '../alerts.js';
import { MODULES } from '../modules.js';
import { itemsOf, kindSays, parseIfVersion, parseTrackerItem, parseTrackerRun, trackerExport } from './model.js';

const ok = (value, status = 200) => ({ status, value });
const no = (status, error, item) => ({ status, error, ...(item ? { item } : {}) });
const saved = (done, status) => (done.refused ? no(done.refused.status, done.refused.error, done.refused.item) : ok(done.item, status));

/**
 * The agent's actions over the Tracker's store (`trackerStore`), the people
 * and project store (`store`) and the alerts (`alerts`, `createAlerts`'s).
 * `now` is the clock; `modules` the Tracker's (what each adds to a run).
 */
export function createAgentActions({ trackerStore, store, alerts, now = () => new Date(), modules = MODULES }) {
  const items = itemsOf(modules);
  const { badKind } = kindSays(items);
  return {
    /** Everything, as the people's read answers it; without engineering's queue for a reading turn of someone who may not read it (`queue: false`). */
    read: async ({ queue = true } = {}) => ok(await trackerStore.getTracker({ queue })),

    /** The project's settings: its name, the client, week 1, holds, the plan's dates and any a module adds. */
    project: async () => ok(await store.getProject()),

    /** The daily copy, in the Tracker's export shape (`trackerExport`). */
    export: async () => ok(trackerExport(await trackerStore.getTracker(), now().toISOString(), modules)),

    /** One run of the agent recorded: what it read and found, a closed week. */
    async run(body) {
      const asked = parseTrackerRun(body, modules);
      if (asked.error) return no(400, asked.error);
      return ok(await trackerStore.addTrackerRun(asked.value), 201);
    },

    /** An item added, by the id it names if it names one; proposed, unless it is extra done work. */
    async add(kind, body) {
      if (!items.kinds.includes(kind)) return no(400, badKind);
      const asked = parseTrackerItem(kind, body, { creating: true, allowId: true, items });
      if (asked.error) return no(400, asked.error);
      return saved(await trackerStore.saveTrackerItem({ kind, ...asked.value, by: { agent: true }, create: true }), 201);
    },

    /** An item changed: only one the agent set, from the version it read. */
    async change(kind, id, body) {
      if (!items.kinds.includes(kind)) return no(400, badKind);
      const version = parseIfVersion(body);
      if (version.error) return no(400, version.error);
      const { ifVersion, ...fields } = body;
      const asked = parseTrackerItem(kind, fields, { items });
      if (asked.error) return no(400, asked.error);
      return saved(await trackerStore.saveTrackerItem({ kind, id, ...asked.value, ifVersion: version.value, by: { agent: true } }));
    },

    /** An alert raised (once by its key, `201`; again, `200` and nothing changes), or resolved. */
    async alert(body) {
      const asked = parseAgentAlert(body, items);
      if (asked.error) return no(400, asked.error);
      const done = await alerts.fromAgent(asked.value);
      if (done.refused) return no(done.refused.status, done.refused.error);
      return ok(done.alert, done.raised ? 201 : 200);
    },
  };
}
