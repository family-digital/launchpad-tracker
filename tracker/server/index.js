// Starts the Tracker: its settings read (refused, every problem named, when
// one is missing), the database waited for and migrated, then served. Ends
// cleanly on SIGTERM, so a rolling deploy drops no request. Served over plain HTTP, TLS or both (server/tls.js).
import { createAlertStore } from './alertStore.js';
import { createAlerts } from './alertSweep.js';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { createDb, waitForDb } from './db.js';
import { log } from './log.js';
import { startModules } from './modules.js';
import { createStore } from './store.js';
import { serveTls } from './tls.js';
import { createTrackerStore } from './tracker/store.js';

const read = readConfig();
if (read.errors) {
  for (const error of read.errors) log.error('setting missing', { setting: error });
  process.exit(1);
}
const config = read.value;
const db = createDb(config);
await waitForDb(db);
await db.migrate();

const store = createStore(db);
const trackerStore = createTrackerStore(db);
// What isn't right: swept each day from ALERT_HOUR, one pod at a time, and sent to the project's Slack channel.
const alerts = createAlerts({ config, alertStore: createAlertStore(db), store, trackerStore });
alerts.start();

// The modules this Tracker has (server/modules.js), each started once from its own settings.
const own = await startModules({ config, db });

const app = createApp({ config, db, store, trackerStore, alerts, own });
// Plain HTTP on PORT unless PLAIN_HTTP=no, and TLS on TLS_PORT when its files are set (server/tls.js): both while a
// proxy moves to TLS, then TLS alone.
const servers = [];
if (config.plainHttp) servers.push(app.listen(config.port, () => log.info('listening', { port: config.port, appUrl: config.appUrl })));
if (config.tls) {
  const { port } = config.tls;
  servers.push(serveTls(app, config.tls, () => log.info('listening over TLS', { port, appUrl: config.appUrl })).server);
}

const stop = (signal) => {
  log.info('stopping', { signal });
  alerts.stop();
  Promise.all(servers.map((server) => new Promise((done) => server.close(done)))).then(() => db.close().finally(() => process.exit(0)));
  // A connection held open past this doesn't hold the pod.
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
