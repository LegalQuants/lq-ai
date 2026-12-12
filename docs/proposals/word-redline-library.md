# Word redline library: contract, document representation and limits

> **Status:** Contract direction approved by the committee (2026-11-22), as recorded in the [maintainer's decision comment](https://github.com/LegalQuants/lq-ai/pull/791#issuecomment-7081249418). Implementation remains subject to review. Discussion: [#697](https://github.com/LegalQuants/lq-ai/issues/697).
> **Scope:** The reusable Word capability: reading the document, addressing paragraphs, previewing tracked-change edits and writing them back. The shared API contract between the add-in and LQ.AI: the document snapshot the add-in sends and the typed edit proposal LQ.AI returns. The note proposes #314 as the canonical lane for [ADR 0032](../adr/0032-word-add-in-1.0-slice.md) decision 2. How LQ.AI produces the proposal (prompt assembly, skill execution, model routing, policy controls) belongs to LQ.AI's agents and adapters. This note states only what the result must satisfy.

## Committee decision

The committee approved the Word redline contract direction at its 22 November meeting. The ownership and data boundaries below keep local interaction, approval and write-back in Word, backend execution under LQ.AI's agents and adapters, and the shared contract independent of the editing engine.

This records approval of the contract direction, not acceptance of an implementation. The canonical Word lane under ADR 0032 decision 2, the specific editing engine and the LQ.AI execution entry point remain separate decisions. GitHub review, DCO and CI remain separate merge requirements. The maintainer's decision comment asks @joelakaufmann-lgtm to follow up on the decision record.

## Summary

The redline library is a set of pure TypeScript functions on WordprocessingML (OOXML). A caller supplies the document's XML, a list of operations, a revision author and date, and the paragraph texts the operations were written against. The library returns new XML with the edits as native tracked changes (`w:ins` and `w:del`). If the document no longer matches the supplied texts, the library throws and returns nothing.

The library has no concept of chat, skills, tools or approval. Any caller that can produce a list of operations can use it: a chat panel, a skill-execute endpoint, an agent harness or a review screen. Office.js access sits in one separate adapter file that makes one read call and one write call to Word.

## Ownership boundary

The design has three parts. Each one has a single owner.

| Part | Owner | Responsibilities |
|---|---|---|
| Local interaction | Word add-in | Reads the live document and the selection. Builds the snapshot. Previews the proposed edits. Lets the user approve or reject each edit. Checks for stale content. Applies the approved edits as tracked changes. |
| Backend execution | LQ.AI, through its agents and adapters | Prompt assembly, skill execution, model routing and the applicable policy controls, including pseudonymization and its reversal. |
| Shared API contract | Both, agreed in `docs/api/backend-openapi.yaml` | The add-in sends a document snapshot and a request. LQ.AI returns a typed edit proposal. |

A proposal does not authorize anything. Returning a proposal does not apply it. Only the user, pressing Apply in Word, causes an edit to be written, and only the add-in writes it.

### Data boundary

These two statements are separate, and both hold:

1. **The backend receives document content for inference.** The add-in sends the model document: a JSON projection of the text, list references, table-cell coordinates and comment threads, described under [Model document](#model-document-sent-to-the-model). The backend may pass this content to a model, subject to LQ.AI's policy controls.
2. **The backend never reads or changes the live Word document.** The backend has no Office.js access, no handle on the open document and no copy of its XML. The backend returns a change object: a list of proposed operations that name paragraphs by id. The add-in alone resolves those operations against its snapshot, checks them, and writes them into Word.

The backend sees only the snapshot the add-in chose to send. A user change after the snapshot never reaches the backend, and the add-in's staleness checks catch it before any write.

### Independence from the editing engine

The shared contract does not expose Jxml, run structure, XML positions or any tracked-changes library. The snapshot, the edit targets (paragraph ids and refs), the proposed operations and the apply outcome are plain JSON that a different engine could produce and consume. Replacing layer 1 or layer 2 later would not change the contract.

## Layers

The work splits into four layers. Layers 1 and 2 are the reusable capability. Layer 3 is the candidate document representation for the ADR 0032 decision 3 endpoint contract. Layer 4 is the integration that needs coordination.

| Layer | Modules | Depends on | Purpose |
|---|---|---|---|
| 1. Library | `docxDocumentEdits.ts`, `docxTrackedEdits.ts`, `DocxToJson.ts`, `docxComments.ts`, `docxXml.ts`, `docxTypes.ts` | `fast-xml-parser` | Reads paragraphs and comments from XML into the internal representation. Applies operations as tracked changes. Previews operations. Runs in Node and the browser. |
| 2. Word adapter | `WordDocx.ts` | Office.js, layer 1 | `readActiveWordForEditing`, `readActiveWordSelectionAnchor`, `editActiveWordDocument`, `editActiveWordDocumentInOrder`. |
| 3. Model-facing representation | `snapshot.ts`, `modelDocument.ts`, `operations.ts`, `selection.ts`, `documentEdits.ts` (under `lib/liveDocument/`) | layer 1 | The document the model sees, stable paragraph ids, the flat operation input, selection anchoring, and the `document-edits` request and response types. |
| 4. Chat integration | `ChatPanel<T>`, the approval card, the selection chip | layers 1 to 3, React, Mantine | Approval cards, tool wiring, the selection chip, prompt caching. |

The modules would live under `word-addin/src/`. Layer 1 does not import UI code, stores, Office.js, provider SDKs or server modules, and a purity test enforces the rule. Layer 1 reads only the Flat OPC package that Word's `body.getOoxml()` returns. Layer 1 does not open `.docx` files.

The backend would define the model-facing schemas in Pydantic and in `docs/api/backend-openapi.yaml`. The add-in would mirror them as plain TypeScript types.

## Document representation

The design uses two representations. The model never receives the first one.

1. **The internal representation (Jxml)** comes from `DocxToJson.ts`. Jxml keeps everything an edit needs to map text back to XML: runs, offsets and source positions. Only the client uses it.
2. **The model document** comes from layer 3. The model document is a small JSON projection of Jxml: paragraph ids, text and a few attributes, plus comment threads. The model sees only this representation, and the operation contract addresses paragraphs in its terms. The model document is the snapshot in the shared contract. Its shape does not depend on Jxml, so another engine could produce it.

### Paragraph order

Both representations list the body as a flat sequence of paragraphs. Table-cell paragraphs appear in reading order, nested tables included. Word's `body.paragraphs` uses the same order, so an index from the library and an index from Word name the same paragraph. Tests cover this order only against the parser. See [Live-Word checks](#live-word-checks-still-open).

### Internal representation (Jxml)

`readDocumentParagraphs` and `readDocumentWithComments` return one `JxmlParagraph` per paragraph:

| Field | Content |
|---|---|
| `index` | Position in the flat paragraph list. |
| `id` | `p:<index>`. Valid for one read only. Not a Word identifier. |
| `text` | Current text. Tracked insertions count. Tracked deletions and moved-from text do not. `w:tab` becomes `\t`, and `w:br` and `w:cr` become `\n`. Images, equations and fields become the placeholders `<jxon:image>`, `<jxon:equation>` and `<jxon:field>`. Offsets count UTF-16 code units. |
| `runs` | One entry per run. Each holds its `text`, its `type` (`run`, `insertion`, `deletion`, `image`, `math`, `field` and others), its `offset` into `text`, its source position in `document.xml`, and its raw run and `w:rPr` XML. |
| `xml`, `source` | The paragraph's exact XML and its start and end position in `document.xml`. `spliceParagraphs` uses these positions to put edited paragraphs back. |
| `formatting` | The list label Word shows (for example `6.` or `(i)`), with its list id and level, when `numbering.xml` and `styles.xml` are supplied. |
| `commentMarkers` | Comment start, end and reference positions as offsets into `text`. Markers add no characters. |
| `cell` | For table paragraphs: table index in document order, row, cell, nesting depth, and `lastInCell`. |

`readDocumentWithComments` also returns the comments: each comment's anchor (start and end paragraph and offset, and the selected text), body, author, date, parent comment and resolved state.

### Model document (sent to the model)

Layer 3 projects Jxml into this shape:

```json
{
  "blocks": [
    { "id": "a1f3", "text": "6. Termination", "ref": "§6" },
    { "id": "9c2e", "text": "Either party may terminate on 30 days' written notice.", "ref": "§6.a", "revisions": true },
    { "id": "77b0", "text": "Fee", "cell": { "table": 0, "row": 1, "cell": 0 } }
  ],
  "comments": [
    { "id": "4", "paragraph": "9c2e", "quote": "30 days'", "author": "R. Reviewer", "date": "2026-11-02T10:14:00Z",
      "text": "Client wants 60.", "replies": [{ "author": "J. Lawyer", "text": "Agreed." }] }
  ],
  "commentWarnings": []
}
```

- `id` names the paragraph for the model. The add-in assigns ids, and the backend treats them as opaque strings. `assignParagraphIds` keeps a paragraph's id while its text is unchanged, including after edits elsewhere and after the paragraph moves. A new paragraph gets an id built from a hash of its text, with a suffix when that id is taken. The library never gives a used id to different text.
- `text` is the Jxml `text`, placeholders included.
- `ref` is the full list reference built by `paragraphReferences` from the labels of the parent levels, for example `§6.a.(i)`.
- `revisions` marks a paragraph that already holds tracked changes.
- `cell` gives the table, row and cell. See [Tables](#tables).
- Each comment thread names its paragraph by id and carries the quoted text, clipped to 500 characters, and its replies.

The model document carries no runs, offsets, XML or formatting.

#### Tables

The model document includes tables, flattened into blocks. A table does not get a block of its own. Each paragraph inside a cell is one block, in reading order: row by row, and cell by cell within a row. Each of those blocks carries `cell: { table, row, cell }`, counted from 0. `table` counts every table in document order, nested tables included. A cell with three paragraphs gives three blocks with the same `cell` value. The model rebuilds the grid from those coordinates.

The model document leaves out the rest of the table structure that Jxml holds:

- Nesting depth. A paragraph in a nested table carries the nested table's own `table` number, and nothing marks that table as sitting inside a cell of another.
- Merged cells: `gridSpan` (horizontal) and `vMerge` (vertical).
- Row and column counts, header rows, column widths and table styles.

Operations on table paragraphs work like operations on any other paragraph, with two rules from layer 1. Inserting after a paragraph in a cell puts the new paragraph in the same cell. Deleting the last paragraph of a cell only empties it, because its mark ends the cell. No operation adds, removes, merges or splits rows, columns or cells.

Every request sends the full model document. No request sends a partial document or a list of changes since an earlier request.

The model names paragraphs by `id` or `ref`. Layer 3 resolves both to Jxml indexes before it calls layer 1.

## The operation contract

Layer 1 accepts four operations. Every index refers to the document as read, before any operation in the same call applies. `DocumentOperation` is internal to the add-in and does not cross the API. The wire form is the id-addressed `DocumentOperationInput` below.

```ts
type DocumentOperation =
  // Literal text within one paragraph. occurrence is 1-based; omitted means every match.
  | { kind: "replace"; paragraph: number; find: string; replace: string; occurrence?: number }
  // New full text for a paragraph. The library diffs it word by word and redlines only the changed words.
  | { kind: "rewrite"; paragraph: number; text: string }
  // New paragraphs after paragraph `after` (-1 inserts before the first), one per line of `text`.
  | { kind: "insertParagraph"; after: number; text: string }
  | { kind: "deleteParagraph"; paragraph: number };
```

`replace` and `rewrite` both reduce to `{ start, end, insert }` edits on `paragraph.text`. `applyParagraphEdits` then rewrites only the runs those edits touch. The function leaves other runs, bookmarks, comment ranges, hyperlink wrappers and other authors' revisions unchanged byte for byte. New text takes the formatting of the run it joins. A new paragraph copies the paragraph properties and first-run formatting of the paragraph before it, without its section break.

The model-facing form in layer 3 (`DocumentOperationInput`) is one flat object with optional fields, because some providers handle a union in a tool schema poorly. The flat form addresses paragraphs by id, by `ref`, or by the id of a selection the user attached. `toDocumentOperation` converts it into a `DocumentOperation` against a given snapshot, or throws a message the model can act on.

A sketch of the wire form. The field names follow this note. The type does not exist in code yet, and the OpenAPI schema will fix the final form.

```ts
type DocumentOperationInput = {
  kind: "replace" | "rewrite" | "insertParagraph" | "deleteParagraph";
  paragraph?: string;   // paragraph id from the model document
  ref?: string;         // list reference, e.g. "§6.a", instead of an id
  selection?: string;   // id of the selection the user attached
  after?: string;       // insertParagraph: id to insert after; omitted inserts before the first
  find?: string;        // replace
  replace?: string;     // replace
  occurrence?: number;  // replace, 1-based
  text?: string;        // rewrite, insertParagraph
};
```

The endpoint returns the id form. An id such as `9c2e` names a paragraph by its text, so the id stays valid when the user adds or removes paragraphs elsewhere. An index such as `12` names a position, and any paragraph added above it shifts every later index. The add-in converts ids to indexes against the snapshot it sent, just before it calls layer 1.

## Using the library without a chat panel

The caller supplies four things:

1. The document's `document.xml`. In Word, the adapter reads the body with `body.getOoxml()`, and `parseFlatOpcParts` extracts `document.xml`, `numbering.xml`, `styles.xml` and the comment parts from the result.
2. The operations to apply, already filtered to the approved ones.
3. A revision: `{ author, date, ids }`, where `ids = createRevisionIds(xml)` starts above every existing `w:id`. `null` instead makes plain, untracked edits.
4. `expectedTexts`: the text of every paragraph as the caller read it when the operations were written.

```ts
import { readDocumentParagraphs, editDocumentXml, previewDocumentOperation } from "@/docx/docxDocumentEdits";
import { createRevisionIds } from "@/docx/docxTrackedEdits";

// Read: the representation the operations are written against.
const paragraphs = readDocumentParagraphs(documentXml, numberingXml, stylesXml);
const expectedTexts = paragraphs.map(p => p.text);

// Preview one operation through the same code that applies it.
const preview = previewDocumentOperation(expectedTexts, operation);
// -> { kind: "edit" | "insert" | "delete", segments } or { kind: "error", message }

// Apply the approved operations as tracked changes.
const revision = { author: "Jane Lawyer", date: "2026-11-07T15:00:00Z", ids: createRevisionIds(documentXml) };
const updatedXml = editDocumentXml(documentXml, approvedOperations, revision, expectedTexts);
```

In Word, `editActiveWordDocument(operations, author, expectedTexts)` performs the same steps inside one `Word.run`. The function reads the body OOXML, calls `editDocumentXml`, turns change tracking off, writes the body back with `insertOoxml(…, "Replace")`, and restores the user's tracking mode. Tracking is off during the write, so Word records only the library's revisions and does not add its own.

Node can run the full read, preview and apply cycle against XML fixtures, with no Word host. The library's tests use that method.

### How approved operations are passed in

The library does not model approval. The caller passes only the operations the user approved, in one call. An operation the user rejected never reaches the library.

Approval and write-back are local to the add-in and do not depend on the agent harness. Pressing Apply in Word does not need a paused server-side run, and it sends nothing to the backend.

The chat integration in layer 4 works this way. The approval card keeps a set of operation positions the user unchecked. When the user presses Apply, the tool drops the unchecked operations and any operation that fails to resolve. The tool records a reason for each dropped operation. The tool then calls `editActiveWordDocument` once with the rest, plus the texts of the snapshot taken when the proposal arrived. A different approval mechanism (an agent-harness gate, a review screen, a skill-execute response) needs to produce the same two inputs: the approved `DocumentOperation[]` and the paragraph texts it showed the user.

`previewDocumentOperation` uses the same code path as `editDocumentXml`. A preview that shows an error therefore corresponds to an operation that would fail on apply.

### How the library handles a changed document

`editDocumentXml` checks the document before it writes anything. Every failure throws, and the call writes nothing. A call never applies only some of its operations.

| Check | Result when it fails |
|---|---|
| The document has the same paragraph count as `expectedTexts`. | Throws "The document has N paragraphs, not the M that were read. Read it again." Any paragraph added or removed anywhere fails this check. |
| Each paragraph an operation touches has the text in `expectedTexts`. | Throws "Paragraph N has changed since it was read." |
| Each index exists. | Throws "There is no paragraph N." |
| A `replace` finds its text, and the requested occurrence exists. | Throws and names the missing text, or the number of matches when the occurrence is out of range. |
| No paragraph is both edited and deleted. | Throws. |
| Each edited paragraph is still at its source position when spliced back (`spliceParagraphs`). | Throws. |
| Each edited paragraph, read back, gives the expected new text. | Throws. |

### Applying approved operations in order

`editDocumentXml` merges every operation on a paragraph against the paragraph's original text. Two operations on one paragraph whose ranges overlap therefore make the whole call throw ("Edit X–Y overlaps the previous edit"), even when each operation applies on its own. A proposal with several `replace` operations on one sentence hits this case.

The in-order editor checks each row against the snapshot the user approved. A numbered replacement follows the original match past earlier edits. If that match is gone, the row fails. Replace-all applies to surviving original matches and skips words introduced by earlier rows. The result lists successful positions and failures with reasons, and returns the paragraph texts read from the resulting XML, including unrelated changes.

For separate approvals, call `rebaseOperation(operation, applied, originalTexts)`. Replacing text in a paragraph already edited requires the original snapshot. If a single row cannot express the remaining targets safely, request a fresh preview.

In Word, `editActiveWordDocumentInOrder` makes a single write. Pass the successful operations in order to `missingDocumentEdits` after reading Word again. It compares each target at its predicted final position, accounting for inserted paragraphs and tracked deletions. If the count differs or prediction fails, treat the entire batch as unverified and inspect the document before retrying.

Because each operation is checked on its own, a stale document is reported per operation rather than for the whole call. A change in paragraph count fails every operation, so nothing is written. A changed paragraph fails only the operations that touch it, and the others apply. Each skipped operation is returned with its reason, so the caller can show it and ask for a new proposal. Nothing is retargeted silently.

The library checks text only for paragraphs an operation touches. A user edit to another paragraph's text does not block the write. A change in paragraph count blocks every write. After a refusal, the caller re-reads the document. Layer 3 then keeps the ids of unchanged paragraphs, so a model can re-address its edits against the new snapshot without starting over.

The check and the write run inside one `Word.run`. That run includes one `context.sync()` round trip between the read and the write. A user edit made during that round trip would not be in the XML the library edited, and the body write would overwrite it. No test covers that window.

## API contract

The add-in sends a snapshot and gets back a proposal. The backend receives document content for inference, but it never reads or changes the live document. See [Data boundary](#data-boundary).

### Proposed endpoint

The proposal is a one-shot, stateless, non-streaming endpoint that replaces #314's `document-chat`. `document-chat` answers with citations that scroll to a paragraph. `document-edits` answers with edits, and approved edits appear in the document as tracked changes. The endpoint matches ADR 0032 decision 3: a skill-execute endpoint that returns structured redlines. The path is a placeholder.

The endpoint is an adapter into LQ.AI's existing execution machinery. It does not add a separate backend execution path. It maps the Word request onto LQ.AI's prompt assembly, skill execution, model routing and policy controls. It then maps the result onto the response type below.

`POST /api/v1/word-addin/document-edits`. The endpoint uses the same `authenticated_router` and `_active` auth that `document-chat` uses today.

**Request body (`DocumentEditsCreate`):**

```ts
{
  instruction: string;            // what the user asked, 1 or more characters
  document: ModelDocument;        // as described under "Model document"
  selection?:                     // the user's Word selection, pinned by the add-in
    | { id: string; kind: "text"; paragraph: string; find: string; occurrence: number }
    | { id: string; kind: "paragraphs"; first: string; last: string };
  skills?: string[];              // skill names, at most 16
  skillInputs?: Record<string, Record<string, unknown>>;  // input values per skill
  history?: {                     // earlier turns, oldest first, at most 40
    role: "user" | "assistant";
    text: string;
    edits?: { operation: DocumentOperationInput; outcome: "applied" | "rejected" | "failed"; reason?: string }[];
  }[];
  model?: string;                 // defaults to "smart"
}
```

**Response body (`DocumentEditsResponse`, 200):**

```ts
{
  content: string;                // Markdown explanation for the user
  proposal: {
    reason: string;               // one sentence on what the edits do
    operations: DocumentOperationInput[];   // the flat, id-addressed form; may be empty
  };
  errors: { operation: number; message: string }[];  // operations the server could not resolve
}
```

**Contract requirements.** Whatever execution path LQ.AI uses, the response must meet these requirements:

1. **A typed response.** The model's output must be constrained to the `DocumentEditsResponse` schema and validated against it before it is returned. Free text that the add-in would have to parse is not acceptable. The add-in can apply only operations whose kind and fields are known, so this requirement is not optional.
2. **Per-operation validation.** Each operation has the fields its `kind` requires. Each `paragraph`, `after`, `ref` and `selection` resolves in the request's `ModelDocument` or `selection`. An operation that fails goes into `errors` by position and stays out of `proposal.operations`.
3. **Restored text in operations.** When policy pseudonymizes the document for inference, the text in `find`, `replace` and `text` must come back restored. Otherwise a `replace` would fail to match, and a `rewrite` would write pseudonyms into the document. If text cannot be restored, the endpoint refuses the proposal instead of returning it unrestored.
4. **No server-side session state.** The add-in needs no second request to record an approval or resume a run. Whether the adapter records the run for audit or routing is LQ.AI's decision.
5. **A size bound.** A request body above the bound returns 422. #314 uses 300,000 characters for `document-chat`.

**Implementation options.** These are one way to meet the requirements with today's gateway. LQ.AI may choose others:

- Build the prompt in this order: the document instructions, the `ModelDocument`, then the skills. The document comes before the skills so the provider can cache it across skills. The selection, when present, goes into the user message as a `<context kind="selection">` tag with its id.
- Meet requirement 1 by forcing one tool call, `emit_document_edits`, whose arguments are `{ response, reason, operations }`, then validating with Pydantic. #314's `emit_answer` uses the same forced-tool pattern. Provider-native structured output would also meet it.
- Meet requirement 3 by setting `lq_ai_restore_tool_arguments: true` on the gateway request. Without the flag, the gateway rehydrates message content only. The gateway does not restore arguments longer than 65,536 characters (`_MAX_RESTORED_ARGUMENT_CHARS`), so the adapter must refuse such a proposal.
- Write nothing to `chats` or `messages`. The gateway writes its usual `inference_routing_log` row.

**As built (#827 increment 2).** `api/app/api/word_addin_edits.py` implements the endpoint. `skillInputs` and `history` were proposed on #827 as additions to the contract and await the maintainers' agreement there.

- **Skills** go to the gateway as `lq_ai_skills` and `lq_ai_skill_inputs`, the channel chat and enhance-prompt use, so the gateway assembles them and enforces their required inputs. A skill's required document input (type `document` or `file`, or a bare `document` entry) left empty is bound to the document in the request. Any other missing input is refused by the gateway with 400 `skill_input_missing`. One `skill.execute` span is emitted per skill, as in chat.
- **Prompt order.** The gateway puts the assembled skills ahead of the system message, so the document cannot come before the skills there. The messages are the system rules, then the earlier turns, then one user message holding the model document in a `<document>` element, the selection tag and the instruction.
- **Typed response.** The selected response must contain exactly one `emit_document_edits` call with a string `reason`, which may be empty for a response without edits. Its arguments are parsed strictly: a member named twice, `NaN` or `Infinity` is refused, because the gateway returns such arguments without restoring them. Arguments over 65,536 characters are refused when the request was pseudonymized. A refusal, and any other malformed output, is a 502.
- **Per-operation validation.** Every selector on one operation must identify the same target. A replacement that names a selection must also agree with its text and occurrence if supplied. A conflict produces an error at the original position and leaves valid operations available.
- **Audit.** One `word_addin.document_edits_proposed` row per proposal returned, with the model, skills, applied skills, paragraph, operation and error counts, and whether anonymization applied. It holds no document text. A request that fails writes no audit row; the gateway's routing log still records the inference.
- **Size bound.** The limit is 300,000 characters in compact JSON using the wire field names. Explicit empty or null values count. Defaults added for omitted fields do not. The endpoint returns 422 before inference for an oversized request, a repeated paragraph ID or an unknown selection paragraph.
- **Shared examples.** The backend and add-in check the same request, response and target combinations in `tests/fixtures/word_addin_document_edits/`. The examples cover both agreeing and conflicting selectors.
- **A remaining limit.** The gateway restores only pseudonyms the request assigned, where they stand as whole tokens. A pseudonym the model altered stays in the text as written, and the endpoint cannot detect it without the pseudonym table. The add-in's preview shows the text before the user approves it.

The server cannot run the full preview, because it has no copy of the document's XML. The add-in's `previewDocumentOperation` remains the authoritative check before approval.

**Add-in flow:**

1. Read the document: `readActiveWordForEditing`, then `toCommentedSnapshot`.
2. Send `toModelDocument(snapshot)` with the instruction, the selection and the skills.
3. Resolve each returned operation against the same snapshot with `toDocumentOperation`, then preview it.
4. Show the proposal. The user approves some or all operations.
5. Call `editActiveWordDocument(approved, author, snapshot.paragraphs.map(p => p.text))`.
6. If the library refuses because the document changed, re-read the document and send a new request.

Preview, approval and application happen locally. If stale content requires a new proposal, the add-in sends a new request.

**Apply outcome.** The add-in records the result of each apply in an engine-neutral form:

```ts
{
  applied: number[];                                  // positions in proposal.operations
  skipped: { operation: number; reason: string }[];   // rejected by the user, unresolved, or refused
}
```

For 1.0 the outcome stays in the add-in. Reporting it to LQ.AI, for audit or for a later turn, would be a separate integration decision.

### Multi-turn alternative (not proposed)

A multi-turn chat would use a streaming endpoint instead. The model would get three tools that run in the add-in: `read_document`, `read_selection` and `propose_document_edits`. The server would declare the tools but not implement them.

- `propose_document_edits` takes `{ reason, operations: DocumentOperationInput[] }` and requires approval. Its result is `{ applied, message?, skipped?: [{ operation, reason }] }`.
- The run pauses at `propose_document_edits`. The add-in shows the proposal, applies the approved operations, and sends a second request that resumes the run with the tool result.
- Each request carries the full model document.

This note does not propose this flow. Local approval and write-back do not need it. A multi-turn flow that resumes after an apply would be a separate integration decision for LQ.AI's agents and adapters. It would reuse the same snapshot, operation and outcome types.

The endpoint is in `docs/api/backend-openapi.yaml`, `IMPLEMENTED_ROUTES` and `EXPECTED_PATHS`. `document-chat` exists only on #314's branch, not on `main`; increment 3 moves the Word surface to `document-edits` and does not carry `document-chat` over.

## Behaviour already tested

The tests run in Node with Vitest against XML fixtures.

- **Edits** (`docxTrackedEdits.test.ts`): tracked replacements that keep run formatting; runs split mid-word; runs that start with a space; tabs and breaks written as elements; XML entities; refusal to split a surrogate pair; hyperlink wrappers and comment ranges kept around an edit; refusal to remove a field; writes into an empty paragraph, including `<w:p/>`; plain writes with no revision; refusal of a run the library cannot rewrite exactly.
- **Other authors' revisions** (`docxTrackedEdits.test.ts`): other revisions left unchanged; a deletion nested inside another author's insertion; another author's insertion split around a new insertion; the caller's own insertion changed in place with no new revision; revision ids numbered above existing ids.
- **Document operations** (`docxDocumentEdits.test.ts`): all four operations as tracked changes; inserted paragraphs that copy style and run formatting and drop the section break; refusal of operations against changed text, while other operations still apply; occurrence selection and the error for a missing one; refusal to edit and delete the same paragraph; paragraph deletion as a plain write.
- **Tables** (`docxDocumentEdits.test.ts`): reading-order numbering with cell positions; empty self-closing cells; deleting a cell's last paragraph empties it instead of removing the end-of-cell mark, for both tracked and plain writes.
- **Comments** (`docxDocumentEdits.test.ts`, `DocxToJson.comments.test.ts`): threads, replies and resolved state read against the paragraphs edits address; anchors across table cells; overlapping and point anchors; comment markers kept through a rewrite and a delete; warnings for missing bodies, ambiguous anchors and invalid dates; refusal of malformed comment XML.
- **Objects** (`docxDocumentEdits.test.ts`): edits around an equation that keep it; refusal to remove, add or copy an image, equation or field.
- **References and previews**: numbered-paragraph references built from parent labels and matched however the user writes them; previews that report the same error the apply step would raise.
- **In-order application** (`docxDocumentEdits.test.ts`, `WordDocx.test.ts`): overlapping operations on one paragraph that the batch call refuses; rebasing past earlier operations; skipping an operation an earlier one made impossible, with its reason; predicted texts that match the document read back; every operation failed when the document changed since it was read; no write when no operation can be made.
- **Purity** (`purity.test.ts`): the library imports only its own modules and `fast-xml-parser`, and never calls Word, Office or `fetch`.
- **Word adapter** (`WordDocx.test.ts`): Office.js is mocked. The tests confirm the adapter calls the shared parser and makes no writes on read. The tests do not establish how a real Word host behaves.

## Live-Word checks still open

Nobody has yet checked the following items in a running Word. Each item lists what the library assumes and what guards exist today.

1. **Table paragraph order for complex layouts.** The library assumes its order matches `body.paragraphs` for vertically merged cells, nested tables and empty self-closing cells. When it anchors a selection, layer 3 compares each end of the selection with `parentTableOrNullObject` and refuses a mismatch.
2. **Comment parts in `getOoxml()`.** `readActiveWordForEditing` expects `body.getOoxml()` to include `comments.xml` and `commentsExtended.xml`. If Word omits those parts, every comment reads as having no body. The fallback would read comment bodies through `body.getComments()`. That fallback is not built.
3. **Accepting a deletion that covers a whole comment's range.** The effect on the comment in Word is unknown.
4. **A document that ends in a table.** After a whole-body `insertOoxml`, Word may add a paragraph after the table. The caller re-reads after each write, so indexes stay correct, but nobody has observed this case in Word.
5. **The body's last paragraph mark.** The library tracks its deletion like any other paragraph mark. Word never removes the final mark, so accepting the deletion probably leaves an empty paragraph.
6. **A user edit during the write.** See the race described above.

Text boxes are a known mismatch rather than an open check. The library folds a text box's paragraphs into the anchoring paragraph's text. Word does not count them in `body.paragraphs` and leaves them out of that paragraph's text, so a selection in that paragraph may not match.

## Limits

**Current limits** that further work could remove:

- Images and equations reach the model only as placeholders. Their content does not enter inference.
- Footnotes and endnotes are not included. The library does not read `footnotes.xml` or `endnotes.xml`, so the model does not see their text and no operation can edit them. A footnote reference in the body adds no characters to the paragraph text, and edits around it keep it in place. Reading and editing footnotes and endnotes is future work.
- Comments are read-only. The library cannot add, answer or resolve comments.
- Newer comment parts (`commentsExtensible.xml`, `commentsIds.xml`) are not read.
- Comment images do not load their own media relationships.

**Design limits** that come from the approach:

- An edit cannot span two paragraphs. A merge or split is a delete plus an insert.
- The library edits only the main body. Headers, footers and text boxes are out of scope.
- Images, equations and fields can stay in place. The library refuses to edit, add, copy or move them.
- The adapter writes back the whole body, not a range.
- The library refuses rather than guesses. It refuses edits that overlap, split a character, remove an object, insert placeholder text, or touch a run holding content other than text, tabs, breaks and a few zero-width elements.

## Dependencies

The library pins `fast-xml-parser` to 5.12.1 in `word-addin/`. The table lists the parser and seven transitive packages checked for this upgrade.

| Package | Version | Licence |
|---|---|---|
| `fast-xml-parser` | 5.12.1 | MIT |
| `@nodable/entities` | 3.1.0 | MIT |
| `fast-xml-builder` | 1.3.2 | MIT |
| `path-expression-matcher` | 1.6.2 | MIT |
| `xml-naming` | 0.3.0 | MIT |
| `is-unsafe` | 2.0.3 | MIT |
| `strnum` | 2.5.1 | MIT |
| `anynum` | 1.0.1 | MIT |

Only the parser is pinned. Check the resolved tree before release. The dependency stays in the add-in. The shared contract does not depend on it.

Since [5.12.0](https://github.com/NaturalIntelligence/fast-xml-parser/pull/911), the parser reports offsets in the original XML, including CRLF line endings. `docxXml.ts` uses those offsets directly. Run the Flat OPC tests before changing the pin to verify that replacing one part preserves the rest of the package byte for byte.

### Why a parser with source positions

The library does not rebuild the document from a parsed tree. It parses `document.xml` to find each paragraph's start and end offsets in the original string, then splices only the rewritten paragraphs back into that string. Everything else, including other authors' revisions, bookmarks, comment ranges, unknown markup and whitespace, stays byte for byte. That needs a parser that reports where each element starts and ends in the source. `fast-xml-parser` does, through `captureMetaData`.

The parser runs with DTDs and entity declarations refused before parsing, and with tag and attribute values left as strings.

### Engine evaluation

#827 asks for the custom engine to be compared with existing approaches. This is the comparison so far. Performance has not been measured.

| Approach | Preserves unrelated content | Tracked changes attributed and previewable | Runs without Word | Fits the data boundary | Notes |
|---|---|---|---|---|---|
| This library (`fast-xml-parser` with source offsets) | Yes. Untouched XML is kept byte for byte | Yes. `w:ins` and `w:del` with a chosen author and date, previewed through the same code that applies them | Yes. Node tests against XML fixtures | Yes. Runs in the add-in | Adds a parser dependency. Edits only the main body |
| Office.js range edits with tracking on (`search`, `insertText`) | Yes. Word makes the edit | Word records the revisions under the Office user's name. No preview without writing | No. Needs a Word host, so it can't be unit-tested | Yes | One round trip per range. A word-level diff becomes many range operations |
| Browser `DOMParser` and `XMLSerializer` | No guarantee. Re-serializing the whole part can change namespaces, whitespace and attribute order | Possible, with the same `w:ins` and `w:del` code | Needs a DOM, such as jsdom, in Node | Yes | No dependency, but no source offsets for splicing |
| Server-side libraries (such as python-docx) | Varies | Varies | Yes | No. The backend would need the document's XML, which the data boundary rules out | — |
| JavaScript `.docx` generators and converters | Not applicable | Not applicable | Yes | Yes | The ones reviewed create new documents or convert to HTML. None edits an existing body with tracked changes |

The engine stays behind the adapter and the contract. Replacing it later would not change the snapshot, operations or apply outcome.

## Plan

The work builds on #314, which this note proposes as the canonical lane. #314 already has the add-in shell, sign-in, the version handshake and a document-grounded endpoint. The steps below adapt #314 to the redline slice. No step depends on the agent harness.

1. Add layers 1 and 2 to `word-addin/` with their tests, ahead of the lane decision and before any change to the chat UI. The step changes no user-facing behaviour.
2. Add layer 3, and agree the `document-edits` contract in `docs/api/backend-openapi.yaml`. LQ.AI implements the endpoint as an adapter into its execution machinery. Remove `document-chat` and its citations. Built in #827 increment 2, apart from removing `document-chat`, which is not on `main`.
3. Change #314's Chat tab to show proposed edits and write the approved ones into the document as tracked changes. Built in #827 increment 3 as a draft on #314's shell, pending the lane decision on #697. The add-in calls `document-edits` only; `document-chat` is not carried over.

## Open questions for the maintainers

1. Which LQ.AI execution entry point should the `document-edits` adapter wrap? ADR 0032 decision 3 names skill execution. Whichever entry point it wraps must meet the typed-response requirement.
