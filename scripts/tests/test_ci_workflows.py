"""Pull request CI keeps every suite, and a live test run needs a key to pass."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path
from typing import Any

import pytest
from workflow_helpers import workflow

# Folder the command runs in, and the command.
SUITES = [
    ("desktop", "npm run typecheck"),
    ("desktop", "npm test"),
    ("teams-bridge", "uv lock --check"),
    ("teams-bridge", 'uv sync --frozen --extra dev\necho "$PWD/.venv/bin" >> "$GITHUB_PATH"\n'),
    ("teams-bridge", "ruff check ."),
    ("teams-bridge", "ruff format --check ."),
    ("teams-bridge", "mypy app"),
    ("teams-bridge", "python -m pytest tests -q"),
    (
        "${{ github.workspace }}",
        "python -m pytest tests/test_error_code_contract.py tests/test_observability.py -q",
    ),
]

LIVE_WORKFLOWS = ("skill-golden.yml", "injection-rates.yml")
# Manual runs bypass this switch. Schedules require opt-in even when keys exist.
SWITCH = "${{ github.event_name == 'workflow_dispatch' || vars.LIVE_EVALS_ENABLED == 'true' }}"
KEYS = ("ANTHROPIC_API_KEY", "OPENAI_API_KEY")


def always_counts(part: dict[str, Any]) -> bool:
    """No condition can skip this job or step, and its failure is not ignored."""
    return "if" not in part and "continue-on-error" not in part


@pytest.mark.parametrize(("folder", "command"), SUITES)
def test_pull_request_ci_runs_the_suite(folder: str, command: str) -> None:
    config = workflow("ci.yml")
    assert config["on"]["pull_request"] == {"branches": ["**"]}
    runs = []
    for job in filter(always_counts, config["jobs"].values()):
        default = job.get("defaults", {}).get("run", {}).get("working-directory")
        for step in filter(always_counts, job["steps"]):
            runs.append((step.get("working-directory", default), step.get("run")))
    assert (folder, command) in runs


@pytest.mark.parametrize("name", LIVE_WORKFLOWS)
def test_live_runs_are_manual_or_opted_in_schedules(name: str) -> None:
    config = workflow(name)
    assert set(config["on"]) == {"schedule", "workflow_dispatch"}
    assert config["on"]["schedule"]
    [job] = config["jobs"].values()
    assert job["if"] == SWITCH
    assert "continue-on-error" not in job


@pytest.mark.parametrize("name", LIVE_WORKFLOWS)
@pytest.mark.parametrize(
    "keys", [(), (KEYS[0],), (KEYS[1],), KEYS], ids=["no-keys", "anthropic", "openai", "both"]
)
def test_live_run_requires_a_provider_key(name: str, keys: tuple[str, ...], tmp_path: Path) -> None:
    [job] = workflow(name)["jobs"].values()
    [guard] = [step for step in job["steps"] if step.get("id") == "guard"]
    assert always_counts(guard)
    assert guard["env"] == {key: f"${{{{ secrets.{key} }}}}" for key in KEYS}

    # Actions supplies both files. A failed summary redirect under bash -e
    # could otherwise make the former successful skip look like a guard failure.
    output = tmp_path / "output"
    summary = tmp_path / "summary"
    output.touch()
    summary.touch()
    result = subprocess.run(
        ["bash", "-e", "-c", guard["run"]],
        cwd=tmp_path,
        env={
            "PATH": os.environ["PATH"],
            "GITHUB_OUTPUT": str(output),
            "GITHUB_STEP_SUMMARY": str(summary),
            **{key: "synthetic" if key in keys else "" for key in KEYS},
        },
        capture_output=True,
        text=True,
    )
    assert result.stderr == ""
    if keys:
        assert result.returncode == 0, result.stdout
        assert output.read_text() == "have_keys=true\n"
        assert "::error::" not in result.stdout
    else:
        assert result.returncode == 1, result.stdout
        assert output.read_text() == "have_keys=false\n"
        assert "::error::" in result.stdout
        assert all(key in result.stdout for key in KEYS)
