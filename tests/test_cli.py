from collections.abc import Callable

import pytest

from launchpad_tracker import cli, queue, tracker


def test_every_command_is_listed_when_none_is_given(capsys: pytest.CaptureFixture[str]) -> None:
    assert cli.main([]) == 2
    err = capsys.readouterr().err
    assert err.startswith("usage: launchpad-tracker COMMAND ...\n")
    for command in tracker.COMMANDS:
        assert f"\n  {command}" in err, command
    assert "\n  queue --check QUEUE..." in err
    assert "TRACKER_URL" in err and "TRACKER_KEY" in err


@pytest.mark.parametrize("given", [["-h"], ["--help"]])
def test_help_lists_them_on_stdout_and_succeeds(
    given: list[str], capsys: pytest.CaptureFixture[str]
) -> None:
    assert cli.main(given) == 0
    out, err = capsys.readouterr()
    assert out.startswith("usage: launchpad-tracker COMMAND ...\n") and err == ""


def test_a_command_it_does_not_know_is_refused_with_the_list(
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert cli.main(["init"]) == 2
    assert capsys.readouterr().err.startswith("usage: launchpad-tracker COMMAND ...\n")


def test_a_long_command_is_listed_on_a_line_of_its_own() -> None:
    long = next(call for call, _ in tracker.USAGE if len(call) >= 32)
    lines = cli.usage().splitlines()
    at = lines.index(f"  {long}")
    assert lines[at + 1].startswith(" " * 34)


def test_each_command_goes_to_its_module(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[str, list[str]]] = []

    def called(name: str, code: int) -> Callable[[list[str]], int]:
        def run(argv: list[str]) -> int:
            calls.append((name, argv))
            return code

        return run

    monkeypatch.setattr(queue, "main", called("queue", 3))
    monkeypatch.setattr(tracker, "main", called("tracker", 4))
    assert cli.main(["queue", "--check", "q.json"]) == 3
    assert cli.main(["next"]) == 4
    assert cli.main(["push", "q.json"]) == 4
    assert calls == [
        ("queue", ["--check", "q.json"]),
        ("tracker", ["next"]),
        ("tracker", ["push", "q.json"]),
    ]


def test_with_no_list_it_reads_the_process_arguments(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr("sys.argv", ["launchpad-tracker", "--help"])
    assert cli.main() == 0
    assert capsys.readouterr().out.startswith("usage: launchpad-tracker COMMAND ...")
