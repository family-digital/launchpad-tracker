// Flow 09: the Scope tab. Every piece of the scope with its specification, broken apart by goal, status, owner,
// risk and the month due; searched; a piece opened to the whole of it. Then By when: the milestones and the work in
// one list in date order, a press on the work opening its editor. Every screenshot is also axe's.
import { expect, test } from '@playwright/test';

import { call, day, resetTracker, shot, signedIn } from '../lib/tracker.js';

const T = '/api/tracker';

test('the scope tab: every piece, broken apart, and what is owed by when', async ({ browser }) => {
  await resetTracker();
  const { page, person: ada } = await signedIn(browser, { name: 'Ada Admin', role: 'admin' });
  const add = (kind, json) => call(page, 'POST', `${T}/${kind}`, json);
  const accounts = await add('goals', { name: 'Accounts', color: 2, order: 1 });
  const payments = await add('goals', { name: 'Payments', color: 4, order: 2 });
  await add('dates', { kind: 'milestone', title: 'Designs handed over', target: day(3) });
  const signIn = await add('tasks', { title: 'Sign-in by emailed link', what: 'A link by email signs a traveler in.\nIt works once and for fifteen minutes.', goal: accounts.id, owner: ada.id, status: 'done', end: day(-5), risk: 1, doneCheck: 'the sign-in flow passes', result: 'It passes', resultOn: day(-5) });
  const checkout = await add('tasks', { title: 'Card checkout', what: 'Cards are charged through the payment provider.', goal: payments.id, status: 'doing', end: day(10), risk: 3 });
  await add('tasks', { title: 'Refunds', goal: payments.id, end: day(20), risk: 3 });
  await add('tasks', { title: 'A late piece', goal: payments.id, end: day(-2) });

  await page.goto('/scope');
  const pieces = page.locator('[data-lt-scope="pieces"]');
  await expect(pieces).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveTitle(/^Scope · /);
  await expect(page.locator('[data-lt-tracker-section="scope"]')).toContainText('4 pieces · 1 done · 1 in progress · 1 past their day');
  const groups = () => pieces.locator('[data-lt-scope-group]').evaluateAll((els) => els.map((e) => `${e.dataset.ltScopeGroup}: ${e.querySelectorAll('[data-lt-piece]').length}`));
  expect(await groups()).toEqual(['Accounts: 1', 'Payments: 3']);
  await shot(page, 'the scope by goal');

  // Broken apart another way, each piece is in one group.
  const by = page.getByRole('group', { name: 'Break the scope apart by' });
  await by.getByRole('button', { name: 'Status', exact: true }).click();
  expect(await groups()).toEqual(['Not started: 2', 'In progress: 1', 'Done: 1']);
  await by.getByRole('button', { name: 'Risk', exact: true }).click();
  expect(await groups()).toEqual(['Risk 3: 2', 'Risk 1: 1', 'No risk set: 1']);
  await by.getByRole('button', { name: 'Owner', exact: true }).click();
  expect(await groups()).toEqual(['Ada Admin: 1', 'No owner: 3']);

  // A piece opens to the whole of it; a search and Hide done leave pieces out.
  await pieces.locator(`[data-lt-piece="${signIn.id}"]`).getByRole('button', { name: /Sign-in by emailed link/ }).click();
  const detail = pieces.locator(`[data-lt-piece-detail="${signIn.id}"]`);
  await expect(detail).toContainText('It works once and for fifteen minutes.');
  await expect(detail).toContainText('Done when the sign-in flow passes');
  await expect(detail).toContainText('It passes');
  await shot(page, 'a piece of the scope, opened');
  await page.getByRole('searchbox', { name: 'Search the scope' }).fill('payment provider');
  expect(await groups()).toEqual(['No owner: 1']);
  await page.getByRole('searchbox', { name: 'Search the scope' }).fill('');
  await page.getByRole('checkbox', { name: 'Hide done' }).check();
  expect(await groups()).toEqual(['No owner: 3']);
  await page.getByRole('checkbox', { name: 'Hide done' }).uncheck();

  // By when: the milestones and the work, in date order.
  await page.getByRole('group', { name: 'What to show' }).getByRole('button', { name: 'By when', exact: true }).click();
  const when = page.locator('[data-lt-scope="when"]');
  const owed = () => when.locator('[data-lt-owed]').evaluateAll((els) => els.map((e) => `${e.dataset.ltOwed.split(':')[0]} ${e.querySelector('span:nth-child(2)').textContent}`));
  expect(await owed()).toEqual(['work Sign-in by emailed link', 'work A late piece', 'milestone Designs handed over', 'work Card checkout', 'work Refunds']);
  await expect(when.locator('[data-lt-owed^="work:"]', { hasText: 'A late piece' })).toContainText('Past its day');
  await shot(page, 'what is owed by when');
  await page.getByRole('checkbox', { name: 'The work' }).uncheck();
  expect(await owed()).toEqual(['milestone Designs handed over']);

  // A press on the work opens its editor.
  await page.getByRole('checkbox', { name: 'The work' }).check();
  await when.locator(`[data-lt-owed="work:${checkout.id}"]`).click();
  await expect(page.getByRole('dialog', { name: 'Edit a task' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Edit a task' })).toHaveCount(0);
});
