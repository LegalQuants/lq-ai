"""Offline publication tests for #750. No repository credentials or network required."""

from __future__ import annotations

import io
import json
import os
import re
import subprocess
import sys
import urllib.error
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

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


def commit_as_maintainer(subject: str) -> None:
    git("-c", "user.name=Test", "-c", "user.email=t@example.test", "commit", "-m", subject)


BRANCH = "reports/pr-response-2026-07"
PUBLISH_SCRIPT = ROOT / "scripts/publish-pr-response.sh"
PUBLISH = ["bash", str(PUBLISH_SCRIPT), "2026-07"]
POLICY_ERROR = "gh: GitHub Actions is not permitted to create or approve pull requests. (HTTP 403)"
SUMMARY = Path("summary.md")
DENIED = Path("denied-POST")


def report_head(branch: str = BRANCH) -> str:
    return git("ls-remote", "origin", f"refs/heads/{branch}").split()[0]


@pytest.fixture
def publisher(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A clean publisher checkout with a local remote and simulated PR API."""
    # Keep Git's configuration and network transport local even in a developer's checkout.
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    monkeypatch.setenv("GIT_ALLOW_PROTOCOL", "file")
    monkeypatch.setenv("GITHUB_REPOSITORY", "example/test")
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(tmp_path / "work" / SUMMARY))
    monkeypatch.setenv("GH_TOKEN", "token-sentinel")
    monkeypatch.setenv("BASE", "main")
    monkeypatch.setenv("PATH", str(tmp_path) + os.pathsep + os.environ["PATH"])
    gh = tmp_path / "gh"
    gh.write_text(
        """#!/bin/sh
set -eu
[ "$1 $2 $4" = "api --method repos/example/test/pulls" ]
if [ "$3" = POST ]; then
    printf '%s\\n' "$@" >> attempts
fi
# gh api can write the unfiltered error body to stdout even with --jq.
if [ -e "denied-$3" ]; then
    echo '{"detail":"payload-sentinel"}'
    cat "denied-$3" >&2
    exit 1
fi
case "$3" in
 GET) cat state ;;
 POST) echo "$@" >> created
       echo open > state
       echo https://github.com/example/test/pull/42 ;;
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
    commit_as_maintainer("base")
    git("push", "origin", "main")
    Path("state").write_text("new")
    return tmp_path


@pytest.fixture
def publication(publisher: Path) -> Path:
    raw = publisher / "2026-07.json"
    raw.write_text(json.dumps(sample()))
    reports.render("2026-07", publisher)
    return raw


@pytest.mark.parametrize(("window", "base"), [("2026-07", "main"), ("2026-Q2", "release/v1+#1")])
def test_manual_report_pr(
    publisher: Path, monkeypatch: pytest.MonkeyPatch, window: str, base: str
) -> None:
    monkeypatch.setenv("BASE", base)
    data = sample(empty=True)
    since, until = reports.bounds(window, TODAY)
    data["window"] = {"since": since.isoformat(), "until": until.isoformat()}
    (publisher / f"{window}.json").write_text(json.dumps(data))
    reports.render(window, publisher)
    branch = f"reports/pr-response-{window}"
    DENIED.write_text(POLICY_ERROR + "\n")
    SUMMARY.write_text("Earlier step output\n")

    result = subprocess.run(["bash", PUBLISH_SCRIPT, window], capture_output=True, text=True)
    assert result.returncode == 0
    assert git("rev-parse", f"{report_head(branch)}^{{tree}}") == git("write-tree")
    assert not Path("created").exists()
    assert "::warning::" in result.stdout and "manual" in result.stdout.lower()
    summary = SUMMARY.read_text()
    assert summary.startswith("Earlier step output\n")
    assert "GitHub Actions" in summary and "manual" in summary.lower()
    assert branch in summary
    assert "sentinel" not in result.stdout + result.stderr + summary

    (link,) = re.findall(r"\[[^]]+\]\((https://[^\s)]+)\)", summary)
    url = urlsplit(link)
    assert (url.scheme, url.netloc) == ("https", "github.com")
    assert unquote(url.path) == f"/example/test/compare/{base}...{branch}"
    assert not url.fragment and "%23750" in url.query
    params = parse_qs(url.query, strict_parsing=True)
    assert params["quick_pull"] == ["1"]
    assert params["title"] == [f"Publish PR first-response metrics for {window}"]
    assert params["body"][0].startswith(f"Refs #750. Review the {window} Markdown")
    args = Path("attempts").read_text().splitlines()
    assert args.count("POST") == 1
    assert f"base={base}" in args and f"head={branch}" in args
    for key in ("title", "body"):
        assert f"{key}={params[key][0]}" in args


def test_manual_report_pr_retry(publication: Path) -> None:
    DENIED.write_text(POLICY_ERROR)
    subprocess.run(PUBLISH, check=True)
    first = report_head()
    SUMMARY.write_text("")
    subprocess.run(PUBLISH, check=True)
    assert report_head() == first
    assert "/compare/" in SUMMARY.read_text()
    assert Path("attempts").read_text().splitlines().count("POST") == 2

    # A maintainer opens the PR from the link. The next run must reuse it.
    Path("state").write_text("open")
    SUMMARY.write_text("")
    rerun = subprocess.run(PUBLISH, check=True, capture_output=True, text=True)
    assert report_head() == first
    assert Path("attempts").read_text().splitlines().count("POST") == 2
    assert "::warning::" not in rerun.stdout and not SUMMARY.read_text()


@pytest.mark.parametrize(
    "method,error",
    [
        ("GET", POLICY_ERROR),
        ("GET", "gh: Bad credentials token-sentinel (HTTP 401)"),
        ("POST", "gh: Resource not accessible by integration (HTTP 403)"),
        ("POST", "gh: API rate limit exceeded (HTTP 403)"),
        ("POST", "gh: Bad credentials token-sentinel (HTTP 401)"),
        ("POST", "gh: Validation Failed (HTTP 422)"),
        ("POST", POLICY_ERROR.replace("403", "500")),
        ("POST", "connection refused"),
    ],
)
def test_report_api_failures_are_fatal_and_private(
    publication: Path, method: str, error: str
) -> None:
    Path(f"denied-{method}").write_text(error)
    result = subprocess.run(PUBLISH, capture_output=True, text=True)
    assert result.returncode != 0
    assert "sentinel" not in result.stdout + result.stderr
    if method == "POST" and "(HTTP " in error:
        assert error[error.index("(HTTP ") :] in result.stderr
    assert "::warning::" not in result.stdout + result.stderr
    assert not SUMMARY.exists() and not Path("created").exists()
    assert Path("attempts").exists() == (method == "POST")


@pytest.mark.parametrize("keep_branch", [True, False], ids=["orphan-branch", "no-branch"])
@pytest.mark.parametrize("fresh", [False, True], ids=["same-artifact", "new-measurement"])
def test_november_published_through_another_pr(
    publisher: Path, keep_branch: bool, fresh: bool
) -> None:
    """The report in #1060 lands on main without a PR from the report branch."""
    window = "2026-11"
    branch = f"reports/pr-response-{window}"
    command = ["bash", PUBLISH_SCRIPT, window]
    source = publisher / f"{window}.json"
    source.write_bytes((ROOT / reports.REPORTS / source.name).read_bytes())
    reports.render(window, publisher)

    if keep_branch:
        DENIED.write_text(POLICY_ERROR)
        subprocess.run(command, check=True)
        DENIED.unlink()
        Path("attempts").unlink()
        SUMMARY.unlink()

    # The implementation PR also changes files outside the report.
    Path("other.txt").write_text("implementation change")
    git("add", "docs", "other.txt")
    commit_as_maintainer("publish November")
    git("push", "origin", "main")
    before = git("ls-remote", "--heads", "origin")
    assert (branch in before) == keep_branch

    if fresh:
        data = json.loads(source.read_bytes())
        data["measured_at"] = "2026-12-29T12:00:00+00:00"
        source.write_text(json.dumps(data))
    reports.render(window, publisher)
    result = subprocess.run(command, capture_output=True, text=True)
    assert result.returncode == 0
    assert "2026-11 was already published" in result.stdout
    assert git("ls-remote", "--heads", "origin") == before
    assert not git("diff", "--cached", "--name-only")
    assert not Path("attempts").exists() and not Path("created").exists()
    assert "::warning::" not in result.stdout and not SUMMARY.exists()


@pytest.mark.parametrize(
    "name,contents,reason",
    [
        ("2026-07.md", None, "Incomplete"),
        ("2026-07.json", None, "Incomplete"),
        ("README.md", INDEX, "index entry"),
        ("2026-07.md", "Unrelated content", "Inconsistent 2026-07 Markdown"),
        ("2026-07.json", '{"repo": "other/repo"}', "unexpected repository"),
    ],
)
def test_incomplete_publication_on_main_fails_before_push(
    publication: Path, name: str, contents: str | None, reason: str
) -> None:
    path = reports.REPORTS / name
    if contents is None:
        path.unlink()
    else:
        path.write_text(contents)
    git("add", "docs")
    commit_as_maintainer("partial report")
    git("push", "origin", "main")
    # The working tree has a complete render even though the commit does not.
    reports.render("2026-07", publication.parent)
    result = subprocess.run(PUBLISH, capture_output=True, text=True)
    assert result.returncode != 0
    assert reason in result.stderr
    assert not git("ls-remote", "origin", f"refs/heads/{BRANCH}")
    assert not Path("attempts").exists() and not SUMMARY.exists()


@pytest.mark.parametrize("case", ["closed", "open-without-branch", "failed-push"])
def test_no_pr_creation_without_a_ready_branch(publication: Path, case: str) -> None:
    DENIED.write_text(POLICY_ERROR)
    if case == "closed":
        Path("state").write_text("closed")
    elif case == "open-without-branch":
        Path("state").write_text("open")
    else:
        git("remote", "set-url", "--push", "origin", "../missing-remote")

    result = subprocess.run(PUBLISH, capture_output=True, text=True)
    assert result.returncode != 0
    assert not git("ls-remote", "origin", f"refs/heads/{BRANCH}")
    assert not Path("attempts").exists() and not SUMMARY.exists()
    assert "::warning::" not in result.stdout + result.stderr


def test_report_pr_retry(publication: Path) -> None:
    """Real local push, failed PR creation, identical retry, refresh and merged rerun."""
    base = git("rev-parse", "main")
    DENIED.touch()
    assert subprocess.run(PUBLISH).returncode != 0
    first = report_head()
    assert "Signed-off-by: github-actions[bot]" in git("log", "-1", "--format=%B", first)
    DENIED.unlink()
    created = subprocess.run(PUBLISH, check=True, capture_output=True, text=True)
    assert "https://github.com/example/test/pull/42" in created.stdout
    assert "::warning::" not in created.stdout and not SUMMARY.exists()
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
    DENIED.touch()
    assert subprocess.run(PUBLISH).returncode != 0
    tip = report_head()
    DENIED.unlink()
    reports.render("2026-07", publication.parent)

    retry = subprocess.run(PUBLISH, capture_output=True, text=True)
    assert retry.returncode != 0
    assert "measured_at" in retry.stderr
    assert report_head() == tip
    assert not Path("created").exists()


def test_recovery_refreshes_whole_tree(publication: Path) -> None:
    DENIED.touch()
    assert subprocess.run(PUBLISH).returncode != 0
    first = report_head()

    # Another file changed on main while the report PR was waiting for creation.
    git("restore", "--staged", "--worktree", "--", "docs")
    Path("other.txt").write_text("new base")
    git("add", "other.txt")
    git("commit", "-m", "advance main outside the reports directory")
    git("push", "origin", "main")
    reports.render("2026-07", publication.parent)
    DENIED.unlink()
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
