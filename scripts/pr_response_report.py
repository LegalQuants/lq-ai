"""Select completed UTC cohorts and turn pr_response_time.py --json into reviewable reports."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pr_response_time as metrics

REPORTS = Path("docs/maintainer-metrics/pr-response")
POPULATIONS = ("answered", "waiting", "closed_unanswered")
LOGIN = re.compile(r"[a-zA-Z0-9](?:-?[a-zA-Z0-9]){0,38}")


def scheduled_windows(started: date) -> list[str]:
    """Anchor reruns to the original workflow creation date, including across New Year."""
    last = started.replace(day=1) - timedelta(days=1)
    windows = [last.strftime("%Y-%m")]
    if last.month % 3 == 0:
        windows.append(f"{last.year}-Q{last.month // 3}")
    return windows


def bounds(window: str, today: date) -> tuple[date, date]:
    """Allow only canonical, completed month/quarter names, also used in paths and refs."""
    if re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", window):
        start, end = metrics._parse_month(window)
    elif re.fullmatch(r"[0-9]{4}-Q[1-4]", window):
        start, end = metrics._parse_quarter(window)
    else:
        raise ValueError("expected YYYY-MM or YYYY-Q1 through YYYY-Q4")
    if end >= today:
        raise ValueError("the UTC period must have ended")
    return start, end


def roster_args(logins: str, team_token: str) -> list[str]:
    """Select exactly one maintainer source. Never guess or fall back on lookup failure."""
    names = logins.split()
    if bool(names) == bool(team_token):
        raise ValueError("set exactly one of PR_RESPONSE_MAINTAINERS or PR_RESPONSE_TEAM_TOKEN")
    if any(len(name) > 39 or not LOGIN.fullmatch(name) for name in names):
        raise ValueError("expected space-separated GitHub logins in PR_RESPONSE_MAINTAINERS")
    return [arg for name in names for arg in ("--maintainer", name)]


def collect(windows: list[str], output: Path) -> None:
    """Run the measurement CLI with read-only credentials. Only JSON crosses the job boundary."""
    team_token = os.environ.get("PR_RESPONSE_TEAM_TOKEN", "")
    roster = roster_args(os.environ.get("PR_RESPONSE_MAINTAINERS", ""), team_token)
    token = team_token or os.environ.get("GITHUB_TOKEN")
    if not token:
        raise ValueError("missing read token")
    output.mkdir(parents=True, exist_ok=True)
    for window in windows:
        bounds(window, datetime.now(UTC).date())
        flag = "--quarter" if "-Q" in window else "--month"
        command = [sys.executable, metrics.__file__, flag, window, "--json", *roster]
        result = subprocess.run(
            command, env={**os.environ, "GITHUB_TOKEN": token}, capture_output=True, check=False
        )
        if result.returncode:
            # Only forward the CLI's controlled errors, never an unhandled exception or payload.
            error = result.stderr.decode(errors="replace").strip()
            reason = error if error.startswith("error: ") and token not in error else "CLI failed"
            raise ValueError(f"{window} collection failed. {reason}")
        if token.encode() in result.stdout:
            raise ValueError("refusing to save a credential in the report")
        report = json.loads(result.stdout)
        validate(window, report)
        (output / f"{window}.json").write_bytes(result.stdout)


def validate(window: str, report: dict[str, Any]) -> None:
    since, until = bounds(window, datetime.now(UTC).date())
    if report["repo"] != metrics.DEFAULT_REPO or report["window"] != {
        "since": since.isoformat(),
        "until": until.isoformat(),
    }:
        raise ValueError("unexpected repository or reporting period")
    if not report["maintainers"] or metrics.parse_time(report["measured_at"]).date() <= until:
        raise ValueError("missing roster or premature snapshot")
    counts = report["counts"]
    groups = (*POPULATIONS, "excluded_automated", "excluded_maintainer_authored")
    if counts["opened"] != sum(counts[k] for k in groups) or any(
        counts[k] != len(report[k]) for k in groups
    ):
        raise ValueError("incomplete report populations")


def days(value: float | None) -> str:
    return "n/a" if value is None else f"{value:.2f} days"


def incomplete(report: dict[str, Any]) -> list[int]:
    return [p["number"] for group in POPULATIONS for p in report[group] if p["truncated"]]


def pr_link(number: int) -> str:
    return f"[#{number}](https://github.com/{metrics.DEFAULT_REPO}/pull/{number})"


def markdown(window: str, report: dict[str, Any]) -> str:
    """Keep contributor-controlled titles and URLs out of rendered Markdown."""
    counts = report["counts"]
    period = report["window"]
    target = report["target_days"]
    lines = [
        f"# PR first response · {window}",
        "",
        f"PRs opened {period['since']} through {period['until']} (UTC, inclusive). "
        f"Measured {report['measured_at']}.",
        "",
        f"[Source JSON]({window}.json) · [All reports](README.md)",
        "",
    ]
    flagged = incomplete(report)
    if flagged:
        numbers = ", ".join(pr_link(n) for n in flagged)
        lines += [
            "> **Incomplete histories.** Some reviews or comments were unavailable for "
            f"{numbers}. Earlier responses may be missing. Treat the counts and medians with care.",
            "",
        ]
    lines += [
        f"**Median for answered PRs** · {days(report['median_days_answered'])} "
        f"(target of {target:g} days)",
        "",
        f"**Provisional median including current waits** · {days(report['median_days_with_waiting'])}",
        "",
        "| Population | PRs |",
        "| --- | ---: |",
        f"| Opened | {counts['opened']} |",
        f"| Excluded automated | {counts['excluded_automated']} |",
        f"| Excluded maintainer-authored | {counts['excluded_maintainer_authored']} |",
        f"| Measured | {sum(counts[k] for k in POPULATIONS)} |",
        f"| Answered | {counts['answered']} |",
        f"| Answered within {target:g} days | {report['answered_within_target']} |",
        f"| Still waiting | {counts['waiting']} |",
        f"| Closed unanswered | {counts['closed_unanswered']} |",
        "",
    ]
    for group, heading in (
        ("waiting", "Still waiting"),
        ("closed_unanswered", "Closed unanswered"),
    ):
        lines += [f"## {heading}", ""]
        if not report[group]:
            lines += ["None.", ""]
            continue
        duration = "Wait so far" if group == "waiting" else "Time open"
        lines += [f"| PR | {duration} | Notes |", "| --- | ---: | --- |"]
        for pr in report[group]:
            link = pr_link(pr["number"])
            notes = ", ".join(k for k in ("draft", "merged", "truncated") if pr[k])
            lines.append(f"| {link} | {days(pr['days'])} | {notes or '—'} |")
        lines.append("")
    lines += [
        "## Method",
        "",
        f"Maintainers ({report['maintainer_source']}) — {', '.join(report['maintainers'])}.",
        "",
        *(f"- {rule}" for rule in report["rules"]),
        "",
        "## Caveats",
        "",
        *(f"- {caveat}" for caveat in report["caveats"]),
    ]
    return "\n".join(lines) + "\n"


def update_index(index: str, window: str, report: dict[str, Any]) -> str:
    """Month and quarter PRs touch separate blocks, so either can merge first."""
    section = "quarters" if "-Q" in window else "months"
    start = f"<!-- {section} -->\n"
    end = f"<!-- /{section} -->"
    before, block = index.split(start)
    block, after = block.split(end)
    rows = [line for line in block.splitlines() if not line.startswith(f"- [{window}]")]
    warning = " · **incomplete histories**" if incomplete(report) else ""
    rows.append(
        f"- [{window}]({window}.md) · [JSON]({window}.json) · "
        f"{days(report['median_days_answered'])} · {report['counts']['waiting']} waiting{warning}"
    )
    return before + start + "\n".join(sorted(rows, reverse=True)) + "\n" + end + after


def render(window: str, source: Path) -> None:
    bounds(window, datetime.now(UTC).date())
    raw = (source / f"{window}.json").read_bytes()
    report = json.loads(raw)
    validate(window, report)
    index = REPORTS / "README.md"
    updated = update_index(index.read_text(encoding="utf-8"), window, report)
    (REPORTS / f"{window}.md").write_text(markdown(window, report), encoding="utf-8")
    (REPORTS / f"{window}.json").write_bytes(raw)
    index.write_text(updated, encoding="utf-8")
    if incomplete(report):
        print(f"::warning::{window} has truncated PR histories. Review the caveats before merging.")


def publication_state(window: str, directory: Path) -> str:
    """Check the default-branch commit, ignoring the fresh render in the working tree."""
    bounds(window, datetime.now(UTC).date())
    page = directory / f"{window}.md"
    source = directory / f"{window}.json"

    def committed(path: Path) -> str:
        return subprocess.check_output(["git", "cat-file", "blob", f"HEAD:{path}"]).decode()

    index = committed(directory / "README.md")
    files = subprocess.check_output(
        ["git", "ls-tree", "--name-only", "HEAD", "--", page, source]
    ).splitlines()
    if not files and not any(line.startswith(f"- [{window}]") for line in index.splitlines()):
        return "new"

    # Verify against the published JSON, never the retry's possibly newer measurement.
    if len(files) != 2:
        raise ValueError(f"Incomplete {window} report on the default branch.")
    report = json.loads(committed(source))
    validate(window, report)
    if committed(page) != markdown(window, report):
        raise ValueError(f"Inconsistent {window} Markdown on the default branch.")
    if index != update_index(index, window, report):
        raise ValueError(f"Missing or inconsistent {window} index entry on the default branch.")
    return "published"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="JSON artifact or committed report directory")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--scheduled-at", help="original workflow run creation timestamp")
    action.add_argument("--window", help="collect a single completed YYYY-MM or YYYY-Qn")
    action.add_argument("--render", help="render a collected window into the report directory")
    action.add_argument("--publication-state", help="check for an existing report in HEAD")
    args = parser.parse_args()
    if args.publication_state is not None:
        print(publication_state(args.publication_state, args.directory))
        return
    if args.render is not None:
        render(args.render, args.directory)
        return
    windows = (
        scheduled_windows(metrics.parse_time(args.scheduled_at).date())
        if args.scheduled_at is not None
        else [args.window]
    )
    collect(windows, args.directory)
    print(json.dumps(windows))


if __name__ == "__main__":
    try:
        main()
    except ValueError as exc:
        sys.exit(f"Report error: {exc}")
