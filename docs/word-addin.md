# Word Add-In

## Scope

Ask about the document, request an edit or choose a skill from the `/` menu. A selection
identifies the target. **The request still sends the whole model document** to the
deployment, along with the instruction, selected skills, inputs and up to 40 previous
messages. See [ADR 0032](adr/0032-word-add-in-1.0-slice.md).

The pane reads Word again before sending or regenerating. If the read fails, it stops
and keeps the draft. Check the open document and selection before retrying.
Applying a single row writes that change immediately as a tracked revision. Rejecting
the remaining rows leaves previous changes in place. Review revisions in Word to
accept or reject them.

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

The [manifest and version routes](../api/app/api/word_addin.py) support installation
and compatibility checks. The [document-edits route](../api/app/api/word_addin_edits.py)
returns answers and proposals. Word applies approved edits locally.

### Bundle hosting

Per the PRD §3.9 open question, the chosen hosting model is **(a) the
self-hosted deployment serves its own add-in bundle**, minimizing
external dependencies. The manifest points `SourceLocation` at
`{deployment_origin}/word-addin/taskpane.html`, so the bundle is served
from the operator's own origin. The version handshake's
`taskpane_bundle_url` exists so a future deployment can relocate the
bundle (CDN, operator-chosen path) without re-issuing the manifest.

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
| `DEPLOYMENT_ORIGIN` | Resolved from the request; trailing slash stripped. | request origin |
| `DEPLOYMENT_DISPLAY_NAME` | `display_name` query param. Surfaced in Word's ribbon + GetStarted message. | `LQ.AI` |
| `PROVIDER_NAME` | `provider_name` query param. The `ProviderName` M365 Admin Center surfaces. | `LegalQuants` |

`render_manifest` **raises `ValueError` on an unknown token** — if the
template drifts to reference a token the renderer doesn't supply,
generation fails loudly rather than emitting a half-substituted
manifest. The rendered output is fixed at `<Version>0.3.0.0</Version>`
(the manifest's own version, distinct from the deployment version).

### Deployment-origin resolution

[`_resolve_deployment_origin`](../api/app/api/word_addin.py) derives the
origin baked into the manifest, in preference order:

1. An explicit `deployment_origin` query param — lets one ops team
   generate a manifest for a different deployment than the one serving
   the admin UI.
2. `X-Forwarded-Proto` + `X-Forwarded-Host`/`Host` headers — what the
   reverse proxy reports, matching what users see in the address bar.
3. The request URL's scheme + netloc — final fallback for single-process
   dev setups.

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

**M365 will warn about the unsigned add-in during install.** That
warning is expected at v0.3.0 — the signed distribution package is
DE-295 (see [Threat model](#threat-model--security)). The signed
`word-addin-v0.3.x.zip` GitHub Release asset lands as a community PR once
code-signing certificate procurement closes.

---

## Sign-in

The [task pane](../word-addin/src/auth/AuthContext.tsx) sends email and password to
`POST /api/v1/auth/login` on the deployment hosting the pane. The server decides
whether another step is required. If it requests MFA (HTTP 423), enter an authenticator
code or a recovery code from the methods offered by the server. The pane sends the code
and the temporary challenge token to `POST /api/v1/auth/mfa/verify`. It stores a session
only after successful sign-in. **Start over** discards the challenge and returns to
the password form. Use it if the challenge expires.

A deployment can also require enrollment before allowing document requests. When
Word reports this, open **Account settings** (`/lq-ai/settings/account`) in the LQ.AI
web app, set up MFA, then sign in to Word again.

If the deployment requires a password change, complete it in the web app first
and then sign in to the add-in again.

### Token storage and lifecycle

- **Storage:** `localStorage` under `lq-ai-word-addin-session`, **not**
  `Office.context.document.settings`. The deliberate choice
  (documented in `auth.ts`): document settings would tie the auth to a
  specific Word document; `localStorage` is cross-document and
  cross-session per browser profile, so a user signs in once and the
  session follows them across documents in the same client + profile.
- **Refresh:** on a 401, `authenticatedFetch` attempts a single refresh
  via `POST /api/v1/auth/refresh`; on failure it drops the session and
  the next render surfaces the sign-in gate. Concurrent refreshes
  **coalesce** around one in-flight promise so a burst of parallel API
  calls triggers one refresh, not N.
- **Expiry:** `expires_at` is computed from the wire `expires_in` at
  storage time (avoiding clock-skew drift). The local expiry check is
  best-effort — the backend remains the authority and will 401 if the
  local guess is wrong.
- **Logout:** the pane immediately clears its local session, skill selections, field
  values and account catalogs, then requests server-side revocation. Display preferences
  are retained. Signing in again loads fresh catalogs.

### No add-in-scoped token

v0.3.0 uses the **same bearer token shape as the web app** — no
`aud: word-addin` claim, no per-client audience scoping. A future DE may
add per-client audience scoping if endpoint-level revocation becomes
load-bearing. Documenting this is the honest posture: the add-in is not
a separate trust principal from the web app today.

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
| `deployment_version` | api package `__version__` = `0.3.0` | Informational only — the add-in does **not** use this for compatibility decisions; it surfaces it in the notification so the user can quote it to support. |
| `addin_min_compatible_version` | `0.3.0` (`ADDIN_MIN_COMPATIBLE_VERSION`) | Lowest add-in version the deployment accepts. Bumped when a breaking change lands in the task-pane bundle, forcing operators to redistribute the manifest. |
| `addin_max_compatible_version` | `0.3.99` (`ADDIN_MAX_COMPATIBLE_VERSION`) | Highest recognized version. Defaults to accept every `0.3.x` patch so cosmetic add-in fixes don't require a deployment bump; raises when M4 features ship. |
| `taskpane_bundle_url` | `{origin}/word-addin/taskpane.html` | Canonical bundle entry point. Exists so a future deployment can relocate the bundle without re-issuing the manifest. |
| `taskpane_bundle_hash` | `null` | Optional SHA-256 of the deployed bundle JS. **Ships nullable in M3-B8**; signing CI (DE-295) would populate it. `null` means "don't enforce" — not an error. |

`deployment_version` is sourced from
[`api/app/__init__.py`](../api/app/__init__.py) `__version__`, currently
`"0.3.0"`.

### Add-in side

[`versionClient.ts`](../word-addin/src/services/versionClient.ts) `fetchVersionInfo()`
runs once on mount in `App.tsx`. The installed version is
`__ADDIN_VERSION__` — a string Vite's `define` config bakes into the
bundle from `package.json` (currently `0.3.0-dev`; `parseVersion` strips
the non-numeric suffix to `[0, 3, 0]`). Baking it in means **a tampered
API response can't lie about the installed version** — the comparison
floor comes from the bundle, not the network.

`classifyVersion` compares the installed version against the range using
a simple int-segment lexicographic compare (`compareVersions`). Four
outcomes:

| `installed` vs range | Status | UI |
|---|---|---|
| `< min` | `addin_outdated` | Stop and offer **Refresh**. Update the add-in if the mismatch persists. |
| `> max` | `deployment_outdated` | Stop and offer **Refresh**. Check the deployment version. |
| within range | `compatible` | Continue to sign-in or the document pane. |
| check unavailable | `unknown` | Warn and allow the pane to open. |

## Configuration

The add-in has a deliberately small operator-facing configuration
surface — most of it is baked at manifest-generation time, not runtime
config.

- **Manifest tokens** — `display_name` and `provider_name` are
  per-request query params on the generate-manifest call;
  `deployment_origin` and `addin_id` resolve automatically (origin from
  the request, GUID freshly generated). No `gateway.yaml` /
  `settings`-level knobs.
- **Compatibility range** — `ADDIN_MIN_COMPATIBLE_VERSION` /
  `ADDIN_MAX_COMPATIBLE_VERSION` are **module constants** in
  `word_addin.py`, not operator config. They are bumped by maintainers
  when breaking changes land, not tuned per deployment.
- **Bundle hosting** — served by the deployment from
  `/word-addin/taskpane.html`. Build with `npm run build` in
  `word-addin/`. Deploy the output in `web/static/word-addin/` with the web app.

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

Playbook execution and the tier badge remain outside Word 1.0. The pane supports
authenticator and recovery codes. It cannot complete other types of MFA challenge.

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
