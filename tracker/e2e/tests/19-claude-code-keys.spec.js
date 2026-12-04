// Flow 19: a key for Claude Code, made, shown once with the command that adds the Tracker, the key working as its
// person, listed by its last 4 characters, never on the page again, and revoked. Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { resetTracker, shot, signedIn } from '../lib/tracker.js';

test('a key for Claude Code is shown once with its command, works as its person, is listed by its last 4, and is revoked', async ({ browser }) => {
  await resetTracker();
  const { page } = await signedIn(browser, { name: 'Dev Lee', role: 'team' });
  await page.getByRole('button', { name: 'Claude Code' }).click();
  const dialog = page.getByRole('dialog', { name: 'Use the Tracker from Claude Code' });
  await expect(dialog).toContainText('No keys yet.');
  // What a key lets Claude Code do: read and comment, and whatever this Tracker's modules add between.
  await expect(dialog.locator('[data-lt-keys-says]')).toContainText('A key lets your own Claude Code read this Tracker');
  await expect(dialog.locator('[data-lt-keys-says]')).toContainText('and comment, as you, with your role.');
  await dialog.getByLabel('Which machine it’s for').fill('Laptop');
  await dialog.getByRole('button', { name: 'Make a key' }).click();
  const command = dialog.locator('[data-lt-mcp-command]');
  // Under this Tracker's own name, for every folder, so a second Tracker added beside it doesn't replace it.
  await expect(command).toContainText(/^claude mcp add --transport http --scope user tracker-127-0-0-1-\d+ http:\/\/127\.0\.0\.1:\d+\/mcp --header "Authorization: Bearer pmp_/);
  await expect(dialog.locator('[data-lt-mcp-remove]')).toHaveText(/^claude mcp remove --scope user tracker-127-0-0-1-\d+$/);
  const key = /Authorization: Bearer (pmp_[0-9a-f]{64})/.exec(await command.textContent())[1];
  await expect(dialog).toContainText('Copy it now: it won’t be shown again.');
  await shot(page, 'a key for Claude Code, shown once with its command');

  const asThem = await page.request.get('/api/me', { headers: { Authorization: `Bearer ${key}`, Cookie: '' } });
  expect((await asThem.json()).person.name).toBe('Dev Lee');

  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(command).toHaveCount(0);
  const listed = dialog.locator('[data-lt-key]');
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText(`Laptop…${key.slice(-4)}`);
  await expect(listed).toContainText('Not used yet', { useInnerText: true });
  await page.reload();
  await page.getByRole('button', { name: 'Claude Code' }).click();
  await expect(dialog.locator('[data-lt-key]')).toHaveCount(1);
  await expect(dialog.locator('[data-lt-key]')).toContainText('Used just now', { timeout: 15_000 });
  expect(await page.content()).not.toContain(key);

  await dialog.getByRole('button', { name: 'Revoke Laptop’s key' }).click();
  const confirm = page.getByRole('dialog', { name: 'Revoke Laptop’s key?' });
  await expect(confirm).toContainText('stops reaching the Tracker at once');
  await confirm.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(dialog).toContainText('No keys yet.');
  const after = await page.request.get('/api/tracker', { headers: { Authorization: `Bearer ${key}`, Cookie: '' } });
  expect(after.status()).toBe(401);
});
