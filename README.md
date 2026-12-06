# Launchpad Tracker

An open-source project tracker for people and agents, with templates.

https://github.com/user-attachments/assets/f70379cd-8345-416c-97c3-b1e218af6992

A three-minute walkthrough, with sound: a new Tracker takes the post-quantum template's plan;
Overall, Scope and Current week show it; an admin adds people and an agent with a key of its own;
the agent takes its next task from the command line, runs the done check and reports the result
while the web app follows; and a task that would change production waits for a person to decide.
Everything shown is a local install of this repository with demo data.

A **Tracker** holds a project's goals and tasks, each task with a done check (a command that
says when it is finished), its status, its history, the people working on it and the keys that
let agents work on it. A **template** sets a Tracker up for one kind of project: the goals and
tasks to start from, the method, the prompts an agent follows and the reference pages a person
reads.

The **[Tracker application](tracker/)** is a service of its own, one per project, with its own
Postgres database: its Overall, Current week, Scope and Engineering views, people and their roles,
agents with keys of their own, and an MCP endpoint through which agents take and finish tasks. The
**[session command line](src/launchpad_tracker/)**, `launchpad-tracker`, works a plan on a Tracker
and pushes a template's plan into one.

The first template is **[post-quantum migration](templates/pqc-migration/)**: moving a system's
public-key cryptography (RSA, elliptic curves) to the NIST post-quantum standards, highest risk
first, with your own AI agent or by hand. The repository also carries
**[secret-broker](secret-broker/)**, an MCP server that lets an agent call a backend that needs a
secret without the secret ever reaching the model, the agent harness or the tool results.

> The templates also work without the Tracker: every prompt, page and tool under `templates/` is
> plain files you can use on their own.

## Who it is for

- Engineering teams that want to plan and run a migration with agents doing much of the work
  and people deciding what touches production.
- Anyone who wants a worked example of a template, to write one for their own kind of project
  (see [templates/README.md](templates/README.md)).
- Teams that let agents call internal APIs and want the credentials kept out of the model's
  context ([secret-broker/](secret-broker/)).

## Start in ten minutes: the post-quantum template

1. Clone this repository next to the code you want to migrate.
2. Read [the index of recommendations](templates/pqc-migration/recommendations/README.md) and
   find your systems in its "I have X" table. That tells you what is at risk and in what order.
3. Give your agent (any agent: the prompts are plain markdown) the prompt
   [`prompts/inventory-repo.md`](templates/pqc-migration/prompts/inventory-repo.md) and point it at
   one repository. It is read-only and writes one JSON inventory file.
   With Claude Code, run it from this repository and ask for the `pqc-inventory-repo` skill.
4. Turn the inventory into tasks:

   ```sh
   python3 templates/pqc-migration/tools/inventory_to_tasks.py convert inventory.json > queue.json
   ```

5. Work the tasks in wave order, starting with wave 0 (changes that touch nothing running). The
   [playbook](templates/pqc-migration/playbook.md) explains each wave and who decides what.
6. Optionally, run a Tracker ([tracker/README.md](tracker/README.md)) and push the plan and the
   tasks into it. A template's links are relative to its folder, so give `push` the folder's
   address (where your copy of the template can be read):

   ```sh
   uv tool install .                # or: uv sync, then uv run launchpad-tracker ...
   # a session's key, made where the Tracker runs: node scripts/session-key.js --name "pqc session"
   export TRACKER_URL=https://tracker.example.com TRACKER_KEY=pmp_...
   launchpad-tracker push templates/pqc-migration/plan.json --base-url <the folder's address>
   launchpad-tracker push queue.json --base-url <the folder's address>
   ```

[prompts/README.md](templates/pqc-migration/prompts/README.md) gives the full order, and
[AGENTS.md](AGENTS.md) tells any agent how to use the prompts.

## What this is not

- **Not a scanner product.** The prompts guide an agent through a search; they find what a careful
  person would find, and they miss crypto hidden in binaries and dependencies they do not open.
- **Not legal, compliance or audit advice.** Dates and standards are cited with sources so you can
  check them; what applies to you is your decision.
- **Not a guarantee.** Nothing here makes a system secure. Every version and vendor fact on the
  reference pages was checked against a primary source on the date it shows, and those facts age:
  re-check before you rely on one.

## Repository layout

| Path | What it is |
|---|---|
| [`tracker/`](tracker/) | The Tracker application: its server (Node, Postgres), its pages (React), its MCP endpoint, its browser flows and its deploy files (a container image, Docker Compose, Kubernetes). [`tracker/README.md`](tracker/README.md) says how to deploy and work on it; [`tracker/docs/API.md`](tracker/docs/API.md) is its calls |
| [`src/launchpad_tracker/`](src/launchpad_tracker/) | The session command line, `launchpad-tracker`: `next`, `take`, `done`, `status`, `edit`, `history`, `show`, `check` and `push` on a Tracker, and `queue --check` for queue files. Python's standard library only |
| [`tests/`](tests/) | The command line's tests |
| [`templates/`](templates/) | Templates. [`README.md`](templates/README.md) says what a template is and how to write one |
| [`templates/pqc-migration/`](templates/pqc-migration/) | The post-quantum migration template: recommendations, prompts, playbook, plan, inventory schema and tools |
| [`templates/_blank/`](templates/_blank/) | An empty template that shows the layout |
| [`secret-broker/`](secret-broker/) | MCP server that keeps secrets away from the model |
| `.claude/skills/` | Thin Claude Code wrappers around the template prompts |
| [`AGENTS.md`](AGENTS.md) | How any agent should use the prompts and work in this repository |
| [`tools/`](tools/) | Repository checks, including the leak check that runs before every commit and in CI |

## Development

```sh
uv sync --locked                 # the command line, and the tools and tests for the repository and templates
uv run pytest                    # the command line's tests, the template tools' and the leak check's
uv run ruff check . && uv run ruff format --check .
uv run launchpad-tracker --help  # the command line, under its name
python3 tools/leak_check.py      # also runs as a pre-commit hook: git config core.hooksPath .githooks
(cd secret-broker && uv sync --locked && uv run pytest)
```

The Tracker, from `tracker/` (Node 24 or later, and Docker for its tests' Postgres 18):

```sh
cd tracker
npm ci
docker compose -f deploy/compose.test.yml up -d       # the tests' Postgres, on 55432
npm run typecheck && npm run test:web                 # the pages' types and rules
npm run test:coverage                                 # the server, unit and integration, with its coverage floor
npm run build && npx playwright install chromium
npm run test:e2e                                      # the browser flows, light and dark, and on a phone
npm run test:done-state                               # a plain install, taking both templates' plans
```

`tools/leak_check.py` comes with no list of private names: it runs its pattern rules (account ids,
home paths, email addresses, public IP addresses, cloud resource ids). If you keep a list of names
that must never appear, hash it with `python3 tools/leak_check.py hash TERMS_FILE > HASHES`, keep
the hash file outside the repository (a salted hash of a short name is found again by hashing a
dictionary of names), and give it to the check with `--terms HASHES` or `LEAK_TERMS`.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Who publishes it

Launchpad Tracker is published by [Family Digital Foundation](https://familydigital.org/about), a
501(c)(3) nonprofit that develops open safety standards.

## Licence

[MIT License with the Commons Clause](LICENSE). In short: you may use, copy and change everything here,
including inside your own company as a tool. You may not sell it: no product or service offered to others
for a fee whose value comes entirely or substantially from this software, hosting and consulting included.
That condition makes this a source-available licence, not an open-source one. The licence text governs;
this summary does not.
