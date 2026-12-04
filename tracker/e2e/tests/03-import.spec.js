// Flow 03: importing the artifact from the Tracker's page. With the Tracker empty,
// an admin finds "Import from the artifact" in its empty state, picks a small daily copy, sees its people matched to
// the team by first name (Lena to themself, Omar to no one), imports it with no question, and reads what came in and
// the owner left empty; the road shows the imported goals. A second import, from the foot of Overall, asks before
// replacing. Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { flowModules } from '../lib/modules.js';
import { call, resetTracker, shot, signedIn } from '../lib/tracker.js';

const COPY = new URL('../fixtures/artifact-small.json', import.meta.url).pathname;

test('an admin imports the artifact from the page: people matched, what came in said, and a second import asks before replacing', async ({ browser }) => {
  await resetTracker();
  // What the modules this copy has add to the import's sentences, after the plan's kinds (e2e/lib/modules.js).
  const theirs = (await flowModules()).map((m) => m.importWords ?? '').join('');
  const { page, person: lena } = await signedIn(browser, { name: 'Lena Park', role: 'admin' });
  await page.goto('/');

  const empty = page.locator('[data-lt-tracker-section="import-empty"]');
  await expect(empty).toContainText('Nothing here yet: import the artifact’s latest copy', { timeout: 30_000 });
  await empty.getByRole('button', { name: 'Import from the artifact' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import from the artifact' });
  await dialog.getByLabel('The artifact’s daily copy (.json)').setInputFiles(COPY);
  await expect(dialog).toContainText(`artifact-small.json: 2 goals, 3 tasks, 1 date${theirs}.`);
  const people = dialog.locator('[data-lt-import-people]');
  await expect(people.getByRole('button', { name: /^Lena is: Lena Park$/ })).toBeVisible();
  await expect(people.getByRole('button', { name: /^Omar is: No one$/ })).toBeVisible();
  await expect(dialog).not.toContainText('The Tracker holds data already');
  await shot(page, 'importing the artifact: its people matched');

  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toContainText(`Imported 2 goals, 3 tasks, 1 date${theirs} and 0 runs.`);
  await expect(dialog.locator('[data-lt-left-empty]')).toContainText('Task t-omar-later: owner omar matched to no one on the team, left empty.');
  await shot(page, 'the artifact imported, an owner left empty');
  await dialog.getByRole('button', { name: 'Done' }).click();

  await expect(page.locator('#goal-row-g-first')).toContainText('The first stretch');
  await expect(page.locator('#goal-row-g-later')).toContainText('Later work');
  const read = await call(page, 'GET', '/api/tracker', undefined, 200);
  expect(read.tasks.find((t) => t.id === 't-lena-first').owner).toBe(lena.id);
  expect(read.tasks.find((t) => t.id === 't-omar-later').owner).toBeNull();

  // Again, from the foot of Overall: the Tracker holds data now, so it asks before replacing.
  await page.locator('[data-lt-tracker-section="import"]').getByRole('button', { name: 'Import from the artifact' }).click();
  await dialog.getByLabel('The artifact’s daily copy (.json)').setInputFiles(COPY);
  await expect(dialog).toContainText('The Tracker holds data already: importing replaces all of it, comments and the agent’s runs included.');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Replace the Tracker?' });
  await expect(confirm).toBeVisible();
  await shot(page, 'a second import asks before replacing');
  await confirm.getByRole('button', { name: 'Replace and import' }).click();
  await expect(dialog).toContainText(`Imported 2 goals, 3 tasks, 1 date${theirs} and 0 runs.`);
});
