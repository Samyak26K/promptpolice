from dataclasses import dataclass, field


@dataclass
class PIIResult:
    flag: bool
    categories: list[str] = field(default_factory=list)
    count: int = 0
    samples_masked: list[str] = field(default_factory=list)
