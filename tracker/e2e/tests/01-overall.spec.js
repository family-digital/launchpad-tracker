// Flow 01: Overall. An admin opens the Tracker from the host's link;
// Overall's sections come in the artifact's order: the band, Tasks done over time, Goals on the road,
// Needs attention, the panels, Removed, the import and the agent's key. On the road a goal opens to its
// tasks, and a task's first press opens its panel inline, right under its own row, without the page moving;
// a second press closes it. A goal pressed is in focus (the others fade, Escape clears it), the arrow keys
// move between the tabs, and the sun/moon press switches the theme, which holds through a reload. Every
// screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { call, day, resetTracker, shot, signedIn, thisMonday } from '../lib/tracker.js';

const T = '/api/tracker';

/** The project's dates, so the band and the road have something to measure against. */
const settings = () => ({
  ifVersion: 0,
  name: 'Northwind',
  client: 'Northwind',
  planOwner: 'Sam',
  start: thisMonday(),
  targets: [{ date: day(20), label: 'First customer', short: 'First', major: true }],
});

/** A goal with two tasks on dates around today, the second waiting on the first, another goal's task and a milestone. */
async function seed(page) {
  const add = (kind, json) => call(page, 'POST', `${T}/${kind}`, json);
  const goal = await add('goals', { name: 'Content pipeline', color: 2, from: day(-7), to: day(14) });
  const first = await add('tasks', { title: 'Import the old audio', goal: goal.id, start: day(-3), end: day(2), status: 'doing', parts: [{ t: 'Drive files', s: 'done' }, { t: 'Transcripts' }] });
  const second = await add('tasks', { title: 'Name each file', goal: goal.id, start: day(3), end: day(9), waitsOn: [first.id] });
  const other = await add('goals', { name: 'Families', color: 5, from: day(-7), to: day(21) });
  await add('tasks', { title: 'Sign-in by code', goal: other.id, start: day(-2), end: day(5) });
  await add('dates', { kind: 'milestone', title: 'The demo', target: day(1) });
  return { goal, other, first, second };
}

test('Overall in order; a goal in focus; a task’s panel opens under its row and the page stays put; the tabs by arrow; the theme chosen', async ({ browser }) => {
  await resetTracker();
  const { page } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  await call(page, 'PUT', '/api/project', settings(), 200);
  const { goal, other: otherGoal, first, second } = await seed(page);

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Northwind Tracker', level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Overall' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Goals on the road' })).toBeVisible({ timeout: 30_000 });
  const order = await page.locator('[data-lt-tracker-section]').evaluateAll((ns) => ns.map((n) => n.getAttribute('data-lt-tracker-section')));
  expect(order).toEqual(['band', 'burn', 'attention', 'alerts', 'decide', 'finished', 'extra', 'who', 'removed', 'import', 'agent-key']);
  const road = await page.locator('[data-lt-road]').boundingBox();
  const burn = await page.locator('[data-lt-tracker-section="burn"]').boundingBox();
  const att = await page.locator('[data-lt-tracker-section="attention"]').boundingBox();
  expect(burn.y).toBeLessThan(road.y);
  expect(road.y).toBeLessThan(att.y);
  await expect(page.locator('[data-lt-tracker-section="band"]')).toContainText('Northwind');
  await shot(page, 'the Tracker’s Overall tab');

  // The arrow keys move between the tabs.
  await page.getByRole('tab', { name: 'Overall' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/\/week$/);
  await expect(page.getByRole('tab', { name: /^Current week – / })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/\/$/);

  // The road: the goal opens to its tasks.
  const goalRow = page.locator(`#goal-row-${goal.id}`);
  await expect(goalRow).toHaveAttribute('aria-expanded', 'false');
  await goalRow.click();
  await expect(goalRow).toHaveAttribute('aria-expanded', 'true');
  const firstRow = page.locator(`[data-lt-task-row="${first.id}"]`);
  await expect(firstRow).toBeVisible();
  // The goal pressed is in focus: said above the road, every other goal faded; Escape clears it.
  const focusLine = page.locator('[data-lt-goal-focus]');
  await expect(focusLine).toContainText(`Showing ${goal.name}`);
  const opacity = (id) => page.locator(`[data-lt-goal-group="${id}"]`).evaluate((n) => Number(getComputedStyle(n).opacity));
  await expect.poll(() => opacity(otherGoal.id)).toBeCloseTo(0.35, 2);
  expect(await opacity(goal.id)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(focusLine).toHaveCount(0);
  await expect.poll(() => opacity(otherGoal.id)).toBe(1);
  await expect(goalRow).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator(`[data-lt-task-row="${second.id}"]`)).toBeVisible();
  // The second task waits on the first: one arrow between them.
  await expect.poll(() => page.locator('[data-lt-road-links] > path').count()).toBe(1);

  // A task's first press opens its panel inline, under its own row; the page doesn't move.
  const body = page.locator('#lt-tracker-body');
  await firstRow.scrollIntoViewIfNeeded();
  const before = await body.evaluate((n) => n.scrollTop);
  await firstRow.getByRole('button', { name: new RegExp(`^${first.title}`) }).first().click();
  const panel = page.locator(`[data-lt-task-panel="${first.id}"]`);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: first.title })).toBeVisible();
  await expect(panel.getByText('Drive files')).toBeVisible();
  await expect(panel.getByText(second.title)).toBeVisible();
  for (const name of ['Edit', 'Comment', 'Clear']) await expect(panel.getByRole('button', { name, exact: true })).toBeVisible();
  const placed = await page.evaluate(([row, id]) => document.querySelector(`[data-lt-task-row="${row}"]`)?.nextElementSibling?.getAttribute('data-lt-task-panel') === id, [first.id, first.id]);
  expect(placed, 'the panel is right under its row').toBe(true);
  expect(Math.abs((await body.evaluate((n) => n.scrollTop)) - before)).toBeLessThanOrEqual(2);
  await shot(page, 'a task’s panel open under its row on the road');

  // A second press closes it, and the page stays where it is (measured again: the screenshot scrolls it).
  const shown = await body.evaluate((n) => n.scrollTop);
  await firstRow.getByRole('button', { name: new RegExp(`^${first.title}`) }).first().click();
  await expect(panel).toHaveCount(0);
  expect(Math.abs((await body.evaluate((n) => n.scrollTop)) - shown)).toBeLessThanOrEqual(2);

  // Light or dark: the computer's setting until the sun or moon is pressed; the choice holds through a reload.
  const root = page.locator('[data-lt-tracker]');
  const was = await root.getAttribute('data-lt-theme-shown');
  expect(was, 'the computer’s setting, until the person chooses').toBe(test.info().project.name === 'dark' ? 'dark' : 'light');
  const now = was === 'dark' ? 'light' : 'dark';
  await page.locator('[data-lt-theme-toggle]').click();
  await expect(root).toHaveAttribute('data-lt-theme-shown', now);
  const ground = { dark: 'rgb(13, 15, 20)', light: 'rgb(244, 245, 248)' };
  await expect(body).toHaveCSS('background-color', ground[now]);
  await page.reload();
  await expect(page.locator('[data-lt-tracker]')).toHaveAttribute('data-lt-theme', now);
  await expect(page.locator('#lt-tracker-body')).toHaveCSS('background-color', ground[now], { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Goals on the road' })).toBeVisible({ timeout: 30_000 });
  await shot(page, `the Tracker in the ${now} theme, chosen`);
});
