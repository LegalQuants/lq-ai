"""Each decision record in docs/adr has a number of its own."""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path

ADR_DIR = Path(__file__).resolve().parents[2] / "docs" / "adr"


def test_no_two_decision_records_share_a_number() -> None:
    names: dict[str, list[str]] = defaultdict(list)
    for path in sorted(ADR_DIR.glob("[0-9][0-9][0-9][0-9]-*.md")):
        names[path.name[:4]].append(path.name)

    assert names, f"no decision records found in {ADR_DIR}"
    assert {number: files for number, files in names.items() if len(files) > 1} == {}
