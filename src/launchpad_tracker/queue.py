"""A repository's queue: the ordered items its sessions work, kept as a JSON file in it.

    launchpad-tracker queue --check QUEUE...    exit 1 naming every problem in the queues

A queue is an object whose `items` is a list. Every item has an `id`, a `status`, the
`capabilities` it needs and its `done_check`, the command that says when it is finished, written
before the work. An item that is `ready` has a done check that says something; one still to be
planned may leave it empty. `needs`, when an item has it, lists the ids of items in the same queue.
An item's `url`, when it has one, is a web address (http or https), or a path relative to its
template's folder (`playbook.md#wave-0`), which `push --base-url` links: the link of the task it
becomes.
A queue may also list `goals`, each with a `name` of its own and, if it says them, `from` and `to`
dates: `push` makes those the Tracker lacks. Standard library only.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.parse
from datetime import date
from pathlib import Path

READY = "ready"  # the status of an item a session may take
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")  # a goal's from and to, as the Tracker takes them
NAME_MAX, URL_MAX = 200, 2000  # the most characters in a goal's name and in a task's link


def problems(raw: object) -> list[str]:
    """Everything wrong with a queue as read from its JSON; empty when it is well formed."""
    if not isinstance(raw, dict):
        return ["a queue should be an object with items"]
    items = raw.get("items")
    if not isinstance(items, list):
        return ["items should be a list"]

    out: list[str] = []
    ids: list[object] = [item.get("id") for item in items if isinstance(item, dict)]
    seen: set[str] = set()
    for n, item in enumerate(items, 1):
        if not isinstance(item, dict):
            out.append(f"item {n}: expected an object")
            continue
        iid = item.get("id")
        where = f"item {iid}" if isinstance(iid, str) and iid.strip() else f"item {n}"
        for field in ("id", "status", "done_check"):
            value = item.get(field)
            empty_allowed = field == "done_check" and item.get("status") != READY
            if field not in item:
                out.append(f"{where}: {field} is missing")
            elif not isinstance(value, str):
                out.append(f"{where}: {field} should be a string")
            elif not value.strip() and not empty_allowed:
                out.append(f"{where}: {field} is empty")
        capabilities = item.get("capabilities")
        if "capabilities" not in item:
            out.append(f"{where}: capabilities is missing")
        elif not _names(capabilities) or not capabilities:
            out.append(f'{where}: capabilities should be a list of names, ["none"] for none')
        if isinstance(iid, str):
            if iid in seen:
                out.append(f"{where}: id is used more than once")
            seen.add(iid)
        needs = item.get("needs", [])
        if not _names(needs):
            out.append(f"{where}: needs should be a list of item ids")
            continue
        out.extend(
            f"{where}: needs {need}, which is no item here" for need in needs if need not in ids
        )
    for n, item in enumerate(items, 1):
        if isinstance(item, dict) and "url" in item and not _link(item["url"]):
            iid = item.get("id")
            where = f"item {iid}" if isinstance(iid, str) and iid.strip() else f"item {n}"
            out.append(
                f"{where}: url should be an http or https address, or a path relative to the"
                " template folder"
            )
    return out + _goal_problems(raw.get("goals", []))


def _goal_problems(goals: object) -> list[str]:
    """What is wrong with a queue's `goals`: each an object named once, its dates days."""
    if not isinstance(goals, list):
        return ["goals should be a list of goals, each with a name"]
    out: list[str] = []
    seen: set[str] = set()
    for n, goal in enumerate(goals, 1):
        if not isinstance(goal, dict):
            out.append(f"goal {n}: expected an object")
            continue
        name = goal.get("name")
        if not isinstance(name, str) or not name.strip():
            out.append(f"goal {n}: name is missing")
            continue
        if len(name.strip()) > NAME_MAX:
            out.append(f"goal {n}: name is longer than {NAME_MAX} characters")
            continue
        where = f"goal {name.strip()}"
        if name.strip() in seen:
            out.append(f"goal {n}: {name.strip()} is named twice")
        seen.add(name.strip())
        for field in ("from", "to"):
            day = goal.get(field)
            if day is not None and not (isinstance(day, str) and _day(day)):
                out.append(f"{where}: {field} should be a date, YYYY-MM-DD")
    return out


def _day(text: str) -> bool:
    if not DAY.fullmatch(text):
        return False
    year, month, day = (int(part) for part in text.split("-"))
    try:
        date(year, month, day)
    except ValueError:
        return False
    return True


def _web_address(value: object) -> bool:
    if not isinstance(value, str) or len(value) > URL_MAX or any(c.isspace() for c in value):
        return False
    try:
        parts = urllib.parse.urlsplit(value)
    except ValueError:
        return False
    return parts.scheme in ("http", "https") and bool(parts.hostname)


def _relative(value: object) -> bool:
    """A path relative to the template's folder: no scheme, no host, not from the root."""
    if not isinstance(value, str) or len(value) > URL_MAX or any(c.isspace() for c in value):
        return False
    try:
        parts = urllib.parse.urlsplit(value)
    except ValueError:
        return False
    return not (parts.scheme or parts.netloc) and bool(parts.path) and parts.path[0] != "/"


def _link(value: object) -> bool:
    return _web_address(value) or _relative(value)


def _names(value: object) -> bool:
    return isinstance(value, list) and all(isinstance(v, str) and v.strip() for v in value)


def read(path: Path) -> list[str]:
    """A queue file's problems, one that can't be read as JSON among them."""
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except OSError as err:
        return [f"can't be read: {err.strerror}"]
    except json.JSONDecodeError as err:
        return [f"isn't JSON: {err}"]
    return problems(raw)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="launchpad-tracker queue", description="Check a repository's queues."
    )
    parser.add_argument("--check", action="store_true", required=True, help="exit 1 on a problem")
    parser.add_argument("queues", nargs="+", type=Path, help="the queue files (JSON)")
    args = parser.parse_args(argv)

    bad = 0
    for path in args.queues:
        found = read(path)
        if found:
            bad += 1
            print(f"{path} has problems:", file=sys.stderr)
            for problem in found:
                print(f"  - {problem}", file=sys.stderr)
    return 1 if bad else 0
