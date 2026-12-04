// The done state of a Tracker anyone can run for any project: a plain install (serve.js: nothing set but its
// database, its address and its port) starts and is healthy; its first admin and a session's key come from its own
// scripts; it takes a template's plan by the command line's `push` (the blank template and the post-quantum one,
// copies of the templates in e2e/fixtures/templates/), each goal made, each task in its goal, each task's `url`
// (relative to its template's folder) its link, read against the folder `push --base-url` is given; it shows the published Tracker's four tabs (Overall, Current week, Scope, Engineering) and no
// other; it calls things what the project calls them; its header and its MCP tools are its own
// and no other; and no page a stranger opens shows anything of ours, by the leak check over each page's text and markup
// (tools/leak_check.py, the repository's own, with the private terms of the hash files LEAK_TERMS names: it has none
// of its own).
// Each check is a test of its own, so a run lists every one that fails. Run with `npm run test:done-state`.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { PLAIN_STATE } from './state.js';

const TRACKER = new URL('../../', import.meta.url);
const REPO = new URL('../', TRACKER);
const LEAK_CHECK = process.env.LEAK_CHECK || new URL('tools/leak_check.py', REPO).pathname;
// A stricter leak check, where LEAK_STRICT names one (every spelling of a term, and terms the published list lacks).
const LEAK_STRICT = process.env.LEAK_STRICT;
// The program that lists the files a copy publishes, where EXPORT_LIST names one (`list`, and `imports --strict`).
const EXPORT_LIST = process.env.EXPORT_LIST;
const CLI = new URL('src/', REPO).pathname;
const TEMPLATES = {
  blank: new URL('../fixtures/templates/_blank/plan.json', import.meta.url).pathname,
  pqc: new URL('../fixtures/templates/pqc-migration/plan.json', import.meta.url).pathname,
};
/** Where each template's folder is published, as whoever runs `push` gives it (`--base-url`): its links are relative to it. */
const FOLDERS = {
  [TEMPLATES.blank]: 'https://templates.example.com/_blank/',
  [TEMPLATES.pqc]: 'https://templates.example.com/pqc-migration/',
};
const ADMIN = { email: 'admin@example.com', name: 'Avery Admin', password: 'a plain install’s first passphrase' };

const state = () => JSON.parse(readFileSync(PLAIN_STATE, 'utf8'));
/** A script of the plain install's own copy (`serve.js`), as whoever runs it runs one. */
const scriptOf = (name) => join(state().tracker, 'scripts', name);
/**
 * The session's key, once a check made it, kept beside the state: a check that fails ends its worker, and the next
 * check runs in a new one.
 */
const KEY_FILE = new URL(PLAIN_STATE.href.replace(/\.json$/, '-key.txt'));
const sessionKey = () => (existsSync(KEY_FILE) ? readFileSync(KEY_FILE, 'utf8').trim() : '');

test.describe.configure({ mode: 'default' });

/** The first admin, made as whoever runs a Tracker makes one: scripts/set-password.js, the password on stdin. */
function makeAdmin() {
  const script = scriptOf('set-password.js');
  return spawnSync(process.execPath, [script, '--email', ADMIN.email, '--name', ADMIN.name, '--role', 'admin'], {
    input: ADMIN.password,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, DATABASE_URL: state().databaseUrl },
  });
}

/** A page signed in as the first admin through the signed-out page's password form. */
async function adminPage(browser) {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  const form = page.locator('form', { hasText: 'Have a password here' });
  await form.getByLabel('Email').fill(ADMIN.email);
  await form.getByLabel('Password').fill(ADMIN.password);
  await form.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('tablist', { name: 'The Tracker' })).toBeVisible();
  return page;
}

/** The command line's `push`, as a session runs it: standard-library Python, the Tracker's address and the key, and the template's folder. */
function push(file) {
  return spawnSync('python3', ['-c', 'import sys; from launchpad_tracker.tracker import main; sys.exit(main(sys.argv[1:]))', 'push', file, '--base-url', FOLDERS[file]], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, PYTHONPATH: CLI, TRACKER_URL: state().appUrl, TRACKER_KEY: sessionKey() },
  });
}

/** The Tracker as the admin reads it. */
async function trackerOf(page) {
  const res = await page.request.get('/api/tracker');
  expect(res.status()).toBe(200);
  return res.json();
}

/** What a template's plan says should be in the Tracker after `push`: its goals, and each item's goal and link (read against its folder). */
function expected(file) {
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  const items = plan.items.filter((i) => i.status !== 'dropped');
  return {
    goals: (plan.goals ?? []).map((g) => g.name),
    items: items.map((i) => ({ id: i.id, goal: String(i.plan_items?.[0] ?? '').split(' / ')[0] || null, url: i.url ? new URL(i.url, FOLDERS[file]).href : null })),
  };
}

/** Each way a pushed template differs from its plan, in words: none when it holds. */
function differences(tracker, file) {
  const want = expected(file);
  const goals = tracker.goals.filter((g) => !g.removed);
  const goalId = new Map(goals.map((g) => [g.name, g.id]));
  const tasks = tracker.tasks.filter((t) => !t.removed);
  const taskOf = (id) => tasks.find((t) => t.queue?.id === id) ?? tasks.find((t) => t.title.startsWith(`${id}:`));
  const said = [];
  const missingGoals = want.goals.filter((name) => goals.filter((g) => g.name === name).length !== 1);
  if (missingGoals.length) said.push(`goals not made once each: ${missingGoals.join('; ')}`);
  const missingTasks = want.items.filter((i) => !taskOf(i.id)).map((i) => i.id);
  if (missingTasks.length) said.push(`items with no task: ${missingTasks.join(', ')}`);
  const outOfGoal = want.items.filter((i) => i.goal && taskOf(i.id) && taskOf(i.id).goal !== goalId.get(i.goal));
  if (outOfGoal.length) said.push(`${outOfGoal.length} of ${want.items.length} tasks not in the goal their plan_items name (${outOfGoal.slice(0, 3).map((i) => i.id).join(', ')}…)`);
  const noLink = want.items.filter((i) => i.url && taskOf(i.id) && taskOf(i.id).url !== i.url);
  if (noLink.length) said.push(`${noLink.length} of ${want.items.filter((i) => i.url).length} tasks without their url as the task's link (${noLink.slice(0, 3).map((i) => i.id).join(', ')}…)`);
  return said;
}

/**
 * The leak check over files of text, and the strict one where it is: what they found, one line for each page, rule and thing found, with how many
 * lines of the page hold it (`tab-0-overall.markup.html: private term: … (12 lines)`); [] for nothing.
 */
function leakCheck(dir) {
  expect(existsSync(LEAK_CHECK), `the leak check is at ${LEAK_CHECK} (or LEAK_CHECK names it)`).toBe(true);
  const run = spawnSync('python3', [LEAK_CHECK, dir], { encoding: 'utf8' });
  expect([0, 1], `the leak check ran: ${run.stderr}`).toContain(run.status);
  let out = run.stdout;
  if (LEAK_STRICT) {
    expect(existsSync(LEAK_STRICT), `the strict leak check LEAK_STRICT names is at ${LEAK_STRICT}`).toBe(true);
    const strict = spawnSync('python3', [LEAK_STRICT, dir], { encoding: 'utf8' });
    expect([0, 1], `the strict leak check ran: ${strict.stderr}`).toContain(strict.status);
    out += `\n${strict.stdout}`;
  }
  const counts = new Map();
  for (const line of out.split('\n')) {
    const found = /^(.*):\d+: ([a-z ]+): (.*)$/.exec(line);
    if (!found) continue;
    const said = `${found[1].replace(`${dir}/`, '')}: ${found[2]}: ${found[3]}`;
    counts.set(said, (counts.get(said) ?? 0) + 1);
  }
  return [...counts].map(([said, n]) => `${said} (${n} line${n === 1 ? '' : 's'})`).sort();
}

/** A page's words and its markup, kept to be checked: its title and text, and its HTML (classes, links, styles). */
async function keep(page, dir, name) {
  await page.waitForLoadState('networkidle');
  const { text, markup } = await page.evaluate(() => ({ text: `${document.title}\n${document.body.innerText}`, markup: document.documentElement.outerHTML }));
  writeFileSync(join(dir, `${name}.text.txt`), text);
  writeFileSync(join(dir, `${name}.markup.html`), markup.replaceAll('><', '>\n<'));
}

test('starts with nothing set but its database, its address and its port', async () => {
  const { refused, filledIn } = state();
  expect(refused, `it was refused for these, and started only with ${filledIn.join(', ') || 'nothing'} filled in`).toEqual([]);
});

test('answers its health check', async ({ request }) => {
  const res = await request.get('/healthz');
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

test('imports and reads nothing that stays out of the export', async () => {
  test.skip(!EXPORT_LIST, 'no export list (EXPORT_LIST): every file is published');
  expect(existsSync(EXPORT_LIST), `the export list EXPORT_LIST names is at ${EXPORT_LIST}`).toBe(true);
  const run = spawnSync('python3', [EXPORT_LIST, 'imports', '--strict'], { encoding: 'utf8' });
  expect(run.status, run.stdout).toBe(0);
});

test('makes its first admin with a script, and they sign in with the password on the page', async ({ browser }) => {
  const run = makeAdmin();
  expect(run.status, run.stderr).toBe(0);
  const page = await adminPage(browser);
  await expect(page.getByRole('banner').getByRole('button', { name: 'Project settings', exact: true })).toBeVisible();
});

test('makes a session’s key with a script', async () => {
  const script = scriptOf('session-key.js');
  const run = spawnSync(process.execPath, [script, '--name', 'Plan session'], { encoding: 'utf8', input: '', env: { PATH: process.env.PATH, DATABASE_URL: state().databaseUrl } });
  expect(run.status, run.stderr).toBe(0);
  const key = /The key, shown this once: (\S+)/.exec(run.stdout)?.[1] ?? '';
  expect(key, run.stdout).toBeTruthy();
  writeFileSync(KEY_FILE, key);
});

for (const [name, file] of Object.entries(TEMPLATES)) {
  test(`takes the ${name} template by push: each goal made, each task in its goal, each url its link`, async ({ browser }) => {
    const run = push(file);
    expect(run.status, `push: ${run.stderr}`).toBe(0);
    const page = await adminPage(browser);
    expect(differences(await trackerOf(page), file)).toEqual([]);
  });
}

test('pushing a template again makes nothing twice', async ({ browser }) => {
  const page = await adminPage(browser);
  const before = await trackerOf(page);
  for (const file of Object.values(TEMPLATES)) {
    const run = push(file);
    expect(run.status, `push: ${run.stderr}`).toBe(0);
  }
  const after = await trackerOf(page);
  const live = (t) => ({ goals: t.goals.filter((g) => !g.removed).length, tasks: t.tasks.filter((x) => !x.removed).length });
  expect(live(after)).toEqual(live(before));
});

test('shows a task’s url as its link on the page', async ({ browser }) => {
  const { items } = expected(TEMPLATES.pqc);
  const linked = items.find((i) => i.url);
  const page = await adminPage(browser);
  const task = (await trackerOf(page)).tasks.find((t) => t.queue?.id === linked.id);
  expect(task, `${linked.id} is a task`).toBeTruthy();
  await page.goto(`/?task=${encodeURIComponent(task.id)}`);
  await expect(page.locator(`a[href="${linked.url}"]`).first()).toBeVisible();
});

test('shows nothing of ours on any page a stranger opens', async ({ browser }) => {
  const dir = mkdtempSync(join(tmpdir(), 'tracker-done-state-'));
  const signedOut = await (await browser.newContext()).newPage();
  await signedOut.goto('/');
  await keep(signedOut, dir, 'signed-out');

  const page = await adminPage(browser);
  const tabs = page.getByRole('tablist', { name: 'The Tracker' }).getByRole('tab');
  const names = await tabs.allInnerTexts();
  for (const [i, tab] of names.entries()) {
    await tabs.nth(i).click();
    await keep(page, dir, `tab-${i}-${tab.trim().split(/\s+/)[0].toLowerCase()}`);
  }
  for (const dialog of ['Claude Code', 'People', 'Project settings']) {
    const button = page.getByRole('banner').getByRole('button', { name: dialog, exact: true });
    if (!(await button.count())) continue;
    await button.click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await keep(page, dir, `dialog-${dialog.toLowerCase().replaceAll(' ', '-')}`);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect(leakCheck(dir)).toEqual([]);
});

test('shows the four tabs of the published Tracker and no other: Overall, Current week, Scope, Engineering', async ({ browser }) => {
  const page = await adminPage(browser);
  const tablist = page.getByRole('tablist', { name: 'The Tracker' });
  // A tab's own label, without a count beside it; the week's number left out (it moves with the plan's dates).
  const names = await tablist.getByRole('tab').evaluateAll((tabs) => tabs.map((t) => t.firstChild?.textContent?.trim() ?? ''));
  expect(names.map((n) => n.replace(/^Current week – \d+$/, 'Current week').replace(/^This week$/, 'Current week'))).toEqual(['Overall', 'Current week', 'Scope', 'Engineering']);
});

test('its pages’ code holds nothing of ours: the copy’s pages built again, unminified, every script and stylesheet', async () => {
  // The page's own build is minified, its names a minifier's (two letters any list of ours may hold); built again from the
  // copy's sources with nothing of this machine's environment, unminified, each name is its source's and each word in it.
  const dir = mkdtempSync(join(tmpdir(), 'tracker-done-state-code-'));
  const out = join(dir, 'web');
  const vite = join(state().tracker, 'node_modules/vite/bin/vite.js');
  const run = spawnSync(process.execPath, [vite, 'build', '--config', 'web/vite.config.ts', '--minify', 'false', '--outDir', out, '--emptyOutDir', '--logLevel', 'warn'], { cwd: state().tracker, encoding: 'utf8', env: { PATH: process.env.PATH } });
  expect(run.status, run.stderr).toBe(0);
  const assets = readdirSync(join(out, 'assets')).filter((file) => /\.(js|css)$/.test(file));
  expect(assets.length, 'the pages have their code').toBeGreaterThan(0);
  for (const file of assets) writeFileSync(join(dir, `${file}.txt`), readFileSync(join(out, 'assets', file), 'utf8'));
  rmSync(out, { recursive: true });
  expect(leakCheck(dir)).toEqual([]);
});

test('Engineering before any collector: says it has no data yet, quietly, and a batch is refused until the Tracker names its project', async ({ browser, request }) => {
  const page = await adminPage(browser);
  await page.getByRole('tablist', { name: 'The Tracker' }).getByRole('tab', { name: 'Engineering' }).click();
  await expect(page).toHaveURL(/\/engineering$/);
  const none = page.locator('[data-lt-eng-section="no-data"]');
  await expect(none.getByRole('heading', { name: 'No engineering data yet; the collector hasn’t sent any' })).toBeVisible();
  const pill = page.locator('[data-lt-eng-data-open]');
  await expect(pill).toHaveText('Data: none yet');
  await expect(pill).toHaveAttribute('data-lt-tone', 'mute');
  await pill.click();
  await expect(page.locator('[data-lt-eng-data-panel] [data-lt-eng-data-says]')).toHaveText('Nothing has been collected yet: the collector hasn’t sent a batch.');
  // The collector's key, made with the copy's script; its batch (docs/API.md, "Engineering") answered in words.
  const run = spawnSync(process.execPath, [scriptOf('collector-key.js'), '--name', 'collector'], { encoding: 'utf8', input: '', env: { PATH: process.env.PATH, DATABASE_URL: state().databaseUrl } });
  expect(run.status, run.stderr).toBe(0);
  const key = /(pmc_[0-9a-f]{64})/.exec(run.stdout)?.[1] ?? '';
  expect(key, run.stdout).toBeTruthy();
  const res = await request.post('/api/eng/batch', { headers: { Authorization: `Bearer ${key}` }, data: { table: 'eng_projects', project: 'example', from: '2026-01-01', to: '2026-01-01', rows: [] } });
  expect(res.status()).toBe(409);
  expect(await res.json()).toEqual({ error: 'This Tracker takes no engineering batches: it names no project (ENG_PROJECT).' });
});

test('calls things what the project calls them: its words set, no tab or heading says client', async ({ browser }) => {
  const page = await adminPage(browser);
  const origin = new URL(state().appUrl).origin;
  const project = await (await page.request.get('/api/project')).json();
  const words = { client: 'guest' };
  const res = await page.request.put('/api/project', { data: { name: project.name, ifVersion: project.version, words }, headers: { Origin: origin } });
  expect(res.status(), `the project's words are a setting: ${await res.text()}`).toBe(200);
  await page.reload();
  const said = [];
  // People names the client's role in the project's word, once its settings have come: waited for, as a person sees it.
  await page.getByRole('banner').getByRole('button', { name: 'People', exact: true }).click();
  const people = page.getByRole('dialog', { name: 'People' });
  const role = people.getByRole('button', { name: /^Role: / });
  await expect(role, 'People names a client in the project’s word').toHaveText(/^Guest\b/);
  // Every role it offers, from its open list (a pop-over of radios).
  await role.click();
  const choices = page.getByRole('dialog', { name: 'Role' }).getByRole('radio');
  await expect(choices.first()).toBeVisible();
  const roles = await choices.allInnerTexts();
  expect(roles.length, `People offers its roles: ${roles.join(', ')}`).toBeGreaterThan(1);
  said.push(...roles.filter((r) => /\bclients?\b/i.test(r)).map((r) => `People: ${r}`));
  await page.keyboard.press('Escape');
  await expect(choices).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(people).toHaveCount(0);
  const tablist = page.getByRole('tablist', { name: 'The Tracker' });
  const tabs = (await tablist.getByRole('tab').allInnerTexts()).map((t) => t.trim());
  const items = await trackerOf(page);
  const theirs = new Set([...items.goals.map((g) => g.name), ...items.tasks.map((t) => t.title)]);
  for (const [i] of tabs.entries()) {
    await tablist.getByRole('tab').nth(i).click();
    await page.waitForLoadState('networkidle');
    const headings = (await page.getByRole('heading').allInnerTexts()).map((h) => h.trim()).filter((h) => !theirs.has(h));
    said.push(...[tabs[i], ...headings].filter((h) => /\bclients?\b/i.test(h)).map((h) => `${tabs[i]}: ${h}`));
  }
  expect(said).toEqual([]);
});

test('offers its own presses in its header and its own MCP tools, and no other', async ({ browser }) => {
  const page = await adminPage(browser);
  await expect(page.getByRole('tab').first()).toBeVisible();
  const presses = await page.getByRole('banner').getByRole('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim()));
  expect(presses).toEqual(['Password', 'Sign out', 'Dark theme for the Tracker', 'Claude Code', 'People', 'Project settings', '+ Add']);
  const mcp = await page.request.post('/mcp', {
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    headers: { Authorization: `Bearer ${sessionKey()}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
  });
  expect(mcp.status()).toBe(200);
  const tools = (await mcp.json()).result?.tools?.map((t) => t.name) ?? [];
  expect(tools, 'a session’s key: what it may do, and nothing a module adds').toEqual([
    'tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item', 'tracker_comment', 'tracker_add_task', 'tracker_change',
    'tracker_my_tasks', 'tracker_next_task', 'tracker_take_task', 'tracker_finish_task', 'tracker_task_status',
  ]);
});
