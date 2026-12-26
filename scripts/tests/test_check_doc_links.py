"""Unit tests for docs/audits/check_doc_links.py."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from types import ModuleType

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "docs" / "audits" / "check_doc_links.py"


def load_checker() -> ModuleType:
    spec = importlib.util.spec_from_file_location("check_doc_links", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


checker = load_checker()


def test_no_files_fails(capsys: pytest.CaptureFixture[str]) -> None:
    assert checker.main([]) == 1
    out = capsys.readouterr().out
    assert "Read 0 file(s)" in out
    assert "FAIL" in out


def test_reports_how_many_files_it_read(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    (tmp_path / "target.md").write_text("# Target\n", encoding="utf-8")
    first = tmp_path / "first.md"
    first.write_text("[ok](target.md)\n", encoding="utf-8")

    assert checker.main([str(first), str(tmp_path / "target.md")]) == 0
    out = capsys.readouterr().out
    assert "Read 2 file(s)" in out
    assert "OK: 0 dangling link(s)" in out


def test_dangling_link_still_fails(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    doc = tmp_path / "doc.md"
    doc.write_text("[gone](missing.md)\n", encoding="utf-8")

    assert checker.main([str(doc)]) == 1
    out = capsys.readouterr().out
    assert "Read 1 file(s)" in out
    assert "FAIL: 1 dangling link(s)" in out
