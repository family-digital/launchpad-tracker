// The alerts as people read them (docs/API.md, "Alerts"): what is open, what
// was resolved in the last week, when the rules last ran, and whether the
// project's Slack channel hears them. Raising them is the daily sweep's and the
// agent's (`/api/agent/alerts`), never a person's call. A caller without
// `queue.read` reads none about engineering's queue.
import { may } from './people.js';

/** The call, on `app`. `alerts` is `createAlerts`'s; `needs(ability)` the gate; `config` the settings (who is staff). */
export function mountAlerts(app, { alerts, needs, config }) {
  app.get('/api/alerts', needs('tracker.read'), async (req, res) => {
    res.json(await alerts.list({ queue: may(req.person, 'queue.read', config) }));
  });
}
