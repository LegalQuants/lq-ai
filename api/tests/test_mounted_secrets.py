"""Contract for credentials supplied by an operator-managed volume."""

import os
from pathlib import Path

import pytest

from app.mounted_secrets import InvalidSecretFile, SecretSourceConflict, credential


def test_legacy_and_conflicting_sources(tmp_path: Path) -> None:
    sentinel = "  synthetic-credential  "
    assert credential("TEST", sentinel, None) == sentinel
    assert credential("TEST", None, None) == ""
    with pytest.raises(SecretSourceConflict) as failure:
        credential("TEST", sentinel, str(tmp_path / "missing"))
    assert sentinel not in str(failure.value)
    assert str(tmp_path) not in str(failure.value)


@pytest.mark.parametrize("mode", [0o400, 0o600])
def test_projected_secret(tmp_path: Path, mode: int) -> None:
    target = tmp_path / "current"
    target.write_bytes(b" synthetic-token\r\n")
    target.chmod(mode)
    link = tmp_path / "credential"
    link.symlink_to(target)
    assert credential("TEST", "", f" {link} ") == "synthetic-token"


@pytest.mark.parametrize(
    "kind",
    ["blank-path", "missing", "directory", "fifo", "empty", "encoding", "large", "permissions"],
)
def test_invalid_secret_is_safe_to_report(tmp_path: Path, kind: str) -> None:
    target = tmp_path / "private-mount"
    if kind == "directory":
        target.mkdir()
    elif kind == "fifo":
        os.mkfifo(target, 0o600)
    elif kind not in ("missing", "blank-path"):
        content = {"empty": b" \n", "encoding": b"synthetic\xff", "large": b"x" * 65537}
        target.write_bytes(content.get(kind, b"synthetic"))
        target.chmod(0o644 if kind == "permissions" else 0o600)
    with pytest.raises(InvalidSecretFile) as failure:
        credential("TEST", None, " " if kind == "blank-path" else str(target))
    assert str(tmp_path) not in str(failure.value)
    assert "synthetic" not in str(failure.value)
    assert failure.value.__context__ is None
