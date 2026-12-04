# Templates' plans, as the done-state checks push them

Copies of two templates' `plan.json` (a queue file with a top-level `goals` list): the blank template, `_blank/`,
and the post-quantum migration's, `pqc-migration/`. `e2e/plain/done-state.spec.js` pushes each into a plain
install with the command line's `push`. They are this repository's `templates/<name>/plan.json`, byte for byte
(`tools/tests/test_check_template.py` holds them equal): each link is relative to the template's folder
(`playbook.md`, `prompts/verify.md`), so the plan names no repository's address. The checks push each with
`--base-url https://templates.example.com/<name>/`, and expect each task's link to be its `url` read against that
folder. Copy them again when a template's plan changes.
