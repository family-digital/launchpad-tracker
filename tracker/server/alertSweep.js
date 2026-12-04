// The alerts at work: the daily sweep (the rules run, what holds raised, what
// no longer holds resolved, then what's unsent sent to the project's Slack
// channel as one message), the agent's own alerts, and the list the page
// reads. The sweep is a function (`sweep`) the tests call; the timer
// (`start`) only calls it, every 5 minutes from ALERT_HOUR (UTC) on, and the
// store makes sure one pod sweeps once a day.
import { alertAnswer, alertHref, alertsThatHold, alertsWithout, dayOf, slackMessage, sweepDue, ALERT_SAYS } from './alerts.js';
import { log } from './log.js';
import { MODULES } from './modules.js';
import { postToSlack } from './slack.js';

/** How often the timer looks whether today's sweep is due. */
export const SWEEP_CHECK_MS = 5 * 60 * 1000;

/**
 * The alerts, over their store (`alertStore`), the people and project store
 * (`store`) and the Tracker's (`trackerStore`). `config` is `readConfig`'s
 * (its `appUrl` and `alerts`); `slack` posts a message (`postToSlack`, or the
 * tests' own); `now` the clock; `modules` the Tracker's (the rules a module adds, and its alerts' words and links).
 */
export function createAlerts({ config, alertStore, store, trackerStore, slack = postToSlack, now = () => new Date(), modules = MODULES }) {
  const { hour, slackWebhookUrl } = config.alerts;

  /**
   * Every open alert not yet sent, as one message to the project's channel; nothing without one.
   * **None about engineering's queue** (a client does not see the engineering
   * queue): the channel may be one the client reads. Those stay unsent, on the team's page, and go
   * with the next message once their item leaves the queue.
   */
  async function sendUnsent() {
    if (!slackWebhookUrl) return { sent: 0 };
    const { name } = await store.getProject();
    const hidden = await trackerStore.hiddenQueue();
    const done = await alertStore.sendUnsent((rows) => slack(slackWebhookUrl, slackMessage({ alerts: rows.map(alertAnswer), appUrl: config.appUrl, projectName: `${name} Tracker`, modules })), { except: hidden });
    if (done.error) log.warn('alerts not sent', { count: done.failed, error: done.error });
    return done;
  }

  /** Today's sweep (`at`'s UTC day), unless it has run: the rules, then the sending. */
  async function sweep(at = now()) {
    const day = dayOf(at);
    const ran = await alertStore.runSweep({
      day,
      holding: async () => alertsThatHold({ tracker: await trackerStore.getTracker(), project: await store.getProject(), today: day, modules }),
    });
    if (ran.skipped) return ran;
    const sent = await sendUnsent();
    log.info('alerts swept', { day, ...ran, ...sent });
    return { ...ran, ...sent };
  }

  /**
   * The agent's alert (`parseAgentAlert`'s value): raised once by its key, its
   * item checked and linked, and sent at once with anything unsent; or the
   * open one with that key resolved. `{ alert, raised }`, or `{ refused: { status, error } }`.
   */
  async function fromAgent({ key, words, itemKind, itemId, resolved }) {
    if (resolved) {
      const row = await alertStore.resolveAgentAlert(key);
      return row ? { alert: alertAnswer(row), raised: false } : { refused: { status: 404, error: ALERT_SAYS.noAlert } };
    }
    let href = '/';
    if (itemKind) {
      const item = await trackerStore.getTrackerItem(itemKind, itemId);
      if (!item) return { refused: { status: 404, error: ALERT_SAYS.noItem } };
      href = alertHref(itemKind, item, modules);
    }
    const { row, raised } = await alertStore.raiseAgentAlert({ key, words, itemKind, itemId, href });
    if (!raised) return { alert: alertAnswer(row), raised };
    await sendUnsent();
    return { alert: alertAnswer(await alertStore.alertByKey(key)), raised };
  }

  /**
   * What the page shows: open alerts and those resolved in the last week, when the rules last ran,
   * and whether Slack hears them. `queue: false` (a caller without `queue.read`) leaves out those
   * about engineering's queue.
   */
  async function list({ queue = true } = {}) {
    const { rows, sweptAt } = await alertStore.listAlerts();
    const alerts = rows.map(alertAnswer);
    return { alerts: queue ? alerts : alertsWithout(alerts, await trackerStore.hiddenQueue()), sweptAt: sweptAt ? new Date(sweptAt).toISOString() : null, slack: Boolean(slackWebhookUrl) };
  }

  let timer = null;
  /** The timer: a look now, then every `SWEEP_CHECK_MS`; a sweep that fails is logged and tried at the next look. */
  function start() {
    const look = async () => {
      if (!sweepDue(now(), hour)) return;
      try {
        await sweep();
      } catch (err) {
        log.error('alert sweep failed', { err });
      }
    };
    look();
    timer = setInterval(look, SWEEP_CHECK_MS);
    timer.unref();
  }
  const stop = () => clearInterval(timer);

  return { sweep, sendUnsent, fromAgent, list, start, stop };
}
