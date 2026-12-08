# Post-quantum migration

A template for moving a system's public-key cryptography (RSA, elliptic curves) to the NIST
post-quantum standards, highest risk first, with your own AI agent or by hand. It is plain files:
use it with the Tracker, or on its own.

Start with one of these:

- **[recommendations/README.md](recommendations/README.md)**: what is at risk and in what order.
  Its "I have X" table leads to one page per kind of cryptography, each with its facts dated and
  sourced.
- **[playbook.md](playbook.md)**: the method, wave by wave, and who decides what.
- **[prompts/README.md](prompts/README.md)**: the prompts an agent follows, in the order to run
  them, each with its own safety rules.

The rest of the folder:

| Path | What it is |
|---|---|
| [`plan.json`](plan.json) | The goals and starting tasks, for `launchpad-tracker push` |
| [`schema/inventory.schema.json`](schema/inventory.schema.json) | The shape of an inventory file the inventory prompts write |
| [`tools/inventory_to_tasks.py`](tools/inventory_to_tasks.py) | Turns an inventory into tasks, one per finding, each in its wave's goal |
| [`examples/`](examples/) | An invented example inventory |
| [`tests/`](tests/) | The tool's tests, which the repository's CI runs |
| [`template.json`](template.json) | The template's name, version and what it seeds |

The [repository's README](../../README.md) has a ten-minute start, and
[templates/README.md](../README.md) says how a template is laid out.
