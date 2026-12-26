# ADR 0032 — The Word add-in 1.0 slice: scope, the DE-287 collision, and document-representation sequencing

**Status:** Accepted (2026-10-04) — committee-ratified at the weekly call
**Amendment:** 2026-12-20 — maintainer decision on the Word 1.0 workflow in [#880](https://github.com/LegalQuants/lq-ai/pull/880)
**Date:** 2026-09-09
**Owner:** Maintainer team (houfu)
**Related:** [ADR 0029 F3](0029-definition-of-1.0.md),
[ADR 0017 — DOCX ingest via Pandoc](0017-docx-ingest-via-pandoc.md),
[docs/word-addin.md](../word-addin.md),
[PRD §9 DE-287](../PRD.md#9-deferred-enhancements-and-identified-future-work),
[HONEST-STATE §4.3](../HONEST-STATE.md)

---

## Context

[ADR 0029](0029-definition-of-1.0.md) F3 puts a Word add-in slice in the 1.0 gate: run a skill on
the selection or the document, get tracked-changes redlines back. The survey kept the row **5–2**
but produced **no consensus on its scope** — 2 thinner · 1 as-proposed · 2 wider · 4 blank — and
the most useful comment on it was "make the slice concrete before committing."

It is also the only gate row with **no PR and no owner**, at an estimated 16–22 build + 6–9 review
person-days. And it is contested territory: three different things currently claim the Word
surface.

1. **PR #314** — document-grounded in-Word chat, +41k lines, from a community contributor.
2. **The downstream fork's `word-add-in-surfaces` branch** — a different take on the same tabs.
3. **The F3 slice itself** — skills-on-selection with redlines, which is neither of the above.

Every review cycle spent on any one of these before the lane is chosen is a cycle spent against a
constraint the project does not have to spare. This ADR decides the process, not the outcome:
the collision needs the contributor's and the fork's voices in the thread, not a committee vote
taken without them.

---

## Decision

### 1. Word 1.0 supports document chat and skill-driven redlines

Users can ask questions about the open document or request edits in their own words.
Selecting a skill is optional. Users can still run a skill on a selection or the whole
document. The add-in shows proposed edits for review and applies only the changes the user
approves, as native Word tracked changes.

The Chat tab offers skills through its `/` menu. The pane can hide the placeholder Skills
and Playbooks tabs. Playbook execution and the tier badge remain **post-1.0**.

The original scope vote had no consensus, so the initial decision deferred chat to keep
the work focused on redlines. The maintainer demonstrated free-form document chat in
[#880](https://github.com/LegalQuants/lq-ai/pull/880) to the committee, which
[supported incorporating the work](https://github.com/LegalQuants/lq-ai/issues/697#issuecomment-7675656321).
The maintainer accepted the demonstrated workflow for 1.0. Both kinds of request share
the same document and approval flow.

### 2. The collision is decided before more review is spent

The canonical lane for the Word surface is chosen — #314, the fork's branch, or the slice — and
the choice is recorded on this ADR **before** further review cycles go into any of them. The
decision is made with the #314 contributor and the fork in the thread. Whichever lane wins, the
other two get an explicit disposition (adopt-with-conditions, close with a pointer, or park), not
silence.

The accepted workflow uses #880's adaptation of the #314 task pane with the shared
document-edits endpoint. The disposition of the original #314 PR and the downstream
fork still needs to be recorded with their contributors on [#697](https://github.com/LegalQuants/lq-ai/issues/697).

### 3. The backend contract is designed for a future document layer

Both free-form requests and skill runs use
[`POST /api/v1/word-addin/document-edits`](https://github.com/LegalQuants/lq-ai/pull/879).
The server returns an answer and any proposed edits. The add-in handles approval and writes
to Word locally. This contract allows the underlying document representation to evolve
independently of the task pane.

The tracked-changes **write-back dependency** is evaluated against the project's SBOM bar
(CLAUDE.md: a new dependency needs to justify its supply-chain entry) as part of this work, not
after it.

### 4. The ADR 0029 fallback applies

If the slice is unowned when the *Candidate* train opens, the add-in is labeled **experimental**
and 1.0 tags without it. This is permitted by ADR 0029's operating principle — a surface may be
incomplete if it is labeled — and it is the worse outcome, not the plan.

---

## Consequences

- ADR 0029's F3 wording is read subject to this ADR for scope.
- DE-287 is updated to record the slice boundary and the three-lane collision.
- `docs/word-addin.md` gains the slice's scope and the redline contract once decision 2 lands.
- An Office.js champion opening is advertised; this is the gate row most likely to be carried by
  someone outside the maintainer team, and the one where that help is worth the most.
- **Nothing in the Word lane is reviewed at depth until decision 2 is made.** Said plainly so the
  #314 contributor is not left reading silence as neglect.

## Alternatives considered

- **A thinner slice** (skills on selection, plain-text output, no redlines) — rejected: it is the
  web app with extra steps, and it would not justify the add-in's own security posture
  (unsigned-manifest install path, OAuth handling) for what it delivers.
- **Chat, playbooks and redlines together** — the original estimate put the 1.0 date at risk.
  The amendment includes document chat and redlines while leaving playbook execution for later.
- **Adopt PR #314 unchanged** — its original document chat flow alone would leave the
  redline requirement unmet. #880 reuses the pane and adds the review and approval flow.
- **Drop F3 from the gate entirely** — rejected: the survey kept the row 5–2, and the add-in is
  the project's most-visible placeholder surface. The experimental-label fallback already covers
  the failure case without removing the intent.

## Explicitly not decided

- **How to close or retain the original branches** — see the consultation in decision 2.
- **Whether the document-representation layer is ever built** — the contract is designed not to
  preclude it; nothing here commits to it.
