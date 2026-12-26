"""The two release decisions that .github/workflows/release.yml takes from a script.

``python3 scripts/release_check.py publish``
    May this run publish? Writes ``push=true`` or ``push=false`` to ``$GITHUB_OUTPUT``.
    ``true`` only for a pushed ``v*`` tag on a commit in the history of main or of a
    ``release/*`` branch on origin. A pushed ``v*`` tag on any other commit is an
    error. Any other run gets ``false``.

``python3 scripts/release_check.py version``
    Do the changes since the previous release force a bigger version?

Both read git history, so the checkout needs ``fetch-depth: 0``. A git command or
GitHub lookup that fails stops the run. Standard library only.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys

MAIN_REF = "refs/remotes/origin/main"
RELEASE_REFS = "refs/remotes/origin/release/"
BREAKING_LABEL = "breaking-change"
OVERRIDE_MARKER = "[allow-breaking-in-patch]"


class CheckError(Exception):
    """The run has to stop."""


def run(*argv: str) -> str:
    result = subprocess.run(argv, capture_output=True, text=True)
    if result.returncode != 0:
        raise CheckError(f"`{' '.join(argv)}` failed: {result.stderr.strip()}")
    return result.stdout


def may_publish(event: str, ref: str, sha: str) -> bool:
    # A manual run on a tag has the same ref as a tag push, so the event decides.
    if event != "push" or not ref.startswith("refs/tags/v"):
        return False
    # Lists those of these refs whose history holds the commit. The trailing slash
    # takes branches under release/ and not a branch called "release".
    holding = run(
        "git", "for-each-ref", f"--contains={sha}", "--format=%(refname)", MAIN_REF, RELEASE_REFS
    )
    if not holding.strip():
        raise CheckError(
            f"{ref.removeprefix('refs/tags/')} is on commit {sha}, which is not in the history "
            "of main or of a release/* branch, so this run stops. For a patch from a release "
            "branch, push the branch first, then run this again."
        )
    return True


def previous_tag(release_tag: str) -> str | None:
    # --merged HEAD: consider only tags reachable from the commit being
    # released. web/ is a fork of OpenWebUI, and rebasing it (#541) brought
    # upstream's own vX.Y.Z tags into this repo (v0.9.2, v0.11.0). They sit
    # on history that is not an ancestor of main, so without this filter
    # -v:refname sorts v0.11.0 to the top: the range checked would span ~737
    # unrelated commits, sweep in every historical breaking-change PR, and
    # fail an otherwise-legitimate patch tag.
    tags = run("git", "tag", "--list", "v*.*.*", "--merged", "HEAD", "--sort=-v:refname")
    return next((tag for tag in tags.split() if tag != release_tag), None)


def prs_in_range(prev_tag: str) -> set[int]:
    # PR numbers referenced by squash-merge subjects in the range, e.g.
    # "Require gateway key on inference endpoints (GW-01, Refs #288) (#396)".
    subjects = run("git", "log", f"{prev_tag}..HEAD", "--no-merges", "--pretty=%s")
    matches = (re.search(r"\(#([0-9]+)\)$", subject) for subject in subjects.splitlines())
    return {int(match[1]) for match in matches if match}


def breaking_prs(repo: str) -> set[int]:
    """Every merged PR labelled ``breaking-change``, from every page of closed PRs.

    Reads each PR's own labels. GitHub's label filter (``gh pr list --label``) can leave
    PRs out: on 26 December 2026 it returned one of the seven with this label.
    """
    out = run("gh", "api", "--paginate", "--slurp", f"repos/{repo}/pulls?state=closed&per_page=100")
    try:
        return {
            pr["number"]
            for page in json.loads(out)
            for pr in page
            if pr["merged_at"] and any(label["name"] == BREAKING_LABEL for label in pr["labels"])
        }
    except (ValueError, KeyError, TypeError) as error:
        raise CheckError(f"Could not read the pull request list: {error!r}") from error


def major_minor(tag: str) -> tuple[int, int]:
    match = re.match(r"v([0-9]+)\.([0-9]+)\.", tag)
    if not match:
        raise CheckError(f"{tag} is not a vX.Y.Z version.")
    return int(match[1]), int(match[2])


def check_version(release_tag: str, repo: str) -> None:
    # ADR 0025 decision 3: a patch release never requires operator action.
    # Changes that do are labelled `breaking-change` on their PR, and force the
    # next release to a minor bump. This turns that runbook step into a gate.
    #
    # The gate is only as good as the labelling: an unlabelled breaking PR is
    # invisible here. It catches the case where someone remembered at review
    # time and forgot at release time, which is the common one.
    prev_tag = previous_tag(release_tag)
    if prev_tag is None:
        print("No previous release tag to compare against — skipping.")
        return
    print(f"Comparing {prev_tag}..{release_tag}")

    breaking = sorted(prs_in_range(prev_tag) & breaking_prs(repo))
    if not breaking:
        print("No breaking-change PRs in range — a patch release is allowed.")
        return

    print(f"Breaking-change PRs merged since {prev_tag}:")
    for number in breaking:
        print(f"  #{number}")

    previous = major_minor(prev_tag)
    if major_minor(release_tag) > previous:
        print(f"{release_tag} is a minor-or-greater bump over {prev_tag}. OK.")
        return

    # Escape hatch, mirroring [allow-version-drift] in release.yml. The reason
    # belongs in the release PR, where reviewers will see it.
    if OVERRIDE_MARKER in run("git", "log", "-1", "--pretty=%B"):
        print(f"::warning::{OVERRIDE_MARKER} present — downgrading to a warning.")
        return

    raise CheckError(
        f"{release_tag} is a patch bump over {prev_tag}, but breaking-change PRs merged in "
        "that range. ADR 0025 requires a minor bump — use "
        f"v{previous[0]}.{previous[1] + 1}.0. To override, put {OVERRIDE_MARKER} in the "
        "tagged commit message and justify it in the release PR."
    )


def main(argv: list[str]) -> int:
    env = os.environ
    try:
        if argv == ["publish"]:
            push = may_publish(env["GITHUB_EVENT_NAME"], env["GITHUB_REF"], env["GITHUB_SHA"])
            with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
                output.write(f"push={'true' if push else 'false'}\n")
            print("This run publishes." if push else "Build only: this run does not publish.")
        elif argv == ["version"]:
            check_version(env["RELEASE_TAG"], env["GITHUB_REPOSITORY"])
        else:
            print("usage: release_check.py publish|version", file=sys.stderr)
            return 2
    except CheckError as error:
        print(f"::error::{' '.join(str(error).split())}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
