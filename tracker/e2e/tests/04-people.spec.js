// Flow 04: who opens the Tracker and what each may do. Signed out, it says to open it from the host app and links
// there; a link opened twice lands on /sign-in-failed, which says so. A link the host signs with its second key,
// ML-DSA-65 (HOST_PUBLIC_KEY_NEXT), signs a person in as its Ed25519 one does. A client reads Overall and a task's panel, sees
// none of the team's or an admin's controls, and comments (their name on the comment). An admin sets the project up
// in Project settings (its name, the client, week 1, a hold and a date of the plan's), and the
// header and the band show them. Sign out ends the session. Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { call, day, freshPage, hostLink, resetTracker, shot, signedIn, thisMonday } from '../lib/tracker.js';

test('signed out, the Tracker sends a person to the host; a link opened twice says it didn’t work', async ({ browser }) => {
  await resetTracker();
  const page = await freshPage(browser);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Open the Tracker from Meridian', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Meridian' })).toHaveAttribute('href', 'https://app.example.com/office');
  await shot(page, 'signed out: open the Tracker from the host');

  const link = hostLink({ name: 'Kate Client', role: 'client', next: '/scope' });
  await page.goto(link);
  await expect(page).toHaveURL(/\/scope$/);
  await expect(page.getByRole('tab', { name: 'Scope' })).toHaveAttribute('aria-selected', 'true');
  const other = await freshPage(browser);
  await other.goto(link);
  await expect(other).toHaveURL(/\/sign-in-failed$/);
  await expect(other.getByRole('heading', { name: 'That link didn’t work', level: 1 })).toBeVisible();
  await expect(other.getByText('Open the Tracker again from Meridian.')).toBeVisible();
  await shot(other, 'a sign-in link used twice');
});

test('a host moving to an ML-DSA-65 key: a link it signs with the new key signs a person in the same way', async ({ browser }) => {
  await resetTracker();
  const page = await freshPage(browser);
  const link = hostLink({ name: 'Mo Quantum', role: 'team', next: '/week', key: 'next' });
  expect(link.length).toBeGreaterThan(4500);
  await page.goto(link);
  await expect(page).toHaveURL(/\/week$/);
  await expect(page.locator('[data-lt-signed-in]')).toHaveText('Mo Quantum');
  await shot(page, 'signed in by a link the host signed with ML-DSA-65');
});

test('a client reads everything and comments, and sees none of the team’s or an admin’s controls', async ({ browser }) => {
  await resetTracker();
  const { page: admin } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  const goal = await call(admin, 'POST', '/api/tracker/goals', { name: 'Launch', color: 4, from: day(-5), to: day(10) });
  const task = await call(admin, 'POST', '/api/tracker/tasks', { title: 'Send the welcome email', goal: goal.id, start: day(-1), end: day(3), status: 'doing' });

  const { page, person: kate } = await signedIn(browser, { name: 'Kate Client', role: 'client' });
  await expect(page.getByRole('heading', { name: 'Goals on the road' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-lt-signed-in]')).toHaveText('Kate Client');
  for (const name of ['+ Add', 'Project settings', 'Import from the artifact', 'Make a new key']) {
    await expect(page.getByRole('button', { name, exact: true }), name).toHaveCount(0);
  }
  for (const section of ['agent-key', 'import', 'import-empty', 'setup']) await expect(page.locator(`[data-lt-tracker-section="${section}"]`), section).toHaveCount(0);

  await page.locator(`#goal-row-${goal.id}`).click();
  await page.locator(`[data-lt-task-row="${task.id}"]`).getByRole('button', { name: new RegExp(`^${task.title}`) }).first().click();
  const panel = page.locator(`[data-lt-task-panel="${task.id}"]`);
  await expect(panel.getByRole('heading', { name: task.title })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
  for (const name of ['Edit', 'Claim it']) await expect(panel.getByRole('button', { name, exact: true }), name).toHaveCount(0);

  // A client's comment, with their name on it.
  await panel.getByRole('button', { name: 'Comment', exact: true }).click();
  await panel.getByLabel('Add a comment').fill('Is this going out on Monday?');
  await panel.getByRole('button', { name: 'Comment', exact: true }).last().click();
  const comment = panel.locator('[data-lt-tracker-comment]');
  await expect(comment).toContainText('Is this going out on Monday?');
  await expect(comment).toContainText(kate.name);
  await shot(page, 'a client’s comment on a task');

  // The editor, opened, reads: no Save.
  await panel.getByRole('button', { name: 'Open', exact: true }).click();
  const editor = page.getByRole('dialog', { name: task.title });
  await expect(editor).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await expect(editor.getByLabel('What', { exact: true })).toBeDisabled();
  await shot(page, 'a task’s editor, read by a client');
});

test('an admin sets the project up; the header and the band show it; signing out ends the session', async ({ browser }) => {
  await resetTracker();
  const { page } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  await expect(page.locator('[data-lt-tracker-section="setup"]')).toContainText('Set up the project', { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Tracker', level: 1 })).toBeVisible();

  // The header's (the set-up card offers the same dialog).
  await page.getByRole('banner').getByRole('button', { name: 'Project settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Project settings' });
  await dialog.getByLabel('The project’s name').fill('Northwind booking');
  await dialog.getByLabel('The client', { exact: true }).fill('Northwind');
  await dialog.getByLabel('Week 1 starts').fill(thisMonday());
  await dialog.getByRole('button', { name: '+ Add a hold' }).click();
  await dialog.getByLabel('Hold 1 starts').fill(day(30));
  await dialog.getByLabel('Hold 1 ends').fill(day(37));
  await dialog.getByLabel('Hold 1’s name').fill('Holidays');
  await dialog.getByRole('button', { name: '+ Add a date of the plan’s' }).click();
  await dialog.getByLabel('The plan’s date 1', { exact: true }).fill(day(20));
  await dialog.getByLabel('The plan’s date 1: its name').fill('First customer');
  await shot(page, 'project settings, filled in');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-lt-toast]')).toHaveText('Saved the project’s settings');

  await expect(page.getByRole('heading', { name: 'Northwind booking Tracker', level: 1 })).toBeVisible();
  await expect(page.locator('[data-lt-tracker-section="setup"]')).toHaveCount(0);
  const band = page.locator('[data-lt-tracker-section="band"]');
  await expect(band).toContainText('Northwind booking');
  await expect(band).toContainText('First customer');
  await expect(page.getByRole('tab', { name: /^Current week – 1$/ })).toBeVisible();
  const saved = await call(page, 'GET', '/api/project', undefined, 200);
  expect([saved.name, saved.client, saved.start, saved.holds.length, saved.targets[0].label, saved.version]).toEqual([
    'Northwind booking', 'Northwind', thisMonday(), 1, 'First customer', 1,
  ]);
  await shot(page, 'the project set up: the header and the band');

  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Open the Tracker from Meridian', level: 1 })).toBeVisible();
  expect((await (await page.request.get('/api/me')).json()).person).toBeNull();
  expect((await page.request.get('/api/tracker')).status()).toBe(401);
});
