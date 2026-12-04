import json
from pathlib import Path

import pytest

from launchpad_tracker.cli import main
from launchpad_tracker.queue import problems


def item(iid: str = "a-1", **fields: object) -> dict[str, object]:
    base: dict[str, object] = {
        "id": iid,
        "status": "ready",
        "what": "Something to do.",
        "capabilities": ["none"],
        "done_check": "make check passes",
    }
    return base | fields


def queue(*items: dict[str, object]) -> dict[str, object]:
    return {"repository": "a", "items": list(items)}


def without(field: str) -> dict[str, object]:
    return {key: value for key, value in item().items() if key != field}


def test_a_well_formed_queue_has_no_problems() -> None:
    assert problems(queue(item("a-1"), item("a-2", status="blocked", needs=["a-1"]))) == []


@pytest.mark.parametrize("field", ["done_check", "id", "status", "capabilities"])
def test_a_queue_item_without_a_done_check_is_refused(field: str) -> None:
    found = problems(queue(without(field)))
    assert len(found) == 1
    assert field in found[0]


def test_a_ready_item_whose_done_check_is_empty_is_refused() -> None:
    assert len(problems(queue(item(done_check="  ")))) == 1
    assert len(problems(queue(item(capabilities=[])))) == 1
    assert len(problems(queue(item(status="")))) == 1
    assert problems(queue(item(status="blocked", done_check=""))) == []
    assert len(problems(queue(item(status="blocked", done_check=None)))) == 1


def test_needs_must_name_an_item() -> None:
    found = problems(queue(item("a-1"), item("a-2", needs=["a-1", "a-9"])))
    assert len(found) == 1
    assert "a-2" in found[0]
    assert "a-9" in found[0]
    assert len(problems(queue(item("a-1", needs="a-1")))) == 1


def test_an_id_used_twice_is_refused() -> None:
    assert len(problems(queue(item("a-1"), item("a-1")))) == 1


def test_a_queue_that_is_not_a_list_of_items_is_refused() -> None:
    assert problems([]) != []
    assert problems({"repository": "a"}) != []
    assert problems({"repository": "a", "items": ["a-1"]}) != []


def test_the_command_names_each_problem_and_exits_1(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    good, bad, broken = tmp_path / "good.json", tmp_path / "bad.json", tmp_path / "broken.json"
    good.write_text(json.dumps(queue(item())))
    bad.write_text(json.dumps(queue(without("done_check"))))
    broken.write_text("{")
    assert main(["queue", "--check", str(good)]) == 0
    assert main(["queue", "--check", str(good), str(bad), str(broken)]) == 1
    err = capsys.readouterr().err
    assert "bad.json" in err
    assert "done_check" in err
    assert "broken.json" in err
    assert "good.json" not in err
    assert main(["queue", "--check", str(tmp_path / "absent.json")]) == 1


def test_a_queue_files_goals_each_have_a_name_of_their_own() -> None:
    goals = [{"name": "Inventory", "means": "Every key is a finding.", "from": "2027-01-04"}]
    assert problems({**queue(item()), "goals": goals}) == []
    assert problems({**queue(item()), "goals": {"name": "Inventory"}}) == [
        "goals should be a list of goals, each with a name"
    ]
    assert problems(
        {
            **queue(item()),
            "goals": [
                {"means": "no name"},
                "Inventory",
                {"name": "Inventory"},
                {"name": " Inventory "},
                {"name": "Waves", "from": "soon", "to": "2027-02-30"},
                {"name": "x" * 201},
            ],
        }
    ) == [
        "goal 1: name is missing",
        "goal 2: expected an object",
        "goal 4: Inventory is named twice",
        "goal Waves: from should be a date, YYYY-MM-DD",
        "goal Waves: to should be a date, YYYY-MM-DD",
        "goal 6: name is longer than 200 characters",
    ]


@pytest.mark.parametrize(
    ("url", "ok"),
    [
        ("https://docs.example/playbook.md", True),
        ("http://127.0.0.1:4320/x", True),
        # Relative to the template folder: push links it to the folder it is given.
        ("playbook.md", True),
        ("playbook.md#wave-0", True),
        ("prompts/verify.md", True),
        ("./reference/example.md", True),
        ("../_blank/reference/example.md", True),
        ("ftp://files.example/plan", False),
        ("https://docs.example/a b", False),
        ("play book.md", False),
        ("/templates/playbook.md", False),
        ("//docs.example/playbook.md", False),
        ("#wave-0", False),
        ("javascript:alert(1)", False),
        ("mailto:someone@mail.example", False),
        ("", False),
        ("p" * 2001, False),
        (42, False),
    ],
)
def test_an_items_url_is_a_web_address_or_relative_to_its_template(url: object, ok: bool) -> None:
    found = problems(queue(item(url=url)))
    assert found == (
        []
        if ok
        else [
            "item a-1: url should be an http or https address, or a path relative to the"
            " template folder"
        ]
    )
