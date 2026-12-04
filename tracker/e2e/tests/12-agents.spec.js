// Flow 12: agents, in People (docs/API.md, "Agents"). An admin adds an agent with a name and what it may do, in
// plain words; its key is shown once, with the MCP endpoint, the header and a curl, and never again. The key reaches
// the Tracker's own MCP endpoint with its scope's tools. The admin changes what it may do, gives it a task from the
// owner picker (it works the plan), and removes it: its key stops. An agent that reads what a client sees (a channel
// answerer's key) is offered the read tools alone and reads no item of engineering's queue. On the desktop in light and dark, and on a phone
// (the phone projects) in light and dark, nothing wider than the screen. The company's Tracker offers no agents.
// Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { call, day, resetTracker, shot, signedIn, state } from '../lib/tracker.js';

const T = '/api/tracker';
const ADMIN = { name: 'Ada Admin', role: 'admin', email: 'ada@ours.example' };
const isPhone = (page) => page.viewportSize().width < 640;

/** People, from the header (under Menu on a phone). */
async function openPeople(page) {
  if (isPhone(page)) {
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    await page.locator('[data-lt-menu]').getByRole('button', { name: 'People', exact: true }).click();
  } else {
    await page.getByRole('banner').getByRole('button', { name: 'People', exact: true }).click();
  }
  const people = page.getByRole('dialog', { name: 'People' });
  await expect(people.locator('[data-lt-agents]')).toBeVisible();
  return people;
}

/** Nothing wider than the screen on a phone: the page and any dialog open. */
async function fits(page, what) {
  if (!isPhone(page)) return;
  const over = await page.evaluate(() => {
    const said = [];
    if (document.documentElement.scrollWidth > window.innerWidth) said.push(`the page is ${document.documentElement.scrollWidth}px`);
    for (const el of document.querySelectorAll('[data-lt-backdrop], [role=dialog][aria-modal]')) if (el.scrollWidth > el.clientWidth + 1) said.push(`a dialog is ${el.scrollWidth}px in ${el.clientWidth}px`);
    return said;
  });
  expect(over, `${what}: nothing wider than the screen`).toEqual([]);
}

/** The MCP endpoint's tools for `key`, as an agent's program lists them; or the refusal's status. */
async function mcpTools(key) {
  const res = await fetch(`${state().appUrl}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  return res.status === 200 ? (await res.json()).result.tools.map((t) => t.name) : res.status;
}

test('an admin adds an agent and sees its key once, changes what it may do, gives it a task, and removes it', async ({ browser }) => {
  test.setTimeout(120_000);
  await resetTracker();
  const { page } = await signedIn(browser, ADMIN);
  const goal = await call(page, 'POST', `${T}/goals`, { name: 'Release', color: 3, from: day(-7), to: day(14) });
  const task = await call(page, 'POST', `${T}/tasks`, { title: 'Publish the release notes', goal: goal.id, start: day(-1), end: day(3), doneCheck: 'the notes are on the site' });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tracker', level: 1 })).toBeVisible({ timeout: 30_000 });

  // Add one: a name, and what it may do, said in plain words as it is chosen.
  let people = await openPeople(page);
  const agents = people.locator('[data-lt-agents]');
  await expect(agents.getByRole('heading', { name: 'Agents' })).toBeVisible();
  await expect(agents).toContainText('No agents yet.');
  await expect(agents.locator('[data-lt-scope-says]')).toHaveText('Read: reads the plan, its tasks, comments and alerts. Changes nothing.');
  await agents.getByRole('button', { name: 'Add an agent', exact: true }).click();
  await expect(agents.getByRole('alert')).toHaveText('Give the agent a name: what it is, say “Release bot”.');
  await agents.getByLabel('Agent’s name').fill('Release bot');
  await expect(agents.getByRole('alert')).toHaveCount(0);
  await agents.getByRole('button', { name: 'What it may do: Read' }).click();
  await page.getByRole('radio', { name: 'Work the plan' }).click();
  // What a module adds to the work scope ends its line (web/src/lib/agents.ts, `scopeWordsOf`).
  await expect(agents.locator('[data-lt-scope-says]')).toHaveText(/^Work the plan: also adds and changes tasks, can be given a task, (and takes and finishes tasks|takes and finishes tasks, .+)\.$/);
  await agents.getByRole('button', { name: 'Add an agent', exact: true }).click();

  // Its key, once: the key, the MCP endpoint, the header and a curl, each with Copy.
  const note = agents.locator('[data-lt-agent-key]');
  await expect(note).toContainText('Copy Release bot’s key now: it won’t be shown again.');
  const key = (await note.locator('[data-lt-agent-copy="Its key"]').textContent()).trim();
  expect(key).toMatch(/^pma_[0-9a-f]{64}$/);
  await expect(note.locator('[data-lt-agent-copy="MCP endpoint"]')).toHaveText(`${state().appUrl}/mcp`);
  await expect(note.locator('[data-lt-agent-copy="Header"]')).toHaveText(`Authorization: Bearer ${key}`);
  await expect(note.locator('[data-lt-agent-copy="Try it"]')).toContainText(`curl -s ${state().appUrl}/mcp -H 'Authorization: Bearer ${key}'`);
  const row = agents.locator('[data-lt-agent]', { hasText: 'Release bot' });
  await expect(row).toContainText('Ada Admin');
  await expect(row).toContainText(`…${key.slice(-4)}`);
  await expect(people.locator('[data-lt-person]', { hasText: 'Release bot' })).toHaveCount(0);
  await fits(page, 'People, an agent’s key');
  await shot(page, 'People: an agent added, its key shown once');
  const WORK = ['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item', 'tracker_comment', 'tracker_add_task', 'tracker_change', 'tracker_my_tasks', 'tracker_next_task', 'tracker_take_task', 'tracker_finish_task', 'tracker_task_status'];
  // The Tracker's own, in order, and after them whatever this copy's modules add (each module's flows list its own).
  expect((await mcpTools(key)).slice(0, WORK.length)).toEqual(WORK);
  await note.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(note).toHaveCount(0);
  await people.getByRole('button', { name: 'Done', exact: true }).last().click();
  await expect(people).toHaveCount(0);
  people = await openPeople(page);
  await expect(people.locator('[data-lt-agent]', { hasText: 'Release bot' })).toBeVisible();
  expect(await people.textContent(), 'the key is never shown again').not.toContain(key);
  await expect(people.locator('[data-lt-agent]', { hasText: 'Release bot' })).toContainText('used just now');

  // What it may do, changed: its key's tools follow at once.
  const listed = people.locator('[data-lt-agent]', { hasText: 'Release bot' });
  await listed.getByRole('button', { name: 'What Release bot may do: Work the plan' }).click();
  await page.getByRole('radio', { name: 'Read and comment' }).click();
  await expect(page.locator('[data-lt-toast]')).toHaveText('Release bot may read and comment now');
  await expect(listed).toContainText('Reads everything, and comments on tasks and other items.');
  expect(await mcpTools(key)).toEqual(['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item', 'tracker_comment']);
  await fits(page, 'People, an agent’s scope');
  await shot(page, 'People: what an agent may do, changed');
  await listed.getByRole('button', { name: 'What Release bot may do: Read and comment' }).click();
  await page.getByRole('radio', { name: 'Work the plan' }).click();
  await expect(page.locator('[data-lt-toast]')).toHaveText('Release bot may work the plan now');
  await people.getByRole('button', { name: 'Done', exact: true }).last().click();

  // Give it a task, from the owner picker: an agent that works the plan is offered beside the team.
  await page.goto(`/?task=${task.id}`);
  const panel = page.locator(`[data-lt-task-panel="${task.id}"]`);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await panel.getByRole('button', { name: 'Edit', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Edit a task' });
  await editor.getByRole('button', { name: 'Owner: No owner' }).click();
  await page.getByRole('radio', { name: 'Release bot' }).click();
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(panel).toContainText('Release bot');
  await fits(page, 'a task given to an agent');
  await shot(page, 'a task given to an agent');
  const { agents: [agent] } = await call(page, 'GET', '/api/agents', undefined, 200);
  expect((await call(page, 'GET', T, undefined, 200)).tasks.find((t) => t.id === task.id).owner).toBe(agent.id);
  const next = await fetch(`${state().appUrl}${T}/next`, { headers: { Authorization: `Bearer ${key}` } });
  expect((await next.json()).task.id, 'what it was given is its next task').toBe(task.id);

  // Remove it: asked first; its key stops; its task stays its.
  people = await openPeople(page);
  await people.locator('[data-lt-agent]', { hasText: 'Release bot' }).getByRole('button', { name: 'Remove Release bot' }).click();
  const confirm = page.getByRole('dialog', { name: 'Remove Release bot?' });
  await expect(confirm).toContainText('Its key stops working at once');
  await fits(page, 'removing an agent');
  await shot(page, 'People: removing an agent, asked first');
  await confirm.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.locator('[data-lt-toast]')).toHaveText('Release bot was removed');
  await expect(people.locator('[data-lt-agents]')).toContainText('No agents yet.');
  expect(await mcpTools(key)).toBe(401);
  expect((await call(page, 'GET', T, undefined, 200)).tasks.find((t) => t.id === task.id).owner).toBe(agent.id);
});

test('an admin adds an agent that reads what a client sees: its key is offered the read tools alone and reads no queue item', async ({ browser }) => {
  test.setTimeout(90_000);
  await resetTracker();
  const { page } = await signedIn(browser, ADMIN);
  const goal = await call(page, 'POST', `${T}/goals`, { name: 'Checkout', color: 2, from: day(-7), to: day(14) });
  // A plan's deliverable carries a done check and no queue: the client's. A queue's item names its id in its queue.
  const ordinary = await call(page, 'POST', `${T}/tasks`, { title: 'Card checkout', goal: goal.id, start: day(-1), end: day(3), doneCheck: 'the checkout flow passes' });
  const queued = await call(page, 'POST', `${T}/tasks`, { title: 'nw-12: retry the card webhook', goal: goal.id, start: day(-1), end: day(3), doneCheck: 'npm test passes', queue: { id: 'nw-12' } });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tracker', level: 1 })).toBeVisible({ timeout: 30_000 });

  // Chosen by its plain name, and said in plain words as it is chosen.
  const people = await openPeople(page);
  const agents = people.locator('[data-lt-agents]');
  await agents.getByLabel('Agent’s name').fill('Channel answerer');
  await agents.getByRole('button', { name: 'What it may do: Read' }).click();
  await page.getByRole('radio', { name: 'Read what a client sees' }).click();
  await expect(agents.locator('[data-lt-scope-says]')).toHaveText('Read what a client sees: reads the plan as a client sees it, without engineering’s queue, with its comments and alerts. Comments on nothing and changes nothing.');
  await fits(page, 'People, the client scope chosen');
  await shot(page, 'People: an agent that reads what a client sees, chosen');
  await agents.getByRole('button', { name: 'Add an agent', exact: true }).click();

  const note = agents.locator('[data-lt-agent-key]');
  await expect(note).toContainText('It may read what a client sees.');
  const key = (await note.locator('[data-lt-agent-copy="Its key"]').textContent()).trim();
  expect(key).toMatch(/^pma_[0-9a-f]{64}$/);
  const row = agents.locator('[data-lt-agent]', { hasText: 'Channel answerer' });
  await expect(row.getByRole('button', { name: 'What Channel answerer may do: Read what a client sees' })).toBeVisible();
  await expect(row).toContainText('Reads the plan as a client sees it, without engineering’s queue');
  await fits(page, 'People, an agent that reads what a client sees');
  await shot(page, 'People: an agent that reads what a client sees, added');

  // Its key: the read tools alone, and the plan without the queue item the team sees.
  expect(await mcpTools(key)).toEqual(['tracker_overview', 'tracker_alerts', 'tracker_find', 'tracker_item']);
  const its = await (await fetch(`${state().appUrl}${T}`, { headers: { Authorization: `Bearer ${key}` } })).json();
  expect(its.tasks.map((t) => t.id)).toEqual([ordinary.id]);
  expect(JSON.stringify(its)).not.toMatch(/nw-12|npm test passes/);
  expect((await call(page, 'GET', T, undefined, 200)).tasks.map((t) => t.id).sort()).toEqual([ordinary.id, queued.id].sort());
  const write = await fetch(`${state().appUrl}${T}/tasks`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Mine' }) });
  expect(write.status, 'it changes nothing').toBe(403);
});

test('the company’s Tracker offers no agents in People', async ({ browser }) => {
  await resetTracker('company');
  const { page } = await signedIn(browser, { ...ADMIN, server: 'company' });
  await page.goto('/portfolio');
  if (isPhone(page)) {
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    await page.locator('[data-lt-menu]').getByRole('button', { name: 'People', exact: true }).click();
  } else {
    await page.getByRole('banner').getByRole('button', { name: 'People', exact: true }).click();
  }
  const people = page.getByRole('dialog', { name: 'People' });
  await expect(people.locator('[data-lt-person]').first()).toBeVisible();
  await expect(people.locator('[data-lt-agents]')).toHaveCount(0);
  await expect(people.getByRole('button', { name: 'Add an agent' })).toHaveCount(0);
});
