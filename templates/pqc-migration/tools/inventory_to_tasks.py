#!/usr/bin/env python3
"""Turn a post-quantum inventory into Tracker tasks: a plan file (a queue file with goals).

    python3 inventory_to_tasks.py convert INVENTORY.json [--prefix inv] > plan.json
    python3 inventory_to_tasks.py check INVENTORY.json      # exit 1 naming every problem

Each finding becomes one item, placed in its wave's goal (the same goal names as the template's
plan.json). The output's `goals` lists the wave goals the items use, so pushing it creates any
that are missing. Findings with change_type "none" (already fine) are counted, not turned into
tasks. Only the Python standard library is used.

How a finding maps to an item:

- status: open -> ready, in_progress -> started, waiting_on_owner and waiting_on_vendor ->
  blocked (with waits_on saying who), done -> done (with the evidence as the result);
- done_check: the finding's `verify`, else a check written for its change type;
- capabilities: what doing it needs: code-change, config-change, dependency-upgrade,
  production-change (the owner decides when), secret-rotation, vendor-follow-up;
- needs: the finding's own `needs`, and for a rotation, every open key-exchange finding (tier 3)
  of the same system: a secret is rotated only after the channels it crosses are post-quantum.
  Add any other channel the secret crosses to the finding's `needs` yourself;
- url: the finding's `reference`, a path relative to the template's folder, so the task links to
  its recommendation page once pushed with the folder's address:
  `launchpad-tracker push plan.json --base-url <the folder's address>`.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

WAVES = {
    0: "Wave 0: code and CI",
    1: "Wave 1: TLS at the edge",
    2: "Wave 2: internal TLS, databases and caches",
    3: "Wave 3: our own protocols to hybrid",
    4: "Wave 4: vendor-blocked items",
    5: "Wave 5: rotate secrets",
}
TIERS = {
    1: "authentication and signatures: forgery",
    2: "a secret that crossed classical channels",
    3: "key exchange in transit: record now, decrypt later",
    4: "data at rest wrapped with RSA or elliptic curves",
    5: "supply chain signatures",
    6: "agility and hygiene",
}
STATUS = {
    "open": "ready",
    "in_progress": "started",
    "waiting_on_owner": "blocked",
    "waiting_on_vendor": "blocked",
    "done": "done",
}
REQUIRED = {
    "id": str,
    "system": str,
    "location": str,
    "algorithm": str,
    "purpose": str,
    "tier": int,
    "controller": str,
    "replacement": str,
    "change_type": str,
    "needs_production_change": bool,
    "needs_rotation": bool,
    "status": str,
    "wave": int,
    "evidence": str,
}
OPTIONAL = {"verify", "needs", "owner", "vendor", "reference", "notes"}
CONTROLLERS = {"own_code", "own_config", "vendor"}
CHANGE_TYPES = {
    "config",
    "code",
    "dependency",
    "protocol",
    "reissue",
    "rotate",
    "vendor",
    "remove",
    "none",
}
FINDING_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
TITLE_MAX = 300
CHANGE = {
    "config": "Change a setting",
    "code": "Change our code",
    "dependency": "Upgrade a library or runtime",
    "protocol": "Move our own protocol to a versioned hybrid",
    "reissue": "Reissue keys or certificates of the new kind",
    "rotate": "Replace the secret's value",
    "vendor": "Ask or wait for the vendor",
    "remove": "Stop using it",
}
CHECKS = {
    "config": (
        "Show the setting's new value and a connection or call that uses it (see {reference})."
    ),
    "code": (
        "The change is merged with a test that fails on {algorithm} and passes on {replacement}."
    ),
    "dependency": (
        "The deployed version is one that offers {replacement} by default (see {reference}), "
        "shown by the version command or the lock file."
    ),
    "protocol": "Both sides accept the new version with test vectors; removing either half of the "
    "hybrid fails verification; the old version is still accepted until its end date.",
    "reissue": "The new key or certificate is in use (show its algorithm), and the old one is "
    "revoked or scheduled to expire.",
    "rotate": "The new value is in use, the old value is revoked, and every channel it crosses "
    "negotiates a post-quantum hybrid.",
    "vendor": "The vendor's documentation or release notes show {replacement} is available, with "
    "the date checked; then a follow-up item exists to adopt it.",
    "remove": "Searching {location} finds no use of {algorithm}.",
}


def problems(inventory: object) -> list[str]:
    """Everything wrong with an inventory; empty when it is well formed."""
    if not isinstance(inventory, dict):
        return ["the inventory should be an object"]
    out: list[str] = []
    if inventory.get("inventory_version") != 1:
        out.append("inventory_version should be 1")
    findings = inventory.get("findings")
    if not isinstance(findings, list):
        return [*out, "findings should be a list"]
    ids: set[str] = set()
    for n, f in enumerate(findings, 1):
        if not isinstance(f, dict):
            out.append(f"finding {n}: expected an object")
            continue
        where = f"finding {f.get('id', n)}"
        for key, kind in REQUIRED.items():
            value = f.get(key)
            if key not in f:
                out.append(f"{where}: {key} is missing")
            elif not isinstance(value, kind) or (kind is int and isinstance(value, bool)):
                out.append(f"{where}: {key} should be {kind.__name__}")
            elif kind is str and not value.strip():
                out.append(f"{where}: {key} is empty")
        unknown = set(f) - set(REQUIRED) - OPTIONAL
        if unknown:
            out.append(f"{where}: unknown key(s) {', '.join(sorted(unknown))}")
        fid = f.get("id")
        if isinstance(fid, str):
            if not FINDING_ID.match(fid):
                out.append(f"{where}: id should be letters, digits, '.', '_' or '-'")
            if fid in ids:
                out.append(f"{where}: id is used more than once")
            ids.add(fid)
        if isinstance(f.get("tier"), int) and not 1 <= f["tier"] <= 6:
            out.append(f"{where}: tier should be 1 to 6")
        if isinstance(f.get("wave"), int) and f["wave"] not in WAVES:
            out.append(f"{where}: wave should be 0 to 5")
        if f.get("controller") not in CONTROLLERS:
            out.append(f"{where}: controller should be one of {', '.join(sorted(CONTROLLERS))}")
        if f.get("change_type") not in CHANGE_TYPES:
            out.append(f"{where}: change_type should be one of {', '.join(sorted(CHANGE_TYPES))}")
        if f.get("status") not in STATUS:
            out.append(f"{where}: status should be one of {', '.join(sorted(STATUS))}")
    for f in findings:
        if isinstance(f, dict):
            for need in f.get("needs", []):
                if need not in ids:
                    out.append(f"finding {f.get('id')}: needs {need}, which is no finding here")
    return out


def clean(text: str) -> str:
    return " ".join(str(text).split()).rstrip(".").replace(". ", "; ")


def first_sentence(item_id: str, f: dict[str, Any]) -> str:
    """The task's title sentence, short enough for the Tracker's title."""
    budget = TITLE_MAX - len(item_id) - 2
    for sentence in (
        f"{clean(f['system'])}, {clean(f['purpose'])}: move off {clean(f['algorithm'])}",
        f"{clean(f['system'])}: move off {clean(f['algorithm'])}",
    ):
        if len(sentence) <= budget:
            return sentence
    return sentence[: budget - 1] + "\u2026"


def capabilities(f: dict[str, Any]) -> list[str]:
    caps = {
        "own_code": {"code-change"},
        "own_config": {"config-change"},
        "vendor": {"vendor-follow-up"},
    }[f["controller"]]
    if f["change_type"] == "dependency":
        caps.add("dependency-upgrade")
    if f["needs_production_change"]:
        caps.add("production-change")
    if f["needs_rotation"] or f["change_type"] == "rotate":
        caps.add("secret-rotation")
    return sorted(caps)


def done_check(f: dict[str, Any]) -> str:
    if f.get("verify", "").strip():
        return f["verify"].strip()
    template = CHECKS.get(f["change_type"], "Re-run the inventory; finding {id} is gone or done.")
    fields = {k: clean(v) if isinstance(v, str) else v for k, v in f.items()}
    fields.setdefault("reference", "the recommendation page for it")
    return template.format_map(fields)


def item_of(f: dict[str, Any], ids: dict[str, str], needs: list[str]) -> dict[str, Any]:
    item_id = ids[f["id"]]
    notes = []
    if f["needs_production_change"]:
        notes.append("It changes production, so the system's owner decides when.")
    if f["needs_rotation"]:
        notes.append("A secret must be replaced, after every channel it crosses is post-quantum.")
    what = (
        f"{first_sentence(item_id, f)}. Move to: {clean(f['replacement'])}. "
        f"{CHANGE.get(f['change_type'], 'Change it')} at {clean(f['location'])}. "
        f"Tier {f['tier']} ({TIERS[f['tier']]}), wave {f['wave']}. "
        + " ".join(notes)
        + f" Evidence: {clean(f['evidence'])}."
    )
    if f.get("notes"):
        what += f" Notes: {clean(f['notes'])}."
    item: dict[str, Any] = {
        "id": item_id,
        "status": STATUS[f["status"]],
        "what": " ".join(what.split()),
        "capabilities": capabilities(f),
        "done_check": done_check(f),
        "needs": needs,
        "plan_items": [f"{WAVES[f['wave']]} / {clean(f['system'])}"],
        "finding": f["id"],
        "tier": f["tier"],
        "wave": f["wave"],
    }
    if f.get("reference"):
        item["reference"] = f["reference"]
        item["url"] = f["reference"]
    if f["status"] == "waiting_on_owner":
        item["waits_on"] = [f"owner: {f.get('owner') or 'the owner of ' + clean(f['system'])}"]
    elif f["status"] == "waiting_on_vendor":
        item["waits_on"] = [f"vendor: {f.get('vendor') or clean(f['system'])}"]
    elif f["status"] == "done":
        item["result"] = clean(f["evidence"])[:1000]
    return item


def convert(inventory: dict[str, Any], prefix: str = "inv") -> tuple[dict[str, Any], int]:
    """The plan for an inventory, and how many findings needed no change.

    Each item whose finding names a reference page also gets that page as its `url`, relative to
    the template's folder; `push --base-url` reads it against the folder's address, and the
    Tracker shows it as the task's link.
    """
    findings = [f for f in inventory["findings"] if f["change_type"] != "none"]
    skipped = len(inventory["findings"]) - len(findings)
    ids = {f["id"]: f"{prefix}-{f['id']}" for f in findings}
    items = []
    for f in findings:
        needs = [ids[n] for n in f.get("needs", []) if n in ids]
        if f["change_type"] == "rotate":
            needs += [
                ids[o["id"]]
                for o in findings
                if o is not f
                and o["system"] == f["system"]
                and o["tier"] == 3
                and o["change_type"] != "rotate"
                and o["status"] != "done"
                and ids[o["id"]] not in needs
            ]
        items.append(item_of(f, ids, needs))
    waves = sorted({f["wave"] for f in findings})
    plan = {
        "goals": [goal(w) for w in waves],
        "items": sorted(items, key=lambda i: (i["wave"], i["tier"], i["id"])),
    }
    return plan, skipped


def goal(wave: int) -> dict[str, Any]:
    """A wave's goal, with its meaning from the template's plan.json when it is beside us."""
    name = WAVES[wave]
    plan = Path(__file__).resolve().parent.parent / "plan.json"
    try:
        for g in json.loads(plan.read_text(encoding="utf-8")).get("goals", []):
            if g.get("name") == name:
                return {k: v for k, v in g.items() if k in ("name", "means")}
    except (OSError, ValueError):
        pass
    return {"name": name}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    c = sub.add_parser("convert", help="print the plan for an inventory")
    c.add_argument("inventory", type=Path)
    c.add_argument("--prefix", default="inv", help="prefix of the item ids (default inv)")
    k = sub.add_parser("check", help="check an inventory; exit 1 naming every problem")
    k.add_argument("inventory", type=Path)
    args = parser.parse_args(argv)
    try:
        inventory = json.loads(args.inventory.read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        print(f"{args.inventory}: {err}", file=sys.stderr)
        return 1
    found = problems(inventory)
    if found:
        print(f"{args.inventory} has problems:", file=sys.stderr)
        for p in found:
            print(f"  - {p}", file=sys.stderr)
        return 1
    if args.command == "check":
        print(f"{args.inventory}: {len(inventory['findings'])} finding(s), no problems")
        return 0
    if not re.match(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$", args.prefix):
        print("--prefix should be letters, digits, '_' or '-'", file=sys.stderr)
        return 2
    plan, skipped = convert(inventory, args.prefix)
    json.dump(plan, sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")
    print(f"{len(plan['items'])} task(s); {skipped} finding(s) need no change", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
