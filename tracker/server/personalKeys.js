// Personal keys (docs/API.md, "Personal keys"): a person's own Claude Code (the
// Tracker's MCP server, `mcp/`) acting as them, with their role. Pure: the
// key's shape, how it's read from a request, and what a person may name one.
// A key is made on the page alone (a key never makes or ends keys, nor signs
// anyone out), shown once, kept as its SHA-256, and works only through an
// `Authorization: Bearer` header on `/api/*` (never as a cookie, never on the
// agent's `/api/agent/*`), so it needs no Origin: no browser sends it unasked.

/** What every personal key starts with: `pmp_` and 64 hex characters. A session's token and the agent's `pmt_` key never look like one. */
export const PERSONAL_KEY_PREFIX = 'pmp_';
const KEY_RE = /^Bearer (pmp_[0-9a-f]{64})$/;
/**
 * The collector's key (docs/API.md, "Engineering"): `pmc_` and 64 hex characters, made by
 * scripts/collector-key.js alone and kept as a personal key of the collector's, its SHA-256 alone.
 */
export const COLLECTOR_KEY_PREFIX = 'pmc_';
const COLLECTOR_KEY_RE = /^Bearer (pmc_[0-9a-f]{64})$/;
/**
 * An agent's key (docs/API.md, "Agents"): `pma_` and 64 hex characters, made by an admin in People
 * and kept as a personal key of the agent's, its SHA-256 alone. A leaked one says what it is.
 */
export const AGENT_KEY_PREFIX = 'pma_';
const AGENT_KEY_RE = /^Bearer (pma_[0-9a-f]{64})$/;
/** How many live keys a person may hold at once (a machine each, say). */
export const PERSONAL_KEYS_MAX = 5;

export const KEY_SAYS = Object.freeze({
  refused: 'That key is wrong or revoked. Make a new one on the Tracker’s page.',
  pageOnly: 'Make and revoke keys on the Tracker’s page, signed in: a key can’t.',
  label: 'Name the key, up to 60 characters (the machine it’s for, say).',
  tooMany: `You hold ${PERSONAL_KEYS_MAX} live keys already: revoke one first.`,
  gone: 'There’s no such key of yours.',
  plainHttp: 'A session’s key is taken over https alone. Use the Tracker’s https address, and make a new key: this one crossed the network readable.',
  collectorRefused: 'That collector key is wrong or revoked. Make a new one with scripts/collector-key.js.',
  collectorPlainHttp: 'A collector’s key is taken over https alone. Use the Tracker’s https address, and make a new key: this one crossed the network readable.',
  agentRefused: 'That agent’s key is wrong or revoked, or the agent was removed. An admin makes it a new one in People.',
  agentPlainHttp: 'An agent’s key is taken over https alone. Use the Tracker’s https address, and have an admin make the agent a new key in People: this one crossed the network readable.',
  agentCompany: 'The company’s Tracker takes no agents.',
  // Said after the kind's own refusal (`KEY_PLAIN_HTTP`) on a Tracker this machine alone reaches (LOCAL_ONLY).
  notThisMachine: 'This Tracker is for its own machine alone (LOCAL_ONLY): it takes such a key over plain HTTP only at http://localhost, 127.0.0.1 or [::1], and this call named another address, as a call from across the network does.',
});

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
/**
 * Whether a call reached the Tracker readable on the network: what the proxy in front says
 * (`X-Forwarded-Proto`, which Traefik sets on every call it passes on), or, with no proxy, any
 * call that isn't from this machine itself. A session's key is refused on one (docs/API.md,
 * "A session's work"); the by-address ports reach the Tracker with no proxy at all.
 */
export function cameOverPlainHttp({ forwardedProto, remoteAddress }) {
  const proto = typeof forwardedProto === 'string' ? forwardedProto.split(',')[0].trim().toLowerCase() : '';
  if (proto) return proto !== 'https';
  return !LOOPBACK.has(remoteAddress ?? '');
}

/** This machine's names in an address, as a URL's `hostname` gives them. */
export const THIS_MACHINE = Object.freeze(['localhost', '127.0.0.1', '[::1]']);
/** A `Host` header's shape: a name or an IPv4 address, or an IPv6 address in brackets, and a port or none. */
const HOST_RE = /^(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i;

/**
 * Whether a request's `Host` names this machine: localhost, 127.0.0.1 or [::1] (any spelling of
 * them an address takes, any case), with any port or none. A Tracker this machine alone reaches
 * (LOCAL_ONLY) takes a key that works unattended over plain HTTP only so: a caller across the
 * network names the machine's address or name instead. No `Host`, or one of any other shape, is not.
 */
export function namesThisMachine(host) {
  if (typeof host !== 'string' || !HOST_RE.test(host)) return false;
  try {
    return THIS_MACHINE.includes(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

/** The personal key in a request's `Authorization`, or null. Any other Bearer value (the agent's key) is no personal key. */
export const personalKeyOf = (authorization) => KEY_RE.exec(authorization ?? '')?.[1] ?? null;

/** Whether a request's `Authorization` claims a personal key at all, right or not (`Bearer pmp_…`). */
export const claimsPersonalKey = (authorization) => typeof authorization === 'string' && authorization.startsWith(`Bearer ${PERSONAL_KEY_PREFIX}`);

/** The collector's key in a request's `Authorization`, or null. */
export const collectorKeyOf = (authorization) => COLLECTOR_KEY_RE.exec(authorization ?? '')?.[1] ?? null;

/** Whether a request's `Authorization` claims a collector's key at all, right or not (`Bearer pmc_…`). */
export const claimsCollectorKey = (authorization) => typeof authorization === 'string' && authorization.startsWith(`Bearer ${COLLECTOR_KEY_PREFIX}`);

/** The agent's key in a request's `Authorization`, or null. */
export const agentKeyOf = (authorization) => AGENT_KEY_RE.exec(authorization ?? '')?.[1] ?? null;

/**
 * The kind of key a request's `Authorization` claims, right or not, by its prefix: `personal`
 * (`pmp_`: a person's or a session's), `collector` (`pmc_`) or `agent` (`pma_`); and the key when
 * it has the right shape (else null). Null when it claims none (no header, the weekday agent's
 * `pmt_`, anything else).
 */
export function claimedKey(authorization) {
  if (claimsCollectorKey(authorization)) return { kind: 'collector', key: collectorKeyOf(authorization) };
  if (typeof authorization === 'string' && authorization.startsWith(`Bearer ${AGENT_KEY_PREFIX}`)) return { kind: 'agent', key: agentKeyOf(authorization) };
  if (claimsPersonalKey(authorization)) return { kind: 'personal', key: personalKeyOf(authorization) };
  return null;
}

/** What each kind of key is told when it is wrong or revoked, and when it came over plain http. */
export const KEY_REFUSED = Object.freeze({ personal: KEY_SAYS.refused, collector: KEY_SAYS.collectorRefused, agent: KEY_SAYS.agentRefused });
export const KEY_PLAIN_HTTP = Object.freeze({ personal: KEY_SAYS.plainHttp, collector: KEY_SAYS.collectorPlainHttp, agent: KEY_SAYS.agentPlainHttp });

/** A new key's label: `{ value }` or `{ error }`. */
export function parseKeyLabel(body) {
  const label = typeof body?.label === 'string' ? body.label.trim() : '';
  return label && label.length <= 60 ? { value: label } : { error: KEY_SAYS.label };
}

/** A key as the page lists it: never the key, its last 4 characters. */
export const keyAnswer = (row) => ({
  id: row.id,
  label: row.label,
  last4: row.last4,
  createdAt: new Date(row.created_at).toISOString(),
  lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
});
