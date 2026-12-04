// Where the plain install answers, and where `serve.js` leaves what the done-state checks need of it: its address,
// its database, the copy it runs from (`tracker`, whose scripts the checks run), and what its settings were refused for. On a port of its own (PLAIN_PORT), beside the other flows.
export const PLAIN_PORT = Number(process.env.PLAIN_PORT || 4320);
export const PLAIN_STATE = new URL(`../.state/plain-${PLAIN_PORT}.json`, import.meta.url);
