"""Pull request CI keeps every suite it needs, and a live test run needs a key to pass."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from ci_changes import JOB_FILES, plan  # noqa: E402

# The jobs in ci.yml a pull request can skip, and the name scripts/ci_changes.py has for each.
SELECTED = {
    "web-checks": "web",
    "word-addin-checks": "word_addin",
    "desktop-checks": "desktop",
    "api-checks": "api",
    "gateway-checks": "gateway",
    "teams-bridge-checks": "teams_bridge",
}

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
    (
        "${{ github.workspace }}",
        "python -m unittest discover -s tests -p test_mutation_report.py -v",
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


def without_selection() -> dict[str, dict[str, Any]]:
    """The jobs of ci.yml, less the condition that skips a job when its files are unchanged."""
    jobs: dict[str, dict[str, Any]] = workflow("ci.yml")["jobs"]
    for job, key in SELECTED.items():
        # `!cancelled()` makes the job run, not skip, when the `changes` job fails.
        condition = f"${{{{ !cancelled() && needs.changes.outputs.{key} != 'skip' }}}}"
        assert (jobs[job]["needs"], jobs[job].pop("if")) == ("changes", condition)
    return jobs


def test_only_the_changed_files_can_skip_a_job() -> None:
    config = workflow("ci.yml")
    assert "paths" not in str(config["on"])  # a workflow skipped by its paths blocks the merge
    assert {"pull_request", "push", "workflow_dispatch"} == set(config["on"])

    jobs = without_selection()
    changes = jobs.pop("changes")
    assert all(always_counts(job) for job in jobs.values())

    # Skipped on main and on a manual run, which leaves every output empty.
    assert changes["if"] == "github.event_name == 'pull_request'"
    assert "continue-on-error" not in changes
    keys = SELECTED.values()
    assert changes["outputs"] == {key: f"${{{{ steps.plan.outputs.{key} }}}}" for key in keys}
    [checkout, plan_step] = changes["steps"]
    assert checkout["with"]["fetch-depth"] == "2"
    assert plan_step["id"] == "plan"
    assert plan_step["run"] == 'python3 scripts/ci_changes.py >> "$GITHUB_OUTPUT"'


def test_every_list_of_files_belongs_to_a_job() -> None:
    assert sorted(SELECTED.values()) == sorted(JOB_FILES)


@pytest.mark.parametrize("job", SELECTED)
def test_a_job_checks_out_only_the_files_on_its_list(job: str) -> None:
    [checkout] = [
        step
        for step in workflow("ci.yml")["jobs"][job]["steps"]
        if step.get("uses", "").startswith("actions/checkout@")
    ]
    files = f"${{{{ needs.changes.outputs.{SELECTED[job]} }}}}"
    assert checkout["with"]["sparse-checkout"] == files
    assert checkout["with"]["sparse-checkout-cone-mode"] == "false"


def test_accessibility_runs_even_on_a_readme_only_pull_request() -> None:
    # All selectable jobs skip this PR. DE-232 still requires the accessibility scan.
    assert plan(["README.md"]) == dict.fromkeys(SELECTED.values(), "skip")
    config = workflow("accessibility.yml")
    assert config["on"] == {
        "pull_request": "",
        "push": {"branches": ["main"]},
        "workflow_dispatch": "",
    }
    job = config["jobs"]["accessibility"]
    assert always_counts(job) and "needs" not in job
    assert job["name"] == "Accessibility (axe A/AA regressions)"
    runs = {step.get("run") for step in job["steps"] if always_counts(step)}
    assert {"npm run cy:a11y", "npm run cy:a11y:proof"} <= runs


def test_accessibility_can_read_the_baseline_history() -> None:
    checkout = workflow("accessibility.yml")["jobs"]["accessibility"]["steps"][0]
    assert checkout["uses"].startswith("actions/checkout@")
    assert checkout["with"]["fetch-depth"] == "0"
    assert checkout["with"]["persist-credentials"] == "false"
    assert "sparse-checkout" not in checkout["with"]


@pytest.mark.parametrize(("folder", "command"), SUITES)
def test_pull_request_ci_runs_the_suite(folder: str, command: str) -> None:
    config = workflow("ci.yml")
    assert config["on"]["pull_request"] == {"branches": ["**"]}
    runs = []
    for job in filter(always_counts, without_selection().values()):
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
