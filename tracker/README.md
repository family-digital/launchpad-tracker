# The Tracker

A project's tracker as a service of its own: goals on a road, this week's work, the scope and what
is owed by when, and the engineering behind it, kept current by the people on the project and by
agents. Each customer gets their own Tracker, with its own database, deployed
beside their app and opened from it. Every command below is run from `tracker/`.

This file is for the people who build and run it.

## How a customer's people reach it

The customer's own app (the **host**) is where their people already sign in. It shows a "Tracker"
link; pressing it, the host signs a one-minute, single-use link for that person and sends them to
their Tracker, which turns it into a session. The host says who they are and what they may do:

| Role | May |
|---|---|
| `client` | read the plan, all but engineering's queue (a task pushed from a queue, whose `queue` names its id, or a planning item: the team's alone, docs/API.md, "Engineering's queue"; a done check alone hides nothing); comment, and resolve comment threads |
| `team` | also add, change and remove items, and own tasks |
| `admin` | also set the project up, invite people, make the agent's key, and import |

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

Any other language makes the same token: a JWT signed with Ed25519 (`alg: EdDSA`) or ML-DSA-65
(`alg: ML-DSA-65`, RFC 9964), as the Tracker's key is one or the other, whose claims are
`aud` (the Tracker's address), `sub`, `name`, `role`, `iat`, `exp` (at most five minutes later), a
fresh `jti` and, optionally, `email`. [docs/API.md](docs/API.md) is the full contract.

**Other ways in**, for those the host doesn't sign in:

- **Your own team signs in with Google**: accounts of the Google Workspace domains you name. Someone new comes in as `team`. Roles are set in People, and Google keeps whatever role it finds: it never lowers anyone. `GOOGLE_ADMINS`, often left empty, only raises: anyone it names is made an admin each time they sign in.
- **An admin adds anyone else with a password** (People, in the header). The Tracker makes the password and shows it once, for the admin to pass on, and the person changes it under Password.
- **Or an admin invites them by email**: the Tracker mails them a link that signs them in once, and they ask the sign-in page for a fresh one next time.

A person is one person however they come in, matched by their email.

## Deploying one

1. **A key pair**, one per Tracker: `npm run keys` (Ed25519), or `npm run keys -- --alg ml-dsa-65`
   (ML-DSA-65, post-quantum; its links are about 4,800 characters). `HOST_PUBLIC_KEY` goes to the
   Tracker (it isn't secret); `TRACKER_SIGNING_KEY` goes to the host app's secrets, and nowhere else.
2. **The Tracker**, with its settings:

   | Setting | What |
   |---|---|
   | `APP_URL` | Where people reach it, as their browser shows it (`https://tracker.example.com`) |
   | `HOST_NAME`, `HOST_URL` | The host app's name, and where a signed-out person goes to open the Tracker again. With `HOST_PUBLIC_KEY`, all three or none: with none there is no host app, and people sign in on the Tracker's own page alone |
   | `HOST_SIGNS_IN` | `no` where `HOST_URL` is only the project's home (its repository, say), not an app whose Tracker link signs people in: the sign-in page then puts the Tracker's own sign-in first and says the link doesn't sign in (`yes`) |
   | `HELP_URL`, `HELP_ON_SIGN_IN` | The team's guide to the Tracker, an https page, shown as Help in the header for the team and admins (at any email, never a client), or `off` for none. Left empty, the guide the image was built with (`docker build --build-arg HELP_URL_DEFAULT=https://…`), and no Help link when it was built with none. `HELP_ON_SIGN_IN=yes` shows it on the sign-in pages too, only on a Tracker no client signs in to (`no`) |
   | `HOST_PUBLIC_KEY` | The public half from step 1. Its type (Ed25519 or ML-DSA-65) is the one algorithm its links are checked with |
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
   | `TRACKER_LINKS` | Optional: the other Trackers you run, for the team to switch between them (below). Unset, there is no switcher; a list it can't take refuses the start |

   - **In a cluster**: copy `deploy/k8s/overlays/example` to `deploy/k8s/overlays/<customer>`,
     fill in what it marks, make its Secret, and `kubectl apply -k` it. Two app pods, its own
     Postgres on a volume, a NetworkPolicy so only the app reaches it, and an Ingress with a
     cert-manager certificate. The app reaches its Postgres over TLS alone: cert-manager makes
     the namespace's own CA and the server's certificate; TLS 1.3 and the hybrid post-quantum
     X25519MLKEM768 alone; the app checks the certificate and its name (`verify-full`).
     cert-manager must be in the cluster.
   - **On one machine**: `deploy/compose.yml` with `deploy/tracker.env` (from
     `deploy/tracker.env.example`), behind the machine's TLS proxy.
3. **The first admin**: the host's link with `role: 'admin'`; before the host has its link, a
   password, set in the Tracker's container from its hash (docs/API.md, "Passwords"):
   `node scripts/set-password.js --email ada@example.com --name "Ada" --role admin < password`, or a
   link made by hand:
   `APP_URL=… TRACKER_SIGNING_KEY=… npm run sign-in-link -- --name "Ada" --role admin --sub <the host's id for them>`.
4. **Set the project up** (Project settings, an admin's): its name, the client, week 1, holds and the
   plan's dates. What the pages call a client is the project's too: its settings' `words`
   (`PUT /api/project`, docs/API.md, "The project's settings"), "client" until set.
5. **The agent** (optional): a program of yours that keeps the plan current each weekday, on the
   agent's key (`pmt_…`), which an admin makes with "Make a new key" on the Overall tab
   (docs/API.md, "The agent").
6. **Smoke test**: `npm run smoke -- https://tracker.example.com`.

## Every Tracker you run, for your team

Each project's Tracker stays apart, with its own database, so no client sees another's. For your
team and admins (at any email) they can work as one: with `TRACKER_LINKS` set, every Tracker's
header has **Switch Tracker** (under Menu on a phone), this one marked. A link opens in the same
tab, where that Tracker signs them in on its own: with Google, one press. No one else is sent the
list, so no one else sees it.

The list is a JSON array:

```json
[{"id": "website", "name": "Website", "url": "https://website.tracker.example.com", "client": true}, …]
```

`id` is a short name of the Tracker's own (lower-case letters, digits and dashes), `name` what
your team calls it, `url` its `APP_URL`, and `client` true for a Tracker a client's people read.
Exactly those keys, each id and url once. (`contract`, the id's first name, is still read in place
of `id`, and such an entry is sent back under it.)

## Claude Code

On the Tracker, press "Claude Code", make a key, and run the command it shows:

```sh
claude mcp add --transport http --scope user tracker-example https://tracker.example.com/mcp --header "Authorization: Bearer pmp_…"
```

Each Tracker is added under a name of its own (`tracker-website` for website.tracker.example.com),
so a second Tracker sits beside the first instead of replacing it, and for every folder you work in
(`--scope user`, kept in your own settings, never a repository's). To change the key on a machine
that has it, `claude mcp remove --scope user tracker-example` first (the dialog shows both).

Then ask Claude Code about the project: it reads the plan and the alerts, finds items, comments,
and, for the team, adds and changes tasks, all as you. Every Tracker serves MCP itself at `/mcp`
([docs/API.md](docs/API.md), "MCP"); `mcp/server.js` is the same tools over stdio, for a client
that runs servers from a checkout.

## Connecting an agent

An agent is a program of your own (not necessarily Claude Code) working with the Tracker on a key
of its own. An admin adds it in **People → Agents** with a name and what it may do: **Read**, **Read
and comment**, **Work the plan** (add and change tasks, be given tasks, and take and finish them),
or **Read what a client sees** (read exactly what a client person reads, without engineering's queue,
and nothing else: the key of a program that answers the client's people; docs/API.md, "Agents").
The first three read engineering's queue; the last doesn't. Its key (`pma_…`) is shown once, with
what to paste into the program:

- MCP endpoint `https://<tracker>/mcp` (Streamable HTTP), header `Authorization: Bearer pma_…`;
- or the REST calls under `/api/*` with the same header ([docs/API.md](docs/API.md), "Agents").

Https alone. Give it a task by choosing it as the task's owner; `tracker_next_task` (or
`GET /api/tracker/next`) answers it that task first. People changes what it may do, makes it a new
key (the old one stops at once) or removes it.

## Bringing a plan in

To bring an existing tracker across (a daily export in the artifact's format, or another Tracker's
`/api/agent/export`), an admin uses "Import" on the Overall tab, or `scripts/tracker-import.js`.
A plan kept as TOML makes its export first, where the plan is:
`node scripts/plan-export.js project-plan.toml --out plan/ --client "Example Co"`, then imports
`plan/export.json` the same way, with `--settings plan/settings.json` for the project's settings
(or set them in Settings). A session's queue file goes in with the `launchpad-tracker push` command
line (docs/API.md, "A session's work"); a template's plan, whose links are relative to its folder,
with `launchpad-tracker push plan.json --base-url URL`, URL the folder's address.

## Working on it

```sh
npm ci
docker compose -f deploy/compose.test.yml up -d     # the tests' Postgres, on 55432
npm run typecheck && npm run test:web               # the pages' types and rules
npm run test:coverage                               # the server: unit and integration, with its coverage floor
npm run build && npx playwright install chromium && npm run test:e2e   # the browser flows, light and dark, and on a phone
```

To run it: a `.env` with the settings above (`APP_URL=http://localhost:5173` when using Vite's dev
server), then `npm run dev` (the server, on `PORT`) and `npm run dev:web` (the pages, proxied to it),
and `npm run sign-in-link -- --name You --role admin` for a way in.

- `server/` is the service: `app.js` builds it from its parts; the rules are pure modules
  (`people.js`, `signIn.js`, `project.js`, `tracker/model.js`); the SQL is `store.js` and
  `tracker/store.js`; `schema.js` is the schema: the baseline a new database starts at, and each change since.
- `web/` is the pages (React, Vite); their rules are `web/src/lib/tracker.ts`.
- `server/mcp/` is the MCP tools and the `/mcp` endpoint, and `mcp/server.js` the same tools over
  stdio.
- [docs/API.md](docs/API.md) is the calls.
