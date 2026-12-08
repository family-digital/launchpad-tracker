# Decisions

Each entry: what was decided, why, and whether it can be reversed. Newest last. The Tracker
application's own rules are described in [tracker/README.md](tracker/README.md),
[tracker/CLAUDE.md](tracker/CLAUDE.md) and [tracker/docs/API.md](tracker/docs/API.md).

Entries about secret-broker were made while it lived in this repository, until it moved to
[its own repository](https://github.com/family-digital/secret-broker) on 2026-12-08 (the last
entry of that day); its decisions continue in that repository's `DECISIONS.md`. R1–R15 in them
are the findings of the maintainers' security review of secret-broker on 2026-12-08; the pull
requests that fixed them name each one:
[#20](https://github.com/family-digital/launchpad-tracker/pull/20),
[#22](https://github.com/family-digital/launchpad-tracker/pull/22),
[#24](https://github.com/family-digital/launchpad-tracker/pull/24) and
[#26](https://github.com/family-digital/launchpad-tracker/pull/26).

## 2026-12-03

### Tooling: uv with hashed lock files, Actions pinned by commit SHA
- **What:** Python tools use uv; `uv.lock` pins every package with its hash and CI installs with
  `--locked`. Every GitHub Action is pinned to a full commit SHA with the version in a comment.
  Dependabot proposes updates for both. The build backend (`hatchling>=1.33.0`) is fetched at
  build time and is not pinned by hash; the runtime dependencies are.
- **Why:** A post-quantum migration kit should practise the supply-chain rule it recommends: pin by
  hash, because a hash holds even if a signature scheme falls.
- **Reversible:** Yes.

### The leak check: pattern rules, account ids in context, phrases as whole tokens
- **What:** `tools/leak_check.py` checks every file's path and text, and commit messages when
  asked, for cloud account ids in context (in an ARN, after "account"/"owner", after `--profile`,
  in an `amazonaws.com` host name or path; the ids cloud documentation uses in examples,
  `123456789012`, `111122223333` and `444455556666`, are allowed), home-directory paths, email
  addresses outside the reserved example domains, public IPv4 addresses and cloud resource ids.
  It takes files or directories (through git in a repository, otherwise by walking the directory
  and skipping `.git`, `node_modules`, virtual environments and caches). A line holding
  `leak-check: allow-pattern` is exempt from the pattern rules, never from private terms. SSH
  algorithm names in OpenSSH's namespace (`name@openssh.com`) and the `git@host` user of SSH
  remotes are not email addresses.
- **Why:** A bare twelve-digit match hits timestamps, ids and digests; matching in context keeps
  the check strict where account ids actually appear. Some code must hold strings that only look
  like an address (an OID with four parts, a cloud metadata address the broker refuses), and the
  marker is visible in review.
- **Reversible:** Yes.

### Two Python projects: the root, and `secret-broker/` on its own
- **What:** The root `pyproject.toml` holds the leak check, the template tools and their tests
  (and, since 2026-12-04, the Tracker's command line). `secret-broker/` has its own
  `pyproject.toml` and lock file.
- **Why:** The broker is something people install and run with its own dependencies; keeping it
  apart keeps its dependency set small and its tests independent.
- **Reversible:** Yes.

### secret-broker: the standard library sends the request, to a checked and pinned address
- **What:** The broker resolves a host once, refuses if any address is private, loopback,
  link-local, a metadata service or otherwise not public (unless the policy's `allow_private`
  names it; a metadata address only by exact address), and connects to a checked address with
  `http.client` while keeping the host name for TLS and the Host header. Redirects are followed by
  hand, each hop checked the same way.
- **Why:** An HTTP client library that resolves names itself cannot promise that the address it
  connects to is the one that was checked (DNS rebinding), and its automatic redirects would carry
  credentials to hosts the policy did not name.
- **Reversible:** Yes.

### secret-broker: every answer is checked for every stored value
- **What:** `http_request` redacts every value the policy names from every answer, whatever host
  answers, in the encodings a value can come back in (as sent, case-changed, HTML-escaped,
  UTF-16, ISO-8859-1, Go-style JSON escapes, and the bytes a base64 or hex value decodes to), and
  redacts header values and the reason phrase as the bytes that came. It withholds a body that is
  compressed by any `Content-Encoding` header or token, by a `Transfer-Encoding` other than
  chunked, or as a compressed file. A refused redirect does not repeat the host. `;` is refused in
  a query parameter that holds a secret; IPv4-compatible and site-local IPv6 addresses are
  private; `generate_secret` runs under a lock; the HTTP transport refuses non-HTTP connections;
  `__secret_broker` names are reserved. `secret-broker/tests/test_attacks.py` holds a test for
  each.
- **Why:** Otherwise an agent could write a value to one host and read it back from another, or
  receive a value or a compressed copy of it by another path.
- **Cost:** Each request reads every secret from its store (one Secrets Manager call per secret
  with the `aws` store), and a secret that cannot be read stops every request until it can.
- **Reversible:** Yes, at the cost of the gaps.

### secret-broker: no tool enters or reads a value; `generate_secret` only for declared names
- **What:** Values are set with `secret-broker set` (hidden prompt or stdin). `generate_secret`
  works only for a name the policy declares with `allow_generate = true` and that has no value
  yet; it never replaces a value.
- **Why:** A value typed into a conversation has already reached the model's provider and the
  harness. Letting the agent replace values would let it rotate a credential out from under the
  people who depend on it.
- **Reversible:** Yes.

### secret-broker: one bearer token for the HTTP transport, stored as a hash
- **What:** `secret-broker token new` prints a token once and keeps its SHA-256; the HTTP
  transport refuses requests without it before they reach MCP. It listens on loopback by default
  and refuses any other address without TLS.
- **Why:** Simplest safe default for one person or one group of callers. Per-caller tokens and
  per-caller policies are described in `secret-broker/docs/hosting.md` as the next step.
- **Reversible:** Yes.

### secret-broker: the encrypted file store derives its key with scrypt, or keeps a random key in the keychain
- **What:** AES-256-GCM per value, the value's name as associated data; the key from a passphrase
  file through scrypt (n = 2^17, r = 8, p = 1 by default), or a random 32-byte key in the OS
  keychain. No passphrase from an environment variable.
- **Why:** scrypt is in Python's standard library (Argon2id would add a dependency). Environment
  variables end up in harness configuration files, which is what the broker is meant to avoid.
- **Reversible:** Yes; the file records its key derivation, so another can be added.

### A template's plan is a queue file with a `goals` list
- **What:** `templates/<name>/plan.json` has the shape the Tracker's `push` imports (`items`, each
  with `id`, `status`, `what`, `capabilities`, `done_check`, optional `needs`, `plan_items`,
  `planning`, `result`, `waits_on`, other keys kept with the task), plus a top-level `goals` list
  (`name`, optional `means`, `from`, `to`) that `push` creates before the items when no live goal
  has that name. `plan_items: ["<goal> / <task>"]` places a task in its goal. The post-quantum
  template's `inventory_to_tasks.py` writes the same shape, using the same wave goal names.
  `templates/plan.schema.json` and `tools/check_template.py` check it, including the Tracker's
  rules: a non-empty `done_check` for `ready` items, unique ids, `needs` that exist, a title
  (`<id>: <first sentence>`) of at most 300 characters.
- **Why:** One format for a template's starting plan and for tasks generated from findings.
- **Reversible:** Yes, while no Tracker depends on it.

### The post-quantum template keeps its reference pages in `recommendations/`
- **What:** The generic layout calls the folder `reference/`; this template names it
  `recommendations/` and says so in `template.json` (`"reference": "recommendations/"`).
- **Why:** The pages make recommendations, and the name is what readers look for.
- **Reversible:** Yes, with the links that point into it.

### Three kinds of urgency on every recommendation page
- **What:** Each page says which of "record now, decrypt later", "forgery" or "hygiene" applies,
  and the index orders the work: inventory, wave-0 changes, key exchange at the edge, key exchange
  inside, long-lived encrypted data, signatures, rotation, vendor-controlled items, hygiene.
- **Why:** Key exchange and long-lived encryption are exposed today to recording; signatures are
  exposed only once a break exists but take longest to replace. Readers need both the order and
  the reason.
- **Reversible:** Yes.

### Facts on the pages are dated and sourced, and re-checked monthly
- **What:** Every version or vendor fact carries "verified <date>, <URL>" or "unverified"; a link
  check of every cited address ran before the pages were committed, and the `vendor-watch` prompt
  re-checks the facts monthly. Measurements (registry handshakes, sizes, speeds) say where and how
  they were made.
- **Why:** Post-quantum support changes month by month; a page without dates misleads quietly.
- **Reversible:** Yes.

### Automatic rotation dependencies cover key-exchange findings only
- **What:** `inventory_to_tasks.py` makes a rotation wait for every open tier-3 (key exchange)
  finding of the same system, plus the finding's own `needs`; it does not make it wait for
  unrelated findings of that system (for example a token format change).
- **Why:** A secret is exposed by the channels it crosses, not by every other change to the system;
  waiting on all of them would block rotations for months for no gain.
- **Reversible:** Yes.

### Advice corrected on a second read of the recommendations
- **What:** Every page, the playbook and the prompts were read again and their facts checked
  against primary sources on 2026-12-03. Changes that alter advice, not only wording:
  - Rosenpass is no longer suggested for WireGuard: its release builds on liboqs with round-3
    Kyber and Classic McEliece, and the template recommends only mainstream libraries.
  - The SSH client fix uses `KexAlgorithms ^...`, which moves the hybrids first and keeps the
    fallbacks; a plain list replaces the whole default list.
  - strongSwan rollouts use `keX_none` until both peers negotiate ML-KEM; an additional key
    exchange that only one side requires stops the tunnel.
  - `client_secret_jwt` is offered as an option with its cost stated (the provider stores a
    secret that can sign as you), and the switch keeps the old key until the new one works.
  - Hybrid encryption uses HPKE with a hybrid KEM, or X-Wing, from a library; the playbook and the
    own-protocols prompt do not suggest combining ML-KEM and X25519 by hand.
  - Rotation keeps an overlap and revokes the old value last, stated as the one step that cannot
    be undone.
- **Why:** Each of these was outdated, unsafe if followed literally, or contradicted another page.
- **Reversible:** Yes.

### The licence is MIT with the Commons Clause; the licensor is Family Digital Foundation
- **What:** `LICENSE` holds the Commons Clause License Condition v1.0 over the MIT License, with
  Family Digital Foundation as copyright holder and Licensor. The README says in plain words what
  it allows and who publishes the project; `SECURITY.md` names the foundation's published security
  mailbox beside GitHub's private reporting; the packages name the foundation as author.
- **Why:** The closest thing to MIT that keeps others from selling a product or service whose value
  comes substantially from this software. MIT has no patent clause, and the Commons Clause removes
  the right to sell. A licence needs a real licensor to be enforceable and to say who may
  relicense.
- **Limits:** It forbids selling, not building: a product given away free is not covered. Silence
  on patents is not an express refusal of one. It is source-available, not open source, and the
  repository says so.
- **Reversible:** For later versions, yes; copies already taken keep the terms they were taken
  under.

### Contributions take the repository's licence
- **What:** `CONTRIBUTING.md` says contributions are accepted under the repository's licence (MIT
  with the Commons Clause), citing GitHub's Terms of Service, section D.6. `SECURITY.md` names
  `main` as the supported version.
- **Why:** Contributors need to know what licence they contribute under; "inbound = outbound" is
  GitHub's default and needs no separate agreement.
- **Reversible:** Yes.

## 2026-12-04

### The Tracker application and its command line are in this repository
- **What:** `tracker/` is the Tracker application: its server (Node 24, Postgres 18), its pages
  (React), its MCP endpoint, its browser flows, its done state and its deploy files (an image,
  Docker Compose, Kubernetes). It shows four views: Overall, Current week, Scope and Engineering.
  It loads a module from a `modules/` folder when one is there; none ships here. `src/launchpad_tracker/`
  is the session command line, packaged at the root as `launchpad-tracker` (hatchling,
  `launchpad-tracker = "launchpad_tracker.cli:main"`), with its tests in `tests/`.
- **Why:** One repository for the product, its templates and the checks that hold them together:
  the done state pushes this repository's own templates into a plain install.
- **Reversible:** Yes.

### The Tracker's checks run on every pull request
- **What:** `.github/workflows/tracker.yml` runs, against a Postgres 18 service pinned by digest
  and on Node 24, the Tracker's typecheck, its pages' tests, its unit and integration tests with
  their coverage floor, its build, its browser flows, the done state of a plain install, and its
  image run through Docker Compose with a smoke test that signs in (Ed25519 and ML-DSA-65 host
  keys). No path filter, so a ruleset can require each job of every pull request. `ci.yml` also
  builds the command line as a wheel, installs it alone and runs it as `launchpad-tracker`.
  Dependabot also proposes updates for the Tracker's npm packages and base images.
- **Why:** What the README tells a stranger to run is what CI runs.
- **Reversible:** Yes.

### A template's links are relative to its folder, and `push` is given the folder
- **What:** A template names no address of its own: `template.json` has no `source`, and each
  item that names a `reference` page carries that same path as its `url`, relative to the
  template's folder. `launchpad-tracker push plan.json --base-url <the folder's address>` (or
  `TEMPLATE_BASE_URL`) reads each relative link against the folder; without one, a relative link
  is kept with the task's data but not linked. `plan.schema.json` takes an http or https address,
  or a path with no scheme that is not from the root and not a fragment alone;
  `tools/check_template.py` checks that a relative `url` names a file of the template and is the
  item's `reference`, and reports a leftover `source`. `inventory_to_tasks.py` writes relative
  links and no longer takes `--source`. This replaces "tasks link to their reference page through
  `url`, built from the template's `source`". The done state's copies of the two plans
  (`tracker/e2e/fixtures/templates/`) are the templates' own, byte for byte, and a test holds them
  so.
- **Why:** A full address named a publisher and pointed every copy, kept anywhere, back at one
  place.
- **Reversible:** Yes.

### The leak check comes with no term list
- **What:** `tools/leak_check.py` reads private terms only from salted SHA-256 hash files a user
  names (`--terms FILE`, repeatable, or `LEAK_TERMS`, paths joined by the system's path
  separator), made with `python3 tools/leak_check.py hash TERMS_FILE` and kept outside the
  repository they check. Without one, every other rule runs and the tool says that no private
  terms were given. No hash file of terms is in the repository, and a test holds that. CI and the
  pre-commit hook run the pattern rules alone, or the terms of a list a maintainer names with
  `LEAK_TERMS`. The licensor's legal name, its website's domain (only as a whole host name, not a
  subdomain) and its published security mailbox are allowed even where a word of them is on a
  list, and so are GitHub's two service mailboxes (its support and no-reply addresses at
  `github.com`), which Dependabot writes in commit trailers.
- **Why:** A salted hash hides nothing when the salt is in the same file: hashing a dictionary of
  names, company names and short strings with it finds the terms of a list of short names. A
  published hash file publishes the very names it exists to keep out.
- **Reversible:** Yes, by keeping a list as a CI secret written to a file at run time; never by
  committing one.

### A template names the Tracker it needs as `>=0.2`
- **What:** Each template's `tracker_version` is `>=0.2`, the Tracker's version in
  `tracker/package.json` (0.2.0); it was `>=1.0`, a version that does not exist yet.
- **Why:** A template must be usable with the Tracker in this repository.
- **Reversible:** Yes, when a template needs something a later Tracker adds.

### The command line's wheel is built by hash
- **What:** CI builds the wheel with `uv build --build-constraints tools/requirements-build.txt
  --require-hashes` (hatchling and what it needs, each pinned by hash) and installs it with
  `--no-deps`, since it needs no package. Remake the file with
  `uv pip compile --generate-hashes --universal`, as its header says.
- **Why:** Nothing CI runs is fetched by a name that can move.
- **Reversible:** Yes.

### A package at a version is not an email address
- **What:** The leak check's email rule needs a domain that ends in a name of letters, so a
  package at its version (`name@version`, the version in digits) in a Dependabot commit
  message is no finding; an address at a company's domain still is.
- **Why:** The rule failed the leak check of a dependency update's pull request on a package's
  version.
- **Reversible:** Yes.

## 2026-12-05

### The host's sign-in link, version 2: ML-DSA-65 and Ed25519, both required
- **What:** `HOST_PUBLIC_KEY` may be a version 2 key document (one line of JSON: an ML-DSA-65
  key and an Ed25519 key, made for it alone). Its links carry `alg: ML-DSA-65-Ed25519`: RFC
  10073's `id-MLDSA65-Ed25519-SHA512` over the JWS signing input, and they open only when both
  signatures verify. The version comes from the pinned key, never from the token, so a version 1
  link is refused under a document. `tracker/tests/fixtures/sign-in-v2-vectors.json` holds test
  vectors for other implementations. `npm run keys` still makes an Ed25519 pair by default.
- **Why:** A sign-in link that holds while either algorithm does, built from a published
  construction that Node's own crypto implements (Node 24.8 or later), with no combiner of our own.
- **Reversible:** Yes: a key that isn't a document is version 1, as before.

### The coverage tool's glob, minimatch and cross-spawn are the patched releases
- **What:** `tracker/package.json` overrides `glob` (14.0.7) and `minimatch` (11.0.10) under
  `test-exclude`, and the lockfile takes `cross-spawn` 7.1.2. No other package changes.
- **Why:** Advisories GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f,
  GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 and GHSA-qxr8-q827-836c. All three packages come only
  through `c8`, a development dependency; the image installs without them, so no running Tracker
  had them. `test-exclude`'s latest release still asks for majors with no patched version.
- **Reversible:** Yes: drop `overrides` once `test-exclude` takes patched versions itself.

## 2026-12-06

### The README's walkthrough video is a GitHub attachment, not a file in the repository
- **What:** The walkthrough at the top of the README (2:58, 1920×1080) is uploaded to GitHub as
  an attachment (a `github.com/user-attachments/assets/...` link) rather than committed.
- **Why:** GitHub plays an attachment link in a README; it does not play a video file from the
  repository there. It also keeps about 9 MB out of every clone. To replace the video, upload the
  new one in an issue or pull request on GitHub and swap the link.
- **Reversible:** Yes.

## 2026-12-08

### secret-broker moves to a repository of its own once this hardening lands
- **What:** After the hardening pull requests merge, `secret-broker/` moves to its own repository
  with its history, its own CI, Dependabot, security policy and a copy of the licence. This
  repository then points to it rather than carrying a copy, and only once the new one is public,
  so nobody loses access.
- **Why:** It is a separate product with its own Python project, its own users (anyone giving an
  agent a credential, not only people running a migration), its own security reports and its own
  releases. Nothing else in this repository calls it.
- **Reversible:** Yes, until this repository drops its copy.

### secret-broker installs from its lock, by hash, with `install.sh`
- **What:** The README's install is `sh install.sh` in `secret-broker/` (`--aws` for the `aws`
  extra). It exports the locked set from `uv.lock` with hashes (`uv export --locked`), builds the
  broker's wheel with the locked build backend (`uv build --require-hashes`), fetches and checks
  every file in a scratch environment, then makes `~/.local/share/secret-broker` afresh
  (`uv venv --clear`, which will not clear a folder that is not an environment), fills it with
  `uv pip sync --require-hashes`, adds the wheel with `--no-deps`, runs `uv pip check` and links
  the command into `~/.local/bin`. `uv tool install ./secret-broker` is no longer documented. No
  exported requirements file is committed: the script exports from the lock each time. CI runs the
  script as the README says on Linux (Python 3.12 and 3.14) and macOS (3.14), runs the installed
  command (`--help`, `--version`, `policy init`, `policy add`, `policy check`, `list`), installs
  again with `--aws`, and runs it from copies of the folder with one hash changed in `uv.lock`
  (idna, hatchling, pathspec), each of which must stop on that hash and link nothing.
- **Why:** The broker runs beside credentials, so what it loads should be what was locked. With uv
  0.13.9, `uv tool install ./secret-broker` ignores `uv.lock`: it installed cryptography 51.0.1,
  uvicorn 0.56.0 and idna 3.21 where the lock has 51.0.0, 0.55.0 and 3.20. It checks no hash of a
  runtime package either: a wrong hash passed through `--constraints`, `--with-requirements` and
  `UV_REQUIRE_HASHES` alike, with uv's cache and without. `uv pip sync --require-hashes` (also
  with the file already in uv's cache), `uv sync --locked` and `uv build --require-hashes` each
  refused a wrong hash.
  A committed export would go stale with every Dependabot update of `uv.lock` and fail CI until
  someone remade it; exporting at install time keeps `uv.lock` the one list.
- **Reversible:** Yes.

### secret-broker's build backend is locked in its `uv.lock`
- **What:** A `build` dependency group in `secret-broker/pyproject.toml` asks for what
  `[build-system]` asks for (`hatchling>=1.33.0`; a test holds the two equal), so `uv.lock` pins
  hatchling and what it needs by hash. `install.sh` and CI export that group and build the wheel and
  sdist with it as `--build-constraints ... --require-hashes`. For the broker this closes the
  2026-12-03 entry's "the build backend is fetched at build time and is not pinned by hash"; the
  root's command line keeps `tools/requirements-build.txt`.
- **Why:** One lock, kept current by Dependabot, rather than a second hashed file that nothing
  updates; and the broker needs nothing from outside its folder.
- **Reversible:** Yes.

### Dependabot waits 7 days before proposing any new release
- **What:** `cooldown: default-days: 7` on every entry of `.github/dependabot.yml`: GitHub Actions,
  both `uv` entries (the root and `/secret-broker`), the Tracker's `npm` packages, its `docker`
  base images and the `docker-compose` pins. Security updates are not delayed. Every one of these
  ecosystems supports `default-days` (verified 2026-12-08,
  https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference).
  First set for actions and the broker alone; widened the same day to the rest.
- **Why:** A malicious release of a package or an action is often found and withdrawn within days.
  Waiting keeps it out of the broker, which runs beside credentials, out of the Tracker, which
  holds people's sessions and agents' keys, and out of CI.
- **Reversible:** Yes.

### CI fails on an action not pinned by commit SHA
- **What:** The `secret-broker` job fails if any `uses:` in any workflow is not pinned to a full
  40-character commit SHA. The job also runs on macOS (Python 3.14), as
  `secret-broker (Python 3.14, macOS)`; the Linux runs keep their names, which the ruleset
  requires, and the macOS run is not a required check.
- **Why:** CONTRIBUTING.md asks for SHA pins; a check keeps them. Most people run the broker on a
  laptop, often a Mac.
- **Reversible:** Yes.

### The Tracker is documented and run local-first
- **What:** The Tracker's default path is your own machine: `tracker/README.md` opens with "On your
  own machine" (two commands from a fresh clone), then "Using it" (the command line and a template's
  plan, Claude Code, agents, people and roles, bringing a plan in), then "On a server, for other
  people" (the settings, a cluster or one machine behind TLS, the host app's sign-in link, the
  `client` role, `TRACKER_LINKS`, Engineering), then "Working on it". The root README's step 6 runs
  that Tracker. "Customer" is gone from the docs and deploy comments: a Tracker is for a project, a
  team, or the people you run it for. No feature is removed. The server section says the licence
  doesn't allow selling hosting of it.
- **Why:** The repository's front door was local (clone, give your agent a prompt, run a tool), but
  the Tracker read as a hosted, per-customer service: a stranger had no way to run one but an
  operator's guide.
- **Reversible:** Yes.

### A Tracker on your own machine is the root's `compose.yml`
- **What:** `compose.yml` at the repository's root (project `launchpad-tracker`) builds the image
  from `tracker/` and runs it beside its own Postgres: `docker compose up -d --build --wait`, from
  the root or any folder under it. `APP_URL` is `http://localhost:${TRACKER_PORT:-3000}`, the port
  bound to 127.0.0.1 alone; no host app, Google, mail or Slack. Postgres listens on no TCP port
  (`listen_addresses=`): the app reaches it over a Unix socket in a volume only the two mount, with
  `trust` auth, so there is no database password to make or keep. The data is in the
  `tracker-data` volume (`docker compose down` keeps it; `down -v` deletes it). `deploy/compose.yml`
  stays the one machine behind a TLS proxy, for other people.
- **Why:** The fewest commands a stranger can run, and that CI runs as written. A root file is found
  by `docker compose` without `-f` from anywhere in the clone. With no port there is nothing for a
  password to protect, and nothing to generate or lose.
- **Reversible:** Yes.

### `LOCAL_ONLY=yes`: unattended keys over plain HTTP on a Tracker this machine alone reaches
- **What:** A new setting, `LOCAL_ONLY` (`yes` or `no`, `no` by default). With `yes`, a session's,
  an agent's and the collector's keys are taken over plain HTTP from a call whose `Host` names this
  machine (`localhost`, `127.0.0.1` or `[::1]`, any port or none, parsed as an address so
  `[0:0:0:0:0:0:0:1]` is `[::1]` and `localhost.example.com` is not `localhost`); a call naming any
  other address is the kind's own `403`, its words adding that this Tracker is for its own machine
  alone and that the call named another address, as one from across the network does. Over https
  (a proxy saying so) and from loopback nothing changes. The setting is refused unless `APP_URL` is
  `http:` on one of those three names. `compose.yml` sets it, and `/api/me` says `localOnly`, so
  Agents says a program connects from this machine instead of "over https".
- **Why:** Those keys are taken over https alone, with calls from the Tracker's own loopback let
  through. In a container, a call from the machine's own browser or command line arrives from the
  container network's gateway, not loopback, so `launchpad-tracker push` and every agent were
  refused by a Tracker that no other machine can reach. The port binding alone can't be trusted:
  run with `-p 3000:3000`, or from source on all interfaces, a Tracker would take keys in the clear
  from across the network with no sign anything was wrong. A caller across the network names the
  machine's address or name, so the `Host` check fails closed: a setup that works over the network
  stops working, saying why. It is a guard against a mistake, not an attacker, who can write any
  `Host`; one who can read the traffic has the key already. Tying it to a local `APP_URL` keeps a
  server's Tracker from turning it on by mistake.
- **Reversible:** Yes.

### The first admin's password is made and shown once
- **What:** `scripts/set-password.js` with nothing on stdin makes a password (`makePassword`, four
  groups of five, as People makes one), keeps only its hash and prints it this once; given a
  password or a hash on stdin it does as before. The local quickstart's first admin gets one this
  way and changes it under Password. There is no default password anywhere.
- **Why:** A password typed at a terminal is echoed and kept in the shell's history; a fixed
  default is a known password. `scripts/session-key.js` already makes its key the same way.
- **Reversible:** Yes.

### A template's plan pushed to a local Tracker is left unlinked unless given a web address
- **What:** The local quickstart pushes `templates/pqc-migration/plan.json` without `--base-url`.
  A folder on your machine has no address the pages could open (`plan.schema.json` and `push` take
  an http or https address), so `push` leaves the links out, says which, and keeps each page's
  path with its task; the task's panel shows that path as text where the link would be
  (`web/src/lib/tracker.ts`, `pageOf`: the queue item's `reference`, else a `url` written relative
  to the folder; never a link). The docs say how to link them: push again with the address where the folder
  can be read, such as `https://github.com/<owner>/<repo>/blob/main/templates/pqc-migration/` on
  the git host it was cloned from. No address of the publisher's is written in.
- **Why:** The honest answer for a local copy, and the same rule as "A template's links are relative
  to its folder" (2026-12-04): no copy is pointed back at one place.
- **Reversible:** Yes.

### CI runs the local quickstart as the README writes it
- **What:** `.github/workflows/tracker.yml` has a job, "Tracker on your own machine, as the README
  runs it": from the root, `docker compose up -d --build --wait`, the first admin made with
  `set-password.js` and signing in with the password it printed, a session's key from
  `session-key.js`, the command line installed with `uv tool install .` (its build backend by
  hash), `push` of the post-quantum plan unlinked and then with the folder's address, every goal and
  task checked once each and linked, the smoke test (`npm run smoke -- http://localhost:3000`), then
  `docker compose down` and up again with the admin and the plan still there, the session's key
  refused at a `Host` that isn't this machine's, and `down -v` at the end.
- **Why:** What the README tells a stranger to run is what CI runs (2026-12-04).
- **Reversible:** Yes.

### The smoke test passes on a Tracker with no host app
- **What:** `scripts/smoke.js` says who signs people in: the host app (its name and address, both),
  or, with none, the Tracker's own page (a password at least, and Google or an emailed link where
  set). `--sign-in` on a Tracker with no host app fails saying there is no host's link to sign in
  with. `tests/integration/smoke.test.js` runs it against both kinds, and CI runs it on the local
  Tracker.
- **Why:** It failed on any Tracker people sign in to on its own page, the local one included.
- **Reversible:** Yes.

### Dependabot watches the images the compose files pin
- **What:** A `docker-compose` entry in `.github/dependabot.yml` covers the root's `compose.yml`
  and `tracker/deploy/` (the Postgres image each pins by digest), beside the `docker` entry for the
  Tracker's Dockerfile.
- **Why:** The `docker` entry reads Dockerfiles; the compose files' pins went unwatched.
- **Reversible:** Yes.

### secret-broker: the audit log is a hash chain, its end anchored in the keychain
- **What:** Each audit line carries `seq` and `prev`, the SHA-256 of the line before it (of
  nothing, for the first). The latest seq and line hash are kept in the keychain, under the
  policy's `keychain_service`, in an entry whose name starts `__secret_broker` (reserved) and
  depends on the log's path. `secret-broker audit verify` checks every link and the anchor and
  exits 1 on a broken link, a cut-off end or a changed last line. A writer that finds the anchor
  ahead of the file continues the chain from the anchor, so the next call never hides a cut.
  `serve --audit-anchor none` (and `audit verify --anchor none`) is for hosts without a keychain.
  A failing anchor never fails a call: the broker warns once on stderr, and the next line that
  can move it records how many lines it missed (`unanchored`).
- **Why:** A plain chain shows an edit in the middle, not lines cut off the end; the anchor needs
  a second place an edit of the file alone does not reach. A keyed chain (HMAC) would hide no
  more from someone who can read the keychain, and would stop anyone verifying a shipped copy
  without the key. The limit is stated in the threat model (limit 11): whatever runs as the
  broker's account can rewrite both.
- **Reversible:** Yes.

### secret-broker: one chain for every broker process, by a lock file; rotation deletes nothing
- **What:** Every append takes an exclusive `flock` on `audit.log.lock` (waiting up to 10
  seconds), reads the end of the chain, appends one line and moves the anchor; `audit verify`
  takes a shared lock, so the anchor matches the files it reads. At 10 MiB the file is renamed
  `audit.log.N` (N one more than the highest), never deleted, and the chain runs on in a new file.
  Lines appended after a partial line start on a new line. Windows uses `msvcrt.locking` (tested in
  CI on Windows since a later entry of this day).
- **Why:** Over stdio there is one broker process per client session, all writing one file. One
  chain keeps `verify` simple and the order of lines true; per-process chains would need merging.
  `flock` locks belong to an open file, so threads exclude each other like processes do.
  Deleting old files is left to a person, because a deletion by the broker would look the same as
  one by someone hiding lines.
- **Reversible:** Yes.

### secret-broker: audit lines from before the chain are kept and reported, not checked
- **What:** Lines without `seq` (from earlier versions) stay where they are. The first chained
  line links to the last of them, and `verify` reports how many there are as not checked.
- **Why:** They were never tamper-evident, and rewriting them would change the record. Linking to
  the last one keeps a cut at that point visible.
- **Reversible:** Yes.

### secret-broker: a call whose audit line cannot be written is an error, and the broker stops
- **What:** If an audit line cannot be written (an `OSError` or a lock that does not come), the
  call's error says so in the broker's words; for a call that went through it says that, and to
  not repeat it. The line is kept in memory (up to 1000; further ones are counted), and every
  later call first writes the kept lines: while it cannot, the call is refused before anything is
  read or sent (`audit-unavailable`, kept too). Kept lines keep their own times.
- **Why:** The review of 2026-12-08 (R10) found a raw `OSError` reaching the MCP SDK after the
  request was sent, and later calls going ahead with no record. Failing closed keeps the log
  complete; a broker whose log cannot be written should not be sending credentials.
- **Reversible:** Yes.

### secret-broker: every audit field goes through the call's redactor
- **What:** The broker passes each audit line's fields (host, method, secret names, reason,
  caller) through the redactor that checks the call's answer before writing them.
- **Why:** Defence in depth for the review's R3: a redirect to `https://<value>.evil.example.test/`
  under a wildcard host put the value, lowercased, in the line's `host`. The source is fixed
  separately; the log is shipped to log services on the promise that it never holds a value.
- **Reversible:** Yes.

### secret-broker: one token per HTTP caller, each limited to the secrets it lists
- **What:** `token new --name NAME (--secrets A,B | --all-secrets)` (one of the two is required),
  `token list` (names, secrets, created, last used from the audit log; never a token) and
  `token revoke NAME`. `http-tokens.json` (mode 0600) holds each caller's SHA-256, secrets
  (`"*"` for all) and creation time; a presented token is compared with every hash in constant
  time. A caller's request that uses another secret, in a placeholder, `sign` or
  `generate_secret`, is refused before a value is read or anything is sent, with the same words
  as a secret that does not exist (the audit reason tells them apart: `caller-not-allowed`);
  `list_secrets` shows it only its secrets. The caller reaches the broker through a context
  variable the MCP SDK carries from the HTTP request to the tool call; over HTTP a call with no
  caller is refused (`no-caller`). Every audit line names its caller: `stdio`, `cli` (token
  commands) or the token's name; both are reserved. Names not yet in the policy are allowed, with
  a note.
- **Why:** The HTTP transport's one token gave every caller the policy's full authority (limit 10,
  and `docs/hosting.md`'s next step). Requiring `--secrets` or `--all-secrets` makes the broad
  token a stated choice, while still letting one person's broker serve everything. Limits stay
  with the tokens, not in the policy: the policy says where a secret may go, the token file says
  who may use it.
- **Reversible:** Yes.

### secret-broker: the token file is read again when it changes
- **What:** The HTTP transport looks at the token file's identity, size and time on each request
  and reads it again when they change; a file it cannot read refuses every caller.
- **Why:** `token revoke` and `token new` take effect at the next request without a restart. The
  review's R15 found a replaced token still accepted until a restart.
- **Reversible:** Yes.

### secret-broker: the one token of earlier versions becomes the caller `default`
- **What:** When `http-token.sha256` exists and `http-tokens.json` does not, the next
  `serve --http` or `token` command moves the hash into `http-tokens.json` as the caller
  `default` with every secret, removes the old file and says so on stderr.
- **Why:** Existing setups keep working with the authority they had, and the change is visible in
  `token list` and in every audit line (`default`). Refusing to start would break running setups
  for no gain in safety. This replaces the 2026-12-03 entry "one bearer token for the HTTP
  transport".
- **Reversible:** Yes: the hash can be written back to `http-token.sha256` by hand.

### secret-broker: the tests never touch the real keychain
- **What:** Every test runs with a keyring in memory (an autouse fixture), and every broker the
  tests start in another process uses `tests/file_keyring.py`, a keyring in a file in the test's
  folder, through `PYTHON_KEYRING_BACKEND`.
- **Why:** The audit anchor writes to the keychain on every call; without this, a test run on a
  laptop would write entries into the person's own keychain.
- **Reversible:** Yes.

### secret-broker: a secret's `paths` are matched by segment, and ambiguous paths are refused
- **What:** A secret may list `paths`: `/v1/items` (exact, one trailing `/` ignored), `*` for one
  segment, a last `**` for any number (none included). No `paths` means any path, as before. A
  request path is decoded only where that is safe (escapes of unreserved characters, `%69` is `i`;
  other escapes upper-cased), matched case-sensitively, and sent in that normal form. Refused
  outright, with reason code `path`: dot segments (also when escaped or folded: `%2e`, fullwidth
  `．`, `‥`), empty segments (`//`), raw or escaped `\` and `;`, escaped `/`, `%`, control
  characters, invalid or overlong UTF-8, and characters whose NFKC form holds `/`, `\` or `;`. A
  path outside the list is `path-not-allowed`. Every redirect hop's path is checked the same way.
  Reasons never repeat the path.
- **Why:** The review asked for an allow-list that a server cannot read as a different path. No
  one normalisation matches every server (Tomcat reads `;`, IIS reads `\`, some proxies decode
  twice), so the broker refuses what servers disagree on instead of choosing one reading. Matching
  with case loses nothing: a request is allowed only when it spells an allowed path.
- **Reversible:** Yes; loosening a refused form later is safe, tightening breaks callers.

### secret-broker: the broker serves only a policy a person approved
- **What:** `serve`, `set` and `delete` refuse a policy whose data (comments and layout aside)
  differs from the last approved one, with an exact message naming `secret-broker policy approve`.
  The approval is the policy's SHA-256 in the OS keychain, or sealed in the encrypted file when the
  policy's default store is `file`; a copy, `policy.approved.json`, is used only to show changes and
  only while its hash matches. `policy approve` lists what changed (secrets; their hosts, methods,
  paths, placements, confirm and the rest; globals; the store) and asks for a 4-digit code it
  prints; it runs only when standard input and output are terminals. `policy init`, `add` and
  `remove` at a terminal approve their own change when the policy was approved before it. A
  policy written before this change loads as it did and is refused until approved once. The
  approval covers the data as it reads back from the file, not the data the command meant to
  write (an empty `secrets` table is not written).
- **Why:** An edit of the policy file (a file-writing tool, a prompt injection) could otherwise
  widen it unseen. A person is "someone at a terminal who types a code": the strongest check
  available without a second account or device. The threat model says it stops silent edits, not
  an agent with a shell on the same account.
- **Reversible:** Yes.

### secret-broker: confirmation by the person, through MCP elicitation
- **What:** A secret's `confirm` is `never` (default), `writes` (an `http_request` with POST, PUT,
  PATCH or DELETE, any `sign`, any `generate_secret`) or `always`. Before such a call the broker
  asks through the MCP client: tool, method, URL, which secret goes where, and the agent's body or
  message (unprintable characters escaped, cut at 300 characters), never a value. Only a strict
  boolean `allow: true` lets the call through. A decline, cancel, timeout, invalid answer, failed
  request or a client without form elicitation refuses with an audit line (`confirm-declined`,
  `-cancelled`, `-timeout`, `-invalid`, `-failed`, `-unsupported`). Before protocol 2026-07-28 the
  broker sends `elicitation/create` during the call and waits `confirm_timeout_seconds` (new
  global key, default 120, 1 to 1800); from 2026-07-28 the call returns an `InputRequiredResult`
  whose state the SDK seals (AES-GCM, a key for this process, time to live of the timeout plus 300
  seconds) and binds to the call, and the broker adds the time asked and a one-time number
  (`confirm-reused` on a second use). The broker itself refuses an unconfirmed call
  (`confirm-required`) or an answer for another call (`confirm-mismatch`), whatever calls it. A
  confirmed request does not follow redirects. `policy add` sets `confirm = "writes"` when it gives
  a secret a write method and no `confirm` is set, and says so.
- **Why:** Limit 4 recommended a person approving writes in the harness; this puts the question
  where the broker can enforce the answer. `never` stays the default so existing policies behave
  as before. A redirect would send the secret where the person did not look. Checked against MCP
  SDK 2.3.0 and Claude Code 2.1.339 (which speaks both forms and shows a dialog; its `Elicitation`
  hooks can answer by themselves, which the threat model says).
- **Reversible:** Yes.

### secret-broker: request headers are allow-listed; ranges and method overrides are never sent
- **What:** A request may send only: a default set (`Accept`, `Accept-Language`, `Cache-Control`,
  `Content-Language`, `Content-Type`, `Idempotency-Key`, `If-Match`, `If-None-Match`,
  `If-Modified-Since`, `If-Unmodified-Since`, `Prefer`, `User-Agent`, `X-Request-Id`), the headers
  any secret is placed in, and the new global key `request_headers`. `Range`, `If-Range`,
  `X-HTTP-Method-Override`, `X-HTTP-Method` and `X-Method-Override` are never sent and cannot be
  added or used as a placement. A request that uses a secret may not name `_method` in a query
  parameter name or anywhere in its body, whatever the content type (code `method-override`); a
  request without a secret may. No per-secret header key: a header a secret needs is its placement.
- **Why:** The review found that forwarding any other header let `Range` read a stored value back
  in pieces redaction cannot match (R1) and let overrides run a method `methods` forbids (R2). An
  allow-list closes the class rather than the two cases. `If-Range` only matters with `Range`, and
  overrides change what `methods` checks, so no policy may allow them. Frameworks read `_method`
  from form, JSON and query alike, and some ignore the content type, so the body check is textual;
  without a secret the policy bounds no method, so nothing is gained by refusing it there.
- **Reversible:** Yes; adding a header to the default set later is safe.

### secret-broker: a wildcard over a public suffix is refused, by a short rule
- **What:** A `*.` host in `hosts`, `allowed_hosts` or `allow_private` is refused when what
  follows is a single label (`*.com`), a two-letter country code under a common shared second
  level (`*.co.uk`, `*.com.au`, `*.gov.uk`), or at or under a short list of shared hosting domains
  (`github.io`, `amazonaws.com`, `pages.dev`, `vercel.app`, `herokuapp.com` and others).
- **Why:** The full Public Suffix List would add a runtime dependency or a vendored file that
  changes monthly; the short rule covers the cases that matter. Limit 8 says a shared domain not
  on the list is still accepted.
- **Reversible:** Yes.

### secret-broker: policy names end at `\Z`, and `dump` writes only what reads back
- **What:** The name, host, header, query and rate patterns end in `\Z`, not `$`. `dump` escapes
  DEL and then checks its own text: it must be UTF-8, load as TOML and parse to the same policy,
  or `dump` raises.
- **Why:** Review R9 and R9b: `$` matched before a final newline, and JSON leaves DEL unescaped,
  which TOML forbids, so `policy add` could write a policy the broker could not start with.
- **Reversible:** Yes.

### secret-broker: a confirmation names its caller, and is bound to it
- **What:** Since HTTP callers have their own tokens, the question the person sees starts with
  `Caller: <name>` (`stdio` for the stdio session), and the caller is part of the question's
  digest. An answer given for one caller's call never lets another caller's identical call
  through. A caller is never asked about a secret its token may not use: that call is refused
  first (`caller-not-allowed`). The policy approval record keeps its own reserved name,
  `__secret_broker_policy_approval__.<16 hex of the policy path>`, apart from the audit anchor's.
- **Why:** The SDK binds the 2026-07-28 request state to the tool and its arguments but not to the
  bearer-token caller (the broker's HTTP check sits outside the SDK's own auth), so without the
  caller in the digest a second caller holding the first one's state and an allow could make the
  call. A test shows that: it fails with the caller left out.
- **Reversible:** Yes.

### secret-broker: an answer that holds a value the call did not send is withheld whole
- **What:** Review of 2026-12-08, R5. Redaction no longer works as a bulk guessing oracle. An
  `http_request` answer, a `tls_info` answer or an error message that holds a stored value the
  call did not send is withheld whole (status and TLS kept; headers, body and redirects dropped;
  a note names the secret, or "another stored value" to a caller not allowed to use it). Each
  such answer takes one call from that secret's rate limit, and past the limit the call is
  refused. A stored value shorter than 8 characters, which used to be redacted like the rest,
  now stops every call until it is replaced or removed from the policy. Once values are loaded,
  the broker's own messages no longer repeat the caller's text (a header line-break refusal no
  longer names the header), and `tls_info` returns the caller's host as given rather than run
  through redaction. A value the call sent is still redacted in place, as before.
- **Why:** An echo of 10,000 guesses came back with the right one replaced, so one call tested
  them all, and short values made that practical. Withholding gives one yes or no per call and
  never a position. Fully closing it would need no echo at all: one call can still carry many
  guesses and a "no" is free, so threat model limit 7 says what is left. A rate limit for calls
  that send no secret would be a policy key, which this change does not add.
- **Reversible:** Yes. Withholding changes what callers see for answers that held an unsent
  value; going back would reopen the oracle.

### secret-broker: redaction tries each spelling per character, in one tree-shaped pattern
- **What:** Review of 2026-12-08, R6. For JSON, HTML and URL encodings, redaction now tries each
  way to write each distinct punctuation character (as it is, or escaped as that encoder may),
  every combination up to 64 per encoding for values up to 256 characters, and the common
  encoders' choices past that. This covers ASP.NET Core's `+`, Go and Java's `&#34;`,
  JavaScript's `encodeURIComponent` and Java's `URLEncoder`. The forms are compiled into one
  pattern shaped as a prefix tree. `Redactor` gained `matched` (the names it replaced) and
  `names_in` (the names a text holds, without replacing).
- **Why:** Each encoder writes every occurrence of a character the same way but encoders differ,
  so listing a few whole-value styles missed real backends. The tree keeps scans fast: a 64 KiB
  answer against 10 secrets takes about 0.5 ms, against 4 ms before. Building the redactor, once
  per call, takes about 5 ms against 3 ms before (55 ms against 32 ms for 24 secrets with a long
  PEM key), measured on a laptop with Python's pattern cache cleared.
- **Reversible:** Yes.

### secret-broker: a redirect that holds a stored value is not followed, and each hop counts
- **What:** Review of 2026-12-08, R3, R3b and R4. Before a redirect is resolved, the broker
  refuses one whose `Location`, whole URL or lower-cased host holds a stored value in any form
  redaction knows, or whose host is not a plain host name or address. The next hop's host goes
  into the audit line only after that check. Each hop that sends a secret again (every header
  secret; a body secret only when the body is kept) takes one call from its rate limit; past the
  limit the redirect is not followed.
- **Why:** A wildcard host let a backend put a value in a redirect's host, which was resolved
  (sent to DNS) and logged before anything checked it, and a chain of redirects sent a secret
  many times for one counted call. The audit log's own redaction stays as defence in depth.
- **Reversible:** Yes.

### secret-broker: stored values are read afresh for each call, never cached
- **What:** Every call that checks answers (`http_request`, `tls_info`) reads every value the
  policy names from its store, as before; nothing is cached between calls. A value that cannot
  be read still stops the call.
- **Why:** A cache would keep values in memory for longer (limit 3) and would miss a rotation;
  failing closed on an unreadable value keeps "every answer is checked for every value" true. The
  cost is one Secrets Manager read per AWS secret per call, which the README states.
- **Reversible:** Yes: a short-lived cache could be added if AWS reads become too slow.

### secret-broker: metadata and credential service addresses, checked against each cloud's docs
- **What:** Review of 2026-12-08, R13 and R12. Besides the addresses already listed, the EKS Pod
  Identity Agent (IPv4 and IPv6), Compute Engine's IPv6 metadata address, OCI's IPv6 metadata
  address and Azure's WireServer must be named exactly in `allow_private`. Each address is
  checked against its cloud's documentation on 2026-12-08, with the link in `net.py`. IPv4
  inside an IPv4-translated IPv6 address (SIIT, `::ffff:0:a.b.c.d`) is checked as that IPv4
  address. Tencent Cloud's documentation names only a host name, so no address was added for it.
- **Why:** These services hand out credentials to whatever runs on the machine; a broad
  `allow_private` network should never reach them by accident.
- **Reversible:** Yes.

### secret-broker: a base64 signing key may use either alphabet, never both
- **What:** Review of 2026-12-08, R8 and R8b. A `key_encoding = "base64"` key may be standard or
  URL-safe base64, padded or not, and wrapped over lines; one that mixes the alphabets or holds
  any other character is refused. A `base64url` message must be valid base64url.
- **Why:** The decoder dropped characters outside the standard alphabet without a word, so a
  URL-safe key signed with the wrong bytes. Accepting both alphabets explicitly is what people
  expect; dropping characters silently is never right.
- **Reversible:** Yes.

### secret-broker: smaller fixes from the review of 2026-12-08
- **What:** R7: the TLS probe reads a ServerHello field by field and reports a short or odd one
  as a probe error; `tls_info` describes any probe failure in its own words. R11: names the
  policy does not hold no longer get a row in the usage table. Bodies that start with a zlib
  stream, an lz4 frame or a framed snappy stream are withheld as compressed. An IPv6 address is
  sent in brackets in the Host header.
- **Why:** Each was found by the review; each has a test in `tests/test_review_findings.py`.
- **Reversible:** Yes.

### secret-broker has no user interface of its own
- **What:** No web or desktop UI. The moments a person acts are: values entered with
  `secret-broker set` (hidden prompt); approvals shown by the MCP client through elicitation (a
  secret's `confirm`); what happened, with `secret-broker audit show` and `secret-broker doctor`.
- **Why:** A local page that can set values or change the policy is new attack surface, reachable
  from web pages in the person's browser and from the agent's own account. The client's dialog is
  where the person already is, and the model can't answer it.
- **Reversible:** Yes. A read-only status view can be added later if people need one.

### secret-broker says first that an agent on its own OS account can take every value
- **What:** The threat model opens with it, after the promise, and the README says it in bold
  under the status: the broker keeps values from the model only while the agent cannot run code as
  the broker's OS account. On the same account it stops accidental disclosure only. Every claim is
  one checked on macOS with throwaway values, and the table says how. Against an agent with a
  shell, the answer is another OS account (separated mode), a container or another host; harness
  rules only make it harder.
- **Why:** In the usual setup the agent's shell tool runs as the person, and the review of
  2026-12-08 read the keychain with no prompt, rewrote the policy and swapped a value that way.
  The old trust table put "the OS account" among the trusted without saying the agent is on it.
- **Reversible:** Yes, as documentation.

### secret-broker hardens its process at start, and refuses to start if a step fails
- **What:** `serve` and `set`, the commands that hold values, set the core-dump limit to 0 (soft
  and hard), and on Linux make the process not dumpable (`PR_SET_DUMPABLE` 0), on macOS refuse
  debuggers (`PT_DENY_ATTACH`). A step the system has that fails stops the command (exit 2); a
  step the system lacks (Windows) is skipped with a warning. Other commands are left alone.
- **Why:** Fail closed: a broker that quietly runs without the protection a person was told it
  has is worse than one that says so. `list`, `policy` and `doctor` hold no value, and a
  debugger on them is harmless.
- **Reversible:** Yes: one function, `hardening.apply_or_exit`.

### secret-broker's separated mode: a root-owned install, one launcher, one sudo rule
- **What:** `docs/separated-mode.md`: the broker runs as an account of its own from
  `/opt/secret-broker` (installed by `install.sh` as root, on a Python and a uv only root can
  change), through `/opt/secret-broker/launch`, which starts it with `env -i`, three fixed
  variables, `/` as its folder and Python `-I`. The agent's account, not an administrator's, gets
  one sudoers rule for exactly `launch serve --audit-anchor none`, or an HTTP token. Values go
  in the file store with a passphrase file, and the audit log is not anchored, on Linux and
  macOS alike: the broker's account has no keychain (no login session for the Secret Service, no
  login keychain on macOS). The anchor guards against a rewrite by whoever can write the log; the
  agent's account cannot even read it, and the broker's account and root, who could cut its end
  unseen, are trusted. The policy's approval is sealed in that encrypted file too; a person
  approves a change with `sudo -u secret-broker /opt/secret-broker/launch policy approve` in a
  terminal. The CI job `secret-broker separated mode` does all of this on Ubuntu (approving
  through a pseudo-terminal) and checks every way in from the agent's account. macOS steps are
  written out but not run in CI.
- **Why:** It is the one setup on a single machine where the agent's shell cannot reach the
  values. The launcher fixes the environment because what `sudo` keeps varies (and a broker that
  took the caller's `HOME` would read the caller's policy). An agent on an administrator's account
  can wait for that password, so it must not be one.
- **Reversible:** Yes.

### `secret-broker doctor` reads no value and runs no sudo
- **What:** It says `same account`, `separated` or another account's directory open to this one,
  and lists what the account it runs as could do: read values (per store), change the policy, the
  token, the log, the broker's code (the environment, the Python, the command, and each link's
  real file), or replace a folder above any of them. It checks the HTTP tokens file, the audit
  log, its lock and its rotations, and, when the directory is this account's, reads the audit
  anchor and, for a policy kept with the keychain, the approval record from the keychain (hashes,
  not values). It says that on the same account an agent can approve a policy too (a terminal
  can be faked) and, for secrets with `confirm`, answer the dialog (Claude Code's `Elicitation`
  hooks). It shows owners and modes, opens no file but the policy, and points to `sudo -l` rather
  than running it. `--strict` exits 1 on any finding. A link's own mode and uv's `.lock`
  (writable by everyone on purpose, never run) do not count.
  It does not look for values shorter than 8 characters: that needs the values, and the broker
  itself refuses every call once one is stored (`short-value`).
- **Why:** People need to see which setup they have without handing a tool their values or their
  password. It found the CI runner's world-writable `/opt` on its first run.
- **Reversible:** Yes.

### secret-broker picks its keychain backend itself, but still follows `PYTHON_KEYRING_BACKEND`
- **What:** At start, the command line sets the `keyring` backend for the whole process, for the
  stores and the audit log's anchor alike: this system's keychain (macOS Keychain, Windows
  Credential Locker, Secret Service). It never lets keyring choose, so a `keyringrc.cfg` (and the
  folder of code its `keyring-path` names) is never read, and `KEYRING_PROPERTY_*` and
  `KEYCHAIN_PATH` are ignored. `PYTHON_KEYRING_BACKEND` is still followed. `doctor` notes the
  variable and the file when present.
- **Why:** The file is a way to run code in every broker started afterwards from outside its
  environment, and nothing needs it. The variable is the tests' way to a keyring in a file
  (`tests/file_keyring.py`, so a test run never writes to the person's keychain), and it gives
  nobody more than they have: whoever sets the broker's environment can run code in it anyway
  (`PYTHONPATH`). The separated-mode launcher passes the broker none of the caller's environment.
- **Reversible:** Yes.

### secret-broker's umask is set on every way it starts, and HTTP accepts the certificate's names
- **What:** `os.umask(0o077)` moves to the start of `main()`, so the console script and
  `python -m secret_broker` both get it (it only ran under `if __name__ == "__main__"` before). Off
  loopback with TLS, the default `--allowed-host` list is the certificate's names and addresses
  (no wildcards), plus the listen address if it is a specific one, each with the port; the broker
  refuses to start if there are none.
- **Why:** Files the broker made were 0644 under the usual umask. The old default,
  `0.0.0.0:8765`, matched no real `Host` header, so every client got 421.
- **Reversible:** Yes.

### Harness deny rules and a sandbox are documented as defence in depth, not a boundary
- **What:** The README gives Claude Code deny rules (reading or editing the broker's files and
  install, and editing Claude Code's settings and MCP files, where an `Elicitation` hook could
  answer a confirmation; `secret-broker set|delete|policy|token`; `security
  find-generic-password` and `dump-keychain`) and sandbox settings (no reading the broker's
  directory or the keychains), checked with `claude doctor` of 2.1.339, and says plainly what
  they do not stop.
- **Why:** They cut off the easy and accidental ways in, which is most of what happens. But a
  rule matches what is typed, not what runs, so calling them a boundary would mislead.
- **Reversible:** Yes.

### secret-broker: calls that send no secret have a rate limit, `no_secret_rate_limit`
- **What:** The review's R5, what was left. A new global key, `no_secret_rate_limit` (default
  `60/minute` when absent, any rate the per-secret `rate_limit` takes, `0/minute` included). Each
  `http_request` without a placeholder and each `tls_info` takes one call from it before anything
  is resolved, read or sent; past it the call is refused with the existing reason `rate-limit`.
  It is counted per broker process and, within one, per caller: each HTTP caller and the stdio
  session have their own count. Redirect hops do not count: only the last answer comes back.
  `list_secrets` says the limit. `policy approve` lists a change of it.
- **Why:** An answer that held an unsent value was withheld and charged to that secret, but a
  "no" cost nothing, so an agent could test one list of guesses per call for as long as it liked.
  Per caller, so one caller cannot use up another's calls, and the count goes with the token that
  made the call. The default leaves room for a status check or a scan of the policy's hosts with
  `tls_info`. An absent key reads as the default and is not written by `policy init` or `add`, so
  a policy approved before it existed reads as the same data and stays approved (approval hashes
  the file's data, not the parsed policy). Limit 7 says what is left: one call still carries many
  guesses.
- **Reversible:** Yes.

### secret-broker: a secret the caller may not use is redacted as `[REDACTED]`, without its name
- **What:** The redactor takes a set of names to mark without a name, in every form it finds. The
  broker builds each call's redactor with the secrets the caller may not use in that set. A
  stored value of such a secret that cannot be read, or is too short, is refused as "another
  stored value", not by name. The audit line, which goes through the same redactor, marks it the
  same way; its `secrets` field still names it.
- **Why:** List and refusals already hide another caller's secrets, and withheld answers say
  "another stored value"; a marker or a refusal naming one told the caller it exists. An answer
  that holds an unsent value is withheld before any marker shows, so the marker is defence in
  depth; the two refusals were a real way to learn a name, and a test over HTTP shows both.
- **Reversible:** Yes.

### secret-broker: every question put to the person is in the audit log, answered or not
- **What:** Just before a question goes to the client, in both ways of asking, the broker writes
  a line with outcome `asked` (a new outcome, also for `audit show --outcome`) and reason
  `confirm-asked` (a new code), naming the caller, tool, secrets, host and method. The call's own
  line follows its answer, as before. If the line cannot be written, the question is not asked,
  nothing is sent, and the broker stops sending until the log can be written. A call cancelled,
  or whose client goes away, while its question is open is refused and logged as
  `confirm-cancelled`, the same code as a person closing the question.
- **Why:** With the 2026-07-28 protocol the question goes back with the call's result, and a
  client that never calls again left no line; the broker has no later moment to write one, so it
  writes when it asks. Writing the same line before a question asked during the call keeps one
  rule ("every question asked is on record") and covers a broker killed while it waits. A
  cancellation ended the call before its refusal was written: the refusal is now written in a
  shielded step, and a call whose client went away while it was asked is refused rather than
  made. Reusing `confirm-cancelled` keeps the codes few: in both cases no one allowed the call.
- **Reversible:** Yes.

### secret-broker's suite runs on Windows in CI; its files are written byte for byte
- **What:** A CI job, `secret-broker (Python 3.14, Windows)` (`windows-latest`, not a required
  check), runs the suite there, so the audit log's `msvcrt` locking is tested, including several
  processes writing one chain. The broker opens its files with `O_BINARY`: on Windows a descriptor
  from `os.open` is in text mode and wrote `a\n` as `a\r\n` (checked in that job), which put a
  `\r` in every audit line's hash and broke the chain against its anchor. A rotation whose rename
  fails with `PermissionError` (on Windows, while another program holds the log open, as
  `audit show --follow` does) no longer fails the line: the line goes on the end, the broker says
  so once on stderr, and the next line tries again. Tests that need POSIX modes, a
  pseudo-terminal, or Linux or macOS process controls are skipped there with their reasons; one
  of the doctor's tests called `os.geteuid` while being collected and is guarded.
- **Why:** The `msvcrt` path had never run. Rotation was the one Windows difference large enough
  to stop the broker (a log it cannot write stops all sending); waiting to rotate costs only a
  larger file. The README's "On Windows" lists what differs.
- **Reversible:** Yes.

### secret-broker's hosting design approves the policy in the encrypted file, without a keychain
- **What:** `docs/hosting.md` says that a container broker runs with `--audit-anchor none`, and
  what that gives up (lines cut off the end, or a rewritten end, no longer show; the shipped copy
  takes the anchor's place). It also says to make the policy's default store `file` with a
  passphrase file there, each secret `store = "aws"`, so the approval is sealed in the encrypted
  file: with the `aws` store as the default and no keychain, `serve` stops (checked: "the keychain
  could not be read").
- **Why:** The design as written could not start. The encrypted file holds no value then, only
  the approval, and the review of the policy is the check that holds against whoever builds the
  image.
- **Reversible:** Yes.

### This repository no longer carries secret-broker; it links to its own repository
- **What:** The `secret-broker/` folder is deleted. The README, AGENTS.md, CONTRIBUTING.md,
  SECURITY.md and the post-quantum template's pages and prompts link to
  https://github.com/family-digital/secret-broker instead, and broker security reports go to that
  repository's SECURITY.md. The three broker CI jobs and its Dependabot entry are gone; the check
  that every Action is pinned by commit SHA moved to the `repo` job; the ruleset no longer requires
  `secret-broker (Python 3.12)` and `secret-broker (Python 3.14)`. The leak check allows the whole
  names `family-digital/launchpad-tracker` and `family-digital/secret-broker`, as the broker
  repository's check does, so a maintainer's private list does not flag the new links; its
  docstring no longer claims an allowance for "Launchpad Tracker" that the code never had. The
  broker's earlier entries above stay as history; their paths are those of this repository before
  the move.
- **Why:** The broker is a product of its own, with its own users, security reports and releases
  (the entry above on its move). Two copies would drift, and broker reports and fixes belong in
  one place.
- **Reversible:** Yes: restore the folder from 21b4c25, or link to a release of the new repository.

### The command line follows no redirect
- **What:** `launchpad-tracker` sends every call through an opener whose redirect handler follows
  nothing. A 30x answer with a `Location` is refused, naming the address it pointed to, and
  nothing is sent there; the Tracker's API never redirects. `tests/test_tracker.py` holds it with
  two servers on this machine, the first redirecting to the second (301, 302, 303, 307 and 308,
  for a GET and a POST): before the change, the second received the key.
- **Why:** urllib's default redirect handler copies a request's headers, `Authorization` among
  them, to the new address, whatever its host and even from https to http. A redirect could carry
  the key to another host, or across the network in the clear, against the module's rule that a
  key goes over https alone, or to this machine (the command line's line in SECURITY.md).
- **Reversible:** Yes, though following redirects would need the key dropped from any hop that
  leaves the Tracker's own address.

### CI's leak check reads the maintainers' private terms from a secret
- **What:** When the Actions secret `LEAK_TERMS_HASHES` is set, the `leak check` job writes it to
  a file in the runner's temporary folder (mode 0600, deleted when the step ends, outside the
  checkout) and runs `tools/leak_check.py --terms` with it. The secret holds a hash file as
  `python3 tools/leak_check.py hash TERMS_FILE` prints it: `#` comment lines, one `salt <hex>`
  line, then one salted SHA-256 digest per line. A run that gets no secret (a pull request from a
  fork, or from Dependabot) checks the pattern rules alone and says so in a notice. The job keeps
  `contents: read` and `persist-credentials: false`, and the secret is never printed. This is the
  way the 2026-12-04 entry "The leak check comes with no term list" left open, and it replaces
  that entry's "CI runs the pattern rules alone".
- **Why:** With no list, CI could not catch a person's name, and one reached this file unflagged.
  A finding prints the phrase it matched, which the checked text already shows; the digests and
  the salt stay in the secret.
- **Reversible:** Yes: without the secret, the job runs the pattern rules alone.

### `*.env` files are never committed, except examples
- **What:** The root `.gitignore` ignores `*.env` and keeps `*.env.example`, beside `.env` and
  `.env.*`. Its comment no longer mentions broker state.
- **Why:** The deploy docs have an operator copy `tracker/deploy/tracker.env.example` to
  `tracker.env` and fill in passwords, and that file was not ignored. The example stays tracked
  (and a `.env.example`, which `.env.*` used to ignore, may now be committed).
- **Reversible:** Yes.

### The front pages say source-available, the status, and the broker's limit
- **What:** The README calls the project source-available, as its licence section says, and says
  that there are no releases yet and `main` is the supported version, as SECURITY.md does. Where
  the README, AGENTS.md and the post-quantum playbook describe secret-broker, they say a value is
  not passed through the conversation or the agent's context, and link the broker's threat model
  for where that stops: an agent that can run code as the broker's OS account can still take
  every value.
- **Why:** "Open source" is wrong for MIT with the Commons Clause, and "never reaches the model"
  promised more than the broker's own threat model does.
- **Reversible:** Yes, as documentation.

### The post-quantum template has a README
- **What:** `templates/pqc-migration/README.md` says what the template is and points to the
  recommendations' index, the playbook and the prompts' order, with a table of the rest of the
  folder. `tools/check_template.py` neither requires nor forbids one, and the blank template has
  none.
- **Why:** The README and its layout table link to the folder, where GitHub showed a bare list of
  files.
- **Reversible:** Yes.

### This log gives reasons, not who asked, and says where its finding numbers come from
- **What:** Entries say why, not who asked: the entry moving secret-broker out gives its reason,
  and words about how the work was divided are gone. A note under the header says that broker
  entries end with its move and what R1–R15 are, linking the four pull requests that name them
  (each names only the findings it fixed). The entry on SHA pins has its missing Reversible line.
- **Why:** The repository is public and names no people; a reason still holds when the people
  change, and a finding number with no source explains nothing.
- **Reversible:** Yes, as documentation.

### The Tracker's import is "Import a Tracker export"; its pages and docs no longer name the tool it replaced
- **What:** The import's button, dialog, empty state, file label and people legend say "Tracker
  export" (`Import a Tracker export`; the empty state, *Nothing here yet: push a template's plan, or
  import a Tracker export*), and so do `docs/API.md`, the agent surface's verb descriptions, the
  refusals (`Send a Tracker export: …`), the scripts' and the code's comments. Identifiers follow
  (`pickFields`, `TrackerExport`, `parseTrackerExport`), and the fixtures are
  `tests/fixtures/export-sample.json` and `e2e/fixtures/export-small.json`. `docs/API.md` names the
  history once: the export keeps the shape an earlier tracker used. A new integration test exports
  a Tracker and imports the copy back, and every goal, task and date comes back unchanged.
- **Why:** The pages and docs called the import's file "the artifact's daily copy", naming a tool
  a new reader has never seen, and a fresh install's empty state showed that text to its first
  admin. The import already takes what `GET /api/agent/export` answers, and the new test now holds
  it to that, so "Tracker export" is the true name. The old shape still imports, including people
  matched by an account id (`uid`).
- **Reversible:** Yes: wording and names only; the import's format is unchanged.

### A password sign-in is refused with a 503 while 20 are already waiting
- **What:** `POST /api/sign-in/password` checks passwords one at a time, as before, but while 20
  sign-ins are being checked or waiting (`PASSWORD_QUEUE`, about a second of scrypt), another is
  answered `503` with `Retry-After: 5` (*Too many sign-ins at once. Wait a few seconds and try
  again.*), at any email, and counts as no wrong try. An admin's password calls and a person's own
  change still wait their turn. The refusal is logged once when it starts, not on every try. The
  README says to rate-limit `/api/sign-in/*` by address at the TLS proxy.
- **Why:** The wrong-try limit is per email, so tries at many emails got past it, and the queue
  had no end: a flood held every sign-in up behind it and grew memory with every waiting call.
  Refusing past a bound keeps both in check; only the proxy sees the caller's address, so the
  per-address limit belongs there.
- **Reversible:** Yes: the bound is one constant.

### The stdio MCP server sends its key over https alone, or over plain http to this machine
- **What:** `mcp/server.js` (and `httpApi` in `server/mcp/tools.js`) refuse a `TRACKER_URL` that
  is plain http to any host but localhost, 127.0.0.1 or [::1], or that isn't an http or https
  address, before the first call, with the session command line's words.
- **Why:** It sent `TRACKER_KEY` to any address, so a mistyped `http://` URL sent a person's or an
  agent's key across the network readable. The session command line already refused that; the two
  clients now hold one rule.
- **Reversible:** Yes.

### A Tracker on one machine needs its proxy to set X-Forwarded-Proto
- **What:** The README's "On one machine" and `deploy/compose.yml` say that the TLS proxy must
  set `X-Forwarded-Proto: https`, replacing any the caller sent, with the nginx lines for it and
  for a per-address rate limit on `/api/sign-in/*`.
- **Why:** Through the container's published port the Tracker sees a call come from Docker's
  network, not its own loopback, and without the header it can't tell the call came over https, so it refuses agents', sessions' and the
  collector's keys. nginx doesn't send the header unless told, and the docs never said so.
- **Reversible:** Yes: documentation only.

### An Engineering read checks `q` is a string, and takes `q=` as no words
- **What:** `parseEngQuery` (`tracker/server/eng.js`) checks `q` with `typeof` before it reads its
  length. `q` given empty is now no words, as every other parameter given empty is left out,
  where it was a `400`; given twice (`?q=a&q=b`, which Express reads as an array) it is still a
  `400`. `docs/API.md` says so for every Engineering read's parameters. Unit and integration
  tests cover an empty `q`, `q` and `login` given twice, and an object.
- **Why:** CodeQL alert 1 (`js/type-confusion-through-parameter-tampering`, critical): `q.length`
  was read behind a helper that already refused an array, but the scanner can't see that through
  a call, and the same helper refused an empty `q` by accident. A plain type check says what is
  meant to a reader and to the scanner.
- **Reversible:** Yes.

### At most 20 Google sign-ins wait on Google at once, and every way in is rate-limited at the proxy
- **What:** `GET /sign-in/google/callback`, once its flow, state and code pass, runs the sign-in
  under `atOnce(GOOGLE_AT_ONCE)` (`tracker/server/google.js`, 20). While 20 are waiting on
  Google, another lands on `/sign-in-failed` at once and Google isn't asked; the refusal is logged
  once when it starts. `googleClient.discover()` shares one fetch among the calls made while it
  runs, and keeps no failed one. The README's nginx limit now covers `/sign-in`,
  `/sign-in/google` and its callback as well as `/api/sign-in/*` (one regex location, checked
  against nginx), and says a cluster's ingress should do the same.
- **Why:** CodeQL alerts 3 and 4 (`js/missing-rate-limiting`). The flow's cookie is checked
  against the state alone, so one flow's callback could be sent again and again, each one a call
  to Google's token endpoint with the client's secret and up to ten seconds held open; and while
  discovery was cold or Google down, every start asked Google again. The app now bounds what it
  can alone, as the password queue does; only the proxy sees the caller's address, so the
  per-address limit stays there, and the README named only `/api/sign-in/*`.
- **Reversible:** Yes: one constant, and documentation.

### CodeQL's first alerts, each fixed or dismissed with its reason
- **What:** The ten alerts CodeQL raised when it was turned on are settled. Fixed and closed by the
  rescan of `main`: 1 and 4, above. Alert 4 is the Google callback, now bounded in the app (20
  waiting on Google at once), with the per-address limit at the proxy. The rescan most likely
  closed it because the sign-in now runs in a callback the query doesn't follow, not because it
  recognizes a bound the app keeps itself; the bound and the proxy's limit are what answer it.
  Dismissed, each with its reason in the alert:
  - **2** `js/missing-rate-limiting`, `server/app.js`, the pages' fallback route (won't fix): it
    sends the one built `index.html` after checking it exists, as `express.static` does for every
    asset; it takes no input to the file system and signs no one in. Request rates are the TLS
    proxy's to limit, and the local default listens on 127.0.0.1 alone.
  - **3** `js/missing-rate-limiting`, `server/googleRoutes.js`, `/sign-in/google` (won't fix): it
    makes three random values and a redirect, and calls Google only for discovery, kept for an
    hour and fetched once for every call waiting on it. The per-address limit is the proxy's, which
    the README now sets on this path.
  - **5** `js/missing-rate-limiting`, `server/routes.js`, the host app's `/sign-in` (won't fix): a
    forged link costs one signature check (about 0.1 ms with a version 2 key, less with one key),
    and the database is read only when the signature holds; a good link opens once. The proxy's
    limit now covers `/sign-in`.
  - **6** `js/clear-text-storage-of-sensitive-data`, `server/googleRoutes.js`, the flow's cookie
    (false positive): it holds one sign-in's random `state`, `nonce` and PKCE verifier, which the
    browser running the flow must carry until Google sends it back. It is HttpOnly,
    SameSite=Lax, `__Host-` and Secure over HTTPS, lives ten minutes and is cleared at the
    callback; a code can't be exchanged without the client's secret, which never leaves the
    server. No password, session or personal data is in it.
  - **7** `js/insufficient-key-size`, `tests/ways-in.test.js` (used in tests): the 1024-bit RSA key
    is made to check that the Tracker refuses Google keys under 2048 bits; nothing is signed with it.
  - **8** and **10** `js/incomplete-sanitization`, `tests/sign-in-v2.test.js` (used in tests): the
    test adds a second `"v"` member after a key document's first brace on purpose, to check that
    a member named twice is refused; only the first brace is meant to change.
  - **9** `js/incomplete-sanitization`, `tests/sign-in-v2.test.js` (used in tests): it builds the
    expected message's pattern from messages written in the test, none with a backslash or any
    pattern character but the parentheses it escapes, so the pattern is exactly the text.
- **Why:** CodeQL was turned on for the public repository; an alert left open says nothing about
  whether it was looked at, and dismissing one without a reason hides the look. CodeQL keeps its
  query suite; the false positives are dismissed one by one rather than by turning a query off.
- **Reversible:** Yes: a dismissed alert can be reopened.
