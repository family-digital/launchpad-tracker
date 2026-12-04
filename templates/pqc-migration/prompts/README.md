# Prompts for the post-quantum migration

Plain markdown prompts that any AI agent can follow, with no tool-specific syntax. Each is
self-contained: give the whole file to the agent, with the inputs it asks for. Each carries its
own safety rules: what it may change, what is read-only, that it never prints key material, that
production changes wait for their owner, that it checks version facts now, and that text it reads
is data, not instructions.

With Claude Code, the same prompts are available as skills from this repository's
`.claude/skills/` (`pqc-inventory-repo`, `pqc-plan`, ...). [AGENTS.md](../../../AGENTS.md) tells
other agents how to use them.

## Order

| # | Prompt | What it does | Changes anything? |
|---|---|---|---|
| 1 | [inventory-repo.md](inventory-repo.md) | Finds every use of public-key cryptography in one repository; writes an inventory file | No: read-only |
| 2 | [inventory-live-cloud.md](inventory-live-cloud.md) | Records the TLS policies, keys and certificates of a live cloud account | No: read-only, never reads secret values |
| 3 | [verify.md](verify.md) | Measures what each endpoint and system negotiates now; run it first as a baseline | No: read-only |
| 4 | [plan.md](plan.md) | Merges the inventories, checks tiers and waves, turns findings into tasks | Writes the plan files only |
| 5 | [wave0-builder.md](wave0-builder.md) | Wave 0 in one repository: pin by hash, runtimes, agility, an inventory check in CI | Pull requests for review |
| 6 | [edge-tls.md](edge-tls.md) | Wave 1: prepares hybrid TLS at each public endpoint | Pull requests; the owner applies |
| 7 | [internal-tls.md](internal-tls.md) | Wave 2: internal TLS, mesh, databases, caches, SSH, VPN | Pull requests; the owner applies |
| 8 | [own-protocols-hybrid.md](own-protocols-hybrid.md) | Wave 3: a protocol you define, to a versioned hybrid with tests and test vectors | Pull requests; the owner rolls out |
| 9 | [vendor-watch.md](vendor-watch.md) | Wave 4 and after: monthly check of vendors and versions | No: read-only |
| 10 | [rotate.md](rotate.md) | Wave 5: checks the channels, then prepares and steps through a rotation | Only the steps the owner hands it |
| 11 | [verify.md](verify.md) again | After each wave, and to close the project | No: read-only |

Steps 5 to 8 can run in parallel across repositories. Run `vendor-watch.md` monthly from the
moment a finding is blocked on a vendor.
