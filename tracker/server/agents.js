// Agents (docs/API.md, "Agents"), pure: what an admin may name one and which scope it may have,
// how many a Tracker holds, and an agent as People lists it. An agent is a program of someone's
// own that works with the Tracker on a key of its own (`pma_`, `personalKeys.js`); its person is
// of the role `agent` (`people.js`), its abilities its scope's. The SQL is `agentStore.js`'s, the
// calls `agentRoutes.js`'s.
import { AGENT_SCOPES, AGENT_SCOPE_ABILITIES } from './people.js';

/** The most live agents one Tracker holds: enough for a team's programs, few enough that each is someone's to know about. */
export const AGENTS_MAX = 20;
/** The longest an agent's name may be, in characters. */
export const AGENT_NAME_MAX = 60;

export const AGENT_SAYS = Object.freeze({
  name: `Name the agent, up to ${AGENT_NAME_MAX} characters (what it is, say “Release bot”).`,
  scope: `Say what it may do: ${AGENT_SCOPES.join(', ')}.`,
  only: 'Send its name and scope, and nothing else.',
  onlyScope: 'Send its scope alone: an agent’s name stays the one it was given.',
  tooMany: `This Tracker has ${AGENTS_MAX} agents already: remove one first.`,
  nameTaken: (name) => `Someone here is called ${name} already: give the agent a name of its own, so its work is never taken for theirs.`,
  gone: 'There’s no such agent.',
  pageOnly: 'Agents are added and changed on the Tracker’s page, signed in: a key can’t.',
  company: 'The company’s Tracker takes no agents: it holds every project’s costs, for our staff alone.',
});

const fail = (error) => ({ error });

/** An agent's name as kept (trimmed, inner spaces one), or null when it isn't one: 1–60 characters, no control character. */
export function agentNameOf(text) {
  if (typeof text !== 'string') return null;
  const name = text.trim().replace(/\s+/g, ' ');
  const chars = [...name];
  return name && chars.length <= AGENT_NAME_MAX && !chars.some((c) => c.codePointAt(0) < 32 || c.codePointAt(0) === 127) ? name : null;
}

/** A new agent: `{ name, scope }`, `{ value }` or `{ error }` in words. */
export function parseAgent(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'name' && k !== 'scope')) return fail(AGENT_SAYS.only);
  const name = agentNameOf(body.name);
  if (!name) return fail(AGENT_SAYS.name);
  if (!AGENT_SCOPES.includes(body.scope)) return fail(AGENT_SAYS.scope);
  return { value: { name, scope: body.scope } };
}

/** A change of an agent's scope: `{ scope }` alone, `{ value }` or `{ error }`. */
export function parseAgentScope(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'scope')) return fail(AGENT_SAYS.onlyScope);
  return AGENT_SCOPES.includes(body.scope) ? { value: body.scope } : fail(AGENT_SAYS.scope);
}

const iso = (t) => (t ? new Date(t).toISOString() : null);

/**
 * An agent as People lists it: its scope and that scope's abilities, who made it and when, its
 * live key's last 4 characters, when that key was made and last used. Never a key.
 */
export const agentAnswer = (row) => ({
  id: row.id,
  name: row.name,
  scope: row.agent_scope,
  abilities: [...AGENT_SCOPE_ABILITIES[row.agent_scope]],
  createdAt: iso(row.created_at),
  createdBy: row.invited_by ? { id: row.invited_by, name: row.invited_by_name ?? null } : null,
  key: row.key_last4 ? { last4: row.key_last4, createdAt: iso(row.key_created_at), lastUsedAt: iso(row.key_last_used_at) } : null,
});
