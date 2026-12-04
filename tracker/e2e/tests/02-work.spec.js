// Flow 02: the Tracker's Current week and its changes. An admin's Current week
// shows this week's targets on their days by goal, who's on what and what Claude proposed. They make the agent's key (shown once, with
// Copy, and never again) and revoke it from the page (the agent refused at once), edit a task, claim one, remove one
// and bring it back from Removed, and comment on one; once a person has changed a task, the agent (with a new key)
// is refused it in words and the page keeps the person's change. Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { call, day, resetTracker, shot, signedIn } from '../lib/tracker.js';

const T = '/api/tracker';
/** This ISO week, "2026-W47", as the Tracker counts weeks. */
function thisWeek() {
  const now = new Date();
  const t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const wd = (new Date(t).getUTCDay() + 6) % 7;
  const thu = t + (3 - wd) * 86_400_000;
  const y = new Date(thu).getUTCFullYear();
  const jan4 = Date.UTC(y, 0, 4);
  const jan4Mon = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * 86_400_000;
  return `${y}-W${String(1 + Math.round((thu - jan4Mon - 3 * 86_400_000) / (7 * 86_400_000))).padStart(2, '0')}`;
}
/** The agent's call, by its key: no session, no Origin. */
const asAgent = (page, method, path, key, body) =>
  fetch(new URL(path, page.url()), { method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });

test('the week tab; the agent’s key shown once; edit, claim, remove and restore, comment', async ({ browser }) => {
  test.setTimeout(180_000);
  await resetTracker();
  const { page, person: ada } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  await call(page, 'PUT', '/api/project', { ifVersion: 0, name: 'Northwind', client: 'Northwind' }, 200);
  const add = (kind, json) => call(page, 'POST', `${T}/${kind}`, json);
  const goal = await add('goals', { name: 'The Tracker on its own', color: 3 });
  // This week's Tuesday to Thursday, and a one-day extra on Monday, so their columns are known whatever today is.
  const monday = -((new Date().getUTCDay() + 6) % 7);
  const target = await add('tasks', { title: 'Port the road', goal: goal.id, week: thisWeek(), start: day(monday + 1), end: day(monday + 3), status: 'doing' });
  const extra = await add('tasks', { title: 'A fix nobody planned', goal: goal.id, week: thisWeek(), start: day(monday), end: day(monday), status: 'done', extra: true });
  const wide = await add('tasks', { title: 'The whole week’s work', goal: goal.id, week: thisWeek(), start: day(monday), end: day(monday + 4) });
  const open = await add('tasks', { title: 'Write the import', goal: goal.id, start: day(-1), end: day(4) });

  // The agent's key: made on Overall, shown once with Copy, then only its last 4 characters.
  await page.goto('/');
  const keyPanel = page.locator('[data-lt-tracker-section="agent-key"]');
  await expect(keyPanel.getByText('No live key')).toBeVisible({ timeout: 30_000 });
  await keyPanel.getByRole('button', { name: 'Make a new key' }).click();
  const shown = keyPanel.locator('[data-lt-new-agent-key]');
  await expect(shown).toHaveText(/^pmt_[0-9a-f]{64}$/);
  const key = await shown.textContent();
  await expect(keyPanel.getByText('Copy it now: it won’t be shown again. Paste it into the routine’s settings.')).toBeVisible();
  await expect(keyPanel.getByRole('button', { name: 'Copy' })).toBeVisible();
  await shot(page, 'a new agent key, shown once');
  await keyPanel.getByRole('button', { name: 'Done' }).click();
  await expect(shown).toHaveCount(0);
  await expect(keyPanel.locator('[data-lt-agent-key]')).toContainText(`Live key ending ${key.slice(-4)}`);
  await page.reload();
  await expect(keyPanel.locator('[data-lt-agent-key]')).toContainText(key.slice(-4), { timeout: 30_000 });
  expect(await page.content()).not.toContain(key);
  // Making another asks first: the routine's key stops working.
  await keyPanel.getByRole('button', { name: 'Make a new key' }).click();
  await expect(page.getByRole('dialog', { name: 'Make a new key?' })).toContainText('The routine’s current key stops working.');
  await page.getByRole('dialog', { name: 'Make a new key?' }).getByRole('button', { name: 'Cancel' }).click();

  // The agent's run, by that key: its note on Current week.
  const run = await asAgent(page, 'POST', '/api/agent/runs', key, { mode: 'daily', note: 'Nothing new' });
  expect(run.status).toBe(201);

  // Revoked through the page (asked first): that key's next call is refused, and the panel shows no live key.
  await keyPanel.getByRole('button', { name: 'Revoke', exact: true }).click();
  const revoke = page.getByRole('dialog', { name: 'Revoke the agent’s key?' });
  await expect(revoke).toContainText('The routine’s key stops working at once');
  await revoke.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(keyPanel.getByText('No live key')).toBeVisible();
  expect((await asAgent(page, 'GET', '/api/agent/tracker', key)).status).toBe(401);

  // Current week: this week's target on its days, under its goal; who's on what; Since yesterday.
  await page.getByRole('tab', { name: /^Current week – / }).click();
  await expect(page).toHaveURL(/\/week$/);
  await expect(page.locator(`[data-lt-week-clip="${target.id}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`[data-lt-week-lane="${goal.id}"]`)).toContainText(goal.name);
  // The days are drawn: five columns under the ruler, today's marked when it is a weekday, those before it past.
  const cols = page.locator('[data-lt-week-col]');
  await expect(cols).toHaveCount(5);
  const todayCol = (new Date().getUTCDay() + 6) % 7;
  for (let i = 0; i < 5; i++) {
    await expect(cols.nth(i)).toHaveAttribute('data-lt-week-col-state', todayCol > 4 ? 'was' : i === todayCol ? 'now' : i < todayCol ? 'was' : 'next');
  }
  // A card sits in its days' columns, a small gap inside each edge; a long pill stays inside its card.
  const colBox = async (i) => cols.nth(i).boundingBox();
  const inside = (inner, outer, slack = 0.5) => inner.x >= outer.x - slack && inner.y >= outer.y - slack && inner.x + inner.width <= outer.x + outer.width + slack && inner.y + inner.height <= outer.y + outer.height + slack;
  const card = await page.locator(`[data-lt-week-clip="${target.id}"]`).boundingBox();
  const [tue, thu] = [await colBox(1), await colBox(3)];
  expect(card.x - tue.x, 'starts in Tuesday’s column').toBeGreaterThan(0);
  expect(card.x - tue.x).toBeLessThan(8);
  expect(thu.x + thu.width - (card.x + card.width), 'ends in Thursday’s column').toBeGreaterThan(0);
  expect(thu.x + thu.width - (card.x + card.width)).toBeLessThan(8);
  const one = page.locator(`[data-lt-week-clip="${extra.id}"]`);
  const oneBox = await one.boundingBox();
  expect(inside(oneBox, await colBox(0)), 'a one-day card stays in Monday’s column').toBe(true);
  const pill = one.locator('[data-lt-pill]', { hasText: 'Extra' });
  await expect(pill).toBeVisible();
  expect(inside(await pill.boundingBox(), oneBox), 'the Extra pill stays inside its card').toBe(true);
  // In progress is striped in its goal's colour, as the artifact draws it.
  expect(await page.locator(`[data-lt-week-clip="${target.id}"]`).evaluate((n) => getComputedStyle(n).backgroundImage)).toContain('repeating-linear-gradient');
  // Today's line is over the cards (on a weekday), and never takes a press.
  if (todayCol <= 4) {
    const line = page.locator('[data-lt-week-today-line]');
    await expect(line).toHaveCSS('pointer-events', 'none');
    await page.locator(`[data-lt-week-clip="${wide.id}"]`).scrollIntoViewIfNeeded();
    const wideBox = await page.locator(`[data-lt-week-clip="${wide.id}"]`).boundingBox();
    const lb = await line.boundingBox();
    const onTop = await page.evaluate(([x, y]) => {
      const l = document.querySelector('[data-lt-week-today-line]');
      const layer = l.parentElement.parentElement;
      layer.style.pointerEvents = 'auto';
      l.style.pointerEvents = 'auto';
      const hit = document.elementFromPoint(x, y) === l;
      layer.style.pointerEvents = 'none';
      l.style.pointerEvents = 'none';
      return hit;
    }, [lb.x + lb.width / 2, wideBox.y + wideBox.height / 2]);
    expect(onTop, 'today’s line is drawn over the card').toBe(true);
  }
  await expect(page.getByRole('heading', { name: 'Who’s on what this week' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Proposed by Claude' })).toBeVisible();
  await expect(page.locator('[data-lt-tracker-section="since"]')).toContainText('Nothing new', { timeout: 25_000 });
  await shot(page, 'the Tracker’s current week');

  // A task opened by its address (`?task=`): its panel on Overall.
  await page.goto(`/?task=${encodeURIComponent(open.id)}`);
  const panel = page.locator(`[data-lt-task-panel="${open.id}"]`);
  await expect(panel).toBeVisible({ timeout: 30_000 });

  // Claim it from its panel: it's theirs.
  await panel.getByRole('button', { name: 'Claim it' }).click();
  await expect(page.locator('[data-lt-toast]')).toHaveText(`It’s yours: ${open.title}`);
  await expect(panel).toContainText(ada.name);

  // Comment on it, from its panel.
  await panel.getByRole('button', { name: 'Comment', exact: true }).click();
  const words = 'Tables first, then the pages';
  await panel.getByLabel('Add a comment').fill(words);
  await panel.getByRole('button', { name: 'Comment', exact: true }).last().click();
  await expect(panel.locator('[data-lt-tracker-comment]')).toContainText(words);
  await expect(panel.locator('[data-lt-tracker-comment]')).toContainText(ada.name);
  await shot(page, 'a comment on a task in its panel');

  // Edit it: a new title, saved.
  await panel.getByRole('button', { name: 'Edit', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Edit a task' });
  await expect(editor).toBeVisible();
  await expect(editor.locator('[data-lt-tracker-meta]')).toContainText(`Assigned to ${ada.name} by ${ada.name}`);
  const renamed = 'Write the import, all of it';
  await editor.getByLabel('What', { exact: true }).fill(renamed);
  await shot(page, 'the Tracker’s editor');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.locator(`[data-lt-task-panel="${open.id}"]`).getByRole('heading', { name: renamed })).toBeVisible();

  // Set by a person now: the agent, with a fresh key, is refused it in words, and the page keeps the person's change.
  const fresh = (await call(page, 'POST', `${T}/agent-key`)).key;
  const now = (await call(page, 'GET', T, undefined, 200)).tasks.find((t) => t.id === open.id);
  expect(now.setBy).toBe('person');
  const agentTry = await asAgent(page, 'PATCH', `/api/agent/tasks/${open.id}`, fresh, { ifVersion: now.version, status: 'done', title: 'Changed by the agent' });
  expect(agentTry.status).toBe(409);
  expect(await agentTry.json()).toEqual({ error: 'A person set this; the agent leaves it.' });
  await page.reload();
  await expect(page.locator(`[data-lt-task-panel="${open.id}"]`).getByRole('heading', { name: renamed })).toBeVisible({ timeout: 30_000 });
  const kept = (await call(page, 'GET', T, undefined, 200)).tasks.find((t) => t.id === open.id);
  expect([kept.title, kept.status, kept.version]).toEqual([renamed, open.status, now.version]);

  // Remove it (asked twice), then restore it from Removed.
  await page.locator(`[data-lt-task-panel="${open.id}"]`).getByRole('button', { name: 'Edit', exact: true }).first().click();
  await editor.getByRole('button', { name: 'Remove', exact: true }).first().click();
  await editor.getByRole('button', { name: 'Remove it? (it can be restored)' }).click();
  await expect(editor).toHaveCount(0);
  const removed = page.locator('[data-lt-tracker-section="removed"]');
  await removed.locator('summary').click();
  await expect(removed.locator(`[data-lt-removed="${open.id}"]`)).toContainText(renamed);
  await shot(page, 'a removed task, ready to restore');
  await removed.getByRole('button', { name: `Restore ${renamed}` }).click();
  await expect(removed.locator(`[data-lt-removed="${open.id}"]`)).toHaveCount(0);
  const back = await call(page, 'GET', T, undefined, 200);
  expect(back.tasks.find((t) => t.id === open.id)).toMatchObject({ removed: false, title: renamed, owner: ada.id });
});

test('a task shows its done check and its last result', async ({ browser }) => {
  await resetTracker();
  const { page } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  const goal = await call(page, 'POST', `${T}/goals`, { name: 'Accounts', color: 2, from: day(-7), to: day(14) });
  const task = await call(page, 'POST', `${T}/tasks`, {
    title: 'Sign-in by emailed link', goal: goal.id, start: day(-3), end: day(2), status: 'doing',
    doneCheck: 'npm run test:e2e passes with the sign-in flow in it', result: 'The link is sent; signing in fails', resultOn: day(-1), session: 'studio-1',
  });

  await page.goto(`/?task=${task.id}`);
  const panel = page.locator(`[data-lt-task-panel="${task.id}"]`);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator('[data-lt-done-check]')).toHaveText('Done check: npm run test:e2e passes with the sign-in flow in it');
  await expect(panel.locator('[data-lt-result]')).toContainText('The link is sent; signing in fails');
  await expect(panel.locator('[data-lt-result]')).toContainText('studio-1');
  await shot(page, 'a task with its done check and last result');

  // In the editor both are fields a person may change; a new result is shown once saved.
  await panel.getByRole('button', { name: 'Edit', exact: true }).first().click();
  const editor = page.getByRole('dialog', { name: 'Edit a task' });
  await expect(editor.getByLabel('Done check')).toHaveValue('npm run test:e2e passes with the sign-in flow in it');
  await editor.getByLabel('Last result').fill('Signing in works');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel.locator('[data-lt-result]')).toContainText('Signing in works');
});

test('a task is marked ready for QA, approved and done from its editor', async ({ browser }) => {
  await resetTracker();
  const { page } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  const goal = await call(page, 'POST', `${T}/goals`, { name: 'Accounts', color: 2, from: day(-7), to: day(14) });
  const task = await call(page, 'POST', `${T}/tasks`, { title: 'Sign-in by emailed link', goal: goal.id, start: day(-3), end: day(2), status: 'doing' });

  await page.goto(`/?task=${task.id}`);
  const panel = page.locator(`[data-lt-task-panel="${task.id}"]`);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  // The road's legend names the two states between in progress and done.
  await expect(page.getByText('Ready for QA', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();

  for (const [status, label] of [['qa', 'Ready for QA'], ['approved', 'Approved'], ['done', 'Done']]) {
    await panel.getByRole('button', { name: 'Edit', exact: true }).first().click();
    const editor = page.getByRole('dialog', { name: 'Edit a task' });
    await editor.getByRole('button', { name: /^Status: / }).click();
    await page.getByRole('dialog', { name: 'Status' }).getByText(label, { exact: true }).click();
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(panel).toContainText(label);
    expect((await call(page, 'GET', T, undefined, 200)).tasks.find((t) => t.id === task.id).status).toBe(status);
    if (status === 'qa') await shot(page, 'a task ready for QA');
  }
});

