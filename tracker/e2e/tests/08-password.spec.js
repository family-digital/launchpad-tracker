// Flow 08: signing in with an email and a password, as whoever runs the Tracker set one (scripts/set-password.js);
// then an admin adding a teammate with a password the Tracker makes, and the teammate changing it.
// From the signed-out page a wrong password says only that the two don't match, and the right one opens the
// Tracker where the address was going, as the admin the password was set for. Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { freshPage, resetTracker, setPassword, shot } from '../lib/tracker.js';

test('a person given a password signs in with it from the signed-out page and lands where they were going', async ({ browser }) => {
  await resetTracker();
  setPassword({ email: 'robin@studio.example', name: 'Robin', role: 'admin', password: 'a long enough passphrase' });
  const page = await freshPage(browser);
  await page.goto('/week');
  const form = page.locator('[data-lt-password]');
  await expect(form.getByText('Have a password here? Sign in with it')).toBeVisible();
  await form.getByLabel('Email').fill('Robin@Studio.example');
  await form.getByLabel('Password').fill('not the password at all');
  await form.getByRole('button', { name: 'Sign in' }).click();
  await expect(form.getByRole('alert')).toHaveText('That email and password don’t match.');
  await expect(form.getByLabel('Password')).toHaveValue('');
  await shot(page, 'signed out: a wrong password, said plainly');

  await form.getByLabel('Password').fill('a long enough passphrase');
  await form.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/week$/);
  await expect(page.locator('[data-lt-signed-in]')).toHaveText('Robin');
  await expect(page.getByRole('button', { name: 'People', exact: true })).toBeVisible();
  await shot(page, 'signed in with a password, an admin');
});

test('an admin adds a teammate with a password, shown once; the teammate signs in with it and changes it', async ({ browser }) => {
  await resetTracker();
  setPassword({ email: 'robin@studio.example', name: 'Robin', role: 'admin', password: 'a long enough passphrase' });
  const page = await freshPage(browser);
  await page.goto('/');
  const signIn = page.locator('[data-lt-password]');
  await signIn.getByLabel('Email').fill('robin@studio.example');
  await signIn.getByLabel('Password').fill('a long enough passphrase');
  await signIn.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('[data-lt-signed-in]')).toHaveText('Robin');

  await page.getByRole('button', { name: 'People', exact: true }).click();
  const people = page.getByRole('dialog', { name: 'People' });
  await people.getByLabel('Name', { exact: true }).fill('Kate Davies');
  await people.getByLabel('Email', { exact: true }).fill('Kate@Studio.example');
  await people.getByRole('button', { name: 'Add with password', exact: true }).click();
  const made = people.locator('[data-lt-password-made]');
  await expect(made).toContainText('Give Kate Davies this password: it won’t be shown again. They sign in here with kate@studio.example');
  const password = await made.getByLabel('Kate Davies’s password').inputValue();
  expect(password).toMatch(/^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/);
  const kateRow = people.locator('tr', { hasText: 'Kate Davies' });
  await expect(kateRow).toContainText('a password');
  await expect(kateRow.getByRole('button', { name: 'New password for Kate Davies' })).toBeVisible();
  await shot(page, 'People: a teammate added with a password, shown once');
  await people.getByRole('button', { name: 'Done' }).click();

  const kate = await freshPage(browser);
  await kate.goto('/');
  const kateSignIn = kate.locator('[data-lt-password]');
  await kateSignIn.getByLabel('Email').fill('kate@studio.example');
  await kateSignIn.getByLabel('Password').fill(password);
  await kateSignIn.getByRole('button', { name: 'Sign in' }).click();
  await expect(kate.locator('[data-lt-signed-in]')).toHaveText('Kate Davies');

  await kate.getByRole('button', { name: 'Password', exact: true }).click();
  const change = kate.getByRole('dialog', { name: 'Change your password' });
  await change.getByLabel('Current password').fill('not it at all, no');
  await change.getByLabel(/^New password \(/).fill('kate’s own passphrase');
  await change.getByLabel('New password again').fill('kate’s own passphrase');
  await change.getByRole('button', { name: 'Change password' }).click();
  await expect(change.getByRole('alert')).toHaveText('That isn’t your current password.');
  await shot(kate, 'Change your password: the current one wrong');
  await change.getByLabel('Current password').fill(password);
  await change.getByRole('button', { name: 'Change password' }).click();
  await expect(change).toBeHidden();
  await expect(kate.locator('[data-lt-toast]')).toHaveText('Your password is changed');

  await kate.getByRole('button', { name: 'Sign out' }).click();
  await kateSignIn.getByLabel('Email').fill('kate@studio.example');
  await kateSignIn.getByLabel('Password').fill('kate’s own passphrase');
  await kateSignIn.getByRole('button', { name: 'Sign in' }).click();
  await expect(kate.locator('[data-lt-signed-in]')).toHaveText('Kate Davies');
});
