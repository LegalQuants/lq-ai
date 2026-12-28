"""Pull request CI keeps every suite, and a live test run needs a key to pass."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]

# Folder the command runs in, and the command.
SUITES = [
    ("desktop", "npm run typecheck"),
    ("desktop", "npm test"),
    ("teams-bridge", "ruff check ."),
    ("teams-bridge", "ruff format --check ."),
    ("teams-bridge", "mypy app"),
    ("teams-bridge", "python -m pytest tests -q"),
    (
        "${{ github.workspace }}",
        "python -m pytest tests/test_error_code_contract.py tests/test_observability.py -q",
    ),
]

# A job can read a repository variable in its `if:`, but not a secret.
SWITCH = "${{ github.event_name == 'workflow_dispatch' || vars.LIVE_EVALS_ENABLED == 'true' }}"
KEYS = ("ANTHROPIC_API_KEY", "OPENAI_API_KEY")


def workflow(name: str) -> dict[str, Any]:
    # PyYAML is already pinned in the keyless CI job's tests/eval-requirements.txt.
    yaml = pytest.importorskip("yaml")
    path = ROOT / ".github/workflows" / name
    loaded: dict[str, Any] = yaml.load(path.read_text(), Loader=yaml.BaseLoader)
    return loaded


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


@pytest.mark.parametrize("name", ["skill-golden.yml", "injection-rates.yml"])
def test_live_run_without_a_key_is_never_a_pass(name: str, tmp_path: Path) -> None:
    [job] = workflow(name)["jobs"].values()
    assert job["if"] == SWITCH
    assert "continue-on-error" not in job

    [guard] = [step for step in job["steps"] if step.get("id") == "guard"]
    assert always_counts(guard)
    assert guard["env"] == {key: f"${{{{ secrets.{key} }}}}" for key in KEYS}

    def check(**keys: str) -> tuple[int, str]:
        output = tmp_path / "output"
        output.write_text("")
        result = subprocess.run(
            ["bash", "-e", "-c", guard["run"]],
            env={"PATH": os.environ["PATH"], "GITHUB_OUTPUT": str(output)}
            | dict.fromkeys(KEYS, "")
            | keys,
            capture_output=True,
            text=True,
        )
        return result.returncode, output.read_text()

    assert check() == (1, "have_keys=false\n")
    for key in KEYS:
        assert check(**{key: "synthetic"}) == (0, "have_keys=true\n")
