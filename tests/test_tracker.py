"""The session's way in to the Tracker, against a stand-in answering as its API says."""

from __future__ import annotations

import contextlib
import json
import threading
import urllib.parse
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

from launchpad_tracker.cli import main
from launchpad_tracker.tracker import BUILT, STATUSES, Refused, Tracker, problems

KEY = "pmp_" + "a" * 64
SESSION = "studio-1"
ME = "u-studio"  # the session's person id, as /api/me answers it
TODAY = "2026-11-22"  # the day the stand-in dates a result
# The Tracker's words for what a reason does not get past, and for what it does (`overridable`).
NO_CHECK = "It has no done check, so nothing says it is finished."
NOT_TODO = "Only a task that is to do can be taken."
# What the tool says after a refusal a reason would get past.
HINT = 'To do it anyway, give the reason with --because "…": it is kept in the task\'s history.'


class StandIn:
    """A Tracker's tasks and the calls a session makes on them, in memory.

    An agent under the key names itself in X-Tracker-As: each change keeps it (`as`), and a take
    makes the task's session "studio-1 (agent)". A take, a finish that takes first and a status
    of doing get past what a reason (`because`) may: a task that isn't to do, one someone else
    has, one that waits on open tasks. Never one with no done check, removed or proposed.
    """

    def __init__(self) -> None:
        self.goals: list[dict[str, Any]] = [{"id": "g-accounts", "name": "Accounts", "order": 1}]
        self.tasks: list[dict[str, Any]] = []
        self.calls: list[str] = []
        self.bodies: list[Any] = []  # each call's body as sent, None when it had none
        self.agents: list[str | None] = []  # each call's X-Tracker-As, None when it had none
        self.changes: dict[str, list[dict[str, Any]]] = {}
        self.names = {ME: SESSION, "u-person": "Dev Lee"}
        self.minute = 0

    def add(self, **fields: Any) -> dict[str, Any]:
        task = {
            "id": f"t-{len(self.tasks) + 1}",
            "title": "",
            "what": None,
            "goal": None,
            "status": "todo",
            "waitsOn": [],
            "doneCheck": None,
            "result": None,
            "resultOn": None,
            "capabilities": [],
            "session": None,
            "planning": False,
            "queue": {},
            "note": None,
            "version": 1,
            "proposed": False,
            "removed": False,
            "removedNote": None,
            "owner": None,
            "createdAt": "2026-11-30T13:00:00.000Z",
            "createdBy": "u-person",
            **fields,
        }
        self.tasks.append(task)
        return task

    def change(
        self,
        task: dict[str, Any],
        fields: dict[str, Any],
        by: str,
        *,
        agent: str | None = None,
        reason: str | None = None,
        overrode: str | None = None,
    ) -> None:
        """A change kept as the Tracker keeps it: who, as whom, when, why, each field as it was."""
        before = {k: task.get(k) for k, v in fields.items() if task.get(k) != v}
        task.update(fields, version=task["version"] + 1)
        if before:
            self.minute += 1
            self.changes.setdefault(task["id"], []).append(
                {
                    "version": task["version"],
                    "at": f"2026-11-30T14:{self.minute:02d}:30.000Z",
                    "by": by,
                    "byName": self.names.get(by),
                    "as": agent,
                    "setBy": "person",
                    "before": before,
                    "reason": reason,
                    "overrode": overrode,
                }
            )

    def task(self, task_id: str) -> dict[str, Any] | None:
        return next((t for t in self.tasks if t["id"] == task_id), None)

    def read(self) -> dict[str, Any]:
        still = {t["id"] for t in self.tasks if t["status"] not in BUILT and not t["removed"]}
        tasks = [
            {
                **t,
                "ready": t["status"] == "todo"
                and not t["removed"]
                and not t["proposed"]
                and bool(t["doneCheck"])
                and not any(w in still for w in t["waitsOn"]),
            }
            for t in self.tasks
        ]
        return {"goals": self.goals, "tasks": tasks, "names": self.names}

    def take(
        self, task: dict[str, Any], because: object, agent: str | None
    ) -> tuple[int, dict[str, Any]]:
        if because is not None and not (isinstance(because, str) and 0 < len(because) <= 1000):
            return 400, {"error": "Say why in a line of up to 1,000 characters."}
        session = f"{SESSION} ({agent})" if agent else SESSION
        if task["removed"]:
            return 409, {"error": "It's removed already: restore it first."}
        if task["status"] == "doing" and task["session"] == session:
            return 200, task
        if task["proposed"]:
            return 409, {"error": "It's proposed, not in the plan yet."}
        if not task["doneCheck"]:
            return 409, {"error": NO_CHECK}
        refusals = []
        if task["status"] == "doing":
            refusals.append(f"{task['session']} has it.")
        elif task["status"] != "todo":
            refusals.append(NOT_TODO)
        open_needs = [w for w in task["waitsOn"] if (self.task(w) or {})["status"] not in BUILT]
        if open_needs:
            titles = "; ".join((self.task(w) or {})["title"] for w in open_needs)
            refusals.append(f"It waits on: {titles}.")
        if refusals and because is None:
            return 409, {"error": refusals[0], "overridable": True}
        taken = {"status": "doing", "session": session, "owner": ME}
        reason = because if isinstance(because, str) else None
        self.change(
            task, taken, ME, agent=agent, reason=reason, overrode=" ".join(refusals) or None
        )
        return 200, task

    def answer(
        self, method: str, path: str, body: dict[str, Any], agent: str | None = None
    ) -> tuple[int, Any]:
        self.calls.append(f"{method} {path}")
        if agent is not None and not (0 < len(agent) <= 60 and agent.isascii()):
            return 400, {"error": "X-Tracker-As is a name of 1 to 60 printable characters."}
        if method == "GET" and path == "/api/me":
            return 200, {"person": {"id": ME, "name": SESSION, "role": "session"}}
        path, _, query = path.partition("?")
        parts = path.strip("/").split("/")[2:]  # after api/tracker
        if method == "GET" and parts == ["changes"]:
            asked = dict(urllib.parse.parse_qsl(query))
            return 200, {"changes": self.changes.get(asked["id"], [])}
        if method == "GET" and not parts:
            return 200, self.read()
        if method == "GET" and parts == ["next"]:
            return 200, {"task": next((t for t in self.read()["tasks"] if t["ready"]), None)}
        names = body.get("capabilities", [])
        if len(names) > 20 or not all(isinstance(n, str) and 0 < len(n) <= 100 for n in names):
            # The Tracker's own words for a task's capabilities it will not take (`names`).
            return 400, {"error": "Task's capabilities must be a list of up to 20 names."}
        if method == "POST" and parts == ["tasks"]:
            return 201, self.add(**body, createdBy=ME)
        if method == "POST" and parts == ["goals"]:
            if not str(body.get("name") or "").strip():
                return 400, {"error": "Give it a name first."}
            goal = {"id": f"g-{len(self.goals) + 1}", "removed": False, **body}
            self.goals.append(goal)
            return 201, goal
        task = self.task(parts[1]) if len(parts) > 1 and parts[0] == "tasks" else None
        if task is None:
            return 404, {"error": "There's no such item in the Tracker."}
        session = f"{SESSION} ({agent})" if agent else SESSION
        if method == "POST" and parts[2:] == ["take"]:
            return self.take(task, body.get("because"), agent)
        if method == "POST" and parts[2:] == ["finish"]:
            if not body.get("result"):
                return 400, {"error": "Say the result of its done check, in a line."}
            if not task["doneCheck"]:
                return 409, {"error": NO_CHECK}
            if task["status"] != "doing" or task["session"] != session:
                status, taken = self.take(task, body.get("because"), agent)
                if status != 200:
                    return status, taken
            done = {"status": body.get("status", "done"), "result": body["result"]}
            self.change(task, {**done, "resultOn": TODAY}, ME, agent=agent)
            return 200, task
        if method == "POST" and parts[2:] == ["status"]:
            to, because = body.get("status"), body.get("because")
            if to not in STATUSES:
                return 400, {
                    "error": "A task's status is todo, doing, qa, approved, done or decide."
                }
            if not (isinstance(because, str) and 0 < len(because) <= 1000):
                return 400, {"error": "Say why it moves (because), in a line."}
            if to == "doing":
                return self.take(task, because, agent)
            moved: dict[str, Any] = {"status": to}
            if to in ("todo", "decide"):
                moved["session"] = None
            elif not task["doneCheck"]:
                return 409, {"error": NO_CHECK}
            elif body.get("result"):
                moved.update(result=body["result"], resultOn=TODAY)
            elif not task["result"]:
                return 409, {"error": "It has no result yet: say its done check's result."}
            self.change(task, moved, ME, agent=agent, reason=because)
            return 200, task
        if method == "PATCH" and len(parts) == 2:
            because = body.pop("because", None)
            if body.pop("ifVersion", None) != task["version"]:
                return 409, {"error": "It changed since you read it.", "item": task}
            if "title" in body and not body["title"]:
                return 400, {"error": "Give it a name first."}
            check = body.get("doneCheck", task["doneCheck"])
            if task["doneCheck"] and check != task["doneCheck"] and not because:
                return 400, {"error": "Say why its done check changes (because)."}
            self.change(task, body, ME, agent=agent, reason=because)
            return 200, task
        if method == "DELETE" and len(parts) == 2:
            task.update(removed=True, removedNote=body.get("note"), version=task["version"] + 1)
            return 200, task
        return 404, {"error": "No such call."}


@pytest.fixture
def standin(monkeypatch: pytest.MonkeyPatch) -> Iterator[StandIn]:
    state = StandIn()

    class Handler(BaseHTTPRequestHandler):
        def _do(self) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            data = self.rfile.read(length) if length else b""
            state.bodies.append(json.loads(data) if data else None)
            state.agents.append(self.headers.get("X-Tracker-As"))
            body = json.loads(data) if data else {}
            if self.headers.get("Authorization") != f"Bearer {KEY}":
                status, out = 401, {"error": "That key is missing, wrong or revoked."}
            else:
                status, out = state.answer(
                    self.command, self.path, body, self.headers.get("X-Tracker-As")
                )
            data = json.dumps(out).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_GET = do_POST = do_PATCH = do_DELETE = _do

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("TRACKER_URL", f"http://127.0.0.1:{server.server_address[1]}")
    monkeypatch.setenv("TRACKER_KEY", KEY)
    yield state
    server.shutdown()
    server.server_close()


def test_a_session_takes_the_next_task_and_finishes_it_through_the_tracker(
    standin: StandIn, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    check = "npm run test:integration passes"
    tables = standin.add(title="The tables", doneCheck=check, capabilities=["none"])
    pages = standin.add(title="The pages", waitsOn=[tables["id"]], doneCheck="the flow passes")
    bare = standin.add(title="No check yet", waitsOn=[pages["id"]])

    assert main(["next"]) == 0
    out = capsys.readouterr().out
    assert out.splitlines()[0] == "t-1  The tables"
    assert f"Done check: {check}" in out and "Needs: none" in out and "Status: todo" in out

    # What waits on an open task is refused in the Tracker's own words, and a reason would take it.
    assert main(["take", pages["id"]]) == 1
    assert capsys.readouterr().err == f"It waits on: The tables.\n{HINT}\n"

    assert main(["take"]) == 0
    assert "Status: doing, studio-1 has it" in capsys.readouterr().out
    assert main(["done", "t-1", "--result", "87 tests pass in CI"]) == 0
    assert "Last result (2026-11-22): 87 tests pass in CI" in capsys.readouterr().out
    assert [tables["status"], tables["result"]] == ["done", "87 tests pass in CI"]

    assert main(["take"]) == 0  # now the pages are next
    assert capsys.readouterr().out.splitlines()[0] == "t-2  The pages"
    assert main(["done", "t-2", "--result", "It passes"]) == 0
    capsys.readouterr()

    # A task with no done check: shown as needing one, and its take and finish refused, with no
    # reason that gets past it.
    assert main(["show", bare["id"]]) == 0
    assert "Done check: none yet: it needs one before the work" in capsys.readouterr().out
    assert main(["take", bare["id"], "--because", "it is urgent"]) == 1
    assert capsys.readouterr().err == f"{NO_CHECK}\n"
    assert main(["done", bare["id"], "--result", "Works"]) == 1
    assert capsys.readouterr().err == "It has no done check, so nothing says it is finished.\n"

    assert main(["show", "t-2"]) == 0
    assert "Status: done, by studio-1" in capsys.readouterr().out
    assert main(["show", "t-9"]) == 1
    assert capsys.readouterr().err == "There is no task t-9 in the Tracker.\n"
    assert main(["next"]) == 0
    assert capsys.readouterr().out == "Nothing is ready.\n"

    # A wrong key, no key, and an address a key would cross in the clear.
    monkeypatch.setenv("TRACKER_KEY", "pmp_wrong")
    assert main(["next"]) == 1
    assert capsys.readouterr().err == "That key is missing, wrong or revoked.\n"
    monkeypatch.delenv("TRACKER_KEY")
    assert main(["next"]) == 1
    assert "Set TRACKER_URL" in capsys.readouterr().err
    with pytest.raises(Refused, match="never sent in the clear"):
        Tracker("http://203.0.113.10:8004", KEY)
    with pytest.raises(Refused, match="should be the Tracker's address"):
        Tracker("tracker.example.com", KEY)
    assert (
        Tracker("https://tracker.example.com/anything", KEY).base == "https://tracker.example.com"
    )
    with pytest.raises(Refused, match="can't be reached"):
        Tracker("http://127.0.0.1:9", KEY).next()


@contextlib.contextmanager
def serving(handler: type[BaseHTTPRequestHandler]) -> Iterator[str]:
    """A server on this machine answering with `handler`, at the address yielded."""
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()


@pytest.mark.parametrize("code", [301, 302, 303, 307, 308])
@pytest.mark.parametrize("method", ["GET", "POST"])
def test_a_redirect_is_never_followed_so_the_key_stays_with_the_tracker(
    code: int, method: str
) -> None:
    """urllib's own redirect copies every header, the key's among them, to wherever the answer
    points (another host, or plain http after https). The Tracker never redirects, so a redirect
    is refused, naming where it pointed, and nothing reaches the other server."""
    reached: list[str | None] = []  # the Authorization of each call the other server got

    class Elsewhere(BaseHTTPRequestHandler):
        def _do(self) -> None:
            reached.append(self.headers.get("Authorization"))
            data = json.dumps({"task": None, "id": "t-1"}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_GET = do_POST = _do

        def log_message(self, *args: object) -> None:
            pass

    with serving(Elsewhere) as elsewhere:
        target = f"{elsewhere}/api/tracker/next"

        class Redirecting(BaseHTTPRequestHandler):
            def _do(self) -> None:
                self.send_response(code)
                self.send_header("Location", target)
                self.send_header("Content-Length", "0")
                self.end_headers()

            do_GET = do_POST = _do

            def log_message(self, *args: object) -> None:
                pass

        with serving(Redirecting) as tracker_url:
            tracker = Tracker(tracker_url, KEY)
            try:
                tracker.next() if method == "GET" else tracker.take("t-1")
            except Refused as err:
                said: str | None = str(err)
            else:
                said = None

    assert reached == [], "the other server got the call, and the key with it"
    path = "/api/tracker/next" if method == "GET" else "/api/tracker/tasks/t-1/take"
    assert said == (
        f"The Tracker at {tracker_url} answered {method} {path} with a redirect ({code}) to"
        f" {target}. A key never follows a redirect, so nothing was sent there: check that"
        " TRACKER_URL is the Tracker's own address."
    )


def test_a_redirect_on_the_same_server_is_refused_too_and_named_in_full() -> None:
    calls: list[str] = []

    class Moved(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            calls.append(self.path)
            self.send_response(302)
            self.send_header("Location", "/sign-in?next=%2Fapi")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, *args: object) -> None:
            pass

    with serving(Moved) as tracker_url, pytest.raises(Refused) as refused:
        Tracker(tracker_url, KEY).next()
    assert calls == ["/api/tracker/next"], "asked once, and the redirect not followed"
    assert f"with a redirect (302) to {tracker_url}/sign-in?next=%2Fapi." in str(refused.value)
    assert refused.value.overridable is False


def test_check_reads_the_tracker_and_names_what_is_wrong(
    standin: StandIn, capsys: pytest.CaptureFixture[str]
) -> None:
    standin.add(title="Fine", status="doing", doneCheck="make check passes", session=SESSION)
    standin.add(title="A person's done mark", status="done")
    assert main(["check"]) == 0
    assert capsys.readouterr().err == ""

    standin.add(title="No check", status="doing")
    standin.add(title="No result", status="done", doneCheck="x", session=SESSION)
    standin.add(title="Needs nothing real", waitsOn=["t-gone"])
    removed = standin.add(title="Removed", status="doing", removed=True)
    standin.add(title="Needs a removed task", waitsOn=[removed["id"]])
    assert main(["check"]) == 1
    err = capsys.readouterr().err.splitlines()
    assert err[0].startswith("The plan in http://127.0.0.1:") and err[0].endswith(" has problems:")
    assert err[1:] == [
        "  - t-3 (No check): it is being done with no done check",
        "  - t-4 (No result): studio-1 finished it with no result",
        "  - t-5 (Needs nothing real): it needs t-gone, which is no task in the Tracker",
        "  - t-7 (Needs a removed task): it needs t-6, which is no task in the Tracker",
    ]
    assert problems({}) == []


def test_push_adds_a_queue_beside_the_plan_and_keeps_what_people_set(
    standin: StandIn, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    # The plan is in the Tracker already, as people left it: a task two queue items name, which
    # a person set in progress; one whose title starts with an item's id; one a dropped item is.
    standin.goals.append({"id": "g-gone", "name": "Old", "order": 9, "removed": True})
    named = standin.add(title="Sign-in", goal="g-accounts", status="doing", note="A person's note")
    by_id = standin.add(title="ex-2: the roles", waitsOn=["t-1"], capabilities=["a person's"])
    stale = standin.add(title="ex-5: the old importer")
    queue: dict[str, Any] = {
        "repository": "example",
        "items": [
            {
                "id": "ex-1",
                "status": "done",
                "result": "Signing in works (#4)",
                "plan_items": ["Accounts / Sign-in"],
                "what": "People sign in by emailed link.",
                "capabilities": ["none"],
                "done_check": "the sign-in flow passes in CI",
                "asserts": ["a link is sent", "it signs in once"],
            },
            {
                "id": "ex-2",
                "status": "ready",
                "needs": ["ex-1"],
                "what": "Roles. Admin, team and client.",
                "capabilities": ["none"],
                "done_check": "test_roles passes",
            },
            {
                "id": "ex-3",
                "status": "blocked",
                "planning": True,
                "needs": ["ex-1", "ex-2"],
                "waits_on": ["the owner's AWS sign-in"],
                "what": "Plan the deploy.  It needs a server. And a name.",
                "capabilities": ["aws:example"],
                "done_check": "",
                "budget": "no rented machine",
            },
            {"id": "ex-4", "status": "dropped", "capabilities": ["none"], "done_check": ""},
            {
                "id": "ex-5",
                "status": "dropped",
                "result": "Dropped: the import is the Tracker's own.",
                "capabilities": ["none"],
                "done_check": "",
            },
            {
                "id": "ex-6",
                "status": "started",
                "plan_items": ["Accounts / Sign-in", "Old / Anything"],
                "needs": ["ex-1"],
                "what": "Sign-in by passkey",
                "capabilities": ["none"],
                "done_check": "x" * 2001,
                "result": "r" * 1001,
            },
            {
                "id": "ex-7",
                "status": "ready",
                "plan_items": ["Nowhere / Nothing"],
                "what": "Nothing. " + "w" * 4001,
                "capabilities": ["none"],
                "done_check": "test_nothing passes",
            },
        ],
    }
    path = tmp_path / "example.json"
    path.write_text(json.dumps(queue))

    assert main(["push", str(path)]) == 0
    assert capsys.readouterr().out.splitlines() == [
        "ex-1: a new task, t-4, done",
        "ex-2: t-2 (ex-2: the roles) gained doneCheck, queue, what",
        "ex-3: a new task, t-5, decide",
        "ex-4: dropped, left out",
        "ex-5: dropped, so t-3 is removed",
        "ex-6: a new task, t-6, doing",
        "ex-7: a new task, t-7, todo",
    ]
    # The plan's task two items name keeps all it held; each item is a task of its own beside it.
    assert [named["status"], named["doneCheck"], named["note"], named["version"]] == [
        "doing",
        None,
        "A person's note",
        1,
    ], "a plan task several items name is not theirs to change"
    signed = standin.tasks[3]
    assert [signed["title"], signed["goal"], signed["status"], signed["result"]] == [
        "ex-1: People sign in by emailed link",
        "g-accounts",
        "done",
        "Signing in works (#4)",
    ], "in the goal of the plan item it names, done as the queue says"
    assert signed["queue"] == {
        "id": "ex-1",
        "plan_items": ["Accounts / Sign-in"],
        "asserts": ["a link is sent", "it signs in once"],
    }, "whatever else the item carried is kept whole"
    # A task that is the item gains what it lacks and keeps what it held.
    assert [by_id["title"], by_id["status"], by_id["doneCheck"], by_id["capabilities"]] == [
        "ex-2: the roles",
        "todo",
        "test_roles passes",
        ["a person's"],
    ]
    assert by_id["waitsOn"] == ["t-1", "t-4"], "what it needs is added to what it waited on"
    made = standin.tasks[4]
    assert made["title"] == "ex-3: Plan the deploy"
    assert made["what"] == "Plan the deploy.  It needs a server. And a name."
    assert [made["status"], made["planning"], made["doneCheck"], made["waitsOn"]] == [
        "decide",
        True,
        None,
        ["t-4", "t-2"],
    ], "blocked on something outside the plan needs a decision, so it is never ready"
    assert made["note"] == "Waits on: the owner's AWS sign-in"
    assert made["queue"] == {
        "id": "ex-3",
        "waits_on": ["the owner's AWS sign-in"],
        "budget": "no rented machine",
    }
    assert [stale["removed"], stale["removedNote"]] == [
        True,
        "Dropped: the import is the Tracker's own.",
    ]
    # Started, it is this session's to finish; too long for a field, it is kept whole.
    passkey = standin.tasks[5]
    assert [passkey["status"], passkey["session"], passkey["owner"], passkey["goal"]] == [
        "doing",
        SESSION,
        ME,
        "g-accounts",
    ]
    assert passkey["doneCheck"] == (
        "Longer than this field holds (2001 characters): the whole check is in this task's "
        "queue, as done_check."
    )
    assert passkey["queue"]["done_check"] == "x" * 2001
    assert [len(passkey["result"]), passkey["result"][-1]] == [1000, "\u2026"]
    assert passkey["queue"]["result"] == "r" * 1001
    nowhere = standin.tasks[6]
    assert [nowhere["goal"], len(nowhere["what"]), nowhere["queue"]["what"]] == [
        None,
        4000,
        "Nothing. " + "w" * 4001,
    ], "a goal that is not there is none"
    assert len(standin.tasks) == 7, "a dropped item that was no task makes none"

    # Pushed again: each item finds its own task by the id it carries, and nothing is made twice.
    # A field a person changed since is theirs; a status only this session set moves to done.
    queue["items"][1].update(status="done", result="test_roles passes (#9)")
    queue["items"][2].update(status="done", result="Planned (#10)")
    queue["items"][5].update(status="done", result="Passkeys work (#11)")
    queue["items"][6]["done_check"] = "a corrected check"
    path.write_text(json.dumps(queue))
    standin.change(made, {"status": "todo", "result": "The sign-in came"}, "u-person")
    standin.change(nowhere, {"doneCheck": "a person's check"}, "u-person")
    standin.calls.clear()
    assert main(["push", str(path)]) == 0
    assert capsys.readouterr().out.splitlines() == [
        "ex-1: t-4 (ex-1: People sign in by emailed link) holds it already",
        "ex-2: t-2 (ex-2: the roles) holds it already",
        "ex-3: t-5 (ex-3: Plan the deploy) holds it already",
        "ex-4: dropped, left out",
        "ex-5: dropped, left out",
        "ex-6: t-6 (ex-6: Sign-in by passkey) gained result, status",
        "ex-7: t-7 (ex-7: Nothing) holds it already",
    ]
    assert len(standin.tasks) == 7
    assert not [c for c in standin.calls if c.startswith("POST")], "nothing new is made"
    assert [by_id["status"], by_id["result"]] == ["todo", None], (
        "a status a person set (the plan's own task, added by a person) is theirs"
    )
    assert [made["status"], made["result"]] == ["todo", "The sign-in came"], (
        "where a person put a pushed task is theirs to say, not the file's"
    )
    assert [passkey["status"], passkey["result"]] == ["done", "Passkeys work (#11)"]
    assert nowhere["doneCheck"] == "a person's check", "a field a person changed is kept"
    assert main(["check"]) == 1, "the push does not fill in what a person's own task lacks"
    assert "t-1 (Sign-in): it is being done with no done check" in capsys.readouterr().err
    standin.change(named, {"doneCheck": "the sign-in flow passes"}, "u-person")
    assert main(["check"]) == 0


def test_push_keeps_capabilities_the_field_cannot_hold_whole_in_queue(
    standin: StandIn, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    # A queue may say how to tell a capability is there, in words longer than the Tracker's
    # 100 characters a name, or name more than its 20: the field takes what fits, the queue all.
    long = "github: a token set in the repository (gh secret list --repo example/" + "x" * 40 + ")"
    many = [f"key-{n}" for n in range(21)]
    queue = {
        "repository": "example",
        "items": [
            {"id": "ex-1", "status": "ready", "capabilities": [long, "aws:example"]},
            {"id": "ex-2", "status": "ready", "capabilities": many},
            {"id": "ex-3", "status": "ready", "capabilities": ["aws:example"]},
        ],
    }
    path = tmp_path / "queue.json"
    path.write_text(json.dumps(queue))
    assert main(["push", str(path)]) == 0
    assert capsys.readouterr().out.splitlines() == [
        "ex-1: a new task, t-1, todo",
        "ex-2: a new task, t-2, todo",
        "ex-3: a new task, t-3, todo",
    ]
    cut, listed, fits = standin.tasks
    assert cut["capabilities"] == [long[:99] + "…", "aws:example"]
    assert cut["queue"] == {"id": "ex-1", "capabilities": [long, "aws:example"]}
    assert [listed["capabilities"], listed["queue"]["capabilities"]] == [many[:20], many]
    assert [fits["capabilities"], fits["queue"]] == [["aws:example"], {"id": "ex-3"}], (
        "capabilities that fit are the field's alone"
    )


def test_done_marks_the_task_done(
    standin: StandIn, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    # The agent manages the process (the owner, 2026-11-24): `done` marks the task done, and
    # `--status` leaves it ready for QA or approved where a project has those steps.
    tables = standin.add(title="The tables", doneCheck="the tests pass")
    pages = standin.add(title="The pages", doneCheck="the flow passes")
    keys = standin.add(title="The keys", doneCheck="they turn")
    for task in (tables, pages, keys):
        assert main(["take", task["id"]]) == 0
    assert main(["done", tables["id"], "--result", "87 tests pass"]) == 0
    assert main(["done", pages["id"], "--result", "It passes", "--status", "qa"]) == 0
    assert main(["done", keys["id"], "--result", "They turn", "--status", "approved"]) == 0
    assert [t["status"] for t in (tables, pages, keys)] == ["done", "qa", "approved"]
    assert "Status: approved, by studio-1" in capsys.readouterr().out
    with pytest.raises(SystemExit):
        main(["done", keys["id"], "--result", "x", "--status", "todo"])
    capsys.readouterr()

    # A queue's done item is pushed as done, with its result.
    queue = {
        "repository": "example",
        "items": [
            {
                "id": "ex-1",
                "status": "done",
                "result": "test_sign_in passes (#7)",
                "what": "Sign-in",
                "capabilities": ["none"],
                "done_check": "test_sign_in passes",
            },
        ],
    }
    path = tmp_path / "queue.json"
    path.write_text(json.dumps(queue))
    assert main(["push", str(path)]) == 0
    assert "ex-1: a new task, t-4, done\n" in capsys.readouterr().out
    made = standin.tasks[3]
    assert [made["status"], made["result"]] == ["done", "test_sign_in passes (#7)"]


def test_an_agent_names_itself_and_the_tracker_keeps_the_name(
    standin: StandIn, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    # Several agents work under one key (the owner, 2026-11-30: agents are first class); each
    # names itself with --as, else TRACKER_AS, and no name is sent when neither says one.
    tables = standin.add(title="The tables", doneCheck="the tests pass")
    assert main(["next"]) == 0
    monkeypatch.setenv("TRACKER_AS", "")
    assert main(["next"]) == 0
    assert standin.agents == [None, None], "no name, no header"
    capsys.readouterr()

    assert main(["take", tables["id"], "--as", " builder-2 "]) == 0
    assert "Status: doing, studio-1 (builder-2) has it" in capsys.readouterr().out
    assert [tables["session"], standin.agents[-1]] == ["studio-1 (builder-2)", "builder-2"]
    assert standin.changes[tables["id"]][-1]["as"] == "builder-2"

    # Another agent under the same key is someone else: its finish is refused, a reason away.
    monkeypatch.setenv("TRACKER_AS", "builder-3")
    assert main(["done", tables["id"], "--result", "87 tests pass"]) == 1
    assert capsys.readouterr().err == f"studio-1 (builder-2) has it.\n{HINT}\n"
    assert standin.agents[-1] == "builder-3"
    assert main(["done", tables["id"], "--result", "87 tests pass", "--as", "builder-2"]) == 0
    assert "Status: done, by studio-1 (builder-2)" in capsys.readouterr().out
    assert standin.agents[-1] == "builder-2", "--as names it over TRACKER_AS"

    # A name the Tracker would refuse is refused here, before anything is sent.
    sent = len(standin.calls)
    for bad in ["", "   ", "x" * 61, "bé", "tab\there"]:
        assert main(["next", "--as", bad]) == 1
        err = capsys.readouterr().err
        assert err.startswith("An agent's name (--as, or TRACKER_AS) is 1 to 60 characters,")
        assert err.endswith(f"{bad!r} isn't.\n")
    monkeypatch.setenv("TRACKER_AS", "bé")
    assert main(["next"]) == 1
    assert "1 to 60 characters" in capsys.readouterr().err
    assert len(standin.calls) == sent, "a bad name sends nothing"
    assert main(["next", "--as", "x" * 60]) == 0, "60 characters is a name"
    assert standin.agents[-1] == "x" * 60


def test_a_reason_takes_what_the_tracker_would_refuse_and_the_change_keeps_it(
    standin: StandIn, capsys: pytest.CaptureFixture[str]
) -> None:
    undecided = standin.add(title="The design", status="decide", doneCheck="the page passes")
    first = standin.add(title="The tables", doneCheck="the tests pass")
    waiting = standin.add(title="The pages", waitsOn=[first["id"]], doneCheck="the flow passes")
    theirs = standin.add(title="The keys", status="doing", session="dev", doneCheck="they turn")

    # Refused in the Tracker's own words, with the way past it; a take with no reason sends no
    # body, as it always has.
    for task, said in [
        (undecided, NOT_TODO),
        (waiting, "It waits on: The tables."),
        (theirs, "dev has it."),
    ]:
        assert main(["take", task["id"]]) == 1
        assert capsys.readouterr().err == f"{said}\n{HINT}\n"
        assert standin.bodies[-1] is None
    assert [undecided["status"], waiting["status"], theirs["session"]] == ["decide", "todo", "dev"]

    why = "the owner decided to build ahead of the design"
    assert main(["take", undecided["id"], "--because", why]) == 0
    assert standin.bodies[-1] == {"because": why}
    assert [undecided["status"], undecided["session"]] == ["doing", SESSION]
    kept = standin.changes[undecided["id"]][-1]
    assert [kept["reason"], kept["overrode"]] == [why, NOT_TODO]
    assert main(["take", waiting["id"], "--because", "the tables are as good as done"]) == 0
    assert standin.changes[waiting["id"]][-1]["overrode"] == "It waits on: The tables."
    assert waiting["waitsOn"] == [first["id"]], "its waits stay listed"
    assert main(["take", theirs["id"], "--because", "dev is away this week"]) == 0
    assert theirs["session"] == SESSION
    capsys.readouterr()

    # done takes a task first when this session doesn't have it: two changes, and a reason gets
    # past a refusal there too.
    assert main(["done", first["id"], "--result", "87 tests pass"]) == 0
    assert standin.bodies[-1] == {"result": "87 tests pass", "status": "done"}
    assert [c["before"]["status"] for c in standin.changes[first["id"]]] == ["todo", "doing"]
    assert first["status"] == "done"
    later = standin.add(title="The report", status="decide", doneCheck="it reads well")
    assert main(["done", later["id"], "--result", "It reads well"]) == 1
    assert capsys.readouterr().err == f"{NOT_TODO}\n{HINT}\n"
    assert later["status"] == "decide"
    why = "written and read before anyone took it"
    assert main(["done", later["id"], "--result", "It reads well", "--because", why]) == 0
    assert standin.bodies[-1] == {"result": "It reads well", "status": "done", "because": why}
    taken, finished = standin.changes[later["id"]]
    assert [taken["reason"], taken["overrode"], finished["before"]["status"]] == [
        why,
        NOT_TODO,
        "doing",
    ]
    assert [later["status"], later["result"]] == ["done", "It reads well"]
    with pytest.raises(SystemExit):
        main(["done", later["id"]])  # a finish says its result
    capsys.readouterr()


def test_status_moves_a_task_anywhere_and_says_why(
    standin: StandIn, capsys: pytest.CaptureFixture[str]
) -> None:
    task = standin.add(title="The tables", doneCheck="the tests pass")
    bare = standin.add(title="No check yet")
    with pytest.raises(SystemExit):
        main(["status", task["id"], "qa"])  # no reason
    with pytest.raises(SystemExit):
        main(["status", task["id"], "proposed", "--because", "x"])
    capsys.readouterr()

    # A finished status needs a result, given or the task's own, and a done check.
    assert main(["status", task["id"], "qa", "--because", "built by hand"]) == 1
    assert capsys.readouterr().err == "It has no result yet: say its done check's result.\n"
    assert main(["status", bare["id"], "done", "--because", "x", "--result", "It works"]) == 1
    assert capsys.readouterr().err == f"{NO_CHECK}\n"

    why = "merged by hand while the Tracker was down"
    assert main(["status", task["id"], "done", "--because", why, "--result", "CI green"]) == 0
    assert "Last result (2026-11-22): CI green" in capsys.readouterr().out
    assert standin.bodies[-1] == {"status": "done", "because": why, "result": "CI green"}
    assert standin.changes[task["id"]][-1]["reason"] == why
    assert main(["status", task["id"], "todo", "--because", "the flow broke again"]) == 0
    assert "Status: todo" in capsys.readouterr().out
    assert main(["status", task["id"], "doing", "--because", "fixing it", "--as", "fixer"]) == 0
    assert "Status: doing, studio-1 (fixer) has it" in capsys.readouterr().out
    assert main(["status", task["id"], "decide", "--because", "the owner must choose"]) == 0
    assert [task["status"], task["session"]] == ["decide", None], "decide leaves it no one's"
    assert main(["status", task["id"], "approved", "--because", "the client signed it off"]) == 0
    assert [task["status"], task["result"]] == ["approved", "CI green"], "its own result"
    assert main(["status", "t-9", "todo", "--because", "x"]) == 1
    assert capsys.readouterr().err == "There's no such item in the Tracker.\n"


def test_edit_changes_a_tasks_words_and_says_why(
    standin: StandIn, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    task = standin.add(title="The tables", doneCheck="pytest passes", note="Old note")
    for refused in (
        ["edit", task["id"], "--because", "nothing said"],
        ["edit", task["id"], "--note", "no reason"],
    ):
        with pytest.raises(SystemExit) as stopped:
            main(refused)
        assert stopped.value.code == 2
    assert "say what changes" in capsys.readouterr().err
    assert standin.calls == [], "a usage error sends nothing"

    assert main(["edit", "t-9", "--because", "x", "--note", "n"]) == 1
    assert capsys.readouterr().err == "There is no task t-9 in the Tracker.\n"

    why = "the check named the wrong suite"
    args = ["edit", task["id"], "--because", why, "--done-check", "npm test passes", "--note", ""]
    assert main(args) == 0
    assert "Done check: npm test passes" in capsys.readouterr().out
    assert standin.bodies[-1] == {
        "ifVersion": 1,
        "note": None,
        "doneCheck": "npm test passes",
        "because": why,
    }, "the version read, the fields by the Tracker's names, an empty one cleared, the reason"
    assert [task["doneCheck"], task["note"], task["version"]] == ["npm test passes", None, 2]
    assert standin.changes[task["id"]][-1]["reason"] == why
    assert main(["edit", task["id"], "--because", "x", "--title", " "]) == 1
    assert capsys.readouterr().err == "Give it a name first.\n"

    # Someone changes it between the read and the edit: refused, and nothing is overwritten.
    read = Tracker.everything

    def read_then_a_person_changes_it(self: Tracker) -> dict[str, Any]:
        found = read(self)
        standin.change(task, {"what": "A person's words"}, "u-person")
        return found

    monkeypatch.setattr(Tracker, "everything", read_then_a_person_changes_it)
    assert main(["edit", task["id"], "--because", "x", "--what", "Mine"]) == 1
    assert capsys.readouterr().err == "It changed since you read it.\n"
    assert task["what"] == "A person's words"


def test_show_gives_what_an_agent_reads_before_an_edit(
    standin: StandIn, capsys: pytest.CaptureFixture[str]
) -> None:
    long_note = "Waiting on the owner's answer about the venue. " * 15  # past history's cut
    task = standin.add(
        title="The tables",
        doneCheck="pytest passes",
        status="doing",
        session="studio-2",
        result="3 of 5 pass",
        resultOn="2026-11-29",
        note=long_note,
    )
    assert main(["show", task["id"]]) == 0
    out = capsys.readouterr().out
    assert f"Note: {long_note}" in out.splitlines(), "the note whole, not cut"
    assert "Status: doing, studio-2 has it" in out
    assert "Last result (2026-11-29): 3 of 5 pass" in out

    lines = standin.add(title="The pages", doneCheck="it passes", note="First.\nSecond.")
    assert main(["show", lines["id"]]) == 0
    assert capsys.readouterr().out.splitlines()[-3:] == ["Note:", "First.", "Second."]
    bare = standin.add(title="No note", doneCheck="it passes")
    assert main(["show", bare["id"]]) == 0
    assert "Note" not in capsys.readouterr().out


def test_add_note_keeps_the_note_and_adds_to_its_end(
    standin: StandIn, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    task = standin.add(title="The tables", doneCheck="pytest passes", note="Old note")
    assert main(["edit", task["id"], "--because", "found more", "--add-note", " New line "]) == 0
    assert "Note:\nOld note\nNew line" in capsys.readouterr().out
    assert standin.bodies[-1] == {
        "ifVersion": 1,
        "note": "Old note\nNew line",
        "because": "found more",
    }, "the version read goes with it"
    assert standin.changes[task["id"]][-1]["before"] == {"note": "Old note"}

    empty = standin.add(title="No note yet", doneCheck="it passes")
    assert main(["edit", empty["id"], "--because", "x", "--add-note", "Only line"]) == 0
    assert empty["note"] == "Only line"
    capsys.readouterr()

    # --note and --add-note together, or nothing to add: a usage error that sends nothing.
    sent = len(standin.calls)
    for refused in (
        ["edit", task["id"], "--because", "x", "--note", "a", "--add-note", "b"],
        ["edit", task["id"], "--because", "x", "--add-note", "  "],
    ):
        with pytest.raises(SystemExit) as stopped:
            main(refused)
        assert stopped.value.code == 2
    capsys.readouterr()
    assert len(standin.calls) == sent

    # Too long with it added: refused before anything is sent, the note as it was.
    sent = len(standin.calls)
    assert main(["edit", task["id"], "--because", "x", "--add-note", "n" * 990]) == 1
    assert "a note holds 1000" in capsys.readouterr().err
    assert standin.calls[sent:] == ["GET /api/tracker"]
    assert task["note"] == "Old note\nNew line"

    # Someone changes the note between the read and the edit: refused, their words kept.
    read = Tracker.everything

    def read_then_a_person_changes_it(self: Tracker) -> dict[str, Any]:
        found = read(self)
        standin.change(task, {"note": "A person's note"}, "u-person")
        return found

    monkeypatch.setattr(Tracker, "everything", read_then_a_person_changes_it)
    assert main(["edit", task["id"], "--because", "x", "--add-note", "Mine"]) == 1
    assert capsys.readouterr().err == "It changed since you read it.\n"
    assert task["note"] == "A person's note"


def test_edit_help_says_note_replaces_it(capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit):
        main(["edit", "--help"])
    out = " ".join(capsys.readouterr().out.split())
    assert "replacing the whole of it" in out and "show ID" in out and "--add-note" in out


def test_history_full_shows_each_value_whole(
    standin: StandIn, capsys: pytest.CaptureFixture[str]
) -> None:
    old = "Asked the owner about the venue; " * 6 + "end."
    task = standin.add(title="The tables", doneCheck="it passes", note=old, createdBy=ME)
    standin.change(task, {"note": "Line one.\nLine two."}, "u-person")
    assert main(["history", task["id"]]) == 0
    cut_line = capsys.readouterr().out.splitlines()[-1]
    assert cut_line.endswith("Line one. Line two.") and "end." not in cut_line
    assert main(["history", task["id"], "--full"]) == 0
    assert capsys.readouterr().out.splitlines()[3:] == [
        "v2  2026-11-30 14:01 UTC  Dev Lee",
        f"    note: {old} → Line one.",
        "      Line two.",
    ]


def test_history_says_who_changed_what_when_and_why(
    standin: StandIn, capsys: pytest.CaptureFixture[str]
) -> None:
    task = standin.add(title="The tables", status="decide", doneCheck="the tests pass")
    standin.change(task, {"title": "The tables, all of them"}, "u-person")
    why = "the owner decided to build ahead of the design"
    assert main(["take", task["id"], "--as", "builder-2", "--because", why]) == 0
    assert main(["done", task["id"], "--as", "builder-2", "--result", "87 tests pass"]) == 0
    capsys.readouterr()
    assert main(["history", task["id"]]) == 0
    assert capsys.readouterr().out.splitlines() == [
        "t-1  The tables, all of them",
        "v1  2026-11-30 13:00 UTC  Dev Lee",
        "    added",
        "v2  2026-11-30 14:01 UTC  Dev Lee",
        "    title: The tables → The tables, all of them",
        "v3  2026-11-30 14:02 UTC  studio-1, as builder-2",
        "    status: decide → doing",
        "    session: none → studio-1 (builder-2)",
        "    owner: none → studio-1",
        f"    because: {why}",
        f"    overrode: {NOT_TODO}",
        "v4  2026-11-30 14:03 UTC  studio-1, as builder-2",
        "    status: doing → done",
        "    result: none → 87 tests pass",
        "    resultOn: none → 2026-11-22",
    ]

    # Untouched since it was added; then a long text, a list, and the agent's own change.
    other = standin.add(title="The pages", createdBy=ME)
    assert main(["history", other["id"]]) == 0
    assert capsys.readouterr().out.splitlines()[1:] == [
        "v1  2026-11-30 13:00 UTC  studio-1",
        "    added",
        "No change since it was added.",
    ]
    standin.change(other, {"what": "w " * 80, "waitsOn": ["t-1"]}, "u-person")
    standin.changes[other["id"]].append(
        {"version": 3, "at": "nonsense", "by": None, "setBy": "agent", "before": {"note": None}}
    )
    other.update(note="The agent's note", version=3)
    assert main(["history", other["id"]]) == 0
    assert capsys.readouterr().out.splitlines()[3:] == [
        "v2  2026-11-30 14:04 UTC  Dev Lee",
        f"    what: none → {('w ' * 50)[:99]}…",
        '    waitsOn: [] → ["t-1"]',
        "v3  nonsense  the agent",
        "    note: none → The agent's note",
    ]

    # A long done check changed near its end: shown from a little before where the two differ.
    check = "make verify-api && cd api && uv run pytest -q tests/test_listings.py && cd .. && "
    old_check = check + "pnpm --filter @northwind/web exec playwright test "
    old_check += "e2e/admin-listings.spec.ts"
    new_check = old_check.replace("admin-listings", "listings-admin")
    listings = standin.add(title="nw-11: Listings", doneCheck=old_check, createdBy=ME)
    standin.change(listings, {"doneCheck": new_check}, ME)
    assert main(["history", listings["id"]]) == 0
    line = capsys.readouterr().out.splitlines()[-1]
    assert line == (
        "    doneCheck: …@northwind/web exec playwright test e2e/admin-listings.spec.ts"
        " → …@northwind/web exec playwright test e2e/listings-admin.spec.ts"
    ), line
    assert main(["history", "t-9"]) == 1
    assert capsys.readouterr().err == "There is no task t-9 in the Tracker.\n"


def test_push_makes_the_queue_files_goals_once_and_puts_each_item_in_its_goal(
    standin: StandIn, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    # A template's plan: goals of its own, one the Tracker has already, and items in them.
    standin.goals.append({"id": "g-gone", "name": "Waves", "order": 7, "removed": True})
    queue: dict[str, Any] = {
        "goals": [
            {"name": "Accounts", "means": "Not this: the goal is there already."},
            {
                "name": "Inventory",
                "means": "Every key is a finding.",
                "from": "2027-01-04",
                "to": "2027-01-29",
                "owner": "not a goal's field",
            },
            {"name": " Waves ", "order": 3},
        ],
        "items": [
            {
                "id": "inv-1",
                "status": "ready",
                "plan_items": ["Inventory / Repositories"],
                "what": "List the repositories.",
                "capabilities": ["none"],
                "done_check": "the inventory passes its check",
            },
            {
                "id": "wave-1",
                "status": "ready",
                "plan_items": ["Waves / Wave 1"],
                "needs": ["inv-1"],
                "what": "Change what the inventory found.",
                "capabilities": ["none"],
                "done_check": "each finding's task is done",
            },
            {
                "id": "acc-1",
                "status": "ready",
                "plan_items": ["Accounts / Keys"],
                "what": "Keys.",
                "capabilities": ["none"],
                "done_check": "test_keys passes",
            },
        ],
    }
    path = tmp_path / "plan.json"
    path.write_text(json.dumps(queue))

    assert main(["push", str(path)]) == 0
    out = capsys.readouterr().out.splitlines()
    assert out[:3] == [
        "goal Accounts: g-accounts is it already",
        "goal Inventory: a new goal, g-3",
        "goal Waves: a new goal, g-4",
    ]
    assert out[3:] == [
        "inv-1: a new task, t-1, todo",
        "wave-1: a new task, t-2, todo",
        "acc-1: a new task, t-3, todo",
    ]
    added = [
        b
        for c, b in zip(standin.calls, standin.bodies, strict=True)
        if c == "POST /api/tracker/goals"
    ]
    assert added == [
        {
            "name": "Inventory",
            "means": "Every key is a finding.",
            "from": "2027-01-04",
            "to": "2027-01-29",
            "order": 3,
        },
        {"name": "Waves", "order": 3},
    ], "a goal's own fields alone, its place the file's after the live goals' unless it says"
    assert [t["goal"] for t in standin.tasks] == ["g-3", "g-4", "g-accounts"]

    # Pushed again: no goal is made twice, no task either.
    sent = len(standin.calls)
    assert main(["push", str(path)]) == 0
    assert "POST /api/tracker/goals" not in standin.calls[sent:]
    assert "POST /api/tracker/tasks" not in standin.calls[sent:]
    assert capsys.readouterr().out.splitlines()[:3] == [
        "goal Accounts: g-accounts is it already",
        "goal Inventory: g-3 is it already",
        "goal Waves: g-4 is it already",
    ]


@pytest.mark.parametrize(
    ("goals", "said"),
    [
        ([{"name": "Inventory"}, {"means": "no name"}], "Goal 2 of the queue file has no name."),
        ([{"name": "  "}], "Goal 1 of the queue file has no name."),
        (["Inventory"], "Goal 1 of the queue file has no name."),
        (
            {"name": "Inventory"},
            "The queue file's goals should be a list of goals, each with a name.",
        ),
    ],
)
def test_a_goal_with_no_name_is_refused_before_anything_is_made(
    standin: StandIn, capsys: pytest.CaptureFixture[str], tmp_path: Path, goals: Any, said: str
) -> None:
    path = tmp_path / "plan.json"
    path.write_text(json.dumps({"goals": goals, "items": []}))
    assert main(["push", str(path)]) == 1
    assert capsys.readouterr().err.strip() == said
    assert not [c for c in standin.calls if c.startswith("POST")]


def test_push_makes_an_items_url_its_tasks_link_and_its_reference_what_the_link_says(
    standin: StandIn, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    page = "https://docs.example/templates/plan/playbook.md"
    item = {"status": "ready", "capabilities": ["none"], "done_check": "it holds"}
    queue = {
        "items": [
            {**item, "id": "a-1", "url": page, "reference": "playbook.md"},
            {**item, "id": "a-2", "url": f"  {page}  "},
            {**item, "id": "a-3", "url": "ftp://files.example/plan", "reference": "plan"},
            {**item, "id": "a-4", "url": "not an address"},
            {**item, "id": "a-5", "url": "https://" + "x" * 2000 + ".example"},
            {**item, "id": "a-6", "url": page, "reference": "r" * 501},
        ]
    }
    path = tmp_path / "plan.json"
    path.write_text(json.dumps(queue))
    assert main(["push", str(path)]) == 0
    capsys.readouterr()
    shown = [(t.get("url"), t.get("src")) for t in standin.tasks]
    assert shown == [
        (page, "playbook.md"),
        (page, None),
        (None, None),
        (None, None),
        (None, None),
        (page, "r" * 499 + "…"),
    ]
    assert [t["queue"].get("url") for t in standin.tasks] == [i["url"] for i in queue["items"]], (
        "the item's url stays in its queue, as everything else it carried"
    )

    # A task pushed before it had a link gains it; one that holds a link keeps its own.
    standin.tasks[2].update(queue={"id": "a-3"})
    standin.tasks[0].update(url="https://people.example/their-own", src="Theirs")
    standin.tasks[1].update(url=None)
    assert main(["push", str(path)]) == 0
    assert (standin.tasks[0]["url"], standin.tasks[0]["src"]) == (
        "https://people.example/their-own",
        "Theirs",
    )
    assert standin.tasks[1]["url"] == page


# Relative links: a template's plan names its pages relative to its own folder, and push links each
# to the folder it is given (--base-url, else TEMPLATE_BASE_URL).
RELATIVE = [
    ("r-1", "playbook.md#wave-0", "playbook.md"),
    ("r-2", "prompts/verify.md", None),
    ("r-3", "https://docs.example/elsewhere.md", None),
    ("r-4", "../_blank/reference/example.md", None),
]


def relative_queue(tmp_path: Path, name: str = "plan.json", prefix: str = "") -> Path:
    item = {"status": "ready", "capabilities": ["none"], "done_check": "it holds"}
    items = [
        {**item, "id": prefix + iid, "url": url, **({"reference": ref} if ref else {})}
        for iid, url, ref in RELATIVE
    ]
    path = tmp_path / name
    path.write_text(json.dumps({"items": items}))
    return path


def test_push_links_a_relative_url_to_the_template_folder_it_is_given(
    standin: StandIn,
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("TEMPLATE_BASE_URL", raising=False)
    path = relative_queue(tmp_path)
    folder = "https://templates.example/pqc-migration"  # a folder, with or without its last /
    assert main(["push", str(path), "--base-url", folder]) == 0
    assert [(t.get("url"), t.get("src")) for t in standin.tasks] == [
        ("https://templates.example/pqc-migration/playbook.md#wave-0", "playbook.md"),
        ("https://templates.example/pqc-migration/prompts/verify.md", None),
        ("https://docs.example/elsewhere.md", None),
        ("https://templates.example/_blank/reference/example.md", None),
    ]
    assert [t["queue"]["url"] for t in standin.tasks] == [url for _, url, _ in RELATIVE], (
        "the item's own url stays in its queue"
    )
    assert "unlinked" not in capsys.readouterr().out


def test_push_takes_the_folder_from_template_base_url_and_the_option_before_it(
    standin: StandIn,
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("TEMPLATE_BASE_URL", "https://setting.example/t/")
    assert main(["push", str(relative_queue(tmp_path))]) == 0
    assert standin.tasks[1]["url"] == "https://setting.example/t/prompts/verify.md"
    again = relative_queue(tmp_path, "again.json", prefix="b")
    assert main(["push", str(again), "--base-url", "https://option.example/t/"]) == 0
    assert standin.tasks[5]["url"] == "https://option.example/t/prompts/verify.md"
    capsys.readouterr()


def test_push_without_a_folder_leaves_a_relative_link_unlinked_and_says_so(
    standin: StandIn,
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("TEMPLATE_BASE_URL", raising=False)
    path = relative_queue(tmp_path)
    assert main(["push", str(path)]) == 0
    said = capsys.readouterr().out.splitlines()
    assert [t.get("url") for t in standin.tasks] == [
        None,
        None,
        "https://docs.example/elsewhere.md",
        None,
    ]
    assert said[-1] == (
        "Left unlinked, relative to a template folder this push wasn't given: r-1, r-2, r-4."
        " Push again with --base-url URL (the folder's address), or TEMPLATE_BASE_URL set,"
        " to link them."
    )
    # Pushed again with the folder, each task gains its link.
    assert main(["push", str(path), "--base-url", "https://templates.example/pqc/"]) == 0
    assert [t.get("url") for t in standin.tasks] == [
        "https://templates.example/pqc/playbook.md#wave-0",
        "https://templates.example/pqc/prompts/verify.md",
        "https://docs.example/elsewhere.md",
        "https://templates.example/_blank/reference/example.md",
    ]
    assert "unlinked" not in capsys.readouterr().out


@pytest.mark.parametrize(
    "folder", ["templates/pqc", "ftp://files.example/t/", "https://", "https://a b.example/"]
)
def test_a_folder_that_is_not_a_web_address_is_refused_before_anything_is_sent(
    standin: StandIn,
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    folder: str,
) -> None:
    monkeypatch.delenv("TEMPLATE_BASE_URL", raising=False)
    assert main(["push", str(relative_queue(tmp_path)), "--base-url", folder]) == 1
    assert capsys.readouterr().err.strip() == (
        "The template folder (--base-url, else TEMPLATE_BASE_URL) should be its http or https"
        f" address, not {folder!r}."
    )
    assert standin.calls == [], "nothing is sent"
