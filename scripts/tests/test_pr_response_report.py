"""Offline publication tests for #750. No repository credentials or network required."""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import urllib.error
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pr_response_report as reports
import pr_response_time as metrics
from test_pr_response_time import T0, comment, node, user

ROOT = Path(__file__).resolve().parents[2]
INDEX = """# Example
<!-- months -->
<!-- /months -->

<!-- quarters -->
<!-- /quarters -->
"""
REPOSITORY = {"nameWithOwner": metrics.DEFAULT_REPO}
TODAY = date(2026, 8, 1)


def sample(*, truncated: bool = False, empty: bool = False) -> dict[str, Any]:
    nodes = [
        node(1, comments=[comment(user("maint"), T0 + timedelta(days=2))]),
        node(2, comment_total=101 if truncated else 0),
        node(3, closed_at=T0 + timedelta(days=6)),
        node(4, author=user("maint")),
        node(5, author=user("bot", bot=True)),
    ]
    report = metrics.classify(
        [] if empty else [metrics.parse_pr(item) for item in nodes],
        {"maint"},
        datetime(2026, 8, 1, 12, tzinfo=UTC),
        repo=metrics.DEFAULT_REPO,
        since=date(2026, 7, 1),
        until=date(2026, 7, 31),
        maintainer_source="given with --maintainer",
    )
    return metrics.render_json(report)


@pytest.mark.parametrize(
    ("start", "expected"),
    [
        ("2027-01-28", ["2026-12", "2026-Q4"]),
        ("2027-01-01", ["2026-12", "2026-Q4"]),
        ("2028-03-01", ["2028-02"]),
        ("2026-04-03", ["2026-03", "2026-Q1"]),
        ("2026-07-01", ["2026-06", "2026-Q2"]),
        ("2026-10-01", ["2026-09", "2026-Q3"]),
        ("2026-12-01", ["2026-11"]),
    ],
)
def test_utc_periods(start: str, expected: list[str]) -> None:
    today = date.fromisoformat(start)
    assert reports.scheduled_windows(today) == expected
    for window in expected:
        assert reports.bounds(window, today)[1] == today.replace(day=1) - timedelta(days=1)


@pytest.mark.parametrize(
    "window", ["", "2026-Q3", "2026-08", "2026-12", "2026-13", "2026-Q5", "../x"]
)
def test_rejects_incomplete_or_invalid_windows(window: str) -> None:
    with pytest.raises(ValueError):
        reports.bounds(window, TODAY)


@pytest.mark.parametrize(
    "logins,token", [("", ""), ("   ", ""), ("a", "b"), ("a,b", ""), ("--team", "")]
)
def test_roster_must_be_unambiguous(logins: str, token: str) -> None:
    with pytest.raises(ValueError):
        reports.roster_args(logins, token)


@pytest.mark.parametrize("team", [True, False])
def test_collect_and_render(team: bool, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    token = "secret-team" if team else "secret-job"
    monkeypatch.setenv("PR_RESPONSE_TEAM_TOKEN", token if team else "")
    monkeypatch.setenv("PR_RESPONSE_MAINTAINERS", "" if team else "a b")
    monkeypatch.setenv("GITHUB_TOKEN", "secret-job")
    data = sample()
    raw = json.dumps(data).encode()

    def measure(argv: list[str], **kwargs: Any) -> subprocess.CompletedProcess:
        assert argv[1:5] == [metrics.__file__, "--month", "2026-07", "--json"]
        assert argv[5:] == ([] if team else ["--maintainer", "a", "--maintainer", "b"])
        assert token not in argv
        assert kwargs["env"]["GITHUB_TOKEN"] == token
        return subprocess.CompletedProcess(argv, 0, raw)

    monkeypatch.setattr(subprocess, "run", measure)
    monkeypatch.chdir(tmp_path)
    reports.REPORTS.mkdir(parents=True)
    index = reports.REPORTS / "README.md"
    index.write_text(INDEX)
    reports.collect(["2026-07"], tmp_path)
    for _ in range(2):
        reports.render("2026-07", tmp_path)
    assert index.read_text().count("[2026-07](") == 1
    assert (reports.REPORTS / "2026-07.json").read_bytes() == raw
    md = (reports.REPORTS / "2026-07.md").read_text()
    assert "**Median for answered PRs** · 2.00 days" in md
    assert "**Provisional median including current waits** · 16.50 days" in md
    assert "lower bound" not in md
    assert "| Excluded automated | 1 |" in md
    assert "| Excluded maintainer-authored | 1 |" in md
    assert "| Measured | 3 |" in md
    assert "[#2](https://github.com/LegalQuants/lq-ai/pull/2) | 31.00 days" in md
    assert "[#3](https://github.com/LegalQuants/lq-ai/pull/3) | 6.00 days" in md
    assert all(line in md for line in metrics.RULES + metrics.CAVEATS)
    assert not any(token in file.read_text() for file in reports.REPORTS.iterdir())


def test_visible_incomplete_histories_and_safe_markdown() -> None:
    data = sample(truncated=True)
    data["answered"][0]["truncated"] = True
    data["waiting"][0].update(title="![bad](x)", url="bad", author="<bad>")
    md = reports.markdown("2026-07", data)
    assert "**Incomplete histories.**" in md
    assert "[#1](" in md and "[#2](" in md
    assert "truncated" in md and "bad" not in md
    assert data["waiting"][0]["truncated"] is True
    assert "incomplete histories" in reports.update_index(INDEX, "2026-07", data)


def test_empty_and_invalid_snapshots() -> None:
    data = sample(empty=True)
    reports.validate("2026-07", data)
    assert "**Median for answered PRs** · n/a" in reports.markdown("2026-07", data)
    with pytest.raises(ValueError, match="period"):
        reports.validate("2026-06", data)
    with pytest.raises(ValueError, match="roster"):
        reports.validate("2026-07", dict(data, maintainers=[]))
    data["counts"]["opened"] = 1
    with pytest.raises(ValueError, match="populations"):
        reports.validate("2026-07", data)


def test_index_replaces_a_single_window_and_keeps_quarters_separate() -> None:
    data = sample()
    index = reports.update_index(INDEX, "2026-07", sample(truncated=True))
    for window in ("2026-06", "2026-Q2", "2026-07"):
        index = reports.update_index(index, window, data)
    assert index.count("[2026-07](") == 1
    assert index.index("[2026-07]") < index.index("[2026-06]") < index.index("<!-- /months -->")
    assert index.index("<!-- quarters -->") < index.index("[2026-Q2]")
    assert "incomplete histories" not in index.split("<!-- /months -->")[0]


def test_failure_never_saves_a_zero_or_echoes_credentials(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("PR_RESPONSE_TEAM_TOKEN", "sentinel")
    monkeypatch.delenv("PR_RESPONSE_MAINTAINERS", raising=False)
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *a, **kw: subprocess.CompletedProcess([], 1, b"", b"error: sentinel"),
    )
    with pytest.raises(ValueError, match="CLI failed") as exc:
        reports.collect(["2026-07"], tmp_path)
    assert "sentinel" not in str(exc.value)
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("failure", ["http", "graphql", "bad-json", "timeout"])
def test_github_failures_do_not_echo_response_bodies(
    failure: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*args: Any, **kwargs: Any) -> io.BytesIO:
        if failure == "http":
            raise urllib.error.HTTPError("url", 403, "denied", {}, io.BytesIO(b"sentinel"))
        if failure == "timeout":
            raise TimeoutError("sentinel")
        if failure == "bad-json":
            return io.BytesIO(b"sentinel")
        return io.BytesIO(b'{"errors":[{"message":"sentinel"}],"data":{}}')

    monkeypatch.setattr(metrics.urllib.request, "urlopen", fail)
    with pytest.raises(metrics.GitHubError) as exc:
        metrics.graphql("sentinel", "query", {})
    assert "sentinel" not in str(exc.value)


def page(nodes: list[Any], count: int, after: str | None = None) -> dict[str, Any]:
    return {
        "nodes": nodes,
        "issueCount": count,
        "totalCount": count,
        "pageInfo": {"hasNextPage": after is not None, "endCursor": after},
    }


def test_paged_search_and_team(monkeypatch: pytest.MonkeyPatch) -> None:
    def answer(token: str, query: str, variables: dict[str, Any]) -> dict[str, Any]:
        n, after = (1, "next") if variables["after"] is None else (2, None)
        if query == metrics.TEAM_QUERY:
            return {"organization": {"team": {"members": page([user(f"m{n}")], 2, after)}}}
        return {"repository": REPOSITORY, "search": page([node(n)], 2, after)}

    monkeypatch.setattr(metrics, "graphql", answer)
    assert metrics.fetch_team("token", "repo", "team") == {"m1", "m2"}
    assert [pr.number for pr in metrics.fetch_prs("token", metrics.DEFAULT_REPO, TODAY, TODAY)] == [
        1,
        2,
    ]


@pytest.mark.parametrize(
    "result",
    [
        page([], 1001),
        page([None], 1),
        page([dict(node(1), comments=None)], 1),
        page([node(1)], 2),
        page([node(1)] * 2, 2),
        page([], 1, ""),
        page([], 1, "stuck"),
    ],
)
def test_bad_search_pages_fail(result: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    pages = iter([result, result])
    monkeypatch.setattr(
        metrics, "graphql", lambda *_: {"repository": REPOSITORY, "search": next(pages)}
    )
    with pytest.raises(metrics.GitHubError):
        metrics.fetch_prs("token", metrics.DEFAULT_REPO, TODAY, TODAY)


@pytest.mark.parametrize(
    "team", [None, {"members": page([], 0)}, {"members": page([user("a")], 2)}]
)
def test_team_access_and_completeness(team: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(metrics, "graphql", lambda *_: {"organization": {"team": team}})
    with pytest.raises(metrics.GitHubError):
        metrics.fetch_team("token", "repo", "team")


def git(*args: str) -> str:
    return subprocess.check_output(["git", *args], text=True).strip()


BRANCH = "reports/pr-response-2026-07"
PUBLISH = ["bash", str(ROOT / "scripts/publish-pr-response.sh"), "2026-07"]


def report_head() -> str:
    return git("ls-remote", "origin", f"refs/heads/{BRANCH}").split()[0]


@pytest.fixture
def publication(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A clean publisher checkout with a local remote and simulated PR API."""
    # Keep Git's configuration and network transport local even in a developer's checkout.
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    monkeypatch.setenv("GIT_ALLOW_PROTOCOL", "file")
    monkeypatch.setenv("GITHUB_REPOSITORY", "example/test")
    monkeypatch.setenv("BASE", "main")
    monkeypatch.setenv("PATH", str(tmp_path) + os.pathsep + os.environ["PATH"])
    gh = tmp_path / "gh"
    gh.write_text(
        """#!/bin/sh
set -eu
[ "$1 $2 $4" = "api --method repos/example/test/pulls" ]
case "$3" in
 GET) cat state ;;
 POST) [ ! -e denied ] || exit 1
       echo "$@" >> created
       echo open > state ;;
 *) exit 1 ;;
esac
"""
    )
    gh.chmod(0o755)
    work = tmp_path / "work"
    work.mkdir()
    monkeypatch.chdir(work)

    git("init", "-b", "main")
    git("init", "--bare", "../remote")
    git("remote", "add", "origin", "../remote")
    reports.REPORTS.mkdir(parents=True)
    (reports.REPORTS / "README.md").write_text(INDEX)
    git("add", "docs")
    git("-c", "user.name=Test", "-c", "user.email=t@example.test", "commit", "-m", "base")
    git("push", "origin", "main")
    raw = tmp_path / "2026-07.json"
    raw.write_text(json.dumps(sample()))
    reports.render("2026-07", tmp_path)
    Path("state").write_text("new")
    return raw


def test_report_pr_retry(publication: Path) -> None:
    """Real local push, failed PR creation, identical retry, refresh and merged rerun."""
    base = git("rev-parse", "main")
    Path("denied").touch()
    assert subprocess.run(PUBLISH).returncode != 0
    first = report_head()
    assert "Signed-off-by: github-actions[bot]" in git("log", "-1", "--format=%B", first)
    Path("denied").unlink()
    subprocess.run(PUBLISH, check=True)
    assert report_head() == first
    assert f"head={BRANCH}" in Path("created").read_text()

    publication.write_text(json.dumps(sample(truncated=True)))
    reports.render("2026-07", publication.parent)
    subprocess.run(PUBLISH, check=True)
    second = report_head()
    assert second != first
    git("merge-base", "--is-ancestor", first, second)
    assert "incomplete histories" in git("show", f"{second}:{reports.REPORTS}/README.md")
    assert len(Path("created").read_text().splitlines()) == 1

    Path("state").write_text("merged")
    publication.write_text(json.dumps(sample()))
    reports.render("2026-07", publication.parent)
    subprocess.run(PUBLISH, check=True)
    assert report_head() == second
    assert git("ls-remote", "origin", "refs/heads/main").split()[0] == base


def test_older_retry_keeps_newer_report(publication: Path) -> None:
    older = publication.read_bytes()
    subprocess.run(PUBLISH, check=True)
    first = report_head()

    # 09:00 at -04:00 is later than the original 12:00 UTC, despite sorting earlier.
    newer = dict(sample(empty=True), measured_at="2026-08-01T09:00:00-04:00")
    publication.write_text(json.dumps(newer))
    reports.render("2026-07", publication.parent)
    subprocess.run(PUBLISH, check=True)
    tip = report_head()
    assert tip != first

    publication.write_bytes(older)
    reports.render("2026-07", publication.parent)
    retry = subprocess.run(PUBLISH, capture_output=True, text=True)
    assert retry.returncode != 0
    assert "older" in retry.stderr
    assert report_head() == tip
    assert json.loads(git("show", f"{tip}:{reports.REPORTS}/2026-07.json")) == newer
    assert "0 waiting" in git("show", f"{tip}:{reports.REPORTS}/README.md")
    assert len(Path("created").read_text().splitlines()) == 1


@pytest.mark.parametrize(
    "previous",
    ["{}", '{"measured_at":"2026-08-01T09:00:00"}'],
    ids=["missing", "no-timezone"],
)
def test_retry_requires_a_verifiable_previous_time(publication: Path, previous: str) -> None:
    # Simulate a report branch with a matching commit message but no usable timestamp.
    (reports.REPORTS / publication.name).write_text(previous)
    Path("denied").touch()
    assert subprocess.run(PUBLISH).returncode != 0
    tip = report_head()
    Path("denied").unlink()
    reports.render("2026-07", publication.parent)

    retry = subprocess.run(PUBLISH, capture_output=True, text=True)
    assert retry.returncode != 0
    assert "measured_at" in retry.stderr
    assert report_head() == tip
    assert not Path("created").exists()


def test_recovery_refreshes_whole_tree(publication: Path) -> None:
    Path("denied").touch()
    assert subprocess.run(PUBLISH).returncode != 0
    first = report_head()

    # Another file changed on main while the report PR was waiting for creation.
    git("restore", "--staged", "--worktree", "--", "docs")
    Path("other.txt").write_text("new base")
    git("add", "other.txt")
    git("commit", "-m", "advance main outside the reports directory")
    git("push", "origin", "main")
    reports.render("2026-07", publication.parent)
    Path("denied").unlink()
    subprocess.run(PUBLISH, check=True)

    tip = report_head()
    assert tip != first
    git("merge-base", "--is-ancestor", first, tip)
    git("merge-base", "--is-ancestor", "main", tip)
    assert git("rev-parse", f"{tip}^{{tree}}") == git("write-tree")
    assert len(Path("created").read_text().splitlines()) == 1


def test_workflow_permission_boundary() -> None:
    # PyYAML is already pinned in the keyless CI job's tests/eval-requirements.txt.
    yaml = pytest.importorskip("yaml")
    path = ROOT / ".github/workflows/pr-response-metrics.yml"
    workflow = yaml.load(path.read_text(), Loader=yaml.BaseLoader)
    assert set(workflow["on"]) == {"schedule", "workflow_dispatch"}
    assert workflow["permissions"] == {}
    read, write = (workflow["jobs"][name] for name in ("collect", "publish"))
    assert "github.event.repository.default_branch" in read["if"]
    assert read["permissions"] == dict.fromkeys(("contents", "actions", "pull-requests"), "read")
    assert write["needs"] == "collect"
    assert write["permissions"] == {"contents": "write", "pull-requests": "write"}
    assert "PR_RESPONSE_TEAM_TOKEN" not in str(write)
    for job in (read, write):
        assert job["steps"][0]["with"]["persist-credentials"] == "false"


def test_no_repository_access_is_distinct_from_zero_prs(monkeypatch: pytest.MonkeyPatch) -> None:
    response = {"repository": None, "search": page([], 0)}
    monkeypatch.setattr(metrics, "graphql", lambda *_: response)
    with pytest.raises(metrics.GitHubError, match="inaccessible"):
        metrics.fetch_prs("token", metrics.DEFAULT_REPO, TODAY, TODAY)
    response["repository"] = REPOSITORY
    assert metrics.fetch_prs("token", metrics.DEFAULT_REPO, TODAY, TODAY) == []


def test_schedule_and_dispatch_use_the_same_cli(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("PR_RESPONSE_MAINTAINERS", "maint")
    monkeypatch.delenv("PR_RESPONSE_TEAM_TOKEN", raising=False)
    monkeypatch.setenv("GITHUB_TOKEN", "example-token")
    commands = []

    def measure(argv: list[str], **kwargs: Any) -> subprocess.CompletedProcess:
        commands.append(argv[2:5])
        data = sample()
        data["window"]["since"] = "2026-06-01" if argv[2] == "--month" else "2026-04-01"
        data["window"]["until"] = "2026-06-30"
        return subprocess.CompletedProcess(argv, 0, json.dumps(data).encode())

    monkeypatch.setattr(subprocess, "run", measure)
    monkeypatch.setattr(
        sys, "argv", ["report", str(tmp_path), "--scheduled-at", "2026-07-01T06:17:00Z"]
    )
    reports.main()
    assert json.loads(capsys.readouterr().out) == ["2026-06", "2026-Q2"]
    assert commands == [["--month", "2026-06", "--json"], ["--quarter", "2026-Q2", "--json"]]
    for n, window in enumerate(("2026-06", "2026-Q2")):
        path = tmp_path / f"{window}.json"
        scheduled = path.read_bytes()
        monkeypatch.setattr(sys, "argv", ["report", str(tmp_path), "--window", window])
        reports.main()
        assert json.loads(capsys.readouterr().out) == [window]
        assert commands[-1] == commands[n]
        assert path.read_bytes() == scheduled
