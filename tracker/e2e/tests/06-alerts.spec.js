// Flow 06: alerts on Overall. With none, the section says so. The agent raises two by its key (one about a task,
// one about a milestone), and they show under Needs attention, each its words as a link: the task's opens its
// panel on the road, the milestone's its goal there. Resolved by the agent, an alert moves under
// "Resolved this week". A client reads them too. Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { call, day, resetTracker, shot, signedIn } from '../lib/tracker.js';

const T = '/api/tracker';
/** The agent's call, by its key: no session, no Origin. */
const asAgent = async (page, path, key, body) => {
  const res = await fetch(new URL(path, page.url()), { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await res.json();
  expect(res.status, JSON.stringify(answer)).toBeLessThan(300);
  return answer;
};

test('alerts show on Overall with links to their items; resolved ones fold away; a client reads them', async ({ browser }) => {
  test.setTimeout(120_000);
  await resetTracker();
  const { page } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  await call(page, 'PUT', '/api/project', { ifVersion: 0, name: 'Northwind', client: 'Northwind' }, 200);
  const goal = await call(page, 'POST', `${T}/goals`, { name: 'Launch', color: 2, from: day(-10), to: day(20) });
  const task = await call(page, 'POST', `${T}/tasks`, { title: 'Port the road', goal: goal.id, start: day(-6), end: day(-1), status: 'doing' });
  const promise = await call(page, 'POST', `${T}/dates`, { kind: 'milestone', title: 'Internal beta', target: day(30), goal: goal.id, source: 'Monday’s meeting' });
  const { key } = await call(page, 'POST', `${T}/agent-key`);

  await page.goto('/');
  const section = page.locator('[data-lt-tracker-section="alerts"]');
  await expect(section.getByRole('heading', { name: 'Alerts' })).toBeVisible({ timeout: 30_000 });
  await expect(section).toContainText('No alerts');

  await asAgent(page, '/api/agent/alerts', key, { key: 'stalled:port-the-road', words: 'Port the road has had no pull request in a week.', item: { kind: 'tasks', id: task.id } });
  await asAgent(page, '/api/agent/alerts', key, { key: 'promise:beta-demo', words: 'Monday’s meeting promised a beta demo nothing tracks.', item: { kind: 'dates', id: promise.id } });
  await page.reload();
  const rows = section.locator('[data-lt-alerts-open] [data-lt-alert]');
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await expect(rows.first().locator('[data-lt-pill]')).toHaveText('From the agent');
  await expect(section).toContainText('no Slack channel set');
  await section.scrollIntoViewIfNeeded();
  await shot(page, 'two alerts from the agent on Overall');

  // The task's alert opens its panel on the road.
  await section.getByRole('link', { name: 'Port the road has had no pull request in a week.' }).click();
  await expect(page).toHaveURL(new RegExp(`/\\?task=${task.id}$`));
  await expect(page.locator(`[data-lt-task-panel="${task.id}"]`)).toBeVisible({ timeout: 30_000 });

  // The milestone's opens its goal on the road.
  await section.getByRole('link', { name: 'Monday’s meeting promised a beta demo nothing tracks.' }).click();
  await expect(page).toHaveURL(new RegExp(`/\\?goal=${goal.id}$`));
  await expect(page.locator(`#goal-row-${goal.id}`)).toBeFocused({ timeout: 30_000 });

  // Resolved by the agent: under "Resolved this week", the open one still listed.
  await asAgent(page, '/api/agent/alerts', key, { key: 'promise:beta-demo', resolved: true });
  await page.goto('/');
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
  const fold = section.locator('[data-lt-alerts-resolved]');
  await expect(fold.locator('summary')).toHaveText('Resolved this week (1)');
  await fold.locator('summary').click();
  await expect(fold.locator('[data-lt-alert]')).toContainText('Monday’s meeting promised a beta demo nothing tracks.');
  await shot(page, 'an alert resolved this week, folded under the open one');

  // A client reads the alerts as well.
  const { page: kate } = await signedIn(browser, { name: 'Kate Client', role: 'client' });
  await kate.goto('/');
  await expect(kate.locator('[data-lt-tracker-section="alerts"] [data-lt-alert]').first()).toContainText('Port the road has had no pull request in a week.', { timeout: 30_000 });
  await shot(kate, 'a client reading the alerts');
});
