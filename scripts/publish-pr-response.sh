#!/usr/bin/env bash
# Run only in the clean default-branch checkout in pr-response-metrics.yml.
set -euo pipefail

window=${1:?missing window}
[[ $window =~ ^[0-9]{4}-(0[1-9]|1[0-2]|Q[1-4])$ ]] || { echo "Invalid window" >&2; exit 1; }
branch="reports/pr-response-$window"
ref="refs/heads/$branch"
directory=docs/maintainer-metrics/pr-response
title="Publish PR first-response metrics for $window"
pulls="repos/$GITHUB_REPOSITORY/pulls"

# Match the repository owner as well as the branch, including closed PRs.
state=$(gh api --method GET "$pulls" -f state=all -f base="$BASE" \
  -f head="${GITHUB_REPOSITORY%/*}:$branch" -f sort=created -f direction=desc -F per_page=1 \
  --jq '.[0] | if . == null then "new" elif .merged_at then "merged" else .state end')
case "$state" in
  merged) echo "$window was already published."; exit 0 ;;
  closed) echo "Reopen the closed $window report PR before retrying." >&2; exit 1 ;;
  new|open) ;;
  *) echo "Unable to determine report PR state." >&2; exit 1 ;;
esac

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git add -- "$directory/README.md" "$directory/$window.md" "$directory/$window.json"

# Keep prior report commits as ancestors. Never check out or run code from a report
# branch. A concurrent push will be rejected as a non-fast-forward.
remote=$(git ls-remote --heads origin "$ref")
parents=(-p HEAD)
previous=HEAD
if [[ -n $remote ]]; then
  git fetch --no-tags --depth=2 origin "$ref"
  previous=$(git rev-parse FETCH_HEAD)
  if [[ $(git log -1 --format='%ae %s' "$previous") != "$(git config user.email) $title" ]]; then
    echo "Unexpected commit on $branch. Ask a maintainer to inspect it." >&2
    exit 1
  fi
  # A retry can reuse an old artifact after a later dispatch has already published.
  # Read only the JSON blobs, never files or code checked out from the report branch.
  python3 - "$previous" "$directory/$window.json" <<'PY'
import json
import subprocess
import sys
from datetime import datetime

previous, path = sys.argv[1:]


def measured_at(ref: str) -> datetime:
    try:
        raw = subprocess.check_output(["git", "cat-file", "blob", f"{ref}:{path}"])
        timestamp = datetime.fromisoformat(json.loads(raw)["measured_at"])
        if timestamp.tzinfo is None:
            raise ValueError
    except (subprocess.CalledProcessError, KeyError, TypeError, ValueError):
        sys.exit("Cannot verify report time. Check measured_at before retrying.")
    return timestamp


if measured_at("") < measured_at(previous):
    sys.exit("Refusing to replace a newer report with an older snapshot.")
PY
  parents=(-p "$previous")
  if ! git merge-base --is-ancestor HEAD "$previous"; then
    parents+=(-p HEAD)
  fi
elif [[ $state == open ]]; then
  echo "Missing branch for open report PR." >&2
  exit 1
fi

# Reuse a branch only if its entire tree matches the clean checkout plus the report.
tree=$(git write-tree)
previous_tree=$(git rev-parse "$previous^{tree}")
if [[ $tree != "$previous_tree" ]]; then
  commit=$(git commit-tree "$tree" "${parents[@]}" -m "$title" \
    -m "Signed-off-by: $(git config user.name) <$(git config user.email)>")
  git push origin "$commit:$ref"
fi

# Also recovers a prior push whose PR creation failed.
if [[ $state == new ]]; then
  gh api --method POST "$pulls" -f base="$BASE" -f head="$branch" -f title="$title" \
    -f body="Refs #750. Review the $window Markdown, source JSON, roster and any incomplete histories before merging. Approve pending CI runs if prompted." \
    --jq .html_url
else
  echo "Reused the existing $window report PR."
fi
