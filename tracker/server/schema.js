// The schema: what a new Tracker's database starts as (the baseline), and every change since, in order. A
// change once released is never edited: a change is a new entry in `CHANGES`, with the next id. `db.migrate()`
// runs what the database's ledger (`schema_migrations`) lacks, at start.
//
// A Tracker whose database was made before the baseline keeps the migrations that made it, one entry a change
// (`server/migrations.js`, which a copy of the Tracker may not have; the baseline is the schema they end at), and
// takes the same changes after them.
import { optionalImport } from './optional.js';

/** A person, an item and its changes, who made and changed it, a proposal, a version, a removal. */
const ITEM_META = `
    created_at   timestamptz NOT NULL DEFAULT now(),
    created_by   text REFERENCES people(id) ON DELETE SET NULL,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    updated_by   text REFERENCES people(id) ON DELETE SET NULL,
    set_by       text NOT NULL DEFAULT 'person' CHECK (set_by IN ('person', 'agent')),
    proposed     boolean NOT NULL DEFAULT false,
    version      int NOT NULL DEFAULT 1,
    removed_at   timestamptz,
    removed_by   text REFERENCES people(id) ON DELETE SET NULL,
    removed_note text`;

/**
 * The baseline (docs/API.md says what each field is):
 * - who: people (a role each; an agent with its scope), their sessions, the sign-in links used, their ways in
 *   (`logins`: the host's id, Google, an emailed link, a password), the emailed links, their own keys;
 * - the project's settings, one row;
 * - the plan: goals, tasks, dates (a milestone on its target), comments, the agent's runs and its key, and each
 *   change's earlier state with who made it and why (`tracker_changes`);
 * - alerts and the days they were swept;
 * - engineering: its projects, its people, costs, work, use of tools, pull requests, deploys, coverage and the
 *   batches that sent them.
 */
const BASELINE_SQL = `
  CREATE TABLE people (
    id            text PRIMARY KEY,
    name          text NOT NULL,
    role          text NOT NULL CHECK (role IN ('admin', 'team', 'client', 'session', 'collector', 'agent')),
    created_at    timestamptz NOT NULL DEFAULT now(),
    signed_in_at  timestamptz,
    email         text CHECK (email = lower(email)),
    removed_at    timestamptz,
    invited_by    text REFERENCES people(id) ON DELETE SET NULL,
    agent_scope   text CHECK (agent_scope IN ('read', 'comment', 'work', 'client')),
    CONSTRAINT people_agent_has_scope CHECK ((role = 'agent') = (agent_scope IS NOT NULL))
  );
  CREATE UNIQUE INDEX people_email_idx ON people (email) WHERE email IS NOT NULL;
  CREATE TABLE sessions (
    token_hash  text PRIMARY KEY,
    person_id   text NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL
  );
  CREATE INDEX sessions_expires_idx ON sessions (expires_at);
  CREATE TABLE sign_in_tokens (
    jti         text PRIMARY KEY,
    expires_at  timestamptz NOT NULL
  );
  CREATE INDEX sign_in_tokens_expires_idx ON sign_in_tokens (expires_at);
  CREATE TABLE project (
    id          boolean PRIMARY KEY DEFAULT true CHECK (id),
    settings    jsonb NOT NULL DEFAULT '{}',
    version     int NOT NULL DEFAULT 0,
    updated_at  timestamptz,
    updated_by  text REFERENCES people(id) ON DELETE SET NULL
  );
  INSERT INTO project (id) VALUES (true);
  CREATE TABLE logins (
    source         text NOT NULL CHECK (source IN ('host', 'google', 'email', 'password')),
    subject        text NOT NULL,
    person_id      text NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    created_at     timestamptz NOT NULL DEFAULT now(),
    signed_in_at   timestamptz,
    password_hash  text,
    PRIMARY KEY (source, subject),
    CONSTRAINT logins_password_hash_check CHECK ((source = 'password') = (password_hash IS NOT NULL))
  );
  CREATE INDEX logins_person_idx ON logins (person_id);
  CREATE TABLE email_links (
    token_hash  text PRIMARY KEY,
    person_id   text NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz
  );
  CREATE INDEX email_links_person_idx ON email_links (person_id, created_at DESC);
  CREATE TABLE personal_keys (
    id            text PRIMARY KEY,
    person_id     text NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    key_hash      text NOT NULL UNIQUE,
    last4         text NOT NULL,
    label         text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    last_used_at  timestamptz,
    revoked_at    timestamptz
  );
  CREATE INDEX personal_keys_person_idx ON personal_keys (person_id) WHERE revoked_at IS NULL;

  CREATE TABLE tracker_goals (
    id           text PRIMARY KEY,
    name         text NOT NULL,
    means        text,
    from_date    date,
    to_date      date,
    color        int CHECK (color BETWEEN 1 AND 8),
    sort         int,
    note         text,
    src          text,${ITEM_META}
  );
  CREATE TABLE tracker_tasks (
    id              text PRIMARY KEY,
    goal_id         text REFERENCES tracker_goals(id) ON DELETE SET NULL,
    title           text NOT NULL,
    what            text,
    owner_id        text REFERENCES people(id) ON DELETE SET NULL,
    assigned_by     text REFERENCES people(id) ON DELETE SET NULL,
    status          text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'qa', 'approved', 'done', 'decide')),
    week            text CHECK (week ~ '^[0-9]{4}-W[0-9]{2}$'),
    start_date      date,
    end_date        date,
    priority        text CHECK (priority IN ('high', 'low')),
    note            text,
    parts           jsonb NOT NULL DEFAULT '[]',
    waits_on        text[] NOT NULL DEFAULT '{}',
    src             text,
    url             text,
    extra           boolean NOT NULL DEFAULT false,
    risk            int CHECK (risk BETWEEN 1 AND 3),
    done_on         date,
    in_plan_from    date,${ITEM_META},
    done_check      text,
    result          text,
    result_on       date,
    capabilities    text[] NOT NULL DEFAULT '{}',
    session         text,
    planning        boolean NOT NULL DEFAULT false,
    queue           jsonb NOT NULL DEFAULT '{}'
  );
  CREATE INDEX tracker_tasks_goal_idx ON tracker_tasks (goal_id);
  CREATE INDEX tracker_tasks_owner_idx ON tracker_tasks (owner_id);
  CREATE TABLE tracker_dates (
    id              text PRIMARY KEY,
    kind            text NOT NULL CHECK (kind IN ('milestone')),
    title           text NOT NULL,
    notes           text,
    target          date,
    until           date,
    status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dropped', 'hit')),
    hit_on          date,
    goal_id         text REFERENCES tracker_goals(id) ON DELETE SET NULL,
    source          text,${ITEM_META},
    CHECK (kind <> 'milestone' OR target IS NOT NULL)
  );
  CREATE INDEX tracker_dates_goal_idx ON tracker_dates (goal_id);
  CREATE TABLE tracker_comments (
    id           text PRIMARY KEY,
    item_kind    text NOT NULL CHECK (item_kind IN ('goals', 'tasks', 'dates')),
    item_id      text NOT NULL,
    author_id    text REFERENCES people(id) ON DELETE SET NULL,
    body         text NOT NULL,
    resolved_at  timestamptz,
    resolved_by  text REFERENCES people(id) ON DELETE SET NULL,${ITEM_META}
  );
  CREATE INDEX tracker_comments_item_idx ON tracker_comments (item_kind, item_id, created_at);
  CREATE TABLE tracker_runs (
    id               text PRIMARY KEY,
    ran_at           timestamptz NOT NULL,
    mode             text NOT NULL CHECK (mode IN ('daily', 'plan')),
    note             text,
    since            jsonb NOT NULL DEFAULT '[]',
    unplanned        jsonb NOT NULL DEFAULT '[]',
    scope            jsonb NOT NULL DEFAULT '[]',
    read_notes       text[] NOT NULL DEFAULT '{}',
    planned          jsonb NOT NULL DEFAULT '{}',
    week_key         text CHECK (week_key ~ '^[0-9]{4}-W[0-9]{2}$'),
    week_summary     jsonb,
    last_pr_check    timestamptz,${ITEM_META}
  );
  CREATE INDEX tracker_runs_ran_idx ON tracker_runs (ran_at DESC, id DESC);
  CREATE INDEX tracker_runs_week_idx ON tracker_runs (week_key, ran_at DESC) WHERE week_key IS NOT NULL;
  CREATE TABLE tracker_agent_keys (
    id           text PRIMARY KEY,
    key_hash     text NOT NULL UNIQUE,
    last4        text NOT NULL,
    created_by   text REFERENCES people(id) ON DELETE SET NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz,
    revoked_at   timestamptz,
    revoked_by   text REFERENCES people(id) ON DELETE SET NULL
  );
  CREATE UNIQUE INDEX tracker_agent_keys_live_idx ON tracker_agent_keys ((true)) WHERE revoked_at IS NULL;
  CREATE TABLE tracker_changes (
    id          bigserial PRIMARY KEY,
    kind        text NOT NULL CHECK (kind IN ('goals', 'tasks', 'dates')),
    item_id     text NOT NULL,
    version     int NOT NULL,
    changed_at  timestamptz NOT NULL DEFAULT now(),
    changed_by  text REFERENCES people(id) ON DELETE SET NULL,
    set_by      text NOT NULL CHECK (set_by IN ('person', 'agent')),
    before      jsonb NOT NULL,
    reason      text CHECK (char_length(reason) BETWEEN 1 AND 1000),
    overrode    text CHECK (char_length(overrode) BETWEEN 1 AND 2000),
    acting_as   text CHECK (char_length(acting_as) BETWEEN 1 AND 60)
  );
  CREATE INDEX tracker_changes_item_idx ON tracker_changes (kind, item_id, version);

  CREATE TABLE alerts (
    id           text PRIMARY KEY,
    key          text NOT NULL UNIQUE,
    kind         text NOT NULL CHECK (kind IN ('behind', 'quiet', 'agent')),
    item_kind    text CHECK (item_kind IN ('goals', 'tasks', 'dates')),
    item_id      text,
    words        text NOT NULL,
    href         text NOT NULL,
    raised_by    text NOT NULL CHECK (raised_by IN ('rules', 'agent')),
    raised_at    timestamptz NOT NULL DEFAULT now(),
    resolved_at  timestamptz,
    sent_at      timestamptz,
    send_error   text,
    send_tries   int NOT NULL DEFAULT 0,
    CHECK ((item_kind IS NULL) = (item_id IS NULL)),
    CHECK ((kind = 'agent') = (raised_by = 'agent'))
  );
  CREATE INDEX alerts_open_idx ON alerts (raised_at) WHERE resolved_at IS NULL;
  CREATE INDEX alerts_resolved_idx ON alerts (resolved_at) WHERE resolved_at IS NOT NULL;
  CREATE TABLE alert_sweeps (
    day       date PRIMARY KEY,
    swept_at  timestamptz NOT NULL DEFAULT now(),
    raised    int NOT NULL,
    resolved  int NOT NULL
  );

  CREATE TABLE eng_projects (
    id      text PRIMARY KEY,
    name    text NOT NULL,
    client  text,
    owner   text NOT NULL,
    shared  boolean NOT NULL DEFAULT false
  );
  CREATE TABLE eng_people (
    login    text PRIMARY KEY,
    name     text NOT NULL,
    email    text,
    company  text NOT NULL,
    kind     text NOT NULL CHECK (kind IN ('person', 'agent', 'bot'))
  );
  CREATE TABLE eng_costs (
    day        date NOT NULL,
    project    text NOT NULL,
    provider   text NOT NULL,
    source     text NOT NULL,
    category   text NOT NULL,
    detail     text NOT NULL DEFAULT '',
    usd        numeric NOT NULL,
    quantity   numeric,
    unit       text,
    estimated  boolean NOT NULL DEFAULT false,
    PRIMARY KEY (day, project, provider, source, category, detail)
  );
  CREATE INDEX eng_costs_project_day_idx ON eng_costs (project, day);
  CREATE TABLE eng_work (
    day               date NOT NULL,
    project           text NOT NULL,
    repo              text NOT NULL,
    login             text NOT NULL,
    prs_opened        int NOT NULL DEFAULT 0,
    prs_merged        int NOT NULL DEFAULT 0,
    commits           int NOT NULL DEFAULT 0,
    direct_pushes     int NOT NULL DEFAULT 0,
    add_code          int NOT NULL DEFAULT 0,
    add_tests         int NOT NULL DEFAULT 0,
    add_docs          int NOT NULL DEFAULT 0,
    add_config        int NOT NULL DEFAULT 0,
    add_other         int NOT NULL DEFAULT 0,
    del_total         int NOT NULL DEFAULT 0,
    reviews_given     int NOT NULL DEFAULT 0,
    reviews_received  int NOT NULL DEFAULT 0,
    claude_commits    int NOT NULL DEFAULT 0,
    merge_hours_sum   numeric NOT NULL DEFAULT 0,
    merge_hours_n     int NOT NULL DEFAULT 0,
    PRIMARY KEY (day, project, repo, login)
  );
  CREATE INDEX eng_work_project_day_idx ON eng_work (project, day);
  CREATE INDEX eng_work_login_day_idx ON eng_work (login, day);
  CREATE TABLE eng_usage (
    day                 date NOT NULL,
    project             text NOT NULL,
    login               text NOT NULL,
    tool                text NOT NULL,
    sessions            int NOT NULL DEFAULT 0,
    input_tokens        bigint NOT NULL DEFAULT 0,
    output_tokens       bigint NOT NULL DEFAULT 0,
    cache_read_tokens   bigint NOT NULL DEFAULT 0,
    cache_write_tokens  bigint NOT NULL DEFAULT 0,
    list_usd            numeric NOT NULL DEFAULT 0,
    PRIMARY KEY (day, project, login, tool)
  );
  CREATE INDEX eng_usage_project_day_idx ON eng_usage (project, day);
  CREATE INDEX eng_usage_login_day_idx ON eng_usage (login, day);
  CREATE TABLE eng_prs (
    repo        text NOT NULL,
    number      int NOT NULL,
    project     text NOT NULL,
    title       text NOT NULL DEFAULT '',
    url         text NOT NULL,
    author      text NOT NULL,
    created_at  timestamptz NOT NULL,
    merged_at   timestamptz,
    merged_by   text,
    additions   int NOT NULL DEFAULT 0,
    deletions   int NOT NULL DEFAULT 0,
    kinds       jsonb NOT NULL DEFAULT '{}',
    reviewers   jsonb NOT NULL DEFAULT '[]',
    PRIMARY KEY (repo, number)
  );
  CREATE INDEX eng_prs_project_created_idx ON eng_prs (project, created_at);
  CREATE INDEX eng_prs_project_merged_idx ON eng_prs (project, merged_at) WHERE merged_at IS NOT NULL;
  CREATE INDEX eng_prs_author_created_idx ON eng_prs (author, created_at);
  CREATE TABLE eng_deploys (
    day        date NOT NULL,
    project    text NOT NULL,
    repo       text NOT NULL,
    target     text NOT NULL,
    ok         int NOT NULL DEFAULT 0,
    failed     int NOT NULL DEFAULT 0,
    blocked    int NOT NULL DEFAULT 0,
    cancelled  int NOT NULL DEFAULT 0,
    PRIMARY KEY (day, project, repo, target)
  );
  CREATE INDEX eng_deploys_project_day_idx ON eng_deploys (project, day);
  CREATE TABLE eng_coverage (
    month   date NOT NULL CHECK (extract(day FROM month) = 1),
    source  text NOT NULL,
    level   text NOT NULL,
    note    text,
    PRIMARY KEY (month, source)
  );
  CREATE TABLE eng_batches (
    id          text PRIMARY KEY,
    at          timestamptz NOT NULL DEFAULT now(),
    key_id      text REFERENCES personal_keys(id) ON DELETE SET NULL,
    table_name  text NOT NULL,
    project     text,
    login       text,
    from_day    date NOT NULL,
    to_day      date NOT NULL,
    replaced    int NOT NULL,
    inserted    int NOT NULL,
    covers      jsonb
  );
  CREATE INDEX eng_batches_table_at_idx ON eng_batches (table_name, at DESC);
`;

/** The baseline: the schema at the id of the last change it holds, so a change after it has the next id everywhere. */
export const BASELINE = Object.freeze({ id: 16, name: 'baseline', sql: BASELINE_SQL });

/** Every change since the baseline, in order, each with the next id. */
export const CHANGES = Object.freeze([]);

/**
 * The released migrations `load()` gives (`server/migrations.js`'s `MIGRATIONS`), or null where this copy has no
 * such file. Any other failure to load them is thrown: a Tracker never starts at the baseline by mistake.
 */
export async function releasedFrom(load) {
  return (await optionalImport(load, 'server/migrations.js'))?.MIGRATIONS ?? null;
}

/**
 * The list a database is migrated by: the migrations that made a database from before the baseline (`released`,
 * ending at the baseline's id), or the baseline, then every change since.
 */
export function schemaOf(released = null) {
  if (released && released.at(-1)?.id !== BASELINE.id) throw new Error(`The released migrations end at ${released.at(-1)?.id}, not the baseline's ${BASELINE.id}.`);
  return Object.freeze([...(released ?? [BASELINE]), ...CHANGES]);
}
