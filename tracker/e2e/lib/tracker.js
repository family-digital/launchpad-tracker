// What every browser flow stands on: people signed in through the host's own
// link (as a host app sends them), data made through the calls (the screens
// are used only for what a flow tests), the Tracker emptied between flows,
// and a screenshot at each step that axe checks against WCAG 2.1 A and AA.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import pg from 'pg';

import { readPrivateKey, signInLink } from '../../host/sign-in-link.mjs';
import { flowModules } from './modules.js';
import { COMPANY_PORT, E2E_PORT, stateOf } from './state.js';

/** The run's Trackers: the project's (the default) and the company's. */
const PORTS = { project: E2E_PORT, company: COMPANY_PORT };
/** What serve.js left for a Tracker: its address, database and the host's private key. */
export const state = (server = 'project') => JSON.parse(readFileSync(stateOf(PORTS[server]), 'utf8'));

/**
 * A link the host app would make for this person (`email` when the host vouches for one), to the project's Tracker
 * or the company's, signed with the host's Ed25519 key or, `key: 'next'`, its ML-DSA-65 one (HOST_PUBLIC_KEY_NEXT).
 */
export function hostLink({ name, role, email, sub = `host-${randomBytes(4).toString('hex')}`, next, server = 'project', key = 'host' }) {
  const { appUrl, privateKey, privateKeyNext } = state(server);
  return signInLink({ appUrl, privateKey: readPrivateKey(key === 'next' ? privateKeyNext : privateKey), sub, name, role, email, next });
}

const errors = new WeakMap();

/**
 * A page whose console errors and uncaught errors are kept, so `shot` can say
 * there were none: a CSP violation (no inline style or script is allowed) is
 * one. A refused call the flow makes on purpose is the flow's to expect, so a
 * failed resource load with a 4xx status is left out.
 */
export function watched(page) {
  const seen = [];
  errors.set(page, seen);
  page.on('pageerror', (err) => seen.push(`page error: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/the server responded with a status of 4\d\d/.test(msg.text())) seen.push(`console: ${msg.text()}`);
  });
  return page;
}

/** A page of its own in a new browser context (on the company's Tracker, its address the base), watched, signed in to no one. */
export async function freshPage(browser, server = 'project') {
  const context = await browser.newContext(server === 'project' ? {} : { baseURL: state(server).appUrl });
  return watched(await context.newPage());
}

/** A browser of its own, signed in as `name` with `role` (and `email`) through the host's link: `{ page, person }`. */
export async function signedIn(browser, { name, role, email, next = '/', server = 'project' }) {
  const page = await freshPage(browser, server);
  await page.goto(hostLink({ name, role, email, next, server }));
  const me = await (await page.request.get('/api/me')).json();
  expect(me.person?.name, `${name} is signed in`).toBe(name);
  return { page, person: me.person };
}

/** A call as the page's person, from the Tracker's own pages; its answer's body. */
export async function call(page, method, path, json, status = method === 'POST' && !path.endsWith('/restore') ? 201 : 200) {
  const origin = page.url().startsWith('http') ? new URL(page.url()).origin : state().appUrl;
  const res = await page.request.fetch(path, { method, data: json, headers: { Origin: origin } });
  const body = await res.json();
  expect(res.status(), `${method} ${path}: ${JSON.stringify(body)}`).toBe(status);
  return body;
}

/** Everything a flow made, gone, so the next starts from an empty Tracker and project: the modules' tables too (`tables`). */
export async function resetTracker(server = 'project') {
  const client = new pg.Client(state(server).databaseUrl);
  await client.connect();
  try {
    const own = (await flowModules()).flatMap((m) => m.tables ?? []);
    await client.query(`TRUNCATE ${['tracker_comments', 'tracker_runs', 'tracker_tasks', 'tracker_dates', ...own, 'tracker_goals', 'tracker_agent_keys', 'sessions', 'sign_in_tokens', 'people', 'project', 'alerts', 'alert_sweeps'].join(', ')} CASCADE;
      INSERT INTO project (id) VALUES (true)`);
  } finally {
    await client.end();
  }
}

/** A day `offset` days from today, `YYYY-MM-DD`. */
export const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** The Monday of this week, `YYYY-MM-DD`. */
export const thisMonday = () => {
  const now = new Date();
  return day(-((now.getUTCDay() + 6) % 7));
};

/** A screenshot in the report, and axe's check of the same screen: no WCAG 2.1 A or AA violation, and no error in the console so far. */
export async function shot(page, name) {
  expect(errors.get(page) ?? [], `${name}: no console or page errors`).toEqual([]);
  // Colours mid-transition (a button just let go) are no one's to read: measure the screen once it has settled.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await test.info().attach(name, { body: await page.screenshot({ fullPage: false }), contentType: 'image/png' });
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const said = violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.html.slice(0, 160)} (${(n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 200)})`).join(' | ')}`);
  expect(said, `${name}: WCAG 2.1 A and AA`).toEqual([]);
}

/** The run's stand-ins (E2E_STANDINS=1): Google's address and the mailbox's, or null when the run has none. */
export const standIns = () => {
  const { google, mailbox } = state();
  return google && mailbox ? { google, mailbox } : null;
};

/** The first mail to `to` whose subject `subject` matches, waited for: `{ subject, text, to, … }`. */
export async function mailTo(to, subject = /./) {
  const { mailbox } = standIns();
  let found = null;
  await expect.poll(async () => {
    const messages = await (await fetch(mailbox)).json();
    found = messages.filter((m) => m.to.includes(to) && subject.test(m.subject)).at(-1) ?? null;
    return Boolean(found);
  }, { message: `a mail to ${to}`, timeout: 15_000 }).toBe(true);
  return found;
}

/** The emailed link in a mail, as a path on the Tracker (`/sign-in/email?token=…`). */
export function linkIn(mail) {
  const url = new URL(/https?:\/\/\S+\/sign-in\/email\?token=[0-9a-f]{64}/.exec(mail.text)[0]);
  return `${url.pathname}${url.search}`;
}

/** Every emailed link made a while ago, so a flow can ask for another at once (they go out at most once a minute). */
export async function ageEmailLinks() {
  const client = new pg.Client(state().databaseUrl);
  await client.connect();
  try {
    await client.query("UPDATE email_links SET created_at = now() - interval '2 minutes'");
  } finally {
    await client.end();
  }
}

/** A password set as whoever runs the Tracker sets one: scripts/set-password.js on the run's database, the password on stdin. */
export function setPassword({ email, name, role, password }) {
  const script = new URL('../../scripts/set-password.js', import.meta.url).pathname;
  const run = spawnSync(process.execPath, [script, '--email', email, '--name', name, '--role', role], { input: password, encoding: 'utf8', env: { ...process.env, DATABASE_URL: state().databaseUrl } });
  expect(run.status, run.stderr).toBe(0);
}
