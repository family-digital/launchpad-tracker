// Flow 11: phones (the `phone` and `phone-dark` projects: Chrome on Android, 360px wide). Every screen and the main
// dialogs at a phone's width, as an admin who is staff sees them, and the company's Tracker: nothing is wider than the
// screen (the page, its body, its header and its dialogs scroll up and down alone; a wide table or chart scrolls in its
// own box), the header's presses are under Menu, People's form is a field to a row with inputs a finger can use, and
// its error shows only once Add is pressed. Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { resetEng, seedEng } from '../lib/eng.js';
import { flowModules } from '../lib/modules.js';
import { call, day, freshPage, resetTracker, shot, signedIn, thisMonday } from '../lib/tracker.js';

const T = '/api/tracker';
/** An admin at a staff domain: every tab, every press in the header. */
const ADMIN = { name: 'Ada Admin', role: 'admin', email: 'ada@ours.example' };

/** Nothing wider than the screen: the page, the Tracker's body, its header and any dialog open. */
async function fits(page, what) {
  const over = await page.evaluate(() => {
    const said = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth) said.push(`the page is ${doc.scrollWidth}px, the screen ${window.innerWidth}px`);
    for (const el of document.querySelectorAll('#lt-tracker-body, header, [data-lt-backdrop], [role=dialog][aria-modal]')) {
      if (el.scrollWidth > el.clientWidth + 1) said.push(`${el.id || el.getAttribute('data-lt-backdrop') !== null ? el.id || 'the shade' : el.tagName.toLowerCase()} is ${el.scrollWidth}px in ${el.clientWidth}px`);
    }
    return said;
  });
  expect(over, `${what}: nothing wider than the screen`).toEqual([]);
}

/** A press in the header, under Menu. */
async function fromMenu(page, name) {
  const menu = page.getByRole('banner').getByRole('button', { name: 'Menu' });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.locator('[data-lt-menu]').getByRole('button', { name, exact: true }).click();
}

test('a project’s Tracker on a phone: every tab and the main dialogs fit, People’s form a field to a row', async ({ browser }) => {
  test.setTimeout(180_000);
  await resetTracker();
  await resetEng('project');
  await seedEng('project');
  const { page } = await signedIn(browser, ADMIN);
  // What each module this copy has shows on a phone (e2e/lib/modules.js, `phone`): its settings, its fields on the first
  // task and its part of the agent's run go with the plan's, and what it makes is made before the flow opens the Tracker.
  const modules = (await flowModules()).flatMap((m) => (m.phone ? [m.phone] : []));
  await call(page, 'PUT', '/api/project', {
    ifVersion: 0, name: 'Northwind booking', client: 'Northwind', planOwner: 'Sam', start: thisMonday(), summary: 'Booking for Northwind’s travellers',
    targets: [{ date: day(20), label: 'First customer', short: 'First', major: true }],
    ...Object.assign({}, ...modules.map((m) => m.settings ?? {})),
  }, 200);
  const add = (kind, json) => call(page, 'POST', `${T}/${kind}`, json);
  const goal = await add('goals', { name: 'Content pipeline', color: 2, from: day(-7), to: day(14) });
  const first = await add('tasks', { title: 'Import the old audio and its transcripts', goal: goal.id, start: day(-3), end: day(2), status: 'doing', what: 'Every recording since 2019.', ...Object.assign({}, ...modules.map((m) => m.task ?? {})) });
  await add('tasks', { title: 'A late piece with a long enough title to wrap on a phone', goal: goal.id, start: day(-9), end: day(-2) });
  const { key } = await call(page, 'POST', `${T}/agent-key`);
  const run = await fetch(new URL('/api/agent/runs', page.url()), { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'daily', note: 'Nothing new', ...Object.assign({}, ...modules.map((m) => m.run?.({ item: first }) ?? {})) }) });
  expect(run.status).toBe(201);
  await call(page, 'POST', '/api/people/invites', { name: 'Kate Davies-Okonkwo', email: 'kate.davies-okonkwo@northwind-travel.example', role: 'client' });
  for (const m of modules) await m.seed?.(page, { call, item: first });

  // Signed out first: the way in fits too.
  const out = await freshPage(browser);
  await out.goto('/');
  await expect(out.getByRole('heading', { level: 1 })).toBeVisible();
  await fits(out, 'signed out');
  await shot(out, 'a phone: signed out');

  // Each tab. The header's presses are under Menu, the tabs one row that scrolls sideways.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Goals on the road' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('banner').getByRole('button', { name: 'Menu' })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('button', { name: 'People', exact: true })).toHaveCount(0);
  await fits(page, 'Overall');
  await shot(page, 'a phone: Overall');
  for (const [path, ready] of [
    ['/week', page.locator('[data-lt-tracker-section="week"]')],
    ['/scope', page.locator('[data-lt-scope="pieces"]')],
    ...modules.flatMap((m) => m.pages ?? []).map(([path, selector]) => [path, page.locator(selector)]),
    ['/engineering', page.locator('[data-lt-eng-section="lines"]')],
  ]) {
    await page.goto(path);
    await expect(ready).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('tab', { selected: true })).toBeInViewport();
    await fits(page, path);
    await shot(page, `a phone: ${path}`);
  }

  // Menu opens to the header's presses, and Escape closes it.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Goals on the road' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
  const menu = page.locator('[data-lt-menu]');
  for (const name of ['Claude Code', 'People', 'Project settings', 'Sign out']) await expect(menu.getByRole('button', { name, exact: true })).toBeVisible();
  // Help, staff's, is a link to the team guide among them, a full row like the rest.
  await expect(menu.getByRole('link', { name: 'Help: the team guide (opens in a new tab)' })).toHaveAttribute('href', 'https://guide.example.com/tracker.html');
  await expect(menu.locator('[data-lt-signed-in]')).toHaveText('Ada Admin');
  await fits(page, 'the menu');
  await shot(page, 'a phone: the header’s menu');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // People: a field to a row, each input wide enough for a finger; the error only once Add is pressed, gone on a change.
  await fromMenu(page, 'People');
  const people = page.getByRole('dialog', { name: 'People' });
  await expect(people.locator('[data-lt-person]').first()).toBeVisible();
  await expect(people.getByRole('alert')).toHaveCount(0);
  const name = people.getByLabel('Name', { exact: true });
  const email = people.getByLabel('Email', { exact: true });
  for (const input of [name, email]) expect((await input.boundingBox()).width, 'an input of People’s form').toBeGreaterThanOrEqual(200);
  expect((await email.boundingBox()).y, 'Email is under Name').toBeGreaterThan((await name.boundingBox()).y + 20);
  await expect(people.locator('[data-lt-person]', { hasText: 'collector' })).toContainText('Collector (automated)');
  await fits(page, 'People');
  await shot(page, 'a phone: People');
  await people.getByRole('button', { name: 'Add with password', exact: true }).click();
  await expect(people.getByRole('alert')).toHaveText('Give their name.');
  await name.fill('Dev Lee');
  await expect(people.getByRole('alert')).toHaveCount(0);
  await people.getByRole('button', { name: 'Done' }).click();
  await expect(people).toHaveCount(0);

  for (const [press, dialog] of [['Project settings', 'Project settings'], ['Claude Code', 'Use the Tracker from Claude Code']]) {
    await fromMenu(page, press);
    const open = page.getByRole('dialog', { name: dialog });
    await expect(open).toBeVisible();
    await fits(page, dialog);
    await shot(page, `a phone: ${dialog}`);
    await page.keyboard.press('Escape');
    await expect(open).toHaveCount(0);
  }
  // + Add stays in the header: the editor.
  await page.getByRole('banner').getByRole('button', { name: '+ Add' }).click();
  const editor = page.getByRole('dialog', { name: 'Add a task' });
  await expect(editor).toBeVisible();
  await fits(page, 'the editor');
  await shot(page, 'a phone: adding a task');
});

test('the company’s Tracker on a phone opens on the Portfolio, and Velocity fits', async ({ browser }) => {
  await resetTracker('company');
  await resetEng('company');
  await seedEng('company');
  const { page } = await signedIn(browser, { ...ADMIN, name: 'Jo Park', email: 'jo@ours.example', server: 'company' });
  await page.goto('/');
  await expect(page).toHaveURL(/\/portfolio$/);
  await expect(page.locator('[data-lt-eng-section="portfolio"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('tab', { name: 'Overall' })).toHaveCount(0);
  await fits(page, 'Portfolio');
  await shot(page, 'a phone: the company’s Portfolio');
  await page.getByRole('tab', { name: 'Velocity' }).click();
  await expect(page.locator('[data-lt-eng-people="people"]')).toBeVisible({ timeout: 30_000 });
  await fits(page, 'Velocity');
  await shot(page, 'a phone: Velocity');
});
