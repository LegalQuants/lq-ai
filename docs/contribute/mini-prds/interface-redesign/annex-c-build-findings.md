# Annex C: Build findings

Part of the [interface redesign mini-PRD](README.md). **Draft for committee review.**

Stage 2 was built ahead of acceptance, on the assumption that this mini-PRD is approved, so that the
committee reads a document that matches what building it showed. **Nothing is merged.** Every item in
[Annex B](annex-b-work-plan.md) except the second clean-up (P3.1) was built as its own change and kept
off main. If the committee changes a decision, the item changes with it.

The builds found that a number of the plan's premises were wrong, and they leave decisions for the
maintainer or the committee. This annex records both, with the board elements that were not built, the
defects found on main and left alone, and the api work the web is waiting on.

**What was and was not verified, across the whole build.** Unit and server-render tests and a
production build were run for every web item. Most items were also viewed in a browser against fixture
data, in light and dark; four of the six foundation items were not. The api items ran the full api suite on
a throwaway Postgres. **Not run:** the Cypress track (specs were updated but not run), the
accessibility check, any screen-reader pass, and a live stack. Some browser passes used the keyboard,
but not on every screen an item changes. So no item yet meets the
[acceptance list](README.md#acceptance-and-verification-every-item) on those points. Several items had
their review fixes made without a second independent read.

**The open questions held.** Where a committee question is open (F2, F4, F7, F8 and Q5), the builds
kept today's behaviour, restyled, as the README requires.

Annex A states what each decision requires. Where a build showed that a row of Annex A stated
something false, the row is corrected there; this annex records the rest.

---

## 1. Premises that turned out wrong

What the plan assumed, then what the code on main actually does.

### Chat

- **Home and the matter page reuse the chat's composer.** Only the chat has a composer; Home and the
  matter page have none.
- **Enter sends a message.** It never did, though Learn said so. Learn is corrected; Enter-to-send is
  not added.
- **The Skills panel above the box can go.** It also holds each attached skill's input form, so it
  cannot simply go. It now opens from + into one region above the box.
- **"Rename or move this chat" can be built in the web.** The api's chat update accepts only the title
  and the archived state, so moving a chat needs an api change.
- **The chat list column can go with Chat details (P2.1b).** Archived chats and matter grouping were
  reachable only there, so the column stayed until All chats (P2.3) existed.
- **The footer under the box should say "audit on".** The old footer left it out on purpose (DE-257).

### Matters and chats

- **The web can archive and unarchive chats.** No chat archive, unarchive or delete control exists in
  the web.
- **The matter list needs paging and an Access field.** It is not paginated and already carries its
  sharing scope.
- **All chats can show a preview and the last message.** Chats have no preview or last-message field.
- **All matters can count a matter's chats.** The list cannot.
- **Archiving a matter works.** On main the web sent a request the api refuses, so it never worked. The
  build fixes it in a change of its own.
- **"Show archived" lists archived chats.** On main it asked for them and then filtered them all out.
  The build fixes it. Archived chats, chats in archived matters and sandbox chats, which main listed
  nowhere, can now be reached from All chats.

### Home

- **Home's lists are recent.** Matters and chats both come back in creation order.
- **An empty matters list means there are none.** On main a failed matters request reads as "No
  matters yet".
- **The first-run board (#02) can be shown to new people.** There is no first-run signal, and a person
  who must change their password never reaches Home.
- **The checklist can say "N of 4 done".** Two of its signals are never recorded, so the count cannot
  be honest.
- **Home shows five tool pills.** The live Featured tools setting decides Home's tools.
- **Matter cards can show a chat count.** There is no such field.

### Customise

- **Skills: "Used in" needs an api field.** It does not: matters already list their skills.
- **Skills: the right sidebar can hold a skill page's own content.** Outside chat a page cannot
  publish its own content to the right sidebar, so the sidebars on boards #10 and #11 are not built.
- **Knowledge: the list knows each base's ingestion status.** The api returns none; the status is worked
  out from counts, so "failed" has never appeared on the list.
- **Knowledge: the list can say "Keywords only".** It cannot know that.
- **Knowledge: the document list updates itself.** It does not poll.
- **Knowledge: failed documents can be retried.** There is no retry endpoint.
- **Knowledge: a selected base opens in a details panel.** Board rows are links to the base's page, so
  there is no details panel.
- **Playbooks: a playbook's name links to its page.** There is no page for a single playbook.
- **Playbooks: results can be "Partial".** They cannot: a failed run records none.
- **Playbooks: the generator (#16) is part of this item.** It is not.

### Tabular

- **The list's cost column is headed "Cost".** Main heads it "Reported sum / estimate", with a tooltip.
- **List rows can show their column names.** List summaries carry no column names.
- **"Open pinpoint" opens the document at the passage.** No route does that.
- **"Run again" re-runs a review.** Main's "Re-run as new execution" opens a blank wizard.

### Admin

The Admin build recorded no wrong premise. Its decisions are in section 2.

### Learn and Trust

- **Learn and Trust need a page header.** An earlier item had already built it.
- **Trust's artefacts card has loading and failed states to restyle.** It fetches nothing: it is four
  static links.
- **Learn pages have one `main` landmark.** Every Learn page nested a second one.
- **Learn's text is accurate apart from milestone names.** Two counts in it were false and are dropped,
  and "Ten starter skills ship with M1" is no longer true once the milestone name goes.
- **The board copy can be used as written.** It adds claims main does not make and drops caveats, so it
  was used for layout only.

### Account and sign-in

- **There is no theme control.** It has existed since the dark theme shipped (#829).
- **Appearance becomes the theme only.** The older options stay, because Q5 is open.
- **The export line is accurate.** It promised skills, which the export does not include, and said
  exports expire after 24 hours, when that is the download link; the bundle is kept for 7 days. The
  build corrects the wording.
- **The change-password button needs to become a pill.** It already was one.
- **The change-password text is right.** It spoke only of the first-run admin account, though people
  also reach the page after an admin reset or from Account. The build's text is true for all three.

### Shell and foundations

- **The sidebar can show a version link to the release notes.** The web bundle does not know LQ.AI's
  version: its version value is Open WebUI's, and LQ.AI's lives in the api.
- **Emoji remain in seven files.** The shell's emoji were already removed by #814; what remains is
  in code comments. S2-4b adds a guard against emoji and similar symbols.
- **The Autonomous memory page imports `tabs.ts`.** It never did; only a CSS comment named the old tab
  row.

### The api items

- **Knowledge base use can be stored on the knowledge base.** A column there would move the base's own
  update time on every search and contend with the lock a governed run holds, so it lives in a side
  table.

## 2. Decisions for the maintainer or committee

Each is one question, then what was built (the conservative choice), then a recommendation where the
build gives one.

### Across several items

- **How does a page outside chat put its own content in the right sidebar?** Today only chat can; a
  page can show a selected list row there, but nothing of its own. Built: those sidebars are left out
  (Skills #10 and #11, Tabular's "Start from a table skill") or moved into the page (Learn's "On this
  page"). Recommended: a small addition to the page-header contract.
- **Should the page header have a menu slot?** It takes only buttons and links. Built: the ⋯ menu sits
  in the page beside the title, on matters and knowledge bases, and Tabular's Export is its own small
  menu, because the shared row menu has a fixed icon trigger.
- **Should the shared ⋯ menu support a confirm step for an entry that is not destructive?** It confirms
  only destructive entries, so Unarchive's confirming entry is drawn in red.
- **How should the in-menu confirmation look?** No board draws it. Built: a confirmation inside the
  menu, with focus on Cancel; the double-click guard applies to pointer confirms only.
- **On a phone, should tables scroll sideways or collapse?** Built: they scroll sideways below 640 px.
- **Where do three shared fixes land?** They were made inside area items and each can be taken on its
  own: the filter dropdown no longer picks an option by type-ahead when Tab is pressed; a double-click
  on a confirming menu entry can no longer also fire the entry underneath; and below 1,280 px the right
  sidebar's sheet is now a modal dialog.
- **Should Customise and Account settings share one tab-row component?** Each has its own today.
  Recommended: make a shared one once both have landed.
- **What does "Use in chat" on Saved prompts do?** The matters item opens a new chat with the prompt
  filled in and unsent; the Playbooks and Saved prompts item keeps main's behaviour. Recommended: one
  shared helper when both land.
- **Radii the boards draw that are not tokens.** Inline code chips (6 px on the boards), the message
  bubble (20 px; built at the 16 px card token) and the sign-in card (24 px, the message box's token;
  built at 16 px). Eleven uses of the older radius aliases remain, and the `&times;` close glyphs stay
  as text.
- **Skill rendering.** One hardening change to skill rendering is included in the Skills item; whether
  it should instead follow the private disclosure process is for the maintainer to decide before it is
  published.

### Chat

- **Where does the alias target ("→ provider/model") live?** Built: it stays on the model button, cut
  short, and the provider line stays under the box, except while the "Model and data" section is on
  screen. The board drops both always. When the target returns in a narrow column, the box's top edge
  moves 40 px; Send and the model button do not move.
- **Should moving a chat to another matter be built?** It needs an api change and is an authorisation
  question. Built: rename only.
- **Attach knowledge base, receipts and Enhance have no board.** Built: icon buttons in the box.
- **Placeholder, height and text size.** Built: "Ask LQ.AI…" in an empty chat and "Reply to LQ.AI…"
  after; the box grows from one row (main had three); text is 16 px as ADR 0045 says, where the board
  draws 15 px.
- **Stop has no board.** Built: a round red button.
- **The model button's chevron** is drawn in CSS, not a Tabler icon as ADR 0045 §5 asks, because the
  icon would have to be added to an allowlist in a safety test of the run components.
- **"Where it runs" and fallbacks.** Built: the tier table's own words, and for an alias with fallbacks,
  "Fallbacks may run at another tier or elsewhere."
- **Receipts first in the sidebar.** Built that way.
- **Spacing values of 22, 14 and 30 px** have no token and are left as drawn.

### Matters and chats

- **Keep the matter-archive fix in the matters item, or take it separately?**
- **Should the matter page's box send?** Built: it opens the new chat with the text unsent.
- **Where is an empty chat in a matter started?** Built: from All chats ("New chat in this matter"),
  not the matter page.
- **Should chats get archive and unarchive controls?** None were added. Archiving a matter is also
  one-way in the web: there is no unarchive control.
- **Access filter wording.** Built: "Personal", "Members", "Firm-wide". Personal and Members reach the
  same people. The api reads Access as the matter's sharing scope; the board does not define it.
- **Updated filter.** Built: rolling windows of 1, 7, 30, 90 or 365 days, not calendar ranges. A
  matter's Updated does not count activity in its chats.
- **The sandbox matter** appears as a Matter option and a new-chat target.
- **Read-only members** still see Edit details, ⋯ and the box, as on main.
- **Filters are not kept in the address,** so Back resets them.
- **DE-406** gets a status note in the PRD, not a closure.

### Home

- **The data line.** The board's "Your data stays in…" overclaims for any deployment with a cloud
  provider. Built: a line that says only where the system runs.
- **Model button, attach menu and matter picker in Home's box.** Not built: there is no chat yet to
  show the model's target and tier for (ADR 0011). Built: a box that opens a new chat with the text
  unsent.
- **Showing the checklist again.** Built: a hideable checklist with no count; once hidden there is no
  way to show it again.
- **Should tool pills become the default for Featured tools?**
- **Should the matter list get an api limit?**

### Customise: Skills

- **View source** stays as a third tab; the plan cuts it, but the raw file, its path and Copy raw have
  no other home yet.
- **Type and Format stay separate filters,** where C46 folds Tabular into Type, because `?format=`
  links depend on Format. Sort has no board and stays in the filter row.
- **The scope pill** is a neutral outline, following the Stage 1 ruling on the skills list, not the
  board's fill.
- **Edit and "Use in Tabular Review"** stay visible beside the skill page's ⋯. Fork is also in the list
  panel's menu.
- **The description** stays as the lead paragraph of Instructions. "Back to chat" and the intro
  paragraphs are removed; Version and Updated move into the panel.
- **At 375 px** the Type column needs a sideways scroll.
- **"Used in" is keyed by the skill's slug,** so an overridden built-in lists the matters using the
  person's own version.

### Customise: Knowledge

- **Status filter (Active / Archived).** Not built: delete and archive both only set the archived date,
  so an Archived filter would also list deleted bases and offer Unarchive on them. Recommended: give
  delete its own marker in the api first. Until then an archived base cannot be reached from the list,
  as on main.
- **Edit details, adding several files at once, and "Retry all".** Not built: a new ability, a loop
  over the upload flow, and a missing endpoint.
- **"Keywords only".** Built: rows keep "embed failed" and "partial embed" where the board says
  "Keywords only".
- **"Add document"** stays singular; it still takes one file.
- **The list** no longer shows the description or chunk count; both are on the base's page, and the
  description is still searched.
- **"Used in" leaves out archived and sandbox matters.** Whether that is right, and whether it answers
  DE-259.

### Customise: Playbooks and Saved prompts

- **Apply shows on built-in playbooks that a non-admin cannot run;** the api answers "playbook not
  found".
- **The not-legal-advice notice** is kept exactly as main draws it (F4 is open).
- **Details are single-select,** where main could expand several rows.
- **"Promote to skill" and "Export"** say where their result goes in the entry's own name.
- **The Saved prompts intro paragraph** is removed (C45).

### Tabular

- **"Run again" or "Re-run as new execution"?** Built: main's label, because the action opens a blank
  wizard. Suggested follow-up: pre-fill the wizard from the review, then rename.
- **"Cost" and "Started".** Built: main's "Reported sum / estimate" with its tooltip, and "Created".
- **"All four columns fit."** Built: main's column widths and one-line cells.
- **Whole-row click** on the list is gone; the name is the link.

### Admin

- **`/lq-ai/admin`** used to redirect; it is now the overview. Someone who is not an admin is warned and
  sent to `/lq-ai`.
- **Who sees Admin's navigation?** Built: people with the admin flag. The main sidebar's Admin row
  follows role or flag, so a person with the role only sees the row but no Admin navigation. One rule
  for both would be better.
- **The red notification dot,** and places for Matter access and Community skills beyond main's, are
  not built.
- **Delete errors** show the server's message without its internal prefix, as other Admin pages do.

### Learn and Trust

- **British spelling** is applied on Trust only.
- **The Word add-in's "(scaffold only)" caveat** is kept, against the board.

### Account and sign-in

- **"MFA enabled"** now reads "Enabled", to pair with "Not enabled". No board shows that state.
- **The delete button** keeps its red danger style; the board draws a neutral pill.
- **The Word add-in's sign-in dialog** is now headed "Sign in" under the wordmark; the board draws only
  the web page.
- **`autocomplete` on the change-password fields,** which the board has and main does not. Not added,
  because it changes behaviour.
- **Fields keep the strong border,** not the board's hairline, because that is what meets 3:1 contrast.

### Shell and foundations

- **How does the web learn LQ.AI's version for the version link?** Options: an api version endpoint or
  field, or baking it in at build time. Reading the Word add-in's handshake endpoint was ruled out.
- **Customise's address.** Built: a route group, so the four existing addresses stay, rather than
  `/lq-ai/customise/...` addresses with redirects. "Customise" opens the Skills tab; there is no
  `/lq-ai/customise` address.
- **The Customise column.** The layout owns it, so Skills uses the full main column, as its board does.
- **Below 640 px** the Customise tabs wrap onto a second line rather than scroll.
- **Settings has one "Account settings" header** from its layout, and back links are kept beside
  breadcrumbs.
- **Saved skill work** got a page header even though its board marks it cut; it stays reachable (F8).
- **The empty chats list** says "No chats outside a matter." when chats appear only under matters. This
  wording is not on the board.

### The api items

- **The knowledge-base usage migration** may need renumbering at merge, because other unmerged work
  claims the same number.

## 3. Board elements not built, and why

| Board | Element | Reason |
|---|---|---|
| #02 First run | The first-run board | No first-run signal; a person who must change their password never reaches Home |
| Home | "N of 4 done" count | Two of the checklist's signals are never recorded |
| Home | Model button, attach menu and matter picker in the box | No chat yet to show the model's target and tier for (ADR 0011) |
| Home | "Your data stays in…" | Would overclaim for a deployment with a cloud provider |
| Home | Chat count on matter cards | Needs an api field |
| #04 All chats | Preview and Last message | Needs api fields |
| #05 Chat | Moving a chat to another matter | Needs an api change and an authorisation decision |
| #05 Chat | "Self-hosted · audit on" | Left out on purpose on main (DE-257) |
| #06 All matters | Chat count in Contents | Needs an api field |
| #10, #11 Skill page, new skill | The right sidebars | A page cannot yet publish its own sidebar content |
| #13 Knowledge | Status filter (Active / Archived) | Delete and archive cannot be told apart in the api |
| #13 Knowledge | "Keywords only" | The list has no ingestion status from the api |
| #13 Knowledge | Used in, Last used | Shown only once the knowledge-base usage api change merges |
| Knowledge base page | Edit details | A new ability |
| Knowledge base page | Adding several files at once | Needs a loop over the upload flow |
| Knowledge base page | "Retry all" | Missing endpoint |
| #16 Playbook generator | The redesign | Not in this item |
| #17 Playbook result | Export, the document's name, the clause link, "Your standard", "Redline strategy", "Ask about this in a chat" | Needs data the run does not record |
| #17 Playbook result | The playbook's name as a link | There is no page for a single playbook |
| Tabular list | Column names under each review | Needs an api field |
| Tabular result | "Open pinpoint" | No route opens a document at a passage |
| Tabular result | "Run again" | The action opens a blank wizard; kept main's label |
| Tabular wizard | "Start from a table skill" sidebar | A page cannot yet publish its own sidebar content |
| Learn | "On this page" in the right sidebar | A page cannot yet publish its own sidebar content; built in the page |
| Learn and Trust | The board's copy | Would overclaim and drops caveats; used for layout only |
| Admin | The red notification dot | Not built in this item |
| Admin | Places for Matter access and Community skills beyond main's | Not built in this item |
| #00, #01 Sign in | `autocomplete` on change-password fields | Changes behaviour |
| Sidebar | The version link | The web does not know LQ.AI's version |

## 4. Found on main and left alone

Defects in existing behaviour that the builds came across and did not fix, so they can be filed.

- **Chats:** a chat's update time may not move on every message.
- **Chats:** the api pages chats by creation date, so a chat created long ago and updated today is
  missing from a "past day" view until older chats are loaded. All chats says so.
- **Knowledge:** a base whose files all failed to parse shows "indexing" for ever.
- **Knowledge:** a failed parse during upload gives the "didn't complete in time" message.
- **Knowledge:** Delete, Add document and Detach on an archived base fail with a not-found error.
- **Knowledge:** a failed reload replaces the page with the error.
- **Knowledge:** leaving mid-upload lets the attach finish in the background.
- **Playbooks:** the cost preview in the execute dialog reads $0.00 for every user, because the list
  sends no positions.
- **Playbooks:** moving from one result to another inside the app keeps the first playbook's name.
- **Playbooks:** the execute dialog does not close on Escape or manage focus.
- **Admin:** a failed audit-log load is not announced as an alert.
- **Account settings:** the older Appearance options still carry stale wording ("⌘K launcher",
  "Wave C", "Wave D").
- **Sign in:** the "Password change required before continuing" pill shows on every visit to the page,
  including a voluntary one from Account › Password.
- **Sign in:** the sign-in error box has no `role="alert"`.
- **Trust:** the threat-model link and its note are out of date (the file exists); this needs its own
  change.

## 5. Api follow-ups the web is waiting on

The two api items (A1 and A2) were built and are not merged. Until they merge, the web works without
them: All chats and All matters filter in the page, and Knowledge leaves out the two columns.

- **List filters (A1, built).** On chats: an Updated window and a Skill filter. On matters: Access,
  Privileged and Updated.
- **Knowledge-base usage (A2, built).** "Used in" and "Last used" on the knowledge-base response.
- **A last-activity field on chats,** for All chats' "Last message" column, and a preview.
- **A chat count per matter,** for All matters' Contents and Home's matter cards.
- **Moving a chat to another matter:** the chat update accepts only the title and the archived state.
  Also an authorisation decision.
- **Delete versus archive for knowledge bases:** delete needs its own marker before the Status filter
  can be built.
- **A retry endpoint** for failed knowledge-base documents.
- **An ingestion status on the knowledge-base list,** for "Keywords only" and "failed" there.
- **A positions count for playbooks,** or the execute dialog fetching the playbook, so the cost preview
  is right.
- **What a playbook run records:** the document's name, the clause, the standard and the redline
  strategy, for the result's right sidebar and Export.
- **Column names in the tabular list response.**
- **A route that opens a document at a passage,** for "Open pinpoint".
- **LQ.AI's version for the web:** an api endpoint or field, or a value baked in at build time.
- **A limit on the matter list,** for Home.

Home also waits on two things the builds did not place in the api or the web: a first-run signal, and
a record of the two checklist signals that are never recorded today.
