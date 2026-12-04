// Who may do what. A person's role is the host app's to say on every sign-in;
// what each role may do is this table, in code, reviewed with the code that
// enforces it. Every check asks an ability (`may`), never a role's name.

import { MODULES } from './modules.js';

export const ROLES = Object.freeze(['client', 'team', 'admin']);

/**
 * Engineering's queue (a client does not see the engineering queue): a task
 * that is one of its items (`isQueueItem`, tracker/model.js) is engineering's, read with
 * `queue.read` alone. Everyone who reads the plan has it but a client: the team, an admin, a
 * session and every agent scope but `client` (which reads as a client does). A read without it
 * leaves the queue out, wherever it is asked.
 */
const QUEUE = ['queue.read'];

/**
 * A session that works the plan: a person of a role of its
 * own, made by scripts/session-key.js alone. It is not in `ROLES`, so no sign-in, invite or change
 * of role can give it. It reads, comments and changes items, and owns the tasks it takes, through to
 * approved and done (the owner, 2026-11-24: the agent manages the process). It runs nothing of
 * the project's, and decides nothing a person signed in decides.
 */
export const SESSION_ROLE = 'session';

/**
 * The collector (docs/API.md, "Engineering"): the program that gathers engineering's costs and work and
 * pushes them to a Tracker in batches. A person of a role of its own, made by
 * scripts/collector-key.js alone, never by a sign-in, an invite or a change of role (it is not in
 * `ROLES`). It reads nothing and changes nothing of the project's: its one ability is to send
 * batches.
 */
export const COLLECTOR_ROLE = 'collector';

/**
 * An agent (docs/API.md, "Agents"): a program of someone's own (not necessarily Claude Code) that works with the
 * Tracker on a key of its own (`pma_`), added, scoped and removed by an admin in People. A person of a role of its
 * own, never given by a sign-in, an invite or a change of role (it is not in `ROLES`), and never on the company's
 * Tracker. It never opens the pages. What it may do is its **scope**'s, the admin's choice, and never more than a
 * session's: no admin's ability, no engineering, no keys, and nothing a module adds for people alone.
 */
export const AGENT_ROLE = 'agent';

/**
 * Who may do what, with what `modules` add (server/modules.js, `abilities`): each role's abilities
 * (`roles`), each agent scope's (`scopes`, `scopeNames` in the order they are offered) and what no
 * one may do on the company's Tracker (`notOnCompany`).
 *
 * A client reads and comments. The team does what a client does, reads the queue, changes items and
 * owns tasks; an admin all that, and keys, agents, the import, the project's settings and invites. A
 * session works the plan as the team does. The collector sends engineering's batches, and nothing
 * else.
 *
 * Each agent scope's abilities: reading; reading and commenting; and working the plan and owning
 * tasks as a session does. Those three read the queue (`queue.read`): each is an agent of our own,
 * staff's tooling. A module's own scopes come after them (`newScopes({ read })`, each given what
 * `read` holds to build on).
 *
 * **client** (an agent key that reads as a client does), offered last, is the key
 * of a program that answers the client's people, a Slack answerer in a channel they share: it reads
 * what a client person reads and nothing else, `tracker.read` alone, so every read leaves
 * engineering's queue out exactly as it does for the client role, and what the program can say is
 * what a client could read on the page. Not `comment.write`, which a client person has: it writes
 * nothing.
 *
 * The company's Tracker holds every project's costs, for staff alone, so it has no agents.
 */
export function abilityTables(modules = []) {
  const added = (part) => modules.flatMap((m) => m.abilities?.[part] ?? []);
  const addedTo = (scope) => modules.flatMap((m) => m.abilities?.scopes?.[scope] ?? []);
  const read = ['tracker.read', ...QUEUE];
  const own = modules.flatMap((m) => Object.entries(m.abilities?.newScopes?.({ read: [...read] }) ?? {}));
  const client = ['tracker.read', 'comment.write', ...added('client')];
  const team = [...client, ...QUEUE, 'item.write', 'task.own', ...added('team')];
  const admin = [...team, 'agent.key', 'agents.manage', 'tracker.import', 'project.change', 'people.invite', ...added('admin')];
  const session = [...client, ...QUEUE, 'item.write', 'task.own', ...added('session')];
  const scopes = {
    read: [...read, ...addedTo('read')],
    comment: [...read, 'comment.write', ...addedTo('comment')],
    work: [...read, 'comment.write', 'item.write', 'task.own', ...addedTo('work')],
    ...Object.fromEntries(own.map(([name, abilities]) => [name, [...abilities, ...addedTo(name)]])),
    client: ['tracker.read', ...addedTo('client')],
  };
  const freezeAll = (table) => Object.freeze(Object.fromEntries(Object.entries(table).map(([k, v]) => [k, Object.freeze([...v])])));
  return {
    roles: freezeAll({ client, team, admin, [SESSION_ROLE]: session, [COLLECTOR_ROLE]: ['eng.ingest'] }),
    scopes: freezeAll(scopes),
    scopeNames: Object.freeze(Object.keys(scopes)),
    notOnCompany: Object.freeze(['agents.manage', ...added('notOnCompany')]),
  };
}

const TABLES = abilityTables(MODULES);

/** Each role's abilities (docs/API.md, "Who is calling"). An agent's are its scope's (`AGENT_SCOPE_ABILITIES`). */
export const ROLE_ABILITIES = TABLES.roles;
/** The agent scopes, in the order they are offered, and each one's abilities. */
export const AGENT_SCOPES = TABLES.scopeNames;
export const AGENT_SCOPE_ABILITIES = TABLES.scopes;

/**
 * What a role gains when its person is **staff** (`isStaff`): the team and admins, whatever their
 * email (the owner, 2026-12-01: "i want to invite whoever … i want to a project, and give them
 * whatever … role i want to give them"). Engineering's cost and velocity are staff's alone
 * (docs/API.md, "Engineering"), and so is the team guide (`help.read`: the owner, 2026-11-27, "we're not
 * going to let non-employees read this stuff"): a client never has them, whatever their email,
 * and nor does a client's own team member, whose email is the client's. So is the list of every
 * Tracker the team runs (`trackers.read`: the switcher and the company's front door,
 * server/trackerLinks.js), which names every client: the Trackers are apart so that no client
 * sees another's.
 */
const STAFF = ['eng.read', 'help.read', 'trackers.read'];
export const STAFF_ABILITIES = Object.freeze({
  team: Object.freeze(STAFF),
  admin: Object.freeze(STAFF),
});

/** The roles that run unattended on a key, taken over https alone: a session's, the collector's and an agent's. */
export const HTTPS_ONLY_ROLES = Object.freeze([SESSION_ROLE, COLLECTOR_ROLE, AGENT_ROLE]);

/** What no one may do on the company's Tracker, whatever their role (`abilityTables`). */
const NOT_ON_COMPANY = TABLES.notOnCompany;

/** What a Tracker is: one project's (the default), or the company's, which holds every project and lets only staff in. */
export const TRACKER_MODES = Object.freeze(['project', 'company']);
export const modeOf = (config) => (config?.mode === 'company' ? 'company' : 'project');

/** Whether `person` is staff: the team or an admin, whatever their email. The role an admin gives decides. */
export const isStaff = (person) => typeof person?.role === 'string' && Object.hasOwn(STAFF_ABILITIES, person.role);

/**
 * What `person` may do: their role's abilities, and the staff's when they are staff under
 * `config` (none without it); an agent's scope's (`person.scope`); none for no one. On the
 * company's Tracker an agent may do nothing, and no one may manage agents.
 */
export const abilitiesOf = (person, config) => {
  const role = person?.role;
  const company = modeOf(config) === 'company';
  if (role === AGENT_ROLE) return !company && Object.hasOwn(AGENT_SCOPE_ABILITIES, person.scope) ? AGENT_SCOPE_ABILITIES[person.scope] : [];
  if (typeof role !== 'string' || !Object.hasOwn(ROLE_ABILITIES, role)) return [];
  const own = company ? ROLE_ABILITIES[role].filter((ability) => !NOT_ON_COMPANY.includes(ability)) : ROLE_ABILITIES[role];
  return isStaff(person) ? [...own, ...STAFF_ABILITIES[role]] : own;
};

/** Whether `person` may do `ability` (under `config`, for what staff may). */
export const may = (person, ability, config) => abilitiesOf(person, config).includes(ability);

/** The roles that may do `ability`: a query that picks people by what they may do asks this, never a role's name. */
export const rolesThatMay = (ability) => Object.keys(ROLE_ABILITIES).filter((role) => ROLE_ABILITIES[role].includes(ability));

/**
 * What decides a person's abilities, in one word: their role, or for an agent its role and scope
 * (`agent:work`). A query matches it as `role || coalesce(':' || agent_scope, '')`.
 */
export const grantOf = (person) => (person?.role === AGENT_ROLE ? `${AGENT_ROLE}:${person.scope}` : person?.role ?? null);

/** Every grant (`grantOf`) that may do `ability`: the roles that may, and `agent:<scope>` for each agent scope that may. */
export const grantsThatMay = (ability) => [...rolesThatMay(ability), ...AGENT_SCOPES.filter((scope) => AGENT_SCOPE_ABILITIES[scope].includes(ability)).map((scope) => `${AGENT_ROLE}:${scope}`)];

/** Whether `person` is an agent: a program on an agent's key (`pma_`), whose abilities are its scope's. */
export const isAgent = (person) => person?.role === AGENT_ROLE;

/** Whether `person` may be signed in, or call with a key, here: anyone, but no agent on the company's Tracker (it takes no agents). */
export const admitted = (person, config) => modeOf(config) !== 'company' || !isAgent(person);

/** Whether a key's person must reach the Tracker over https alone: one that works unattended. */
export const httpsOnly = (person) => HTTPS_ONLY_ROLES.includes(person?.role);

/** An email address as kept (trimmed, lower-cased), or null when it isn't one: every way in that vouches for an email checks it here. */
export function emailOf(text) {
  if (typeof text !== 'string') return null;
  const email = text.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z0-9-]{2,}$/.test(email) ? email : null;
}

/**
 * The team guide's address for whoever asks here (`config.help`), or null. Signed in, staff's alone
 * (`help.read`), never a client's whatever their email, nor an agent's; signed out (`person` null)
 * the Tracker can't tell who is reading, so only where `HELP_ON_SIGN_IN` says no client signs in.
 */
export const helpFor = (person, config) => {
  const help = config?.help;
  if (!help?.url) return null;
  if (person) return may(person, 'help.read', config) ? help.url : null;
  return help.onSignIn === true ? help.url : null;
};

/** A person as `/api/me` answers them, with what they may do under `config`. */
export const personAnswer = (person, config) => ({ id: person.id, name: person.name, role: person.role, abilities: [...abilitiesOf(person, config)] });

/** What a refused call answers, by why: no session, or a role that may not. */
export const PEOPLE_SAYS = Object.freeze({
  signedOut: 'You’re signed out. Open the Tracker again from the app you came from.',
  notAllowed: 'Your role in this project doesn’t let you do that.',
  crossSite: 'That change didn’t come from the Tracker’s own pages, so it wasn’t made.',
});
