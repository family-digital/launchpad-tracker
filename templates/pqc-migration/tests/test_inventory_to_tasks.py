"""inventory_to_tasks.py: inventories in the schema become valid plan files."""

from __future__ import annotations

import copy
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import jsonschema
import pytest

HERE = Path(__file__).resolve().parent
TEMPLATE = HERE.parent
TEMPLATES = TEMPLATE.parent
ROOT = TEMPLATES.parent
TOOL = TEMPLATE / "tools" / "inventory_to_tasks.py"
EXAMPLE = TEMPLATE / "examples" / "acme-inventory.json"


def load(name: str, path: Path):  # type: ignore[no-untyped-def]
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


tool = load("inventory_to_tasks", TOOL)
checker = load("check_template", ROOT / "tools" / "check_template.py")


@pytest.fixture
def inventory() -> dict:
    return json.loads(EXAMPLE.read_text())


def test_the_example_matches_the_schema(inventory) -> None:
    schema = json.loads((TEMPLATE / "schema" / "inventory.schema.json").read_text())
    jsonschema.Draft202012Validator.check_schema(schema)
    jsonschema.validate(inventory, schema)
    assert tool.problems(inventory) == []


def test_the_converted_plan_is_a_valid_plan(inventory) -> None:
    plan, skipped = tool.convert(inventory, "acme")
    schema = json.loads((TEMPLATES / "plan.schema.json").read_text())
    jsonschema.validate(plan, schema)
    assert checker.plan_problems(plan) == []
    assert skipped == 1  # F-008 needs no change
    assert len(plan["items"]) == len(inventory["findings"]) - 1
    for item in plan["items"]:
        assert len(checker.title(item)) <= 300
        if item["status"] == "ready":
            assert item["done_check"].strip()


def test_statuses_waits_and_results(inventory) -> None:
    plan, _ = tool.convert(inventory, "acme")
    by_id = {i["id"]: i for i in plan["items"]}
    assert by_id["acme-F-001"]["status"] == "blocked"
    assert by_id["acme-F-001"]["waits_on"] == ["owner: storefront on-call lead"]
    assert by_id["acme-F-007"]["status"] == "blocked"
    assert by_id["acme-F-007"]["waits_on"][0].startswith("vendor: ")
    assert by_id["acme-F-006"]["status"] == "started"
    assert by_id["acme-F-009"]["status"] == "done"
    assert by_id["acme-F-009"]["result"]
    assert by_id["acme-F-002"]["status"] == "ready"


def test_a_rotation_waits_for_the_channels_of_its_system(inventory) -> None:
    plan, _ = tool.convert(inventory, "acme")
    rotation = next(i for i in plan["items"] if i["id"] == "acme-F-004")
    # its own needs (F-007), and the open key-exchange finding of the same system (F-003);
    # not the token finding (tier 1) and not findings of other systems
    assert sorted(rotation["needs"]) == ["acme-F-003", "acme-F-007"]
    assert "secret-rotation" in rotation["capabilities"]
    assert "production-change" in rotation["capabilities"]


def test_items_join_their_waves_goals(inventory) -> None:
    plan, _ = tool.convert(inventory, "acme")
    goal_names = {g["name"] for g in plan["goals"]}
    for item in plan["items"]:
        goal = item["plan_items"][0].split(" / ")[0]
        assert goal in goal_names
        assert goal == tool.WAVES[item["wave"]]
    assert all(g.get("means") for g in plan["goals"])  # taken from plan.json


def test_wave_names_match_the_templates_plan() -> None:
    plan = json.loads((TEMPLATE / "plan.json").read_text())
    names = {g["name"] for g in plan["goals"]}
    assert set(tool.WAVES.values()) <= names


def test_the_done_check_comes_from_verify_or_the_change_type(inventory) -> None:
    plan, _ = tool.convert(inventory, "acme")
    by_id = {i["id"]: i for i in plan["items"]}
    assert by_id["acme-F-001"]["done_check"].startswith("openssl s_client")
    assert "test vectors" in by_id["acme-F-002"]["done_check"]


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (lambda f: f.pop("evidence"), "evidence is missing"),
        (lambda f: f.update(tier=7), "tier should be 1 to 6"),
        (lambda f: f.update(wave=9), "wave should be 0 to 5"),
        (lambda f: f.update(controller="them"), "controller should be"),
        (lambda f: f.update(status="maybe"), "status should be"),
        (lambda f: f.update(needs_rotation="yes"), "needs_rotation should be bool"),
        (lambda f: f.update(needs=["F-999"]), "needs F-999"),
        (lambda f: f.update(unexpected_field="x"), "unknown key"),
    ],
)
def test_problems_are_named(inventory, change, message) -> None:
    broken = copy.deepcopy(inventory)
    change(broken["findings"][0])
    assert any(message in p for p in tool.problems(broken))


def test_duplicate_ids_are_refused(inventory) -> None:
    broken = copy.deepcopy(inventory)
    broken["findings"][1]["id"] = broken["findings"][0]["id"]
    assert any("more than once" in p for p in tool.problems(broken))


def test_every_reference_in_the_example_exists(inventory) -> None:
    for f in inventory["findings"]:
        assert (TEMPLATE / f["reference"]).exists(), f["reference"]


def test_command_line(tmp_path) -> None:
    run = subprocess.run(
        [sys.executable, str(TOOL), "convert", str(EXAMPLE), "--prefix", "acme"],
        capture_output=True,
        text=True,
    )
    assert run.returncode == 0, run.stderr
    assert json.loads(run.stdout)["items"]
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps({"inventory_version": 1, "findings": [{"id": "x"}]}))
    run = subprocess.run(
        [sys.executable, str(TOOL), "check", str(bad)], capture_output=True, text=True
    )
    assert run.returncode == 1
    assert "system is missing" in run.stderr


def test_items_link_to_their_reference_page_relative_to_the_template(inventory) -> None:
    plan, _ = tool.convert(inventory, "acme")
    linked = [i for i in plan["items"] if "reference" in i]
    assert linked
    for item in linked:
        assert item["url"] == item["reference"]
        assert (TEMPLATE / item["url"]).is_file()
    assert all("url" not in i for i in plan["items"] if "reference" not in i)


def test_the_command_line_writes_relative_links_and_takes_no_source() -> None:
    run = subprocess.run(
        [sys.executable, str(TOOL), "convert", str(EXAMPLE)], capture_output=True, text=True
    )
    item = json.loads(run.stdout)["items"][0]
    assert item["url"] == item["reference"]
    run = subprocess.run(
        [sys.executable, str(TOOL), "convert", str(EXAMPLE), "--source", "https://x.example/"],
        capture_output=True,
        text=True,
    )
    assert run.returncode == 2
