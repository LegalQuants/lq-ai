# Skill golden harness (DE-231)

Golden/snapshot testing for the 10 starter skills. Each skill ships an
`skills/<skill>/acceptance/` corpus of **fully synthetic** input fixtures and
**structural** golden snapshots; this harness runs each fixture through the
normal api chat-send path against a live compose stack and asserts the output's
*structure* — never its wording — stays inside documented ranges. A drop below
threshold on the nightly run auto-files a release-blocking issue
(`.github/workflows/skill-golden.yml`).

## Layout

```
skills/<skill>/acceptance/
├── fixtures/<id>.md            # YAML frontmatter + synthetic document body
└── snapshots/<id>.golden.json  # structural expectations for that fixture

tests/golden/
├── golden_lib.py               # loading + markdown extraction + evaluation
├── live_client.py              # auth + chat-send client for the live stack
├── test_golden_inventory.py    # keyless: corpus format + heuristics (always runs)
└── test_skill_goldens.py       # golden_live: one test per fixture (opt-in)
```

## Fixture format

`fixtures/<id>.md` — YAML frontmatter, then the document body verbatim:

```yaml
---
fixture: baseline-mutual            # must equal the file stem
skill: nda-review                   # must equal the skill folder name
description: One-line purpose, usually citing a test-plan.md scenario.
synthetic: >
  All parties, names, and facts are fully synthetic test data authored for
  DE-231. Not a real document, not legal advice, not attorney work product.
prompt: |
  The instruction sent ahead of the document (perspective, question, etc.).
skill_inputs:                       # bound via skill_inputs on chat-send;
  perspective: mutual               # required inputs MUST be bound or the
  document: Provided in the message below.   # gateway 400s (SkillInputMissing)
# model: smart                      # optional per-fixture override
---
<the synthetic document text>
```

The message sent is `prompt + "\n\n---\n\n" + document`. Note that skill-input
bindings are a *validation gate* (ADR 0007): the starter skills' bodies contain
no `{{var}}` placeholders, so document text must live in the message content,
and required inputs still need non-empty bindings.

**Fixtures are synthetic test data.** They must contain no real names,
companies, or matters (use obviously synthetic parties — "Meridian Holdings
LLC", "Atlas Biotech Inc"). They are attorney-reviewable but are not attested
skill content; the skills/CONTRIBUTING.md attestation flow does not apply to
them.

## Snapshot format and threshold semantics (schema_version 1)

```json
{
  "schema_version": 1,
  "skill": "nda-review",
  "fixture": "baseline-mutual",
  "status": "provisional",
  "provenance": "Ranges derived from skills/nda-review/SKILL.md (Output) and test-plan.md Scenario 1; NOT observed from a live run.",
  "assertions": {
    "required_sections": ["Bottom line", "Recommended next steps"],
    "metrics": [
      {"id": "critical_issues", "kind": "section_items", "section": "Critical issues", "min": 0, "max": 0},
      {"id": "clause_citations", "kind": "citation_count", "min": 3, "max": null}
    ],
    "min_chars": 800,
    "max_chars": null
  }
}
```

Semantics:

- **All ranges are inclusive**; `"max": null` (or omitted `max`) means
  unbounded above; omitted `min` means 0.
- **`required_sections`** — each entry must match a `##`–`####` heading,
  case-insensitively, by normalized *prefix* (so `"NDA Review"` matches
  `# NDA Review: Meridian Holdings LLC`). List only sections the SKILL.md
  output contract makes unconditional — skills legitimately omit empty
  severity sections ("do not pad").
- **Metric kinds** (extraction heuristics implemented in `golden_lib.py`):
  - `section_items` — items under the named section: child headings if any,
    else top-level bullet/numbered lines. A **missing section counts 0** (use
    `required_sections` to assert presence).
  - `regex_count` — case-insensitive, multiline match count of `pattern`.
  - `citation_count` — clause/section-reference heuristic (`§ 4`, `Section 2`,
    `Clause 3`, `Article 28`, `Sec. 5`, `Paragraph 2`) across the whole output.
  - `blockquote_lines` — lines starting with `>` (contract-qa's mandatory
    verbatim block quotes).
  - `table_rows` — markdown table body rows, header/rule rows excluded
    (dpa-checklist-review's compliance checklist).
- **`min_chars` / `max_chars`** — output length bounds; the cheap guard
  against degenerate/refusal responses.
- A snapshot must be impossible to satisfy with an empty response (the keyless
  inventory test enforces this).

## Provisional vs calibrated — the honesty rule

`"status": "provisional"` means the ranges were derived from the skill's own
documented behavior — the SKILL.md output contract and test-plan.md calibration
bands — because no live run has been recorded yet. Provisional provenance must
say "NOT observed". **Never author "observed" numbers by hand.**

Calibration flow:

1. Run live with `LQ_GOLDEN_RECORD=1` — each fixture writes
   `snapshots/<id>.observed.json` (observed metrics + full response) and range
   misses warn instead of failing.
2. A maintainer reviews the sidecars, folds real observations into the
   `.golden.json` ranges, flips `status` to `"calibrated"`, and deletes the
   sidecars.
3. From then on the nightly gate is calibrated-range regression detection.

Provisional ranges are deliberately wider than the test-plan bands where the
short (~1–2 page) fixtures cannot plausibly hit documented finding densities
that assume 8–30 page instruments.

## Running

Keyless (no provider credentials; inventory regressions fail the run):

```bash
pytest tests/golden -q            # live tests skip; inventory tests run
```

The PR/main CI job `Evaluation harness (keyless regressions)` installs the
hash-locked harness dependencies and runs both root-level suites:

```bash
python -m pytest tests/golden tests/injection \
  -m "not golden_live and not injection_live" -q
```

Live flags are disabled in this job. It includes the scorer, floor,
completeness, bootstrap and workflow regression tests using fake clients
and commands; real inference stays in the scheduled/manual workflows.

Live, against a booted compose stack (`docker compose up -d --wait`) whose
`.env` carries a real provider key:

```bash
export LQ_GOLDEN_LIVE=1
export LQ_EVAL_GATEWAY_READY=1      # configure provider keys in the gateway only
export LQ_GOLDEN_PASSWORD=...       # api login (default email admin@lq.ai)
pytest tests/golden -m golden_live -q
```

The login user must have cleared the first-run `must_change_password` gate;
the harness refuses (rather than silently rotating credentials) otherwise.
Useful knobs: `LQ_GOLDEN_API_URL`, `LQ_GOLDEN_EMAIL`, `LQ_GOLDEN_MODEL`
(default `smart`), `LQ_GOLDEN_TIMEOUT`, `LQ_GOLDEN_RECORD=1` (record mode), `LQ_GOLDEN_REPORT_DIR`
(default `./golden-report`).

Leave the manual **skills** input empty to run the whole corpus. To run a subset, enter
comma-separated slugs such as `nda-review,contract-qa` or set `LQ_GOLDEN_SKILLS` locally.
Each slug must have fixture pairs. A typo, even alongside a valid slug, or a list containing
only commas or spaces fails validation. The workflow checks the input before reading provider
keys or setting up the stack. The local harness checks it before login when live mode is ready.
Local runs with live mode disabled still skip the live fixtures.

Each completed evaluation writes a JSON report with the fixture, skill, routed
model and provider, and any failed checks with expected and observed values.
Both normal and record runs in CI require at least one completed fixture report
in a fresh directory. A skipped suite or a sidecar alone cannot satisfy this check.
Pytest failures still fail the step even when reports exist.

The workflow uploads available JSON reports and observed sidecars in the
`golden-reports` artifact. A failure after the key check opens or refreshes a
release-blocking issue with a link to the run and a summary of any failed checks.
If no reports completed, the issue points to the setup and harness logs.

### Switching the scheduled runs on

**Schedules are off unless the effective Actions variable `LIVE_EVALS_ENABLED` is `true`.**
If your repository already runs live evaluations with a provider key, set this repository
variable to `true` **before rollout** to keep that coverage. A key alone does not enable a run.

The switch enables both `skill-golden.yml` (nightly) and `injection-rates.yml` (weekly).
Both use real model inference and can incur provider charges. To opt in, open the repository's
Settings > Secrets and variables > Actions.

1. On the Secrets tab, add `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` if neither is configured.
2. On the Variables tab, set the repository variable `LIVE_EVALS_ENABLED` to `true`.

**To pause both schedules, set the repository variable to `false`.** Deleting it can expose
an [inherited organization value](https://docs.github.com/en/actions/reference/workflows-and-actions/variables#configuration-variable-precedence)
of `true` and keep both schedules running. Manual runs on the default branch ignore the switch
and can also incur charges. An enabled schedule or a manual run fails if neither key is set.

## What this harness does not do

- It does not judge legal substance, wording, or correctness — that is
  DE-236's attorney-reviewed acceptance testing.
- It does not run models in per-PR CI; live runs are nightly/dispatch-only
  and require operator-configured provider keys. Without a key the workflow is
  skipped or fails; it does not pass.
- It does not cover the multi-model regression matrix yet (DE-231's full
  scope); the harness runs one alias (`smart` by default) per run, and the
  matrix is a follow-up once snapshots are calibrated.

## CI credential boundary

After validating the default branch and any manual filter, a dedicated step
reads the provider secrets and outputs only whether either key is present.
With a key available, the workflow installs the hash-locked harness dependencies,
then writes the provider keys to a private temporary `.env` for the gateway.
After stack-smoke, it resets the admin to a fresh masked password without
parsing the startup password. Only the harness step receives that password.
Pytest receives a readiness signal and API credentials. Cleanup runs even on
failure to remove the temporary secret file, boot logs and Compose volumes.
