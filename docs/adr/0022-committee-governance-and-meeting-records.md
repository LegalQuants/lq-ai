# ADR 0022 — Committee governance document and public meeting records

**Status:** Accepted (2026-07-26) — committee-accepted at the weekly call
([minutes](https://github.com/LegalQuants/lq-ai-community/blob/main/meetings/2026-07-26-weekly/notes.md),
decision 1, adopting this ADR alongside 0023 and 0024); merged as PR #311 on 2026-07-27.
**Date:** 2026-07-20
**Owner:** Committee (action item from the 2026-07-19 weekly call)

## Context

The project has moved from founder-led to committee-carried. The
2026-07-19 committee call concluded that the primary bottleneck is
governance and decision-making structure, not technical capability, and
adopted an ADR-first workflow for architectural consensus.

The governance rules themselves, however, live nowhere durable: the
claim process, the review-committee mandate, the weekly-call cadence,
and the async-ratification practice exist only in Slack scrollback and
meeting memory. Two placement questions need deciding:

1. **Where do the governance rules live?** They are read by people
   deciding how to participate, not how to build — a different audience
   from the ADR series.
2. **Where do meeting records live?** The committee wants meetings and
   progress visible to the community, but material committed to this
   repo is pulled by everyone who clones it, and every minutes commit
   would pass through code-review ceremony (PRs, CODEOWNERS routing).

No prior ADR, PRD section, or DE entry decides either question.

## Decision

1. **Governance rules live in `GOVERNANCE.md` at the repo root** — the conventional
   root-level location alongside the community health files.
   It is a living document amended by PR with committee
   approval. The ADR series stays reserved for architectural and
   product decisions, keeping the ADR-first review gate legible.
3. **Meeting minutes are published in a separate `LegalQuants/lq-ai-community`
   repository** (to be created), linked from `GOVERNANCE.md`. One folder
   per meeting: `meetings/YYYY-MM-DD-<topic>/` containing `notes.md`
   (attendees, decisions, action items) and any shareable artifacts.
4. **Raw transcripts and recordings are not published.** They contain
   candid, unpolished discussion not spoken for the public record. The
   published minutes are the record; transcripts remain with the
   participants.
5. **Async ratification is the approval mechanism for minutes and governance changes.**
   Under the clarification below, internal notes and the proposed public version
   circulate internally with an explicit deadline seven days from circulation. All
   committee members, including those absent from the call, may raise corrections or
   objections. Record no-objection approval at the deadline or resolve outstanding
   objections before publication; silence is assent. Publication does not restart the
   review window. The canonical process is in [GOVERNANCE.md](../../GOVERNANCE.md#meetings).

### Internal-review clarification (2026-10-13)

The team approved [lq-ai-community issue #3](https://github.com/LegalQuants/lq-ai-community/issues/3).
This amendment clarifies the review trigger; it does not change the original July 26
acceptance date of this ADR. The original wording allowed objections on the posted record
within seven days, and community instructions implemented that as public posting.

Joel Kaufmann publishes approved public notes after internal review, as time permits.
The public record separately identifies internal circulation, objection deadline,
approval date and basis, and GitHub publication. Internal notes and private review
exchanges remain private. Public discussion and action ownership remain anonymized;
confirmed attendee lists and the existing publication safeguards remain required.

Before first publication, material changes to recorded decisions, attendee identification
or publishable content require recirculation and a fresh seven-day review. Typographical
fixes that preserve meaning do not restart review. An elapsed deadline alone does not
prove the absence or resolution of objections.

**Proposed effective-date rule for review:** apply this clarification to records first
circulated internally on or after both coordinated PRs merge, with no calendar date
inferred. Previously published records and records already in review at transition retain
the prior public-posting rule. Preserve existing deadlines and add historical circulation
or approval dates only when confirmed. The detailed transition and the requirement to
record the actual effective date after both merges are in
[GOVERNANCE.md](../../GOVERNANCE.md#transition-clarification-2026-10-13).

### Corrections to published records

Preserve the original minutes and add dated corrections through an issue or follow-up
PR. Circulate each material correction to the full committee. Review takes seven
calendar days unless more than half of the full committee at circulation expressly
approve the same text sooner. Resolve all objections before publication. A material
revision starts a new review and requires fresh approval.

The [correction procedure](../../GOVERNANCE.md#corrections-to-published-records)
and its [effective date](../../GOVERNANCE.md#when-early-approval-takes-effect)
apply separately from the original record. The committee must approve this change
separately from issue #3. Existing deadlines and the approval process for new
decisions and governance amendments remain unchanged.

## Alternatives considered

- **Record governance rules as ADRs in `docs/adr/`.** The "A" in ADR
  can read as "any decision" (the MADR convention), so this is not
  wrong — but it mixes participation rules into a series contributors
  consult for build decisions, and dilutes the ADR-first gate the
  committee just adopted. A single ADR (this one) recording the
  *adoption* of the governance process preserves the numbered audit
  trail without moving the rules themselves into the series.
- **Keep meeting minutes in this repo under `docs/meetings/`.** The
  byte cost is trivial (minutes are kilobytes of markdown), but every
  clone carries committee plumbing a contributor building the product
  never needs, and every minutes update passes through code-repo PR
  review and CODEOWNERS routing. Rejected on signal-to-noise, not size.
  This is also the pattern large committee-run projects converged away
  from: Kubernetes (`kubernetes/community`), Node.js (`nodejs/TSC`),
  and Rust (`rust-lang/compiler-team`) all keep governance records in
  satellite repos.
- **GitHub Discussions for minutes.** Zero clone weight and reactions
  give a natural async-ratification surface, but content is not
  version-controlled, is harder to cite from PRs and ADRs, and lives
  or dies with platform features. Retained as an optional announcement
  mirror, not the system of record.
- **The repo wiki.** A separate git tree, so no clone weight — but
  edits bypass review, it is poorly discoverable, and wikis rot.
  Rejected.
- **Publish transcripts alongside minutes.** Maximally transparent,
  but transcripts capture candid assessments and half-formed positions
  the speakers did not offer publicly; publishing them would chill the
  candor the calls depend on. Minutes-not-transcripts is the norm in
  the projects above. Rejected.

## Consequences

- `GOVERNANCE.md` lands at the repo root (this PR) and becomes the
  entry point for how the project is run; README gains a pointer in a
  follow-up.
- `LegalQuants/lq-ai-community` exists (public) and carries the
  meeting-folder convention with a `_template`; the 2026-07-19 and
  2026-07-26 calls are published there. Seeding the earlier calls
  (2026-06-28, 07-05, 07-12) is outstanding, and until those land the
  record for them remains the committee channel.
- The claims process, review-committee mandate, and async-ratification
  rule stop being oral tradition; new contributors can read how
  decisions are made without joining a call.
- The ADR series keeps a single governance entry (this ADR) rather
  than absorbing process documents, so ADR review remains an
  architecture gate.
- This ADR was Proposed until the committee approved it. The 2026-07-26
  weekly call resolved to merge it together with ADRs 0023 and 0024, and
  PR #311 merged the following day — the first decision taken under the
  ADR-first workflow this ADR records.

---

*Drafted by houfu (Ang Hou Fu) from the 2026-06-28 through 2026-07-19
committee-call records; proposed for committee comment per the
ADR-first workflow adopted 2026-07-19.*
