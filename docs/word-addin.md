# Word Add-In

## Scope

In the experimental pane, ask about the open document, request an edit or choose a
skill from the `/` menu.

### Turn it on

1. **Check the image or build the pane.** The [release workflow](../.github/workflows/release.yml)
   builds the pane into `web` for the release proxy at `/lq/api/v1`. The first published tag
   containing it is `v0.10.0` ([what was checked](releases/v0.10.0.md#verification-scope)).
   Use that tag or a later one for all four images. For a source install, an image without the pane
   or a different API path, [build the pane and web app together](../word-addin/README.md#build).
2. Serve the app, pane and API on **one HTTPS origin** reachable from Word. Terminate TLS
   in front of the release proxy. In the deployment's `.env`, set
   `LQ_AI_WORD_ORIGIN=https://lq.example.com` using your own lowercase hostname. Include
   a non-default port, but omit `:443`, paths and trailing slashes.
3. **Recreate the API container** with the same Compose files, project and environment
   options used for installation. For the standard release stack run
   `docker compose -f docker-compose.release.yml up -d api`. A restart keeps the old value.
4. Check that `/word-addin/taskpane.html` and `/word-addin/commands.html` load their own
   scripts and assets. Confirm the public [version check](#version-handshake-m3-b8) at
   `/lq/api/v1/word-addin/version` (adjust for your API path) returns JSON with the exact
   HTTPS task pane URL. A web app fallback page can also return HTTP 200.
5. Open **Admin → Word add-in**, generate the unsigned manifest and check its URLs before
   [installing through Microsoft 365](#operator-sideload-flow). Test sign-in and sign-out
   with a test account and a disposable document before assigning the add-in widely.

### What each message sends

**Selecting or pasting a passage does not limit what Word sends to LQ.AI.**
Each message includes supported paragraph text from across the open document,
markers for tracked changes, available comments and replies, your instruction,
and any skills you selected with their inputs. See [ADR 0032](adr/0032-word-add-in-1.0-slice.md).

The pane includes conversation text from up to 40 recent messages. It leaves out
earlier selection attachments, replies containing proposals or edit errors, and the
record of edits you applied or rejected. Text you applied can appear in the next
document snapshot.

**Regenerate** reuses the last message’s submitted skills and values. It leaves the
next draft alone, even if you have edited a field or removed a skill. Send a new
message to use different inputs. Use `/clear` to discard the conversation and skill row.

### Selections and tracked edits

Before sending or regenerating, the pane rereads Word and checks any attached selection.
If the check fails, it keeps your draft and previous answer. Reselect the passage in
Word or remove the selection before sending. After switching accounts in an open pane,
select the passage again to attach it. Word may still highlight the previous selection.

Applying one row writes a tracked change immediately. Rejecting the remaining rows
leaves earlier changes in place. If an earlier row changed a paragraph, the pane skips
a later rewrite or deletion of that paragraph. Ask for a fresh proposal to review
the combined change. The pane skips edits that would delete text covered
by a visible comment anchor. Accepting such a deletion in Word can remove the comment.
Review those passages manually. Office may omit comment data from the document it
provides. Review revisions in Word to accept or reject them.
For a pending replacement, **Show** follows the same occurrence as **Apply**.
If Word cannot confirm the exact match, the pane warns you and leaves the selection
alone. Review the paragraph before approving the edit.

If you see **Unverified**, inspect the changes in Word before proceeding. **Check
again** rereads the document without repeating the write. After an interrupted write,
check the Track Changes setting in Word and restore it if necessary. The pane must
confirm both the original mode and the expected text before you can send a message
or use `/clear` to start a new conversation.

## Architecture

The add-in is a standard Office.js task pane add-in: a manifest that
registers a ribbon button + a hosted HTML/JS bundle Word loads into a
sandboxed iframe when the user opens the pane.

| Piece | Where | What it is |
|---|---|---|
| Manifest | [`word-addin/manifest.xml`](../word-addin/manifest.xml) | Office Add-in **XML 1.1+** manifest template. Registers the `TabHome` ribbon button + the task-pane URL. Carries four `{{ DOUBLE_BRACE }}` tokens substituted at install time. |
| Task pane shell | [`word-addin/src/taskpane/`](../word-addin/src/taskpane/) | React + TypeScript. [`word-addin/taskpane.html`](../word-addin/taskpane.html) (project root, Vite multi-page entry) is the page Office loads; `taskpane.tsx` mounts `App.tsx`. |
| Commands | [`word-addin/src/commands/`](../word-addin/src/commands/) | Office.js ribbon command surface. No commands wired in M3; feature work lands here. |
| Bundler | [`word-addin/vite.config.ts`](../word-addin/vite.config.ts) | Vite ([bundler proposal](proposals/word-addin-vite-over-webpack.md)). Bundles straight to `web/static/word-addin/`. |

The XML manifest — not the JSON unified manifest — is the production
path for v0.3.0 per **Phase B Decision B-2**: the JSON unified manifest
was still in preview for Word as of early 2026. Migration to the unified
manifest is a deferred follow-on once it reaches GA for Word.

The web app and the pane use one FastAPI deployment. The [generated contract](api/backend-openapi.generated.yaml)
lists Word routes under `/api/v1`. Use the configured public API mount for
requests. The [manifest and version routes](../api/app/api/word_addin.py) handle
installation and compatibility. After the [app handoff](#handoff-and-revocation)
and a successful protected check, the pane uses
[`POST /api/v1/word-addin/document-edits`](../api/app/api/word_addin_edits.py)
for answers and proposals. Word applies approved edits locally.

### Bundle hosting

The deployment serves the bundle at the manifest's `SourceLocation`,
`{deployment_origin}/word-addin/taskpane.html`. See the
[release packaging proposal](PRD.md#39-word-add-in-m3). Downloading a
manifest or receiving a version response does not install or verify the bundle.

---

## Unsigned-manifest install path

This is the install path that verifies in M3. The operator generates a
manifest from the admin UI and sideloads it via Microsoft 365 Admin
Center.

### Admin-side manifest generation

`GET /api/v1/admin/word-addin/manifest` (admin-only,
[`get_manifest`](../api/app/api/word_addin.py)) renders the template and
returns `application/xml` with a `Content-Disposition: attachment`
header so the browser downloads `lq-ai-word-addin-manifest.xml` rather
than rendering it inline.

The template carries four `{{ TOKEN }}` placeholders. Rendering is a
pure function ([`render_manifest`](../api/app/api/word_addin.py),
separated from the handler so unit tests cover every substitution path
without the app). The token regex tolerates extra whitespace inside the
braces but treats token names as case-sensitive `[A-Z_]+`:

| Token | Source | Default |
|---|---|---|
| `ADDIN_ID` | Freshly generated `uuid4` per invocation when not overridden — each install is uniquely addressable in the M365 catalog. | new GUID |
| `DEPLOYMENT_ORIGIN` | Optional `deployment_origin` query parameter. | `LQ_AI_WORD_ORIGIN`, then forwarded headers and the request URL only if the setting is empty. |
| `DEPLOYMENT_DISPLAY_NAME` | `display_name` query param. Surfaced in Word's ribbon + GetStarted message. | `LQ.AI` |
| `PROVIDER_NAME` | `provider_name` query param. The `ProviderName` M365 Admin Center surfaces. | `LegalQuants` |

`render_manifest` **raises `ValueError` on an unknown token** — if the
template drifts to reference a token the renderer doesn't supply,
generation fails loudly rather than emitting a half-substituted
manifest. The rendered output is fixed at `<Version>1.0.0.0</Version>`
(the manifest version is separate from the bundle and deployment versions).

### Deployment-origin resolution

[`_resolve_deployment_origin`](../api/app/api/word_addin.py) derives the
origin baked into the manifest, in preference order:

1. An explicit `deployment_origin` query param — lets one ops team
   generate a manifest for a different deployment than the one serving
   the admin UI.
2. `LQ_AI_WORD_ORIGIN`. This keeps the public URL on HTTPS even when the
   release proxy reports HTTP behind a TLS terminator.
3. Only if that setting is empty, `X-Forwarded-Proto` and
   `X-Forwarded-Host` or `Host` from the proxy.
4. The request URL's scheme and host.

**Upgrading with multiple hostnames.** Previously a request through
`https://alias.example` could supply that hostname by default. With
`LQ_AI_WORD_ORIGIN=https://primary.example`, a blank form field and the public
version check now return URLs on `primary.example`. To generate XML for a
different deployment, enter its HTTPS origin or supply `deployment_origin` in
your automation. Verify the target's sign-in setting before assignment.
The override affects only the XML. It cannot authorize a second origin.

An empty setting disables Word sign-in. An invalid nonempty setting also disables
sign-in and returns HTTP 503 on the public version check and on manifest downloads
without an override. Correct the value and recreate `api` before continuing.

### Template sync

The template is bundled into the api image at
`api/app/data/word_addin_manifest.xml` and loaded at request time via
`importlib.resources` ([`_load_manifest_template`](../api/app/api/word_addin.py)).
The source of truth is the sibling `word-addin/manifest.xml`; a sync
test in `api/tests/test_word_addin_endpoints.py` asserts the two files
match byte-for-byte so any change to the add-in's manifest flows into
the api package.

### Operator sideload flow

Per [`word-addin/README.md`](../word-addin/README.md):

1. Admin UI → **Admin → Word add-in** → **Generate manifest** (downloads
   the rendered XML).
2. Microsoft 365 Admin Center → **Settings → Integrated apps → Upload
   custom apps** → **Office Add-in** → upload the manifest.
3. Assign to users / groups.
4. Users see the branded button appear in Word's Home ribbon within a
   few minutes (Office checks the catalog on Word startup).

Microsoft 365 may warn that the manifest is unsigned. Verify the deployment
address and the source of the manifest before assigning the add-in.

---

## Sign-in

Choose **Sign in to LQ.AI**. The main app opens in an Office dialog on your
deployment. Sign in there, complete any MFA challenge, enrollment or required
password change and confirm the account with **Continue to Word**. After a
password change, sign in again with the new password. The task pane has no
credential fields. Cancel or close the window to abandon the attempt. If you
see an unexpected address or account, cancel and contact your administrator.

### Deploy the three components together

1. Apply migration `0083` and set the API's `LQ_AI_WORD_ORIGIN` to the exact
   external HTTPS origin, for example `https://lq.example.com`. Include a
   non-default port. Omit the path and trailing slash. An empty setting disables
   handoff. Forward the browser's Origin header unchanged.
2. The release workflow builds web and Word with `/lq/api/v1`. For your
   own image, build both with the same public `PUBLIC_LQ_AI_API_BASE_URL`. Serve
   the app login, Office bundle and public API on that origin. Allow the main
   login page to load Microsoft Office.js in dialog mode. Retire older bundles and cached login pages together. Exclude request
   bodies, credentials and dialog messages from diagnostic logs.
3. Use a host with the [Office Dialog API](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/dialog-api-in-office-add-ins)
   supporting DialogApi 1.2 and DialogOrigin 1.1, secure random generation and
   Web Crypto. Unsupported hosts and missing message origins stop sign-in.
   Check cancellation, sign-in and sign-out on a disposable document. Obtain
   human security review before merging or enabling this change.

Before reading Word or watching the selection, the pane checks access by requesting
the protected model catalog. An empty catalog is valid. If the check fails, use
**Try again** or **Sign out**. If the first Word read fails, **Try again** repeats
that read.

### Token storage and lifecycle

- Word panes sharing the same origin and browser storage share one login in
  `localStorage` under `lq-ai-word-addin-session`. Legacy app credentials are discarded
  and require a fresh sign-in.
- A protected model lookup must succeed before the pane reads the document or
  monitors selection. At the verified access deadline, the pane pauses those
  reads, **Show**, **Send** and **Apply**. It checks again on wake and inside
  delayed Office callbacks. **Try again** renews credentials if necessary and
  verifies the same login. Pending review survives this pause. A write already
  in progress still attempts to restore tracking. If its result is uncertain,
  use **Check again** to verify the text and original mode without writing again.
- The generated client interceptor routes calls to the public API mount and
  adds the Word bearer on protected calls. It never retries a 401. The pane’s
  `authenticatedFetch` path can refresh and retry once for the same login.
  Web Locks coordinate rotation. Another pane’s rotation alone cannot extend
  the verified deadline. Send and Regenerate each use the access verified in
  the originating pane at the time of the click. If it expires while preparing
  a request, waiting for refresh or reading a reply, the pane stops that turn.
  After verifying access, explicitly submit the request again.
  A terminal 401 closes the affected chat. **Try again** checks access without
  resending a message or applying an edit. Without Web Locks, sign in again
  when credentials expire.
- Signing out clears the session, chat, skill selections, field values and account
  catalogs, then requests server-side revocation. Display preferences are retained.
  A new sign-in, including in another pane, requires a fresh access check.

### Handoff and revocation

The [pane](../word-addin/src/auth/wordDialog.ts) opens `/lq-ai/login?word=1`.
The [login window](../web/src/lib/lq-ai/auth/wordDialog.ts) uses memory for its
app login. Both ends check the exact message origin and target. The pane sends
a fresh state and [PKCE S256 challenge](https://www.rfc-editor.org/rfc/rfc7636.html#section-4)
after the ready message. It keeps the verifier in memory. The attempt lasts
five minutes. The [API](../api/app/api/word_auth.py) binds a 60-second code to
the state, challenge, fixed login callback, origin and authenticated login.
The dialog returns just the code and state with a message type. The pane
redeems the code once via POST. A lost response requires a new sign-in.

These four JSON operations use the same public mount as the rest of the API.

| Route | Caller and effect | Audit action |
| --- | --- | --- |
| `POST /api/v1/word-addin/auth/authorize` | The app confirms the account and issues the bound code. | `word_addin.authorize` |
| `POST /api/v1/word-addin/auth/exchange` | The pane presents the code and verifier once for a Word session. | `word_addin.exchange` |
| `POST /api/v1/word-addin/auth/refresh` | The pane redeems a one-use refresh token and rotates both tokens. | `word_addin.refresh` |
| `POST /api/v1/word-addin/auth/logout` | The pane revokes the active grant with its stable logout handle. | `word_addin.logout` |

Each change and its audit record commit together. The event identifies the
actor and issuing session using standard request metadata. It contains no
grant secrets or request payload. Denied exchanges, replays and repeated
logout without a change produce no success event.

Word receives opaque credentials for the model and skill lists, skill input
definitions, prompt enhancement without saved chat history and document edits.
Refresh rotates the access and refresh tokens. The app's absolute and idle
timeouts apply. Word sign-out uses a separate revocation handle that survives
rotation. It leaves other app sessions alone. Offline sign-out can only clear
the local session. App-wide logout or credential changes invalidate the grant.
Same-origin script access remains a security boundary.

---

## Version handshake (M3-B8)

The pane checks compatibility before showing sign-in or reading a document.

### Backend

`GET /api/v1/word-addin/version`
([`get_version`](../api/app/api/word_addin.py)) is **unauthenticated** —
the task pane consults it on mount, before the user has signed in, so
the route is mounted on `public_router` with no `ActiveUser` gate (same
pattern as the bootstrap router). It returns `WordAddinVersionResponse`:

| Field | Value | Notes |
|---|---|---|
| `deployment_version` | [API package version](../api/app/__init__.py) | Identifies the deployment for support. |
| `addin_min_compatible_version` | `0.3.0` | Lowest supported bundle version. |
| `addin_max_compatible_version` | `0.3.99` | Highest supported bundle version. |
| `taskpane_bundle_url` | `{origin}/word-addin/taskpane.html` | Uses [the same default origin](#deployment-origin-resolution) as the manifest, with no override. |
| `taskpane_bundle_hash` | `null` | The version check does not verify the bundle contents. |

### Add-in side

[`versionClient.ts`](../word-addin/src/services/versionClient.ts) `fetchVersionInfo()`
runs when the pane opens and on retry. Vite embeds the bundle version from
`package.json` as `__ADDIN_VERSION__`. The compatibility check compares its
numeric components (`0.3.0` for `0.3.0-dev`) with the deployment’s supported range.

| `installed` vs range | Status | UI |
|---|---|---|
| `< min` | `addin_outdated` | Stop and offer **Refresh**. Update the add-in if the mismatch persists. |
| `> max` | `deployment_outdated` | Stop and offer **Refresh**. Check the deployment version. |
| within range | `compatible` | Continue to sign-in or check account access. |
| check unavailable | `unknown` | Stop and offer **Try again** before sign-in or document access. |

## Configuration

The API examples in this guide use the backend’s internal `/api/v1` prefix.
Set `PUBLIC_LQ_AI_API_BASE_URL` when building the Word bundle. The generated
client and the document client both use this same-origin path. Use `/lq/api/v1`
for the release proxy, `/lq-ai-api/v1` for the split proxy, or `/api/v1` only
when that path serves LQ.AI directly. Rebuild for each layout.

The release workflow targets the release proxy. For another layout,
[build your own](../word-addin/README.md#build). Before signing in, check that
the public version request reaches LQ.AI on the configured path.

- **Manifest tokens** — `display_name`, `provider_name` and `deployment_origin`
  are optional per-request overrides. The API generates a fresh GUID.
- **Compatibility range** — `ADDIN_MIN_COMPATIBLE_VERSION` /
  `ADDIN_MAX_COMPATIBLE_VERSION` are **module constants** in
  `word_addin.py`, not operator config. They are bumped by maintainers
  when breaking changes land, not tuned per deployment.
- **Bundle hosting** — the deployment serves `/word-addin/taskpane.html`.

---

## Threat model / security

The add-in is an **external trust boundary**: Office.js code runs inside
the user's Word client (desktop, Online, or iPad), in an iframe under
the deployment's origin, and authenticates against the deployment over
the network. Several properties of the M3 posture matter for security
review.

### Unsigned-manifest posture

v0.3.0 ships **only the unsigned-manifest install path**. Microsoft 365
Admin Center will warn the admin that the add-in is unsigned during
upload. Implications:

- The warning is **expected and correct** at v0.3.0 — the project does
  not yet hold a code-signing certificate. The signed manifest + signed
  distribution package is DE-295, descoped to a community-led effort
  (SignPath open-source sponsorship is the recommended first path;
  community-funded DigiCert EV / Sectigo OV are alternatives).
- The trust decision at install time rests with the **admin**, who is
  uploading a manifest they generated from their own deployment's admin
  UI. The manifest points only at the operator's own
  `DEPLOYMENT_ORIGIN` (the single `<AppDomain>`), so the install does
  not widen the navigation surface beyond the deployment the admin
  already trusts.
- A signed manifest would let the admin verify provenance
  cryptographically rather than trust the generation flow. Until DE-295
  lands, **document this gap honestly** — do not represent the unsigned
  path as equivalent to a signed enterprise distribution.

### Credentials and document permissions

Scripts on the deployment origin can read the token in local storage. A shared Word
client and browser profile can share a session across documents. Sign out before
handing the device to another user.

The manifest grants `ReadWriteDocument`. The add-in reads the open document and
writes approved tracked changes through Office.js. Sign-out does not retract
requests already sent or remove revisions already written.

### Version handshake integrity

The installed version is baked into the bundle (`__ADDIN_VERSION__`),
not read from the API, so a tampered handshake response cannot
misrepresent the add-in's own version to bypass the compatibility gate.
The handshake endpoint is unauthenticated by necessity (it runs
pre-sign-in) and returns only non-sensitive version/URL metadata.

---

## Known limitations

Playbook execution and the tier badge remain outside Word 1.0. The main app
handles verification, including authenticator and recovery codes.

### No signed distribution package

Only the unsigned-manifest sideload path ships and verifies in M3. The
signed `word-addin-v0.3.x.zip` distribution package and the signing CI
are [DE-295](PRD.md#de-295--word-add-in-code-signing-certificate--signed-manifest-ci-community-led),
gated on code-signing certificate procurement.

### `taskpane_bundle_hash` is always null

The handshake field exists and the add-in knows how to consume it, but
M3-B8 ships it `null` (don't-enforce). Populating it from a build
manifest is part of the signing CI work under DE-295. Until then the
add-in cannot detect that Office served a stale-cached bundle.

### XML manifest, not JSON unified manifest

v0.3.0 ships the XML manifest per Phase B Decision B-2 because the JSON
unified manifest was still in preview for Word in early 2026. Migration
to the unified manifest is a deferred follow-on once it reaches GA for
Word.

## References

- [PRD §3.9 Word Add-In (M3)](PRD.md#39-word-add-in-m3) — capability spec
- [PRD §9 DE-287](PRD.md#de-287--word-add-in-feature-surface-chat-skills-playbooks-tier-badge--deferred-to-m4--community-contribution) — Word release scope
- [PRD §9 DE-295](PRD.md#de-295--word-add-in-code-signing-certificate--signed-manifest-ci-community-led) — signed manifest / distribution package, community-led
- [`api/app/api/word_addin.py`](../api/app/api/word_addin.py) — backend: manifest generation + version handshake
- [`api/app/__init__.py`](../api/app/__init__.py) — `__version__` feeding `deployment_version`
- [`word-addin/manifest.xml`](../word-addin/manifest.xml) — XML manifest template with the four substitution tokens
- [`word-addin/README.md`](../word-addin/README.md) — build + sideload instructions
- [`word-addin/src/taskpane/auth.ts`](../word-addin/src/taskpane/auth.ts) — session storage + refresh coalescing
- [`versionClient.ts`](../word-addin/src/services/versionClient.ts) — version handshake client
- [`App.tsx`](../word-addin/src/taskpane/App.tsx) — three-state root component
