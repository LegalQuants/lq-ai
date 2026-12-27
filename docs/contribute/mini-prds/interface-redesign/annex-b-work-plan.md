# Annex B — Work plan

Part of the [interface redesign mini-PRD](README.md). **Accepted by the committee on 13 December
2026,** to be confirmed on 20 December 2026. The foundation items (S2-1 to S2-6) are covered by
[ADR 0045](../../../adr/0045-lq-ai-shell-redesign.md). The screen items (P2.x) and the second clean-up
waited for this document to be accepted.
Every item has since been built ahead of acceptance and held off main; each
item's **Status** line says where it stands, and [Annex C](annex-c-build-findings.md) records what the
builds found.

Each item is one PR unless it says otherwise. It names the decisions it delivers
([Annex A](annex-a-changes.md)), where it starts on main, what it waits for, and a rough size:
**S** about a day, **M** a few days, **L** a week or more. Every item also meets the
[acceptance list](README.md#acceptance-and-verification-every-item).

**Where an item starts.** Files and lines are on main at `2473577e8`. Paths under `web/src/` are
written from there: `lib/lq-ai/…` and `routes/lq-ai/…`. Line numbers drift; treat them as a place to
start reading, and re-check them when the item starts.

**Routes stay where they are.** URLs, links and tests keep working: Customise's tabs are the existing
`/lq-ai/skills`, `/knowledge`, `/playbooks` and `/saved-prompts` routes under a shared layout. One
route is new in Stage 2: the Admin overview at `/lq-ai/admin`, which has no index page today.

## Summary

| Item | Delivers | Waits for | Size |
|---|---|---|---|
| **S2-1** Page-header and right-sidebar contract | C14, C19 (the mechanism) | — | S–M |
| **S2-2** Every page uses the page header | C14, C48 (titles) | S2-1 | M |
| **S2-3** List-pattern components | C24, C29, C41, C42, C52 (components only) | — | M |
| **S2-4b** Corners and emoji | C4, C16 | — | M |
| **S2-5** Left-sidebar leftovers | C7, C10, C31, the version link | — | S |
| **S2-6** Clean-up, part 1 | C5 (clean-up) | — | S |
| **P2.1a** The message box | C12, C13 (the button), C40 in part; F7 ruled: Enhance in the + menu | acceptance; S2-1 | L |
| **P2.1b** Chat details and the chat header | C9, C13 (the sidebar), C18 | P2.1a | L |
| **P2.2** Home | C20, C23, C25 | P2.1a | M |
| **P2.3** Matter page, All matters, All chats | C22, C24, C41, C42 | P2.1a, S2-3, A1 | L |
| **P2.4a** Customise as one page | C8, C21 | acceptance; S2-1 | S–M |
| **P2.4b** Skills | C44, C45, C46, C47; F8 ruled: Saved work kept | P2.4a, S2-3 | L |
| **P2.5** Knowledge | C45, C49, C50, C51 | P2.4a, S2-3, A2 | M |
| **P2.6** Playbooks and Saved prompts | C26 (result), C28, C45, C48; F4 ruled: the notice stays | P2.4a, S2-3 | M |
| **P2.7** Tabular | C19, C48, C52 | acceptance; S2-1, S2-3 | M |
| **P2.9** Learn and Trust | C19, C31 (page) | acceptance; S2-1 | S |
| **P2.10** Admin | C19, C26 (models), C54 | acceptance; S2-1, S2-3 | M–L |
| **P2.11** Account settings | C30; Q5 ruled: the four older options removed | acceptance | S |
| **P2.12** Sign in | C32; F2 ruled: the shorter attribution line | acceptance | S |
| **A1** Chat and matter list filters | C42 (api) | — | M |
| **A2** Knowledge base "last used" and "used in" | C49 (api) | — | S–M |
| **P3.1** Clean-up, part 2 | wording, what the screens leave unused | all of the above | S–M |

"Acceptance" means this document is accepted by the committee.

**Already done** (listed so the ids stay traceable): the shell items P1.1 to P1.5 of an earlier draft
of this plan were delivered as Stage 1 (#794 to #799, #805 to #815). The dark theme items were
delivered by #829 and #830: S2-4a (colour leftovers), A5 (the theme preference), P1.2a (dark values
and the theme module), P1.2a-s (a review of the screens in dark, which did not cover every route and dialog) and P1.2b (the theme choice). Both
sets are in v0.9.2. Some comments in `lib/lq-ai/nav.ts` still cite P1.3, P2.8 and
P2.10 by these ids.

**Not in Stage 2:** P2.8 (Labs), A3 (per-lab switches) and A4 (the admin's offer of labs). They wait
for the Labs ADR and flags F5 and F6.

---

## Foundations

### S2-1 Page-header and right-sidebar contract

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** the mechanism for C14 and C19 on every page. Today a page can publish a title and one
  right-sidebar component, and only chat does. Extend it so any page can publish a breadcrumb,
  header actions and a selected item.
- **Starts from:** `lib/lq-ai/rightSidebar.ts` (`PageHeaderContent` holds only a title, lines 28–30;
  `publishShellContext`, line 125); `lib/lq-ai/components/PageHeader.svelte` (renders only when a
  title is published, lines 45–62); `lib/lq-ai/components/RightSidebar.svelte`. The only publisher is
  `lib/lq-ai/components/ChatPanel.svelte:1520`.
- **Api:** none.
- **Acceptance:** chat keeps working unchanged; a breadcrumb's links and the header's actions are
  reachable by keyboard; render tests for each new slot.

### S2-2 Every page uses the page header

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C14 everywhere. Each page's in-page title moves into the header, with a breadcrumb
  where Annex A gives one. Page actions move with their area item, not here.
- **Starts from:** each `routes/lq-ai/**/+page.svelte` that draws its own title, for example
  `routes/lq-ai/matters/+page.svelte:37` ("Matters"), `routes/lq-ai/knowledge/+page.svelte` and
  `routes/lq-ai/admin/+layout.svelte`. Sign-in and change-password sit outside the sidebar shell and
  keep their own titles.
- **Waits for:** S2-1.
- **Acceptance:** one visible page title per page; the page's accessible name is unchanged or better.

### S2-3 List-pattern components

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** the shared pieces for C24, C29, C41, C42 and C52: a table with a shaded, sentence-case
  header; a search row with the main action at its end; a filter row of dropdowns, with Status
  (Active / Archived) as a filter; a ⋯ menu whose Delete and Archive confirm in the app; a one-line
  pill cell with "+N"; a footer count. Components and render tests only; no list adopts them here.
- **Starts from:** `lib/lq-ai/components/shared/` (`LqPill`, `LqButton`, `LqHoverCard` exist; there
  is no table, menu or filter primitive).
- **Api:** none.
- **Acceptance:** render tests for each piece in both themes; the ⋯ menu and the "+N" list work by
  keyboard and are announced to screen readers.

### S2-4b Corners and emoji

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** the rest of C4 and C16. Older fixed corners (194 `border-radius` values in px or rem in
  58 files, and 79 Tailwind `rounded` classes, under `lib/lq-ai` and `routes/lq-ai`) become the five
  radius tokens; the remaining emoji in seven files become Tabler icons. A guard rule for raw radii.
- **Starts from:** `lib/lq-ai/styles/practice.css:81–86` (the radius tokens);
  `lib/lq-ai/__tests__/token-guard.test.ts`; the emoji in `ChatPanel.svelte`, `MessageBubble.svelte`,
  `RefusalMessageBubble.svelte`, `EnhancedDiffModal.svelte`, `EnhancePromptExpansion.svelte`,
  `MessageOverflowMenu.svelte` (all in `lib/lq-ai/components/`) and `routes/lq-ai/knowledge/+page.svelte`.
- **Acceptance:** the guard fails on a new raw radius; no visible change other than corners and icons.

### S2-5 Left-sidebar leftovers

- **Status:** Partly built on a local branch, reviewed, not merged. The version link is not built.
  The line after the F2 ruling (13 December 2026), with the release number, is built on this item's
  branch.
  See [Annex C](annex-c-build-findings.md).
- **Delivers:** the account row with initials and name above "Account settings" (C7); "All matters" and
  "All chats" as small links beside their labels (C10); empty-list wording ("No matters yet. Keep a
  deal's files, knowledge and chats together in one." with "New matter", and "No chats yet."); a
  version link to the release notes beside the attribution; a server icon for Admin (C31).
- **Starts from:** `lib/lq-ai/components/ShellSidebar.svelte` (the loading lines at 444 and 490; the
  icon map at 140–151, where Admin is `IconShieldCheck`; the foot list at 620); `lib/lq-ai/nav.ts`
  (rows at 105–150); `lib/lq-ai/components/DualBrandingFooter.svelte`.
- **Waits for:** nothing. The attribution follows the F2 ruling (13 December 2026), built as
  "LQ.AI v0.9.x · Built on Open WebUI", with the Open WebUI link kept. The release workflow passes the release tag to
  the web image as the `LQ_AI_VERSION` build argument (`web/Dockerfile`, `web/vite.config.ts`,
  `web/src/lib/lq-ai/version.ts`); a build without a release number shows "LQ.AI · Built on Open
  WebUI". The number is plain text, not a link to the release notes.
- **Acceptance:** collapsed and narrow states still work; the sidebar tests updated.

### S2-6 Clean-up, part 1

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C5's clean-up. Delete `TopTabBar.svelte` and its tests and `ComingSoonModal.svelte`
  and its test; move what `nav.ts` and the sidebar still need (the `User` type and visibility rules)
  out of `tabs.ts`.
- **Starts from:** `lib/lq-ai/components/TopTabBar.svelte` (referenced only from
  `lib/lq-ai/__tests__/TopTabBar.test.ts` and `shellCutover.test.ts`);
  `lib/lq-ai/components/ComingSoonModal.svelte`; `lib/lq-ai/tabs.ts` (imported by `nav.ts`,
  `ShellSidebar.svelte` and several tests).
- **Acceptance:** nothing visible changes; `check:lq-ai` and the unit tests pass.

## Screens

Each screen item starts by comparing its decisions in [Annex A](annex-a-changes.md) with main in both
themes, and lists the controls it moves or removes, before and after.

### P2.1a The message box

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C12 one rounded message box with a + button for files, skills and saved prompts, the
  model button (C13) and a round send button. First of the screens, because Home and the matter page
  reuse it.
- **Starts from:** `lib/lq-ai/components/ChatPanel.svelte` (2,158 lines; the composer runs from the
  model picker at line 1782 to the footer at 2020: "Keep skills on" at 1805, `RunModePanel` at 1829,
  `SkillPicker` at 1858, `SavedPromptsPanel` at 1874, the textarea at 1897, "Attach knowledge base"
  at 1931, "Toggle receipts" at 1960, `EnhancePromptExpansion` at 2008, `AmbientFooter` at 2020).
- **Waits for:** acceptance; S2-1.
- **F7 ruled (13 December 2026):** the button goes. Enhance is the + menu's last entry, "Enhance
  prompt" ("Refine prompt" for a draft over 500 words), with the same review panel; Cmd/Ctrl+E still
  opens it. Built on this item's branch. The New harness run panel,
  "Attach knowledge base" and receipts have no board; they stay reachable as the
  [README proposes](README.md#features-with-no-board).
- **Acceptance:** everything the composer can do today stays reachable (files, skills, saved prompts,
  slash commands, model choice, New harness, knowledge bases, receipts, Enhance).

### P2.1b Chat details and the chat header

- **Status:** Partly built on a local branch, reviewed, not merged. Moving a chat is not built; the
  chat list column went with P2.3. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C9 the full right sidebar (Matter, Files, Knowledge, Skills, "Model and data"); C13's
  sidebar half; C18 "matter / title" with rename and move. The in-page chat list column and the
  second header go.
- **Starts from:** `ChatPanel.svelte` (publishing at 1520; `ChatSidebar` at 1696; the second header
  with "In project" around 1715–1742); `lib/lq-ai/components/ChatDetailsPanel.svelte`;
  `lib/lq-ai/components/ChatSidebar.svelte`.
- **Waits for:** P2.1a.
- **Acceptance:** archived chats and matter grouping stay reachable (from All chats, P2.3, or the
  sidebar) before the chat list column goes.

### P2.2 Home

- **Status:** Partly built on a local branch, reviewed, not merged. See
  [Annex C](annex-c-build-findings.md).
- **Delivers:** C20, C23, C25: the message box, the one data line, tool pills, recent matters as
  cards, the dismissible first-run card.
- **Starts from:** `routes/lq-ai/+page.svelte:13–19` and the five components it mounts
  (`GuidedDashboardWelcome`, `GuidedDashboardTrustPanel`, `FeaturedToolsRow`,
  `GettingStartedChecklist`, `RecentActivity`).
- **Waits for:** P2.1a.
- **Built after the F7 and Q5 rulings (13 December 2026):** the checklist step is kept and reads "Try
  Enhance prompt from the + menu"; Home always draws the board's pills.
- **Acceptance:** the card's dismissal is remembered.

### P2.3 Matter page, All matters, All chats

- **Status:** Partly built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C22 the matter page as one column with a message box at the top; C24, C41, C42 All
  matters as a table; a real All chats page.
- **Starts from:** `routes/lq-ai/matters/[id]/+page.svelte` (the Context proposals banner at
  105–178); `lib/lq-ai/components/MatterRail*.svelte`; `routes/lq-ai/matters/+page.svelte` (title
  and actions at 36–46, cards at 69); `routes/lq-ai/chats/+page.svelte` (a thin wrapper around
  `ChatPanel`, line 97).
- **Waits for:** P2.1a, S2-3, A1.
- **Open:** where All chats lives. Today the sidebar's "All chats" goes to `/lq-ai/chats?view=all`,
  which opens the chat screen with its grouped list column. The default here adds no route: the list
  page renders at that same address, and an open chat keeps `/lq-ai/chats?id=…`. A separate route
  would need its own decision. Q5 does not block this item, because Workspace layout is not read by
  the matter page today.
- **Acceptance:** matter access rules unchanged; privilege and minimum tier stay editable, inside
  Edit details; the Context proposals banner stays on the matter page.

### P2.4a Customise as one page

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C8, C21: a shared layout with the pill tab row over the four existing routes; the
  sidebar's Customise becomes one row. The tab row is built so a further tab can be added later by
  separate work.
- **Starts from:** `lib/lq-ai/nav.ts:62–67` (the four children) and `:95–101` (the Customise group);
  there is no `+layout.svelte` under `routes/lq-ai/skills`, `knowledge`, `playbooks` or
  `saved-prompts` today.
- **Waits for:** acceptance; S2-1.
- **Acceptance:** each route still loads directly; the sidebar marks Customise as current on all four.

### P2.4b Skills

- **Status:** Partly built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C46 one filtered list; C44 the selected skill on the right; C47 the skill page as its
  SKILL.md with a folder tree; C45.
- **Starts from:** `routes/lq-ai/skills/+page.svelte` (561 lines; "Saved work" at 184);
  `routes/lq-ai/skills/[id]/+page.svelte`; `routes/lq-ai/skills/[id]/edit/+page.svelte`;
  `lib/lq-ai/components/SkillWizard.svelte`, `SkillSourceView.svelte`, `SkillDetailTabs.svelte`.
- **Waits for:** P2.4a, S2-3.
- **F8 ruled: kept.** Table skills and catalog browsing have no board.
- **Api:** possibly a "Used in" field and confirmation that the contents endpoint serves every file in
  the skill's folder; to be confirmed when the item starts.
- **Acceptance:** Try it, Fork as my own and Edit behave as today. The SKILL.md view escapes what the
  author wrote and runs nothing.

### P2.5 Knowledge

- **Status:** Partly built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C49 the table with Used in and Last used; C50 "Add documents" and drop anywhere; C51
  "Keyword search only"; C45.
- **Starts from:** `routes/lq-ai/knowledge/+page.svelte` (567 lines) and
  `routes/lq-ai/knowledge/[id]/+page.svelte` (734 lines).
- **Waits for:** P2.4a, S2-3, A2.
- **Acceptance:** C51's wording shows only when keyword search really works for those files, that is,
  when they are ready but not embedded.

### P2.6 Playbooks and Saved prompts

- **Status:** Partly built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C28 severity as bars and the selected position on the right; C26 on the result (no
  red for Critical or Missing); C45; C48; the lists on the pattern.
- **Starts from:** `routes/lq-ai/playbooks/+page.svelte` (the notice at 66);
  `routes/lq-ai/playbooks/easy/+page.svelte` (the notice at 324);
  `routes/lq-ai/playbook-executions/[id]/+page.svelte` (the notice at 112);
  `routes/lq-ai/saved-prompts/+page.svelte`; `lib/lq-ai/components/SavedPromptsPanel.svelte`;
  `lib/lq-ai/components/PlaybookDisclaimerBanner.svelte`.
- **Waits for:** P2.4a, S2-3.
- **F4 ruled:** the notice stays. The document's name on the result may need an api field.

### P2.7 Tabular

- **Status:** Partly built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C19 the selected cell on the right with its question and passage; C48 one status row
  with Run again and Export; C52.
- **Starts from:** `routes/lq-ai/tabular/+page.svelte` ("Saved reports and memos" link at 72);
  `routes/lq-ai/tabular/[id]/+page.svelte` (888 lines; the export and re-run buttons around 321–348,
  Bulk operations at 422, the cell modal at 581); `lib/lq-ai/components/TabularCitationModal.svelte`;
  `lib/lq-ai/components/TabularGrid.svelte`; `routes/lq-ai/tabular/bulk-ops/`.
- **Waits for:** acceptance; S2-1, S2-3.
- **Acceptance:** cost, the ensemble halt notice and bulk operations keep their content and stay
  reachable.

### P2.9 Learn and Trust

- **Status:** Partly built on a local branch, reviewed, not merged. See
  [Annex C](annex-c-build-findings.md).
- **Delivers:** C19 "On this page" on the right; sentence-case titles in the page header; plain
  wording; Trust's artefacts as pills.
- **Starts from:** `routes/lq-ai/learn/` (`+page.svelte`, `use`, `build`, `how`, `compare`);
  `routes/lq-ai/trust/+page.svelte`; `lib/lq-ai/components/TrustArtifactsCard.svelte`.
- **Waits for:** acceptance; S2-1.
- **Acceptance:** the "How it works" playgrounds keep working; article text changes only where it
  describes the old tabs or uses milestone names.

### P2.10 Admin

- **Status:** Partly built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C54 the overview at `/lq-ai/admin` and Admin's own navigation in place of the left
  sidebar; C19 a selected audit entry on the right; C26 a keyless alias in red.
- **Starts from:** `routes/lq-ai/admin/+layout.svelte` (the tab row at 6–35, nine areas, Matter access
  first) and the nine area pages under `routes/lq-ai/admin/`; `lib/lq-ai/nav.ts:136–141` (the Admin
  row, which opens the audit log as a placeholder).
- **Waits for:** acceptance; S2-1, S2-3.
- **Open:** Matter access and Community skills have no board; the README proposes they join the
  navigation and the overview. Admin › Labs is Stage 3.
- **Acceptance:** admin-only as today; each status line says something true and checkable; no status
  line for an area that cannot report one.

### P2.11 Account settings

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C30's layout: a pill tab row in place of the vertical navigation; the theme choice
  first in Appearance.
- **Starts from:** `routes/lq-ai/settings/+layout.svelte` (tabs at 7–9);
  `routes/lq-ai/settings/appearance/+page.svelte` (`ThemeChoiceCards` at 50; the four older options at
  53–130; "Auto-enhance prompts on send" and "Skill capture button" from 134).
- **Waits for:** acceptance.
- **Q5 ruled (13 December 2026):** the four older options and the intro paragraph are removed, and
  the two newer options stay below the theme. The stored values are kept but no longer read, and
  `SettingsToggleGroup` is deleted. Built on this item's branch. The Autonomous tab stays until
  Stage 3.

### P2.12 Sign in

- **Status:** Partly built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- **Delivers:** C32: the wordmark, the wording, the pill button on change-password.
- **Starts from:** `routes/lq-ai/login/+page.svelte` (the "LQ" tile at 85–90, the title and subtitle at
  92–93); `routes/lq-ai/change-password/+page.svelte`;
  `lib/lq-ai/components/ChangePasswordCard.svelte`.
- **Waits for:** acceptance.
- **F2 ruled:** sign-in shows the shorter attribution line, as S2-5 builds it. The first-run hint
  with its Copy button stays.

## The api items

Each follows CLAUDE.md for api changes: the OpenAPI sketch, unit and integration tests,
`IMPLEMENTED_ROUTES` and `EXPECTED_PATHS` in the api tests if a route is added, `docs/db-schema.md` for
any column, and both `ruff format` and `ruff check`.

### A1 Chat and matter list filters (C42)

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- All chats: **Updated** (a date range) and **Skill** (chats that used a skill). Today the list filters
  by matter and archived (`api/app/api/chats.py`, `list_chats`, line 920).
- All matters: **Access**, **Privileged** and **Updated**. Today it filters by archived and sandbox
  (`api/app/api/projects.py`, `list_projects`, line 481).
- **Acceptance:** filters respect matter access; a chat's Skill filter matches the skills recorded on
  its messages, not the ones merely available.

### A2 Knowledge base "last used" and "used in" (C49)

- **Status:** Built on a local branch, reviewed, not merged. See [Annex C](annex-c-build-findings.md).
- A new field on knowledge bases, set whenever retrieval searches the knowledge base, and returned by
  the list endpoint. Nothing records it today. Also the knowledge base's matter links ("used in") on
  the list response, which today carries one `project_id`.
- **Starts from:** `api/app/schemas/knowledge.py` (`KnowledgeBaseResponse`, line 126);
  `api/app/models/knowledge.py`; `api/app/models/project_knowledge_base.py`.
- **Acceptance:** one migration, numbered after main's head at the time (today `0080`); written without
  slowing retrieval (for example, at most once a minute per knowledge base); verified on a throwaway
  Postgres, never a live database.

## P3.1 Clean-up, part 2

- **Status:** Built on a local branch, not merged. Six install-guide screenshots are still to retake.
  See [Annex C](annex-c-build-findings.md).
- Remove what the screen items leave unused. `DualBrandingFooter.svelte` stays: the F2 ruling's
  shorter line is built in it.
- Update the remaining docs and Learn text that describe the tab row, and mark
  `docs/superpowers/specs/2026-05-10-m1-frontend-design.md` as superseded for navigation, as ADR 0045
  says.
