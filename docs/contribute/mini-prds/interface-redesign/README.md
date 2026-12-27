# LQ.AI interface redesign · mini-PRD

| | |
|---|---|
| **Status** | **Accepted by the committee on 13 December 2026,** with its rulings on F2, F4, F7, F8 and Q5 (see each question). To be confirmed by the committee on 20 December 2026. Not open for claims. Nothing in it is merged. |
| **Effort** | **XL overall, divisible.** The foundations, screens, API work and clean-up are listed individually in [Annex B](annex-b-work-plan.md) and brought together in one integration PR. |
| **Contributor profile** | Frontend engineers (Svelte, the ADR 0043 primitives and the `--lq-*` tokens) for most items; a FastAPI contributor for the two api items; a design-minded reviewer for every item. |
| **Review** | The committee reviews the PRD, roadmap, mini-PRD and ADR changes together on the integration PR. Maintainers review the implementation and its checks on the same PR. |
| **Depends on / relates to** | [ADR 0045](../../../adr/0045-lq-ai-shell-redesign.md) (the shell redesign: colour, themes, type, shape, navigation; accepted), [ADR 0043](../../../adr/0043-lq-design-system-primitives.md) (design primitives), [ADR 0001](../../../adr/0001-openwebui-fork-pin.md) (Open WebUI branding), [ADR 0009](../../../adr/0009-web-lq-ai-shell-coexistence.md) (the shell boundary), [ADR 0035](../../../adr/0035-governed-orchestration-run-tree.md) (D8b, saved skill work), [ADR 0038](../../../adr/0038-governed-runs-in-chat.md) (New harness), [ADR 0044](../../../adr/0044-workspace-events-today-email.md) (Today); the [accessibility PR gate](../accessibility-pr-gate.md) mini-PRD. |

**Annexes** (in this folder):
[**A — The changes, as requirements**](annex-a-changes.md) (C1 to C54, each with its state on main) ·
[**B — Work plan**](annex-b-work-plan.md) (the items, where each starts on main, what each waits for) ·
[**C: Build findings**](annex-c-build-findings.md) (what building Stage 2 showed, and what is still open)

> **Status of the build.** Stage 2 has been built ahead of acceptance, on the assumption that this
> document is approved, so that it could be checked against the code. The committee's rulings of
> 13 December 2026 are built on the Stage 2 branches (D13-04). Nothing is merged. The builds
> found that several of the plan's premises were wrong and left decisions for the maintainer or the
> committee; [Annex C](annex-c-build-findings.md) records them, with what was and was not verified.
> Where this document said something the builds showed to be untrue, it is corrected. User
> acceptance testing of the Stage 2 build (160 cases, December 2026) is recorded in
> [docs/uat/wave2-interface-redesign](../../../uat/wave2-interface-redesign/README.md).

---

## What this is

A redesign of the LQ.AI shell, the part of `web/` under `/lq-ai`. It changes how LQ.AI looks and how
people move around it. It does not change what LQ.AI does.

The redesign was drawn as before-and-after mock-ups of 50 screens ("boards"), in light and dark,
during design rounds in October 2026. The rounds produced 54 numbered decisions (C1 to C54) and nine
questions for the committee (F1 to F9). The boards are design working files and are not published
in this repository. This document and its annexes restate everything a builder needs from them in
words. A board is referred to by its screen number and name, for example "#07 Matter page".

[ADR 0045](../../../adr/0045-lq-ai-shell-redesign.md) records the decisions that apply everywhere:
colour, themes, type, shape, and the shell's layout and navigation. It leaves "the screen-by-screen
changes" to this mini-PRD. This document is that part.

**Which source wins.** Where they differ: ADR 0045 first, then the decisions as restated in
[Annex A](annex-a-changes.md), then the boards. For example, the governance orange is ADR 0045's
`#A34A00`, not the value the boards were drawn with.

## Why it matters

1. **LQ.AI should feel like the AI workspaces lawyers already use.** Navigation sits in a sidebar
   and the work gets the width.
2. **Governance signals should stand out.** Orange is kept for the model tier, privileged matters and
   Trust & Privacy; red for errors only. The colour itself says "this is about governance".
3. **Transparency is a design rule.** A skill's page shows its own SKILL.md and folder. A knowledge
   base says "Keyword search only" when keyword search still works, instead of an alarming failure
   (C47, C51; [PRD §1.3](../../../PRD.md#13-transparency-as-a-founding-principle)).
4. **Lists people return to should be quick to scan:** searchable tables, a row of filters, actions
   next to what they act on.

## Scope

- **Stage 1 (delivered):** the shell. See [What is already on main](#what-is-already-on-main).
- **Stage 2 (this document's work plan):** every screen outside Labs, in light and dark. Chat,
  Home, matters and All chats, Customise (Skills, Knowledge, Playbooks, Saved prompts), Tabular,
  Learn and Trust, Admin, Account settings and sign-in. Plus the shared pieces those screens need
  and two api additions.
- **Stage 3 (not planned here):** Labs, and the items that wait on a committee ruling. Labs means
  the Labs page and the lab screens (#48 and the ten lab screens), per-lab switches and the admin's
  offer of a lab (F5, F6), and moving the Autonomous switch out of Account settings. ADR 0045 says
  Labs gets an ADR of its own; that ADR does not exist yet. The committee's rulings on F2, F4, F7,
  F8 and Q5 (13 December 2026) are not Stage 3: what they change is built now, on the Stage 2
  branches (D13-04). F4 and F8 change nothing
  ([Open questions](#open-questions-for-the-committee)).

**Out of scope:**

- **No new capability.** The redesign moves and restyles what exists. Anything new it implies is its
  own item with its own decision.
- **The Open WebUI shell at `/` is untouched** (ADR 0009).
- **The Word add-in** (`word-addin/`) is not covered.
- **The Today view** ([ADR 0044](../../../adr/0044-workspace-events-today-email.md)) is not built here.
- **Sample data.** The boards show extra chats, runs and notes so the lists look lived-in (C17, C39).
  None of it ships.

## What is already on main

On main at `2473577e8`. "Stage 1" is the shell work that ADR 0045 covers; the dark theme followed it.

| Delivered | Changes | PRs | Released |
|---|---|---|---|
| The left sidebar in place of the header and tab row: New, Home, Tabular, Labs, Customise; recent matters with their chats, then other chats; Learn, Trust & Privacy, Admin and Account settings at the foot; the notification bell; collapse on narrow screens | C5, C6, C7, C10, C11, C31 (in part) | #796, #805, #807, #815 | v0.9.2 |
| The 52 px page header and the 340 px right sidebar as shared components. Only an open chat publishes to them so far | C14, C19 (in part) | #806 | v0.9.2 |
| The colour tokens, the governance orange on tier and privilege, and a guard against literal colours | C3, C15, C26 (in part) | #797, #798, #799, #808, #809 | v0.9.2 |
| The system typeface and one type scale; Inter removed | C2 | #810, #811, #812, #813 | v0.9.2 |
| The five radii as tokens and pill buttons in the shell's own controls | C4 (in part) | #808 | v0.9.2 |
| Icons in place of emoji in the shell's navigation | C16 (in part) | #814 | v0.9.2 |
| The import boundary and route recognition | — | #794, #795 | v0.9.2 |
| The dark theme: dark values for every `--lq-*` token, the theme module, Light, Dark and Match system in Account settings › Appearance, a theme row at the foot of the sidebar, Match system as the default, the account preference `appearance_theme` (migration `0080`), the accessibility check asserting the rendered theme, and the #280 stopgap reverted | C1, C30 (the theme part) | #829, #830 | v0.9.2 ([release notes](../../../releases/v0.9.2.md)) |

What is **not** on main: everything inside the pages. Almost every page keeps its earlier content and
layout inside the new frame. [Annex A](annex-a-changes.md) gives each decision's state.

**Decided differences.** Main differs from the boards on purpose in these places. Stage 2 does not
"fix" them:

- The governance orange is `#A34A00`; info and warning are neutral with an icon, so a notice the
  boards draw with an orange dot is neutral (ADR 0045 §1).
- The Home greeting is 26 px and page titles are 20 px bold (ADR 0045 §4).
- The notification bell appears twice in the left sidebar and opens the list on the right
  (ADR 0045 §6).
- The attribution line keeps the full Open WebUI wording on main. The exception: the committee
  ruled on F2 on 13 December 2026, and its shorter line is built on the Stage 2 branches
  (ADR 0045 §6).
- The Labs row follows the Autonomous opt-in and opens the Autonomous section; the Admin row opens
  the audit log. Both are placeholders until Labs and the Admin overview exist.
- Sidebar lists are capped (5 matters, 3 chats each, 8 other chats), and a matter page opens with
  the left sidebar collapsed, so the message box has room (maintainer rulings during Stage 1).
- On the skills list, the Table, "Shadows built-in" and "Team" chips are neutral outlines
  (maintainer ruling during Stage 1).

## How the work is ordered

[Annex B](annex-b-work-plan.md) has the items. In short:

1. **Foundations** (S2-1 to S2-6), under ADR 0045, need no acceptance of this document: the page
   header and right-sidebar contract, every page using the page header, the list-pattern
   components, the remaining corners and emoji, the sidebar's leftovers, and the first clean-up.
2. **Screens**, after this document is accepted. The message box (P2.1a) goes first, because the
   chat and Home items build on it. Customise's shared page (P2.4a) opens the way for Skills,
   Knowledge, Playbooks and Saved prompts. Tabular, Learn and Trust, Admin, Account settings and
   sign-in are independent of the chat work and of each other.
3. **Api items** (A1, A2) can be built ahead and merge before the screen item that uses them.
4. **Last:** the second clean-up (P3.1).

Items should be short and merge one at a time, not as a long stack, because main moves.

## Acceptance and verification (every item)

- [ ] The PR says which decisions (C numbers) it delivers and which rows of
      [Annex A](annex-a-changes.md) it closes.
- [ ] **Both themes.** The [accessibility check](../accessibility-pr-gate.md) passes, with no
      finding in a dark variant that its light variant lacks, and no baseline entry added.
- [ ] **Tokens only.** No literal colours, and no raw radius where a token exists. The source guard
      (`web/src/lib/lq-ai/__tests__/token-guard.test.ts`) passes without growing its allowlist.
- [ ] **Built with the ADR 0043 primitives** (`web/src/lib/lq-ai/components/shared/`). A new shared
      pattern goes there too, with a render test.
- [ ] **Nothing reachable today becomes unreachable.** Each screen PR lists the controls it moves or
      removes, before and after.
- [ ] **Features with no board stay where main has them,** restyled only, unless a ruling places
      them ([Features with no board](#features-with-no-board)).
- [ ] **A flag that is not ruled keeps today's behaviour** ([Open questions](#open-questions-for-the-committee)).
- [ ] **Tests change with the UI in the same PR.** New components get Vitest render tests. The
      deterministic Cypress specs a PR touches are rewritten in it and run on a live stack before
      merge, because that track runs nightly, not on pull requests. Confirm the nightly baseline
      from the Actions history before relying on it.
- [ ] **Keyboard and screen-reader passes** on the screens the item changes, in both themes; focus is
      visible on every control (ADR 0045 §1). Axe does not check this.
- [ ] **Upstream untouched.** Nothing under `web/src/lib/components/**` changes (ADR 0009); the
      boundary test stays green.
- [ ] **No new dependency** without justification (CLAUDE.md).
- [ ] **Api items** follow CLAUDE.md: the OpenAPI sketch, `docs/db-schema.md`, a migration verified
      on a throwaway Postgres, and `IMPLEMENTED_ROUTES` and `EXPECTED_PATHS` if a route is added.
- [ ] **Documentation changes in the same PR:** user docs and Learn articles that describe a moved
      surface, HONEST-STATE where a capability's surface moves, and plain wording in place of
      milestone names on the pages the item touches.

## Open questions for the committee

**Until a question is ruled, Stage 2 keeps today's behaviour, restyled.** That is not a proposal; it
is the rule every builder follows. The proposals below are what the committee was asked to decide.
Where a proposal differs from the decision recorded in [Annex A](annex-a-changes.md), it says so.
**The committee ruled on F2, F4, F7, F8 and Q5 on 13 December 2026.** Each ruling is recorded under
its question.

**The nine flags from the design rounds, and where each stands:**

| Flag | Subject | State |
|---|---|---|
| F1 | The palette departs from ADR 0043 | Resolved by the committee (ADR 0045) |
| F2 | The Open WebUI attribution line | Ruled 13 December 2026: a shorter LQ.AI version line built on Open WebUI, with a link. Built as "LQ.AI v0.9.x · Built on Open WebUI", with the Open WebUI link kept |
| F3 | The system typeface | Resolved by the committee (ADR 0045) |
| F4 | The playbook "Not legal advice" notice | Ruled 13 December 2026: keep the notice (option a) |
| F5 | A switch per lab | Open; for the Labs ADR (Stage 3) |
| F6 | An admin's offer of each lab | Open; for the Labs ADR (Stage 3) |
| F7 | The Enhance button | Ruled 13 December 2026: Enhance moves into the + menu, with its review step (option c) |
| F8 | Saved skill work | Ruled 13 December 2026: keep the page and its button (option a) |
| F9 | Dark mode and the accessibility check | Resolved by the committee (ADR 0045); dark shipped in v0.9.2 |

This document adds one question of the same kind, Q5. The committee ruled on it on 13 December 2026:
remove the four older options (option b).

### F2 — The Open WebUI attribution line

- **The question.** Shorten the attribution at the foot of the left sidebar to
  "LQ.AI v<version> · Built on Open WebUI".
- **Today.** The sidebar foot and the pages outside the sidebar, sign-in among them, show the full
  wording of `DualBrandingFooter.svelte`: "LQ.AI — Open-Source Legal AI" and "Web shell powered by
  Open WebUI (forked at v0.11.0; see ADR 0001)". [ADR 0001](../../../adr/0001-openwebui-fork-pin.md)
  records Open WebUI's licence clause 4: above 50 end users, Open WebUI's branding must not be
  removed or replaced, so LQ.AI's identity is added alongside it.
- **What Stage 2 builds while open:** the full wording, restyled. The sidebar's version link (S2-5)
  goes next to it, not in place of it. The link is not built yet: the web does not know LQ.AI's
  version ([Annex C](annex-c-build-findings.md)).
- **Options.** (a) Keep the full wording. (b) Adopt the short line, on a recorded finding that it
  satisfies clause 4. (c) The short line plus a link to a page that carries the full wording and
  the licence.
- **Proposal:** (c). It keeps the foot short, and the full attribution stays one click away on every
  page. It goes beyond the boards' line (b) by adding the link. It needs a ruling under ADR 0001 that
  it satisfies clause 4; if the committee is not sure, (a).
- **Ruling (13 December 2026):** shorten the line, keeping the link on "Open WebUI". The finding
  that the line satisfies clause 4 is not recorded here; it is for the committee to record in
  ADR 0001.
- **Built** on the Stage 2 branches, not merged: the line reads "LQ.AI v0.9.x · Built on Open
  WebUI", where v0.9.x is the real release number, and "Open WebUI" keeps its link to Open WebUI's
  GitHub. No page with the full wording is added. The release workflow passes the release tag to the
  web image as the `LQ_AI_VERSION` build argument (`web/Dockerfile`, `web/vite.config.ts`,
  `web/src/lib/lq-ai/version.ts`); a build without a release number shows "LQ.AI · Built on Open
  WebUI". The number is plain text: a link to the release notes is not built.

### F4 — The playbook "Not legal advice" notice

- **The question.** Remove the notice from the playbook list, the generator and the result (C27).
- **Today.** `PlaybookDisclaimerBanner.svelte` shows it on all three pages. It follows "Decision F"
  of the playbook work, recorded in [the M3 implementation plan](../../../M3-IMPLEMENTATION-PLAN.md)
  and a session handoff. No ADR records it.
- **What Stage 2 builds while open:** the notice stays on all three pages, restyled as a neutral note
  (ADR 0045 §1).
- **Options.** (a) Keep it on all three pages. (b) Remove it, as C27 records. (c) Keep one short note
  on the result page only, where the output is read.
- **Proposal:** (c). It departs from C27, which removes the notice everywhere. The result page is
  where a reader could mistake output for advice; the list and the generator show no output.
- **Ruling (13 December 2026):** (a). The notice stays on the list, the generator and the result,
  because the repository is public and a playbook could be mistaken for advice rather than a market
  starting position. Decision F stands.

### F7 — The Enhance button

- **The question.** Remove the Enhance button from the message box on Home and in chat, and the
  "Try Enhance Prompt" step from the first-run checklist (C40).
- **Today.** [PRD §3.2](../../../PRD.md#32-enhance-prompt) describes Enhance Prompt as an optional
  pre-step: the prompt is rewritten and shown for review before it is sent. PRD §1.3 names its
  rewriter as visible work product. The button, its expansion panel and the checklist step are on
  main, and Account settings › Appearance has "Auto-enhance prompts on send".
- **What Stage 2 builds while open:** the button stays, inside the new message box (P2.1a), and the
  checklist keeps its fifth step (P2.2).
- **Options.**
  - (a) Keep the button.
  - (b) As C40 records: remove the button and the review step. Enhance Prompt stays only as a
    starter skill, attached from + or typed as `/enhance-prompt`, and applied to the message like
    any other skill.
  - (c) Remove the button but keep the pre-step. "Enhance prompt" becomes an entry in the + menu that
    rewrites the draft and shows it for review, as the button does today.
- **Proposal:** (c). It departs from C40 by keeping the review step. It clears the box, as the boards
  want, and keeps the rewrite visible before it is sent, as PRD §1.3 wants. Either (b) or (c) needs
  PRD §3.2 and HONEST-STATE amended.
- **Ruling (13 December 2026):** (c).
- **Built** on the Stage 2 branches, not merged: the sparkle button is gone from the chat's message
  box, and the last entry in its + menu is "Enhance prompt" ("Refine prompt" for a draft over 500
  words). It is disabled, with its reason shown, on an empty draft and while an answer streams, and
  it is left out beside New harness. Cmd/Ctrl+E still opens the same review panel. Home keeps its
  "Enhance Prompt" tool, and the checklist step now reads "Try Enhance prompt from the + menu".
  PRD §3.2 and HONEST-STATE are amended.

### F8 — Saved skill work

- **The question.** Cut the Saved skill work page and its "Saved work" button from Customise (C43).
- **Today.** [ADR 0035](../../../adr/0035-governed-orchestration-run-tree.md) D8b covers optional
  persistent skill workspaces, which are off by default. It requires that owners can inspect, export
  and reset what skills save, even when execution is off.
  [`docs/deploy/skill-capabilities.md`](../../../deploy/skill-capabilities.md) names
  `/lq-ai/skills/workspaces` as the place for inspection and reset.
- **What Stage 2 builds while open:** the page and its button stay, restyled.
- **Options.** (a) Keep the page and the button. (b) As C43 records: cut the page, and move
  inspection, export and reset to another home, such as the skill's own page. (c) Keep the page,
  drop the button from the Skills list, and link to the page from Account settings › Account, next
  to "Export my data".
- **Proposal:** (c). It departs from C43 by keeping the page. Any answer must keep a home for
  inspection, export and reset, as D8b requires. (c) keeps that home where the deploy guide points,
  out of the everyday list. (b) would need the deploy guide updated and the new home built first.
- **Ruling (13 December 2026):** (a). The page and its "Saved work" button stay as they are.

### Q5 — The four older Appearance options (new in this draft)

- **The question.** C30 makes Appearance the theme only. That removes four options: Featured tools,
  Workspace layout, Trust pills and Provenance pills. The boards do not mention two newer ones,
  "Auto-enhance prompts on send" and "Skill capture button".
- **Today.** [PRD §3.2.1](../../../PRD.md#321-user-personalization-preferences-m1) specifies the four
  older options as per-user preferences that "the operator cannot suppress", stored as columns on
  `users`. Removing their controls changes a PRD capability, the same kind of change as F7, and no
  flag covers it. A search of the LQ.AI web code finds only Featured tools read outside the
  preference store and the settings page (it changes Home's tools). Workspace layout, Trust pills and
  Provenance pills are saved but no LQ.AI component reads them.
- **What Stage 2 builds while open:** the theme choice first, then all six options under it,
  restyled (P2.11).
- **Options.** (a) Keep all six. (b) As C30 records: remove the four older ones, keep the stored
  values, and amend PRD §3.2.1. (c) Keep the six under a "More" heading below the theme.
- **Proposal:** (c) now, and (b) for each older option once it is confirmed that it changes nothing
  on screen. That may already be true of three of them; it should be checked, and the PRD amended,
  before their controls go.
- **Ruling (13 December 2026):** (b), for the four older options.
- **Built** on the Stage 2 branches, not merged: the four older options and the page's intro
  paragraph are removed from Appearance. The two newer options, "Auto-enhance prompts on send" and
  "Skill capture button", stay. The stored values are kept but no longer read, and
  `SettingsToggleGroup` is deleted. Home always draws the board's pills (C23). PRD §3.2.1 is
  amended.

## Features with no board

These are on main and no board shows them; most arrived after the boards were drawn. **The proposal
for each is the same: it stays reachable where main has it today, restyled only, until a board or a
ruling places it.** The last column lists ideas a later board could take up. They are not proposed
here. The list is not exhaustive: a screen item that meets another unboarded control follows the
same rule and names it in its PR. Examples are the playbook result's Severity and Outcome filters
and Trust's "external turns" pills.

| On main today | Where | Item that meets it | Ideas for a later board (not proposed) |
|---|---|---|---|
| The New harness run panel in the chat composer | `ChatPanel.svelte`, `RunModePanel` | P2.1a | Choose New harness through the model button; run settings in the right sidebar |
| "Attach knowledge base" and "Toggle receipts" in the composer, and the receipts drawer | `ChatPanel.svelte` | P2.1a, P2.1b | Attach knowledge base in the + menu; receipts as a section of the chat's right sidebar |
| The "Context proposals" banner on a matter page | `matters/[id]/+page.svelte` | P2.3 | A neutral note above the matter page's message box |
| Table skills: the Prose / Table choice and column editor in the skill wizard, "Use in Tabular Review" and the Columns list on a skill's page, catalog browsing on the Skills list | `SkillWizard.svelte`, `skills/[id]/+page.svelte`, `skills/+page.svelte` | P2.4b | "Use in Tabular Review" in the skill page's ⋯ menu; Columns in its right sidebar |
| The skill editor page | `skills/[id]/edit/+page.svelte` | P2.4b, S2-2 | — (it takes the page header; its form is unchanged) |
| Saved reports and memos (the bulk-operations pages), bulk operations on a result, the ensemble halt notice | `tabular/bulk-ops/`, `tabular/[id]/+page.svelte`, `TabularEnsembleHaltNotice.svelte` | P2.7 | The bulk-operations pages on the list pattern; the halt notice in the result's status row |
| Admin › Matter access and Admin › Community skills | `admin/matters/`, `admin/community-skills/` | P2.10 | — (as two more areas in Admin's navigation, each with a status line on the overview, which keeps them reachable) |
| The audit log's Provider and Details columns and "Until" filter; Provider keys' "Revoke"; Developer support's Role management and Skill reference policy cards | `admin/audit-log/`, `admin/provider-keys/`, `admin/developer/` | P2.10 | — |
| "Auto-enhance prompts on send" and "Skill capture button" in Appearance | `settings/appearance/+page.svelte` | P2.11 | They stay in Appearance (Q5 removed only the four older options) |
| The full session receipt page | `autonomous/sessions/[id]/+page.svelte` | Stage 3 | — |
| The first-run hint with a Copy button on sign-in | `login/+page.svelte` | P2.12 | — |
| A "Recent chats" card on Home | `RecentActivity.svelte` | P2.2 | Drop it, since the sidebar lists recent chats |

**Customise has room for more tabs.** The Customise tab row (P2.4a) is built so another tab can be
added later by separate work, without changing this document.

## References

- [ADR 0045 — The LQ.AI shell redesign](../../../adr/0045-lq-ai-shell-redesign.md)
- [ADR 0043 — LQ design-system primitives](../../../adr/0043-lq-design-system-primitives.md)
- [PRD §1.3](../../../PRD.md#13-transparency-as-a-founding-principle), [§3.2](../../../PRD.md#32-enhance-prompt), [§3.2.1](../../../PRD.md#321-user-personalization-preferences-m1)
- [HONEST-STATE](../../../HONEST-STATE.md)
- [v0.9.2 release notes](../../../releases/v0.9.2.md)
- [Mini-PRD: accessibility PR gate](../accessibility-pr-gate.md)
- [GOVERNANCE.md](../../../../GOVERNANCE.md), "How decisions are made"

## Definition of "merged"

Stage 2 is merged when every item in [Annex B](annex-b-work-plan.md) has merged under its own
acceptance checks and the list above, and every screen outside Labs matches its decisions in
[Annex A](annex-a-changes.md) in light and dark, except where a row waits on a ruling. The committee
accepted this document on 13 December 2026, to be confirmed on 20 December 2026. It does not claim
that any of the screen items is merged. They were built ahead of acceptance and are held off main
([Annex C](annex-c-build-findings.md)).
