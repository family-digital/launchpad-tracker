import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api } from './client.ts';

/**
 * Engineering's read calls (docs/API.md, "Engineering"): what it cost and how fast we go, for
 * staff alone (`eng.read`). Every call takes the range (`from`, `to`) and, in company mode, one
 * project or none for all. Money is dollars as numbers; a provider's sums are never mixed with
 * another's. While a new range loads, the last answer stays on the page (dimmed), so nothing jumps.
 */

/** Who pays a cost line: one of our organizations (Engineering's names, lib/eng.ts), or `client`. */
export type Provider = string;

/** One of the engineering projects (`eng_projects`): our own (`client` null) or a client's, or a `*-shared` bucket; `owner`, the organization of ours it is. */
export type EngProject = { id: string; name: string; client: string | null; shared: boolean; owner?: string };

/** Money, never summed across providers but in `ours` (our organizations') and `total` (ours and the client's). */
export type Money = { byProvider: Partial<Record<Provider, number>>; ours: number; total: number };

/** What the portfolio left out: the client's lines and their sum (null in a project's view). */
export type Dropped = { provider: 'client'; lines: number; usd: number } | null;

/** `GET /api/eng/summary`. */
export type EngSummary = {
  mode?: 'project' | 'company';
  range: { from: string; to: string; days?: number };
  project?: string | null;
  projects: EngProject[];
  costs: Money & { bySource?: Record<string, Money> };
  dropped?: Dropped;
  velocity: { people: number; prsMerged: number; linesAdded: number; commits: number; reviews: number; agents?: { accounts: number; prsMerged: number; linesAdded: number; commits: number } };
  /** When each table last had a batch (`eng_costs`, …), null for never. */
  freshness: Record<string, string | null>;
  /** Every month each source is described, by source then month. */
  coverage?: CoverageRow[];
  gaps?: Gap[];
};

/** One cost line over the range (`eng_costs`, summed over its days). */
export type CostLine = {
  project: string;
  provider: Provider;
  source: string;
  category: string;
  detail: string;
  usd: number;
  quantity: number | null;
  unit: string | null;
  estimated: boolean;
};

/** `GET /api/eng/costs`: per-day sums by provider and source, and the lines. */
export type EngCosts = {
  days: string[];
  series: { provider: Provider; source: string; values: number[] }[];
  lines: CostLine[];
  /** `portfolio` when client-provided lines were left out (`?view=portfolio`), and what was. */
  view?: 'portfolio' | 'project';
  dropped?: Dropped;
  gaps?: Gap[];
};

/** Lines by kind (generated, lock files, snapshots and merges already left out); `other`, lines pushed straight to a branch, which have no kinds. */
export type LineKinds = { code: number; tests: number; docs: number; config: number; other?: number; removed: number };

/** Where a read's range goes past what a source's data covers: the months it has none. */
export type Gap = { source: string; months: string[] };

/** How deep a source's data goes in a month (`level`: `full`, `job-level`, `billing-only`, `partial`, `none`…), and why. */
export type CoverageRow = { month: string; source: string; level: string; note: string | null };

/** One row of `GET /api/eng/velocity`: a person, a project or the company. */
export type VelocityRow = {
  key: string;
  name: string;
  company: string | null;
  /** `person`, `agent` or `bot`: agents and bots are shown apart, never counted as anyone's output. */
  kind?: 'person' | 'agent' | 'bot';
  prsMerged: number;
  prsOpened: number;
  commits: number;
  directPushes: number;
  lines: LineKinds;
  reviewsGiven: number;
  reviewsReceived: number;
  /** Share of commits with a Claude co-author, 0 to 1. */
  claudeShare: number | null;
  medianMergeHours: number | null;
  activeDays: number;
  /** Their use of tools (Claude Code), tokens of every kind together; never its list price. */
  usage?: { sessions: number; tokens: number } | null;
};

/** One day's sums, of the people counted. */
export type VelocityDay = { day: string; prsMerged?: number; prsOpened?: number; commits?: number; linesAdded?: number; linesRemoved?: number; reviewsGiven?: number; lines?: Partial<LineKinds> };

/** DORA's measures the data supports (deploys are those that succeeded or failed). */
export type Dora = {
  deploys?: number;
  ok?: number;
  failed?: number;
  blocked?: number;
  cancelled?: number;
  deploysPerDay?: number | null;
  /** The median hours from opened to merged of every PR merged in the range. */
  leadTimeHours?: number | null;
  changeFailureRate?: number | null;
  timeToRestoreHours?: number | null;
};

/**
 * `GET /api/eng/velocity`: our people's rows (`rows`), everyone counted together (`totals`), agents
 * and bots apart (`agents`), what was counted nowhere (`excluded`: a client's people, logins the
 * collector named nowhere), each day's sums, and DORA's measures (null on a person's page).
 */
export type EngVelocity = {
  by: 'person' | 'project' | 'company';
  login?: string | null;
  rows: (VelocityRow & { dora?: Dora | null })[];
  totals?: VelocityRow;
  agents?: VelocityRow[];
  excluded?: { accounts: number; prsMerged: number; commits: number } | null;
  days: VelocityDay[];
  dora: Dora | null;
  gaps?: Gap[];
};

/** One pull request (`eng_prs`). */
export type EngPr = {
  repo: string;
  number: number;
  project: string;
  title: string;
  url: string;
  author: string;
  createdAt: string;
  mergedAt: string | null;
  mergedBy?: string | null;
  additions: number;
  deletions: number;
  kinds?: { code: number; tests: number; docs: number; config: number; gen: number };
  reviewers?: string[];
};

/** Tokens by kind, and all of them together. */
export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };

/**
 * One row of `GET /api/eng/usage`: a tool's use (Claude Code) by a person on a project over the
 * range. `listUsd` is the API list-price equivalent: **not a cost** (it runs on a subscription).
 */
export type UsageRow = { project: string; login: string; name?: string; company?: string | null; tool: string; sessions: number; tokens: Tokens | number; listUsd?: number | null };

/** `GET /api/eng/usage`: usage, never summed into costs. */
export type EngUsage = { days: { day: string; sessions: number; tokens: Tokens | number; listUsd?: number }[]; rows: UsageRow[]; totals?: { sessions: number; tokens: Tokens | number; listUsd?: number }; gaps?: Gap[] };

/** What every call is asked for: the range and, in company mode, a project (none for all). */
export type EngAsk = { from: string; to: string; project?: string | null };

const ENG = ['eng'] as const;
/** Batches come every few hours: read again every five minutes, and when the window comes back. */
const POLL_MS = 5 * 60_000;

const query = (path: string, ask: EngAsk, more: Record<string, string | undefined> = {}) => {
  const q = new URLSearchParams({ from: ask.from, to: ask.to });
  if (ask.project) q.set('project', ask.project);
  for (const [k, v] of Object.entries(more)) if (v) q.set(k, v);
  return `${path}?${q}`;
};

const read = <T,>(name: string, path: string, ask: EngAsk, more: Record<string, string | undefined> = {}, enabled = true) => ({
  queryKey: [...ENG, name, ask.from, ask.to, ask.project ?? null, more] as const,
  queryFn: () => api<T>(query(path, ask, more)),
  refetchInterval: POLL_MS,
  placeholderData: keepPreviousData,
  enabled,
});

export const useEngSummary = (ask: EngAsk) => useQuery(read<EngSummary>('summary', '/api/eng/summary', ask));
export const useEngCosts = (ask: EngAsk, view?: 'portfolio') => useQuery(read<EngCosts>('costs', '/api/eng/costs', ask, { view }));
export const useEngVelocity = (ask: EngAsk, by: 'person' | 'project' | 'company', login?: string) =>
  useQuery(read<EngVelocity>('velocity', '/api/eng/velocity', ask, { by, login }));
export const useEngUsage = (ask: EngAsk, login?: string) => useQuery(read<EngUsage>('usage', '/api/eng/usage', ask, { login }));
export const useEngPrs = (ask: EngAsk, login?: string) => useQuery(read<{ rows: EngPr[]; truncated?: boolean; gaps?: Gap[] }>('prs', '/api/eng/prs', ask, { login }, Boolean(login)));
