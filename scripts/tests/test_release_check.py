"""Tests for scripts/release_check.py and the workflow that calls it. No network."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import release_check

ROOT = Path(__file__).resolve().parents[2]
REPO = "example/repo"
# Saved before the fixtures below replace subprocess.run for the script.
REAL_RUN = subprocess.run


def git(*args: str) -> str:
    result = REAL_RUN(["git", *args], check=True, capture_output=True, text=True)
    return result.stdout.strip()


def commit(message: str) -> str:
    git("commit", "--allow-empty", "-m", message)
    return git("rev-parse", "HEAD")


@pytest.fixture
def repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", "/dev/null")
    monkeypatch.setenv("GIT_CONFIG_SYSTEM", "/dev/null")
    git("init", "--initial-branch=main")
    git("config", "user.name", "Test")
    git("config", "user.email", "test@example.invalid")
    commit("start")
    return tmp_path


def pr(number: int, *, label: str = "breaking-change", merged: bool = True) -> dict[str, Any]:
    return {
        "number": number,
        "merged_at": "2026-01-01T00:00:00Z" if merged else None,
        "labels": [{"name": label}],
    }


class Lookup:
    """Stands in for ``gh``; git commands still run for real."""

    def __init__(self) -> None:
        self.pages: list[list[dict[str, Any]]] = [[]]
        self.error = ""
        self.calls: list[list[str]] = []

    def run(self, argv: Any, **kwargs: Any) -> subprocess.CompletedProcess[str]:
        if argv[0] != "gh":
            return REAL_RUN(argv, **kwargs)
        self.calls.append(list(argv))
        if self.error:
            return subprocess.CompletedProcess(argv, 1, "", self.error)
        return subprocess.CompletedProcess(argv, 0, json.dumps(self.pages), "")


@pytest.fixture
def lookup(monkeypatch: pytest.MonkeyPatch) -> Lookup:
    fake = Lookup()
    monkeypatch.setattr(release_check.subprocess, "run", fake.run)
    return fake


def version(monkeypatch: pytest.MonkeyPatch, tag: str) -> int:
    monkeypatch.setenv("RELEASE_TAG", tag)
    monkeypatch.setenv("GITHUB_REPOSITORY", REPO)
    return release_check.main(["version"])


def release_after(tag: str, subject: str = "Change an API (#7)", body: str = "") -> None:
    """Tag v1.2.0, add one squash-merged change, and tag the next release on it."""
    git("tag", "v1.2.0")
    commit(f"{subject}\n\n{body}")
    git("tag", tag)


# --- Does the change force a bigger version? ---


def test_first_release(repo: Path, lookup: Lookup, monkeypatch: pytest.MonkeyPatch) -> None:
    git("tag", "v0.1.0")
    lookup.error = "must not be needed"
    assert version(monkeypatch, "v0.1.0") == 0
    assert lookup.calls == []


def test_empty_range(repo: Path, lookup: Lookup, monkeypatch: pytest.MonkeyPatch) -> None:
    git("tag", "v1.2.0")
    git("tag", "v1.2.1")
    lookup.pages = [[pr(7)]]
    assert version(monkeypatch, "v1.2.1") == 0


@pytest.mark.parametrize(
    ("tag", "body"), [("v1.2.1", ""), ("v1.3.0", ""), ("v1.2.1", "[allow-breaking-in-patch]")]
)
def test_failed_lookup_stops_every_run(
    repo: Path,
    lookup: Lookup,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    tag: str,
    body: str,
) -> None:
    release_after(tag, body=body)
    lookup.error = "HTTP 502 on page 3"
    assert version(monkeypatch, tag) == 1
    assert "::error::" in capsys.readouterr().out


@pytest.mark.parametrize("answer", ["", '{"message": "Bad credentials"}', "[[{}]]"])
def test_unreadable_lookup_stops_the_run(
    repo: Path, monkeypatch: pytest.MonkeyPatch, answer: str
) -> None:
    def fake(argv: Any, **kwargs: Any) -> subprocess.CompletedProcess[str]:
        if argv[0] != "gh":
            return REAL_RUN(argv, **kwargs)
        return subprocess.CompletedProcess(argv, 0, answer, "")

    release_after("v1.2.1")
    monkeypatch.setattr(release_check.subprocess, "run", fake)
    assert version(monkeypatch, "v1.2.1") == 1


def test_breaking_change_in_a_patch(
    repo: Path,
    lookup: Lookup,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    release_after("v1.2.1")
    lookup.pages = [[pr(7)]]
    assert version(monkeypatch, "v1.2.1") == 1
    out = capsys.readouterr().out
    assert "  #7" in out
    assert "use v1.3.0" in out


@pytest.mark.parametrize("tag", ["v1.3.0", "v2.0.0"])
def test_allowed_minor_or_major(
    repo: Path, lookup: Lookup, monkeypatch: pytest.MonkeyPatch, tag: str
) -> None:
    release_after(tag)
    lookup.pages = [[pr(7)]]
    assert version(monkeypatch, tag) == 0


def test_override(
    repo: Path,
    lookup: Lookup,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    release_after("v1.2.1", body="[allow-breaking-in-patch]")
    lookup.pages = [[pr(7)]]
    assert version(monkeypatch, "v1.2.1") == 0
    assert "::warning::[allow-breaking-in-patch]" in capsys.readouterr().out


def test_breaking_pr_beyond_the_first_200(
    repo: Path, lookup: Lookup, monkeypatch: pytest.MonkeyPatch
) -> None:
    release_after("v1.2.1", "Change an API (#1)")
    newer = [pr(number) for number in range(1000, 1300)]
    lookup.pages = [newer[:100], newer[100:200], newer[200:], [pr(1)]]
    assert version(monkeypatch, "v1.2.1") == 1
    assert lookup.calls == [
        ["gh", "api", "--paginate", "--slurp", f"repos/{REPO}/pulls?state=closed&per_page=100"]
    ]


def test_unmerged_and_differently_labelled_prs_do_not_count(
    repo: Path, lookup: Lookup, monkeypatch: pytest.MonkeyPatch
) -> None:
    release_after("v1.2.1")
    lookup.pages = [[pr(7, merged=False), pr(7, label="bug")]]
    assert version(monkeypatch, "v1.2.1") == 0


def test_tags_off_the_released_history_are_ignored(
    repo: Path,
    lookup: Lookup,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    release_after("v1.2.1")
    git("checkout", "--orphan", "upstream")
    commit("another project's release")
    git("tag", "v9.0.0")
    git("checkout", "main")
    lookup.pages = [[pr(7)]]
    assert version(monkeypatch, "v1.2.1") == 1
    assert "Comparing v1.2.0..v1.2.1" in capsys.readouterr().out


def test_previous_release_is_the_highest_number(
    repo: Path,
    lookup: Lookup,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    for tag in ("v1.8.0", "v1.9.0", "v1.10.0"):
        git("tag", tag)
        commit(f"work after {tag}")
    git("tag", "v1.10.1")
    assert version(monkeypatch, "v1.10.1") == 0
    assert "Comparing v1.10.0..v1.10.1" in capsys.readouterr().out


def test_changes_before_the_previous_release_do_not_count(
    repo: Path, lookup: Lookup, monkeypatch: pytest.MonkeyPatch
) -> None:
    commit("Change an API (#7)")
    git("tag", "v1.2.0")
    commit("Fix a typo (#8)")
    git("tag", "v1.2.1")
    lookup.pages = [[pr(7)]]
    assert version(monkeypatch, "v1.2.1") == 0


def test_override_counts_only_on_the_tagged_commit(
    repo: Path, lookup: Lookup, monkeypatch: pytest.MonkeyPatch
) -> None:
    git("tag", "v1.2.0")
    commit("Change an API (#7)\n\n[allow-breaking-in-patch]")
    commit("Prepare v1.2.1 (#8)")
    git("tag", "v1.2.1")
    lookup.pages = [[pr(7)]]
    assert version(monkeypatch, "v1.2.1") == 1


def test_failed_git_command_stops_the_run(
    tmp_path: Path, lookup: Lookup, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("GIT_CEILING_DIRECTORIES", str(tmp_path.parent))
    assert version(monkeypatch, "v1.2.1") == 1


# --- May this run publish? ---


def publish(monkeypatch: pytest.MonkeyPatch, event: str, ref: str, sha: str) -> tuple[int, str]:
    output = Path("github-output")
    output.unlink(missing_ok=True)
    monkeypatch.setenv("GITHUB_EVENT_NAME", event)
    monkeypatch.setenv("GITHUB_REF", ref)
    monkeypatch.setenv("GITHUB_SHA", sha)
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    code = release_check.main(["publish"])
    return code, output.read_text() if output.exists() else ""


@pytest.fixture
def history(repo: Path) -> tuple[str, str]:
    """A commit in main's history, and one that only a pushed side branch has."""
    on_main = git("rev-parse", "HEAD")
    commit("later work on main")
    git("update-ref", "refs/remotes/origin/main", "HEAD")
    git("checkout", "-b", "side", on_main)
    on_side = commit("not on main")
    git("update-ref", "refs/remotes/origin/side", on_side)
    return on_main, on_side


def test_manual_run_on_a_branch(history: tuple[str, str], monkeypatch: pytest.MonkeyPatch) -> None:
    result = publish(monkeypatch, "workflow_dispatch", "refs/heads/main", history[0])
    assert result == (0, "push=false\n")


def test_manual_run_on_a_tag(history: tuple[str, str], monkeypatch: pytest.MonkeyPatch) -> None:
    result = publish(monkeypatch, "workflow_dispatch", "refs/tags/v1.2.3", history[0])
    assert result == (0, "push=false\n")


def test_tag_outside_mains_history(
    history: tuple[str, str],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    result = publish(monkeypatch, "push", "refs/tags/v1.2.3", history[1])
    assert result == (1, "")
    assert "push the branch first" in capsys.readouterr().out


def test_tag_on_main(history: tuple[str, str], monkeypatch: pytest.MonkeyPatch) -> None:
    result = publish(monkeypatch, "push", "refs/tags/v1.2.3", history[0])
    assert result == (0, "push=true\n")


@pytest.mark.parametrize("branch", ["release/0.6.x", "release/0.6/hotfix"])
def test_tag_on_a_pushed_release_branch(
    history: tuple[str, str], monkeypatch: pytest.MonkeyPatch, branch: str
) -> None:
    git("update-ref", f"refs/remotes/origin/{branch}", history[1])
    result = publish(monkeypatch, "push", "refs/tags/v1.2.3", history[1])
    assert result == (0, "push=true\n")


@pytest.mark.parametrize(
    "ref",
    [
        "refs/remotes/origin/release",
        "refs/remotes/origin/release-notes/x",
        "refs/remotes/origin/releases/x",
        "refs/remotes/origin/feature/release/x",
        "refs/remotes/fork/release/x",
        "refs/heads/release/unpushed",
        "refs/tags/v1.2.3",  # the pushed tag itself, which the checkout also holds
    ],
)
def test_other_refs_do_not_count(
    history: tuple[str, str], monkeypatch: pytest.MonkeyPatch, ref: str
) -> None:
    git("update-ref", ref, history[1])
    assert publish(monkeypatch, "push", "refs/tags/v1.2.3", history[1]) == (1, "")


def test_no_main_and_no_release_branch(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    sha = git("rev-parse", "HEAD")
    assert publish(monkeypatch, "push", "refs/tags/v1.2.3", sha) == (1, "")


def test_unanswerable_history_stops_the_run(
    history: tuple[str, str],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert publish(monkeypatch, "push", "refs/tags/v1.2.3", "0" * 40) == (1, "")
    assert "::error::`git for-each-ref" in capsys.readouterr().out


# --- The workflow ---


def workflow(name: str = "release.yml") -> dict[str, Any]:
    # PyYAML is already pinned in the keyless CI job's tests/eval-requirements.txt.
    yaml = pytest.importorskip("yaml")
    path = ROOT / ".github/workflows" / name
    loaded: dict[str, Any] = yaml.load(path.read_text(), Loader=yaml.BaseLoader)
    return loaded


def test_only_the_script_sets_the_publish_switch() -> None:
    config = workflow()
    jobs = config["jobs"]
    assert set(config["on"]) == {"push", "workflow_dispatch"}
    assert not config["on"]["workflow_dispatch"]
    assert set(config["on"]["push"]) == {"tags"}

    setup = jobs["setup"]
    assert setup["outputs"]["push"] == "${{ steps.publish.outputs.push }}"
    [step] = [step for step in setup["steps"] if step.get("id") == "publish"]
    assert step == {
        "name": step["name"],
        "id": "publish",
        "run": "python3 scripts/release_check.py publish",
    }

    switch = "${{ needs.setup.outputs.push }}"
    condition = "${{ needs.setup.outputs.push == 'true' }}"
    for name in ("build-backend", "build-frontend"):
        assert jobs[name]["with"]["push"] == switch
    for name in ("sbom", "sign"):
        assert jobs[name]["if"] == condition
    # No other job can publish through the reusable build workflow.
    assert [n for n, job in jobs.items() if "uses" in job] == ["build-backend", "build-frontend"]

    for job in jobs.values():
        for step in job.get("steps", []):
            text = step.get("run", "")
            assert "push=" not in text
            assert "${{" not in text


def test_a_failed_check_stops_every_later_job() -> None:
    jobs = workflow()["jobs"]
    assert {name: job.get("needs") for name, job in jobs.items()} == {
        "setup": None,
        "version-consistency": "setup",
        "build-backend": ["setup", "version-consistency"],
        "build-frontend": ["setup", "build-backend"],
        "sbom": ["setup", "build-backend", "build-frontend"],
        "sign": ["setup", "build-backend", "build-frontend", "sbom"],
    }
    # A condition such as always() would run a job after a failed one.
    assert {name for name, job in jobs.items() if "if" in job} == {"sbom", "sign"}
    checks = jobs["setup"]["steps"] + jobs["version-consistency"]["steps"]
    assert [(step["if"], step["run"]) for step in checks if "if" in step] == [
        (
            "startsWith(needs.setup.outputs.tag, 'v')",
            "python3 scripts/release_check.py version",
        )
    ]
    for part in [*jobs.values(), *checks]:
        assert "continue-on-error" not in part


def test_the_build_workflow_obeys_the_publish_switch() -> None:
    config = workflow("build-image.yml")
    assert set(config["on"]) == {"workflow_call"}
    steps = config["jobs"]["build"]["steps"]
    action = {step["uses"].split("@")[0]: step for step in steps if "uses" in step}
    assert action["docker/build-push-action"]["with"]["push"] == "${{ inputs.push == 'true' }}"
    for name in ("docker/login-action", "actions/attest-build-provenance"):
        assert action[name]["if"] == "inputs.push == 'true'"
    assert not [step for step in steps if "run" in step]


def test_the_published_web_image_includes_the_word_pane() -> None:
    build = workflow("release.yml")["jobs"]["build-frontend"]
    assert build["uses"] == "./.github/workflows/build-image.yml"
    entries = build["strategy"]["matrix"]["include"]
    [web] = [entry for entry in entries if entry["service"] == "web"]
    assert web["context"] == "./web"
    assert web["file"] == "web/Dockerfile"
    args = web["build_args"].splitlines()
    assert [arg for arg in args if arg.startswith("WORD_ADDIN=")] == ["WORD_ADDIN=true"]
    # The pane and the web app must call the same public API path.
    assert [arg for arg in args if arg.startswith("PUBLIC_LQ_AI_API_BASE_URL=")] == [
        "PUBLIC_LQ_AI_API_BASE_URL=/lq/api/v1"
    ]
    assert web["build_contexts"] == "word-addin-src=./word-addin"
    for entry in entries:
        if entry["service"] != "web":
            assert "WORD_ADDIN" not in entry.get("build_args", "")
            assert "word-addin-src" not in entry.get("build_contexts", "")
    assert build["with"]["build_args"] == "${{ matrix.build_args }}"
    assert build["with"]["build_contexts"] == "${{ matrix.build_contexts }}"

    steps = workflow("build-image.yml")["jobs"]["build"]["steps"]
    [push] = [
        step for step in steps if step.get("uses", "").startswith("docker/build-push-action@")
    ]
    assert push["with"]["build-args"] == "${{ inputs.build_args }}"
    assert push["with"]["build-contexts"] == "${{ inputs.build_contexts }}"


def test_jobs_that_ask_the_script_fetch_full_history() -> None:
    asking = {
        name: job
        for name, job in workflow()["jobs"].items()
        if any("release_check.py" in step.get("run", "") for step in job.get("steps", []))
    }
    assert set(asking) == {"setup", "version-consistency"}
    for job in asking.values():
        checkout = job["steps"][0]
        assert checkout["uses"].startswith("actions/checkout@")
        assert checkout["with"]["fetch-depth"] == "0"


@pytest.mark.parametrize(("body", "code"), [("", 1), ("[allow-version-drift]", 0)])
def test_version_drift_marker(repo: Path, body: str, code: int) -> None:
    steps = workflow()["jobs"]["version-consistency"]["steps"]
    [script] = [step["run"] for step in steps if "[allow-version-drift]" in step.get("run", "")]
    for service, number in (("api", "1.2.3"), ("gateway", "1.2.4")):
        package = Path(service, "app")
        package.mkdir(parents=True)
        (package / "__init__.py").write_text(f'__version__ = "{number}"\n')
    commit(f"release\n\n{body}")
    result = subprocess.run(
        ["bash", "-c", script],
        env={"PATH": "/usr/bin:/bin", "RELEASE_TAG": "v1.2.3"},
        capture_output=True,
        text=True,
    )
    assert result.returncode == code, result.stdout + result.stderr
