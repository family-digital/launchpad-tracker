/**
 * Agents as People says them (docs/API.md, "Agents"), pure: each scope in plain words, a new
 * agent checked before it is sent (the server checks it again), who added one and when, and how
 * a program connects with its key: the Tracker's MCP endpoint, the header, and a curl to try.
 */
import type { Agent, AgentScope } from '../api/types.ts';

/** A module's own agent scope (`TrackerModule.agentScope`): its name, as People offers it, and what it lets an agent do. */
export type ScopeAdded = { scope: AgentScope; label: string; says: string };

/** What an agent's scopes are, in words, with what the modules add (`agentScope`, `workAlso`). */
export type ScopeWords = {
  scopes: readonly AgentScope[];
  label: Readonly<Record<AgentScope, string>>;
  says: Readonly<Record<AgentScope, string>>;
};

/**
 * The agent scopes in the server's order (read, comment, work, the modules' own, then client), each one's name as
 * People offers it, and what it lets the agent do, in a line an admin who isn't technical reads. What a module adds to
 * the work scope (`workAlso`) ends work's line.
 */
export function scopeWordsOf(added: readonly ScopeAdded[] = [], workAlso: readonly string[] = []): ScopeWords {
  const work = ['adds and changes tasks', 'can be given a task', 'takes and finishes tasks', ...workAlso];
  const base = {
    read: { label: 'Read', says: 'Reads the plan, its tasks, comments and alerts. Changes nothing.' },
    comment: { label: 'Read and comment', says: 'Reads everything, and comments on tasks and other items.' },
    work: { label: 'Work the plan', says: `Also ${work.slice(0, -1).join(', ')}, and ${work.at(-1)}.` },
  };
  // The key a program answering the client's people holds (a Slack answerer): what it may say is what a client reads.
  const client = { label: 'Read what a client sees', says: 'Reads the plan as a client sees it, without engineering’s queue, with its comments and alerts. Comments on nothing and changes nothing.' };
  const all: [AgentScope, { label: string; says: string }][] = [...(Object.entries(base) as [AgentScope, { label: string; says: string }][]), ...added.map((a): [AgentScope, { label: string; says: string }] => [a.scope, a]), ['client', client]];
  return {
    scopes: all.map(([scope]) => scope),
    label: Object.fromEntries(all.map(([scope, w]) => [scope, w.label])) as Record<AgentScope, string>,
    says: Object.fromEntries(all.map(([scope, w]) => [scope, w.says])) as Record<AgentScope, string>,
  };
}

/** The most agents a Tracker holds, and the longest name, as the server's (`AGENTS_MAX`, `AGENT_NAME_MAX`). */
export const AGENTS_MAX = 20;
export const AGENT_NAME_MAX = 60;

export type AgentDraft = { name: string; scope: AgentScope };

/** A new agent as sent, or why it can't be, in words. */
export function agentDraftOf(draft: AgentDraft): { fields: AgentDraft } | { error: string } {
  const name = draft.name.trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Give the agent a name: what it is, say “Release bot”.' };
  if ([...name].length > AGENT_NAME_MAX) return { error: `An agent’s name is at most ${AGENT_NAME_MAX} characters.` };
  return { fields: { name, scope: draft.scope } };
}

/** Who added an agent and when, in words: "Ada Admin, Nov 27". */
export function addedWords(agent: Pick<Agent, 'createdAt' | 'createdBy'>, now: Date): string {
  const at = new Date(agent.createdAt);
  const day = at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: at.getUTCFullYear() === now.getUTCFullYear() ? undefined : 'numeric', timeZone: 'UTC' });
  return agent.createdBy?.name ? `${agent.createdBy.name}, ${day}` : day;
}

/** What a program needs to connect with `key` to the Tracker at `origin`: its MCP endpoint, the header to send, and a curl that lists its tools. */
export function connectionOf(origin: string, key: string): { url: string; header: string; curl: string } {
  const url = `${origin}/mcp`;
  const header = `Authorization: Bearer ${key}`;
  const curl = `curl -s ${url} -H '${header}' -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;
  return { url, header, curl };
}

/**
 * How an agent's program reaches the Tracker, as Agents says it when its key is made: over https, or, on a Tracker
 * this machine alone reaches (`/api/me`'s `localOnly`), from this machine, where it is taken over plain HTTP.
 */
export function connectsWords(localOnly = false): string {
  return localOnly
    ? 'Its program connects to this Tracker’s MCP endpoint with the key in a header, from this machine: this Tracker takes an agent’s key over plain HTTP at http://localhost alone, never from another machine.'
    : 'Its program connects to this Tracker’s MCP endpoint with the key in a header, over https.';
}

/** What an agent can't do, as Agents says it: what the modules say (`also`), then engineering and People, as a list in words. */
export function cantWords(also: readonly string[] = []): string {
  const all = [...also, 'see engineering', 'change People'];
  return `${all.slice(0, -1).join(', ')} or ${all.at(-1)}`;
}
