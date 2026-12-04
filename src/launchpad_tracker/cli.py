"""The session command line: a project's plan worked on its Tracker, and queue files checked.

    launchpad-tracker COMMAND ...

Each of the Tracker's commands (launchpad_tracker.tracker: next, take, done, status, edit, history,
show, check, push) works the plan on the Tracker at TRACKER_URL with the key in TRACKER_KEY, and
`queue --check QUEUE...` checks queue files (launchpad_tracker.queue). With no command, or one it
doesn't know, it lists them. Standard library only.
"""

from __future__ import annotations

import sys
import textwrap

from launchpad_tracker import queue, tracker


def usage() -> str:
    """Every command, as it is called, and what it does in a line."""

    def listed(call: str, line: str) -> list[str]:
        if len(call) < 32:
            return [f"  {call:<32}{line}"]
        return [f"  {call}", f"  {'':<32}{line}"]

    said = textwrap.fill(
        "A project's plan is kept in its Tracker, and sessions work it with these commands, on the"
        " Tracker at TRACKER_URL with the key in TRACKER_KEY:",
        92,
        break_on_hyphens=False,
    )
    lines = ["usage: launchpad-tracker COMMAND ...", "", said, ""]
    for call, line in tracker.USAGE:
        lines.extend(listed(call, line))
    lines.extend(["", "And a queue file, checked before it is pushed:", ""])
    lines.extend(listed("queue --check QUEUE...", "exit 1 naming every problem in the queues"))
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    """Runs the command `argv` names (the process's arguments when none are given)."""
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ["queue"]:
        return queue.main(argv[1:])
    if argv[:1] and argv[0] in tracker.COMMANDS:
        return tracker.main(argv)
    print(usage(), file=sys.stderr if argv[:1] not in (["-h"], ["--help"]) else sys.stdout)
    return 0 if argv[:1] in (["-h"], ["--help"]) else 2


if __name__ == "__main__":
    sys.exit(main())
