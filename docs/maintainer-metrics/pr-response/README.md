# PR first-response reports

The [review target](../../../CONTRIBUTING.md#review-timelines) is a first substantive maintainer
response within seven days. Each entry shows the median for answered PRs and how many were
still waiting when measured. Follow the report link for exclusions, unanswered PRs and caveats.
An empty section means maintainers have yet to publish a report for that cadence.

## Monthly reports

<!-- months -->
- [2026-11](2026-11.md) · [JSON](2026-11.json) · 28.19 days · 0 waiting
<!-- /months -->

## Quarterly reports

The committee uses the full quarter's cohort for
[ADR 0030, P3](../../adr/0030-pacing-1.0-preconditions-and-named-trains.md). The workflow
measures all eligible PRs opened that quarter together. Averaging monthly medians would give
a different statistic.

<!-- quarters -->
<!-- /quarters -->

## How publication works

On the 28th of each month at 06:17 UTC, the
[workflow](../../../.github/workflows/pr-response-metrics.yml) runs
[`pr_response_time.py --json`](../../../scripts/pr_response_time.py) for the previous complete
calendar month. January, April, July and October also produce a separate report for the previous
complete quarter. Each period has its own `reports/pr-response-<period>` branch and one
Markdown/JSON pair. Maintainers own the roster, first authenticated run, review and merge.

Once the branch is ready, the workflow refreshes an open PR or tries to open one automatically.
If repository policy prevents GitHub Actions from creating pull requests, the job succeeds
with a warning. **A maintainer still needs to open the PR.** In the run summary, follow the
link for that period, check the base and report branches, the title and the body (including
`Refs #750`), then select **Create pull request**. The link fills in these fields for you.
At a quarter boundary, check both jobs. The report is published only when its PR merges.

The dates select PRs by creation time, including drafts. Responses and wait times are observed
at the measurement timestamp, even after the period ends. A fresh run can change the numbers.
`median_days_with_waiting` is provisional because a waiting PR can close unanswered. An
unavailable median appears as `n/a` in Markdown and `null` in JSON.

## Maintainer setup and first run

1. Configure **one** roster source in the upstream repository under Settings → Secrets and
   variables → Actions. Check the roster before publication. Its logins will be public.
   - Set the repository **variable** `PR_RESPONSE_MAINTAINERS` to space-separated GitHub
     logins without `@`. Each becomes a `--maintainer` argument. Keep the list up to date.
     This option uses the read-only job token and needs no additional secret.
   - Alternatively, set the **secret** `PR_RESPONSE_TEAM_TOKEN` to a read-only token that can
     read PRs and the organization's `lq-ai-maintainers` members (`read:org` for a classic
     token). Leave the roster variable unset. The CLI reads membership at run time.
2. Keep the existing Actions policy and restricted default permissions. Manual PR creation
   needs no additional workflow token. Collection has read access to contents, pull requests
   and the workflow run's original timestamp. Only the publication job has `contents: write`
   and `pull-requests: write`. It uses the job's own token and never approves or merges a PR.
3. Choose **Actions → PR first-response reports → Run workflow**
   on the upstream default branch. Supply one completed UTC period. The equivalent commands
   below are independent examples. Check the summary for a manual PR link after each run.

   ```sh
   gh workflow run pr-response-metrics.yml -R LegalQuants/lq-ai --ref main -f window=2026-11
   gh workflow run pr-response-metrics.yml -R LegalQuants/lq-ai --ref main -f window=2026-Q3
   ```

4. Inspect the diff, roster, dates, totals, waits, caveats and source JSON. Check the index
   link beside the target. If prompted,
   [approve the CI runs](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs)
   after reviewing the changes. Review and merge even when the median exceeds the target.
   Link the authenticated run, merged report PR and published report on
   [#750](https://github.com/LegalQuants/lq-ai/issues/750) before closing it.

## Retries and incomplete data

- An inaccessible or empty team, ambiguous configuration, API failure, incomplete pagination
  or the search result cap fails collection before any report PR is opened. Correct the
  configuration or investigate the failure, then rerun. Never paste a token into an input.
- Review or comment histories beyond the CLI's first page carry `truncated: true`. The
  workflow warns and marks the affected report and index entry. Inspect the linked PRs before
  deciding whether to publish the snapshot.
- A failed push, missing branch, authentication error, rate limit or other API failure
  still fails the job. Retry a failed publication within seven days to reuse the JSON artifact.
  For fresh data, rerun all jobs or dispatch the same window again. Scheduled retries use
  the original run date.
- A rerun recovers a pushed branch and reuses the same open PR, including one opened manually.
  A merged report stays fixed. Reopen a declined PR before retrying. If an index conflict
  arises after another report merges, dispatch the same period from current main.
- If another PR published the report (as in [#1060](https://github.com/LegalQuants/lq-ai/pull/1060)
  for November 2026), the publisher checks the Markdown, JSON and index entry committed on
  the default branch. A complete, consistent report ends the job successfully without a push
  or another PR, even after a fresh measurement. If the files or entry are incomplete or
  inconsistent, inspect the published copy before retrying.
- If the branch already has a newer measurement, the older retry stops without pushing.
  Use the newer report or dispatch a fresh measurement. If the publisher cannot verify
  either timestamp, inspect `measured_at` in both JSON files for a missing value or time zone.
  An identical retry reuses the branch only when its entire tree matches the current base
  plus the report.
