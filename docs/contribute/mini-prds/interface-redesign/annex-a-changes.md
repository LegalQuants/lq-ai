# Annex A — The changes, as requirements

Part of the [interface redesign mini-PRD](README.md). **Accepted by the committee on 13 December 2026,**
to be confirmed on 20 December 2026.

These are decisions C1 to C54 from the October 2026 design rounds, restated as requirements for
whoever builds them. The numbers are stable, so a reviewer's note on "C41" and a PR that delivers C41
point at the same thing. Where a decision depends on an open committee question, it says so, and
until the question is ruled, today's behaviour stays ([README](README.md#open-questions-for-the-committee)).

Where this annex and [ADR 0045](../../../adr/0045-lq-ai-shell-redesign.md) differ, the ADR wins.

**State on main** (at `2473577e8`), for each decision:

- **Delivered** — on main as described.
- **Partly delivered** — on main in part; the rest is in the item named.
- **Stage 2 (item)** — not on main; built by the [Annex B](annex-b-work-plan.md) item named.
- **Stage 3** — Labs or its switches; not planned here.
- **Waits on F*n*** — an open committee question. Today's behaviour stays until it is ruled.
- **Mockup only** — sample data on the boards. Nothing ships.

Each decision also says what it needs beyond the web app: **web only**, or **api** (a new filter,
field or endpoint, with its docs).

---

## 1. The shell (every screen)

### Look

- **C1 Two themes.** Light keeps the white look. Dark is all black. People choose Light, Dark or
  Match system (C30). *Web and api.* **Delivered** (#829, #830; ADR 0045 §2).
- **C2 System typeface.** `-apple-system, "SF Pro Text", "Segoe UI", sans-serif`; no web font is
  shipped. *Web only.* **Delivered** (ADR 0045 §4).
- **C3 Accents by opposites.** Black on white in Light, white on black in Dark. Orange is the second
  accent, for governance only, with the values in ADR 0045 §1. *Web only.* **Delivered.**
- **C4 Round buttons.** Every button is a full pill or a circle; corners follow the five radii
  (ADR 0045 §5). *Web only.* **Partly delivered:** the radii are tokens, but older fixed corners
  remain in 58 files and some buttons are still square-cornered. Rest in S2-4b.
- **C15 Orange marks governance signals only:** the model tier, privileged matters and Trust &
  Privacy. *Web only.* **Delivered** (#809).
- **C16 Line icons replace the emoji** in the LQ.AI shell. *Web only.* **Delivered** (#814): the
  emoji the shell rendered are gone; the ones left are in code comments
  ([Annex C](annex-c-build-findings.md)). A guard against new ones is in S2-4b.
- **C26 Red is for errors only:** failures and destructive confirmations. *Web only.* **Partly
  delivered:** red marks errors on main, with one known exception: the playbook result draws Critical
  severity and Missing outcomes in red (P2.6). C26 on Models is in P2.10.
- **C52 Table header rows are shaded** with the muted surface tone (`--lq-surface-muted`), in sentence
  case, on every table and list with column headings. *Web only.* **Partly delivered:** the audit log
  and the alias table have it; other tables shade with a lighter tone or not at all, and use
  uppercase headings. Shared table in S2-3; each list in its area item.

### Layout

- **C5 No app header.** The logo bar and the tab row are gone; the left sidebar carries navigation.
  *Web only.* **Delivered**, with clean-up left: `TopTabBar.svelte` (used only by tests),
  `ComingSoonModal.svelte` and parts of `tabs.ts` remain (S2-6).
- **C6 Three columns:** navigation on the left, the work in the middle, details on the right.
  *Web only.* **Delivered.**
- **C14 A page's header covers its own column only** and carries the page's title or a breadcrumb.
  *Web only.* **Partly delivered:** the header exists, but only an open chat publishes a title to it.
  S2-1 and S2-2.
- **C19 The right sidebar is contextual.** It shows details of whatever is open or selected (the
  current chat, a selected skill, a tabular cell, an audit entry, an article's contents). It can be
  closed, and it is absent on pages with nothing to show. *Web only.* **Partly delivered:** the
  sidebar exists, but only chat puts anything in it. S2-1, then each area item.

### Left sidebar

- **C7 Navigation order:** New; Home, Tabular, Labs, Customise; recent matters with their chats; then
  other chats. At the foot: Learn, Trust & Privacy, Admin, and the account (the person's name,
  "Account settings", and the theme toggle). *Web only.* **Partly delivered:** the order and the
  theme toggle are on main. The account row is a plain "Account settings" row with no name or
  initials (S2-5).
- **C10 Matters and chats in the sidebar,** with "All matters" and "All chats" as small links at the
  right of the "Matters" and "Chats" labels. *Web only.* **Partly delivered:** the lists are on main;
  "All matters" and "All chats" are full rows under the lists, and empty lists say nothing (S2-5).
- **C11 "New" at the top;** no global search row. *Web only.* **Delivered.**
- **C31 Trust & Privacy has a row at the foot,** between Learn and Admin. Admin's icon becomes a
  server so the two do not share a shield. *Web only.* **Partly delivered:** the Trust & Privacy row
  is on main; Admin still uses a shield icon (S2-5).
- **The attribution line** at the foot. **Ruled (F2, 13 December 2026):** a shorter LQ.AI version
  line, built as "LQ.AI v0.9.x · Built on Open WebUI", with the Open WebUI link kept (ADR 0045 §6). Built on the Stage 2 branches
  (S2-5), not merged. The version is plain text; the version link to the release notes is not built
  (S2-5).

### Patterns used across screens

- **C24 Full lists are searchable tables** with columns and filters. *Web only* (see C42 for the
  api). **Stage 2** (S2-3 builds the pieces; P2.3, P2.4b, P2.5, P2.6, P2.7 and P2.10 use them).
- **C29 Delete and Archive live in the ⋯ menu,** each with a confirmation step in the app, not the
  browser's own dialog. *Web only.* **Stage 2** (S2-3; then each area item).
- **C41 A Contents cell is one line of pills,** one per kind in a fixed order, counts only, kinds with
  none left out, "Nothing added yet" when empty. What does not fit folds into a "+N" pill that lists
  the rest on hover and on keyboard focus, and is announced to screen readers. *Web only.*
  **Stage 2** (S2-3; P2.3, P2.5).
- **C42 Filters get their own row of dropdowns** under the search box. Archived is a Status filter
  value (Active / Archived), not a separate switch. The footer shows the count. *Api for some
  lists.* **Stage 2** (S2-3; A1; P2.3, P2.5).
- **C45 Fewer words.** Lists show names with a tag or two; long descriptions show in the right
  sidebar when an item is selected. Pages lose their intro paragraph. Empty states take one line.
  Applied to Customise; other pages keep their wording. *Web only.* **Stage 2** (P2.4b, P2.5, P2.6).
- **C48 Actions sit at their own level.** A list's main action sits at the end of that list's search
  row. A result's actions sit on the row they act on. The page header keeps the title, and on a form
  page its Cancel and Create. *Web only.* **Stage 2** (each area item).

## 2. Chat, Home and matters

- **C9 Right sidebar for the current chat** ("Chat details"): attached files and, in a matter's
  chat, a Matter card with "Open matter", the matter's files, knowledge and skills, and "Model and
  data". It replaces the chat list column beside the conversation (`ChatSidebar`) and the second
  header inside the chat column. *Web only.* **Partly delivered:** "Chat details" exists with files
  and receipts only (P2.1b).
- **C12 One rounded message box.** Files, skills and saved prompts come in through its + button;
  those in use show in the right sidebar. The separate Skills and Saved prompts panels above the box
  go. The send button is a round arrow. "Keep skills on for the next message" becomes a switch in the
  right sidebar. *Web only.* **Stage 2** (P2.1a). The New harness run panel, "Attach knowledge base"
  and receipts have no board ([README](README.md#features-with-no-board)).
- **C13 Model and data.** The model is picked from a button in the message box. The right sidebar's
  "Model and data" shows the model, its tier and where it runs. This replaces the provider and tier
  footer under the composer. *Web only.* **Stage 2** (P2.1a for the button; P2.1b for the sidebar).
- **C18 The chat header reads "matter / title".** The matter's name links to its page, with a
  "Rename or move this chat" control. Chats outside a matter show the title only. *Web only* for the
  header and rename; *api* for moving a chat, because the chat update accepts only the title and the
  archived state ([Annex C](annex-c-build-findings.md)). **Stage 2** (P2.1b).
- **C40 No Enhance button** in the message box. **Adopted in part:** the button goes, the review
  step stays (F7, 13 December 2026). Enhance is the + menu's last entry, "Enhance prompt". *Web only.*
  **Stage 2** (P2.1a).
- **C20 Home is a chat start page:** a greeting, the message box with a matter picker, then the
  tools and recent matters. *Web only.* **Stage 2** (P2.2). Whether the Today view later becomes the
  start page is a separate decision (ADR 0044).
- **C23 Home's tools are a row of pills** under the message box (Apply a skill, Run a playbook,
  Tabular review, Create a skill, Add knowledge). The "Your data" panel becomes one line under the
  box, ending in a "Trust & Privacy" link. Recent matters follow as cards. *Web only.* **Stage 2**
  (P2.2). Built after the Q5 ruling: Home always draws the pills, whatever the stored Featured tools
  value.
- **C25 The first-run checklist is a dismissible card** on Home: a count ("1 of 4 done"), a progress
  bar and "Hide getting started". *Web only.* **Stage 2** (P2.2). The boards show four steps because
  they drop "Try Enhance Prompt". After the F7 ruling that step is kept, built to read "Try Enhance
  prompt from the + menu".
- **C22 The matter page starts chats** from a message box at the top. It is one centred column: the
  title with "Edit details" beside it (name, description, privilege, minimum tier), the message box,
  then Chats beside Files, Knowledge and Skills. The header reads "All matters / <matter>", with
  Archive in its ⋯ menu. A privileged matter shows its orange lock and asks for a model at its minimum
  tier. *Web only.* **Stage 2** (P2.3).
- **C24, C41, C42 on All matters:** a table with Matter, Contents (pills for chats, files, knowledge
  bases and skills) and Updated; filters Access, Privileged, Updated and Status. *Api:* Access,
  Privileged and Updated need new filters (A1). **Stage 2** (P2.3).
- **C24, C42 on All chats:** a real list page: a table with Chat (title and a preview), Matter and
  Last message; filters Matter, Updated, Skill and Status. *Api:* Updated and Skill need new filters
  (A1). **Stage 2** (P2.3). Today "All chats" opens the chat screen with its grouped list.
- **C17 Sample chats.** **Mockup only.**

## 3. Customise

- **C8, C21 Customise is one sidebar row** that opens a page with Skills, Knowledge, Playbooks and
  Saved prompts as a pill tab row. The routes stay where they are, under a shared layout. *Web only.*
  **Stage 2** (P2.4a). Today Customise is an expanding group with four child rows, and the four pages
  share no layout. The tab row leaves room for further tabs from separate work.
- **C46 Skills filter like the other lists:** one list of all skills with a dropdown row (Type: All,
  Mine, Built-in, Tabular; Tag; Used in) in place of the separate built-in grid, the "My skills"
  table and the format and sort chips. Each row ends with a type pill. *Web only* if the list endpoint
  returns what the filters need; otherwise *api*. **Stage 2** (P2.4b).
- **C44 One action per selected skill.** A selected skill opens in the right sidebar: its name links
  to its page, "Try it" is the one button, and "Fork as my own" is in the ⋯ menu, with the matters
  that use it. *Web only*, except "Used in", which may need an api field. **Stage 2** (P2.4b).
- **C47 A skill's page shows the skill itself.** The Instructions tab is the skill's SKILL.md,
  rendered as a document, verbatim; Versions is kept. The right sidebar lists the document's
  headings, the whole skill folder as a tree (each file's type shown by an icon) and the matters that
  use the skill. Try it and Fork as my own sit in a ⋯ menu at the end of the tab row. *Web only* if
  the api serves the folder's files; otherwise *api* (read-only). **Stage 2** (P2.4b).
- **C43 Saved skill work is cut** from Customise. **C43 is not adopted.** The committee kept the page
  and its button (F8, 13 December 2026).
- **C49 Knowledge bases list Documents, Used in, Last used and Updated,** with a filter row (Used in,
  Last used, Status) and a count. "Used in" shows each matter as a pill with "+N". *Api:* "Last used"
  needs a new field (A2); "Used in" needs the knowledge base's matter links on the list response.
  **Stage 2** (P2.5).
- **C50 Adding documents is a button.** "Add documents" sits on the knowledge base's search row, and
  files dropped anywhere on the page are added (the page highlights while dragging). "Edit details"
  sits beside the name. *Web only.* **Stage 2** (P2.5).
- **C51 Say what still works.** When documents have no embeddings but are ready for keyword search,
  the knowledge base shows a neutral note, "Keyword search only for N documents", and each such row
  reads "Keywords only". The "chunks · hybrid alpha" line moves into Edit details. *Web only.*
  **Stage 2** (P2.5).
- **C27 The playbook "Not legal advice" notice is removed.** **C27 is not adopted.** The committee
  kept the notice on all three pages (F4, 13 December 2026), as a neutral note.
- **C28 Severity and outcomes are monochrome;** severity shows as bars rising from low to high, like
  a signal meter; outcomes as plain or bold text. A selected position opens on the right with the
  contract's clause, the playbook's standard, the redline strategy and "Ask about this in a chat".
  *Web only* for severity, outcomes and the selected position. *Api* for the document's name, the
  clause, the playbook's standard, the redline strategy and "Ask about this in a chat", which need data
  a run does not record ([Annex C](annex-c-build-findings.md)). **Stage 2** (P2.6).

## 4. Tabular

- **C19 on Tabular:** a selected cell opens on the right with its row, column, confidence, the
  question, the source passage and "Open pinpoint". It replaces today's modal. All columns fit at
  1440 px. *Web only*, except "Open pinpoint": no route opens a document at a passage
  ([Annex C](annex-c-build-findings.md)). **Stage 2** (P2.7).
- **C48 on the result:** one status row with status, counts, actual and estimated cost, the date,
  "Run again" and one "Export" menu. *Web only.* **Stage 2** (P2.7).
- **C52** header shading applies to the list and the grid. **Stage 2** (P2.7).

## 5. Labs (Stage 3)

Listed so the numbers are complete. None of these is planned in this document.

- **C33 Labs replaces Autonomous in the sidebar,** one row. **Partly delivered:** the row is on
  main as a placeholder that opens the Autonomous section and follows the Autonomous opt-in
  (ADR 0045 §6). The Labs page is **Stage 3**.
- **C34 The Labs page is a searchable list of labs,** each with its own switch. **Stage 3** (F5).
- **C35 Autonomous becomes three labs:** Automations, Memory and Precedents. Display names only; the
  code, PRD and api keep "autonomous". **Stage 3** (F5).
- **C36 Labs also lists New harness** (governed runs in chat, [ADR 0038](../../../adr/0038-governed-runs-in-chat.md)),
  and Today as coming only if it is on the roadmap when Labs ships (ADR 0045). The 0.8.0
  orchestration demo is not carried over. **Stage 3.**
- **C37 The admin offers a lab; each person turns it on.** Admin › Labs; Account settings loses its
  Autonomous tab. **Stage 3** (F5, F6).
- **C38 A lab has its own navigation** in place of the left sidebar, starting with "Back to LQ.AI"
  (ADR 0045 §6). **Stage 3.**
- **C53 Labs holds experiments and showcases,** each with a kind pill. **Stage 3.**
- **C39 Sample runs, schedules and notes.** **Mockup only.**

## 6. Learn and Trust

- **C19 on Learn:** an article's sections list under "On this page" in the right sidebar, the current
  one highlighted. Page titles move into the page header, with a breadcrumb such as
  "Learn / How to use". Titles are in sentence case. *Web only.* **Stage 2** (P2.9).
- **C31 on Trust & Privacy:** the page is reached from the sidebar's foot (delivered). Its "Trust
  artefacts" show as a row of pills. *Web only.* **Stage 2** (P2.9).

## 7. Admin and Account settings

- **C54 Admin is a page with its own navigation.** "Admin" opens an overview at `/lq-ai/admin`: one
  row per area with a one-line status, problems in red (for example, "the embedding alias has no
  provider key"). An area opens with Admin's own navigation in place of the left sidebar: "Back to
  LQ.AI", "Admin", Overview and the areas, the current one highlighted, a red dot on an area with a
  problem (ADR 0045 §6). The tab row goes. *Api:* none if each status line uses data the area pages
  already load. **Stage 2** (P2.10). Today there is no overview, and the sidebar's Admin row opens
  the audit log.
- **C19 on Admin:** a selected audit-log entry opens on the right with its full details. *Web only.*
  **Stage 2** (P2.10).
- **C26 on Models:** an alias whose provider has no key reads "no key set" in red. *Web only.*
  **Stage 2** (P2.10).
- **Admin › Labs** (C37). **Stage 3.**
- **C30 Appearance is the theme only** (Light, Dark, Match system). **Partly delivered:** the three
  theme choices are on main (#830). The committee ruled Q5 (b) on 13 December 2026
  ([README](README.md#q5--the-four-older-appearance-options-new-in-this-draft)): the four older
  options are removed and the two newer ones stay, built in full by P2.11 on the Stage 2 branches,
  not merged. Account settings gets a pill tab row (Appearance, Account) in place of
  its vertical navigation, and keeps the main sidebar. *Web only.* **Stage 2** (P2.11). The
  Autonomous tab stays until Stage 3.

## 8. Sign in

- **C32 Sign-in and change-password use the plain LQ.AI wordmark,** not the square "LQ" tile, in both
  themes. Sign-in reads "Sign in" and "Open-source legal AI, running in your firm's stack.", with
  sentence-case labels. Change-password keeps its pill button (already one on main) and gets plainer
  wording. *Web only.*
  **Stage 2** (P2.12). The attribution line on sign-in follows the F2 ruling (13 December 2026).

## Plain wording

Not a numbered decision, but in every board: page text uses plain words, not milestone or internal
names ("M1", "M3-B1", "M4 Autonomous Layer", "project" for matter). Each area item does this for the
pages it touches; there is no separate sweep.
