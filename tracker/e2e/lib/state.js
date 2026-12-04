// Where the run's Trackers answer, and where `serve.js` leaves what the tests need of each.
// A run on another port (E2E_PORT) has its own databases and state, so two runs go side by side.
// The company's Tracker (TRACKER_MODE=company) answers on the port after the project's.
export const E2E_PORT = Number(process.env.E2E_PORT || 4310);
export const COMPANY_PORT = E2E_PORT + 1;
export const stateOf = (port) => new URL(`../.state/run-${port}.json`, import.meta.url);
export const STATE = stateOf(E2E_PORT);
