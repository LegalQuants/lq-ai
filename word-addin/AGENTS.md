# word-addin: notes for coding agents

Read the root [`CLAUDE.md`](../CLAUDE.md) first. Its rules on decision routing, tests, documentation, dependencies and DCO sign-off apply here. This file covers what is specific to `word-addin/`.

## What this package is

`word-addin/` is the LQ.AI task pane add-in for Microsoft Word. The add-in runs inside Word's embedded browser through Office.js. The add-in signs in to a self-hosted LQ.AI deployment and calls that deployment's FastAPI backend (`api/`). The add-in never calls a model provider directly. Model calls go from the backend through the Inference Gateway.

The production build writes to `../web/static/word-addin/`. The `web` service (the OpenWebUI fork) serves those files as static assets at `/word-addin/`. The add-in does not share code with `web/`.

`manifest.xml` is a template. The admin endpoint `GET /api/v1/admin/word-addin/manifest` fills in `{{ DEPLOYMENT_ORIGIN }}` and the other tokens. `api/app/data/word_addin_manifest.xml` holds the backend's copy, and the two must match.

## Stack

| Concern | Tool |
|---|---|
| UI | React 19, Mantine 9, Tabler icons |
| State | jotai |
| Bundler and dev server | Vite ([ADR 0022](../docs/adr/0022-word-addin-vite-over-webpack.md)) |
| Tests | Vitest with jsdom |
| Lint and format | ESLint (`.eslintrc.cjs`) and Prettier (`.prettierrc`) |
| Backend client | `@hey-api/openapi-ts`, generated from the backend's OpenAPI spec |
| Markdown rendering | `react-markdown` with `remark-gfm` |
| Chat composer | TipTap through `@mantine/tiptap` (`RichTextEditor`, no toolbar) |
| Word XML parsing | `fast-xml-parser`, pinned to 5.11.2 |

The add-in has no tRPC layer and no Node server of its own. Every server call is an HTTP request to the LQ.AI backend under `/api/v1`.

## Commands

Run these from `word-addin/`.

| Command | Purpose |
|---|---|
| `npm install` | Install dependencies. Keep `package.json` and `package-lock.json` in sync. |
| `npm run openapi-ts` | Regenerate `src/generated/` from the running backend. |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run lint` / `npm run lint:fix` | ESLint over `src/`. |
| `npm run format` / `npm run format:check` | Prettier over `src/`, the HTML entry files and `manifest.xml`. |
| `npm test` | Vitest, single run. |
| `npm run build` | Production build into `../web/static/word-addin/`. |
| `npm run dev-server` | Vite on `https://localhost:3001/word-addin/`, with `/api` proxied to `http://localhost:8000`. |
| `npm run manifest:dev` | Write `manifest.dev.xml` (gitignored), pointed at the dev server. |
| `npm run start:dev` | Render the dev manifest and sideload it into Word. |
| `npm run validate` | Validate `manifest.xml`. |

`word-addin/README.md` covers the one-time dev certificate setup and the manual sideload path on macOS.

## The generated backend client

The add-in calls the backend through a client that `@hey-api/openapi-ts` generates from the backend's OpenAPI spec. `openapi-ts.config.ts` reads the spec from a running server:

```ts
input: `${process.env.LQ_AI_OPENAPI_URL ?? "http://localhost:8000"}/openapi.json`,
```

Regeneration therefore needs the `api` container running. Set `LQ_AI_OPENAPI_URL` for a different port. Regenerate after any backend change to an endpoint the add-in calls, and commit the result with the change. Do not edit `src/generated/` by hand.

`src/generated/` is committed today. ESLint ignores the directory. Whether the directory stays committed is an open item on #314.

| File | Contents |
|---|---|
| `sdk.gen.ts` | One function per operation, named from the `operationId`, for example `loginApiV1AuthLoginPost`. |
| `types.gen.ts` | Request types (`<Name>Data`), response types by status (`<Name>Responses`, `<Name>Errors`) and every named schema. |
| `client.gen.ts` | The shared `client` singleton. |
| `client/`, `core/` | Runtime code. Import from here only for the SSE reader. |

### Wiring every call needs

- **Base URL.** `client.gen.ts` holds the generation-time URL. `src/taskpane/auth.ts` calls `client.setConfig({ baseUrl: deploymentOrigin() })` once at module load. Do not call `setConfig` elsewhere.
- **Bearer token.** No interceptor adds the token. Pass `headers: { Authorization: \`Bearer ${token}\` }` on each authenticated call. Generated calls have no automatic refresh on a 401. `services/apiClient.ts`'s `authenticatedFetch` does have one.

### Call shape

```ts
const { data, error, response } = await listSkillsApiV1SkillsGet({ headers });
```

Generated calls do not throw by default. A 4xx, a 5xx and a network failure all arrive in `error`. Use `response.status` to branch on status codes. See `login()` in `src/auth/AuthContext.tsx` for an example.

### Response types

A generated response type is only as exact as the backend handler's `response_model`. Handlers without one generate `unknown`, for example `GET /skills` and `GET /models`. For those endpoints, `docs/api/backend-openapi.yaml` is the schema reference, and the hand-written types in `src/lib/` are the types the code uses.

### Streaming

`core/serverSentEvents.gen.ts` exports `createSseClient<TData>()`, but no generated function uses it. The backend's spec does not declare `text/event-stream` for streaming endpoints. To read a stream, import `createSseClient` from `@/generated/core/serverSentEvents.gen`, type it with a hand-written event union, and build the request by hand. Set `sseMaxRetryAttempts: 0` for chat generations. A retry starts a second generation instead of resuming the first.

### Which services use it

`auth.ts`, `AuthContext.tsx`, `skillClient.ts`, `modelClient.ts`, `playbookClient.ts`, `tierClient.ts` and `versionClient.ts` call generated functions. `documentEditsConnection.ts` calls `POST /api/v1/word-addin/document-edits` through the hand-written `apiRequest` in `services/apiClient.ts`, which refreshes an expired token. Move a service to the generated client when you next change it.

## Project structure

```
word-addin/
├── manifest.xml              Office manifest template
├── taskpane.html             Task pane entry
├── commands.html             Ribbon command entry
├── openapi-ts.config.ts      Client generator config
├── vite.config.ts            Build, dev server, /api proxy
├── vitest.config.ts          Test config (repeats the @ alias)
├── scripts/
│   └── render-dev-manifest.js
├── assets/                   Manifest icons
└── src/
    ├── taskpane/             Entry (taskpane.tsx), the app shell (App.tsx), auth.ts, theme, CSS
    ├── commands/             Ribbon command handlers, docxHelper.ts (paragraph reads)
    ├── auth/                 AuthContext and the Login screen
    ├── components/           Shared, reusable components
    │   ├── Icon.tsx          Icons by meaning (Icon.Stop), on Tabler
    │   └── chatPanel/        ChatPanel<T>: the generic chat panel and its parts
    ├── features/             Larger components for one feature
    │   ├── addinChat/        AddinChatPanel<T>: ChatPanel<T> plus the open Word document
    │   ├── settings/         The Settings tab
    │   └── skills/           Skill commands and the skills row
    ├── lib/                  Pure types and functions, no React
    │   ├── chat/             The chat panel's data types and conversation steps
    │   ├── docx/             The redline library: Word XML in, tracked changes out
    │   └── liveDocument/     The document the model sees, its operations, selection anchoring
    ├── word/                 Every Office.js call the redline library needs
    ├── services/             Backend calls, one client object per area
    ├── hooks/                React hooks
    ├── generated/            Generated backend client (do not edit)
    ├── store.ts              Every jotai atom
    ├── actions.ts            Cross-cutting UI actions
    └── global.d.ts           Compile-time globals such as __ADDIN_VERSION__
```

Tests sit in `__tests__/` beside the code they test, for example `src/lib/__tests__/` and `src/services/__tests__/`. Vitest only collects files that match `src/**/__tests__/**/*.{test,spec}.{ts,tsx}`.

## The chat panel and the redline library

The chat panel talks to `POST /api/v1/word-addin/document-edits` (#827). The pieces, from the bottom up:

- **`lib/docx/`** reads Word's Flat OPC package (`body.getOoxml()`) into the internal representation (Jxml) and applies document operations (`replace`, `rewrite`, `insertParagraph`, `deleteParagraph`) as `w:ins` and `w:del` tracked changes. The functions are pure. `editDocumentXml` checks the paragraph count and the text of every touched paragraph before it writes, and throws on any mismatch. The library reads XML only. It does not open `.docx` files.
- **`word/`** makes the Office.js calls. Every write to the body goes through `editActiveWordBody(author, edit)` in `WordDocx.ts`: one `Word.run` reads the Flat OPC package, builds the revision (author, date to the second, ids above every `w:id` in the package), passes the parts to `edit`, and writes the returned `document.xml` back with change tracking off, restoring the tracking mode even when the write fails. `replaceFlatOpcPart` (`lib/docx/flatOpc.ts`) puts the part back at the position it was read from. An edit that returns nothing or unchanged XML writes nothing. A new kind of edit is another pure function in `lib/docx/` that takes the parts and the revision it is given. Nothing else calls `insertOoxml`.
- **`lib/liveDocument/`** turns the document into what the model sees and reads back what it proposes. `snapshot.ts` reads the paragraphs and comments; `modelDocument.ts` gives paragraph blocks with ids that stay stable while the text is unchanged, list refs, table-cell coordinates and comment threads; `operations.ts` parses the model's id-addressed operations and resolves them to paragraph indexes; `selection.ts` pins a selection to the paragraphs it covers; `documentEdits.ts` holds the `document-edits` wire types and parses the response. Every request carries the whole model document.
- **`lib/chat/`** holds the panel's data types (messages and their parts, tools, `ChatConnection`, context items, chips) and the pure conversation steps in `chatRun.ts`. `documentEditsTurn.ts` maps a panel request to a `document-edits` body (selection chip, history with each earlier operation's outcome, skills, model) and the response back to panel events: the reply text, then one `propose_document_edits` tool call.
- **`components/chatPanel/`** is `ChatPanel<T>`, generic over the business object `T`. A `ChatDomain<T>` says how `T` is described to the model (`toContext`), which tools may propose changes (`createTools`), and how a proposal is checked (`validate`). `useChatSession` runs the turn in the add-in: it sends the request through the parent's `connection`, runs the tools the model calls, waits for the user's Apply or Reject on a tool with `needsApproval`, and sends the results back for the model's next step.
- **`features/addinChat/`** is `AddinChatPanel<T>`: `ChatPanel<T>` with the open document added through `withLiveDocument`, a selection chip, and the approval card for the edit tool. `DocumentEditProposal` is a table with one row per operation: the user can uncheck a row, apply one row on its own, and see which changes are missing from the document after the write. Later rows are resolved against the document the proposal was made for and rebased past the rows already applied. Search and replace is not offered to the model, matching ipbasis.

`ChatConnection.send(request, signal)` returns an async iterable of `text`, `thinking`, `tool-call` and `error` events. `services/documentEditsConnection.ts` implements it with one `document-edits` call per user message and `continuesAfterTools: false`: the server writes the model's instructions, the add-in sends facts, and the approval card and the in-order apply stay local. The server never sees a tool result; what happened to each operation reaches it as `history` on the next message. See `docs/proposals/word-redline-library.md`. `useChatSession.test.tsx` shows a scripted connection.

**Skills and enhance in the Chat tab.** `taskpane/DocumentChatTab.tsx` passes `ChatPanel` three things beyond the domain: `commands` (one "/" command per skill, from `features/skills/useSkillCommands.ts`), `composerHeader` (`features/skills/SkillsRow.tsx`, the skills in use as pills, each with a popover form for its inputs), and `enhance` (the composer's sparkle button, over `POST /enhance-prompt` through `services/enhancePromptClient.ts`, on the `fast` alias or, without one, the chat's model). Skills on the row go with the next message and, unless Settings' "Keep skills on" is set (`keepSkillsOnAtom`, off by default as in the web app), the row clears once the reply comes back: `services/documentEditsConnection.ts` sends their names as `skills` and their input values as `skillInputs`, which document-edits forwards to the gateway as `lq_ai_skill_inputs`. `lib/skillInputs.ts` resolves the values; a required `document` input left empty is left out, and the server binds it to the open document, and any other required input left empty stops the send with a message naming it. Skills, models and skill inputs load through `apiRequest`, which refreshes an expired token; the generated calls don't.

Approval is a UI step. The connection never sees a pending approval, only the tool's result once the user has decided.

**`fast-xml-parser` is pinned to 5.11.2.** Version 5.12.0 changes the element position metadata that `lib/docx/docxXml.ts` relies on, and two Flat OPC tests fail with "Cannot locate XML opening tag". Run `npm test` before changing the version.

## Conventions

### Imports

Use the `@/` alias for any import outside the current directory, for example `@/store`, `@/lib/types` or `@/services/skillClient`. Use a relative import only for a file in the same directory. The repo's `.vscode/settings.json` sets auto-imports to the non-relative form.

### `src/lib/`

`src/lib/` holds shared, pure code: wire-type mirrors (`types.ts`), the chat panel's types and steps (`chat/`), the redline library (`docx/`), the model document (`liveDocument/`), mappers, and selection and comparison logic (`models.ts`, `version.ts`, `skillInputs.ts`).

Code in `src/lib/` is free of React. Files there are `.ts`, never `.tsx`. `src/lib/__tests__/purity.test.ts` enforces the rules in this section. Code there does not import `react`, `react-dom`, Mantine, Tabler icons, jotai, or anything from `components/`, `features/`, `store.ts`, `actions.ts` or `services/`. Code there does not fetch and does not call Office.js. A type that both `lib/` and a component need lives in `lib/`, and the component imports it from there. Each module gets unit tests in `src/lib/__tests__/`.

### State

- Every jotai atom lives in `src/store.ts`. Other files import atoms from `@/store` and define none.
- An atom is for data that more than one component reads. Data loaded once and read in many places belongs there, such as `skillsAtom` and `modelsAtom`. The result of a single lookup stays in the calling component's `useState`. A shared "last fetched" atom lets two concurrent lookups overwrite each other.
- `src/actions.ts` holds UI actions that belong to no single service, such as `setComposerDraft` and `showNotification`. Actions for one area stay on that area's service object, such as `skillClient.toggleSelected()`.

### Services

Each file in `src/services/` exports one object per backend area, such as `skillClient` and `documentEditsConnection`. Each object holds only the members its area needs. One-time startup loads are separate functions that run at module load, such as `loadSkills()`. New service code calls generated functions, not `apiRequest`.

### Components

- Use Mantine components. Do not build styled `div` trees where a Mantine component exists.
- Do not extract a component that is used once unless it combines state and behaviour across boundaries.
- Place components in two directories:
  - `components/` holds shared, reusable components. A component here takes its data through props. It does not know which feature uses it.
  - `features/{feature}/` holds the larger components that implement one feature, such as `features/addinChat/`. A feature component may read atoms and call services. Features do not import from each other. Code that two features need moves to `components/` or `lib/`.
- `taskpane/` holds the entry point and the app shell (`App.tsx`), which composes the features.
- `components/` contains files that nothing imports today: `AppPopover.tsx`, `DeepLinkCard.tsx`, `Debug.tsx`, `Footer.tsx`, `Header.tsx` and `PillAutocomplete.tsx`.

### Theme

The add-in follows the web shell's ADR 0045 scheme ([`docs/adr/0045-lq-ai-shell-redesign.md`](../docs/adr/0045-lq-ai-shell-redesign.md)), light only. `src/taskpane/theme.ts` holds the Mantine theme and `src/taskpane/taskpane.css` the same values as `--lq-*` variables; both copy `web/src/lib/lq-ai/styles/practice.css`, so change them together when the web tokens change.

- The primary colour is `ink` (near-black). Use the theme default rather than passing `color`.
- `governance` (orange) is for the model tier, privileged matters and Trust & Privacy only. `red` is for errors and destructive actions only.
- Info and warning are neutral (`gray`) with an icon (`Icon.Info`, `Icon.Warning`). There is no success colour.
- Do not hard-code corner radii. Buttons, action icons and badges default to pills; other components take the theme's radii (12 px inputs and menus, 16 px cards, 24 px the composer).
- Icons are Tabler line icons through `components/Icon.tsx`, never emoji.

### Office.js

Office.js loads from Microsoft's CDN at runtime and is not bundled. The `office-js` type package provides the types, and `.eslintrc.cjs` declares `Office`, `OfficeExtension` and `Word` as globals. Calls to Word for the redline library go in `src/word/`, nowhere else. Tests mock Office.js per test with `vi.stubGlobal`. Do not load the Office.js library in tests.

## Known state

- `npm run typecheck` reports 7 unused-variable errors (TS6133) in `App.tsx`, `Composer.tsx`, `ChatPanel.tsx`, `Debug.tsx` and `PillAutocomplete.tsx`.
- `npm test` has one failing case: `parseVersion > treats non-numeric trailing segments as zero` in `src/lib/__tests__/version.test.ts`.
