# The Tracker's calls

The agreement between the server (`server/`) and the pages (`web/`), and what a host app and the
agent may rely on. Every answer is JSON; every refusal is `{ "error": "<a sentence a person can
read>" }` with its status. Dates are `YYYY-MM-DD`, times ISO 8601 with their zone, weeks `YYYY-Www`.

## Who is calling

- **A person** carries the session cookie (`__Host-pm_session` over HTTPS, so only this host can set it; `pm_session` over plain HTTP), made by one of four ways in (below): their host
  app's signed link (the everyday way), Google (your own team), an emailed one-time link (someone
  an admin invited), or a password whoever runs the Tracker set for them. **One person is one person however they come in**: each way in is a *login*,
  found by its own id first, then by the email it vouches for. Their **role** (`admin`, `team` or
  `client`) is the host's link's when it carries one, and otherwise an admin's, set in People.
  Google gives someone new `team` (`admin` if `GOOGLE_ADMINS` names them) and keeps the role it
  finds: `GOOGLE_ADMINS` raises a person to `admin`, and a Google sign-in never lowers anyone. What a role may do is a
  list of **abilities** in code (`server/people.js`), and every check asks an ability, never a
  role's name:

  | Ability | client | team | admin |
  |---|---|---|---|
  | `tracker.read`: open the Tracker | ✓ | ✓ | ✓ |
  | `comment.write`: comment, change or remove your own comments, resolve and reopen any | ✓ | ✓ | ✓ |
  | `queue.read`: read engineering's queue, its tasks pushed from a queue (`queue.id`) and its planning items ("Engineering's queue", below); a session and every agent scope but `client` have it too | | ✓ | ✓ |
  | `item.write`: add, change, remove and restore goals, tasks, dates and any kind a module adds | | ✓ | ✓ |
  | `task.own`: be a task's owner | | ✓ | ✓ |
  | `agent.key`: make and revoke the agent's key | | | ✓ |
  | `agents.manage`: add agents, change their scope, make their keys and remove them ("Agents"); **never on the company's Tracker** | | | ✓ |
  | `tracker.import`: import a Tracker export | | | ✓ |
  | `project.change`: change the project's settings | | | ✓ |
  | `people.invite`: invite people by email, see everyone, change the role of an invited person or one who signs in with Google, take an invited person's access | | | ✓ |
  | `eng.read`: Engineering's cost and velocity ("Engineering", below), **staff alone** | | staff | staff |
  | `help.read`: be sent the team guide's address (`/api/me`'s `help`, below), **staff alone** | | staff | staff |
  | `trackers.read`: be sent every Tracker you run (`/api/me`'s `trackers`, below), **staff alone** | | staff | staff |

  **Staff** are the team and admins, whatever their email, on every Tracker: the role an admin
  gives decides. A client is never staff. What staff may is the same list in code, so `/api/me`'s
  `abilities` carry it.

  A call the person's role doesn't allow is a `403`; no session is a `401`. A write (`POST`,
  `PUT`, `PATCH`, `DELETE`) with a session must come from the Tracker's own pages: its `Origin` is
  `APP_URL`'s, or it is a `403`.
- **A person's own Claude Code** sends `Authorization: Bearer pmp_<64 hex>`, a personal key that
  person made on the page ("Personal keys", below). It acts as them, with their role, on `/api/*`
  (never `/api/agent/*`) and on `/mcp` ("MCP", below), needs no `Origin` (no browser sends it unasked), and a cookie beside it
  is never read. A wrong or revoked key, or one whose person's access was taken, is a `401`.
- **An agent** (a program of someone's own, not necessarily Claude Code) sends `Authorization:
  Bearer pma_<64 hex>`, a key an admin made for it in People ("Agents", below). Its person is of
  the role `agent`, and what it may do is its **scope**'s, chosen by the admin. It reaches `/api/*`
  as its scope allows (never `/api/agent/*`, keys, People or engineering) and `/mcp` ("MCP",
  below), needs no `Origin`, and a cookie beside its key is never read. Its key is taken over https
  alone, as a session's is. A wrong or revoked key, or one whose agent was removed, is a `401`.
- **The agent** sends `Authorization: Bearer pmt_<64 hex>`, a key an admin made in the Tracker. It
  reaches `/api/agent/*` alone; anywhere else the key is no session.
- **A module's key** (`server/modules.js`, `surface`): a module may have keys of its own kind, which
  reach `POST /api/agent/surface` alone, offered the verbs of `read` and `project` the module says, and
  read as the person each stands for (without engineering's queue for a client); anywhere else such a
  key is a `401`, and so is one the module doesn't know, in the module's words.
- **The collector** sends `Authorization: Bearer pmc_<64 hex>`, a key made by
  `scripts/collector-key.js` ("Engineering", below). Its person is of the role `collector`, whose one
  ability is `eng.ingest`: it sends batches and reads nothing. No sign-in, invite or change of role
  gives that role. The key is taken over https alone, as a session's is: a `403` over plain http
  from anywhere but the Tracker's own machine. A wrong or revoked key is a `401`.
- **On the company's Tracker** (`TRACKER_MODE=company`) anyone an admin adds is let in, in any
  role, at any email, as on a project's. It has **no agents**: no one there has `agents.manage`, `/api/agents` is a
  `403` (*The company's Tracker takes no agents…*), and an agent's key is a `403`.
- **No way in signs anyone in as a person of a role no sign-in gives** (a session, the collector,
  an agent): not the host's link, Google, an emailed link or a password, whatever login or email
  leads to them. The sign-in fails as any other does, and nothing is kept.

## Signing in from the host app

The host app (an app of yours where the people a Tracker is for already sign in) makes a link for
the person who pressed "Tracker" and sends them to it:

```
GET {APP_URL}/sign-in?token=<JWT>&next=<path>
```

- **The token** is a JWT signed with the host's private key; the Tracker holds only the public key
  (`HOST_PUBLIC_KEY`), so nothing it holds can make a link. **The pinned key fixes the algorithm,
  never the token**, and comes in two versions:
  - **Version 1 is one key**, and its type says the algorithm: an Ed25519 key takes `alg: EdDSA`
    (RFC 8037) alone, an ML-DSA-65 key `alg: ML-DSA-65` alone (RFC 9964: FIPS 204's ML-DSA.Sign,
    pure, with the empty context, over the usual JWS signing input, the 3309-byte signature in
    base64url). `HOST_PUBLIC_KEY` is the key's SPKI DER in base64 (one line) or a PEM.
  - **Version 2 is a key document**, an ML-DSA-65 key and an Ed25519 key, both made fresh for it, and
    takes `alg: ML-DSA-65-Ed25519` alone: **every link is signed by both keys, and opens only if both
    signatures verify**. `HOST_PUBLIC_KEY` is the document, one line of JSON:
    `{"v":2,"alg":"ML-DSA-65-Ed25519","ml-dsa-65":"<SPKI, base64>","ed25519":"<SPKI, base64>"}`, its
    members exactly those, each once. The signature is RFC 10073's id-MLDSA65-Ed25519-SHA512
    (Composite ML-DSA) over the JWS signing input with the empty context: the message representative
    `M' = "CompositeAlgorithmSignatures2025" || "COMPSIG-MLDSA65-Ed25519-SHA512" || 0x00 ||
    SHA-512(signing input)`, signed by ML-DSA-65 with the label `COMPSIG-MLDSA65-Ed25519-SHA512` as its
    context (3309 bytes) and by pure Ed25519 (64 bytes), the signature those two concatenated in that
    order (3373 bytes) in base64url. That is how draft-ietf-jose-pq-composite-sigs puts its composites
    in a JWS (its `ML-DSA-44-Ed25519`); the name `ML-DSA-65-Ed25519` is ours, registered nowhere. The
    version is the document's, read from `HOST_PUBLIC_KEY`: under a version 2 document a version 1
    link, even one its own Ed25519 or ML-DSA-65 key signed alone, is refused, so a broken half can't be
    used on its own. RFC 10073 forbids using either key anywhere else, so a document whose key is also
    the other setting's (below) refuses the start. Its test vectors, which any other implementation of
    the check must pass, are `tests/fixtures/sign-in-v2-vectors.json`.

  A token whose header names any other `alg`, names it twice (or any header name twice), or carries
  `crit` is refused before its signature is checked; `typ` may be left out or be `JWT`; other header
  names, a `kid` say, are ignored. A token is at most 4096 characters under an Ed25519 key, 8422
  under an ML-DSA-65 key and 8508 under a version 2 document (the same 4009 for the header and
  claims, then the signature, which must be exactly its algorithm's length). Its claims:
  `aud` (the Tracker's `APP_URL`, exactly), `sub` (the host's id for the person, 1–200
  characters), `name` (1–200), `role` (`admin`, `team` or `client`), `iat` and `exp` (seconds; at
  most 5 minutes apart, and `exp` still ahead), `jti` (16–200 characters, used once), and,
  optionally, `email` (an address the host has checked, kept lower-cased: the same person who signs
  in by Google or an invite; one that isn't an address refuses the link). `host/sign-in-link.mjs`
  (Node, its own modules only) makes one with whichever key it is given: `TRACKER_SIGNING_KEY` is a
  version 1 key's PKCS#8 (base64, one line, or a PEM) or a version 2 document of the two private keys
  (`{"v":2,"alg":"ML-DSA-65-Ed25519","ml-dsa-65":"<PKCS#8>","ed25519":"<PKCS#8>"}`). Version 2 needs
  Node 24.8 or later (ML-DSA's context). Any language with Ed25519 and ML-DSA-65 makes the same JWT.
  An ML-DSA-65 link is about 4,800 characters and a version 2 link about 4,900 (Ed25519's, about
  500): a proxy in front of the host app must pass a redirect that long (nginx's
  `proxy_buffer_size` at its 4k or 8k default doesn't; 16k does).
- **A second key, for a switch** (`HOST_PUBLIC_KEY_NEXT`, optional): set, links signed with either
  key open, each checked only with its own key's algorithm; unset, `HOST_PUBLIC_KEY` alone is
  checked. A host moves to a new key (its Ed25519 key to a version 2 document, say) by giving the
  Tracker the new public key here, signing with the new private key, then making it
  `HOST_PUBLIC_KEY` and leaving this unset, which stops the old key's links. No one signed in is
  signed out by any of it: a session is the Tracker's own and outlives the key that opened it.
  `npm run keys` makes an Ed25519 pair, an ML-DSA-65 pair with `-- --alg ml-dsa-65`, and a version 2
  pair with `-- --alg ml-dsa-65-ed25519`.
- **`next`** is where to land, a path on the Tracker (`/week`, `/?task=t-abc`); anything else is `/`.
- **The answer** is a `303` to `next` with the session cookie set (HttpOnly, SameSite=Lax, Secure
  over HTTPS, `SESSION_HOURS` long, 12 by default). The person is found by their host login
  (`sub`), then by `email`, or made; their name and role are the token's. A link that fails any check is a `303` to `/sign-in-failed`, the
  same for every reason (the reason is in the log).

`GET /api/me` answers `{ person, host, mode, localOnly, help, ask }` whether signed in or not:

```json
{
  "person": { "id": "a1b2c3d4e5f6", "name": "Ari", "role": "team", "abilities": ["tracker.read", "comment.write", "item.write", "task.own", "eng.read", "help.read", "trackers.read"] },
  "host": { "name": "Northwind", "url": "https://app.northwind.example/office", "signsIn": true, "google": true, "email": true, "password": true },
  "mode": "project",
  "localOnly": false,
  "help": "https://guide.example.com/tracker.html",
  "ask": false
}
```

`mode` is `project` (a project's Tracker, the default), or `company` on the company's Tracker
(`TRACKER_MODE=company`: "Engineering", below). `localOnly` is true on a Tracker this machine alone
reaches (`LOCAL_ONLY=yes`, "A session's work"), where Agents says a program connects from this
machine, over plain HTTP.

**Every Tracker you run** (`trackers`), for staff to move between them: sent to a person whose
`abilities` hold `trackers.read` (staff: the team and admins, at any email), on a Tracker
given the list (`TRACKER_LINKS`), and to no one else. A client, whatever their email, someone
signed out, a session's key, an agent's key and the collector's key are
never sent it: the answer has no `trackers` at all, not an empty one. A staff person's own key
(their Claude Code) is them, and is sent it. The pages draw the header's switcher and the company's
front door from it.

```json
"trackers": [
  { "id": "studio", "name": "The studio’s own", "url": "https://studio.tracker.example.com", "client": false, "current": false },
  { "id": "northwind", "name": "Northwind", "url": "https://northwind.tracker.example.com", "client": true, "current": true }
]
```

Each is the list's entry as `TRACKER_LINKS` gives it, in its order: its `id` (a short name of its
own; an entry that gives it as `contract`, the id's first name, still read, is sent under that name), its `name`, its `url` (its `APP_URL`, an origin), and `client`, true for a Tracker a
client's people read; and `current`, true for this one (its `url` is this Tracker's `APP_URL`; none
is when the list doesn't name it). **`TRACKER_LINKS`** is a JSON array of
exactly those four keys, each
id and url once, at most 100, a url over https (or http on the Tracker's own machine): a
list that is anything else refuses the start, every fault named. Unset or empty, there is no list.

`person` is `null` when signed out; `host.url` is where a signed-out person goes to sign in
(`HOST_URL`), and `host.name` and `host.url` are `null` on a Tracker with no host app (none of `HOST_*` set),
whose people sign in on its own page alone; `host.google` and `host.email` say whether this Tracker offers Google and emailed
links, so the signed-out page shows only those. `host.signsIn` is `false` where `HOST_URL` is only
the project's home and its link signs no one in (`HOST_SIGNS_IN=no`, a Tracker of the team's own): the
signed-out page then puts the Tracker's own sign-in first (Google where it is on, else the
password) and says the link doesn't sign in. `help` is the team guide's address (`HELP_URL`, or when it is
left empty `HELP_URL_DEFAULT`, the guide the image was built with) for this caller, or `null`: it is answered to staff (`help.read`, the team and admins at any email,
never a client whatever their email, nor an
agent or a session), and to no one signed out unless `HELP_ON_SIGN_IN=yes` says no client signs in
here; the pages show Help only when it is answered. A module adds what it says to the answer
(`server/modules.js`, `me`). `POST /api/sign-out` ends the session
(`{ "signedOut": true }`).

## Signing in with Google

For your own team, with your Workspace accounts, when the Tracker has `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET` and `GOOGLE_DOMAINS` set (all of them or none; `GOOGLE_ADMINS` is optional,
but no Google setting may be set alone). OpenID Connect's authorization code flow with PKCE:

- `GET /sign-in/google?next=<path>` sends the person to Google with a `state`, a `nonce` and a
  code challenge (S256), kept in a 10-minute HttpOnly cookie (`__Host-pm_google` over HTTPS, so no
  other site on the client's domain can set it), and `hd` when there is one domain.
- `GET /sign-in/google/callback` (the redirect URI: `${APP_URL}/sign-in/google/callback`, added
  to the OAuth client for each Tracker) checks the state, exchanges the code with the verifier and
  the client's secret, and checks the ID token: RS256 by a key from the issuer's JWKS (2048 bits at
  least), `iss`, `aud` (and `azp`), `exp` and `iat` (a minute's skew), the `nonce`,
  `email_verified`, and `hd` one of `GOOGLE_DOMAINS`. The person is found by their Google login,
  then by their email, or made. **Their role:**
  - someone new is `admin` if `GOOGLE_ADMINS` names their email, else `team`;
  - someone already here keeps the role People gave them, or `admin` if `GOOGLE_ADMINS` names them.
    A Google sign-in never lowers a role, and People can change it afterwards;
  - someone whose access an admin took is let back in, as with the host's link, and comes back as
    someone new would, not with the role they had;
  - a session's, the collector's or an agent's person is never signed in through Google:
    `/sign-in-failed`, and nothing is kept.

  `GOOGLE_ADMINS` is optional and is best left empty: admins are set in People on each Tracker.
  The name is Google's on every sign-in; an email is kept on a person who has none and no one else
  holds, and never replaces one they have. Then a `303` to `next` with the session, as the host's
  link; any failure is the same `/sign-in-failed`. While 20 sign-ins are already waiting on
  Google, a callback with a state and a code fails at once in the same way, and Google isn't asked.

## Invites and emailed links

For people who won't come in through the host app or Google (often a client's). Their links are
32 random bytes, kept as their hash, used once.

| Call | Who | What |
|---|---|---|
| `POST /api/people/invites` | `people.invite` | `{ email, name, role }`: the person made with an email login (or given their access back), and a link that lives 7 days. `201` `{ person, emailed }`; with no mail here, or a mail that didn't go, `{ person, emailed: false, link, mailError? }` for the admin to send. An email someone here holds already is a `409`. |
| `GET /api/people` | `people.invite` | `{ people }`: everyone whose access stands, each `{ id, name, role, email, via: ["email", "google", "host"], signedInAt, invitedBy }`. |
| `POST /api/people/:id/link` | `people.invite` | A fresh 7-day link for an invited person, sent as an invite's. |
| `PATCH /api/people/:id` | `people.invite` | `{ role }` of an invited person, one given a password, or one who signs in with Google (Google keeps it; `GOOGLE_ADMINS` raises it again on their next sign-in). A host app's person alone has their role from the host's link (`409`); no one changes their own. |
| `DELETE /api/people/:id` | `people.invite` | An invited person's access taken: their email and password logins and links gone, their sessions ended, hidden from the list; their tasks and comments stay theirs. An invite gives it back, and so does the host's link or Google for someone who has those logins. A person who signs in only with Google or the host's link is a `409`. |
| `POST /api/sign-in/email` | anyone | `{ email }`: a fresh one-hour link mailed to an invited person, at most one a minute. `202` `{ sent: true }` whoever asks, sent after answering, so neither the answer nor its time says who is here. `404` where the Tracker sends no mail. |
| `POST /api/sign-in/email/open` | anyone | `{ token }`: the link used, once, before it expires, by someone whose access stands; the session made (`{ signedIn: true }`), or a `400` in words. |

A link opens `/sign-in/email?token=…`, a page whose Sign in press uses it: a mail scanner that
opens the link first uses nothing.

An admin invites anyone, at any email, in any role, on every Tracker the company's among them.
Mail goes by SMTP (`SMTP_URL`, `MAIL_FROM`: any SMTP server);
a link is never logged.

## Passwords

For people with no host app to sign them in, no Google and no mail. There are three ways to get one:

- **Whoever runs the Tracker sets one** with `scripts/set-password.js`, run in the Tracker's own pod. It reads a scrypt hash on stdin (`node -e` with `hashPassword` from `server/passwords.js` makes one on your own machine), so the password never reaches the server. It is for the person with that email, or for a new person given a name and a role. This is how the first admin gets in.
- **An admin adds a teammate with one** from People. The Tracker makes the password, four groups of five letters and digits (`server/passwords.js`, `makePassword`), and answers it once for the admin to pass on. The same call gives an invited person a new password.
- **People change their own**, from the current one.

Setting a password for someone ends all of their sessions. Changing your own ends every session except the one you change it from. A password is kept as a `password` login: scrypt (N 2^15, r 8, p 1) with its own 16-byte salt. The password itself is never kept or logged. Nothing about passwords can be done with a personal key: those calls are a `403` (*Passwords are made and changed on the Tracker's page, signed in: a key can't.*).

| Call | Who | What |
|---|---|---|
| `POST /api/sign-in/password` | anyone | `{ email, password }`. Makes the session and answers `{ signedIn: true }`. A wrong password and an email with no password get the same `401` (*That email and password don't match*) in about the same time, because an unknown email is checked against a hash of nothing. After 10 wrong tries in 15 minutes, an email gets `429` until the window passes, whoever is trying. Passwords are checked one at a time: while 20 sign-ins are already being checked or waiting (about a second's work), another, at any email, is a `503` with `Retry-After: 5` (*Too many sign-ins at once. Wait a few seconds and try again.*), and counts as no try. A body without both is a `400`. |
| `POST /api/people/passwords` | `people.invite` | `{ email, name, role }`, as an invite takes. Answers `201 { person, password }`: `person` is the People list's row with `via: ["password"]`, and `password` is shown this once. An email someone here already has is a `409`. Someone whose access was taken is the same person again, with their access back. |
| `POST /api/people/:id/password` | `people.invite` | A new password for an invited person, alongside an emailed link if they have one. Answers `{ person, password }`; their sessions and old password stop working. Refused as taking access is: your own (`409`), a person who signs in only with Google or the host app (`409`), or no such person (`404`). |
| `GET /api/me/password` | any person | `{ has }`: whether you sign in with a password, which decides whether the page shows Password. |
| `POST /api/me/password` | any person | `{ current, password }`. Answers `{ changed: true }`. A wrong `current` is a `400` (*That isn't your current password.*) and counts toward the email's wrong tries, alongside wrong sign-ins. A new password outside 12 to 200 characters is a `400`. Someone without a password is a `409`. |

`GET /api/me`'s `host.password` says the page offers it (always, now).

## The project's settings

One project per Tracker. `GET /api/project` (any person) answers its settings; `PUT
/api/project` (`project.change`) replaces them, naming the version it was read at (`ifVersion`;
`0` before the first save). A stale version is a `409` with the settings as they are now
(`{ error, project }`).

```json
{
  "name": "Northwind",
  "summary": "Northwind’s road to launch: goals and this week.",
  "client": "Northwind",
  "planOwner": "Sam",
  "start": "2026-10-19",
  "paceFrom": "2026-11-16",
  "holds": [{ "from": "2026-12-21", "to": "2027-01-03", "label": "Holiday hold" }],
  "targets": [
    { "date": "2026-12-01", "label": "Design signed off", "short": "Dec 1", "major": true },
    { "date": "2027-01-08", "label": "Feature complete", "short": "Feature complete", "major": false },
    { "date": "2027-01-15", "label": "Beta", "short": "Beta", "major": false },
    { "date": "2027-01-22", "label": "Launch", "short": "Launch", "major": true }
  ],
  "version": 3,
  "updatedAt": "2026-11-19T21:00:00.000Z",
  "updatedBy": "a1b2c3d4e5f6"
}
```

- `name` 1–100 characters; `summary` up to 300; `client` and `planOwner` up to
  100 (`planOwner` empty means "the plan" rather than "Sam's plan"; `client` empty means "the
  client"). A module may add settings of its own (`server/modules.js`, `settings`): lists of dates
  (`lists`) after `targets`, then text (`texts`), each empty unless set, after these in the answer,
  checked after them, refused in the same words; and words of its own (`words`).
- `words`, optional: what the project calls a client where it calls them something else,
  `{ "client": "guest" }`, a word or a few (letters first, up to 30 characters, as it reads
  mid-sentence; empty is today's word), and any word a module adds. The pages name the client's role
  and the headings that say it in these words. A project that sets none has no `words` in its answer,
  and a save that leaves them out clears them, as every setting does; the Project settings dialog sends them back
  as they were read.
- `start` is the Monday of week 1 (or `null`: the pages count from the Monday of the earliest
  dated item, or this week's). `paceFrom` is the day the pace starts counting finishes (`null`:
  `start`).
- `holds`, up to 10: weeks that aren't plan weeks (`from` ≤ `to`). `targets`, up to 12: the plan's
  dates, what the team aims for, in date order; a `major` one is named on the band and the road.
  Each `label` 1–100, `short` 1–30 (left out, the label's first 30 characters).
- Before the first save the answer is these defaults with `version: 0`: `name` "The project",
  every text empty, `start` and `paceFrom` `null`, every list empty.

## The Tracker

Kinds: `goals`, `tasks` and `dates` (a milestone on the road: its `target`, and an `until` for a
span), and any kind a module adds (`server/modules.js`, `items`). Every item carries `version`, `setBy` (`person` or
`agent`), `proposed`, `removed`, `removedAt`, `removedBy`, `removedNote`, `createdAt`,
`createdBy`, `updatedAt`, `updatedBy`. The fields of each kind are `TRACKER_FIELDS`
(`server/tracker/model.js`).

A task's `status` is one of `todo`, `doing`, `qa` (ready for QA), `approved`, `done` and `decide`
(needs a decision). Work passes `doing` → `qa` → `approved` → `done`: `qa` says it is built, and
`approved` and `done` say it is accepted. Anyone who may change items sets any of them, a session
with its key included: the agent manages the process (the owner, 2026-11-24). Who set each is in
the task's changes. A task that
waits on another stops waiting once that one is `qa`, `approved` or `done`.

A task also holds what a session works it from:

| Field | What |
|---|---|
| `doneCheck` | The check that says the task is finished, up to 2,000 characters. |
| `result`, `resultOn` | That check's last result, in a line, and its day. |
| `waitsOn` | The tasks it needs done first. |
| `capabilities` | What the work needs (a key, a service), up to 20 names. |
| `session` | The session that has it. |
| `planning` | Whether it is a planning item, whose work is more tasks. |
| `queue` | Whatever else its queue item carried, an object kept whole, up to 20,000 characters. Its `id`, the queue item's own (`nw-12`, as `launchpad-tracker push` writes it), makes the task one of engineering's queue ("Engineering's queue", below). A change replaces it whole. |
| `ready` | **Answered by `GET /api/tracker` alone, never sent or stored:** whether a session may take it. It is `todo`, in the plan (not proposed, not removed), has a `doneCheck`, and waits on no task that is still being built (one that is `todo`, `doing` or `decide`). A task with no done check is never ready: nothing would say it is finished. |

### Engineering's queue

**A task whose `queue` names an `id` (text that isn't blank), or with `planning: true`, is an item
of engineering's queue** (`isQueueItem`, `server/tracker/model.js`, the one test): it came from a
queue, as `launchpad-tracker push` writes the queue item's id there, or it is a planning item. **A
`doneCheck` alone marks nothing**: a plan's deliverables carry one too, and are everyone's. A queue
item is engineering's: **a caller without `queue.read` (a client) is never sent one**, from any
read. To them:

- `GET /api/tracker` has no queue item (removed and proposed ones too); no goal whose every task is
  one (a goal with no task at all stays); a visible task's `waitsOn` names none; a date on such a
  goal keeps its place with `goal: null`; the latest run's `since` and `scope` name none; a closed
  week's `done` and `open` name none; and `names` names no one only a hidden item, or its comments,
  name. Every count the pages and the tools make from it leaves them out.
- A hidden task or goal is **no item**: its `changes` and `comments` are a `404` (*There's no such
  item in the Tracker.*), a comment on it is the same `404`, and changing, resolving or removing a
  comment on it is the `404` of a comment that isn't there. A visible item's changes name no hidden
  task or goal in `before`.
- `GET /api/alerts` has no alert about a hidden task or goal (an agent's alert about no item stays).
- The MCP tools are these calls made with the key.

Everyone else (the team, an admin, a session, every agent scope but `client`, the agent's own
`/api/agent/*`) reads it all, as before. An agent of the `client` scope ("Agents") reads as a client
does: it has no `queue.read`, so every read above leaves the queue out for it in the same way. Every role that may change items or own tasks may read the queue, so no
write meets a task its writer can't see. A task leaves the queue when its `queue` names no id (a
change that sends `queue` as `{}`, `null` or an object without `id`) and `planning` is false, and is
then everyone's to read again, its done check kept.

**A task added by hand is a client's to see**, done check or not: on the page, or by a call, an MCP
tool or a session that sends no `queue`. To keep one out of a client's view, give it `queue: { id:
"…" }` or `planning: true` (`POST /api/tracker/tasks`, `PATCH /api/tracker/tasks/:id`, or
`tracker_change`'s `fields`). The page's task form sets neither, and keeps both as they are when it
saves.

| Call | Who | What |
|---|---|---|
| `GET /api/tracker` | `tracker.read` | Everything (without engineering's queue for a caller without `queue.read`, above): `{ goals, tasks, dates, run, agentKey, weeks, team, names }`, with a module's kinds after `dates`. `team` is everyone who may own a task (`[{ id, name }]`), `names` every person an item names, by id. `agentKey` is whether the weekday agent has a live key here: without one it can't run, so the pages say it isn't set up rather than what it would do (never the key). |
| `POST /api/tracker/{kind}` | `item.write` | Adds an item; `201` with it. |
| `PATCH /api/tracker/{kind}/:id` | `item.write` | Changes the fields sent, from `ifVersion`. A change since is a `409` `{ error, item }` with the item as it is now. Claiming is `owner` set to yourself; accepting a proposal is `proposed: false`. `because`, a line of up to 1,000 characters, says why and is kept with the change (`reason`), never on the item (adding an item takes none: `400`). **A call made with a key that changes a task's `doneCheck`, once it has one, must say why** (`400` without): a check is decided before the work. |
| `DELETE /api/tracker/{kind}/:id` | `item.write` | Removes it (kept), with an optional `note`. |
| `POST /api/tracker/{kind}/:id/restore` | `item.write` | Brings it back. |
| `GET /api/tracker/changes?kind=&id=` | `tracker.read` | `{ changes }`, oldest first: every change to the item, `{ version, at, by, byName, as, setBy, before, reason, overrode }`, `before` being each changed field as it was; `as` the agent the call named under its key (`X-Tracker-As`, "A session's work"), `reason` why its caller said it was made (`because`), and `overrode` the refusals that reason got past (a take's), each null when there is none. Adding an item is not a change. A queue item, to a caller without `queue.read`, is a `404`. |
| `GET /api/tracker/comments?kind=&id=` | `tracker.read` | `{ comments }`, oldest first. A queue item, to a caller without `queue.read`, is a `404`. |
| `POST /api/tracker/comments` | `comment.write` | `{ kind, id, body }`; `201` with the comment. |
| `PATCH /api/tracker/comments/:id` | `comment.write` | `{ body }` (its author's alone) and/or `{ resolved }` (anyone's). |
| `DELETE /api/tracker/comments/:id` | `comment.write` | Its author's alone. |
| `POST /api/tracker/import` | `tracker.import` | A Tracker export (what `GET /api/agent/export` answers, or a plan's from `scripts/plan-export.js`) with `people` (its people keys to person ids) and `replace`; `201` `{ imported, leftEmpty }`. |
| `GET /api/tracker/agent-key` | `agent.key` | `{ key: { last4, createdBy: { id, name } \| null, createdAt, lastUsedAt } \| null }`; `createdBy` is null for a key made on the server by `scripts/agent-key.js`. |
| `POST /api/tracker/agent-key` | `agent.key` | A new key, the live one revoked; `201` `{ key: "pmt_…", last4, … }`, the only time the key is shown. |
| `DELETE /api/tracker/agent-key` | `agent.key` | Revokes the live key. |

## A session's work

A session that works the plan is a person of the role
`session`: it has `tracker.read`, `queue.read` (engineering's queue is its work), `comment.write`, `item.write` and `task.own`, so it owns the tasks
it takes; it signs nothing off and runs nothing of the project's. **Its key is taken over https alone**: a call
with it that reached the Tracker over plain http (the by-address ports, or a proxy saying
`X-Forwarded-Proto: http`) is a `403` in words, and the key should be made again. A call from the
Tracker's own machine is let through. On a Tracker run with `LOCAL_ONLY=yes` (one this machine
alone reaches, at `http://localhost:<port>`, as the repository's `compose.yml` runs it), so is a
call whose `Host` names this machine: `localhost`, `127.0.0.1` or `[::1]`, with any port or none.
In a container, this machine's calls come from the container network's gateway, not loopback, and
name `localhost`. A call naming any other address (the machine's address on a network, any name of
it) is the same `403`, its words adding why: a call from across the network names one, so a Tracker
whose port was opened to the network refuses such keys rather than taking them in the clear. A
person's own key is not held to this. No sign-in, invite or change of role gives that role. Whoever runs the Tracker makes
the session and a personal key for it with `scripts/session-key.js --name <name>`; taking the
person's access away on the People page ends the key. Its calls are open to anyone with
`item.write`, and say who is working by the caller's name.

**Agents work the plan as people do, and every change says who and why** (the owner, 2026-11-30:
"agents are first class citizens and should be able to do all of this"). What a person may do to a task, a
session may do with its key, through these calls and the change call above, and each is kept in the
task's changes with who, when and, where one was given, why.

- **Several agents on one key name themselves**: a call made with a key may carry `X-Tracker-As:
  <name>`, 1 to 60 printable ASCII characters on one line (`400` in words otherwise, before anything
  changes). The key's person stays who did it (`by`); the name is kept beside it on every change the
  call makes (`as`), and a take holds the task as `<person> (<name>)`. **Two callers on one key are
  told apart only when both name themselves**: an agent is refused a task another named agent holds
  (in its words, `<person> (<name>) has it.`), while a task taken with no name is its person's,
  which each of its agents may finish, and a call that names none may finish what its agents took.
  A name beside a cookie is not read: a person signed in is themself. A read ignores it.
- **A reason (`because`) is a line** of up to 1,000 characters, trimmed (`400` when it is blank or
  longer). It is kept with the change it made as `reason`, never on the task.
- **A refusal that a reason would get past says so**: `409` `{ error, overridable: true }`.

| Call | Who | What |
|---|---|---|
| `GET /api/tracker/next` | `item.write` | `{ task }`: the first ready task in the plan's order (its goal's place on the road, then its start, then when it was added), or `null`. A ready task whose owner is the caller comes first: work given to a session or an agent is the work it does next. |
| `POST /api/tracker/tasks/:id/take` | `item.write` | The task becomes `doing` with `session` the caller's name (`<name> (<as>)` when the call names an agent) and `owner` the caller; answers it. `409` in words when it isn't to do, is proposed, has no `doneCheck`, waits on a task still being built, or someone has it. Taking what you have changes nothing. **`{ because }` gets past where it stands and what it waits on**: a task that isn't to do (`decide`, `qa`, `approved`, `done`), one another session or a person has, one that waits on a task still being built (its `waitsOn` stays as it is). The take is kept with the reason and the refusals it got past (`overrode`). Nothing gets past a task that is removed, proposed (not in the plan) or has no `doneCheck`. |
| `POST /api/tracker/tasks/:id/finish` | `item.write` | `{ result }`, a line: the task becomes `done` with that result, dated today. `{ result, status }` with `status` `qa` or `approved` leaves it there instead, for a project with those steps. **A task the caller doesn't hold is taken first**, as `take` takes it (`because` too, kept with that take), then finished: two changes. `400` without a result or with another status, before anything is taken; `409` when it can't be taken, in take's words (`overridable` where a reason would do), or it has no `doneCheck`: nothing says such a task is finished. A `because` given for a task the caller holds goes with the finish. |
| `POST /api/tracker/tasks/:id/status` | `item.write` | `{ status, because, result? }`: the task's status, with why, kept in its changes. `status` is one of the six; `because` is required. `doing` takes it, as `take` with that reason. `todo` and `decide` leave no one doing it: its `session` is cleared, its `owner` kept. `qa`, `approved` and `done` say it is finished: `409` without a `doneCheck`, or without a result (`result`, else the one it holds); `done` is dated today when it wasn't done. `result`, a line, is kept as the check's last result with any status, dated today. The status it has, with no `result`, changes nothing. `400` without `because`, with another status or a result that isn't a line; `404` no such task; `409` removed. |

**A queue file goes in with `launchpad-tracker push QUEUE.json`** (`src/launchpad_tracker/tracker.py`,
standard library only), on a session's key. It adds and never takes away, and run again it makes
nothing twice:

- **Its `goals` first**: a queue file may carry a top-level list `goals`, each `{ "name", "means"?,
  "from"?, "to"?, "order"?, … }` (a goal's fields, `TRACKER_FIELDS`; anything else is left out).
  Each one no live goal has by its name is added (`POST /api/tracker/goals`); one that is there is
  left as it is. A goal that gives no `order` takes its place in the file, after the goals there are.
- **Then each item is a task**, titled `<id>: <its first sentence>`, in the goal its first
  `plan_items` names (`"Goal / Task"`), with its `status`, `what`, `done_check`, `capabilities`,
  `planning` and `result` as the task's own and everything else kept whole in `queue` (its `id`
  making it one of engineering's queue, above). Its `needs` are what the task waits on. An item
  that is a task already (its `queue.id`, or a title that starts with its id) only fills what the
  task lacks; a `dropped` one is removed.
- **An item's `url` is the task's link**: an `http` or `https` address (up to 2,000 characters) is
  the task's `url`, shown on the page as a link, and the item's `reference` (the page it is, say
  `playbook.md`) is what the link says (`src`, up to 500 characters, cut with an ellipsis). Both
  stay in `queue` too. Any other `url` stays in `queue` alone, and a task that holds a link keeps
  its own.
- **A template's links are relative to its folder**: a `url` with no scheme and no host, not from
  the root (`playbook.md#wave-0`, `prompts/verify.md`, `../_blank/reference/example.md`), is read
  against the folder's address that `push --base-url URL` is given, else `TEMPLATE_BASE_URL` (a
  folder: a `/` is added where its address lacks one). Without either, such a link is left
  unlinked, kept in `queue`, and push's last line names the items, so pushing again with the
  folder gives each task its link. A folder that isn't an `http` or `https` address is refused
  before anything is sent. `launchpad-tracker queue --check` refuses a `url` that is neither, and a
  goal with no name, one named twice, or a `from` or `to` that isn't a day.

## The agent

The weekday routine that keeps the Tracker current, by its key. It never changes what a person
set (`409` "A person set this; the agent leaves it."), what it adds is proposed unless it is extra
done work, and it removes nothing.

| Call | What |
|---|---|
| `GET /api/agent/tracker` | The same answer as `GET /api/tracker`. |
| `GET /api/agent/project` | The project's settings, as `GET /api/project` answers them (the calendar it counts weeks by). |
| `GET /api/agent/export` | The daily copy, a Tracker export (`{ takenAt, mode, collections }`): the shape an earlier tracker kept, which `POST /api/tracker/import` takes. |
| `POST /api/agent/runs` | One run: what it read and found, a closed week, and any field a module adds (`server/modules.js`, `run`). |
| `POST /api/agent/{kind}` | Adds an item, by the id it names if it names one (`t-x-ui-12`). |
| `PATCH /api/agent/{kind}/:id` | Changes an item it set, from `ifVersion`. |
| `POST /api/agent/alerts` | Raises an alert of its own, or resolves one (below, "Alerts"). |
| `POST /api/agent/surface` | The same, as one surface of an agent runtime (below, "The agent's surface"). |

## The agent's surface

For an agent runtime that drives its tools as surfaces, the Tracker is one, at `POST /api/agent/surface`, behind
the same key (a missing or wrong key is a `401`, which the runtime reads as the surface refusing). Its protocol, one JSON object each way, both
answered `200`:

| Request | Answer |
|---|---|
| `{ "op": "describe" }` | `{ description, verbs: { name: { description, input_schema } } }` |
| `{ "op": "invoke", "verb", "input" }` | `{ "output": … }` or `{ "error": { code, message, retryable, detail? } }` |

Its verbs are the REST calls above, the same handlers (`server/tracker/agentActions.js`):

| Verb | Input | Output |
|---|---|---|
| `read` | `{}` | The Tracker, as `GET /api/tracker`. |
| `project` | `{}` | The project's settings. |
| `export` | `{}` | The daily copy. |
| `add` | `{ kind, id?, fields }` | The item added. |
| `change` | `{ kind, id, ifVersion, fields }` | The item changed. |
| `run` | the run's fields (`mode` required) | The run recorded. |
| `alert` | `{ key, words?, item?: { kind, id }, resolved? }` | The alert. |

A refusal's code is its status's: `400` `invalid`, `401`/`403` `denied`, `404` `not_found`, `409`
`conflict` (a stale version's `detail.item` is the item as it is now), anything else `failed`. Each
verb's `input_schema` (JSON Schema 2020-12) refuses a field it doesn't name; a runtime may check it
before a call leaves it, and the actions' own rules check it again here.

## Alerts

What isn't right, kept on the Tracker and sent to the project's Slack channel. **The rules**
(`server/alerts.js`) raise two kinds, from the Tracker as it is each morning (items neither removed
nor only proposed), after any a module raises (`server/modules.js`, `alerts`):

| Kind | When |
|---|---|
| `behind` | A task is past its `end`, not done. |
| `quiet` | A task in progress has had no change for 5 working days (weekends and the project's holds don't count). |

Each alert has a key, its kind, its item and the date it concerns (`behind:tasks:t-1:2026-11-18`),
so it is raised once: a task undone again on the same end date isn't raised again; a new end is a
new alert.

**The sweep** runs once a day from `ALERT_HOUR` (UTC, 13 by default), on one pod: it raises what
holds and was never raised, resolves the rules' open alerts that no longer hold, then sends every
open alert not yet sent as **one Slack message** (`SLACK_WEBHOOK_URL`, the channel's incoming
webhook), each a line linking to its item on the Tracker. A send Slack refuses, or that gets no
answer in 10 seconds, is kept with its error and sent at the next sweep; nothing is sent twice.
Without `SLACK_WEBHOOK_URL` alerts are kept and shown only. **An alert about engineering's queue**
(a queue item, or a goal of them alone: "Engineering's queue", above) is never sent: the channel
may be one the client reads. It is kept, unsent (`sentAt` null), on the team's page, and goes with
the next message once its item leaves the queue.

**The agent's alerts** (`POST /api/agent/alerts`, or the surface's `alert`): `{ key, words, item? }`
raises one of kind `agent` (its key kept as `agent:<key>`), sent at once with anything unsent; the
same key again changes nothing (`200`, the alert as it is); `{ key, resolved: true }` resolves the
open one with that key. The rules' sweep never resolves the agent's alerts.

`GET /api/alerts` (`tracker.read`): `{ alerts, sweptAt, slack }`, the open alerts newest first, then
those resolved in the last 7 days; for a caller without `queue.read`, none about the queue. Each alert:

```json
{
  "id": "a1b2c3d4e5f6", "key": "behind:tasks:t-1:2026-11-18", "kind": "behind",
  "item": { "kind": "tasks", "id": "t-1" }, "words": "“Port the road” was to end Nov 18 and isn’t done. Owner: Ari.",
  "href": "/?task=t-1", "raisedBy": "rules", "raisedAt": "2026-11-19T13:00:02.000Z",
  "resolvedAt": null, "sentAt": "2026-11-19T13:00:03.000Z", "sendError": null
}
```

`href` is where its item is on the pages: `/?task=`, `/?goal=`, where a module says for a kind of
its own, a milestone's goal on the road, or `/`.

## Personal keys

A person's key for their own Claude Code (the Tracker's MCP endpoint, "MCP" below, or the stdio
server, `mcp/server.js`), made, listed and revoked on the page alone: a call made with a key is
`403` here. At most 5 live keys a person.

| Call | What |
|---|---|
| `GET /api/me/keys` | `{ keys: [{ id, label, last4, createdAt, lastUsedAt }] }`, never a key. |
| `POST /api/me/keys` | `{ label }` (1–60 characters): `201` with `key` (`pmp_…`), the only time it is shown; only its SHA-256 is kept. |
| `DELETE /api/me/keys/:id` | Revokes one of yours: `{ revoked: true }`, `404` for none. |

## Agents

An agent is a program of someone's own (theirs to run, not necessarily Claude Code) that works with
the Tracker on a key of its own. An admin adds it in People, names it, and chooses its **scope**,
what its key may do:

| Scope | In People | Abilities | What it may do |
|---|---|---|---|
| `read` | Read | `tracker.read`, `queue.read` | Read the plan, its items (engineering's queue too), comments, changes and alerts. Changes nothing. |
| `comment` | Read and comment | + `comment.write` | Also comment on items, and resolve and reopen comments. |
| `work` | Work the plan | + `item.write`, `task.own` | Also add and change items, own tasks (it is in the owner picker), and take and finish them as a session does. |
| `client` | Read what a client sees | `tracker.read` | Read exactly what a client person reads, and nothing else: the plan without engineering's queue ("Engineering's queue"), its items' changes and comments, the alerts and the project, each read the same answer a client's is. No comment, no write. The key of a program that answers the client's people (a Slack answerer in a channel they share). |

The first three read engineering's queue (`queue.read`): they are the team's own agents, staff's tooling. A
module's own scope (`server/modules.js`, `newScopes`) is offered after them and before `client`.
**`client` doesn't**, so its reads are a client person's, field for field, apart from who is calling
(`/api/me`'s `person`); unlike a client person it may not comment either.

**An agent never has** an admin's abilities, `eng.read`, the weekday agent's `/api/agent/*`, `/api/me/keys`, People or `/api/agents`. Its person
is of the role `agent`, which no sign-in, invite or change of role gives, and which never signs in:
its key is its only way in, and it never opens the pages. Its abilities are its scope's, in code
(`server/people.js`, `AGENT_SCOPE_ABILITIES`), checked on every call as anyone's are, and
`/api/me` answers them, so a page or a client reads the same. Its changes and comments carry its
name, as a session's do, and its work stays its once it is removed.

**Its key** is `pma_` and 64 hex characters, so a leaked one says what it is. It is shown once,
when it is made, and only its SHA-256 is kept. It is taken over https alone: a call that reached
the Tracker over plain http (`X-Forwarded-Proto: http`, or the by-address ports) is a `403` in
words, and the agent needs a new key. A call from the Tracker's own machine is let through, and on
a Tracker run with `LOCAL_ONLY=yes`, a call that names this machine ("A session's work").

**A Tracker holds at most 20 live agents**, each named 1–60 characters, a name no one here has
(said any way), since a task's `session` is its taker's name. The company's Tracker has none.

| Call | Who | What |
|---|---|---|
| `GET /api/agents` | `agents.manage` | `{ agents, max }`: the live agents by name, each `{ id, name, scope, abilities, createdAt, createdBy: { id, name }, key: { last4, createdAt, lastUsedAt } }`, never a key. |
| `POST /api/agents` | `agents.manage` | `{ name, scope }` and nothing else: `201` `{ agent, key }`, the only time the key (`pma_…`) is shown. A name someone here has, or a 21st agent, is a `409`. |
| `PATCH /api/agents/:id` | `agents.manage` | `{ scope }` alone (its name stays): the agent, its key's abilities changed from its next call. |
| `POST /api/agents/:id/key` | `agents.manage` | A new key, shown this once: `201` `{ agent, key }`. **The old one stops at once**; there is no overlap. |
| `DELETE /api/agents/:id` | `agents.manage` | Removed: its key ends, it leaves People; its tasks, changes and comments stay its. `{ removed: true }`. |

Each is a call of the page's alone: one made with a key (an admin's own included) is a `403`
(*Agents are added and changed on the Tracker's page, signed in: a key can't.*), so a key that
leaks can't make more. No such agent is a `404`. `GET /api/people` lists an agent too, with role
`agent` and no way in; `/api/people/:id` changes no agent (`409`).

**Giving it work.** An agent that works the plan is offered in the owner picker beside the team
(`GET /api/tracker`'s `team`). A task given to it is the first `GET /api/tracker/next` answers it,
and `tracker_my_tasks` lists what it owns.

## MCP

Every Tracker serves MCP itself, at **`POST {APP_URL}/mcp`**: the Streamable HTTP transport of
the current spec (protocol versions `2025-11-25`, `2025-06-18` and `2025-03-26`), **stateless**.
Each request is one JSON-RPC 2.0 message, answered with one JSON object (`Content-Type:
application/json`; no stream, since every tool answers at once). It answers `initialize`, `ping`,
`tools/list` and `tools/call`; a notification or a client's response is a `202` with no body. No
`Mcp-Session-Id` is given or needed.

```sh
curl -s https://tracker.example.com/mcp -H 'Authorization: Bearer pma_…' \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

**Its caller is a key** in `Authorization: Bearer`: an agent's (`pma_`) or a person's own (`pmp_`,
a session's too), with every rule that key has on `/api/*` (an agent's and a session's over https
alone; on the company's Tracker, no agent). Never a cookie. **The tools are the
key's abilities'**: each tool needs one, and is offered only to a key that has it; a module's tool
(`server/modules.js`, `tools`) also only where the module says this Tracker has it (`/api/me`'s
answer). **Each tool runs
the Tracker's own calls with the caller's key**, handed to the app in-process, so the calls' gates
and checks hold whatever a client sends: a client's key, and an agent's of the `client` scope, read
no item of engineering's queue (`tracker_item` and `tracker_comment` on one answer *There's no such
item in the Tracker.*, and no count holds one). An agent of the `client` scope is offered the four
read tools alone; `tracker_alerts` among them is `GET /api/alerts`, what a client reads on the page. A tool's arguments are checked against its schema first;
what is wrong is the tool's answer (`isError: true`) in words a model can correct itself from, and
so is a call's refusal, in the Tracker's own words. The stdio server (`mcp/server.js`) offers the
same tools from the same definition (`server/mcp/tools.js`). It sends its key (`TRACKER_KEY`) to
`TRACKER_URL` over https alone, or over plain http to this machine (localhost, 127.0.0.1 or [::1]),
as the session command line does; any other address stops it before its first call, saying why.

| Tool | Needs | Read | Read and comment | Work the plan | Read what a client sees | A person's key |
|---|---|---|---|---|---|---|
| `tracker_overview` | `tracker.read` | ✓ | ✓ | ✓ | ✓ (a client's read) | ✓ |
| `tracker_alerts` | `tracker.read` | ✓ | ✓ | ✓ | ✓ (a client's read) | ✓ |
| `tracker_find` | `tracker.read` | ✓ | ✓ | ✓ | ✓ (a client's read) | ✓ |
| `tracker_item` | `tracker.read` | ✓ | ✓ | ✓ | ✓ (a client's read) | ✓ |
| `tracker_comment` | `comment.write` | | ✓ | ✓ | | ✓ |
| `tracker_add_task` | `item.write` | | | ✓ | | team, admin |
| `tracker_change` | `item.write` | | | ✓ | | team, admin |
| `tracker_my_tasks` | `task.own` | | | ✓ | | team, admin |
| `tracker_next_task` | `item.write` | | | ✓ | | team, admin |
| `tracker_take_task` | `item.write` | | | ✓ | | team, admin |
| `tracker_finish_task` | `item.write` | | | ✓ | | team, admin |
| `tracker_task_status` | `item.write` | | | ✓ | | team, admin |

`tracker_my_tasks` is the caller's tasks not done, being done first, then ready; `tracker_next_task`
is `GET /api/tracker/next`'s; taking and finishing are `POST /api/tracker/tasks/:id/take` and
`/finish`'s, and `tracker_task_status` is `/status`'s; each takes `because`, as `tracker_change` does
(`PATCH`'s), and a refusal a reason would get past says so in its words. A module's tools
(`server/modules.js`, `tools`) come after the tool each names.

**Refused before any message is read**, each with a JSON-RPC error without an `id`
(`{ "jsonrpc": "2.0", "error": { "code", "message" } }`):

| Status | When |
|---|---|
| `401` | No key, a wrong or revoked one, or a kind MCP doesn't take (the collector's, the weekday agent's). With `WWW-Authenticate: Bearer realm="tracker"`. |
| `403` | An `Origin` that isn't the Tracker's own (the transport's rule against DNS rebinding); an agent's or a session's key over plain http; an agent on the company's Tracker; someone no longer staff there. |
| `415` | A body that isn't `application/json`, or a charset that isn't one JSON takes. |
| `413` | A body over 64 KB. |
| `429` | More than 120 requests from one key in a minute, with `Retry-After` in seconds. |
| `400` | A body that isn't JSON (`-32700`), a batch (`-32600`: one message a request), a message that isn't JSON-RPC 2.0 or whose `id` isn't a string or number (`-32600`), or an `MCP-Protocol-Version` not spoken here (left out, `2025-03-26` is assumed). |
| `405` | `GET` (no stream to open), `DELETE` (no session to end), or any method but `POST`. |

An unknown method is `-32601` and a `tools/call` without a tool's name or with arguments that
aren't an object `-32602`, both `200`. An error of ours is `-32603` *Something went wrong on our
side*, its cause in the log alone. **OAuth isn't offered yet**: a client that can send a header connects with a key; one that only does MCP's
OAuth flow can't, yet.

## Engineering

What engineering costs and how fast the team goes, **for staff alone** (`eng.read`). A project's
Tracker holds its own project's rows (`ENG_PROJECT`); the company's Tracker (`TRACKER_MODE=company`)
holds every project's, on two pages, Portfolio and Velocity. A **collector**, a program of yours,
gathers bills and work and sends them in **batches**; a Tracker no collector has fed says so
(*Data: none yet*).

**Days.** A bill's day is UTC, the bill's own. Work, use and deploys are counted by day in the Tracker's
**time zone**, `ENG_TIME_ZONE` (a time zone's name: `Europe/Berlin`, `UTC`; America/New_York where unset,
written "the Tracker's zone" below). A PR's day is the day there it merged, else opened. "Today" is also
there. A collector sends its days of work in the same zone.

### Engineering's names

Who pays a cost line, who owns a project and whose people count are **your organizations**, and
what a cost line is from is a **source**. A Tracker takes them, in this order:

1. `ENG_NAMES`, a setting: JSON `{ "organizations": ["Fernway Studio", "Ridgeline Labs"],
   "sources": ["GitHub Actions", "AWS", "Anthropic"] }`, either left out for its default;
2. else a file of the Tracker's own, `server/eng-names.js`, exporting `ENG_NAMES` of the same shape;
3. else the defaults: one organization, `Our company`, and the sources `GitHub Actions`, `AWS`,
   `Anthropic` and `OpenAI`.

Each is a list of 1 to 50 distinct names of 1 to 100 characters; no organization is `client` or
`other`. Wrong names refuse the start, saying what is wrong. Organizations are shown in their
order; sources take their colours in theirs, and any other source takes the last colour.

The pages are built with the same names: `VITE_ENG_NAMES` (the same JSON) when they are built,
else `web/src/tracker/eng-names.ts` (exporting `ENG_NAMES`), else the same defaults. Give both
sides the same names.

### Who provides what

Every cost line has a **provider**: one of your organizations, or `client` (the client's own
accounts, paid by them).

- **A project's view** shows every provider side by side: what you provide and what the client
  provides.
- **The Portfolio** counts your organizations alone. A client's lines never enter it, though your
  own spend *on* a client's project does.
- **Shared costs** that a bill doesn't split by project go to a project of their own
  (`fernway-shared`, marked `shared`), never spread by guess.
- **Bills alone are costs.** People's time is not a cost, and a subscription's list-price
  equivalent (Claude Code on a subscription) is **usage**, never a cost: it is answered by
  `GET /api/eng/usage` alone and enters no cost, no `total` and no `ours`. Claude Code billed
  through an API key is in its vendor's bill, like any API use.

### Batches

`POST /api/eng/batch` (`eng.ingest`: the collector's key alone, over https or from the Tracker's
own machine), a JSON body of at most 16 MB:

```json
{ "table": "eng_costs", "project": "northwind", "from": "2026-11-18", "to": "2026-11-24",
  "covers": [{ "provider": "client", "source": "AWS" }], "rows": [
  { "day": "2026-11-18", "project": "northwind", "provider": "client", "source": "AWS", "category": "EC2",
    "detail": "northwind-prod", "usd": 3.25, "quantity": null, "unit": null, "estimated": false }
] }
```

**A batch never removes what its sender can't vouch for.** It says which **slices** of its table
it read whole over its days (`covers`); the Tracker removes rows inside those slices alone, and
only adds or updates everywhere else.

- **`project`** is a project's id (`northwind`, `fernway-shared`: lower-case letters, digits, dots
  and dashes), or `null` (or left out) for every project. A project's Tracker takes its own alone:
  `project` must be its `ENG_PROJECT` (`403` otherwise, `null` included), and one with no
  `ENG_PROJECT` takes no batch (`409`). The company's takes any.
- **`from`, `to`**: days, `from` ≤ `to`, at most 366 days.
- **`login`** (an `eng_usage` batch alone, optional): the batch is that login's use, every row
  names it, and it removes that login's rows alone, so each engineer's machine can send its own.
  On any other table it is a `400`.
- **`covers`** (optional): the slices of the table the sender read whole from `from` to `to`, at
  most 1,000, each an object of exactly its table's slice columns, each once:

  | Table | A slice | One sender reads it whole when |
  |---|---|---|
  | `eng_costs` | `{ provider, source }`: `{ "provider": "Ridgeline Labs", "source": "AWS" }` | it read that bill over the days (UTC) |
  | `eng_work`, `eng_prs` | `{ repo }` | it read the repository's PRs, commits and reviews over the days (the Tracker's zone) |
  | `eng_deploys` | `{ repo }` | it read the repository's deploy runs |
  | `eng_usage` | `{ login }` | it holds that person's use for every day |

  Left out, `null` or `[]`, the batch covers nothing. `eng_projects`, `eng_people` and
  `eng_coverage` have no slices: `covers` on them is a `400`.
- **`rows`**: at most 20,000, each an object of its table's columns (below) and nothing else. A
  column with a default may be left out; one that may be null may be left out or `null`. Every row
  names the batch's project when the batch names one (`id` for `eng_projects`), falls in its days
  where its table is by day, and no two rows share a key.
- **What it removes and writes**, in one transaction, one batch at a time per table:

  | Table | A batch removes | and writes |
  |---|---|---|
  | `eng_costs`, `eng_work`, `eng_usage`, `eng_deploys` | the rows inside the slices it covers, of its project (every project's when `null`) and of its `login` when it names one, whose `day` is from `from` to `to`. **Nothing outside its covered slices** | its rows, each added or, where its key is there, updated |
  | `eng_prs` | the PRs of the repositories it covers, of its project, whose day (merged, else opened, in the Tracker's zone) is from `from` to `to` | its rows, each replacing the PR of its key |
  | `eng_projects`, `eng_people`, `eng_coverage` | nothing | its rows, each replacing the row of its key |

  So sending the same batch again changes nothing, and a batch that covers nothing removes
  nothing. Every batch is kept (`eng_batches`: when, the key, the table, project, login, days,
  counts, and the slices it covered with what it removed in each).
- **Answers** `{ "table": "eng_costs", "replaced": 7, "inserted": 7, "covers": [{ "provider":
  "client", "source": "AWS", "replaced": 7 }] }`. A batch that is wrong is a `400` naming the
  first thing wrong (*Row 3: usd must be a number from -1000000000 to 1000000000.*, *Slice 1:
  provider must be one of Fernway Studio, Ridgeline Labs, client.*), and changes nothing.

The columns (`?` may be null; `= x` the default when left out); a name of yours is one of the
Tracker's names (above):

| Table | Columns |
|---|---|
| `eng_projects` | `id` project id · `name` 1–200 · `client`? 1–200 (the client's name; null for your own) · `owner` one of your organizations · `shared` bool = false |
| `eng_people` | `login` GitHub login (`dependabot[bot]` too) · `name` 1–200 · `email`? · `company` one of your organizations, `client` or `other` · `kind` `person`, `agent` or `bot` |
| `eng_costs` | **Bills alone.** `day` (UTC, the bill's) · `project` · `provider` one of your organizations or `client` · `source` one of your sources · `category` 1–100 · `detail` 0–300 = "" · `usd` number (a credit is negative) · `quantity`? number · `unit`? 1–40 · `estimated` bool = false (a bill a vendor reports late or derived). Key: day, project, provider, source, category, detail |
| `eng_work` | `day` (the Tracker's zone) · `project` · `repo` `owner/name` · `login` · whole numbers ≥ 0, each = 0: `prs_opened`, `prs_merged`, `commits`, `direct_pushes`, `add_code`, `add_tests`, `add_docs`, `add_config`, `add_other` (lines pushed straight to a branch, which have no per-file kinds), `del_total`, `reviews_given`, `reviews_received`, `claude_commits` (at most `commits`), `merge_hours_n` · `merge_hours_sum` number ≥ 0 = 0. Key: day, project, repo, login |
| `eng_usage` | **A tool's use, never a cost.** `day` (the Tracker's zone) · `project` · `login` · `tool` `Claude Code` · `sessions` whole number = 0 · `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens` whole numbers = 0 (up to 2^53) · `list_usd` number ≥ 0 = 0: the API list-price equivalent of use on a subscription. Key: day, project, login, tool |
| `eng_prs` | `repo` · `number` ≥ 1 · `project` · `title` 0–500 = "" · `url` https · `author` login · `created_at` ISO 8601 with its zone · `merged_at`? (not before `created_at`) · `merged_by`? login (only with `merged_at`) · `additions`, `deletions` whole numbers = 0 · `kinds` `{ code, tests, docs, config, gen }`, each a whole number = 0 · `reviewers` a list of up to 100 logins = []. Key: repo, number |
| `eng_coverage` | **How deep each source's data goes, a month.** `month` `YYYY-MM` (or `YYYY-MM-01`) · `source` 1–100 (the collector's own names: `github_code`, `github_ci`, `claude_usage`, `aws_costs/<organization>`, `vendor_costs/<vendor>`; which charts each feeds is the list below) · `level` 1–100 (`full`, `partial`, `job-level`…; `none` says the source has nothing that month) · `note`? 0–500. Key: month, source |
| `eng_deploys` | `day` (the Tracker's zone) · `project` · `repo` · `target` 1–100 · `ok`, `failed`, `blocked`, `cancelled` whole numbers = 0. Key: day, project, repo, target |

Whoever runs the Tracker makes the collector's key: `node scripts/collector-key.js --name
collector` prints a `pmc_…` key once (or, given `<sha-256> <last 4>` on stdin, keeps that key's
hash, so the key never passes through the machine that runs it); `--revoke` revokes every key of
the collector of that name. At most 5 live keys.

### Reads

All `GET`, all `eng.read` (a `401` signed out, a `403` for anyone who isn't staff, the collector
included). Each takes:

- **`from`, `to`**: days (YYYY-MM-DD), at most 366 apart; left out, `to` is today (in the Tracker's zone) and
  `from` six days before it.
- **`project`**: on the company's Tracker, one project's id, or none for every project. A project's
  Tracker answers its own (`ENG_PROJECT`) whatever is asked.
- **`view`** (summary and costs): `project` (the default: every provider) or `portfolio` (the
  company's Tracker alone, a `400` elsewhere): your organizations' alone. The portfolio's answer
  says what it left out: `dropped: { provider: "client", lines, usd }` (`null` in the project
  view).

A parameter given empty is one left out, and one given twice is a wrong question. A wrong
question is a `400` in words. Every answer carries `range: { from, to, days }`, `project`
(`null` for every project) and **`gaps`**: where the range goes past what a source's data covers,
`[{ "source": "claude_usage", "months": ["2026-09"] }]`. A source's gap is a month of the range
with no `eng_coverage` row for it, or a row of level `none`; a source never described has no
gaps. **A page shows a gap as a gap, never as zero activity or zero cost**, on the charts its
source feeds:

| Source | In words | Feeds |
|---|---|---|
| `aws_costs`, `aws_costs/<organization>` | AWS, AWS (Ridgeline Labs) | **costs** |
| `vendor_costs`, `vendor_costs/<vendor>` | Vendor bills, the vendor's name | **costs** |
| `github_ci` | GitHub Actions | **deploys** (deploy frequency, change failure rate) and **costs** |
| `github_code` | GitHub code | **PRs** (merged, opened, lead time), **commits** and **lines** |
| `claude_usage` | Claude Code usage | **usage**, never a cost |
| any other | as it came | no chart |

**Money** is dollars, numbers, to the cent in sums (a line keeps up to six decimals). It is never
summed across providers in one field except `ours` (your organizations') and `total` (ours and the
client's; in the portfolio, ours): every money object is

```json
{ "byProvider": { "Fernway Studio": 812.5, "Ridgeline Labs": 140, "client": 21 }, "ours": 952.5, "total": 973.5 }
```

with every provider of the view in your organizations' order, `client` last (none in the
portfolio).

**Velocity counts your people alone**: `eng_people` whose `company` is one of your organizations
and whose `kind` is `person`. Agents and bots are answered apart, by login, never counted as
anyone's output. A client's people, and logins no `eng_people` row names, are counted nowhere,
and `excluded` says how many there were. Days are the Tracker's zone's: a PR's day is the day
there it was merged (or opened).

- **`GET /api/eng/summary`**: `{ mode, range, project, view, projects, costs, dropped, velocity,
  freshness, coverage, gaps }`. `projects` are those of the scope (`{ id, name, client, owner,
  shared }`), by name, the shared ones last; `costs` is a money object with
  `bySource`, a money object for each source with lines; `velocity` is `{ people, prsMerged,
  linesAdded, commits, reviews, agents: { accounts, prsMerged, linesAdded, commits } }`;
  `freshness` is when each table's last batch for the scope came (`null` for never); `coverage`
  every month each source is described.
- **`GET /api/eng/costs`**: `{ range, project, view, days, series, lines, dropped }`. `series` is
  one per provider and source with lines, a value a day (`0` on a day without), in your
  organizations' order, the client's last, each by source; `lines` are summed over the range by
  project, provider, source, category, detail and unit (`quantity` summed, `estimated` if any day
  was), the largest first.
- **`GET /api/eng/velocity`** (`by` `person`, the default, `project` or `company`; `login` for one
  person's page): `{ range, project, by, login, rows, totals, agents, excluded, days, dora }`. Each
  row: `{ key, name, company, prsMerged, prsOpened, commits, directPushes, lines: { code, tests,
  docs, config, other, removed }, reviewsGiven, reviewsReceived, claudeShare, medianMergeHours,
  activeDays, usage: { sessions, tokens } }`, the most PRs merged first; by project each row has
  its own `dora`; by company, `key` and `name` are an organization. `claudeShare` is commits with a
  Claude co-author ÷ commits; `medianMergeHours` the median hours from opened to merged;
  `activeDays` the days with any work. `dora` is the scope's: `{ deploys, ok, failed, blocked,
  cancelled, deploysPerDay, leadTimeHours, changeFailureRate, timeToRestoreHours }` (`null` on one
  person's page; time to restore isn't measured yet).
- **`GET /api/eng/prs`** (`login` for one author, `q` for words in the title or repository, or a
  number): `{ range, project, rows, truncated }`, the PRs opened or merged in the range, the newest
  first, at most 2,000. Each row: `{ repo, number, project, title, url, author, createdAt,
  mergedAt, mergedBy, additions, deletions, kinds, reviewers }`.
- **`GET /api/eng/usage`** (`login` for one person): `{ range, project, login, days, rows, totals }`,
  a tool's use on a subscription by project, login and tool, the most tokens first. Each row:
  `{ project, login, name, company, tool, sessions, tokens: { input, output, cacheRead, cacheWrite,
  total }, listUsd }`; `listUsd` is the API list-price equivalent, **not a cost**.

## Health

`GET /healthz` answers `{ "ok": true }` once the database answers.
