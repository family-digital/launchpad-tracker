// Engineering's data for the browser flows, sent as the collector sends it (docs/API.md,
// "Engineering"): a key made by scripts/collector-key.js, then a batch a table to
// `POST /api/eng/batch`, over the last six weeks. The names are made up: Northwind is the
// client (its Tracker the project's, ENG_PROJECT=northwind), the rest are ours. Costs are bills
// alone; Claude Code on the subscription is usage (eng_usage), its list price never a cost.
import { spawnSync } from 'node:child_process';

import { expect } from '@playwright/test';
import pg from 'pg';

import { state } from './tracker.js';

const DAY = 86_400_000;
/** A day `offset` days from today (UTC, as the browser's in the flows), `YYYY-MM-DD`. */
const dayAt = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
/** Every day the flows may ask about: six weeks back, and tomorrow (the server's today is Eastern). */
export const SEED_FROM = dayAt(-42);
export const SEED_TO = dayAt(1);
const DAYS = Array.from({ length: 44 }, (_, i) => dayAt(i - 42));

/** A number for a day and a name, the same every run: 0 to 1. */
const noise = (day, name) => {
  let h = 2166136261;
  for (const c of `${day}|${name}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000;
};
const cents = (n) => Math.round(n * 100) / 100;
/** The month `back` months before this one (UTC), `YYYY-MM`. */
export const monthBack = (back) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
};

export const PROJECTS = [
  { id: 'northwind', name: 'Northwind booking', client: 'Northwind', owner: 'Fernway Studio', shared: false },
  { id: 'launchpad', name: 'Launchpad', client: null, owner: 'Fernway Studio', shared: false },
  { id: 'ridgeline-search', name: 'Ridgeline Labs search', client: null, owner: 'Ridgeline Labs', shared: false },
  { id: 'fernway-shared', name: 'Fernway Studio shared', client: null, owner: 'Fernway Studio', shared: true },
  { id: 'ridgeline-shared', name: 'Ridgeline Labs shared', client: null, owner: 'Ridgeline Labs', shared: true },
];

/** Who works where: our people, the client's developer (counted nowhere), an agent and a bot. */
const PEOPLE = [
  { login: 'jo-park', name: 'Jo Park', email: 'jo@ours.example', company: 'Fernway Studio', kind: 'person', projects: ['northwind', 'launchpad'] },
  { login: 'sam-rivera', name: 'Sam Rivera', email: null, company: 'Fernway Studio', kind: 'person', projects: ['northwind'] },
  { login: 'priya-shah', name: 'Priya Shah', email: null, company: 'Ridgeline Labs', kind: 'person', projects: ['ridgeline-search'] },
  { login: 'nw-dev', name: 'A Northwind developer', email: null, company: 'client', kind: 'person', projects: ['northwind'] },
  { login: 'claude', name: 'Claude', email: null, company: 'Fernway Studio', kind: 'agent', projects: ['northwind', 'launchpad'] },
  { login: 'dependabot[bot]', name: 'Dependabot', email: null, company: 'other', kind: 'bot', projects: ['launchpad'] },
];

/** Bills a day by project: [provider, source, category, detail, usd a day, estimated (a bill the vendor reports late)]. */
const BILLS = {
  northwind: [
    ['Fernway Studio', 'Anthropic', 'api', 'Claude Code · ci-review key', 9.5],
    ['Fernway Studio', 'Nimbus', 'api', 'northwind agent', 2.2, true],
    ['Fernway Studio', 'GitHub Actions', 'minutes', 'fernway/northwind-checks', 9],
    ['Ridgeline Labs', 'AWS', 'EC2', 'search-api', 14],
    ['client', 'AWS', 'EC2', 'northwind-prod', 4.7],
    ['client', 'AWS', 'RDS', 'northwind-prod', 2.1],
    ['client', 'GitHub Actions', 'minutes', 'Northwind', 0],
  ],
  launchpad: [
    ['Fernway Studio', 'GitHub Actions', 'minutes', 'fernway/launchpad', 22],
    ['Fernway Studio', 'Anthropic', 'api', 'agents', 18],
    ['Fernway Studio', 'Nimbus', 'api', 'tracker agent', 3.2],
  ],
  'ridgeline-search': [
    ['Ridgeline Labs', 'AWS', 'EC2', 'prod', 96],
    ['Ridgeline Labs', 'OpenAI', 'api', 'embeddings', 11],
    ['Fernway Studio', 'RunPod', 'gpu', 'training', 26],
  ],
  'fernway-shared': [['Fernway Studio', 'AWS', 'S3', 'fernway', 36]],
  'ridgeline-shared': [['Ridgeline Labs', 'AWS', 'Support', 'default', 12]],
};

/** The coverage's notes: Ridgeline Labs’ AWS not collected two months ago, Claude Code's use partial this month. */
export const GAP_NOTE = 'Cost Explorer has no costs for this month';
export const PARTIAL_NOTE = 'Claude usage from the 1st: transcripts are kept 30 days';

/** Every table's rows, for every project. */
function tables() {
  const costs = [];
  for (const [project, bills] of Object.entries(BILLS)) {
    for (const [provider, source, category, detail, perDay, estimated = false] of bills) {
      for (const day of DAYS) {
        const usd = cents(perDay * (0.4 + noise(day, `${project}${source}${detail}`) * 1.2));
        costs.push({ day, project, provider, source, category, detail, usd, quantity: source === 'GitHub Actions' ? Math.round(usd * 125) : null, unit: source === 'GitHub Actions' ? 'minutes' : null, estimated });
      }
    }
  }
  const work = [];
  const usage = [];
  const prs = [];
  let number = 100;
  for (const p of PEOPLE) {
    for (const project of p.projects) {
      const repo = `fernway/${project}`;
      DAYS.forEach((day, i) => {
        const n = noise(day, `${p.login}${project}`);
        // Everyone merges a PR every other day on each of their projects, so every range holds some.
        const merged = i % 2 === 0 ? 1 + Math.round(n * 2) : 0;
        const commits = merged * 3 + (n > 0.3 ? 1 : 0);
        work.push({
          day, project, repo, login: p.login, prs_opened: merged, prs_merged: merged, commits, direct_pushes: 0,
          add_code: Math.round(n * 900), add_tests: Math.round(n * 400), add_docs: Math.round(n * 120), add_config: Math.round(n * 30), add_other: i % 5 === 0 ? 40 : 0, del_total: Math.round(n * 300),
          reviews_given: 0, reviews_received: 0, claude_commits: Math.round(commits * 0.7), merge_hours_n: merged, merge_hours_sum: merged * (2 + n * 10),
        });
        for (let k = 0; k < merged; k += 1) {
          number += 1;
          prs.push({ repo, number, project, title: `Change ${number}`, url: `https://github.com/${repo}/pull/${number}`, author: p.login, created_at: `${day}T10:00:00.000Z`, merged_at: `${day}T15:00:00.000Z`, merged_by: p.login, additions: 120 + k, deletions: 30, kinds: { code: 80, tests: 30, docs: 10, config: k, gen: 0 }, reviewers: [] });
        }
        if (p.company !== 'client' && p.kind !== 'bot') {
          const sessions = Math.round(n * 4);
          if (sessions) usage.push({ day, project, login: p.login, tool: 'Claude Code', sessions, input_tokens: sessions * 40_000, output_tokens: sessions * 25_000, cache_read_tokens: sessions * 2_200_000, cache_write_tokens: sessions * 120_000, list_usd: cents(sessions * 12.5) });
        }
      });
    }
  }
  const deploys = [];
  for (const project of ['northwind', 'launchpad', 'ridgeline-search']) {
    DAYS.forEach((day) => deploys.push({ day, project, repo: `fernway/${project}`, target: 'production', ok: 2, failed: noise(day, `${project}fail`) > 0.85 ? 1 : 0, blocked: 0, cancelled: 0 }));
  }
  // What the data covers, the last five months, by the collector's own source names (docs/API.md,
  // "Which charts each coverage source feeds"): every source collected, Ridgeline Labs’ AWS not at all two
  // months ago, Claude Code's use partial this month (its transcripts are kept 30 days).
  const coverage = [];
  for (let back = 4; back >= 0; back -= 1) {
    const month = monthBack(back);
    for (const source of ['github_ci', 'aws_costs/Ridgeline Labs', 'aws_costs/Fernway Studio', 'vendor_costs/Anthropic', 'vendor_costs/OpenAI', 'vendor_costs/RunPod', 'vendor_costs/Nimbus', 'github_code', 'claude_usage']) {
      const gap = source === 'aws_costs/Ridgeline Labs' && back === 2;
      const partial = source === 'claude_usage' && back === 0;
      coverage.push({ month, source, level: gap ? 'none' : partial ? 'partial' : source === 'github_ci' ? 'job-level' : 'full', note: gap ? GAP_NOTE : partial ? PARTIAL_NOTE : null });
    }
  }
  return {
    eng_coverage: coverage,
    eng_projects: PROJECTS.map(({ id, name, client, owner, shared }) => ({ id, name, client, owner, shared })),
    eng_people: PEOPLE.map(({ login, name, email, company, kind }) => ({ login, name, email, company, kind })),
    eng_costs: costs,
    eng_work: work,
    eng_usage: usage,
    eng_prs: prs,
    eng_deploys: deploys,
  };
}

/** A key for the collector, made as whoever runs the Tracker makes it (scripts/collector-key.js). */
function collectorKey(server) {
  const script = new URL('../../scripts/collector-key.js', import.meta.url).pathname;
  const run = spawnSync(process.execPath, [script, '--name', 'collector'], { input: '', encoding: 'utf8', env: { ...process.env, DATABASE_URL: state(server).databaseUrl } });
  expect(run.status, run.stderr).toBe(0);
  return /(pmc_[0-9a-f]{64})/.exec(run.stdout)[1];
}

/**
 * The collector's batches sent to a Tracker: the company's every project's (`project` null), a
 * project's its own alone (Northwind's). Each answers what it replaced and put in.
 */
export async function seedEng(server = 'project') {
  const key = collectorKey(server);
  const own = server === 'project' ? 'northwind' : null;
  for (const [table, rows] of Object.entries(tables())) {
    const kept = own === null ? rows : rows.filter((r) => (table === 'eng_projects' ? r.id === own : table === 'eng_people' || table === 'eng_coverage' ? true : r.project === own));
    const res = await fetch(`${state(server).appUrl}/api/eng/batch`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ table, project: own, from: SEED_FROM, to: SEED_TO, rows: kept }),
    });
    expect(res.status, `${table}: ${await res.clone().text()}`).toBe(200);
  }
}

/** Every engineering row gone, batches too: a Tracker the collector never fed. */
export async function resetEng(server = 'project') {
  const client = new pg.Client(state(server).databaseUrl);
  await client.connect();
  try {
    await client.query('TRUNCATE eng_projects, eng_people, eng_costs, eng_work, eng_usage, eng_prs, eng_deploys, eng_coverage, eng_batches');
  } finally {
    await client.end();
  }
}

/** The detail of a list-price line no answer should hold, slipped into one to show no cost view shows it. */
export const STRAY = 'list-price-equivalent';

/**
 * The page's costs answers with Claude Code's list price slipped in (a line and a series), as a
 * wrong answer might: the page must leave it out of every cost view.
 */
export async function slipInEstimate(page) {
  await page.route('**/api/eng/costs?*', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.lines = [{ project: body.lines[0]?.project ?? 'northwind', provider: 'Fernway Studio', source: 'Claude Code', category: 'opus', detail: STRAY, usd: 2600, quantity: 500_000_000, unit: 'tokens', estimated: true }, ...body.lines];
    body.series = [...body.series, { provider: 'Fernway Studio', source: 'Claude Code', values: body.days.map(() => 370) }];
    await route.fulfill({ response: res, json: body });
  });
}
