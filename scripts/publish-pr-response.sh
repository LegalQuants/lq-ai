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
if ! state=$(gh api --method GET "$pulls" -f state=all -f base="$BASE" \
  -f head="${GITHUB_REPOSITORY%/*}:$branch" -f sort=created -f direction=desc -F per_page=1 \
  --jq '.[0] | if . == null then "new" elif .merged_at then "merged" else .state end' 2>/dev/null); then
  echo "Failed to look up the $window report PR." >&2
  exit 1
fi
# Another PR may have published this period without using the report branch.
# Check before staging or touching any remote refs, even if a prior push survived.
if [[ $state == new ]]; then
  state=$(python3 "$(dirname "$0")/pr_response_report.py" "$directory" --publication-state "$window")
fi
case "$state" in
  merged|published) echo "$window was already published."; exit 0 ;;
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
elif [[ -z $remote ]]; then
  echo "No changes to push and no report branch for $window." >&2
  exit 1
fi

if [[ $state == open ]]; then
  echo "Reused the existing $window report PR."
  exit 0
fi

# Also recovers a prior push whose PR creation failed. Capture both streams:
# gh can print a raw error body on stdout even with --jq.
python3 - "$pulls" "$BASE" "$branch" "$title" "$window" <<'PY'
import os
import re
import subprocess
import sys
from urllib.parse import quote, urlencode

pulls, base, head, title, window = sys.argv[1:]
body = (
    f"Refs #750. Review the {window} Markdown, source JSON, roster and any incomplete "
    "histories before merging. Approve pending CI runs if prompted."
)
command = ["gh", "api", "--method", "POST", pulls, "--jq", ".html_url"]
for field in (f"base={base}", f"head={head}", f"title={title}", f"body={body}"):
    command.extend(["-f", field])
result = subprocess.run(command, capture_output=True, text=True, check=False)
if result.returncode == 0:
    print(result.stdout.strip())
    sys.exit(0)

policy_error = "gh: GitHub Actions is not permitted to create or approve pull requests. (HTTP 403)"
if result.stderr.strip() != policy_error:
    status = re.search(r"\(HTTP [0-9]{3}\)", result.stderr)
    reason = status[0] if status else f"(gh exit {result.returncode})"
    sys.exit(f"Failed to create the {window} report PR {reason}.")

compare = f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/compare"
query = urlencode({"quick_pull": 1, "title": title, "body": body})
url = f"{compare}/{quote(base, safe='')}...{quote(head, safe='')}?{query}"
print(
    f"::warning::GitHub Actions cannot open the {window} report PR. "
    "Create it manually using the link in the job summary."
)
summary = f"""
### {window} report requires a manual pull request

The branch `{head}` is ready. Repository policy prevents GitHub Actions from creating pull requests.
A maintainer must still [open the {window} report PR]({url}) for review.
"""
if path := os.environ.get("GITHUB_STEP_SUMMARY"):
    with open(path, "a", encoding="utf-8") as output:
        output.write(summary)
else:
    print(summary)
PY
