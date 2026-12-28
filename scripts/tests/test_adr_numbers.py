"""Each decision record in docs/adr has a number of its own."""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path

ADR_DIR = Path(__file__).resolve().parents[2] / "docs" / "adr"


def _records_by_number(filenames: Iterable[str]) -> dict[str, list[str]]:
    # Match site/scripts/gen-adr-index.mjs, including JS digits and line terminators.
    names: dict[str, list[str]] = defaultdict(list)
    for name in sorted(filenames):
        if match := re.fullmatch(r"([0-9]{4})[^\r\n\u2028\u2029]*\.md", name):
            names[match[1]].append(name)
    return names


def test_index_uses_the_first_four_digits_without_requiring_a_hyphen() -> None:
    published = ["0045.md", "0045_notes.md", "0045-existing.md", "00450.md"]
    ignored = [
        "README.md",
        "045.md",
        "0045.md.bak",
        "0045.MD",
        "\uff10\uff10\uff14\uff15.md",  # Full-width digits.
        "0045\nnotes.md",
    ]
    assert _records_by_number(published + ignored) == {"0045": sorted(published)}


def test_no_two_decision_records_share_a_number() -> None:
    names = _records_by_number(path.name for path in ADR_DIR.iterdir())
    assert names, f"no decision records found in {ADR_DIR}"
    assert {number: files for number, files in names.items() if len(files) > 1} == {}
