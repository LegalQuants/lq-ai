# Test Strategy and E2E Coverage Matrix

> **Purpose:** the documented test strategy for LQ.AI — what test suites exist, what each covers per product surface (smoke / happy-path / edge-case, with milestone tags and real spec paths), how each suite runs locally, and exactly what CI runs today. This is the M1 deliverable referenced from [CLAUDE.md](../CLAUDE.md) that shipped late (roadmap item 4.1).
>
> **Honesty contract (same as [HONEST-STATE.md](HONEST-STATE.md)):** every cell in the coverage matrix cites a real file in this repository. Gaps are stated as gaps with a pointer to the roadmap item or DE row that closes them. If a claim here disagrees with the codebase, the codebase is canonical — please open an issue.

Counts and CI facts below were verified on 2026-09-15 against `main` at `791309cf4`. Reproduce any count with the command shown; none require standing up the stack. The exception is the numbers beside file names in the governed-runs row of the matrix: they are test functions found on the ADR 0038 branch, first on 2026-10-09 and again on 2026-10-10 as said below, with `grep -c "^async def test_\|^def test_" <file>`. A parametrized function collects as more than one test: on the same day `pytest --collect-only -q <file>` (which runs no test) listed 340 tests from the 92 functions of `test_new_harness_turn_guards.py`, 77 from the 35 of `test_new_harness.py`, 41 from the 31 of `test_new_harness_guards.py`, 33 from the 16 of `test_new_harness_turn.py` and 22 from the 12 of `test_contract_versions.py`. On 2026-10-09 the suites of that branch gave these results: the whole API suite passed (3,816 passed, 17 skipped; `ruff` and `mypy` clean, run as CI runs them). That run began before the last tests were added, and the orchestration suite was run again afterwards and passed (936 passed, 9 skipped). The gateway suite passed (1,037 passed, 3 skipped; increment 3 changes nothing in the gateway). The web suite passed (3,271 passed in 108 files), and `check:lq-ai` gave 0 errors and 7 known warnings. In that working tree `pytest --collect-only -q` lists 3,839 tests under `api/tests` (3,816 passed and 17 skipped in the whole-suite run make 3,833), 945 under `api/tests/autonomous/orchestration` and 1,040 under `gateway/tests`, and `find web/src -name "*.test.ts" | wc -l` finds 108 (97 in `lib/lq-ai`, 10 in `routes/lq-ai`, 1 in `lib/`), where the web row of the inventory table counted 84 on `main` at `791309cf4`. On 2026-10-10, after four of the maintainer's rulings on ADR 0038 were built and the branch was rebased onto `main`, the numbers beside file names in that row were counted again with the same command, and the suites gave these results as CI runs them: the whole API suite passed with its coverage gate (3,928 passed, 17 skipped; 82.77% against 80%; `ruff` clean and `mypy app tests ../script_runner` clean), the gateway suite passed with its gate (1,074 passed, 3 skipped; 90.49% against 88%), and the web suite passed (3,289 passed in 108 files; `check:lq-ai` 0 errors and 7 known warnings). The branch was rebased twice that day, onto `224044cc9` and then onto `994ccbade`. The API result is from after the second; that rebase changes nothing under `gateway/` or `web/`, and those two suites were not run again after it. The API suite was run once more after the bounded document read was refused outside a run, and passed (3,930 passed, 17 skipped; 82.76%). The branch was then rebased a third time, onto `7ac94dd1a`, which took in #637 and moved this branch's migrations to 0071 through 0074; the API suite passed again after that (4,076 passed, 17 skipped; 82.83%). That rebase too changes nothing under `gateway/` or `web/`. On 2026-10-11 the branch was rebased a fourth time, onto `d185a623b`, which took in two more migrations (#418, #710) and moved this branch's to 0073 through 0076. That rebase changes files under all three, and all three suites were run again as CI runs them: the API suite (4,193 passed, 17 skipped; 82.82% against 80%), the gateway suite (1,088 passed, 3 skipped; 90.76% against 88%) and the web suite (3,360 passed in 112 files; `check:lq-ai` 0 errors and 7 known warnings). The accessibility job that #712 added passed on the branch too (28 page states; its injected violation failed the job, as it must). On that day `pytest --collect-only -q <file>` listed 343 tests from the 93 functions of `test_new_harness_turn_guards.py`, 80 from the 37 of `test_new_harness.py`, 44 from the 20 of `test_new_harness_turn.py`, 41 from the 31 of `test_new_harness_guards.py`, 29 from the 14 of `test_matter_terms.py`, 25 from the 15 of `test_contract_versions.py` and 13 from the 9 of `test_run_roles.py`. On 2026-10-13 `main` at `f36c0c09c` was merged into the branch, which took in #438 and #715 and moved this branch's migrations to 0074 through 0077, and two further rulings on ADR 0038 were built with the fixes an independent read of them asked for. All three suites were run again as CI runs them: the API suite on the commit after those fixes (4,294 passed, 17 skipped; 82.99% against 80%; `ruff` and `mypy app tests ../script_runner` clean), the gateway suite on the same commit (1,113 passed, 3 skipped; 90.88% against 88%; that work changes nothing under `gateway/`), and the web suite one commit earlier, after the last web change (3,368 passed in 113 files; `check:lq-ai` 0 errors and 7 known warnings). The accessibility job was not run again. The 2026-10-09 figures earlier in this paragraph are that day's and are kept as its record. Tests on that branch may still be added, so recount before relying on any of these numbers.

---

## 1. Test inventory

| Suite | Files | Where | Reproduce count |
|---|---|---|---|
| Backend (api) pytest | 238 | `api/tests/` (root 131 + `autonomous/` 51 + `integration/` 21 + `citation/` 21 + `tabular/` 7 + `models/` 3 + `chat/` 2 + `playbooks/` 2) | `find api/tests -name "test_*.py" \| wc -l` |
| Gateway pytest | 74 | `gateway/tests/` (incl. `anonymization/` 7) | `find gateway/tests -name "test_*.py" \| wc -l` |
| Web unit (Vitest) | 84 | `web/src/` (74 in `lib/lq-ai`, 9 in `routes/lq-ai`, 1 in `lib/`) | `find web/src -name "*.test.ts" \| wc -l` |
| Web E2E (Cypress) | 18 checked-in specs: 13 deterministic, 3 opt-in LLM, 2 explicitly excluded | `web/cypress/e2e/` | `ls web/cypress/e2e/*.cy.ts \| wc -l` |
| Cross-cutting contract | 2 | `tests/` (`test_error_code_contract.py`, `test_observability.py`) | `ls tests/test_*.py` |
| Slack bridge pytest | 3 | `slack-bridge/tests/` (`test_signing.py`, `test_oauth.py`, `test_config.py`) | `ls slack-bridge/tests/test_*.py` |
| Teams bridge pytest | 2 | `teams-bridge/tests/` (`test_oauth.py`, `test_config.py`) | `ls teams-bridge/tests/test_*.py` |
| Word add-in (Vitest) | 43 at `5163e8c16d` | `word-addin/src/**/__tests__/` | `git ls-files 'word-addin/src/**/__tests__/*.test.ts*' \| wc -l` |
| Desktop launcher (Vitest) | 9 | `desktop/src/core/*.test.ts` + `desktop/src/main/orchestrator.test.ts` | `find desktop/src -name "*.test.ts" \| wc -l` |

All 18 checked-in Cypress spec files are LQ.AI-authored (the `m2-*`/`m3-*`/`m4-*` and `wave-*` specs). The four specs inherited from upstream OpenWebUI (`chat.cy.ts`, `documents.cy.ts`, `registration.cy.ts`, `settings.cy.ts`) were removed with the OpenWebUI v0.11.0 rebase (#541).

The current Cypress inventory is validated on every config load by `web/cypress/spec-tracks.ts`; `cd web && npm run cy:inventory` prints the exact tracks and exclusion reasons. The nonexistent `lq-ai-orchestration-demo.cy.ts` entry was removed; this does not close the governed-runs browser coverage gap below. The provider-free community-skills installer is included. See [the Cypress track guide](../web/cypress/README.md). These Cypress counts were verified on 18 October 2026; older subsystem counts above retain their dated scope.

The E2E tool is **Cypress**, not Playwright. The `e2e` pytest marker text in `api/pyproject.toml` ("end-to-end tests via Playwright") predates that reality; no Playwright tests exist in the repository.

---

## 2. What CI runs today (precise)

The [main CI workflow](../.github/workflows/ci.yml) runs on pull requests targeting
any branch, on pushes to `main` and on manual dispatch. To see which checks GitHub requires for a
particular PR, run `gh pr checks <number> --repo LegalQuants/lq-ai --required`.

**Every PR runs the accessibility scan, `keyless-eval-checks` and `release-image-checks`.**
For the other checks in `ci.yml`, [`scripts/ci_changes.py`](../scripts/ci_changes.py) lists the
files each job reads.

- A listed job runs when the PR changes a file on its list. For example, `teams-bridge/uv.lock`
  selects both `teams-bridge-checks` and `web-checks` because both lists include `teams-bridge/`.
  GitHub marks unselected jobs as skipped, which counts as passed for a required check.
- A selected job checks out the files on its list. Missing inputs can cause failures or silent
  skips. For example, standalone API tests can skip checks when `word-addin/manifest.xml` or
  `skills/` is absent. The API job requires both before testing. Add new inputs to the list in
  the same PR and check for them in CI if their absence would skip a test.
- Only a successful `changes` job can skip checks or limit a checkout. If it fails, CI ignores
  any outputs it already wrote and runs all checks on the full repository. The failure remains
  visible. Cancelling the workflow still stops the checks.
- An unlisted file, even alongside a known change, runs all checks on the full repository.
  For example, a new `tests/pytest.ini` can affect both API contracts and gateway PII tests.
  Add shared configuration to both jobs’ lists so future sparse checkouts include it.
  A change to `ci.yml`, `accessibility.yml` or the selector also runs every check.

Pushes to `main` and manual runs of `ci.yml` run all its checks on the full repository.
For a release, verify both *CI* and *Accessibility* on the release SHA. If a newer merge
cancels either run, [retry the original push run by ID](BUILD-AND-RELEASE.md#3a-bis-prepare-the-release-pr).

| Job in `ci.yml` | What it checks |
| --- | --- |
| `keyless-eval-checks` | Runs `tests/golden` and `tests/injection` without provider keys, excluding `golden_live` and `injection_live`. Also runs the operational script tests in `scripts/tests` and the mutation report checks in `tests/test_mutation_report.py`. |
| `web-checks` | Runs the LQ.AI Svelte type check (`npm run check:lq-ai`) and Vitest (`npm run test:frontend -- --run`). |
| `word-addin-checks` | Installs from the Word lockfile on Node 22, runs TypeScript, ESLint and Vitest, then builds the production bundle. The document edit tests read the shared examples in `tests/fixtures/word_addin_document_edits/`. |
| `desktop-checks` | Installs from the desktop lockfile on Node 22, then runs the TypeScript check and Vitest. |
| `api-checks` | Checks the lockfile, runs Ruff on `api/`, `scripts/` and `script_runner/`, and type-checks the app, tests and script runner. Runs the API and gateway contract tests (`tests/test_error_code_contract.py` and `tests/test_observability.py`). Runs pytest with PostgreSQL and pgvector at an 80% coverage floor, then tests bundled helpers with real images. |
| `gateway-checks` | Checks the lockfile, runs Ruff, strict mypy and pytest with an 88% coverage floor, then checks PII fixture integrity. |
| `teams-bridge-checks` | Checks `teams-bridge/uv.lock` and installs the bridge and dev extras on Python 3.12. The isolated build verifies the pinned setuptools wheel against its SHA-256 hash. Runs Ruff, strict mypy and pytest. |
| `release-image-checks` | Runs `scripts/release-image-check.sh` to verify that the release image’s `skills` stage includes the community skill manifests and rejects incomplete checkouts. |

The same `release-image-checks` job runs [the Word pane check](../scripts/word-pane-image-check.sh).
It builds the Word stage, verifies both pages, assets and API path, rejects missing inputs
and checks the default build leaves the pane out. [Script tests](../scripts/tests/test_release_check.py)
check the release matrix and both workflow handoffs. [Final image verification](BUILD-AND-RELEASE.md#word-pane-verification)
is a separate release step.

These workflows have separate triggers.

- [Stack smoke tests](../.github/workflows/stack-smoke.yml) run on PRs matching the workflow’s path filters, on pushes to `main` and on manual dispatch. [The smoke script](../scripts/stack-smoke.sh) builds the Compose images and checks startup, migrations, health and restarts.
- [Browser tests](../.github/workflows/e2e.yml) run nightly and on manual dispatch. They boot an isolated stack and run the [deterministic Cypress track](../web/cypress/spec-tracks.ts) without provider keys. Per-PR rollout is tracked in #706.
- [Skill goldens](../.github/workflows/skill-golden.yml) are scheduled nightly and [injection rates](../.github/workflows/injection-rates.yml) weekly, both against a live model. Scheduled jobs run only when `LIVE_EVALS_ENABLED` resolves to `true`. Set the repository variable to `false` to override an organization-wide `true`. Manual runs ignore the switch. A run that starts without a provider key fails. [How to manage both schedules](../tests/golden/README.md#switching-the-scheduled-runs-on).
- [Desktop releases](../.github/workflows/desktop-release.yml) run on `desktop-v*` tags and on manual dispatch. Vitest and the TypeScript check run before the disk image build.
- [Image releases](../.github/workflows/release.yml) run on `v*.*.*` tags and on manual dispatch. The workflow checks version consistency, builds images, generates software bills of materials and signs published images. It does not run the full test suite.

## Accessibility first slice (DE-232) — current scope

The dedicated [`accessibility.yml`](../.github/workflows/accessibility.yml) check runs on every PR
(including README-only changes) and on pushes to `main`. It fetches full history and compares the
baseline against the tested PR merge’s first parent or the push’s `before` commit. A manual dispatch
lacks that comparison base.

The scan uses a production frontend with synthetic API responses. It checks seven route states
at two viewport widths in both themes. Every new axe A/AA violation fails the check. See the
[implementation plan](contribute/mini-prds/accessibility-pr-gate.md) for the exact exception
policy and the original work by @SaifAlYounan (#437, #386).

GitHub ran the scan and proved that an injected violation fails it on
[`main` at `2cea177b`](https://github.com/LegalQuants/lq-ai/actions/runs/52319414121/job/161810001845)
and [PR #1057 at `2acbbff4`](https://github.com/LegalQuants/lq-ai/actions/runs/52334072028/job/161860269640).
At that PR revision GitHub listed only API, Web and Gateway as required checks. Requiring
Accessibility for merge is a separate step. Broader route coverage, incomplete axe checks
and the [manual and third-party audit](compliance/accessibility-audit.md) remain open.

**What CI does *not* run — stated plainly:**

| Not in CI | Where it lives | Closed by |
|---|---|---|
| General Cypress E2E on PRs (separate from the accessibility slice) | `web/cypress/e2e/` | roadmap 4.2 |
| Provider-marked tests (`pytest -m provider`) | `gateway/tests/test_anthropic_provider.py`, `test_inference_anthropic.py`, `test_courtlistener_live.py` | operator-run only (need real API keys) |
| Slack bridge suite | `slack-bridge/tests/` | #824 |

Note: PR CI enforces the coverage floors above and runs no general browser end-to-end tests; the `e2e` pytest marker text in `api/pyproject.toml` still names Playwright. This document is the honest statement of record until 4.2 lands.

---

## 3. E2E coverage matrix — surface × depth

Columns: **Smoke** (it renders / the route answers), **Happy path** (the primary workflow end-to-end), **Edge cases** (failure modes, authorization, limits). Milestone tags per [HONEST-STATE.md](HONEST-STATE.md). Cypress cells are UI-level E2E (against a running stack, network often stubbed via `cy.intercept`); pytest cells are listed where they carry depth the UI specs don't.

| Surface | Milestone | Smoke | Happy path | Edge cases | Gaps |
|---|---|---|---|---|---|
| Chat & conversational | M1 | — | `web/cypress/e2e/wave-d1-power-features.cy.ts` (enhance prompt, KB attach, receipts drawer); `api/tests/test_chats_send_message.py`, `api/tests/test_chat_rag.py` | tier-floor refusal + admin override + member-no-override (`wave-d1-power-features.cy.ts`); `api/tests/test_chats_tier_floor.py`; `gateway/tests/test_inference_tier_floor.py` | no Cypress smoke spec since the upstream `chat.cy.ts` and `registration.cy.ts` were removed (#541) |
| App chrome / dashboard / trust surfaces | M1 | `web/cypress/e2e/wave-a-chrome.cy.ts` (left sidebar, role-aware visibility, no top bar or tab row; excluded from the tracks, one stale test: the chat status footer on the dashboard) | `web/cypress/e2e/wave-b-surfaces.cy.ts` (dashboard, sidebar All chats row, the Customise row and its tabs, trust cards, developer cards) | role-gated sidebar rows (`wave-a-chrome.cy.ts`, excluded); the sidebar bell and notification list (`m4-autonomous.cy.ts` DE-324) | — |
| Matters / projects | M1 | `web/cypress/e2e/wave-c-matters.cy.ts` (routes, modal) | create matter → matter page → a chat started from its message box (`wave-c-matters.cy.ts`); All chats, a matter's chats and its filters (`lq-ai-sidebar-new-chat.cy.ts`); `api/tests/test_projects_endpoints.py` | privileged matter without tier floor → validation error (`wave-c-matters.cy.ts`); `api/tests/integration/test_projects_sandbox_concurrency.py` | — |
| Knowledge bases / ingestion | M1 | — | KB create → PDF upload → ingest to `ready` (`web/cypress/e2e/wave-m1-final-surfaces.cy.ts` Test 2 — real ingest round-trip, 90s response timeout in `web/cypress.config.ts`); `api/tests/test_knowledge_endpoints.py`, `api/tests/test_pipeline_ingest.py` | non-UTF-8 → `decode_error` (`api/tests/test_pipeline_parsers_text.py`); retrieval audit (`api/tests/test_kb_retrieval_audit.py`) | DOCX ingest is roadmap (DE-332 shipped text/md only) |
| Skills & skill creator | M1 | slash-invocation pill (`web/cypress/e2e/wave-d2-skill-creator.cy.ts` Test 4) | capture, wizard, fork, try-it sandbox (`wave-d2-skill-creator.cy.ts` Tests 1–5); `api/tests/test_user_skills.py`; `gateway/tests/test_skill_assembler.py` | `slash_alias` collision → inline error (`wave-d2-skill-creator.cy.ts` Test 6); `api/tests/test_projects_sandbox_slug_reserved.py`; SIGHUP reload (`api/tests/test_skill_sighup_reload.py`) | — |
| Saved prompts / receipts | M1 | — | saved-prompt round-trip + receipts source attribution (`web/cypress/e2e/wave-m1-final-surfaces.cy.ts` Tests 1, 3); `api/tests/test_saved_prompts.py`, `api/tests/test_chat_receipts.py` | — | — |
| Citation engine | M2 | — | all four citation UI states in one message (`web/cypress/e2e/m2-c2-citation-states.cy.ts`); cascade stages (`api/tests/citation/test_verify_cascade.py`, `test_exact_match.py`, `test_tolerant_match.py`, `test_paraphrase_judge.py`, `test_ensemble.py`) | chunk boundaries, edge cases, cost caps (`api/tests/citation/test_chunk_boundary.py`, `test_edge_cases.py`, `test_cost.py`) | — |
| Anonymization layer | M2 | — | gateway middleware + engine (`gateway/tests/anonymization/test_middleware.py`, `test_engine_integration.py`); round-trip identity (`gateway/tests/anonymization/test_round_trip.py`) | `gateway/tests/anonymization/test_edge_cases.py`; observability (`gateway/tests/test_anonymization_observability.py`) | property-based invariants → DE-230/DE-240 |
| Playbooks | M3 | — | execution happy path incl. cost preview + polling (`web/cypress/e2e/m3-a4-playbook-execution.cy.ts`); easy-playbook wizard (`web/cypress/e2e/m3-a6-easy-playbook-wizard.cy.ts`); `api/tests/playbooks/test_executor.py` | builtin playbook conformance (`api/tests/test_builtin_nda_playbooks.py`, `test_builtin_msa_dpa_playbooks.py`) | no UI edge-case spec (failure mid-execution is pytest-only) |
| Tabular review | M3 | — | wizard → execute → poll → grid → cell details in the right sidebar → export menu (`web/cypress/e2e/m3-c-tabular-review.cy.ts`); `api/tests/tabular/test_nodes.py`, `test_worker.py`, `test_export.py` | ensemble-verification integration + cost (`api/tests/tabular/test_ensemble_verification_integration.py`, `test_cost.py`) | — |
| Word add-in | M3 | Sign-in dialog handshake (`web/cypress/e2e/m3-b2-word-addin-oauth.cy.ts`) | Manifest, sign-in and document edits (`api/tests/test_word_addin_endpoints.py`, `word-addin/src/taskpane/__tests__/auth.test.ts`, `word-addin/src/features/addinChat/__tests__/documentChat.test.tsx`) | Expired access (`word-addin/src/taskpane/__tests__/access.test.tsx`) | Vitest mocks Office.js. CI does not exercise the pane inside Word. |
| Intake bridges (Slack/Teams) | M3 (partial) | — | request signing, OAuth install, config (`slack-bridge/tests/test_signing.py`, `slack-bridge/tests/test_oauth.py`, `teams-bridge/tests/test_oauth.py`); api side (`api/tests/test_integrations_slack.py`, `test_integrations_teams.py`, `test_admin_intake_bridges.py`) | — | never exercised against live Slack/Microsoft endpoints (DE-312); Slack bridge suite not in CI (#824); no E2E |
| Autonomous layer | M4 | opt-in gating / Labs row visibility in the sidebar (`web/cypress/e2e/m4-autonomous.cy.ts` Scenario 1) | receipt view, memory keep, precedent dismiss, run-now (`m4-autonomous.cy.ts` Scenarios 2–6); `api/tests/autonomous/test_executor_real_work.py`, `test_sessions_api.py` | brakes R4/R5/R6 (`api/tests/autonomous/test_brakes.py`, `test_r4_per_trigger_cap.py`, `test_idle_watchdog.py`, `test_spawn_optin_guard.py`); gateway-error path (`test_executor_gateway_error.py`) | Cypress scenarios are network-stubbed, not live-executor E2E |
| Governed runs in chat (ADR 0035; ADR 0038 proposed) | post-0.8.0 | — | a plan handed over as a `propose_plan` call, approved, tasks that call granted tools, the answer delivered into the thread message; a request answered directly with no plan; a knowledge-base search with source numbers and checked quotations (`api/tests/autonomous/orchestration/test_runs_in_chat.py` 12, `test_tool_loop.py` 11, `test_document_runs.py` 17, `test_new_harness.py` 37, `test_new_harness_turn.py` 20); run helpers over recorded API responses (`web/src/lib/lq-ai/run/__tests__/`: `activity.test.ts`, `composer.test.ts`, `harness.test.ts`, `plan.test.ts`, `status.test.ts`, `trace.test.ts`, `components.render.test.ts` and others) | refusals, limits, replay after restart, closing an uncertain run, retained 0.8.0 contracts, registries, tracing (`test_tool_loop.py`, `test_close_uncertain.py` 3, `test_contract_versions.py` 15, `test_registry_contract.py` 4, `test_run_tracing.py` 16, `test_runs_in_chat_migration.py` 1); hostile text in a thread, a document or a task result, a changed prompt or gateway setting, a file held by another matter, a withheld knowledge-base passage, a plan written as text or carrying a placeholder, a direct answer that is not the planning call's own reply, per-run limits and the quotation counts (`test_new_harness.py`, `test_new_harness_guards.py` 32, `test_new_harness_turn_guards.py` 94, `test_evidence_counts.py` 12); the skill list leaving out a run's orchestrator skill (`test_run_skills_listing.py` 3); a read-only role refused from starting, approving and rejecting, and an auditor's read of another owner's run with its audit row (`test_run_roles.py` 11); a matter's file read from a chat in no matter on that matter's terms (`test_matter_terms.py` 17); the bounded document read refused outside a run, and behind the audited ownership check of #494 (`api/tests/autonomous/test_bounded_read_ownership_audit.py` 3); the gateway's reasoning-effort mapping, tool-result naming and non-ASCII arguments (`gateway/tests/test_ollama_tool_calls.py` 17, `gateway/tests/test_reasoning_effort_adapters.py` 4); the gateway pseudonymizing a run's tool results and earlier tool-call arguments, and restoring placeholders in tool-call arguments (`gateway/tests/anonymization/test_restore_tool_arguments.py` 15, `gateway/tests/anonymization/test_middleware.py`, `gateway/tests/test_inference_anonymization.py`) | no Cypress spec; the browser coverage is agent-driven passes against a scripted provider and local models, not a test that CI runs, and no walkthrough of the present design is recorded (the first build's was removed from the branch); no recorded human acceptance; no run on a hosted provider |
| Legal research / fiduciary layer | post-M4 | — | `api/tests/test_research_endpoints.py`, `test_research_service.py`; ledger + gate (`api/tests/integration/test_citation_ledger.py`, `test_fiduciary_gate.py`); tool-loop (`api/tests/integration/test_chat_tool_loop_send.py`); adapters (`gateway/tests/test_courtlistener_adapter.py`, `test_edgar_adapter.py`, `test_govinfo_adapter.py`, `test_eurlex_adapter.py`) | fail attribution (`api/tests/integration/test_caselaw_fail_attribution.py`); treatment concurrency (`api/tests/citation/test_treatment_concurrency.py`); tool rate-limit (`gateway/tests/test_tool_ratelimit.py`) | no Cypress spec for research/"Sources consulted" UI |
| Admin & settings | M1–M4 | fresh-install login UX (`web/cypress/e2e/m3-0-fresh-install-login.cy.ts`) | `api/tests/test_admin_provider_keys.py`, `test_admin_users_list.py`, `test_admin_tool_providers.py` | bootstrap-hint 401 discrimination (`m3-0-fresh-install-login.cy.ts`); MFA + session timeout (`api/tests/test_mfa.py`, `test_session_timeout_mfa_mandatory.py`) | no Cypress spec for the settings modals since the upstream `settings.cy.ts` was removed (#541) |
| Gateway inference & providers | M1–M2 | `gateway/tests/test_health.py` | per-provider adapters (`gateway/tests/test_anthropic_adapter.py`, `test_openai_adapter.py`, `test_azure_openai_adapter.py`, `test_ollama_adapter.py`); streaming/routing (`test_inference_streaming_routing_log.py`) | provider error mapping (`gateway/tests/test_provider_error_mapping.py`); guarded egress (`test_guarded_egress.py`); live-provider tests gated `-m provider` | live-provider tests never run in CI |
| Security & transparency invariants | cross-cutting | — | transparency invariants (`api/tests/test_transparency_invariants.py`); audit log (`api/tests/test_audit_log.py`); secrets (`gateway/tests/test_secrets.py`); encryption (`api/tests/test_encryption.py`) | receipt PII-sentinel assertions (`api/tests/autonomous/test_sessions_api.py`); error-code contract across subsystems (`tests/test_error_code_contract.py`) | injection/PII detection-rate measurement → DE-239/DE-240 |
| Desktop launcher | post-M4 | — | `desktop/src/core/engine.test.ts`, `desktop/src/core/compose.test.ts`, `desktop/src/main/orchestrator.test.ts` | `desktop/src/core/ports.test.ts`, `desktop/src/core/secrets.test.ts` | no E2E |

Depth caveat worth repeating: most LQ.AI Cypress specs stub the network layer (`cy.intercept`) and verify UI behavior against controlled responses; the notable full-stack exceptions are the KB ingest round-trip (`wave-m1-final-surfaces.cy.ts` Test 2) and skill-creator try-it (`wave-d2-skill-creator.cy.ts` Test 5), which need the real stack. "Happy path covered" in a Cypress cell means the *UI workflow* is covered, not that a live provider call was made.

---

## 4. How to run each suite locally

```bash
# API (needs Postgres with pgvector; conftest creates a throwaway per-run DB)
cd api && DATABASE_URL=postgresql+asyncpg://lq_ai:lq_ai@localhost:5432/lq_ai pytest
# NEVER run host-side alembic against the live dev DB (127.0.0.1:15432) — see CLAUDE.md.
# Use a throwaway pgvector/pgvector:0.8.7-pg16-bookworm container; conftest auto-migrates it.

# Gateway (no services needed)
cd gateway && pytest
pytest -m "not provider"      # default posture; provider tests need real API keys

# Web unit
cd web && npm run test:frontend -- --run

# Web E2E (needs the stack up at http://localhost:3000 — see web/cypress.config.ts)
cd web && npx cypress run           # headless; npm run cy:open for interactive

# Cross-cutting contract tests
cd tests && pytest

# Bridges
cd slack-bridge && pytest
# Teams CI uses uv 0.13.10 to enforce build dependency hashes.
(cd teams-bridge && uv lock --check &&
  uv sync --python 3.12 --frozen --extra dev --require-build-hashes &&
  .venv/bin/python -m pytest tests -q)

# Word add-in (Node 22, from the repo root). Replaces web/static/word-addin/.
(cd word-addin && npm ci && npm run typecheck && npm run lint && npm test &&
  PUBLIC_LQ_AI_API_BASE_URL=/api/v1 npm run build)

# Desktop
cd desktop && npm test

# Full-stack boot smoke (same script CI runs)
./scripts/stack-smoke.sh
```

Conventions (locked in per CONTRIBUTING.md "Test stack conventions"): pytest + `pytest-asyncio` in `auto` mode; markers `unit` / `integration` / `provider` / `slow` declared in each `pyproject.toml`; api integration tests hit real Postgres, gateway tests mock providers with `respx`.

---

## 5. Flake register

Known non-deterministic tests. A flake stays listed until the fix merges with a regression note.

| Test | Symptom | Cause | Status |
|---|---|---|---|
| `api/tests/autonomous/test_sessions_api.py::test_receipt_assembles_phase_transitions_and_tool_calls` | `started`/`success` tool-call rows occasionally assert out of order | `build_receipt` orders audit rows by `AuditLog.timestamp` only (`api/app/autonomous/receipt.py`); rows written in the same transaction can tie on timestamp, making order nondeterministic | open — fix is a stable tiebreaker (e.g. `order_by(timestamp, id)`) + regression test |

---

## 6. Gap register → roadmap

| Gap | Impact | Closed by |
|---|---|---|
| General Cypress E2E not on PRs | the deterministic track runs nightly/manually; changes still need local evidence before merge | #706 (per-PR rollout); image caching remains separate |
| Gateway coverage floor below target; no automatic no-decrease rule | the gateway gate is a ratchet at 88% against the 90% target, and a PR may lower coverage while it stays above either floor | DE-395 (gateway 88→90); floors are raised by hand when coverage rises |
| Slack bridge tests (`slack-bridge/tests/`) lack CI coverage | regressions in that suite can go undetected | #824 |
| Mutation and property coverage is scoped | The Python mutation workflow is informational. [Hypothesis checks](security/property-tests.md) cover selected citation, anonymization and routing properties. Broader coverage and published mutation scores remain open. | DE-229/230 |
| Consumer-driven service contracts | The shared error-code and observability tests cover two contracts. They cannot verify all consumer expectations. | DE-253 |
| Accessibility coverage and enforcement | The automated scan covers selected states. Required-check activation and the full manual audit remain open. | DE-232 |
| Performance history, chaos testing and broader fuzzing | Regressions under load, service failures and unexpected parser inputs need wider coverage. | DE-250/251/252 |
| Skill quality across models | Keyless tests check the evaluation harness. Structural snapshots still need live calibration and held-out evaluation of substantive quality. | DE-231/237 |

---

## 7. Retiring tests

Retirement includes deletion, `skip`, `xfail`, weaker assertions and permanent exclusion from CI
by marker, path filter, `--ignore` or `--deselect`. Saving CI time alone never justifies retirement.

1. **Retire the behaviour or show equivalent coverage.** A test can leave in the PR that
   retires the behaviour it covers. For live behaviour, remove a duplicate or replace a slow
   test only if another test covers the same behaviour on the same code. Name that test in
   the PR description. A flaky skip also requires a tracked issue. Keep unique coverage
   running while the issue is open or a replacement is still being built.
2. **Port the security assertions first.** Before a test leaves, every assertion it makes on a security surface is held by a test that stays: authorization and ownership checks, audit rows, pseudonymization, a matter's terms, inference-tier floors and privilege marks. The surviving test exercises the replacing code, not the code being removed. If the replacement does not yet enforce one of these, the old code and its test stay.
3. **Name the move in the PR description.** List each test file that leaves, and for each security assertion it held, the test that now holds it.
4. **Keep the gate.** Removing tests does not lower `--cov-fail-under`. If coverage falls below the gate, the PR adds tests on the replacing code until it clears.
5. **Update this document in the same PR.** The coverage-matrix row (§3) and any counts cited for the removed files.

**Selecting checks for one PR.** CI selects jobs by change without retiring tests
([§2](#2-what-ci-runs-today-precise)). It must keep running every applicable check for affected
changes, run the full suite when the impact is uncertain, and have a full run before release.
It selects whole jobs, never tests within a job.

**The transition this applies to now.** [ADR 0038](adr/0038-governed-runs-in-chat.md) expects governed runs (the New harness) to replace the chat-completion path over several releases, and its D7 makes that replacement a later decision with stated conditions. Until that decision is made and its removal PRs land, the tests for the chat-completion path, the chat tool loop, the matter-session planner and the run adapters stay under these rules alongside the tests for governed runs.

---

*Maintained alongside HONEST-STATE.md §8. When a suite is added, moved, or wired into CI, update the inventory, the matrix, and the gap register in the same PR.*
