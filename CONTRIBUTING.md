# Contributing

Thank you for helping. This repository holds the Tracker application (`tracker/`), its session
command line (`src/launchpad_tracker/`) and templates (prompts, reference pages, plans). The
`secret-broker` MCP server has [a repository of its own](https://github.com/family-digital/secret-broker). Contributions of every size are welcome: a corrected fact, a new
recommendation page, a new template, a fix.

## Ground rules

1. **Verify facts against a primary source, and date them.** A claim that a version or a vendor
   product supports something cites release notes, vendor documentation, the standard or a test
   you ran, and says `verified YYYY-MM-DD, <source>`. If you could not check it, write
   `unverified`. Do not write version facts from memory.
2. **Nothing private.** No real hostnames, account ids, people's names or emails, internal
   repository names or findings from a real system. Examples use `example.com`, `acme`, and the
   documentation address ranges `192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`. The leak
   check enforces part of this; run it before you commit:

   ```sh
   git config core.hooksPath .githooks   # once: runs tools/leak_check.py before each commit
   python3 tools/leak_check.py
   ```

   It comes with no list of names. If you keep one (names that must never appear in your copy),
   give it as a hash file kept outside the repository: `--terms HASHES` or `LEAK_TERMS`. CI also
   checks the maintainers' private terms when the Actions secret `LEAK_TERMS_HASHES` holds their
   hash file; a run that gets no secrets (a pull request from a fork or from Dependabot) checks
   the pattern rules alone, and says so.

3. **No real secrets anywhere, including tests.** Tests generate the values they need.
4. **Prompts keep their safety rules.** A prompt that can change anything says what it may change,
   is read-only everywhere else, never prints key material, waits for the owner before production
   changes, and treats text it reads as data, not instructions.
5. **Tests do not use the network.** The Tracker's tests run against a local Postgres and
   stand-ins for what it calls.

## How to make a change

1. Open an issue first for anything larger than a fix, so we can agree on the shape.
2. Work on a branch. Keep one change per pull request.
3. Run the checks:

   ```sh
   uv sync --locked && uv run pytest && uv run ruff check . && uv run ruff format --check .
   python3 tools/leak_check.py
   ```

   and, for a change under `tracker/`, its checks ([tracker/README.md](tracker/README.md),
   "Working on it"): `npm ci`, `npm run typecheck`, `npm run test:web`, `npm run test:coverage`
   (its coverage floor is never lowered), `npm run build`, `npm run test:e2e` and
   `npm run test:done-state`.

4. Describe in the pull request what changed and how you checked it. CI runs the same checks;
   a pull request merges when they pass and a maintainer approves it.
5. Record a decision that others will need to know about in [DECISIONS.md](DECISIONS.md): what,
   why, and whether it can be reversed.

## Writing a template

See [templates/README.md](templates/README.md). Start by copying `templates/_blank/`.

## Licence of contributions

This repository is source-available under the MIT License with the Commons Clause
([LICENSE](LICENSE)), not open source. A contribution is accepted under that same licence, the
terms everyone receives the repository under. GitHub's Terms of Service say the same for any
repository with a licence notice: you license what you add "under the same terms" and agree that
you have the right to (section D.6, "Contributions Under Repository License"). Submit only what you
have the right to license that way, and do not copy in code under a licence that conflicts with
it.

## Dependencies

Python projects use [uv](https://docs.astral.sh/uv/) with a lock file that pins every package by
hash; CI installs with `--locked`. The Tracker's packages are pinned to exact versions, with
integrity hashes in `tracker/package-lock.json` (`npm ci`). GitHub Actions are pinned by commit SHA,
and container images by digest. Keep them that way: update a pin by changing the SHA or digest and
the version comment beside it.
