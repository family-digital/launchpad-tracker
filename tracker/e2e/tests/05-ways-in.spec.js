// Flow 05: the other ways in (E2E_STANDINS=1: Google and mail are stand-ins speaking their own protocols, started by
// serve.js). Our team signs in with Google from the signed-out page and lands where they were going, an admin by
// GOOGLE_ADMINS; a teammate who came in by Google has the role People gives them, and Google keeps it. An admin
// invites a client from People; the invite's mail holds a link whose page signs them in once
// (a second use says it didn't work and offers a new one). "Email me a link" on the signed-out page sends an invited
// person a fresh one. In People an admin changes an invited person's role, sends a new link and takes their access,
// while a host app's person's role is shown as theirs. Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { ageEmailLinks, call, freshPage, linkIn, mailTo, resetTracker, shot, signedIn, standIns } from '../lib/tracker.js';

test.beforeEach(() => {
  test.skip(!standIns(), 'needs E2E_STANDINS=1: Google’s and mail’s stand-ins');
});

test('the team signs in with Google from the signed-out page and lands where they were going', async ({ browser }) => {
  await resetTracker();
  const page = await freshPage(browser);
  await page.goto('/week');
  await expect(page.getByRole('heading', { name: 'Open the Tracker from Meridian', level: 1 })).toBeVisible();
  const google = page.getByRole('link', { name: 'Sign in with Google' });
  await expect(google).toHaveAttribute('href', '/sign-in/google?next=%2Fweek');
  await shot(page, 'signed out: the host, Google, and a new link by email');

  await google.click();
  await expect(page.getByRole('heading', { name: 'Sign in with Google (stand-in)' })).toBeVisible();
  await page.getByLabel('Email').fill('ada@ours.example');
  await page.getByLabel('Name').fill('Ada Lovelace');
  await page.getByLabel('Workspace domain').fill('ours.example');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page).toHaveURL(/\/week$/);
  await expect(page.locator('[data-lt-signed-in]')).toHaveText('Ada Lovelace');
  await expect(page.getByRole('button', { name: 'People', exact: true })).toBeVisible();
  await shot(page, 'signed in with Google, an admin by GOOGLE_ADMINS');
});

/** Signs `name` in on a fresh page by Google's stand-in, from the signed-out page. */
async function googleSignIn(browser, { email, name }) {
  const page = await freshPage(browser);
  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in with Google' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Workspace domain').fill('ours.example');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('[data-lt-signed-in]')).toHaveText(name);
  return page;
}

test('a teammate who came in by Google has the role People gives them, and Google keeps it', async ({ browser }) => {
  await resetTracker();
  const ada = await googleSignIn(browser, { email: 'ada@ours.example', name: 'Ada Lovelace' });
  const bo = await googleSignIn(browser, { email: 'bo@ours.example', name: 'Bo Park' });
  await expect(bo.getByRole('button', { name: 'People', exact: true })).toHaveCount(0);

  await ada.getByRole('button', { name: 'People', exact: true }).click();
  const people = ada.getByRole('dialog', { name: 'People' });
  const boRow = people.locator('tr', { hasText: 'Bo Park' });
  await expect(boRow).toContainText('Google');
  await expect(boRow.getByRole('button', { name: 'Remove access for Bo Park' })).toHaveCount(0);
  await shot(ada, 'People: a Google teammate’s role, the admin’s to give');
  await boRow.getByRole('button', { name: 'Bo Park’s role: Team' }).click();
  await ada.getByRole('radio', { name: 'Admin' }).click();
  await expect(ada.locator('[data-lt-toast]')).toHaveText('Bo Park is admin now');

  const again = await googleSignIn(browser, { email: 'bo@ours.example', name: 'Bo Park' });
  await expect(again.getByRole('button', { name: 'People', exact: true })).toBeVisible();
});

test('an admin invites a client from People; the mail’s link signs them in once; their role and access are the admin’s', async ({ browser }) => {
  await resetTracker();
  const { page } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  await signedIn(browser, { name: 'Dev Lee', role: 'team' });
  await call(page, 'PUT', '/api/project', { ifVersion: 0, name: 'Northwind' });
  await page.reload();
  await page.getByRole('button', { name: 'People', exact: true }).click();
  const people = page.getByRole('dialog', { name: 'People' });
  await expect(people.locator('[data-lt-person]')).toHaveCount(2);
  await expect(people.locator('tr', { hasText: 'Dev Lee' })).toContainText('Team · From Meridian');

  await people.getByLabel('Name', { exact: true }).fill('Kate Davies');
  await people.getByLabel('Email', { exact: true }).fill('Kate@Client.example');
  await people.getByRole('button', { name: 'Invite by email', exact: true }).click();
  await expect(people.getByRole('status')).toContainText('A sign-in link is on its way to Kate Davies at kate@client.example.');
  const kateRow = people.locator('tr', { hasText: 'Kate Davies' });
  await expect(kateRow).toContainText('an emailed link');
  await expect(kateRow).toContainText('Not yet');
  await shot(page, 'People: a client invited by email');

  const mail = await mailTo('kate@client.example', /invited you to the Northwind Tracker/);
  expect(mail.text).toContain('Ada Admin invited you to the Northwind Tracker');
  const kate = await freshPage(browser);
  await kate.goto(linkIn(mail));
  await expect(kate.getByRole('heading', { name: 'Sign in to the Tracker', level: 1 })).toBeVisible();
  await shot(kate, 'an emailed link’s page, before it is used');
  await kate.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(kate).toHaveURL(/\/$/);
  await expect(kate.locator('[data-lt-signed-in]')).toHaveText('Kate Davies');
  await expect(kate.getByRole('button', { name: '+ Add', exact: true })).toHaveCount(0);

  const again = await freshPage(browser);
  await again.goto(linkIn(mail));
  await again.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(again.getByRole('heading', { name: 'That link didn’t work', level: 1 })).toBeVisible();
  await expect(again.getByRole('button', { name: 'Email me a link' })).toBeVisible();
  await shot(again, 'an emailed link used twice');

  // Back in People: Kate's role, a new link, and her access taken.
  await kateRow.getByRole('button', { name: 'Kate Davies’s role: Client' }).click();
  await page.getByRole('radio', { name: 'Team' }).click();
  await expect(page.locator('[data-lt-toast]')).toHaveText('Kate Davies is team now');
  await kateRow.getByRole('button', { name: 'New link for Kate Davies' }).click();
  await expect(people.getByRole('status')).toContainText('A sign-in link is on its way to Kate Davies');
  await kateRow.getByRole('button', { name: 'Remove access for Kate Davies' }).click();
  const confirm = page.getByRole('dialog', { name: 'Take Kate Davies’s access away?' });
  await expect(confirm).toContainText('Their tasks and comments stay.');
  await shot(page, 'taking an invited person’s access, asked first');
  await confirm.getByRole('button', { name: 'Remove access' }).click();
  await expect(people.locator('tr', { hasText: 'Kate Davies' })).toHaveCount(0);
  await kate.reload();
  await expect(kate.getByRole('heading', { name: 'Open the Tracker from Meridian', level: 1 })).toBeVisible();
});

test('“Email me a link” from the signed-out page sends an invited person a fresh link', async ({ browser }) => {
  await resetTracker();
  const { page: admin } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  await call(admin, 'POST', '/api/people/invites', { email: 'bo@client.example', name: 'Bo Client', role: 'client' });
  await ageEmailLinks();

  const page = await freshPage(browser);
  await page.goto('/');
  await page.getByLabel('Invited by email? Get a new sign-in link').fill('bo@client.example');
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.locator('[data-lt-link-sent]')).toHaveText('If bo@client.example was invited here, a sign-in link is on its way. It works once, for the next hour.');
  await shot(page, 'a new sign-in link asked for');

  const mail = await mailTo('bo@client.example', /Your sign-in link/);
  await page.goto(linkIn(mail));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('[data-lt-signed-in]')).toHaveText('Bo Client');
});
