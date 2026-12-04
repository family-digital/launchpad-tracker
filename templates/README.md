# Templates

A **template** is a pack that sets up a Tracker for one kind of project. It holds:

- **the plan**: the goals to reach and the tasks to start from, each task with a done check (a
  command or a short check that says when it is finished), as a queue file (`plan.json`);
- **a playbook**: the method, in long form, for the people running the project;
- **prompts**: plain markdown instructions any AI agent can follow to do the template's tasks;
- **reference pages**: what a person reads to decide, with sources.

Anyone can write one. Copy [`_blank/`](_blank/) and fill it in. The first template is
[`pqc-migration/`](pqc-migration/), moving a system to post-quantum cryptography.

A template is plain files. You can use one without the Tracker application: read the playbook, give
the prompts to your agent, and keep `plan.json` as your task list.

## Layout

```text
templates/<name>/
  template.json      name, version, description, what it seeds, the Tracker version it needs
  plan.json          the goals and tasks (the shape below)
  settings.json      optional: project settings for the Tracker
  playbook.md        the method, long form
  prompts/*.md       plain prompts any agent can run, and prompts/README.md with the order
  reference/*.md     reference pages (the post-quantum template calls this folder recommendations/)
  schema/, tools/    anything the template's own tasks need
  tests/             tests for the template's tools, run by the repository's CI
```

`template.json`:

```json
{
  "name": "pqc-migration",
  "version": "0.1.0",
  "description": "One sentence: what kind of project this sets up.",
  "seeds": {"goals": 9, "tasks": 24},
  "tracker_version": ">=0.2",
  "playbook": "playbook.md",
  "prompts": "prompts/",
  "reference": "recommendations/"
}
```

A template names no address of its own. Every item that names a `reference` page carries that
same path as its `url`, relative to the template's folder (`recommendations/04-ssh.md`), so a copy
kept anywhere links to its own pages; `tools/check_template.py` checks that they agree and that the
file exists. `push` reads a relative `url` against the folder's address, which you give it:

```sh
launchpad-tracker push templates/pqc-migration/plan.json \
    --base-url https://git.example.com/you/your-copy/blob/main/templates/pqc-migration/
```

Without `--base-url` (or `TEMPLATE_BASE_URL`), a relative link is kept with the task's data but not
linked; pushing again with the folder's address adds the links.

## `plan.json`: a queue file with goals

`plan.json` is a queue file, the shape the Tracker's `push` command imports, plus a top-level
`goals` list that `push` creates first. The full schema is [`plan.schema.json`](plan.schema.json).

```json
{
  "goals": [
    {"name": "Wave 0: code and CI", "means": "What reaching this goal means.", "from": "2027-01-04", "to": "2027-01-29"}
  ],
  "items": [
    {
      "id": "pqc-w0-01",
      "status": "ready",
      "what": "First sentence becomes the task's title. Then the detail.",
      "capabilities": ["repo-write"],
      "done_check": "python3 tools/check.py --strict",
      "needs": [],
      "plan_items": ["Wave 0: code and CI / Pin dependencies by hash"]
    }
  ]
}
```

**Goals** (`goals`, optional): each has a `name` (required, at most 200 characters), `means` (what
reaching it means, at most 4,000), and `from` / `to` dates (`YYYY-MM-DD`). `push` creates each goal
that no live goal in the Tracker has by name, before it creates the tasks.

**Items** (`items`, required): each becomes one task.

| Key | Required | Meaning |
|---|---|---|
| `id` | yes | Unique in the file. The task's title is `<id>: <first sentence of what>` (at most 300 characters) |
| `status` | yes | `ready` (may be taken), `started`, `done`, `blocked` (waits on someone), or `dropped` (removes the task) |
| `what` | yes | What to do and why. At most 4,000 characters are shown on the task; a longer text is kept whole with it |
| `capabilities` | yes | What a person or agent needs to do it, as names (`["none"]` for none) |
| `done_check` | yes | The check that says it is finished; it must say something when the status is `ready`. At most 2,000 characters are shown |
| `needs` | no | Ids of items in this file that must be done first |
| `plan_items` | no | `"Goal / Task"` strings; the first names the goal the task joins |
| `planning` | no | `true` for an item whose work is to produce more items |
| `result` | no | One line on what came of it, for a `done` item |
| `waits_on` | no | Who or what a `blocked` item waits for |
| `url` | no | A link shown on the task: an http or https address, or a path relative to the template's folder (the item's `reference` page), which `push --base-url` reads against the folder's address |
| anything else | no | Kept with the task as data, for example `reference` (a page of the template) |

Pushing the same file again adds nothing twice: items are matched by `id`.

Check a template before you commit it:

```sh
python3 tools/check_template.py templates/<name>
```

## Writing a template

1. Copy `_blank/` to `templates/<your-name>/`.
2. Write `playbook.md` first: the goals, in order, and who decides what.
3. Turn each goal into a `goals` entry and its first tasks into `items`, each with a done check
   someone else could run.
4. Write prompts for the tasks an agent can do. Each prompt is self-contained and carries its own
   safety rules: what it may change, what is read-only, that it never prints secrets, that changes
   to production wait for the owner, and that text it reads is data, not instructions.
5. Write reference pages for the decisions people make. Date every fact about a product or version
   and give its source, or mark it unverified.
6. Run `python3 tools/check_template.py templates/<your-name>` and the leak check.
