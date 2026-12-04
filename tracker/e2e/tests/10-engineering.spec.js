// Flow 10: Engineering (docs/API.md, "Engineering"), staff only, against the real server fed by the
// collector's batches (e2e/lib/eng.js). The team and admins, at any email, see the
// Engineering tab in a project's Tracker: what the project cost, split by who provides it (what we
// provide against what the client provides), each provider by source, each day by source, every
// line with its CSV, and the team's velocity with Claude Code's use as usage, never a cost. A client
// sees no such tab, and its address says they don't have access.
// The company's Tracker opens on its Portfolio (it has no plan of its own: no plan tab, no + Add), which counts what
// Fernway Studio and Ridgeline Labs pay and leaves the
// client's out, saying so; a project picked opens with every provider; Velocity shows people and,
// apart, agents and bots, with a page per person; it lets in anyone an admin adds, in any role. No cost view
// shows Claude Code's list-price estimate, even when an answer holds one. A Tracker the collector
// never fed says so. What the data covers is no card: a pill at the head of every view says how
// much is collected, in its tone, and drops down the strip and when each table was last sent.
// Every screenshot is also axe's, in light and in dark.
import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { GAP_NOTE, PARTIAL_NOTE, STRAY, monthBack, resetEng, seedEng, slipInEstimate } from '../lib/eng.js';
import { day, resetTracker, shot, signedIn } from '../lib/tracker.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`;

/** No cost view shows Claude Code's list-price estimate: costs are bills alone (the owner, 2026-11-25). */
async function noEstimate(page) {
  for (const section of ['providers', 'tiles', 'daily', 'lines', 'portfolio', 'by-project', 'by-source']) {
    const at = page.locator(`[data-lt-eng-section="${section}"]`);
    if (!(await at.count())) continue;
    await expect(at, section).not.toContainText(STRAY);
    await expect(at, section).not.toContainText('$2,600');
    await expect(at, section).not.toContainText('list-price');
  }
  await expect(page.locator('[data-lt-eng-source="Claude Code"]')).toHaveCount(0);
  await expect(page.locator('[data-lt-legend]').getByText('Claude Code', { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-lt-bar="Claude Code"]')).toHaveCount(0);
}

/** Every month from one day's to another's, `YYYY-MM`. */
function monthsBetween(from, to) {
  const out = [];
  for (let at = `${from.slice(0, 7)}-01`; at.slice(0, 7) <= to.slice(0, 7); at = new Date(Date.UTC(Number(at.slice(0, 4)), Number(at.slice(5, 7)), 1)).toISOString().slice(0, 10)) out.push(at.slice(0, 7));
  return out;
}
const monthWords = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** The seed's sources (e2e/lib/eng.js), in the strip's order as the card drew them: the costs' first, then the work's, then usage. */
const STRIP = [
  ['vendor_costs/Anthropic', 'Anthropic'], ['aws_costs/Fernway Studio', 'AWS (Fernway Studio)'], ['aws_costs/Ridgeline Labs', 'AWS (Ridgeline Labs)'], ['github_ci', 'GitHub Actions'],
  ['vendor_costs/Nimbus', 'Nimbus'], ['vendor_costs/OpenAI', 'OpenAI'], ['vendor_costs/RunPod', 'RunPod'], ['github_code', 'GitHub code'], ['claude_usage', 'Claude Code usage'],
];

/**
 * What the strip shows of the seed over a range, every word the "What the data covers" card showed: its heading, its
 * key, the months, and a row a source, each month's kind, words and note (said to a screen reader; a noted month
 * takes the focus). Ridgeline Labs’ AWS not collected two months ago, Claude Code's use partial this month, GitHub
 * Actions job-level, the rest full.
 */
function seededStrip(from, to) {
  const months = monthsBetween(from, to);
  const cell = (source, m) => {
    if (source === 'aws_costs/Ridgeline Labs' && m === monthBack(2)) return `gap|not collected: ${GAP_NOTE}|0`;
    if (source === 'claude_usage' && m === monthBack(0)) return `partial|partial: ${PARTIAL_NOTE}|0`;
    return `covered|${source === 'github_ci' ? 'job-level' : 'full'}|-1`;
  };
  return {
    heading: 'What the data covers',
    key: ['Collected', 'Partial (counted)', 'Not collected'],
    label: 'What the data covers, by source and month',
    head: ['Source', ...months.map(monthWords)],
    rows: STRIP.map(([source, name]) => [source, name, ...months.map((m) => cell(source, m))]),
  };
}

/** The strip as drawn, in the same shape. */
const stripOf = (scope) => scope.locator('[data-lt-eng-coverage]').evaluate((el) => ({
  heading: el.querySelector('h3')?.textContent,
  key: [...(el.querySelector('h3')?.parentElement?.querySelector('span')?.children ?? [])].map((k) => k.textContent),
  label: el.querySelector('[role=region]')?.getAttribute('aria-label'),
  head: [...el.querySelectorAll('thead th')].map((t) => t.textContent),
  rows: [...el.querySelectorAll('tbody tr')].map((tr) => [tr.getAttribute('data-lt-coverage-source'), tr.querySelector('th')?.textContent, ...[...tr.querySelectorAll('td')].map((td) => `${td.getAttribute('data-lt-coverage-cell')}|${td.textContent}|${td.tabIndex}`)]),
}));

/** When each table was last sent, every table in the page's order (the seed sent them all moments ago). */
const SENT_LATELY = /^Last sent: costs (just now|\d+ minutes ago) · work (just now|\d+ minutes ago) · usage (just now|\d+ minutes ago) · pull requests (just now|\d+ minutes ago) · deploys (just now|\d+ minutes ago) · people (just now|\d+ minutes ago) · projects (just now|\d+ minutes ago)$/;

/**
 * The data's pill at the head of an Engineering view: its words and tone, closed, in the range's row above every card;
 * the old card, the strip and the times sent nowhere on the page until it opens.
 */
async function dataPill(page, words, tone) {
  const pill = page.locator('[data-lt-eng-data-open]');
  await expect(pill).toHaveText(words);
  await expect(pill).toHaveAttribute('data-lt-tone', tone);
  await expect(pill).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('[data-lt-eng-filters] [data-lt-eng-data-open]')).toHaveCount(1);
  await expect(page.locator('[data-lt-eng-section="coverage"], [data-lt-eng-coverage], [data-lt-eng-freshness], [data-lt-eng-data-panel]')).toHaveCount(0);
  const card = page.locator('[data-lt-eng-section]').first();
  if (await card.count()) expect((await pill.boundingBox()).y).toBeLessThan((await card.boundingBox()).y);
  return pill;
}

/** Someone at a staff domain, on the team: they see engineering. */
const STAFF = { name: 'Jo Park', role: 'team', email: 'jo@ours.example' };

test('a staff person sees Engineering: what we provide against what the client provides, by source and day, every line', async ({ browser }) => {
  await resetTracker();
  await seedEng('project');
  const { page } = await signedIn(browser, STAFF);
  await slipInEstimate(page);
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Engineering' })).toBeVisible();
  await page.getByRole('tab', { name: 'Engineering' }).click();
  await expect(page).toHaveURL(/\/engineering$/);
  // What the data covers is no card of its own: a pill at the head of the page, closed, every source live.
  await expect(page.locator('[data-lt-eng-section="providers"]')).toBeVisible();
  await dataPill(page, 'Data: 9 of 9 sources live', 'good');

  // Who provides what: ours and the client's, side by side, unmistakably apart.
  const who = page.locator('[data-lt-eng-section="providers"]');
  await expect(who.locator('[data-lt-eng-side="ours"]')).toContainText('We provide');
  await expect(who.locator('[data-lt-eng-side="theirs"]')).toContainText('Northwind provides');
  await expect(who.locator('[data-lt-eng-side="theirs"]')).toContainText('On its own accounts: GitHub Actions, AWS.');
  // Each side's "~" is its own: ours holds Nimbus's estimated bill, the client's holds none.
  await expect(who.locator('[data-lt-eng-side="ours"]')).toContainText('~$');
  await expect(who.locator('[data-lt-eng-side="theirs"]')).not.toContainText('~');
  await expect(who.locator('[data-lt-split]')).toHaveAttribute('aria-label', /^Who provides it: Fernway Studio \$[\d,.]+ \(\d+%\), Ridgeline Labs \$[\d,.]+ \(\d+%\), Northwind \$[\d,.]+ \(\d+%\)\.$/);
  // A tile per provider, each by source. A bill the vendor reports late is marked; Claude Code billed by an API key is Anthropic's, a cost.
  await expect(page.locator('[data-lt-eng-tile]')).toHaveCount(3);
  const fern = page.locator('[data-lt-eng-tile="Fernway Studio"]');
  await expect(fern.locator('[data-lt-eng-source="Nimbus"]')).toContainText('Estimate');
  await expect(fern.locator('[data-lt-eng-source="Nimbus"]')).toContainText('~$');
  await expect(fern.locator('[data-lt-eng-source="Anthropic"]')).not.toContainText('Estimate');
  await expect(page.locator('[data-lt-eng-tile="client"]')).toContainText('Northwind provides');
  // The list price slipped into the answer is in no cost view.
  await noEstimate(page);
  await shot(page, 'Engineering: who provides what');

  // Each day, by source: a chart per provider on one scale; a day pointed at says every source in it.
  const daily = page.locator('[data-lt-eng-section="daily"]');
  await expect(daily.locator('[data-lt-eng-daily]')).toHaveCount(3);
  await expect(daily.locator('[data-lt-legend]')).toContainText('Anthropic');
  const chart = daily.locator('[data-lt-eng-daily="Fernway Studio"] [data-lt-chart="columns"]');
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width - 30, box.y + box.height / 2);
  await expect(chart.locator('[data-lt-chart-tip]')).toContainText('Anthropic');
  await expect(chart.locator('[data-lt-chart-tip]')).toContainText('in all');
  await shot(page, 'Engineering: each day by source, a day pointed at');
  // From the keyboard too.
  await page.mouse.move(0, 0);
  await chart.focus();
  await page.keyboard.press('ArrowRight');
  await expect(chart.locator('[data-lt-chart-tip]')).toBeVisible();
  // The same numbers as a table.
  await daily.getByText('The numbers, day by day').click();
  await expect(daily.locator('[data-lt-eng-daily-table="client"] caption')).toHaveText('Northwind');

  // Every line, ours first, then the client's, with its CSV: bills alone.
  const lines = page.locator('[data-lt-eng-section="lines"]');
  await expect(lines.locator('tbody tr').first()).toContainText('Fernway Studio');
  await expect(lines.locator('[data-lt-eng-line="client"]').first()).toContainText('Northwind');
  const [file] = await Promise.all([page.waitForEvent('download'), lines.getByRole('button', { name: 'Download CSV' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^engineering-costs-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile(await file.path(), 'utf8');
  expect(csv.replace(/^﻿/, '').split('\r\n')[0]).toBe('Project,Provider,Source,Category,Detail,Quantity,Unit,USD,Estimate');
  expect(csv).toContain('Northwind booking,Northwind,AWS,EC2,northwind-prod');
  expect(csv).toContain('Northwind booking,Fernway Studio,Anthropic,api,Claude Code · ci-review key');
  expect(csv).not.toContain(STRAY);
  await lines.scrollIntoViewIfNeeded();
  await shot(page, 'Engineering: every line');

  // The team's velocity: people apart from agents and bots (the client's developer counted nowhere, said), reviews said even at none, DORA.
  const people = page.locator('[data-lt-eng-people="people"]');
  await expect(people.locator('[data-lt-eng-person]')).toHaveCount(2);
  await expect(page.locator('[data-lt-eng-people="agents"] [data-lt-eng-person]')).toHaveCount(1);
  await expect(page.locator('[data-lt-eng-people="agents"]')).toContainText('claude');
  await expect(people).not.toContainText('claude');
  await expect(page.locator('[data-lt-eng-section="people"]')).toContainText('Not counted: 1 other account');
  await expect(page.locator('[data-lt-stat="Reviews given"]')).toContainText('None given in this range');
  await expect(page.locator('[data-lt-eng-section="dora"]')).toContainText('Time to restore isn’t measured yet.');
  await expect(people.locator('thead')).toContainText('Pushed straight');
  await page.locator('[data-lt-eng-section="output"]').scrollIntoViewIfNeeded();
  await shot(page, 'Engineering: the team’s velocity');
  // Claude Code on the subscription is usage, under velocity: tokens, and its list price labelled as no cost.
  const usage = page.locator('[data-lt-eng-section="usage"]');
  await expect(usage.locator('[data-lt-eng-usage-row]')).toHaveCount(3);
  await expect(usage).toContainText('API list-price equivalent: not a cost (subscription)');
  await expect(usage.locator('[data-lt-stat="Tokens"]')).toBeVisible();
  await usage.scrollIntoViewIfNeeded();
  await shot(page, 'Engineering: Claude Code usage, not a cost');

  // Another range: in the address, the words and every figure with it; a long one in weeks.
  await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: 'Last 90 days' }).click();
  await expect(page).toHaveURL(/\/engineering\?range=90d$/);
  await expect(page.locator('[data-lt-eng-section="daily"]')).toHaveAttribute('data-lt-grain', 'week');
  await expect(page.locator('[data-lt-eng-section="daily"]')).toContainText('Each week, by source');
  // Ridgeline Labs’ AWS wasn't collected two months ago: said on the charts it feeds (costs, never output), its weeks hatched,
  // never drawn as zero; the strip shows it, in words.
  const [y, m] = monthBack(2).split('-');
  const gapMonth = `${MONTHS[Number(m) - 1]} ${y}`;
  await expect(page.locator('[data-lt-eng-section="daily"] [data-lt-gap-note="costs"]')).toContainText(`Not collected: AWS (Ridgeline Labs) (${gapMonth})`);
  await expect(page.locator('[data-lt-eng-section="providers"] [data-lt-gap-note="costs"]')).toContainText('AWS');
  expect(await page.locator('[data-lt-eng-daily="Ridgeline Labs"] [data-lt-gap]').count()).toBeGreaterThan(0);
  await expect(page.locator('[data-lt-eng-section="output"] [data-lt-gap-note]')).toHaveCount(0);
  await expect(page.locator('[data-lt-eng-section="dora"] [data-lt-gap-note]')).toHaveCount(0);
  // The strip is under the pill: Enter opens it, and it holds every word the card held, month by month, and when each
  // table was last sent; a month gone by uncollected is the charts' and the strip's to say, not a fault now.
  const pill = await dataPill(page, 'Data: 9 of 9 sources live', 'good');
  await page.locator('[data-lt-eng-filters]').scrollIntoViewIfNeeded();
  await pill.focus();
  await page.keyboard.press('Enter');
  await expect(pill).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator('[data-lt-eng-data-panel]');
  await expect(panel).toHaveAttribute('id', await pill.getAttribute('aria-controls'));
  await expect(panel).toHaveAttribute('role', 'region');
  await expect(panel.locator('[data-lt-eng-data-says]')).toHaveText(`9 of 9 sources are live: collected in ${monthWords(monthBack(0))} and sent in the last 2 days.`);
  expect(await stripOf(panel)).toEqual(seededStrip(day(-89), day(0)));
  await expect(panel.locator('[data-lt-eng-freshness]')).toHaveText(SENT_LATELY);
  await shot(page, 'Engineering: what the data covers, the last 90 days, under the data pill');
  // Tab goes from the pill into it, a noted month says its note, and Escape closes it with the focus back on the pill.
  await page.keyboard.press('Tab');
  await expect(panel.getByRole('region', { name: 'What the data covers, by source and month' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panel.locator('[data-lt-coverage-source="aws_costs/Ridgeline Labs"] [data-lt-coverage-cell="gap"]')).toBeFocused();
  await expect(panel.locator('[data-lt-chart-tip]')).toContainText(`Not collected: ${GAP_NOTE}`);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(pill).toBeFocused();
  await expect(pill).toHaveAttribute('aria-expanded', 'false');
  // Space opens it too, a second press closes it, and so does a press anywhere outside it.
  await page.keyboard.press(' ');
  await expect(panel).toBeVisible();
  await page.keyboard.press(' ');
  await expect(panel).toHaveCount(0);
  await pill.click();
  await expect(panel).toBeVisible();
  await page.locator('[data-lt-eng-range]').click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('[data-lt-eng-section="coverage"]')).toHaveCount(0);
  await page.locator('[data-lt-eng-section="daily"]').scrollIntoViewIfNeeded();
  const gapAt = page.locator('[data-lt-eng-daily="Ridgeline Labs"] [data-lt-gap]').first();
  await gapAt.scrollIntoViewIfNeeded();
  const gb = await gapAt.boundingBox();
  await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2);
  await expect(page.locator('[data-lt-eng-daily="Ridgeline Labs"] [data-lt-chart-tip]')).toContainText('Not collected: AWS (Ridgeline Labs)');
  await shot(page, 'Engineering: the last 90 days, by week, a gap pointed at');
  await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: 'Custom' }).click();
  const [from, to] = [day(-10), day(-4)];
  await page.getByLabel('From').fill(from);
  await page.getByLabel('to', { exact: true }).fill(to);
  await expect(page).toHaveURL(new RegExp(`/engineering\\?from=${from}&to=${to}$`));
  await expect(page.locator('[data-lt-eng-range]')).toHaveText(`${short(from)}${from.slice(0, 4) === to.slice(0, 4) ? '' : `, ${from.slice(0, 4)}`} – ${short(to)}, ${to.slice(0, 4)}`);
  await expect(page.locator('[data-lt-eng-daily="Fernway Studio"] [data-lt-day]')).toHaveCount(7);
  await shot(page, 'Engineering: a range of one’s own');
});

test('a client sees no Engineering tab, and its address says they don’t have access; the team sees it at any email; the company’s Tracker lets anyone in, in any role', async ({ browser }) => {
  await resetTracker();
  await seedEng('project');
  const { page } = await signedIn(browser, { name: 'Kate Client', role: 'client', email: 'kate@ours.example' });
  await expect(page.getByRole('tab', { name: 'Overall' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Engineering' })).toHaveCount(0);
  await page.goto('/engineering');
  await expect(page.getByRole('heading', { name: 'You don’t have access to this page' })).toBeVisible();
  await expect(page.locator('[data-lt-eng-section]')).toHaveCount(1);
  await expect(page.getByRole('tab', { name: 'Engineering' })).toHaveCount(0);
  expect((await page.request.get('/api/eng/summary')).status()).toBe(403);
  await shot(page, 'Engineering refused to a client');

  // The team, at any email (the owner, 2026-12-01: the role an admin gives decides), sees it.
  const { page: dev } = await signedIn(browser, { name: 'Dee Developer', role: 'team', email: 'dee@northwind.example' });
  await expect(dev.getByRole('tab', { name: 'Engineering' })).toBeVisible();
  expect((await dev.request.get('/api/eng/summary')).status()).toBe(200);

  // The company's Tracker lets in anyone an admin adds, in the role they give, at any email.
  await resetTracker('company');
  const { person: dee } = await signedIn(browser, { name: 'Dee Developer', role: 'team', email: 'dee@northwind.example', server: 'company' });
  expect(dee.abilities).toContain('eng.read');
  const { person: kate } = await signedIn(browser, { name: 'Kate Client', role: 'client', email: 'kate@northwind.example', server: 'company' });
  expect([kate.role, kate.abilities.includes('eng.read')]).toEqual(['client', false]);
});

test('company mode: Portfolio counts ours alone and says the client’s is left out; a project opens with every provider; Velocity', async ({ browser }) => {
  await resetTracker('company');
  await seedEng('company');
  const { page } = await signedIn(browser, { ...STAFF, role: 'admin', server: 'company' });
  await slipInEstimate(page);
  // Its home is the Portfolio: the company's Tracker has no plan of its own, so no plan tab, and no + Add.
  await page.goto('/');
  await expect(page).toHaveURL(/\/portfolio$/);
  await expect(page.getByRole('tab', { name: 'Portfolio' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-lt-eng-section="portfolio"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('tab', { name: 'Velocity' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Engineering' })).toHaveCount(0);
  await expect(page.getByRole('tab'), 'no plan tab, and no module’s').toHaveText(['Portfolio', 'Velocity']);
  await expect(page.getByRole('button', { name: '+ Add' })).toHaveCount(0);
  await page.goto('/week');
  await expect(page).toHaveURL(/\/portfolio$/);
  await page.getByRole('tab', { name: 'Portfolio' }).click();
  await expect(page).toHaveURL(/\/portfolio$/);

  await dataPill(page, 'Data: 9 of 9 sources live', 'good');
  const head = page.locator('[data-lt-eng-section="portfolio"]');
  await expect(head).toContainText('Client-provided costs are left out.');
  await expect(head.locator('[data-lt-eng-left-out]')).toContainText(/\$\d/);
  // No client line anywhere: not in the lines, not in the tiles, not in the days.
  await expect(page.locator('[data-lt-eng-line="client"]')).toHaveCount(0);
  await expect(page.locator('[data-lt-eng-line]').first()).toBeVisible();
  await expect(page.locator('[data-lt-eng-tile="client"]')).toHaveCount(0);
  await expect(page.locator('[data-lt-eng-daily="client"]')).toHaveCount(0);
  await expect(page.locator('[data-lt-eng-section="lines"]')).not.toContainText('northwind-prod');
  // Our spend on the client's project still counts.
  await expect(page.locator('[data-lt-eng-section="by-project"] [data-lt-bar="northwind"]')).toBeVisible();
  await noEstimate(page);
  await shot(page, 'Portfolio: ours alone, the client’s left out');

  await page.locator('[data-lt-eng-section="by-source"]').scrollIntoViewIfNeeded();
  await shot(page, 'Portfolio: by project and by source');

  // Year to date: weeks or months, as long as the year has run.
  await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: 'Year to date' }).click();
  await expect(page).toHaveURL(/\/portfolio\?range=ytd$/);
  await expect(page.locator('[data-lt-eng-section="daily"]')).toContainText(/Each (day|week|month), by source \(ours\)/);
  await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: 'Last 7 days' }).click();
  await expect(page).toHaveURL(/\/portfolio$/);

  // A project picked opens with every provider, the client's own accounts included.
  await page.locator('[data-lt-eng-section="by-project"] [data-lt-bar="northwind"]').getByRole('button').click();
  await expect(page).toHaveURL(/\/portfolio\?project=northwind$/);
  await expect(page.getByRole('heading', { name: 'Northwind booking', level: 2 })).toBeVisible();
  await expect(page.locator('[data-lt-eng-side="theirs"]')).toContainText('Northwind provides');
  await dataPill(page, 'Data: 9 of 9 sources live', 'good');
  await expect(page.locator('[data-lt-eng-tile="client"]')).toBeVisible();
  await noEstimate(page);
  await shot(page, 'Portfolio: one project, every provider');
  await page.getByRole('link', { name: '← Portfolio' }).click();
  await expect(page).toHaveURL(/\/portfolio$/);

  // Velocity: people, agents apart, a page per person; by project, each project's team; the company.
  await page.getByRole('tab', { name: 'Velocity' }).click();
  await expect(page.locator('[data-lt-eng-people="people"] [data-lt-eng-person]')).toHaveCount(3);
  await dataPill(page, 'Data: 9 of 9 sources live', 'good');
  // The company's strip is the same sources' (coverage is no project's), under its pill.
  await page.locator('[data-lt-eng-data-open]').click();
  expect(await stripOf(page.locator('[data-lt-eng-data-panel]'))).toEqual(seededStrip(day(-6), day(0)));
  await shot(page, 'Velocity: what the data covers, under the data pill');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-lt-eng-people="agents"] [data-lt-eng-person]')).toHaveCount(2);
  await page.getByRole('group', { name: 'Company' }).getByRole('button', { name: 'Ridgeline Labs' }).click();
  await expect(page.locator('[data-lt-eng-people="people"] [data-lt-eng-person]')).toHaveCount(1);
  await shot(page, 'Velocity: people, Ridgeline Labs’ alone');
  await page.getByRole('group', { name: 'Company' }).getByRole('button', { name: 'Everyone' }).click();
  await page.locator('[data-lt-eng-people="people"]').getByRole('link', { name: 'Jo Park' }).click();
  await expect(page).toHaveURL(/\/velocity\?login=jo-park$/);
  await expect(page.locator('[data-lt-eng-person-name]')).toHaveText('Jo Park');
  await dataPill(page, 'Data: 9 of 9 sources live', 'good');
  await expect(page.locator('[data-lt-eng-section="their-projects"] [data-lt-bar]')).toHaveCount(2);
  await expect(page.locator('[data-lt-eng-prs] tbody tr').first()).toBeVisible();
  await expect(page.locator('[data-lt-eng-section="usage"] [data-lt-eng-usage-row]')).toHaveCount(2);
  await shot(page, 'Velocity: one person’s page');
  await page.getByRole('link', { name: '← Everyone' }).click();
  await page.getByRole('group', { name: 'Group by' }).getByRole('button', { name: 'Projects' }).click();
  await expect(page).toHaveURL(/\/velocity\?by=project$/);
  await page.locator('[data-lt-eng-people="projects"]').getByRole('link', { name: 'Northwind booking' }).click();
  await expect(page.getByRole('heading', { name: 'Northwind booking: its team' })).toBeVisible();
  await expect(page.locator('[data-lt-eng-people="people"] [data-lt-eng-person]')).toHaveCount(2);
  await shot(page, 'Velocity: a project’s team');
  // The company as a whole: Fernway Studio and Ridgeline Labs, everyone counted together.
  await page.getByRole('link', { name: '← Every project' }).click();
  await page.getByRole('group', { name: 'Group by' }).getByRole('button', { name: 'The company' }).click();
  await expect(page).toHaveURL(/\/velocity\?by=company$/);
  await expect(page.locator('[data-lt-eng-people="companies"] [data-lt-eng-person]')).toHaveCount(2);
  await expect(page.locator('[data-lt-eng-figures] [data-lt-stat="People"]')).toContainText('3');
  await expect(page.locator('[data-lt-eng-section="companies"]')).toContainText('Not counted: 1 other account');
  await shot(page, 'Velocity: the company');
});

test('a Tracker the collector never fed says so, quietly, with when each table was last sent under the data pill', async ({ browser }) => {
  await resetTracker();
  await resetEng('project');
  const { page } = await signedIn(browser, STAFF);
  await page.goto('/engineering');
  const none = page.locator('[data-lt-eng-section="no-data"]');
  await expect(none.getByRole('heading', { name: 'No engineering data yet; the collector hasn’t sent any' })).toBeVisible();
  await expect(none).not.toContainText('Last sent');
  // No collector (a plain install) is said in a few words, never as a fault.
  const pill = await dataPill(page, 'Data: none yet', 'mute');
  await shot(page, 'Engineering before the collector sends anything');
  await pill.click();
  const panel = page.locator('[data-lt-eng-data-panel]');
  await expect(panel.locator('[data-lt-eng-data-says]')).toHaveText('Nothing has been collected yet: the collector hasn’t sent a batch.');
  await expect(panel.locator('[data-lt-eng-freshness]')).toHaveText('Last sent: costs never · work never · usage never · pull requests never · deploys never · people never · projects never');
  await expect(panel.locator('[data-lt-eng-coverage]')).toHaveCount(0);
  await shot(page, 'Engineering before the collector sends anything, the data pill open');
});

/** The summary's answer changed on its way to the page: what a late table or a source not collected looks like. */
async function summaryAs(page, change) {
  await page.unroute('**/api/eng/summary?*');
  await page.route('**/api/eng/summary?*', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: change(await res.json()) });
  });
}

test('the data pill’s states: loading, couldn’t load, a source late, a source not collected, each in its words and tone', async ({ browser }) => {
  await resetTracker();
  await seedEng('project');
  const { page } = await signedIn(browser, STAFF);
  const pill = page.locator('[data-lt-eng-data-open]');
  const panel = page.locator('[data-lt-eng-data-panel]');
  const says = panel.locator('[data-lt-eng-data-says]');
  const month = monthWords(monthBack(0));
  const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

  // Loading: said, and nothing to open until the summary comes.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/eng/summary?*', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/engineering');
  await expect(pill).toHaveText('Data: loading…');
  await expect(pill).toBeDisabled();
  await expect(pill).toHaveAttribute('data-lt-tone', 'mute');
  await expect(pill).not.toHaveAttribute('aria-expanded');
  release();
  await expect(pill).toHaveText('Data: 9 of 9 sources live');
  await expect(pill).toBeEnabled();

  // Claude Code's use not sent in three days: late, a warning; the rest live.
  await summaryAs(page, (s) => ({ ...s, freshness: { ...s.freshness, eng_usage: daysAgo(3) } }));
  await page.goto('/engineering');
  await dataPill(page, 'Data: 8 of 9 sources live, 1 late', 'warn');
  await pill.click();
  await expect(says).toHaveText([`8 of 9 sources are live: collected in ${month} and sent in the last 2 days.`, 'Not sent in over 2 days: Claude Code usage.'].join(''));
  await expect(panel.locator('[data-lt-eng-freshness]')).toContainText('usage 3 days ago');
  await shot(page, 'Engineering: the data pill, a source late');

  // Ridgeline Labs’ AWS not collected this month, nor the last (a month's first days lean on the one before): off, the
  // fault's tone, named.
  const offRidgeline = (s) => ({ ...s, coverage: s.coverage.map((c) => (c.source === 'aws_costs/Ridgeline Labs' && c.month >= monthBack(1) ? { ...c, level: 'none', note: 'no key for this account' } : c)) });
  await summaryAs(page, offRidgeline);
  await page.goto('/engineering');
  await dataPill(page, 'Data: 8 of 9 sources live', 'bad');
  await pill.click();
  await expect(says).toHaveText([`8 of 9 sources are live: collected in ${month} and sent in the last 2 days.`, `Not collected in ${month}: AWS (Ridgeline Labs).`].join(''));
  await expect(panel.locator('[data-lt-coverage-source="aws_costs/Ridgeline Labs"] td').last()).toHaveAttribute('data-lt-coverage-cell', 'gap');
  await shot(page, 'Engineering: the data pill, a source not collected');

  // Both at once: the fault's tone, both said.
  await summaryAs(page, (s) => offRidgeline({ ...s, freshness: { ...s.freshness, eng_usage: daysAgo(3) } }));
  await page.goto('/engineering');
  await dataPill(page, 'Data: 7 of 9 sources live, 1 late', 'bad');

  // The summary refused: the page's own card says so, and the pill says it couldn't load, quietly, and doesn't open.
  await page.unroute('**/api/eng/summary?*');
  await page.route('**/api/eng/summary?*', (route) => route.fulfill({ status: 404, json: { error: 'Not found.' } }));
  await page.goto('/engineering');
  await expect(pill).toHaveText('Data: couldn’t load');
  await expect(pill).toBeDisabled();
  await expect(pill).toHaveAttribute('data-lt-tone', 'mute');
  await shot(page, 'Engineering: the summary couldn’t be loaded, the data pill quiet');
});
