"""Pull request CI keeps every suite, and a live test run needs a key to pass."""

from __future__ import annotations

import os
import re
import subprocess
import tomllib
from pathlib import Path
from typing import Any

import pytest
from packaging.version import Version
from workflow_helpers import workflow

ROOT = Path(__file__).resolve().parents[2]
TEAMS = ROOT / "teams-bridge"
INSTALL_UV = "pip install uv==0.13.10"

# Folder the command runs in, and the command.
SUITES = [
    ("desktop", "npm run typecheck"),
    ("desktop", "npm test"),
    ("api", INSTALL_UV),
    ("gateway", INSTALL_UV),
    ("teams-bridge", INSTALL_UV),
    ("teams-bridge", "uv lock --check"),
    (
        "teams-bridge",
        'uv sync --frozen --extra dev --require-build-hashes\necho "$PWD/.venv/bin" >> "$GITHUB_PATH"\n',
    ),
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


def test_teams_bridge_pins_its_isolated_build_backend() -> None:
    project = tomllib.loads((TEAMS / "pyproject.toml").read_text())
    lock = tomllib.loads((TEAMS / "uv.lock").read_text())
    [backend] = lock["manifest"]["build-constraints"]
    assert backend["name"] == "setuptools"
    assert re.fullmatch(r"==\d+\.\d+\.\d+", backend["specifier"])
    [digest] = backend["hashes"]
    assert re.fullmatch(r"sha256:[0-9a-f]{64}", digest)
    assert project["build-system"] == {
        "requires": [f"setuptools{backend['specifier']}"],
        "build-backend": "setuptools.build_meta",
    }


def test_teams_bridge_locks_a_patched_pytest() -> None:
    # GHSA-6w46-j5rx-g56g affects pytest's temporary directories on Unix.
    lock = tomllib.loads((TEAMS / "uv.lock").read_text())
    [runner] = [package for package in lock["package"] if package["name"] == "pytest"]
    assert Version(runner["version"]) >= Version("9.0.3")


def test_dependabot_tracks_the_teams_bridge_lock() -> None:
    yaml = pytest.importorskip("yaml")
    config = yaml.safe_load((ROOT / ".github/dependabot.yml").read_text())
    [teams] = [
        entry
        for entry in config["updates"]
        if entry["package-ecosystem"] == "uv" and entry.get("directory") == "/teams-bridge"
    ]
    assert teams["schedule"] == {"interval": "cron", "cronjob": "0 0 28 * *"}
    assert teams["cooldown"] == {"default-days": 7}
    assert teams["open-pull-requests-limit"] == 5
    [group] = teams["groups"].values()
    assert group == {
        "applies-to": "version-updates",
        "patterns": ["*"],
        "update-types": ["minor", "patch"],
    }


@pytest.mark.parametrize("name", LIVE_WORKFLOWS)
def test_live_runs_are_manual_or_opted_in_schedules(name: str) -> None:
    config = workflow(name)
    assert set(config["on"]) == {"schedule", "workflow_dispatch"}
    assert config["on"]["schedule"]
    [job] = config["jobs"].values()
    assert job["if"] == SWITCH
    assert "continue-on-error" not in job


@pytest.mark.parametrize(("skills", "valid"), [("contract-qa,nda-review", True), ("typo", False)])
def test_manual_skill_filter_is_checked_before_keys(skills: str, valid: bool) -> None:
    steps = workflow("skill-golden.yml")["jobs"]["golden"]["steps"]
    [check] = [step for step in steps if step.get("id") == "validate-skills"]
    [guard] = [step for step in steps if step.get("id") == "guard"]
    assert steps.index(check) < steps.index(guard)
    assert check["if"] == "github.event_name == 'workflow_dispatch' && inputs.skills != ''"
    assert "continue-on-error" not in check
    assert check["env"] == {"LQ_GOLDEN_SKILLS": "${{ inputs.skills }}"}
    assert "${{" not in check["run"]
    result = subprocess.run(
        ["bash", "-e", "-c", check["run"]],
        cwd=ROOT,
        env={"PATH": os.environ["PATH"], "LQ_GOLDEN_SKILLS": skills},
        capture_output=True,
        text=True,
    )
    assert (result.returncode == 0) == valid, result.stderr
    if not valid:
        assert "LQ_GOLDEN_SKILLS" in result.stderr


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
