"""Pull request CI keeps every suite it needs, and a live test run needs a key to pass."""

from __future__ import annotations

import os
import re
import subprocess
import sys
import tomllib
from pathlib import Path
from typing import Any

import pytest
from packaging.version import Version
from workflow_helpers import workflow

ROOT = Path(__file__).resolve().parents[2]
TEAMS = ROOT / "teams-bridge"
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

WORKSPACE = "${{ github.workspace }}"
INSTALL_UV = "pip install uv==0.13.10"
# Job, effective working directory and command. Several jobs run tests at the repository root.
SUITES = [
    ("desktop-checks", "desktop", "npm run typecheck"),
    ("desktop-checks", "desktop", "npm test"),
    ("teams-bridge-checks", "teams-bridge", INSTALL_UV),
    ("teams-bridge-checks", "teams-bridge", "uv lock --check"),
    (
        "teams-bridge-checks",
        "teams-bridge",
        'uv sync --frozen --extra dev --require-build-hashes\necho "$PWD/.venv/bin" >> "$GITHUB_PATH"\n',
    ),
    ("teams-bridge-checks", "teams-bridge", "ruff check ."),
    ("teams-bridge-checks", "teams-bridge", "ruff format --check ."),
    ("teams-bridge-checks", "teams-bridge", "mypy app"),
    ("teams-bridge-checks", "teams-bridge", "python -m pytest tests -q"),
    ("api-checks", WORKSPACE, "test -s word-addin/manifest.xml\ntest -d skills\n"),
    ("api-checks", "api", INSTALL_UV),
    ("api-checks", "api", "uv lock --check"),
    ("api-checks", WORKSPACE, "ruff check api scripts script_runner"),
    ("api-checks", WORKSPACE, "ruff format --check api scripts script_runner"),
    ("api-checks", "api", "mypy app tests ../script_runner"),
    (
        "api-checks",
        WORKSPACE,
        "python -m pytest tests/test_error_code_contract.py tests/test_observability.py -q",
    ),
    ("gateway-checks", "gateway", INSTALL_UV),
    ("gateway-checks", "gateway", "uv lock --check"),
    ("gateway-checks", WORKSPACE, "python -m pytest tests/pii/test_fixture_integrity.py -q"),
    (
        "keyless-eval-checks",
        WORKSPACE,
        "python -m pip install --require-hashes --only-binary=:all: -r tests/eval-requirements.txt\n",
    ),
    (
        "keyless-eval-checks",
        WORKSPACE,
        'python -m pytest tests/golden tests/injection -m "not golden_live and not injection_live" -q',
    ),
    ("keyless-eval-checks", WORKSPACE, "python -m pytest scripts/tests -q"),
    (
        "keyless-eval-checks",
        WORKSPACE,
        "python -m unittest discover -s tests -p test_mutation_report.py -v",
    ),
    ("release-image-checks", WORKSPACE, "./scripts/release-image-check.sh"),
]

LIVE_WORKFLOWS = ("skill-golden.yml", "injection-rates.yml")
# Manual runs bypass this switch. Schedules require opt-in even when keys exist.
SWITCH = "${{ github.event_name == 'workflow_dispatch' || vars.LIVE_EVALS_ENABLED == 'true' }}"
KEYS = ("ANTHROPIC_API_KEY", "OPENAI_API_KEY")


def always_counts(part: dict[str, Any]) -> bool:
    """No condition can skip this job or step, and its failure is not ignored."""
    return "if" not in part and "continue-on-error" not in part


def without_selection() -> dict[str, dict[str, Any]]:
    """The jobs of ci.yml, less the condition that skips a job when its files are unchanged."""
    jobs: dict[str, dict[str, Any]] = workflow("ci.yml")["jobs"]
    for job, key in SELECTED.items():
        # A failed planner may already have emitted "skip". Only a successful job can skip tests.
        condition = (
            "${{ !cancelled() && (needs.changes.result != 'success' || "
            f"needs.changes.outputs.{key} != 'skip') }}}}"
        )
        assert (jobs[job]["needs"], jobs[job].pop("if")) == ("changes", condition)
    return jobs


def test_only_the_changed_files_can_skip_a_job() -> None:
    config = workflow("ci.yml")
    assert config["on"] == {
        "pull_request": {"branches": ["**"]},
        "push": {"branches": ["main"]},
        "workflow_dispatch": "",
    }

    jobs = without_selection()
    changes = jobs.pop("changes")
    assert all(always_counts(job) for job in jobs.values())

    # Skipped on main and on a manual run. Neither can restrict tests or checkout.
    assert changes["if"] == "github.event_name == 'pull_request'"
    assert "continue-on-error" not in changes
    keys = SELECTED.values()
    assert changes["outputs"] == {key: f"${{{{ steps.plan.outputs.{key} }}}}" for key in keys}
    [checkout, plan_step] = changes["steps"]
    assert always_counts(checkout) and always_counts(plan_step)
    assert checkout["with"]["fetch-depth"] == "2"
    assert plan_step["id"] == "plan"
    assert plan_step["run"] == 'python3 scripts/ci_changes.py >> "$GITHUB_OUTPUT"'


def test_every_list_of_files_belongs_to_a_job() -> None:
    assert sorted(SELECTED.values()) == sorted(JOB_FILES)


@pytest.mark.parametrize("job_id", ["keyless-eval-checks", "release-image-checks"])
def test_unconditional_jobs_are_independent_and_get_the_full_tree(job_id: str) -> None:
    job = workflow("ci.yml")["jobs"][job_id]
    assert always_counts(job) and "needs" not in job
    [checkout] = [
        step for step in job["steps"] if step.get("uses", "").startswith("actions/checkout@")
    ]
    assert always_counts(checkout)
    inputs = checkout.get("with", {})
    assert "filter" not in inputs and "sparse-checkout" not in inputs
    if job_id == "release-image-checks":
        assert inputs["submodules"] == "recursive"


@pytest.mark.parametrize(("job", "key"), SELECTED.items())
def test_checkout_ignores_partial_outputs_from_a_failed_planner(job: str, key: str) -> None:
    [checkout] = [
        step
        for step in workflow("ci.yml")["jobs"][job]["steps"]
        if step.get("uses", "").startswith("actions/checkout@")
    ]
    # An empty input gives actions/checkout the full repository, even after a path was emitted.
    files = f"${{{{ needs.changes.result == 'success' && needs.changes.outputs.{key} || '' }}}}"
    assert always_counts(checkout)
    assert checkout["with"]["sparse-checkout"] == files
    assert checkout["with"]["sparse-checkout-cone-mode"] == "false"


def test_accessibility_runs_even_on_a_readme_only_pull_request() -> None:
    # All selectable jobs skip this PR. DE-232 still requires the accessibility scan.
    assert plan(["README.md"]) == dict.fromkeys(SELECTED.values(), "skip")
    config = workflow("accessibility.yml")
    # The scanner requires either the tested PR merge or the original push's before SHA.
    assert config["on"] == {
        "pull_request": "",
        "push": {"branches": ["main"]},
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


def test_release_recovery_retries_the_push_run_by_id() -> None:
    guide = (ROOT / "docs/BUILD-AND-RELEASE.md").read_text()
    assert "gh workflow run accessibility.yml" not in guide
    lookup = "gh run list -R LegalQuants/lq-ai --branch main --event push --commit PASTE_FULL_SHA"
    retry = "gh run rerun RUN_ID -R LegalQuants/lq-ai"
    watch = "gh run watch RUN_ID -R LegalQuants/lq-ai --exit-status"
    assert guide.index(lookup) < guide.index(retry) < guide.index(watch)
    assert "databaseId" in guide[guide.index(lookup) : guide.index(retry)]


@pytest.mark.parametrize(("job_id", "folder", "command"), SUITES)
def test_pull_request_ci_runs_the_suite(job_id: str, folder: str, command: str) -> None:
    job = without_selection()[job_id]
    assert always_counts(job)
    default = job.get("defaults", {}).get("run", {}).get("working-directory", WORKSPACE)
    runs = [
        (step.get("working-directory", default), step.get("run"))
        for step in job["steps"]
        if always_counts(step)
    ]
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


PASSED = '{"skill":"nda-review","fixture":"sample","result":{"passed":true}}'
MISSED = '{"skill":"nda-review","fixture":"sample","result":{"passed":false,"failures":[]}}'


@pytest.mark.parametrize(
    ("record", "report", "pytest_status", "expected"),
    [
        ("", "", 0, 1),
        ("1", "", 0, 1),
        ("", "{}", 0, 1),
        ("", "truncated", 0, 1),
        ("", '{"skill":"nda-review","fixture":"sample","result":{"passed":"false"}}', 0, 1),
        ("", PASSED, 0, 0),
        ("1", MISSED, 0, 0),
        ("", MISSED, 1, 1),
        ("", PASSED, 2, 2),
        ("1", "", 3, 3),
    ],
)
def test_golden_step_requires_a_fresh_result(
    tmp_path: Path, record: str, report: str, pytest_status: int, expected: int
) -> None:
    steps = workflow("skill-golden.yml")["jobs"]["golden"]["steps"]
    [harness] = [step for step in steps if step.get("id") == "harness"]
    [upload] = [step for step in steps if step.get("with", {}).get("name") == "golden-reports"]
    assert harness["if"] == "steps.guard.outputs.have_keys == 'true'"
    assert "continue-on-error" not in harness
    assert upload["if"] == (
        "always() && steps.guard.outputs.have_keys == 'true' && steps.harness.outputs.report_dir != ''"
    )
    assert "${{ steps.harness.outputs.report_dir }}/" in upload["with"]["path"]
    assert "*.observed.json" in upload["with"]["path"]

    # Simulate pytest without starting the stack. A previous report cannot satisfy this run.
    stale = tmp_path / "golden-report"
    stale.mkdir()
    (stale / "stale.json").write_text(PASSED)
    stub = tmp_path / "pytest"
    stub.write_text(
        """#!/bin/sh
set -eu
[ "$*" = "tests/golden -m golden_live -q" ] || exit 64
if [ -n "$REPORT" ]; then
  echo "$REPORT" > "$LQ_GOLDEN_REPORT_DIR/fixture.json"
fi
exit "$PYTEST_STATUS"
"""
    )
    stub.chmod(0o755)
    output = tmp_path / "output"
    result = subprocess.run(
        ["bash", "-e", "-c", harness["run"]],
        cwd=tmp_path,
        env={
            "PATH": f"{tmp_path}:{os.environ['PATH']}",
            "GITHUB_OUTPUT": str(output),
            "LQ_GOLDEN_RECORD": record,
            "REPORT": report,
            "PYTEST_STATUS": str(pytest_status),
        },
        capture_output=True,
        text=True,
    )
    assert result.returncode == expected, result.stdout + result.stderr
    outputs = dict(line.split("=", 1) for line in output.read_text().splitlines())
    folder = tmp_path / outputs["report_dir"]
    assert folder.is_dir() and folder != stale
    if report:
        assert (folder / "fixture.json").read_text().strip() == report
    if report in (PASSED, MISSED):
        assert outputs["completed"] == "true"
        assert "::error::" not in result.stdout
    else:
        assert "completed" not in outputs
        assert "::error::" in result.stdout and "no completed fixture reports" in result.stdout


@pytest.mark.parametrize("completed", [True, False])
def test_golden_issue_distinguishes_missing_reports(tmp_path: Path, completed: bool) -> None:
    steps = workflow("skill-golden.yml")["jobs"]["golden"]["steps"]
    [issue] = [step for step in steps if step["name"].startswith("File or refresh")]
    assert issue["if"] == "failure() && steps.guard.outputs.have_keys == 'true'"
    assert issue["env"]["REPORT_DIR"] == "${{ steps.harness.outputs.report_dir }}"
    assert issue["env"]["COMPLETED"] == "${{ steps.harness.outputs.completed }}"
    reports = tmp_path / "reports"
    reports.mkdir()
    if completed:
        (reports / "fixture.json").write_text(MISSED)
    # Render only the Markdown. Never invoke the publishing commands.
    body, separator, _ = issue["run"].partition("\ngh label create ")
    assert separator and "gh " not in body
    subprocess.run(
        ["bash", "-e", "-c", body],
        cwd=tmp_path,
        env={
            "PATH": os.environ["PATH"],
            "RUN_URL": "https://example.invalid/run",
            "REPORT_DIR": str(reports),
            "COMPLETED": "true" if completed else "",
        },
        check=True,
    )
    markdown = (tmp_path / "issue-body.md").read_text()
    assert "https://example.invalid/run" in markdown
    assert ("nda-review / sample" in markdown) is completed
    assert ("golden-reports" in markdown) is completed
    assert ("No completed fixture reports" in markdown) is not completed
    assert "fell below" not in markdown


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
