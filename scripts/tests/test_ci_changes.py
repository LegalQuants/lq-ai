"""Selection in ci.yml runs every affected job, and every job when the impact is uncertain."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from ci_changes import CI_FILES, JOB_FILES, OTHER_FILES, matches, plan  # noqa: E402

EVERY_JOB = set(JOB_FILES)
SHARED_PYTEST_INPUTS = tuple(
    prefix + filename
    for prefix in ("", "tests/")
    for filename in (
        "conftest.py",
        "pytest.ini",
        ".pytest.ini",
        "pytest.toml",
        ".pytest.toml",
        "pyproject.toml",
        "tox.ini",
        "setup.cfg",
    )
)


def runs(*changed: str) -> set[str]:
    planned = plan(list(changed))
    assert set(planned) == EVERY_JOB
    return {job for job, files in planned.items() if files != "skip"}


@pytest.mark.parametrize(
    ("changed", "jobs"),
    [
        ("web/src/app.html", {"web"}),
        ("api/app/main.py", {"api", "web"}),  # the Learn pages name files and audit actions
        ("api/uv.lock", {"api"}),
        ("docker-compose.yml", {"api"}),
        ("docker-compose.release.yml", {"api", "gateway"}),
        ("deploy/helm/lq-ai/values.yaml", {"api"}),
        ("gateway/uv.lock", {"gateway"}),
        ("gateway/app/errors.py", {"gateway", "api", "web"}),
        ("skills/nda-review/SKILL.md", {"api", "gateway", "web"}),
        ("skills/nda-review/acceptance/fixtures/baseline-mutual.md", {"api", "gateway", "web"}),
        ("skills/community", {"api", "gateway", "web"}),  # the submodule itself
        ("word-addin/src/App.tsx", {"word_addin"}),
        ("word-addin/manifest.xml", {"word_addin", "api"}),
        ("desktop/package.json", {"desktop"}),
        ("teams-bridge/pyproject.toml", {"teams_bridge", "web"}),
        ("teams-bridge/uv.lock", {"teams_bridge", "web"}),
        ("teams-bridge/README.md", {"teams_bridge", "web"}),  # package metadata
        ("teams-bridge/app/main.py", {"teams_bridge", "web"}),
        ("teams-bridge/tests/test_oauth.py", {"teams_bridge", "web"}),
        ("docs/PRD.md", {"api", "web"}),
        ("docs/architecture.md", {"web"}),
        ("tests/pyproject.toml", {"api", "gateway"}),
        ("tests/conftest.py", {"api", "gateway"}),
        ("tests/test_error_code_contract.py", {"api"}),
        ("tests/pii/pytest.ini", {"gateway"}),
        ("README.md", set()),
        ("site/package.json", set()),
        # The unconditional keyless job exercises the golden filters and dependency checks.
        ("tests/eval-requirements.in", set()),
        ("tests/eval-requirements.txt", set()),
        ("tests/golden/README.md", set()),
        ("tests/golden/golden_lib.py", set()),
        ("tests/golden/test_skill_goldens.py", set()),
        ("tests/injection/test_injection_inventory.py", set()),
        ("tests/test_mutation_report.py", set()),
        (".github/workflows/skill-golden.yml", set()),
        (".github/workflows/injection-rates.yml", set()),
        (".github/dependabot.yml", set()),
    ],
)
def test_a_change_runs_the_jobs_that_read_it(changed: str, jobs: set[str]) -> None:
    assert runs(changed) == jobs


def test_jobs_add_up_over_the_files_of_a_pull_request() -> None:
    assert runs("README.md", "desktop/a.ts", "api/b.py") == {"desktop", "api"}


@pytest.mark.parametrize(
    "changed",
    [".github/workflows/ci.yml", ".github/workflows/accessibility.yml", "scripts/ci_changes.py"],
)
def test_a_change_to_the_selection_runs_every_job(changed: str) -> None:
    assert runs("README.md", changed) == EVERY_JOB


@pytest.mark.parametrize(
    "changed",
    [[], ["package.json"], ["shared/a.py"], ["webhooks/a.py"], ["web/a.ts", ".x"]],
)
def test_an_unknown_file_runs_every_job_on_the_whole_repository(changed: list[str]) -> None:
    assert plan(changed) == {}


def test_shared_pytest_inputs_are_in_both_checkouts() -> None:
    # The keyless job checks the full tree. Include tracked files even if a local sparse
    # checkout hides them, and also check new files on disk before they are staged.
    tracked = subprocess.check_output(
        ["git", "ls-files", "--", *SHARED_PYTEST_INPUTS], cwd=ROOT, text=True
    ).splitlines()
    for path in SHARED_PYTEST_INPUTS:
        if path in tracked or (ROOT / path).is_file():
            for job in ("api", "gateway"):
                assert matches(path, JOB_FILES[job]), f"Add {path} to the {job} checkout"


@pytest.mark.parametrize("path", SHARED_PYTEST_INPUTS)
def test_shared_pytest_input_selects_both_jobs_or_forces_a_full_checkout(path: str) -> None:
    if any(matches(path, files) for files in JOB_FILES.values()):
        assert {"api", "gateway"} <= runs(path)
        return
    assert plan([path]) == {}
    assert plan([path, "tests/test_error_code_contract.py"]) == {}
    assert plan(["tests/test_error_code_contract.py", path]) == {}


def test_unknown_shared_test_files_are_not_assumed_to_be_keyless() -> None:
    assert plan(["tests/shared_helper.py"]) == {}
    assert plan(["tests/other/config.toml", "tests/golden/README.md"]) == {}


def test_a_job_that_runs_gets_its_own_files() -> None:
    assert plan(["word-addin/manifest.xml"])["word_addin"] == (
        "/word-addin/\n/tests/fixtures/word_addin_document_edits/"
    )


def test_every_listed_file_exists() -> None:
    for entry in {*CI_FILES, *OTHER_FILES, *(e for files in JOB_FILES.values() for e in files)}:
        path = ROOT / entry
        assert path.is_dir() if entry.endswith("/") else path.is_file(), entry


def git(repo: Path, *args: str) -> None:
    subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
        cwd=repo,
        check=True,
        capture_output=True,
        env={**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"},
    )


def test_api_only_checkout_includes_shared_test_inputs(tmp_path: Path) -> None:
    git(tmp_path, "init", "-q", "-b", "main")
    inputs = [
        "api/uv.lock",
        "word-addin/manifest.xml",
        "skills/nda-review/SKILL.md",
        # The pgvector image test compares CI, both Compose files and the Helm chart.
        ".github/workflows/ci.yml",
        "docker-compose.yml",
        "docker-compose.release.yml",
        "deploy/helm/lq-ai/values.yaml",
    ]
    for path in [*inputs, "README.md", ".github/workflows/other.yml"]:
        (tmp_path / path).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / path).write_text("fixture")
    git(tmp_path, "add", ".")
    git(tmp_path, "commit", "-qm", "fixture")

    files = plan(["api/uv.lock"])["api"].splitlines()
    git(tmp_path, "sparse-checkout", "set", "--no-cone", *files)
    assert not (tmp_path / "README.md").exists()
    assert not (tmp_path / ".github/workflows/other.yml").exists()
    for path in inputs:
        assert (tmp_path / path).is_file(), path


def script(repo: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(ROOT / "scripts/ci_changes.py")],
        cwd=repo,
        capture_output=True,
        text=True,
    )


@pytest.fixture
def pull_request(tmp_path: Path) -> Path:
    """HEAD merges a branch that moves a file from web/ to desktop/ into a target that moved on."""
    git(tmp_path, "init", "-q", "-b", "main")
    for name in ("web/a.ts", "gateway/a.py"):
        (tmp_path / name).parent.mkdir()
        (tmp_path / name).write_text("same content\n" * 9)
    git(tmp_path, "add", ".")
    git(tmp_path, "commit", "-qm", "start")
    git(tmp_path, "switch", "-qc", "branch")
    (tmp_path / "desktop").mkdir()
    git(tmp_path, "mv", "web/a.ts", "desktop/é a.ts")
    git(tmp_path, "commit", "-qm", "move")
    git(tmp_path, "switch", "-q", "main")
    (tmp_path / "gateway/a.py").write_text("changed on the target branch\n")
    git(tmp_path, "commit", "-qam", "target moves on")
    git(tmp_path, "merge", "-q", "--no-ff", "-m", "merge", "branch")
    return tmp_path


def test_the_script_reads_the_pull_request_and_nothing_else(pull_request: Path) -> None:
    result = script(pull_request)
    assert result.returncode == 0, result.stderr
    blocks = result.stdout.split("\nEND\n")[:-1]
    outputs = dict(block.split("<<END\n") for block in blocks)
    # Both ends of the move count. The gateway change came from the target branch.
    assert {job for job, files in outputs.items() if files != "skip"} == {"web", "desktop"}
    assert outputs["desktop"] == "/desktop/"
    assert set(outputs) == EVERY_JOB


def test_the_script_fails_when_there_is_no_merge_to_read(pull_request: Path) -> None:
    git(pull_request, "checkout", "-q", "HEAD^1")
    result = script(pull_request)
    assert result.returncode != 0
    assert result.stdout == ""
