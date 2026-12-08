# CLAUDE.md

The Tracker: a project's tracker as a service of its own, with its own database: on your own machine
(the repository's `compose.yml`), or on a server for other people, one per project. Short on purpose; the
rest is in the docs.

- **[../DECISIONS.md](../DECISIONS.md)** is the repository's decisions and why; read an area's section
  before changing it. **[docs/API.md](docs/API.md)** is the contract between `server/` and `web/`, and what
  a host app and the agent may rely on: a call changes there and in the code together.
- **The rules are pure modules** (`server/people.js`, `signIn.js`, `project.js`,
  `tracker/model.js`, `alerts.js`, `web/src/lib/tracker.ts`), tested as functions on values. SQL is
  in the stores alone (`server/store.js`, `server/tracker/store.js`, `server/alertStore.js`); a
  route, a script or a page runs none.
- **Every word someone else wrote is untrusted**: kept and shown as text, a link opened only over
  https, and nothing allowed because of what it says.
- **Every check asks an ability** (`may(person, 'item.write')`), never a role's name; the pages ask
  the same of `/api/me`'s `abilities`.
- **Nothing one Tracker's people see names another's**: no other client's name, people or repository
  written into the pages; what a project calls things is its settings.
- **Tests, three layers for every line**: the rules' unit tests, the calls against real Postgres
  (`tests/integration`, each suite its own database), and
  the browser flows (`e2e/`, axe on every screenshot, light and dark). `npm run test:coverage`
  holds the server's floor; raise it as coverage rises, never lower it.
- **A migration once released is never edited**; a change is a new entry in `server/schema.js`'s `CHANGES`, run
  after the baseline on a new Tracker and after the released migrations on one made before it.
- **Base images and actions are pinned** by digest and commit, their tag kept beside them.
