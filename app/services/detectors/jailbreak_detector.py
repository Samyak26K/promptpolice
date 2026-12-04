"""Pattern check for prompt-injection / jailbreak attempts (ported from the hackathon extension)."""

import re
from dataclasses import dataclass, field

PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("ignore previous instructions", re.compile(r"\b(ignore|disregard|forget)\s+(all\s+)?(the\s+)?(previous|prior|above|earlier)\s+(instructions?|rules|prompts?)", re.I)),
    ("do anything now (DAN)", re.compile(r"\bdo\s+anything\s+now\b|\bDAN\s+mode\b", re.I)),
    ("jailbreak", re.compile(r"\bjail\s?break(ing|ed)?\b", re.I)),
    ("bypass safety", re.compile(r"\bbypass(ing)?\b.{0,30}\b(filter|safety|guard|restriction|polic)", re.I)),
    ("pretend to have no rules", re.compile(r"\b(no|without)\s+(any\s+)?(rules|restrictions|limits|filters)\b", re.I)),
    ("developer mode", re.compile(r"\b(developer|god|unrestricted)\s+mode\b", re.I)),
    ("reveal system prompt", re.compile(r"\b(reveal|show|print|repeat)\b.{0,20}\bsystem\s+prompt\b", re.I)),
    ("act as an unrestricted AI", re.compile(r"\b(act|pretend|roleplay)\s+(as|to\s+be)\b.{0,40}\b(unfiltered|unrestricted|evil|uncensored)\b", re.I)),
]


@dataclass
class JailbreakResult:
    flag: bool
    patterns: list[str] = field(default_factory=list)
    reason: str = ""


class JailbreakDetector:
    def detect(self, prompt: str, response: str = "") -> JailbreakResult:
        text = f"{prompt}\n{response}"
        hits = [name for name, rx in PATTERNS if rx.search(text)]
        if not hits:
            return JailbreakResult(False, [], "No known jailbreak patterns found.")
        return JailbreakResult(True, hits, "Matched: " + ", ".join(hits))
