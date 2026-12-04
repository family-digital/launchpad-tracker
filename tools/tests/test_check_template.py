"""Every template in the repository passes the template check, and the check finds problems."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import jsonschema
import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
spec = importlib.util.spec_from_file_location(
    "check_template", ROOT / "tools" / "check_template.py"
)
assert spec and spec.loader
checker = importlib.util.module_from_spec(spec)
sys.modules["check_template"] = checker
spec.loader.exec_module(checker)

TEMPLATES = sorted(p.parent for p in (ROOT / "templates").glob("*/template.json"))


def test_there_are_templates() -> None:
    assert {t.name for t in TEMPLATES} >= {"_blank", "pqc-migration"}


@pytest.mark.parametrize("template", TEMPLATES, ids=lambda p: p.name)
def test_template_passes(template: Path) -> None:
    assert checker.template_problems(template) == []
    plan = json.loads((template / "plan.json").read_text())
    jsonschema.validate(plan, json.loads((ROOT / "templates" / "plan.schema.json").read_text()))


def good() -> dict:
    return {
        "goals": [{"name": "G"}],
        "items": [
            {
                "id": "a",
                "status": "ready",
                "what": "Do a.",
                "capabilities": ["none"],
                "done_check": "x",
                "plan_items": ["G / a"],
            },
            {
                "id": "b",
                "status": "blocked",
                "what": "Do b.",
                "capabilities": ["none"],
                "done_check": "",
                "needs": ["a"],
            },
        ],
    }


def test_a_good_plan_has_no_problems() -> None:
    assert checker.plan_problems(good()) == []


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (lambda p: p["items"][0].update(done_check=" "), "done_check is empty"),
        (lambda p: p["items"][1].update(id="a"), "used more than once"),
        (lambda p: p["items"][1].update(needs=["zz"]), "needs zz"),
        (lambda p: p["items"][0].update(needs=["b"]), "circle"),
        (lambda p: p["items"][0].update(plan_items=["Other / a"]), "not in goals"),
        (lambda p: p["items"][0].update(status="todo"), "status should be"),
        (lambda p: p["items"][0].update(capabilities=[]), "capabilities"),
        (lambda p: p["items"][0].update(what="x" * 400), "over 300"),
        (lambda p: p["goals"][0].update(to="next week"), "date"),
    ],
)
def test_problems_are_found(change, message) -> None:
    plan = good()
    change(plan)
    assert any(message in p for p in checker.plan_problems(plan)), checker.plan_problems(plan)


def test_the_title_is_the_trackers() -> None:
    item = {"id": "x-1", "what": "Do the thing. Then more.  Details."}
    assert checker.title(item) == "x-1: Do the thing"


def blank_copy(tmp_path: Path) -> tuple[Path, dict]:
    import shutil

    folder = tmp_path / "_blank"
    shutil.copytree(ROOT / "templates" / "_blank", folder)
    return folder, json.loads((folder / "plan.json").read_text())


def problems_with(folder: Path, plan: dict) -> list[str]:
    (folder / "plan.json").write_text(json.dumps(plan))
    return checker.template_problems(folder)


def test_a_reference_pages_url_is_the_reference_relative_to_the_folder(tmp_path: Path) -> None:
    folder, plan = blank_copy(tmp_path)
    item = next(i for i in plan["items"] if i.get("reference"))
    assert item["url"] == item["reference"]
    assert problems_with(folder, plan) == []
    for other in ("https://elsewhere.example.com/page.md", "playbook.md"):
        item["url"] = other
        assert any("url should be its reference" in p for p in problems_with(folder, plan))


@pytest.mark.parametrize(
    "url", ["playbook.md", "playbook.md#goal-1", "prompts/example.md", "https://x.example.com/a"]
)
def test_a_url_may_be_relative_or_a_web_address(tmp_path: Path, url: str) -> None:
    folder, plan = blank_copy(tmp_path)
    item = next(i for i in plan["items"] if not i.get("reference"))
    item["url"] = url
    assert problems_with(folder, plan) == []


@pytest.mark.parametrize(
    "url",
    [
        "ftp://x.example.com/a",
        "javascript:alert(1)",
        "/playbook.md",
        "//x.example.com/a",
        "#x",
        "a b",
    ],
)
def test_other_urls_are_refused(tmp_path: Path, url: str) -> None:
    folder, plan = blank_copy(tmp_path)
    item = next(i for i in plan["items"] if not i.get("reference"))
    item["url"] = url
    assert any(
        "http or https address, or a path relative" in p for p in problems_with(folder, plan)
    )


def test_a_relative_url_names_a_file_of_the_template(tmp_path: Path) -> None:
    folder, plan = blank_copy(tmp_path)
    item = next(i for i in plan["items"] if not i.get("reference"))
    item["url"] = "missing.md"
    assert any("is no file of the template" in p for p in problems_with(folder, plan))


def test_a_source_in_template_json_is_reported(tmp_path: Path) -> None:
    folder, plan = blank_copy(tmp_path)
    meta = json.loads((folder / "template.json").read_text())
    meta["source"] = "https://x.example.com/templates/_blank/"
    (folder / "template.json").write_text(json.dumps(meta))
    assert any("source is no longer read" in p for p in problems_with(folder, plan))


@pytest.mark.parametrize("name", ["_blank", "pqc-migration"])
def test_the_done_states_copy_of_a_plan_is_the_templates(name: str) -> None:
    """The done state pushes copies of these plans (tracker/e2e/fixtures/templates/)."""
    copy = ROOT / "tracker" / "e2e" / "fixtures" / "templates" / name / "plan.json"
    assert copy.read_bytes() == (ROOT / "templates" / name / "plan.json").read_bytes()
