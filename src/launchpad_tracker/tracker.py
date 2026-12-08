"""A session's way in to its project's Tracker, where the plan is kept.

    launchpad-tracker next                      the next task that is ready, with its done check
    launchpad-tracker take [ID] [--because WHY]
                                              take it (the next one when no id is given)
    launchpad-tracker done ID --result "..." [--status qa|approved] [--because WHY]
                                              finish it with its done check's result, taking it
                                              first when this session doesn't have it
    launchpad-tracker status ID STATUS --because WHY [--result "..."]
                                              move it to todo, doing, qa, approved, done or decide
    launchpad-tracker edit ID --because WHY [--title T] [--what T] [--note T | --add-note T]
                        [--done-check T]
                                              change its words ("" clears one); --note replaces
                                              the note, --add-note adds a line to its end
    launchpad-tracker history ID [--full]       every change to it: who made it, when, and why;
                                              --full shows each value whole
    launchpad-tracker show ID                   one task as the Tracker holds it, its note whole
    launchpad-tracker check                     exit 1 naming every task that breaks a rule
    launchpad-tracker push QUEUE.json [--base-url URL]
                                              put a queue file's goals and items into the Tracker,
                                              each link relative to a template's folder read
                                              against URL (else TEMPLATE_BASE_URL)

The Tracker is the one at TRACKER_URL, and the session is whoever the key in TRACKER_KEY says
(the Tracker's docs/API.md, "A session's work"). An agent working under a key that several share
names itself with --as NAME on any command, or TRACKER_AS, and the Tracker keeps that name with
each change it makes. Every change is kept in the task's history, with its --because as the
reason: with one, take and done also take a task the Tracker would otherwise refuse (one that
isn't to do, one someone else has, one that waits on open tasks), and the history says what the
reason got past. A key is sent over https alone, or to this machine, and to the Tracker alone:
no redirect is followed. What the Tracker refuses is printed in its own words. Standard library
only.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

# Each command as it is called, and what it does in a line: the tool's help lists them (plan.py).
USAGE = (
    ("next", "the next task that is ready, with its done check"),
    ("take [ID] [--because WHY]", "take a task, the next ready one when no ID is given"),
    (
        "done ID --result R [--status qa|approved] [--because WHY]",
        "finish a task with its done check's result, taking it if need be",
    ),
    (
        "status ID STATUS --because WHY [--result R]",
        "move a task to todo, doing, qa, approved, done or decide",
    ),
    (
        "edit ID --because WHY [--title T] [--what T] [--note T | --add-note T] [--done-check T]",
        'change a task\'s words; "" clears one; --note replaces the note, --add-note adds to it',
    ),
    ("history ID [--full]", "every change to a task: who made it, when, and why"),
    ("show ID", "one task as the Tracker holds it, with its note whole"),
    ("check", "exit 1 naming every task that breaks a rule"),
    (
        "push QUEUE.json [--base-url URL]",
        "put a queue file's goals and items into the Tracker, links relative to URL",
    ),
)
COMMANDS = tuple(usage.split(" ", 1)[0] for usage, _ in USAGE)
LOCAL = {"localhost", "127.0.0.1", "::1"}
# The most characters in the name of an agent working under a key (`--as`, the Tracker's rule).
AS_MAX = 60
# What a reason (`--because`) gets past, said after a refusal it would.
OVERRIDE = 'To do it anyway, give the reason with --because "…": it is kept in the task\'s history.'
# Every status `status` moves a task to.
STATUSES = ("todo", "doing", "qa", "approved", "done", "decide")
# The words `edit` changes: its options, by the Tracker's names for them.
WORDS = {"title": "title", "what": "what", "note": "note", "done_check": "doneCheck"}
# A task's fields that hold a person's id; the history names the person.
PEOPLE = {"owner", "assignedBy", "createdBy", "updatedBy", "removedBy"}
# The most characters of a value the history shows.
SHOWN_MAX = 100

# A queue item's fields that are a task's own; whatever else it carries is kept whole in `queue`.
OWN = {"status", "needs", "what", "capabilities", "done_check", "result", "planning"}
# A queue's statuses as the Tracker's. Ready is worked out there (todo, waiting on no open task),
# so it is not a status; an item blocked on something outside the plan needs a decision.
STATUS = {"ready": "todo", "started": "doing", "done": "done", "blocked": "decide"}
# The work is finished: ready for QA, approved or done.
BUILT = ("qa", "approved", "done")
DROPPED = "dropped"
TITLE_MAX = 300
# A goal's fields a queue file's `goals` may give (the Tracker's TRACKER_FIELDS.goals); anything
# else a goal there carries is left out. The most a goal's `order` may be.
GOAL_FIELDS = ("name", "means", "from", "to", "color", "order", "note", "src")
ORDER_MAX = 999
# The most characters a task's link (`url`) and what it says (`src`) hold.
URL_MAX, SRC_MAX = 2000, 500
# Where `push` reads the template folder a queue's relative links are written against, when it
# isn't given --base-url.
BASE_ENV = "TEMPLATE_BASE_URL"
# The most a task's text fields hold (the Tracker's TRACKER_FIELDS).
LIMIT = {"what": 4000, "doneCheck": 2000, "result": 1000, "note": 1000}
# The most a task's capabilities hold: names, and the characters of each (the Tracker's `names`).
NAMES_MAX, NAME_MAX = 20, 100


class Refused(Exception):
    """The Tracker's refusal, or why it could not be reached, in words.

    `overridable` when the Tracker said a reason (`--because`) would get past it.
    """

    def __init__(self, said: str, overridable: bool = False) -> None:
        super().__init__(said)
        self.overridable = overridable


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Follows no redirect: each comes back as the HTTPError of its 30x.

    urllib's own handler copies a request's headers, the key's `Authorization` among them, to
    wherever the answer points: another host, or plain http after https. The Tracker's API never
    redirects, so a redirect is a mistake in TRACKER_URL or something between here and there.
    """

    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


# Every call goes through this opener: urllib's usual handlers, with redirects refused.
OPENER = urllib.request.build_opener(NoRedirect)


class Tracker:
    """The calls a session makes, as the key's person, and as `agent` when it names one."""

    def __init__(self, url: str, key: str, agent: str | None = None) -> None:
        parts = urllib.parse.urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise Refused(f"TRACKER_URL should be the Tracker's address, https://…, not {url!r}")
        if parts.scheme == "http" and parts.hostname not in LOCAL:
            raise Refused(
                f"{url} is not https: a key is never sent in the clear. Use its https address."
            )
        self.base = f"{parts.scheme}://{parts.netloc}"
        self.key = key
        self.agent = agent

    def call(self, method: str, path: str, body: object = None) -> Any:
        data = None if body is None else json.dumps(body).encode()
        headers = {"Authorization": f"Bearer {self.key}", "Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if self.agent:
            headers["X-Tracker-As"] = self.agent
        request = urllib.request.Request(
            f"{self.base}{path}", data=data, method=method, headers=headers
        )
        try:
            with OPENER.open(request, timeout=30) as answer:
                return json.loads(answer.read().decode())
        except urllib.error.HTTPError as err:
            location = err.headers.get("Location") if 300 <= err.code < 400 else None
            if location:
                err.close()
                where = urllib.parse.urljoin(request.full_url, location)
                raise Refused(
                    f"The Tracker at {self.base} answered {method} {path} with a redirect"
                    f" ({err.code}) to {where}. A key never follows a redirect, so nothing was"
                    " sent there: check that TRACKER_URL is the Tracker's own address."
                ) from err
            try:
                refusal = json.loads(err.read().decode())
            except ValueError:
                refusal = None
            if not isinstance(refusal, dict):
                refusal = {}
            raise Refused(
                refusal.get("error") or f"The Tracker answered {err.code} to {method} {path}.",
                refusal.get("overridable") is True,
            ) from err
        except (urllib.error.URLError, TimeoutError) as err:
            raise Refused(f"The Tracker at {self.base} can't be reached: {err}") from err

    def everything(self) -> dict[str, Any]:
        found = self.call("GET", "/api/tracker")
        assert isinstance(found, dict)
        return found

    def next(self) -> dict[str, Any] | None:
        task = self.call("GET", "/api/tracker/next")["task"]
        assert task is None or isinstance(task, dict)
        return task

    def take(self, task_id: str, because: str | None = None) -> dict[str, Any]:
        """The task taken; with a reason, also one the Tracker would refuse without it."""
        path = f"/api/tracker/tasks/{urllib.parse.quote(task_id)}/take"
        taken = self.call("POST", path, None if because is None else {"because": because})
        assert isinstance(taken, dict)
        return taken

    def finish(
        self, task_id: str, result: str, status: str = "done", because: str | None = None
    ) -> dict[str, Any]:
        """The task finished, taken first by the Tracker when this session doesn't have it."""
        path = f"/api/tracker/tasks/{urllib.parse.quote(task_id)}/finish"
        body = {"result": result, "status": status}
        if because is not None:
            body["because"] = because
        done = self.call("POST", path, body)
        assert isinstance(done, dict)
        return done

    def move(
        self, task_id: str, status: str, because: str, result: str | None = None
    ) -> dict[str, Any]:
        """The task at the status given, for the reason given."""
        path = f"/api/tracker/tasks/{urllib.parse.quote(task_id)}/status"
        body = {"status": status, "because": because}
        if result is not None:
            body["result"] = result
        moved = self.call("POST", path, body)
        assert isinstance(moved, dict)
        return moved

    def edit(self, task: dict[str, Any], fields: dict[str, Any], because: str) -> dict[str, Any]:
        """The task with the fields given changed from the version read, for the reason given."""
        path = f"/api/tracker/tasks/{urllib.parse.quote(task['id'])}"
        body = {"ifVersion": task["version"], **fields, "because": because}
        edited = self.call("PATCH", path, body)
        assert isinstance(edited, dict)
        return edited

    def changes(self, task_id: str) -> list[dict[str, Any]]:
        """Every change to the task, oldest first."""
        query = urllib.parse.urlencode({"kind": "tasks", "id": task_id})
        found = self.call("GET", f"/api/tracker/changes?{query}")["changes"]
        assert isinstance(found, list)
        return found


def agent_name(given: str | None) -> str | None:
    """The name of the agent working under the key: `--as`, else TRACKER_AS, else none.

    It goes in a header, so it is 1 to 60 printable ASCII characters once trimmed. An empty
    TRACKER_AS names no one; an empty `--as` is a mistake.
    """
    raw = given if given is not None else os.environ.get("TRACKER_AS") or None
    if raw is None:
        return None
    name = raw.strip()
    if 0 < len(name) <= AS_MAX and all(" " <= c <= "~" for c in name):
        return name
    raise Refused(
        f"An agent's name (--as, or TRACKER_AS) is 1 to {AS_MAX} characters, each a letter, a"
        f" digit, a space or ASCII punctuation; {raw!r} isn't."
    )


def connect(agent: str | None = None) -> Tracker:
    """The Tracker at TRACKER_URL, as the key in TRACKER_KEY and the agent's name (`agent_name`)."""
    name = agent_name(agent)
    url, key = os.environ.get("TRACKER_URL", ""), os.environ.get("TRACKER_KEY", "")
    if not url or not key:
        raise Refused(
            "Set TRACKER_URL (the project's Tracker) and TRACKER_KEY (this session's key for it)."
        )
    return Tracker(url, key, name)


def find(tracker: dict[str, Any], task_id: str) -> dict[str, Any]:
    """The task with the id given, from the Tracker's one read; refused when it isn't there."""
    task: dict[str, Any]
    for task in tracker.get("tasks", []):
        if task["id"] == task_id:
            return task
    raise Refused(f"There is no task {task_id} in the Tracker.")


def said(task: dict[str, Any]) -> str:
    """A task as a session reads it: what it is, what says it is finished, where it stands."""
    lines = [f"{task['id']}  {task['title']}"]
    if task.get("what"):
        lines.append(str(task["what"]))
    lines.append(f"Done check: {task.get('doneCheck') or 'none yet: it needs one before the work'}")
    if task.get("capabilities"):
        lines.append(f"Needs: {', '.join(task['capabilities'])}")
    if task.get("planning"):
        lines.append("A planning item: its work is more tasks, each with a done check.")
    who = task.get("session")
    by = f", by {who}" if task["status"] in BUILT else f", {who} has it"
    status = str(task["status"]) + (by if who else "")
    lines.append(f"Status: {status}")
    if task.get("result"):
        on = f" ({task['resultOn']})" if task.get("resultOn") else ""
        lines.append(f"Last result{on}: {task['result']}")
    if task.get("note"):
        note = str(task["note"])
        lines.append(f"Note:\n{note}" if "\n" in note else f"Note: {note}")
    return "\n".join(lines)


def added_to(task: dict[str, Any], more: str) -> str:
    """The task's note with a line added to its end (`edit --add-note`); refused when the two
    would be more than a note holds, so nothing of either is lost."""
    note = str(task.get("note") or "")
    whole = f"{note.rstrip()}\n{more}" if note.strip() else more
    if len(whole) > LIMIT["note"]:
        raise Refused(
            f"With that added, {task['id']}'s note would be {len(whole)} characters; a note holds"
            f" {LIMIT['note']}. Shorten it and give the whole note with --note (read it with show)."
        )
    return whole


def when(at: object) -> str:
    """A time the Tracker kept, to the minute in UTC; as it came when it is no time."""
    try:
        return datetime.fromisoformat(str(at)).astimezone(UTC).strftime("%Y-%m-%d %H:%M UTC")
    except ValueError:
        return str(at) if at else ""


def shown(name: str, value: object, names: dict[str, str]) -> str:
    """A field's value in a line: a person by name, none for nothing, cut when it is long."""
    return cut(line_of(name, value, names))


def line_of(name: str, value: object, names: dict[str, str]) -> str:
    """A field's value as one line, whole: a person by name, none for nothing."""
    if value is None or value == "":
        return "none"
    if name in PEOPLE and isinstance(value, str):
        value = names.get(value, value)
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return " ".join(text.split())


def cut(text: str, start: int = 0) -> str:
    """At most SHOWN_MAX characters of a line from `start`, an ellipsis where any is left out."""
    head = "…" if start else ""
    rest = text[start:]
    return head + (rest if len(rest) <= SHOWN_MAX else rest[: SHOWN_MAX - 1] + "…")


def whole_of(name: str, value: object, names: dict[str, str]) -> str:
    """A field's value whole, its own line breaks kept and indented under the change's line."""
    if value is None or value == "":
        return "none"
    if name in PEOPLE and isinstance(value, str):
        value = names.get(value, value)
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text.replace("\n", "\n      ")


def change_of(
    name: str, was: object, became: object, names: dict[str, str], full: bool = False
) -> str:
    """A field's change in a line. Two long values are shown from a little before where they
    first differ, so a change near the end of a long done check is seen, not cut off. In `full`,
    both are shown whole (`history --full`)."""
    if full:
        return f"{whole_of(name, was, names)} → {whole_of(name, became, names)}"
    before, after = line_of(name, was, names), line_of(name, became, names)
    start = 0
    if max(len(before), len(after)) > SHOWN_MAX and "none" not in (before, after):
        pairs = enumerate(zip(before, after, strict=False))
        first = next((i for i, (a, b) in pairs if a != b), min(len(before), len(after)))
        start = max(0, first - 40)
    return f"{cut(before, start)} → {cut(after, start)}"


def history(
    task: dict[str, Any],
    changes: list[dict[str, Any]],
    names: dict[str, str],
    full: bool = False,
) -> str:
    """A task's story as a person or an agent reads it: a block for its adding, then each change.

    A change's block says its version, when, who and the agent it was made as, then each field
    it changed, from what the field was to what the change made it: what it was is in the change
    (`before`), and what it became is the next change's `before`, or the task's own value when
    no change since touched it. The reason given for it and what that reason got past come last.
    A long value is cut to a line unless `full`.
    """

    def person(pid: object) -> str:
        return names.get(str(pid), str(pid)) if pid else ""

    def heading(*parts: str) -> str:
        return "  ".join(part for part in parts if part)

    gone = "  (removed)" if task.get("removed") else ""
    lines = [f"{task['id']}  {task['title']}{gone}"]
    lines.append(heading("v1", when(task.get("createdAt")), person(task.get("createdBy"))))
    lines.append("    added")
    if not changes:
        lines.append("No change since it was added.")
    for n, change in enumerate(changes):
        who = change.get("byName") or person(change.get("by"))
        who = who or ("the agent" if change.get("setBy") == "agent" else "someone")
        if change.get("as"):
            who += f", as {change['as']}"
        lines.append(heading(f"v{change.get('version')}", when(change.get("at")), who))
        for name, was in (change.get("before") or {}).items():
            later = [c["before"] for c in changes[n + 1 :] if name in (c.get("before") or {})]
            became = later[0][name] if later else task.get(name)
            lines.append(f"    {name}: {change_of(name, was, became, names, full)}")
        for label in ("reason", "overrode"):
            if change.get(label):
                text = " ".join(str(change[label]).split())
                lines.append(f"    {'because' if label == 'reason' else label}: {text}")
    return "\n".join(lines)


def problems(tracker: dict[str, Any]) -> list[str]:
    """Every task that breaks a rule of the process, by name; empty when none does."""
    tasks = [t for t in tracker.get("tasks", []) if not t.get("removed")]
    there = {t["id"] for t in tasks}
    out: list[str] = []
    for t in tasks:
        name = f"{t['id']} ({t['title']})"
        if t["status"] == "doing" and not t.get("doneCheck"):
            out.append(f"{name}: it is being done with no done check")
        if t["status"] in BUILT and t.get("session") and not t.get("result"):
            out.append(f"{name}: {t['session']} finished it with no result")
        out.extend(
            f"{name}: it needs {need}, which is no task in the Tracker"
            for need in t.get("waitsOn", [])
            if need not in there
        )
    return out


def title_of(item: dict[str, Any]) -> str:
    """A queue item as a task's title: its id, then the first sentence of what it is."""
    what = " ".join(str(item.get("what", "")).split())
    first = what.split(". ")[0].rstrip(".")
    return f"{item['id']}: {first}"[:TITLE_MAX] if first else str(item["id"])


def fields_of(
    item: dict[str, Any], goals: dict[str, str] | None = None, folder: str | None = None
) -> dict[str, Any]:
    """A queue item's own fields as a task's, apart from its title and what it needs.

    Its goal is the one its first plan item names ("Goal / Task"). Its `url`, an http or https
    address, is the task's link, or, a path relative to its template's folder, that path read
    against `folder` (none without one); its `reference` (the page that address is) is what the
    link says (`src`); both stay in `queue` too, as all else the item carries does. A text longer
    than the Tracker's field is kept whole in `queue`, under the item's own name for it; a done
    check is never cut, so its field then says where the whole check is. So are capabilities more
    or longer than the field takes: the field holds the first ones, each cut to fit.
    """
    rest = {k: v for k, v in item.items() if k not in OWN}
    waits = item.get("waits_on") or []
    capabilities = [str(c) for c in item.get("capabilities") or []]
    fields: dict[str, Any] = {
        "status": STATUS.get(str(item.get("status")), "todo"),
        "what": str(item.get("what") or "") or None,
        "doneCheck": item.get("done_check") or None,
        "result": item.get("result") or None,
        "capabilities": capabilities,
        "planning": item.get("planning") is True,
        "note": f"Waits on: {'; '.join(map(str, waits))}" if waits else None,
    }
    for name, own in (("what", "what"), ("doneCheck", "done_check"), ("result", "result")):
        text = fields[name]
        if text and len(text) > LIMIT[name]:
            rest[own] = text
            fields[name] = (
                f"Longer than this field holds ({len(text)} characters): the whole check is in "
                "this task's queue, as done_check."
                if name == "doneCheck"
                else text[: LIMIT[name] - 1] + "\u2026"
            )
    if fields["note"] and len(fields["note"]) > LIMIT["note"]:
        fields["note"] = fields["note"][: LIMIT["note"] - 1] + "\u2026"  # whole in queue.waits_on
    if len(capabilities) > NAMES_MAX or any(len(c) > NAME_MAX for c in capabilities):
        rest["capabilities"] = capabilities
        fields["capabilities"] = [
            c if len(c) <= NAME_MAX else c[: NAME_MAX - 1] + "\u2026"
            for c in capabilities[:NAMES_MAX]
        ]
    fields["queue"] = rest
    url = item.get("url")
    link = url.strip() if isinstance(url, str) else ""
    if folder and relative_link(link):
        link = urllib.parse.urljoin(folder, link)
    if web_address(link):
        fields["url"] = link
        reference = item.get("reference")
        if isinstance(reference, str) and reference.strip():
            fields["src"] = cut_to(reference.strip(), SRC_MAX)
    named = [str(p) for p in item.get("plan_items") or [] if " / " in str(p)]
    goal = (goals or {}).get(named[0].split(" / ", 1)[0]) if named else None
    if goal:
        fields["goal"] = goal
    return fields


def web_address(text: str) -> bool:
    """Whether a task's link may be this: an http or https address with a host."""
    if not text or len(text) > URL_MAX or any(c.isspace() for c in text):
        return False
    try:
        parts = urllib.parse.urlsplit(text)
        return parts.scheme in ("http", "https") and bool(parts.hostname)
    except ValueError:
        return False


def relative_link(text: str) -> bool:
    """Whether a task's link is written relative to its template's folder: a path with no scheme
    and no host, not from the root (`playbook.md#wave-0`, `prompts/verify.md`)."""
    if not text or len(text) > URL_MAX or any(c.isspace() for c in text):
        return False
    try:
        parts = urllib.parse.urlsplit(text)
    except ValueError:
        return False
    return not (parts.scheme or parts.netloc) and bool(parts.path) and parts.path[0] != "/"


def template_folder(given: str | None) -> str | None:
    """The template folder a queue's relative links are read against: `given` (`--base-url`),
    else TEMPLATE_BASE_URL, else None; a folder, so its address ends in `/`. Refused when it is
    not an http or https address."""
    folder = (os.environ.get(BASE_ENV, "") if given is None else given).strip()
    if not folder:
        return None
    if not web_address(folder):
        raise Refused(
            f"The template folder (--base-url, else {BASE_ENV}) should be its http or https"
            f" address, not {folder!r}."
        )
    return folder if folder.endswith("/") else folder + "/"


def cut_to(text: str, most: int) -> str:
    """A text cut to fit a field of `most` characters, an ellipsis saying it was."""
    return text if len(text) <= most else text[: most - 1] + "\u2026"


def add_goals(
    tracker: Tracker, wanted: object, live: list[dict[str, Any]], goals: dict[str, str]
) -> list[str]:
    """A queue file's `goals` added to the Tracker, but for those a live goal has by name already.

    Each is an object with a `name` and, if it says them, a goal's own fields (`GOAL_FIELDS`: what
    reaching it means, its dates); anything else it carries is left out. One that gives no `order`
    takes its place in the file, after the live goals, so the road lists them as the file does.
    Every goal is checked for a name before any is added. `goals`, the live goals' ids by name,
    gains each one made. What was done with each, in a line.
    """
    if wanted is None:
        return []
    if not isinstance(wanted, list):
        raise Refused("The queue file's goals should be a list of goals, each with a name.")
    names = [str(g.get("name") or "").strip() if isinstance(g, dict) else "" for g in wanted]
    if "" in names:
        raise Refused(f"Goal {names.index('') + 1} of the queue file has no name.")
    after = max((int(g["order"]) for g in live if isinstance(g.get("order"), int)), default=0)
    log: list[str] = []
    for n, (goal, name) in enumerate(zip(wanted, names, strict=True), 1):
        if name in goals:
            log.append(f"goal {name}: {goals[name]} is it already")
            continue
        body = {k: goal[k] for k in GOAL_FIELDS if k != "name" and not empty(goal.get(k))}
        body["name"] = name
        if "order" not in body and after + n <= ORDER_MAX:
            body["order"] = after + n
        made = tracker.call("POST", "/api/tracker/goals", body)
        goals[name] = made["id"]
        log.append(f"goal {name}: a new goal, {made['id']}")
    return log


def match(
    item: dict[str, Any], tracker: dict[str, Any], taken: set[str] | None = None
) -> dict[str, Any] | None:
    """The task a queue item is, or None when it is to be a task of its own.

    The task that already carries the item's id (a queue pushed before), else the one task whose
    title starts with its id. Never a plan task the item names: several items may name one plan
    task, and one item several, and a plan task holds what people set (`push`). A task another
    item of this push has joined is not joined again.
    """
    taken = taken or set()
    tasks = [t for t in tracker.get("tasks", []) if not t.get("removed") and t["id"] not in taken]
    iid = str(item["id"])
    found: dict[str, Any]
    for found in tasks:
        if (found.get("queue") or {}).get("id") == iid:
            return found
    hits = [t for t in tasks if t["title"].startswith((f"{iid}:", f"{iid} "))]
    if len(hits) != 1:
        return None
    found = hits[0]
    return found


def empty(value: object) -> bool:
    """A field that holds nothing: no value, no words, an empty list or object, or false."""
    return value is None or value is False or value == "" or value == [] or value == {}


def set_by(task: dict[str, Any], name: str, changes: list[dict[str, Any]]) -> str | None:
    """Who set what a task's field holds now: the last change to it, else whoever added the task."""
    who = task.get("createdBy")
    for change in changes:
        if name in (change.get("before") or {}):
            who = change.get("by")
    return who


def gains(
    tracker: Tracker, task: dict[str, Any], fields: dict[str, Any], me: str
) -> dict[str, Any]:
    """What a task that is there takes from its queue item: only what it lacks.

    Each field the task holds nothing in is filled, but for its status and result. Its status
    changes only to done, when the queue says done, the task is not finished yet, and no one but
    this session set where it stands: a status a person set is theirs. The item's result goes
    with it, unless someone else wrote the task's result.
    """
    change = {
        name: value
        for name, value in fields.items()
        if name not in ("status", "result") and not empty(value) and empty(task.get(name))
    }
    if fields["status"] == "done" and task["status"] not in BUILT:
        changes = tracker.changes(task["id"])
        if set_by(task, "status", changes) == me:
            change["status"] = "done"
            if fields["result"] and (
                empty(task.get("result")) or set_by(task, "result", changes) == me
            ):
                change["result"] = fields["result"]
    return change


def push(tracker: Tracker, queue: dict[str, Any], folder: str | None = None) -> list[str]:
    """A queue's goals and items added to the Tracker; what was done with each, in a line.

    The push adds and never takes away. The queue's `goals`, when it has them, come first: each one
    no live goal has by its name is added (`add_goals`). An item joins the task that is already it
    (`match`) or becomes a task of its own, in the goal of the first plan item it names, with the
    plan items kept in its `queue`. A started item is in progress under this session, which may then
    finish it with `done`; a done item is done. A task that was there keeps its status and every
    field that holds something, and gains what it lacks (`gains`). What an item needs is added to
    what its task waits on, once every item has its task; nothing it waits on is taken away. A
    dropped item that is a task is removed with its result as the note; one that is not is left out.
    Run again, nothing is made twice. A link relative to the template's folder is read against
    `folder`; without one it is left unlinked, and the last line says which are.
    """
    before = tracker.everything()
    me = tracker.call("GET", "/api/me")["person"]
    live = [g for g in before.get("goals", []) if not g.get("removed")]
    goals = {g["name"]: g["id"] for g in live}
    ids: dict[str, str] = {}
    unlinked: list[str] = []
    log = add_goals(tracker, queue.get("goals"), live, goals)
    for item in queue["items"]:
        iid = str(item["id"])
        found = match(item, before, set(ids.values()))
        if item.get("status") == DROPPED:
            if found:
                note = str(item.get("result") or "Dropped from the queue.")[:1000]
                path = f"/api/tracker/tasks/{urllib.parse.quote(found['id'])}"
                tracker.call("DELETE", path, {"note": note})
                log.append(f"{iid}: dropped, so {found['id']} is removed")
            else:
                log.append(f"{iid}: dropped, left out")
            continue
        fields = fields_of(item, goals, folder)
        url = item.get("url")
        if folder is None and isinstance(url, str) and relative_link(url.strip()):
            unlinked.append(iid)
        if found is None:
            if fields["status"] == "doing":
                fields.update(session=me["name"], owner=me["id"])
            body = {"title": title_of(item), **{k: v for k, v in fields.items() if not empty(v)}}
            task = tracker.call("POST", "/api/tracker/tasks", body)
            log.append(f"{iid}: a new task, {task['id']}, {task['status']}")
        else:
            change = gains(tracker, found, fields, me["id"])
            task = found
            if change:
                path = f"/api/tracker/tasks/{urllib.parse.quote(found['id'])}"
                task = tracker.call("PATCH", path, {"ifVersion": found["version"], **change})
            said = f"gained {', '.join(sorted(change))}" if change else "holds it already"
            log.append(f"{iid}: {task['id']} ({task['title']}) {said}")
        ids[iid] = task["id"]
    now = {t["id"]: t for t in tracker.everything()["tasks"]}
    for item in queue["items"]:
        task_id = ids.get(str(item["id"]))
        if not task_id:
            continue
        has = list(now[task_id]["waitsOn"])
        adds = [ids[n] for n in item.get("needs", []) if n in ids and ids[n] not in [*has, task_id]]
        if adds:
            path = f"/api/tracker/tasks/{urllib.parse.quote(task_id)}"
            tracker.call(
                "PATCH", path, {"ifVersion": now[task_id]["version"], "waitsOn": has + adds}
            )
    if unlinked:
        log.append(
            "Left unlinked, relative to a template folder this push wasn't given:"
            f" {', '.join(unlinked)}. Push again with --base-url URL (the folder's address), or"
            f" {BASE_ENV} set, to link them."
        )
    return log


def main(argv: list[str]) -> int:
    lines = {usage.split(" ", 1)[0]: line for usage, line in USAGE}
    parser = argparse.ArgumentParser(
        prog="launchpad-tracker", description="A session's way in to its project's Tracker."
    )
    named = argparse.ArgumentParser(add_help=False)
    named.add_argument(
        "--as",
        dest="agent",
        metavar="NAME",
        help="the agent working under the key, kept with each change it makes (else TRACKER_AS)",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    def command(name: str) -> argparse.ArgumentParser:
        line = lines[name]
        return sub.add_parser(
            name, parents=[named], help=line, description=f"{line[0].upper()}{line[1:]}."
        )

    because = "why, kept in the task's history"
    command("next")
    take = command("take")
    take.add_argument("id", nargs="?", metavar="ID")
    take.add_argument(
        "--because",
        metavar="WHY",
        help=f"{because}; with it the Tracker also takes a task that isn't to do, one someone"
        " else has, or one that waits on open tasks",
    )
    done = command("done")
    done.add_argument("id", metavar="ID")
    done.add_argument("--result", required=True, help="the result, in a line")
    done.add_argument(
        "--status",
        choices=BUILT,
        default="done",
        help="leave it ready for QA (qa) or approved instead, where the project has those steps",
    )
    done.add_argument(
        "--because",
        metavar="WHY",
        help=f"{because}; with it the Tracker also takes the task first when it would refuse to",
    )
    status = command("status")
    status.add_argument("id", metavar="ID")
    status.add_argument("status", choices=STATUSES, metavar="STATUS", help=", ".join(STATUSES))
    status.add_argument("--because", metavar="WHY", required=True, help=because)
    status.add_argument(
        "--result",
        metavar="R",
        help="the done check's result, in a line, for qa, approved or done (else the task's own)",
    )
    edit = command("edit")
    edit.add_argument("id", metavar="ID")
    edit.add_argument("--because", metavar="WHY", required=True, help=because)
    clears = '; "" clears it'
    notes = edit.add_mutually_exclusive_group()
    for option, meaning in (
        ("title", "its title"),
        ("what", f"what it is{clears}"),
        (
            "note",
            f"its note, replacing the whole of it{clears}; read it first with show ID, or add to"
            " it with --add-note",
        ),
        ("done_check", f"its done check, the command that says it is finished{clears}"),
    ):
        (notes if option == "note" else edit).add_argument(
            f"--{option.replace('_', '-')}", metavar="T", help=meaning
        )
    notes.add_argument(
        "--add-note",
        metavar="T",
        help="a line added to the end of its note, keeping what is there; refused, nothing"
        " lost, if someone changed the task since it was read",
    )
    history_of = command("history")
    history_of.add_argument("id", metavar="ID")
    history_of.add_argument(
        "--full", action="store_true", help="show each value whole, not cut to a line"
    )
    command("show").add_argument("id", metavar="ID")
    command("check")
    pushed = command("push")
    pushed.add_argument("queue", type=Path, metavar="QUEUE.json")
    pushed.add_argument(
        "--base-url",
        metavar="URL",
        help="the address of the template folder the queue's relative links are written against"
        f" (else {BASE_ENV}; without either they are left unlinked)",
    )
    args = parser.parse_args(argv)
    words: dict[str, str | None] = {}
    if args.command == "edit":
        words = {
            WORDS[option]: given if given.strip() else None
            for option in WORDS
            if (given := getattr(args, option)) is not None
        }
        if args.add_note is not None and not args.add_note.strip():
            edit.error("--add-note needs words to add")
        if not words and args.add_note is None:
            edit.error("say what changes: give --title, --what, --note, --add-note or --done-check")

    try:
        tracker = connect(args.agent)
        if args.command == "next" or (args.command == "take" and not args.id):
            task = tracker.next()
            if task is None:
                print("Nothing is ready.")
                return 0
            if args.command == "take":
                task = tracker.take(task["id"], args.because)
            print(said(task))
        elif args.command == "take":
            print(said(tracker.take(args.id, args.because)))
        elif args.command == "done":
            print(said(tracker.finish(args.id, args.result, args.status, args.because)))
        elif args.command == "status":
            print(said(tracker.move(args.id, args.status, args.because, args.result)))
        elif args.command == "edit":
            task = find(tracker.everything(), args.id)
            if args.add_note is not None:
                # The version read goes with it, so a note changed since is refused, not lost.
                words["note"] = added_to(task, args.add_note.strip())
            print(said(tracker.edit(task, words, args.because)))
        elif args.command == "history":
            everything = tracker.everything()
            task = find(everything, args.id)
            names = everything.get("names") or {}
            print(history(task, tracker.changes(args.id), names, args.full))
        elif args.command == "show":
            print(said(find(tracker.everything(), args.id)))
        elif args.command == "check":
            found = problems(tracker.everything())
            if found:
                print(f"The plan in {tracker.base} has problems:", file=sys.stderr)
                for problem in found:
                    print(f"  - {problem}", file=sys.stderr)
                return 1
        else:
            folder = template_folder(args.base_url)
            for line in push(tracker, json.loads(args.queue.read_text(encoding="utf-8")), folder):
                print(line)
    except Refused as err:
        print(err, file=sys.stderr)
        if err.overridable and args.command in ("take", "done") and args.because is None:
            print(OVERRIDE, file=sys.stderr)
        return 1
    return 0
