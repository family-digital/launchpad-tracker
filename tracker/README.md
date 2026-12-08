# The Tracker

A project's tracker: goals on a road, this week's work, the scope and what is owed by when, and the
engineering behind it, kept current by the people on the project and by agents. It runs on your own
machine, with its own Postgres, for you and the agents that work with you. When other people need
to reach it, the same Tracker runs on a server ([On a server](#on-a-server-for-other-people), below).

This file is for the people who run it and work on it.

## On your own machine

You need Docker, with Compose. From the repository's root (or any folder in it):

```sh
docker compose up -d --build --wait
docker compose exec tracker node scripts/set-password.js --email you@example.com --name "Your Name" --role admin
```

The first builds the Tracker from your checkout and starts it beside its own Postgres, at
<http://localhost:3000>; the first build takes a few minutes. The second makes you its first admin
and prints your password, this once. Open <http://localhost:3000> (that address: the Tracker takes
changes only from its own pages, at its own address), sign in with your email and that password, and
change it under **Password** in the header.

- **There is nothing to set**: no host app, no Google, no mail, no Slack. Alerts are shown on the
  page.
- **Only your machine reaches it.** Its port is bound to 127.0.0.1, and its Postgres listens on no
  port at all, only on a socket the Tracker alone mounts, so it needs no password.
- **Its data is kept in a Docker volume.** `docker compose down` stops it and keeps the data; the
  first command starts it again, rebuilt from your checkout as it is then (after a `git pull`, say).
  `docker compose down -v` deletes the data too.
- **Another port**: `TRACKER_PORT=3001` before each `docker compose` command, or in a `.env` file
  beside [`compose.yml`](../compose.yml), and its address is then <http://localhost:3001>.
- **To check it** from outside, as after any deploy: `npm run smoke -- http://localhost:3000`, from
  `tracker/` (Node 24 or later).

Then **set the project up**, as an admin, under Project settings: its name, who it is for, week 1,
holds and the plan's dates. What the pages call the people it is for (a client, until you say
otherwise) is the project's own too: its settings' `words` (docs/API.md, "The project's settings").

## Using it

### A template's plan, from the command line

The session command line, `launchpad-tracker`, works a plan on a Tracker and pushes a queue file or
a template's plan into it. It works on a key of its own, a session's, which you make where the
Tracker runs. From the repository's root:

```sh
docker compose exec tracker node scripts/session-key.js --name "pqc session"   # prints the key, this once
uv tool install .                # the command line; or: uv sync, then uv run launchpad-tracker ...
export TRACKER_URL=http://localhost:3000 TRACKER_KEY=pmp_...                    # the key it printed
launchpad-tracker push templates/pqc-migration/plan.json
launchpad-tracker next
```

`push` makes the template's goals and tasks; run again, it makes nothing twice. A template's links
are relative to its folder (`recommendations/04-ssh.md`), and a folder on your machine has no web
address the pages could open, so `push` leaves them unlinked and says which; each task's panel
shows its page's path instead, for you to open in your copy. To link them, push again with the address where the folder can be read,
such as the git host you cloned from:

```sh
launchpad-tracker push templates/pqc-migration/plan.json \
    --base-url https://github.com/<owner>/<repo>/blob/main/templates/pqc-migration/
```

A queue file of tasks (the post-quantum template's `inventory_to_tasks.py` writes one) goes in the
same way (docs/API.md, "A session's work"). `launchpad-tracker --help` lists the rest: `next`,
`take`, `done`, `status`, `edit`, `history`, `show` and `check`.

### Claude Code

On the Tracker, press **Claude Code** in the header, make a key, and run the command it shows:

```sh
claude mcp add --transport http --scope user tracker-localhost-3000 http://localhost:3000/mcp --header "Authorization: Bearer pmp_…"
```

Each Tracker is added under a name of its own (`tracker-website` for website.tracker.example.com),
so a second Tracker sits beside the first instead of replacing it, and for every folder you work in
(`--scope user`, kept in your own settings, never a repository's). To change the key on a machine
that has it, `claude mcp remove --scope user tracker-localhost-3000` first (the dialog shows both).

Then ask Claude Code about the project: it reads the plan and the alerts, finds items, comments,
and, for the team, adds and changes tasks, all as you. Every Tracker serves MCP itself at `/mcp`
([docs/API.md](docs/API.md), "MCP"); `mcp/server.js` is the same tools over stdio, for a client
that runs servers from a checkout.

### Agents of your own

An agent is a program of your own (not necessarily Claude Code) working with the Tracker on a key
of its own. An admin adds it in **People → Agents** with a name and what it may do: **Read**, **Read
and comment**, **Work the plan** (add and change tasks, be given tasks, and take and finish them),
or **Read what a client sees** (read exactly what a client person reads, without engineering's queue,
and nothing else: the key of a program that answers the client's people; docs/API.md, "Agents").
The first three read engineering's queue; the last doesn't. Its key (`pma_…`) is shown once, with
what to paste into the program:

- MCP endpoint `http://localhost:3000/mcp` (Streamable HTTP), header `Authorization: Bearer pma_…`;
- or the REST calls under `/api/*` with the same header ([docs/API.md](docs/API.md), "Agents").

An agent's key and a session's are taken over https alone, so they never cross a network readable.
On your own machine no call crosses one, so `compose.yml` sets `LOCAL_ONLY=yes`, and they are taken
over plain HTTP at `http://localhost` (or 127.0.0.1, or [::1]). A call that names any other address
for the Tracker, as one from another machine would, is refused, so a Tracker whose port is opened to
the network by mistake doesn't take keys in the clear. Give an agent a task by choosing it as the task's owner; `tracker_next_task`
(or `GET /api/tracker/next`) answers it that task first. People changes what it may do, makes it a
new key (the old one stops at once) or removes it.

The weekday agent (optional) is a program of yours that keeps the plan current each weekday, on a
key of its own (`pmt_…`), which an admin makes with "Make a new key" on the Overall tab
(docs/API.md, "The agent").

### People and roles

| Role | May |
|---|---|
| `client` | read the plan, all but engineering's queue (a task pushed from a queue, whose `queue` names its id, or a planning item: the team's alone, docs/API.md, "Engineering's queue"; a done check alone hides nothing); comment, and resolve comment threads |
| `team` | also add, change and remove items, and own tasks |
| `admin` | also set the project up, invite people, make the agent's key, and import |

Roles are set in **People**, in the header. On your own machine you are the one person who can
reach it; once it is on a server, people come in these ways:

- **An admin adds anyone with a password** (People). The Tracker makes the password and shows it
  once, for the admin to pass on, and the person changes it under Password.
- **Or an admin invites them by email**: the Tracker mails them a link that signs them in once, and
  they ask the sign-in page for a fresh one next time (with mail set up: `SMTP_URL`, `MAIL_FROM`).
- **Your own team signs in with Google**: accounts of the Google Workspace domains you name. Someone
  new comes in as `team`. Google keeps whatever role it finds: it never lowers anyone.
  `GOOGLE_ADMINS`, often left empty, only raises: anyone it names is made an admin each time they
  sign in.
- **An app of yours signs them in** with a one-minute link ([The host app's sign-in
  link](#the-host-apps-sign-in-link), below).

A person is one person however they come in, matched by their email.

### Bringing a plan in

To bring another Tracker's plan across (its daily copy, `GET /api/agent/export`), an admin uses
"Import a Tracker export" on the Overall tab, or `scripts/tracker-import.js`.
A plan kept as TOML makes its export first, where the plan is:
`node scripts/plan-export.js project-plan.toml --out plan/ --client "Example Co"`, then imports
`plan/export.json` the same way, with `--settings plan/settings.json` for the project's settings
(or set them in Settings). A session's queue file and a template's plan go in with
`launchpad-tracker push` ([above](#a-templates-plan-from-the-command-line)).

## On a server, for other people

When people other than you need it, run the Tracker where they reach it over https: one Tracker per
project, or per group of people you run one for, each with its own database, so no one sees
another's. The licence still applies: you may run Trackers for yourself and the people you work
with, but not sell a service whose value is mostly this software, hosting included
([README](../README.md#licence), [LICENSE](../LICENSE)). Every command below is run from `tracker/`.

### Its settings

| Setting | What |
|---|---|
| `APP_URL` | Where people reach it, as their browser shows it (`https://tracker.example.com`) |
| `LOCAL_ONLY` | `yes` for a Tracker this machine alone reaches, at `http://localhost:<port>` (or 127.0.0.1, or [::1]), as `compose.yml` runs it: an agent's, a session's and the collector's keys are then taken over plain HTTP from a call that names this machine (its `Host`), and refused, saying why, from one that names any other address. Refused with any other `APP_URL` (`no`) |
| `HOST_NAME`, `HOST_URL` | The host app's name, and where a signed-out person goes to open the Tracker again. With `HOST_PUBLIC_KEY`, all three or none: with none there is no host app, and people sign in on the Tracker's own page alone |
| `HOST_SIGNS_IN` | `no` where `HOST_URL` is only the project's home (its repository, say), not an app whose Tracker link signs people in: the sign-in page then puts the Tracker's own sign-in first and says the link doesn't sign in (`yes`) |
| `HELP_URL`, `HELP_ON_SIGN_IN` | The team's guide to the Tracker, an https page, shown as Help in the header for the team and admins (at any email, never a client), or `off` for none. Left empty, the guide the image was built with (`docker build --build-arg HELP_URL_DEFAULT=https://…`), and no Help link when it was built with none. `HELP_ON_SIGN_IN=yes` shows it on the sign-in pages too, only on a Tracker no client signs in to (`no`) |
| `HOST_PUBLIC_KEY` | The public half of the host app's key pair (below). It fixes how links are checked: one key, Ed25519 or ML-DSA-65, checked with that algorithm alone; or a version 2 key document, an ML-DSA-65 key and an Ed25519 key, whose links open only when both signatures verify |
| `HOST_PUBLIC_KEY_NEXT` | Optional: a second public key while the host moves to a new pair; links signed with either open until it is made `HOST_PUBLIC_KEY` and this is left unset |
| `DATABASE_URL` (+ `PGPASSWORD`) | Its own Postgres; both ways below make one |
| `SESSION_HOURS` | How long a session lasts (12) |
| `TLS_CERT_FILE`, `TLS_KEY_FILE`, `TLS_PORT` | Optional: its own TLS listener on `TLS_PORT` (3443), for the proxy in front of it to reach it over TLS: TLS 1.3 and the hybrid post-quantum X25519MLKEM768 alone, the files read again when the certificate's file changes (a renewal), with no restart. Both files or neither |
| `PLAIN_HTTP` | `no` once nothing reaches it over plain HTTP: it then serves on `TLS_PORT` alone, and needs the files (`yes`, plain HTTP on `PORT`, 3000) |
| `SLACK_WEBHOOK_URL` | The project's Slack channel's incoming webhook, where alerts go (a secret; without it, alerts are shown on the page only) |
| `ALERT_HOUR` | The hour (UTC) each day's alerts are swept and sent (13) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (a secret) | Google sign-in: an OAuth client of type Web application, which several Trackers may share. **Add each Tracker's redirect URI to it**: `${APP_URL}/sign-in/google/callback`. The id, the secret and `GOOGLE_DOMAINS` together, or no `GOOGLE_*` at all |
| `GOOGLE_DOMAINS`, `GOOGLE_ADMINS` | Your Workspace domains (comma-separated), and, optionally, which of their emails Google raises to admin here. Leave `GOOGLE_ADMINS` empty and set admins in People: Google never lowers a role People gave, and makes someone new `team` |
| `SMTP_URL` (a secret), `MAIL_FROM` | Mail for invites and sign-in links: any SMTP server, with its credentials (`smtps://<user>:<password>@smtp.example.com:465`), and who it's from (`Tracker <tracker@example.com>`, on a domain the server may send for). Both or neither; without them an admin sends invite links by hand |
| `TRACKER_LINKS` | Optional: the other Trackers you run, for the team to switch between them ([below](#every-tracker-you-run-for-your-team)). Unset, there is no switcher; a list it can't take refuses the start |
| `TRACKER_MODE`, `ENG_PROJECT`, `ENG_NAMES`, `ENG_TIME_ZONE` | Engineering ([below](#engineering)) |

### Deploying one

1. **The Tracker**, with its settings, one of two ways:
   - **In a cluster**: copy `deploy/k8s/overlays/example` to `deploy/k8s/overlays/<name>` (one
     per Tracker), fill in what it marks, make its Secret, and `kubectl apply -k` it. Two app pods,
     its own Postgres on a volume, a NetworkPolicy so only the app reaches it, and an Ingress with a
     cert-manager certificate. The app reaches its Postgres over TLS alone: cert-manager makes
     the namespace's own CA and the server's certificate; TLS 1.3 and the hybrid post-quantum
     X25519MLKEM768 alone; the app checks the certificate and its name (`verify-full`).
     cert-manager must be in the cluster. The ingress controller should rate-limit every way in by
     the caller's address, as the proxy on one machine does (below).
   - **On one machine**: `deploy/compose.yml` with `deploy/tracker.env` (from
     `deploy/tracker.env.example`), behind the machine's TLS proxy, which serves it at `APP_URL`.
     The proxy must set `X-Forwarded-Proto: https` on every call it passes on, replacing any the
     caller sent: the Tracker takes an agent's, a session's and the collector's keys only from a
     call that came over https, and without the header it can't tell, so it refuses them. nginx
     doesn't send it unless told. The proxy should also rate-limit every way in by the caller's
     address: `/sign-in` (the host app's link), `/sign-in/google` and its callback, and
     `/api/sign-in/*`. The Tracker counts wrong tries by email, turns password sign-ins away
     (`503`) while too many are already waiting, and fails a Google sign-in at once while 20 are
     waiting on Google, but only the proxy sees one address trying again and again. With nginx:

     ```nginx
     # In http { }: from one address, about ten sign-in calls a minute, with a burst of ten.
     limit_req_zone $binary_remote_addr zone=tracker_sign_in:10m rate=10r/m;

     # In the server { } that serves APP_URL over TLS:
     location / {
         proxy_pass http://127.0.0.1:3000;
         proxy_set_header Host $host;
         proxy_set_header X-Forwarded-Proto https;
     }
     # /sign-in, /sign-in/google, its callback and /api/sign-in/* (not the page /sign-in-failed).
     location ~ ^/(api/)?sign-in(/|$) {
         limit_req zone=tracker_sign_in burst=10 nodelay;
         proxy_pass http://127.0.0.1:3000;
         proxy_set_header Host $host;
         proxy_set_header X-Forwarded-Proto https;
     }
     ```
2. **The first admin**: a password, set in the Tracker's container from its hash (docs/API.md,
   "Passwords"): `node scripts/set-password.js --email ada@example.com --name "Ada" --role admin < password`,
   or, with nothing on stdin, one it makes and prints once. With a host app, its link with
   `role: 'admin'`, or one made by hand:
   `APP_URL=… TRACKER_SIGNING_KEY=… npm run sign-in-link -- --name "Ada" --role admin --sub <the host's id for them>`.
3. **Set the project up** and add its people, as on your own machine ([above](#using-it)).
4. **Smoke test**: `npm run smoke -- https://tracker.example.com`.

### The host app's sign-in link

Where the people a Tracker is for already sign in to an app of yours (the **host**), that app can
sign them in to the Tracker too. It shows a "Tracker" link; pressing it, the host signs a
one-minute, single-use link for that person and sends them to their Tracker, which turns it into a
session. The host says who they are and what they may do (a role, [above](#people-and-roles)).

**A key pair**, one per Tracker, of one of three kinds:

- `npm run keys`: Ed25519, version 1. Links are about 500 characters.
- `npm run keys -- --alg ml-dsa-65`: ML-DSA-65, post-quantum, version 1. Links are about 4,800
  characters.
- `npm run keys -- --alg ml-dsa-65-ed25519`: version 2, an ML-DSA-65 key and an Ed25519 key made
  for it alone. Every link is signed by both and opens only when both signatures verify, so it
  holds while either algorithm does. Links are about 4,900 characters; `host/sign-in-link.mjs`
  (below) makes them on Node 24.8 or later.

`HOST_PUBLIC_KEY` goes to the Tracker (it isn't secret), with `HOST_NAME` and `HOST_URL`;
`TRACKER_SIGNING_KEY` goes to the host app's secrets, and nowhere else. A proxy in front of the
host app must pass a redirect as long as its links (nginx's `proxy_buffer_size` at 16k does). To
move a Tracker to a new pair, from Ed25519 to version 2 say, give it the new public key as
`HOST_PUBLIC_KEY_NEXT` first ([docs/API.md](docs/API.md), "Signing in from the host app").

Making the link is one function, `host/sign-in-link.mjs` (Node's own modules only; copy it):

```js
import { readPrivateKey, signInLink } from './sign-in-link.mjs';
const key = readPrivateKey(process.env.TRACKER_SIGNING_KEY);

// The host's own route behind its "Tracker" link, for the person signed in to the host:
app.get('/tracker', requireSignIn, (req, res) => {
  res.redirect(signInLink({
    appUrl: 'https://tracker.example.com',
    privateKey: key,
    sub: req.user.id,          // the host's id for them: the same person every time
    name: req.user.name,
    email: req.user.email,     // optional, once the host has checked it: the same person as by Google or an invite
    role: roleInTracker(req.user), // 'admin', 'team' or 'client': the host decides
    next: req.query.next,      // optional: a path on the Tracker, e.g. /week or /?task=t-abc
  }));
});
```

Any other language makes the same token: a JWT signed as the Tracker's key says, with Ed25519
(`alg: EdDSA`), with ML-DSA-65 (`alg: ML-DSA-65`, RFC 9964), or, under a version 2 document, with
both (`alg: ML-DSA-65-Ed25519`, RFC 10073's composite of the two; its test vectors are
`tests/fixtures/sign-in-v2-vectors.json`), whose claims are
`aud` (the Tracker's address), `sub`, `name`, `role`, `iat`, `exp` (at most five minutes later), a
fresh `jti` and, optionally, `email`. [docs/API.md](docs/API.md) is the full contract.

### Every Tracker you run, for your team

Each Tracker stays apart, with its own database, so no client sees another's. For your team and
admins (at any email) they can work as one: with `TRACKER_LINKS` set, every Tracker's header has
**Switch Tracker** (under Menu on a phone), this one marked. A link opens in the same tab, where
that Tracker signs them in on its own: with Google, one press. No one else is sent the list, so no
one else sees it.

The list is a JSON array:

```json
[{"id": "website", "name": "Website", "url": "https://website.tracker.example.com", "client": true}, …]
```

`id` is a short name of the Tracker's own (lower-case letters, digits and dashes), `name` what
your team calls it, `url` its `APP_URL`, and `client` true for a Tracker a client's people read.
Exactly those keys, each id and url once. (`contract`, an older name for `id`, is still accepted.)

### Engineering

What engineering costs and how fast the team goes, for the team and admins alone. A project's
Tracker (`TRACKER_MODE=project`, the default) holds its own project's rows, those of `ENG_PROJECT`;
a Tracker over every project (`TRACKER_MODE=company`) holds them all, on two pages, Portfolio and
Velocity. A collector, a program of yours, sends them in batches on a key made with
`scripts/collector-key.js`. `ENG_NAMES` names your organizations and the sources of cost, and
`ENG_TIME_ZONE` the zone days are counted in. [docs/API.md](docs/API.md), "Engineering", says how.

## Working on it

```sh
npm ci
docker compose -f deploy/compose.test.yml up -d     # the tests' Postgres, on 55432
npm run typecheck && npm run test:web               # the pages' types and rules
npm run test:coverage                               # the server: unit and integration, with its coverage floor
npm run build && npx playwright install chromium && npm run test:e2e   # the browser flows, light and dark, and on a phone
```

To run it from source: a `.env` with the settings above (`APP_URL=http://localhost:5173` when using
Vite's dev server), then `npm run dev` (the server, on `PORT`) and `npm run dev:web` (the pages,
proxied to it), and `npm run sign-in-link -- --name You --role admin` for a way in.

- `server/` is the service: `app.js` builds it from its parts; the rules are pure modules
  (`people.js`, `signIn.js`, `project.js`, `tracker/model.js`); the SQL is `store.js` and
  `tracker/store.js`; `schema.js` is the schema: the baseline a new database starts at, and each change since.
- `web/` is the pages (React, Vite); their rules are `web/src/lib/tracker.ts`.
- `server/mcp/` is the MCP tools and the `/mcp` endpoint, and `mcp/server.js` the same tools over
  stdio.
- [docs/API.md](docs/API.md) is the calls.
