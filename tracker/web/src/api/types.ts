/**
 * What the server answers (docs/API.md): the person signed in, the project's
 * settings and the Tracker's items. Types only, so the rules' tests run them
 * as written.
 */

/**
 * What a role may do (`server/people.js`): every check asks one of these, never a role's name. A module adds its own
 * to this interface (`declare module '../api/types.ts'`, in its file in `src/modules/`).
 */
export interface Abilities {
  'tracker.read': true;
  'comment.write': true;
  'queue.read': true;
  'item.write': true;
  'task.own': true;
  'agent.key': true;
  'agents.manage': true;
  'tracker.import': true;
  'project.change': true;
  'people.invite': true;
  'eng.read': true;
  'help.read': true;
  'trackers.read': true;
}
export type Ability = keyof Abilities;

export type Person = { id: string; name: string; role: 'admin' | 'team' | 'client' | 'session' | 'agent'; abilities: Ability[] };

/**
 * What an agent's key may do (docs/API.md, "Agents"): read; read and comment; work the plan; read what a client sees.
 * A module adds a scope of its own to this interface, as it does an ability.
 */
export interface AgentScopes {
  read: true;
  comment: true;
  work: true;
  client: true;
}
export type AgentScope = keyof AgentScopes;

/** An agent as People lists it (`GET /api/agents`): its scope, who added it and when, and its live key's last 4 and use. Never a key. */
export type Agent = {
  id: string;
  name: string;
  scope: AgentScope;
  abilities: Ability[];
  createdAt: string;
  createdBy: { id: string; name: string | null } | null;
  key: { last4: string; createdAt: string; lastUsedAt: string | null } | null;
};

/** An agent just added, or given a new key: its key, shown this once. */
export type AgentMade = { agent: Agent; key: string };

/**
 * The host app the Tracker is opened from, where a signed-out person goes to
 * sign in, and the other ways in this Tracker offers: Google (the team's own)
 * and an emailed link (invited people's).
 */
/**
 * The host app and the ways in. `signsIn` false: `url` is only the project's home (a repository, say) and its link
 * signs no one in here; a server that doesn't say is taken to sign people in.
 */
/** The host app whose link opens the Tracker; `name` and `url` null where there is none (people sign in here alone). */
export type Host = { name: string | null; url: string | null; signsIn?: boolean; google: boolean; email: boolean; password: boolean };

/**
 * One of every Tracker the team runs (`/api/me`'s `trackers`, staff's alone): its id, what staff call it, its address,
 * whether a client's people read it, and whether it is this one. The id comes as `id`, or as `contract`, its first name,
 * where `TRACKER_LINKS` gives it so (`trackerIdOf` reads either).
 */
export type TrackerLink = ({ id: string } | { contract: string }) & { name: string; url: string; client: boolean; current: boolean };

/**
 * `GET /api/me`: the person (null when signed out) and the host; `mode`, which Tracker this is: a
 * project's, or the company's (docs/API.md, "Engineering"), a project's when the server doesn't say; `help`,
 * the team guide's address for this person (staff's alone), null or left out for none; for staff
 * (`trackers.read`) alone, every Tracker the team runs, for the switcher and the company's front door; and
 * what each module adds (server/modules.js, `me`).
 */
export type Me = { person: Person | null; host: Host; mode?: 'project' | 'company'; localOnly?: boolean; help?: string | null; trackers?: TrackerLink[] };

/** A way a person signs in: the host app's link, Google, an emailed link, a password. */
export type Via = 'host' | 'google' | 'email' | 'password';

/**
 * A person as an admin sees them (`GET /api/people`): the people who sign in, and those who run on a key alone, a
 * session's and the collector's (`collector`, made by scripts/collector-key.js to push engineering's batches).
 */
export type ListedPerson = {
  id: string;
  name: string;
  role: Person['role'] | 'collector';
  email: string | null;
  via: Via[];
  signedInAt: string | null;
  invitedBy: { id: string; name: string | null } | null;
};

/** A link an admin sent: emailed, or handed to them to send (`link`), with why when the mail didn't go. */
export type LinkSent = { emailed: boolean; link?: string; mailError?: string };

/** A password the Tracker made for an admin to give someone, shown once. */
export type PasswordMade = { person: ListedPerson; password: string };

/** One project's settings (`GET /api/project`): its words and its calendar. A module adds its own to it (src/modules). */
export interface ProjectSettings {
  name: string;
  summary: string;
  client: string;
  planOwner: string;
  start: string | null;
  paceFrom: string | null;
  holds: { from: string; to: string; label: string }[];
  targets: { date: string; label: string; short: string; major: boolean }[];
  /** What the project calls a client (and what a module names), where it calls them something else; left out where it doesn't. */
  words?: ProjectWords;
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** The words a project may set (`words`): the client's, and each a module adds to this interface. */
export interface ProjectWords {
  client: string;
}

/**
 * The Tracker's kinds of item, as its calls name them, each with its item's type. A module adds its own to this
 * interface, as it does an ability.
 */
export interface TrackerKinds {
  goals: TrackerGoal;
  tasks: TrackerTask;
  dates: TrackerDate;
}
export type TrackerKind = keyof TrackerKinds;

/** What every item says besides its own fields: who and when, a version, the agent's or a person's, proposed, removed. */
export type TrackerMeta = {
  id: string;
  version: number;
  setBy: 'person' | 'agent';
  proposed: boolean;
  removed: boolean;
  removedAt: string | null;
  removedBy: string | null;
  removedNote: string | null;
  createdAt: string | null;
  createdBy: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

export type TrackerGoal = TrackerMeta & {
  name: string;
  means: string | null;
  from: string | null;
  to: string | null;
  color: number | null;
  order: number | null;
  note: string | null;
  src: string | null;
};

export type TrackerTaskStatus = 'todo' | 'doing' | 'qa' | 'approved' | 'done' | 'decide';
export type TrackerPart = { t: string; s: 'todo' | 'doing' | 'done' };

/** A task's fields; a module adds its own to this interface (`TrackerTaskFields`), each optional. */
export interface TrackerTaskFields {
  title: string;
  what: string | null;
  goal: string | null;
  owner: string | null;
  assignedBy: string | null;
  status: TrackerTaskStatus;
  week: string | null;
  start: string | null;
  end: string | null;
  priority: 'high' | 'low' | null;
  note: string | null;
  parts: TrackerPart[];
  waitsOn: string[];
  src: string | null;
  url: string | null;
  extra: boolean;
  risk: number | null;
  doneOn: string | null;
  inPlanFrom: string | null;
  /** The check that says the task is finished, and that check's last result and its day. */
  doneCheck: string | null;
  result: string | null;
  resultOn: string | null;
  /** What the work needs (a key, a service), the session that has it, and whether it is a planning item. */
  capabilities: string[];
  session: string | null;
  planning: boolean;
  /** Whatever else its queue item carried, kept whole. Its `id` (the queue item's own) makes it one of engineering's queue, as `planning` does (server/tracker/model.js, `isQueueItem`). */
  queue: Record<string, unknown>;
  /** Whether a session may take it: todo, and waiting on no open task. Only on the Tracker's one read. */
  ready?: boolean;
}
export type TrackerTask = TrackerMeta & TrackerTaskFields;

/** The kinds of date: the plan's milestone, and each a module adds to this interface. */
export interface TrackerDateKinds {
  milestone: true;
}

/**
 * A date's fields: a milestone on the road, on its `target` (the plan's), or a module's kind of date. A module adds its
 * own fields to this interface (`TrackerDateFields`), each optional.
 */
export interface TrackerDateFields {
  kind: keyof TrackerDateKinds;
  title: string;
  notes: string | null;
  target: string | null;
  until: string | null;
  status: 'open' | 'done' | 'dropped' | 'hit';
  hitOn: string | null;
  goal: string | null;
  source: string | null;
}
export type TrackerDate = TrackerMeta & TrackerDateFields;

export type TrackerItem = TrackerKinds[TrackerKind];

/** The agent's latest run: what it read and found, and when. A module adds its own fields to it (src/modules). */
export interface TrackerRun {
  id: string;
  ranAt: string | null;
  mode: 'daily' | 'plan';
  note: string | null;
  since: { kind?: 'merged' | 'opened'; pr?: string | number; title?: string; url?: string; task?: string | null; at?: string }[];
  unplanned: Record<string, unknown>[];
  scope: { change?: string; source?: string; item?: string }[];
  readNotes: string[];
  planned: Record<string, string>;
  weekKey: string | null;
  weekSummary: Record<string, unknown> | null;
  lastPrCheck: string | null;
}

/**
 * `GET /api/tracker`: everything at once. `team` is everyone who may own a task. `agentKey`, whether the weekday
 * agent has a live key here: without one it can't run (left out by a server that doesn't say).
 */
export interface TrackerData {
  goals: TrackerGoal[];
  tasks: TrackerTask[];
  dates: TrackerDate[];
  run: TrackerRun | null;
  agentKey?: boolean;
  weeks: { week: string; summary: { summary?: string } & Record<string, unknown>; writtenAt: string }[];
  team: { id: string; name: string }[];
  names: Record<string, string>;
}

/** A comment on an item. */
export type TrackerComment = {
  id: string;
  kind: TrackerKind;
  itemId: string;
  author: string | null;
  body: string;
  resolved: boolean;
  resolvedAt: string | null;
  resolvedBy: string | null;
  removed: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  version: number;
};

/** The agent's live key as the Tracker shows it: never the key, but once, when it is made. */
export type TrackerAgentKey = {
  last4: string;
  createdBy: { id: string; name: string | null } | null;
  createdAt: string | null;
  lastUsedAt: string | null;
};

/** What isn't right (docs/API.md, "Alerts"): raised by the daily rules or by the agent, kept until it no longer holds. */
export type AlertKind = 'missed' | 'due-soon' | 'late' | 'behind' | 'quiet' | 'agent';
export type TrackerAlert = {
  id: string;
  key: string;
  kind: AlertKind;
  item: { kind: TrackerKind; id: string } | null;
  words: string;
  /** Where its item is on the Tracker's pages: `/?task=`, `/?goal=`, a module's tab, or `/`. */
  href: string;
  raisedBy: 'rules' | 'agent';
  raisedAt: string;
  resolvedAt: string | null;
  sentAt: string | null;
  sendError: string | null;
};
/** `GET /api/alerts`: open alerts and the last week's resolved ones, when the rules last ran, and whether Slack hears them. */
export type TrackerAlerts = { alerts: TrackerAlert[]; sweptAt: string | null; slack: boolean };
