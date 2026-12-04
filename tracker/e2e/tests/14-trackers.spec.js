// Flow 14: every Tracker of ours, as one product. The run's two
// Trackers are given the same list (e2e/serve.js): the company's, Northwind's (this project's), and two no flow opens.
// The team and admins, at any email, have "Switch Tracker" in the header (under Menu on a phone): this
// Tracker marked, every other a link that opens in the same tab, where that Tracker signs them in on its own. The
// company's Tracker opens on its Portfolio with the front door: every project's Tracker, whether a client reads it,
// and its PRs merged this week. A client sees neither, and is sent no list. On the
// desktop in light and dark, and on a phone in light and dark; axe checks every screenshot.
import { expect, test } from '@playwright/test';

import { resetEng, seedEng } from '../lib/eng.js';
import { resetTracker, shot, signedIn, state } from '../lib/tracker.js';

const isPhone = (page) => page.viewportSize().width < 640;
const STAFF = { name: 'Jo Park', role: 'team', email: 'jo@ours.example' };

/** "Switch Tracker" opened, from the header or, on a phone, from under Menu: its list. */
async function openSwitcher(page) {
  const banner = page.getByRole('banner');
  if (isPhone(page)) {
    await banner.getByRole('button', { name: 'Menu' }).click();
    await expect(banner.locator('[data-lt-menu]')).toBeVisible();
  }
  const press = banner.getByRole('button', { name: 'Switch Tracker' });
  await expect(press).toHaveAttribute('aria-expanded', 'false');
  await press.click();
  await expect(press).toHaveAttribute('aria-expanded', 'true');
  const list = banner.getByRole('navigation', { name: 'Our Trackers' });
  await expect(list).toBeVisible();
  return { press, list };
}

/** Nothing wider than the screen on a phone. */
async function fits(page, what) {
  if (!isPhone(page)) return;
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(width[0], `${what}: the page is no wider than the screen`).toBeLessThanOrEqual(width[1]);
}

test('staff switch Trackers from the header: this one marked, every other a link in the same tab', async ({ browser }) => {
  await resetTracker();
  await resetTracker('company');
  const { page } = await signedIn(browser, STAFF);
  await page.goto('/');
  await expect(page.locator('[data-lt-tracker-view="overall"]')).toBeVisible();
  const { press, list } = await openSwitcher(page);
  await expect(list.locator('[data-lt-switcher-tracker]')).toHaveCount(4);
  // This Tracker, marked and no link; the others in the list's order, each its own address, a client's said so.
  const here = list.locator('[data-lt-current]');
  await expect(here).toHaveAttribute('aria-current', 'page');
  await expect(here).toContainText('Northwind');
  await expect(here).toContainText('This Tracker');
  await expect(here).toContainText('Client');
  await expect(list.getByRole('link')).toHaveText([/Example Studio \(Portfolio, Velocity\)/, /Launchpad/, /Acme.*Client/]);
  const company = list.getByRole('link', { name: /Example Studio/ });
  await expect(company).toHaveAttribute('href', state('company').appUrl);
  await expect(company).not.toHaveAttribute('target', /.*/);
  await expect(list).toContainText('Each Tracker signs you in on its own');
  await fits(page, 'the switcher open');
  await shot(page, isPhone(page) ? 'a phone: Switch Tracker, under Menu' : 'Switch Tracker, open');

  // On the desktop, Escape closes it and gives the focus back.
  if (!isPhone(page)) {
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(press).toBeFocused();
    await openSwitcher(page);
  }

  // A press goes there in this tab: the company's Tracker, which signs staff in on its own (an internal Tracker, as
  // our overlays set it up: its own sign-in page, Google first).
  const pages = page.context().pages().length;
  await page.getByRole('banner').getByRole('link', { name: /Example Studio/ }).click();
  await expect(page).toHaveURL(`${state('company').appUrl}/`);
  expect(page.context().pages().length, 'no new tab').toBe(pages);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in to the Tracker');
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
});

test('the company’s Tracker opens on its front door: every project’s Tracker, whether a client reads it, and its week', async ({ browser }) => {
  await resetTracker('company');
  await resetEng('company');
  await seedEng('company');
  const { page } = await signedIn(browser, { ...STAFF, role: 'admin', server: 'company' });
  await page.goto('/');
  await expect(page).toHaveURL(/\/portfolio$/);
  const door = page.locator('[data-lt-front-door]');
  await expect(door.getByRole('heading', { name: 'Project Trackers' })).toBeVisible();
  // Every Tracker but the company's own (where the person is), in the list's order.
  await expect(door.getByRole('link')).toHaveCount(3);
  await expect(door.locator('[data-lt-front-door-tracker]')).toHaveText([/Northwind.*Client/, /Launchpad.*Internal/, /Acme.*Client/]);
  await expect(door.getByRole('link', { name: /Northwind/ })).toHaveAttribute('href', state().appUrl);
  // Its week, from the company's own engineering data; a Tracker with no project there says nothing.
  await expect(door.locator('[data-lt-front-door-tracker="northwind"] [data-lt-front-door-activity]')).toHaveText(/^(\d+ PRs?|No PRs) merged in the last 7 days$/, { timeout: 30_000 });
  await expect(door.locator('[data-lt-front-door-tracker="launchpad"] [data-lt-front-door-activity]')).toHaveText(/merged in the last 7 days$/);
  await expect(door.locator('[data-lt-front-door-tracker="acme"] [data-lt-front-door-activity]')).toHaveCount(0);
  // The Portfolio is still under it.
  await expect(page.locator('[data-lt-eng-section="portfolio"]')).toBeVisible({ timeout: 30_000 });
  await fits(page, 'the front door');
  await shot(page, isPhone(page) ? 'a phone: the company’s front door' : 'The company’s front door');

  // The header's switcher is here too, the company's own marked.
  const { list } = await openSwitcher(page);
  await expect(list.locator('[data-lt-current]')).toContainText('Example Studio (Portfolio, Velocity)');
  await shot(page, isPhone(page) ? 'a phone: Switch Tracker on the company’s' : 'Switch Tracker on the company’s');

  // A press opens the project's own Tracker, in this tab.
  await page.keyboard.press('Escape');
  if (isPhone(page)) await expect(page.locator('[data-lt-menu]')).toHaveCount(0);
  await door.getByRole('link', { name: /Northwind/ }).click();
  await expect(page).toHaveURL(`${state().appUrl}/`);
});

test('a client sees no switcher and is sent no list, whatever their email; the team is sent it at any email', async ({ browser }) => {
  await resetTracker();
  const { page: dev } = await signedIn(browser, { name: 'Dev Lee', role: 'team', email: 'dev@northwind.example' });
  const devMe = await (await dev.request.get('/api/me')).json();
  expect(devMe.person.abilities).toContain('trackers.read');
  expect(Array.isArray(devMe.trackers)).toBe(true);
  await dev.context().close();
  for (const who of [{ name: 'Kate Client', role: 'client', email: 'kate@northwind.example' }, { name: 'Kim Client', role: 'client', email: 'kim@ours.example' }]) {
    const { page } = await signedIn(browser, who);
    const me = await (await page.request.get('/api/me')).json();
    expect(me.person.abilities, who.name).not.toContain('trackers.read');
    expect('trackers' in me, `${who.name}: no list sent`).toBe(false);
    await page.goto('/');
    await expect(page.locator('[data-lt-tracker-view="overall"]')).toBeVisible();
    const banner = page.getByRole('banner');
    if (isPhone(page)) {
      await banner.getByRole('button', { name: 'Menu' }).click();
      await expect(banner.locator('[data-lt-menu]')).toBeVisible();
    }
    await expect(banner.getByRole('button', { name: 'Switch Tracker' })).toHaveCount(0);
    await expect(page.locator('[data-lt-switcher]')).toHaveCount(0);
    // No other Tracker is named anywhere on the page.
    for (const other of ['Acme', 'Launchpad', 'Example Studio (Portfolio']) await expect(page.locator('body')).not.toContainText(other);
    if (who.name === 'Kate Client') await shot(page, isPhone(page) ? 'a phone: a client’s Menu, no switcher' : 'A client’s header, no switcher');
    await page.context().close();
  }
});
