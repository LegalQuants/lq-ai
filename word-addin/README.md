# LQ.AI Word add-in

Ask about the open document, request edits or select a skill with `/`. Review proposed
edits before applying them. See the [operator guide](../docs/word-addin.md) for
sign-in, document access and limitations.

## What this directory contains

| File | What it is |
|---|---|
| `manifest.xml` | Office Add-in XML manifest 1.1+ template. Tokens like `{{ DEPLOYMENT_ORIGIN }}` are substituted by the LQ.AI admin UI's "Generate manifest" flow before an operator sideloads via Microsoft 365 Admin Center. |
| `taskpane.html` / `commands.html` | Vite's multi-page entry HTML, at the project root (standard Vite convention). Office loads these directly. |
| `src/taskpane/` | React + TypeScript task pane. `taskpane.tsx` mounts the sign-in and document chat views. |
| `src/commands/` | Office.js ribbon command surface (no commands wired in M3-B1; feature work lands here). |
| `assets/` | Manifest icons (placeholders for v0.3.0; design pass before v0.3.0 final). |
| `vite.config.ts` | Bundles straight to `../web/static/word-addin/`. See the [Vite proposal](../docs/proposals/word-addin-vite-over-webpack.md). |

---

## Prerequisites

- **Node 22** (22.22.2 or later) or **Node 24** (24.15 or later). `package.json` engines has the exact range; CI uses Node 22.
- For local Word-desktop testing: a Word for Microsoft 365 client (macOS or Windows) and the `office-addin-debugging` toolchain (installed automatically via the `devDependencies` of this package).

---

## Build

The release workflow builds the pane for the release proxy. [Check your image tag and
deployment](../docs/word-addin.md#turn-it-on) before relying on it. To build a custom
image for that proxy, run this from the repository root with BuildKit enabled.

```bash
docker build --build-context word-addin-src=word-addin --build-arg WORD_ADDIN=true --build-arg PUBLIC_LQ_AI_API_BASE_URL=/lq/api/v1 web
```

Without `WORD_ADDIN=true`, Docker skips the pane build and retains any prebuilt
files in `web/static/word-addin/`. With it, both the named context and the public
API path are required.

**Source Compose installs.** Use [one HTTPS origin](../docs/operate/reverse-proxy-tls.md).
For the split proxy set `PUBLIC_LQ_AI_API_BASE_URL=/lq-ai-api/v1` and
`LQ_AI_WORD_ORIGIN=https://lq.example.com` in the root `.env`, substituting the
actual origin. Compose reads this file, but the separate npm build needs the
path explicitly. From the repository root, keep the same Compose files, project
and environment options as the deployment when running the last two commands.

```bash
(cd word-addin && npm ci --ignore-scripts && PUBLIC_LQ_AI_API_BASE_URL=/lq-ai-api/v1 npm run build)
docker compose build web
docker compose up -d api web
```

The first command writes to `web/static/word-addin/`. The web image picks up those
files during its build. Compose recreates services whose environment or image
changed. Restarting the old containers keeps the old environment.

The Word production build needs the public, same-origin LQ.AI API path explicitly.
Use `/lq/api/v1` for the release proxy, `/lq-ai-api/v1` for the documented split
reverse proxy, or `/api/v1` only when that route serves LQ.AI directly. No absolute URLs.
The Vite development server proxies `/api/v1` locally. Sign-in requires the main
app at `/lq-ai/login` on the same HTTPS origin, migration `0083` and the API's
`LQ_AI_WORD_ORIGIN` set to that lowercase origin, without `:443`, a path or a
trailing slash. Include any non-default port. Use the same public API mount for web
and Word. See [sign-in and deployment](../docs/word-addin.md#sign-in).

Rebuild for each routing layout. Before sideloading, verify the deployed add-in's
version request reaches the LQ.AI service, then check login, MFA and a document
turn with a test account and a disposable document. A missing bundle or a version
response from a different service must stop rollout.

## Validate the manifest

```bash
npm run validate
```

Runs `office-addin-manifest validate manifest.xml`.

## Local development

The manifest checked into this directory is a **template** — `{{ DEPLOYMENT_ORIGIN }}` and friends are only substituted by the admin UI's "Generate manifest" flow (`GET /api/v1/admin/word-addin/manifest`), which requires a running, authenticated LQ.AI deployment. For local iteration you don't want that dependency, so there's a separate dev path:

1. **Trust a local HTTPS cert.** Office Add-ins require the task pane to be served over HTTPS even in dev — Word's embedded browser enforces it, no exceptions. One-time per machine:
   ```bash
   npx office-addin-dev-certs install
   ```
   This generates and trusts a cert for `localhost`, matching the `server` block in `vite.config.ts` (port 3001, `https` set from this same cert).

2. **Generate a dev manifest pointed at `localhost`, not a real deployment:**
   ```bash
   npm run manifest:dev
   ```
   Writes `manifest.dev.xml` (gitignored — never commit a manifest with a live deployment origin). Uses the same 4-token substitution as the backend's `render_manifest()` (`api/app/api/word_addin.py`), pointed at `https://localhost:3001`.

3. **Build and serve the bundle:**
   ```bash
   npm run watch          # rebuild on change, or:
   npm run dev-server      # Vite dev server on https://localhost:3001/word-addin/
   ```
   The dev server proxies `/api` to `http://localhost:8000` by default.
   Set `LQ_AI_DEV_API_ORIGIN` to change that target. To test sign-in, serve the
   pane, the main app at `/lq-ai/login` and the configured public API mount
   together on one trusted HTTPS origin. The API proxy alone cannot serve the
   login page. Follow the [deployment guide](../docs/word-addin.md).

4. **Sideload into Word:**
   ```bash
   npm run start:dev
   ```
   Runs `manifest:dev` then `office-addin-debugging start manifest.dev.xml`. This tool claims macOS support via a `--desktop-platform mac` flag, but sideload automation on Mac has known reliability gaps. **If it doesn't work, use the manual fallback** (always reliable, Microsoft-documented):
   - Finder → `Cmd+Shift+G` → go to `/Users/<you>/Library/Containers/com.microsoft.Word/Data/Documents/wef` (create the `wef` folder if it doesn't exist).
   - Copy `manifest.dev.xml` into that folder.
   - Restart Word, open a document, **Home → Add-ins**, select LQ.AI.

   `npm run stop:dev` un-registers the sideload when you're done (automated path only — the manual path is undone by deleting the file from `wef`).

The standalone dev server serves the pane only. To test the Office dialog, use
an HTTPS deployment serving both production bundles and the API together, or
a local reverse proxy that also serves the main app and its static assets.
The pane has no fallback sign-in form.

## Lint + format + typecheck

```bash
npm run lint
npm run format
npm run typecheck
```

---

## Sideload via Microsoft 365 Admin Center (operator path)

Complete the [HTTPS and bundle checks](../docs/word-addin.md#turn-it-on) first.

1. In LQ.AI admin UI, navigate to **Admin → Word add-in**.
2. Click **Generate manifest**. The page writes the operator's deployment URL + a fresh GUID into the manifest template and downloads `lq-ai-word-addin-manifest.xml`.
3. In Microsoft 365 Admin Center, go to **Settings → Integrated apps → Upload custom apps**, choose **Office Add-in**, and upload the manifest.
4. Assign to the relevant users / groups.
5. Users see "LQ.AI" appear in Word's Home ribbon within a few minutes (Office checks the manifest catalog on Word startup; force-refresh by closing/reopening Word).

## Current limitations

Playbooks and the tier badge remain deferred. The main app handles passwords, MFA,
recovery and password changes in an Office dialog. Hosts without supported
dialog and origin checks cannot sign in. When Word access expires, **Try again**
must verify the same login before the pane can read or edit the document.
The unsigned manifest requires sideloading. Signed distribution is tracked in DE-295.

See [PRD §3.9 Word Add-In (M3)](../docs/PRD.md#39-word-add-in-m3) and [PRD §9 DE-287](../docs/PRD.md#de-287--word-add-in-feature-surface-chat-skills-playbooks-tier-badge--deferred-to-m4--community-contribution) for the full design surface.
