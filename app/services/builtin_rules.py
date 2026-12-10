"""Built-in protection rules (Personal data, Secrets, Medical details) and each user's adjustments.

One definition shared by the API, the dashboard (Policies page) and the extension (typing guard).
Users can't rewrite the rules, only adjust them; "Reset to default" removes every adjustment.

Stored per user in users.builtin_rules (JSON), only what differs from the default:
    {"personal": {"enabled": true, "action": "warn", "off": ["email"], "extra": ["employee id"]}, ...}
"""

from __future__ import annotations

import re
from typing import Any

ACTIONS = ("block", "warn", "flag")
MAX_EXTRA = 30
MAX_WORD = 80

# pattern = regular expression used by the extension's typing guard (JavaScript syntax, also valid in Python).
# server  = PIIDetector category checked in answers on the server (None = typing guard only).
GROUPS: list[dict[str, Any]] = [
    {
        "id": "personal",
        "name": "Personal data",
        "action": "block",
        "items": [
            {"id": "email", "label": "Email addresses", "pattern": r"[a-zA-Z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}", "server": "email"},
            {"id": "phone", "label": "Phone numbers", "pattern": r"\b(?:\+91[-\s]?|0)?[6-9]\d{9}\b", "server": "phone"},
            {"id": "card", "label": "Card numbers", "pattern": r"\b(?:\d[ -]*?){13,16}\b", "server": "credit_card"},
            {"id": "aadhaar", "label": "Aadhaar numbers", "pattern": r"\b\d{4}[ -]?\d{4}[ -]?\d{4}\b", "server": None},
            {"id": "pan", "label": "PAN", "pattern": r"\b[A-Z]{5}[0-9]{4}[A-Z]{1}\b", "server": None},
            {"id": "ssn", "label": "US Social Security numbers", "pattern": r"\b\d{3}-\d{2}-\d{4}\b", "server": "ssn"},
        ],
    },
    {
        "id": "secrets",
        "name": "Secrets",
        "action": "block",
        "items": [
            # password also catches common typos and short forms (passsword, passwd, pwd)
            {"id": w.replace(" ", "_"), "label": w, "pattern": r"\b(?:pas+w(?:or)?d|pwd)\b" if w == "password" else re.escape(w), "server": None}
            for w in ["account number", "acc no", "credit card", "debit card", "password", "api key", "token", "auth", "private key", "secret"]
        ],
    },
    {
        "id": "medical",
        "name": "Medical details",
        "action": "warn",
        "items": [
            {"id": w.replace(" ", "_").lower(), "label": w, "pattern": re.escape(w), "server": None}
            for w in ["patient", "diagnosis", "prescription", "medical record", "PHI"]
        ],
    },
]
_BY_ID = {g["id"]: g for g in GROUPS}


def clean(raw: Any) -> dict:
    """Validate user adjustments; keep only known groups/items and what differs from the default."""
    if not isinstance(raw, dict):
        raise ValueError("Settings must be an object.")
    out: dict[str, dict] = {}
    for gid, s in raw.items():
        g = _BY_ID.get(gid)
        if g is None or not isinstance(s, dict):
            raise ValueError(f"Unknown built-in rule group: {gid}")
        item_ids = {i["id"] for i in g["items"]}
        entry: dict[str, Any] = {}
        if s.get("enabled") is False:
            entry["enabled"] = False
        action = s.get("action", g["action"])
        if action not in ACTIONS:
            raise ValueError("Action must be block, warn or flag.")
        if action != g["action"]:
            entry["action"] = action
        off = [i for i in s.get("off") or [] if i in item_ids]
        if off:
            entry["off"] = sorted(set(off))
        extra = []
        for w in s.get("extra") or []:
            w = " ".join(str(w).split())
            if not w:
                continue
            if len(w) > MAX_WORD:
                raise ValueError(f"Each added word can be at most {MAX_WORD} characters.")
            if w.lower() not in (x.lower() for x in extra):
                extra.append(w)
        if len(extra) > MAX_EXTRA:
            raise ValueError(f"At most {MAX_EXTRA} added words per group.")
        if extra:
            entry["extra"] = extra
        if entry:
            out[gid] = entry
    return out


def effective(saved: dict | None) -> list[dict]:
    """The built-in groups with this user's adjustments applied (what the UI and the extension show)."""
    saved = saved or {}
    groups = []
    for g in GROUPS:
        s = saved.get(g["id"], {})
        off = set(s.get("off", []))
        groups.append({
            "id": g["id"],
            "name": g["name"],
            "enabled": s.get("enabled", True),
            "action": s.get("action", g["action"]),
            "default_action": g["action"],
            "items": [{"id": i["id"], "label": i["label"], "pattern": i["pattern"], "enabled": i["id"] not in off} for i in g["items"]],
            "extra": list(s.get("extra", [])),
            "customized": bool(s),
        })
    return groups


def pii_ignored(saved: dict | None) -> set[str]:
    """Server PII categories the user switched off (whole Personal data group off = all of them)."""
    s = (saved or {}).get("personal", {})
    items = _BY_ID["personal"]["items"]
    if s.get("enabled") is False:
        return {i["server"] for i in items if i["server"]}
    off = set(s.get("off", []))
    return {i["server"] for i in items if i["server"] and i["id"] in off}


def extra_policies(saved: dict | None) -> list[dict]:
    """Words the user added to a built-in group, as policies so answers are checked for them too."""
    out = []
    for g in effective(saved):
        if g["enabled"] and g["extra"]:
            out.append({"name": f"{g['name']} (your words)", "category": {"personal": "pii", "medical": "medical"}.get(g["id"], "custom"),
                        "rules": [re.escape(w) for w in g["extra"]], "action": g["action"]})
    return out
