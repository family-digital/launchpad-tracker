#!/usr/bin/env python3
"""Check a template: its template.json, its plan.json (a queue file with goals) and its files.

    python3 tools/check_template.py templates/<name> [...]

Exits 1 and names every problem. Only the Python standard library is used.
The plan rules are those of the Tracker's queue files (templates/README.md): every item has an id,
a status, a what, capabilities and a done check (which says something when the item is ready);
ids are unique; needs name items in the file and do not go round in a circle; the first plan item
names a goal in the file's goals. An item's `url` is an http or https address, or a path relative to
the template's folder (`playbook.md#wave-0`) that `push --base-url` reads against the folder's
address; a relative one names a file of the template, and is the item's `reference` when it has one.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.parse
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

STATUSES = {"ready", "started", "done", "blocked", "dropped"}
TITLE_MAX = 300
GOAL_NAME_MAX = 200
MEANS_MAX = 4000
DATE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
TEMPLATE_KEYS = {"name", "version", "description", "seeds", "tracker_version"}
URL_MAX = 2000  # the most characters in a task's link, as the Tracker takes it


def title(item: dict[str, Any]) -> str:
    """The task's title as the Tracker makes it: the id, then what's first sentence."""
    what = " ".join(str(item.get("what") or "").split())
    first = what.split(". ")[0].rstrip(".")
    return f"{item.get('id')}: {first}" if first else str(item.get("id"))


def web_address(value: object) -> bool:
    """An http or https address with a host."""
    if not isinstance(value, str) or len(value) > URL_MAX or any(c.isspace() for c in value):
        return False
    try:
        parts = urllib.parse.urlsplit(value)
    except ValueError:
        return False
    return parts.scheme in ("http", "https") and bool(parts.hostname)


def relative(value: object) -> bool:
    """A path relative to the template's folder: no scheme, no host, not from the root."""
    if not isinstance(value, str) or len(value) > URL_MAX or any(c.isspace() for c in value):
        return False
    try:
        parts = urllib.parse.urlsplit(value)
    except ValueError:
        return False
    return not (parts.scheme or parts.netloc) and bool(parts.path) and parts.path[0] != "/"


def names(value: object) -> bool:
    return isinstance(value, list) and all(isinstance(v, str) and v.strip() for v in value)


def plan_problems(plan: object) -> list[str]:
    if not isinstance(plan, dict):
        return ["plan.json should be an object"]
    out: list[str] = []
    goals = plan.get("goals", [])
    goal_names: set[str] = set()
    if not isinstance(goals, list):
        out.append("goals should be a list")
        goals = []
    for n, goal in enumerate(goals, 1):
        if not isinstance(goal, dict):
            out.append(f"goal {n}: expected an object")
            continue
        name = goal.get("name")
        if not isinstance(name, str) or not name.strip():
            out.append(f"goal {n}: name is missing")
            continue
        if len(name) > GOAL_NAME_MAX:
            out.append(f"goal {name!r}: name is longer than {GOAL_NAME_MAX} characters")
        if name in goal_names:
            out.append(f"goal {name!r}: named twice")
        goal_names.add(name)
        unknown = set(goal) - {"name", "means", "from", "to"}
        if unknown:
            out.append(f"goal {name!r}: unknown key(s) {', '.join(sorted(unknown))}")
        if len(str(goal.get("means", ""))) > MEANS_MAX:
            out.append(f"goal {name!r}: means is longer than {MEANS_MAX} characters")
        for key in ("from", "to"):
            if key in goal and not (isinstance(goal[key], str) and DATE.match(goal[key])):
                out.append(f"goal {name!r}: {key} should be a date, YYYY-MM-DD")

    items = plan.get("items")
    if not isinstance(items, list):
        return [*out, "items should be a list"]
    ids = [item.get("id") for item in items if isinstance(item, dict)]
    seen: set[str] = set()
    graph: dict[str, list[str]] = {}
    for n, item in enumerate(items, 1):
        if not isinstance(item, dict):
            out.append(f"item {n}: expected an object")
            continue
        iid = item.get("id")
        where = f"item {iid}" if isinstance(iid, str) and iid.strip() else f"item {n}"
        for field in ("id", "status", "what", "done_check"):
            value = item.get(field)
            empty_allowed = field == "done_check" and item.get("status") != "ready"
            if field not in item:
                out.append(f"{where}: {field} is missing")
            elif not isinstance(value, str):
                out.append(f"{where}: {field} should be a string")
            elif not value.strip() and not empty_allowed:
                out.append(f"{where}: {field} is empty")
        if item.get("status") not in STATUSES:
            out.append(f"{where}: status should be one of {', '.join(sorted(STATUSES))}")
        if not names(item.get("capabilities")) or not item.get("capabilities"):
            out.append(f'{where}: capabilities should be a list of names, ["none"] for none')
        if isinstance(iid, str):
            if iid in seen:
                out.append(f"{where}: id is used more than once")
            seen.add(iid)
        if len(title(item)) > TITLE_MAX:
            out.append(
                f"{where}: the title (id and first sentence of what) is over {TITLE_MAX}; "
                "it would be cut"
            )
        needs = item.get("needs", [])
        if not names(needs):
            out.append(f"{where}: needs should be a list of item ids")
            needs = []
        out += [
            f"{where}: needs {need}, which is no item here" for need in needs if need not in ids
        ]
        if isinstance(iid, str):
            graph[iid] = [need for need in needs if need in ids]
        plan_items = item.get("plan_items", [])
        if not isinstance(plan_items, list) or not all(isinstance(p, str) for p in plan_items):
            out.append(f"{where}: plan_items should be a list of 'Goal / Task' strings")
        elif plan_items:
            if " / " not in plan_items[0]:
                out.append(f"{where}: its first plan item should read 'Goal / Task'")
            elif goal_names and plan_items[0].split(" / ", 1)[0] not in goal_names:
                goal = plan_items[0].split(" / ", 1)[0]
                out.append(f"{where}: its goal {goal!r} is not in goals")
    out += cycles(graph)
    return out


def cycles(graph: dict[str, list[str]]) -> list[str]:
    state: dict[str, int] = {}
    found: list[str] = []

    def visit(node: str, path: list[str]) -> None:
        state[node] = 1
        for nxt in graph.get(node, []):
            if state.get(nxt) == 1:
                found.append("needs go round in a circle: " + " -> ".join([*path, node, nxt]))
            elif nxt not in state:
                visit(nxt, [*path, node])
        state[node] = 2

    for node in graph:
        if node not in state:
            visit(node, [])
    return found


def template_problems(folder: Path) -> list[str]:
    out: list[str] = []
    try:
        meta = json.loads((folder / "template.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as err:
        return [f"template.json: {err}"]
    missing = TEMPLATE_KEYS - set(meta)
    if missing:
        out.append(f"template.json: missing {', '.join(sorted(missing))}")
    if meta.get("name") != folder.name:
        out.append(f"template.json: name should be the folder's name, {folder.name!r}")
    try:
        plan = json.loads((folder / "plan.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as err:
        return [*out, f"plan.json: {err}"]
    out += [f"plan.json: {p}" for p in plan_problems(plan)]
    seeds = meta.get("seeds", {})
    if isinstance(plan, dict) and isinstance(seeds, dict):
        if seeds.get("goals") != len(plan.get("goals", [])):
            out.append("template.json: seeds.goals does not match plan.json")
        if seeds.get("tasks") != len(plan.get("items", [])):
            out.append("template.json: seeds.tasks does not match plan.json")
    for key, default in (
        ("playbook", "playbook.md"),
        ("prompts", "prompts/"),
        ("reference", "reference/"),
    ):
        if not (folder / meta.get(key, default)).exists():
            out.append(f"{meta.get(key, default)} is missing")
    if not (folder / meta.get("prompts", "prompts/") / "README.md").exists():
        out.append("prompts/README.md (the order to run the prompts in) is missing")
    if "source" in meta:
        out.append(
            "template.json: source is no longer read: a task's url is relative to the template's"
            " folder, and push --base-url gives the folder's address"
        )
    for item in plan.get("items", []) if isinstance(plan, dict) else []:
        if not isinstance(item, dict):
            continue
        iid, ref, url = item.get("id"), item.get("reference"), item.get("url")
        if isinstance(ref, str) and not (folder / ref.split("#", 1)[0]).exists():
            out.append(f"plan.json: item {iid}: reference {ref} does not exist")
        if url is None:
            continue
        if not (web_address(url) or relative(url)):
            out.append(
                f"plan.json: item {iid}: url should be an http or https address, or a path"
                " relative to the template's folder"
            )
        elif isinstance(ref, str) and url != ref:
            out.append(f"plan.json: item {iid}: url should be its reference, {ref}")
        elif relative(url) and not (folder / unquote(urlsplit(url).path)).is_file():
            out.append(f"plan.json: item {iid}: url {url} is no file of the template")
    return out


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__, file=sys.stderr)
        return 2
    bad = 0
    for arg in argv:
        problems = template_problems(Path(arg))
        if problems:
            bad += 1
            print(f"{arg} has problems:", file=sys.stderr)
            for p in problems:
                print(f"  - {p}", file=sys.stderr)
        else:
            print(f"{arg}: ok")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
