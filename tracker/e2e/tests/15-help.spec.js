// Flow 15: what the team guide found missing or misleading: help, the sign-in page, and words
// that say what is on. Help, a link to the team guide, is the team's and admins': in the header for them at any
// email, never a client's (whatever their email), and not on a client Tracker's sign-in page. An internal Tracker's
// sign-in page (the company's here, as our overlays set it) puts signing in first, says where its host's link goes,
// and shows Help; a client signed in there is sent none. Where the
// weekday agent has no key, the parts it fills say it isn't set up; with one, that it hasn't run yet. Every
// screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { call, freshPage, hostLink, resetTracker, shot, signedIn, standIns } from '../lib/tracker.js';

const GUIDE = 'https://guide.example.com/tracker.html';
const HELP = 'Help: the team guide (opens in a new tab)';

test('Help is the team’s and admins’: in the header for them at any email, never a client’s; not on a client Tracker’s sign-in page', async ({ browser }) => {
  await resetTracker();
  const { page: sam } = await signedIn(browser, { name: 'Sam Staff', role: 'team', email: 'sam@ours.example' });
  const help = sam.getByRole('banner').getByRole('link', { name: HELP });
  await expect(help).toHaveAttribute('href', GUIDE);
  await expect(help).toHaveAttribute('target', '_blank');
  await expect(help).toHaveAttribute('rel', 'noopener noreferrer');
  await shot(sam, 'Help in the header, for staff');

  for (const who of [{ name: 'Ada Admin', role: 'admin', email: 'ada@ours.example' }, { name: 'Dee Developer', role: 'team', email: 'dee@northwind.example' }]) {
    const { page } = await signedIn(browser, who);
    await expect(page.getByRole('banner').getByRole('link', { name: HELP }), who.name).toBeVisible();
  }
  const { page: kate } = await signedIn(browser, { name: 'Kate Client', role: 'client', email: 'kate@ours.example' });
  await expect(kate.getByRole('heading', { name: 'Goals on the road' })).toBeVisible({ timeout: 30_000 });
  await expect(kate.locator('[data-lt-help]')).toHaveCount(0);

  const out = await freshPage(browser);
  await out.goto('/');
  await expect(out.getByRole('heading', { name: 'Open the Tracker from Meridian', level: 1 })).toBeVisible();
  await expect(out.locator('[data-lt-help]')).toHaveCount(0);
});

test('an internal Tracker’s sign-in page: signing in comes first, its host’s link says where it goes, and Help is there', async ({ browser }) => {
  test.skip(!standIns(), 'needs E2E_STANDINS=1: Google’s stand-in');
  await resetTracker('company');
  const page = await freshPage(browser, 'company');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in to the Tracker', level: 1 })).toBeVisible();
  await expect(page.getByText('Our team signs in with Google. Anyone an admin added signs in below, with a password or an emailed link.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toHaveClass(/lt-primary/);
  await expect(page.locator('[data-lt-password]').getByRole('button', { name: 'Sign in', exact: true })).toHaveClass(/lt-out/);
  await expect(page.getByRole('link', { name: 'Open Meridian' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Go to Meridian' })).toHaveAttribute('href', 'https://app.example.com/office');
  await expect(page.getByText('It doesn’t sign you in here.')).toBeVisible();
  await expect(page.getByRole('link', { name: HELP })).toHaveAttribute('href', GUIDE);
  await shot(page, 'an internal Tracker’s sign-in page');

  // A link used twice says to sign in again here, not at the host.
  const link = hostLink({ name: 'Jo Park', role: 'team', email: 'jo@ours.example', server: 'company' });
  await (await freshPage(browser, 'company')).goto(link);
  const again = await freshPage(browser, 'company');
  await again.goto(link);
  await expect(again.getByRole('heading', { name: 'That link didn’t work', level: 1 })).toBeVisible();
  await expect(again.getByText(/each link works once\. Sign in again below\./)).toBeVisible();

  // A client signed in there is sent no guide.
  const { page: client } = await signedIn(browser, { name: 'Kate Client', role: 'client', email: 'kate@northwind.example', server: 'company' });
  expect((await (await client.request.get('/api/me')).json()).help).toBeNull();
});

test('where the weekday agent has no key, the parts it fills say it isn’t set up; with one, that it hasn’t run yet', async ({ browser }) => {
  await resetTracker();
  const { page } = await signedIn(browser, { name: 'Ada Admin', role: 'admin', email: 'ada@ours.example' });
  await page.goto('/week');
  await expect(page.getByText('The weekday agent that reads the pull requests isn’t set up on this Tracker.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('The weekday agent that drafts the week from Monday’s meeting isn’t set up on this Tracker.')).toBeVisible();

  await call(page, 'POST', '/api/tracker/agent-key');
  await page.goto('/week');
  await expect(page.locator('[data-lt-tracker-section="since"]')).toContainText('The weekday agent hasn’t run yet.');
});
