// Flow 16: a client does not see the engineering queue.
// A task pushed from a queue (its queue names an id) and a planning item are engineering's: the team sees them
// on the road and in the scope; a client signed in sees the ordinary tasks alone, a plan's deliverable with a done check
// among them, its goal counted without the queue, no goal of queue items alone, and no link that opens one. Every
// screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { call, day, resetTracker, shot, signedIn } from '../lib/tracker.js';

const T = '/api/tracker';

test('signed in as a client, the plan shows the ordinary tasks, a done deliverable with a done check too, and not a queue item that the team does see', async ({ browser }) => {
  await resetTracker();
  const { page: team } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  await call(team, 'PUT', '/api/project', { ifVersion: 0, name: 'Juniper', client: 'Juniper' }, 200);
  const add = (kind, json) => call(team, 'POST', `${T}/${kind}`, json);
  const checkout = await add('goals', { name: 'Checkout', color: 2, order: 1 });
  const engine = await add('goals', { name: 'Engineering queue', color: 4, order: 2 });
  const ordinary = await add('tasks', { title: 'Card checkout', goal: checkout.id, status: 'doing', start: day(-3), end: day(5) });
  // A plan's deliverable, done: a done check and no queue, as Juniper's are. The client sees it, and its progress.
  const delivered = await add('tasks', { title: 'Card receipts', goal: checkout.id, status: 'done', start: day(-6), end: day(-2), doneCheck: 'the receipts flow passes', result: 'It passes' });
  const queued = await add('tasks', { title: 'nw-12: retry the card webhook', goal: checkout.id, start: day(-1), end: day(3), doneCheck: 'npm test passes', queue: { id: 'nw-12' } });
  const planning = await add('tasks', { title: 'nw-13: plan the refunds', goal: engine.id, start: day(1), end: day(4), planning: true });

  // The team: every task on the road, each goal counting all of its own.
  await team.goto('/');
  await expect(team.getByRole('heading', { name: 'Goals on the road' })).toBeVisible({ timeout: 30_000 });
  await team.getByRole('button', { name: 'Show tasks' }).click();
  for (const t of [ordinary, delivered, queued, planning]) await expect(team.locator(`[data-lt-task-row="${t.id}"]`)).toBeVisible();
  await expect(team.locator(`#goal-row-${checkout.id}`)).toContainText('1/3');
  await expect(team.locator(`#goal-row-${engine.id}`)).toBeVisible();
  await shot(team, 'the team’s road, with the queue');
  await team.goto('/scope');
  const groups = (page) => page.locator('[data-lt-scope="pieces"] [data-lt-scope-group]').evaluateAll((els) => els.map((e) => `${e.dataset.ltScopeGroup}: ${e.querySelectorAll('[data-lt-piece]').length}`));
  await expect(team.locator('[data-lt-scope="pieces"]')).toBeVisible({ timeout: 30_000 });
  expect(await groups(team)).toEqual(['Checkout: 3', 'Engineering queue: 1']);

  // A client: the ordinary tasks, the done deliverable among them, their goal counted without the queue item, and no
  // goal of the queue's alone.
  const { page: client } = await signedIn(browser, { name: 'Kate Client', role: 'client' });
  await client.goto('/');
  await expect(client.getByRole('heading', { name: 'Goals on the road' })).toBeVisible({ timeout: 30_000 });
  await client.getByRole('button', { name: 'Show tasks' }).click();
  for (const t of [ordinary, delivered]) await expect(client.locator(`[data-lt-task-row="${t.id}"]`)).toBeVisible();
  await expect(client.locator(`#goal-row-${checkout.id}`)).toContainText('1/2');
  for (const t of [queued, planning]) await expect(client.locator(`[data-lt-task-row="${t.id}"]`)).toHaveCount(0);
  await expect(client.locator(`#goal-row-${engine.id}`)).toHaveCount(0);
  await expect(client.getByText(/nw-1\d/)).toHaveCount(0);
  await shot(client, 'a client’s road, without the queue');
  await client.goto('/scope');
  await expect(client.locator('[data-lt-scope="pieces"]')).toBeVisible({ timeout: 30_000 });
  expect(await groups(client)).toEqual(['Checkout: 2']);
  for (const t of [ordinary, delivered]) await expect(client.locator(`[data-lt-piece="${t.id}"]`)).toBeVisible();
  // The deliverable opens with its done check: a done check alone keeps nothing from a client.
  await client.locator(`[data-lt-piece="${delivered.id}"]`).getByRole('button', { name: /Card receipts/ }).click();
  await expect(client.locator(`[data-lt-piece-detail="${delivered.id}"]`)).toContainText('Done when the receipts flow passes');
  await expect(client.getByText(/nw-1\d|npm test passes/)).toHaveCount(0);
  await shot(client, 'a client’s scope, without the queue');

  // A link to a queue item opens nothing of it: for a client it isn't there.
  await client.goto(`/?task=${queued.id}`);
  await expect(client.getByRole('heading', { name: 'Goals on the road' })).toBeVisible({ timeout: 30_000 });
  await expect(client.locator(`[data-lt-task-panel="${queued.id}"]`)).toHaveCount(0);
  await expect(client.getByText(/nw-1\d/)).toHaveCount(0);
  expect((await client.request.get(`${T}/comments?kind=tasks&id=${queued.id}`)).status()).toBe(404);
});
