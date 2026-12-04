// A week of engineering as a collector sends it (docs/API.md, "Engineering"), Nov 18–24, 2026, at an invented
// company of two organizations (`NAMES`) with one client, every figure made up: 400 merged PRs, 250 of them
// mateo's; no reviews; Actions $900 net over 38,000 job minutes (the client's own platform $0, on its own
// plan); AWS Ridgeline Labs $700, Fernway Studio $300, the client $50; Claude Code $2,600 at list prices,
// which is usage on a subscription, never a cost, beside the $52.40 of it Anthropic billed.
// `batches(project)` is what the company's Tracker gets (project null: every project in one batch
// a table) or one project's Tracker (its own rows alone), each fact batch covering the slices its
// rows are in, as a collector that read every bill, repository and transcript sends them.

/** Engineering's names at the invented company: its two organizations, and the sources of cost it is billed by. */
export const NAMES = Object.freeze({
  organizations: Object.freeze(['Fernway Studio', 'Ridgeline Labs']),
  sources: Object.freeze(['GitHub Actions', 'AWS', 'Anthropic', 'OpenAI', 'RunPod', 'Nimbus']),
});

export const FROM = '2026-11-18';
export const TO = '2026-11-24';
export const WEEK = ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24'];

/** `total` spread over `n` parts, the first ones a unit more (a unit less, for a credit). */
const spread = (total, n) => (total < 0 ? spread(-total, n).map((x) => -x) : Array.from({ length: n }, (_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0)));
/** `total` dollars spread over the week, to the cent. */
const dollars = (total) => spread(Math.round(total * 100), WEEK.length).map((c) => c / 100);

export const PROJECTS = [
  { id: 'rainier', name: 'Rainier Books', client: 'Rainier Books', owner: 'Fernway Studio', shared: false },
  { id: 'rook', name: 'Rook', client: null, owner: 'Fernway Studio', shared: false },
  { id: 'planner', name: 'Planner', client: null, owner: 'Fernway Studio', shared: false },
  { id: 'fernway-shared', name: 'Fernway Studio, shared', client: null, owner: 'Fernway Studio', shared: true },
  { id: 'ridgeline-shared', name: 'Ridgeline Labs, shared', client: null, owner: 'Ridgeline Labs', shared: true },
];

export const PEOPLE = [
  { login: 'mateo', name: 'Mateo Vance', email: 'mateo@fernway.example', company: 'Fernway Studio', kind: 'person' },
  { login: 'adair', name: 'Adair', email: null, company: 'Fernway Studio', kind: 'person' },
  { login: 'rina', name: 'Rina', email: null, company: 'Ridgeline Labs', kind: 'person' },
  { login: 'rainier-dev', name: 'A client developer', email: null, company: 'client', kind: 'person' },
  { login: 'claude', name: 'Claude', email: null, company: 'Fernway Studio', kind: 'agent' },
  { login: 'dependabot[bot]', name: 'Dependabot', email: null, company: 'other', kind: 'bot' },
];

/** Cost lines over the week: [project, provider, source, category, detail, total usd, total quantity, unit, estimated]. */
const COST_LINES = [
  ['ridgeline-shared', 'Ridgeline Labs', 'AWS', 'EC2', 'search-api', 700, null, null, false],
  ['fernway-shared', 'Fernway Studio', 'AWS', 'EC2', 'app servers', 300, null, null, false],
  ['rainier', 'client', 'AWS', 'EC2', 'rainier-prod', 50, null, null, false],
  ['rook', 'Fernway Studio', 'GitHub Actions', 'minutes', 'fernway/rook', 500, 20_000, 'minutes', false],
  ['rook', 'Fernway Studio', 'GitHub Actions', 'credits', 'fernway/rook', -40, null, null, false],
  ['planner', 'Fernway Studio', 'GitHub Actions', 'minutes', 'fernway/planner', 300, 12_000, 'minutes', false],
  ['rainier', 'Fernway Studio', 'GitHub Actions', 'minutes', 'fernway/rainier-checks', 140, 6_000, 'minutes', false],
  ['rainier', 'client', 'GitHub Actions', 'minutes', 'Rainier-Books/platform', 0, 2_000, 'minutes', false],
  ['rainier', 'Fernway Studio', 'Anthropic', 'API', 'Claude Code · rainier-checks', 52.4, null, null, false],
];

export const COSTS = COST_LINES.flatMap(([project, provider, source, category, detail, usd, quantity, unit, estimated]) => {
  const per = dollars(usd);
  const minutes = quantity === null ? null : spread(quantity, WEEK.length);
  return WEEK.map((day, i) => ({ day, project, provider, source, category, detail, usd: per[i], quantity: minutes ? minutes[i] : null, unit, estimated }));
});

/**
 * Who merged what where, and how long their PRs took: [login, project, repo, merged PRs, hours from
 * opened to merged, lines pushed straight to a branch (no kinds), direct pushes]. Every login's lines
 * together are 800K.
 */
const WORK_LINES = [
  ['mateo', 'rook', 'fernway/rook', 120, 3, 120_000, 10],
  ['mateo', 'planner', 'fernway/planner', 90, 3],
  ['mateo', 'rainier', 'fernway/rainier-checks', 40, 3],
  ['adair', 'rainier', 'Rainier-Books/platform', 70, 8],
  ['rina', 'ridgeline-shared', 'ridgeline/search-api', 40, 5],
  ['rainier-dev', 'rainier', 'Rainier-Books/platform', 20, 24],
  ['claude', 'rook', 'fernway/rook', 15, 1],
  ['dependabot[bot]', 'planner', 'fernway/planner', 5, 0.5],
];

export const WORK = WORK_LINES.flatMap(([login, project, repo, merged, hours, other = 0, pushes = 0]) => {
  const [others, direct] = [spread(other, WEEK.length), spread(pushes, WEEK.length)];
  return spread(merged, WEEK.length).map((n, i) => ({
    day: WEEK[i],
    project,
    repo,
    login,
    prs_opened: n,
    prs_merged: n,
    commits: 3 * n,
    direct_pushes: direct[i],
    add_code: 1_000 * n,
    add_tests: 400 * n,
    add_docs: 200 * n,
    add_config: 100 * n,
    add_other: others[i],
    del_total: 300 * n,
    reviews_given: 0,
    reviews_received: 0,
    claude_commits: login === 'mateo' ? n : 0,
    merge_hours_sum: hours * n,
    merge_hours_n: n,
  }));
});

/**
 * Claude Code on a subscription, over the week: [login, project, its list-price equivalent, sessions,
 * input, output, cache read and cache write tokens]. $2,600 in all, and none of it a cost.
 */
const USAGE_LINES = [
  ['mateo', 'rook', 1_200, 50, 1_500_000, 1_000_000, 250_000_000, 15_000_000],
  ['mateo', 'planner', 800, 30, 1_000_000, 600_000, 160_000_000, 10_000_000],
  ['mateo', 'rainier', 500, 20, 600_000, 400_000, 100_000_000, 6_000_000],
  ['adair', 'rainier', 100, 10, 100_000, 50_000, 15_000_000, 1_000_000],
];

export const USAGE = USAGE_LINES.flatMap(([login, project, usd, sessions, input, output, cacheRead, cacheWrite]) => {
  const [per, runs, ins, outs, reads, writes] = [dollars(usd), spread(sessions, 7), spread(input, 7), spread(output, 7), spread(cacheRead, 7), spread(cacheWrite, 7)];
  return WEEK.map((day, i) => ({
    day,
    project,
    login,
    tool: 'Claude Code',
    sessions: runs[i],
    input_tokens: ins[i],
    output_tokens: outs[i],
    cache_read_tokens: reads[i],
    cache_write_tokens: writes[i],
    list_usd: per[i],
  }));
});

/**
 * How deep each source's data goes, a month: Actions job by job in October and November, AWS by
 * its bill, Claude Code's transcripts kept 30 days.
 */
export const COVERAGE = [
  { month: '2026-10', source: 'GitHub Actions', level: 'job-level', note: null },
  { month: '2026-11', source: 'GitHub Actions', level: 'job-level', note: null },
  { month: '2026-10-01', source: 'AWS', level: 'billing-only' },
  { month: '2026-11', source: 'AWS', level: 'billing-only' },
  { month: '2026-10', source: 'Claude Code', level: 'partial', note: 'Claude usage from Oct 25: transcripts are kept 30 days' },
  { month: '2026-11', source: 'Claude Code', level: 'full', note: null },
];

/** Each merged PR, merged at noon Eastern (17:00 UTC in November) on its day. */
const numbers = new Map();
export const PRS = WORK_LINES.flatMap(([login, project, repo, merged, hours]) =>
  spread(merged, WEEK.length).flatMap((n, i) =>
    Array.from({ length: n }, () => {
      const number = (numbers.get(repo) ?? 0) + 1;
      numbers.set(repo, number);
      const mergedAt = new Date(`${WEEK[i]}T17:00:00Z`);
      return {
        repo,
        number,
        project,
        title: `${login}’s change ${number}`,
        url: `https://github.com/${repo}/pull/${number}`,
        author: login,
        created_at: new Date(mergedAt.getTime() - hours * 3_600_000).toISOString(),
        merged_at: mergedAt.toISOString(),
        merged_by: login,
        additions: 1_700,
        deletions: 300,
        kinds: { code: 1_000, tests: 400, docs: 200, config: 100, gen: 0 },
        reviewers: [],
      };
    }),
  ),
);

export const DEPLOYS = [
  ...WEEK.map((day, i) => ({ day, project: 'rainier', repo: 'Rainier-Books/platform', target: 'production', ok: i < 2 ? 3 : 2, failed: i < 3 ? 1 : 0, blocked: 0, cancelled: 0 })),
  ...WEEK.map((day) => ({ day, project: 'rook', repo: 'fernway/rook', target: 'rook', ok: 2, failed: 0, blocked: day === '2026-11-20' ? 1 : 0, cancelled: 0 })),
];

/** The slices of a table its rows are in (server/eng.js `slices`): each once, in the order first met. */
export const coversOf = (table, rows) => {
  const columns = { eng_costs: ['provider', 'source'], eng_work: ['repo'], eng_prs: ['repo'], eng_deploys: ['repo'], eng_usage: ['login'] }[table];
  if (!columns) return undefined;
  const seen = new Map();
  for (const r of rows) seen.set(JSON.stringify(columns.map((c) => r[c])), Object.fromEntries(columns.map((c) => [c, r[c]])));
  return [...seen.values()];
};

/** The week's batches, a table each, for every project (null) or one; `covered: false` sends them as a collector that vouches for nothing. */
export function batches(project = null, { covered = true } = {}) {
  const mine = (rows, column = 'project') => (project ? rows.filter((r) => r[column] === project) : rows);
  const worked = new Set(mine(WORK).map((w) => w.login));
  const batch = (table, rows) => {
    const covers = covered ? coversOf(table, rows) : undefined;
    return { table, project, from: FROM, to: TO, ...(covers ? { covers } : {}), rows };
  };
  return [
    batch('eng_projects', mine(PROJECTS, 'id')),
    batch('eng_people', project ? PEOPLE.filter((p) => worked.has(p.login)) : PEOPLE),
    batch('eng_costs', mine(COSTS)),
    batch('eng_work', mine(WORK)),
    batch('eng_usage', mine(USAGE)),
    batch('eng_prs', mine(PRS)),
    batch('eng_deploys', mine(DEPLOYS)),
    batch('eng_coverage', COVERAGE),
  ];
}
