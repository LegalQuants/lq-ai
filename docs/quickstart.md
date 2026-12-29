# Set up LQ.AI and try your first document

You can install LQ.AI, sign in and upload a test document without an AI-service key. Start there, then connect a model when you're ready to ask questions.

LQ.AI is self-hosted: everything below runs in Docker containers on your machine. The Inference Gateway handles model requests and enabled research/connector tool calls. Other configured services, such as email notifications and monitoring, can have their own outbound connections; review [what information leaves the deployment](trust/what-leaves-my-deployment.md). The README has a shorter version of these same steps; this page adds the explanation, the exact values, and the troubleshooting for each one.

If you run into trouble, jump to [Troubleshooting](#troubleshooting) at the end. If your problem isn't covered there, file a GitHub issue with the `quickstart` label and we'll add it.

---

## Before you start

Use a fictional document for this first installation. You need Git and Docker with Docker Compose, internet access for the initial downloads/build, and someone responsible for maintaining the deployment. You can sign in and check document extraction before connecting an AI service. AI answers and knowledge-base search need their own model configuration.

```mermaid
flowchart TB
    accTitle: Check the app first, then check the AI workflow
    accDescr: First get the files, set the secrets, start the app, sign in, and upload a fictional document. These steps do not require an AI provider key. A ready document confirms extraction. Then configure the models needed for the task, ask a test question, and inspect the answer and its sources; extraction alone does not verify AI output.
    subgraph setup["Install and check the app"]
        direction LR
        files["Get the files"] --> secrets["Set four secrets"]
        secrets --> start["Start the app"]
        start --> signin["Sign in"]
        signin --> upload["Upload a fictional document"]
    end
    subgraph ai["Configure models and check the output"]
        direction LR
        models["Connect the models you need"] --> ask["Ask a test question"]
        ask --> review["Inspect the answer and its sources"]
    end
    setup -->|ready confirms extraction| ai
```

## 1. Get the files

You'll need Git and Docker — Docker Desktop (or a compatible runtime), or Docker Engine 24+ on Linux — with Docker Compose working on your computer. Verify with `docker info`. Clone the repository and copy `.env.example` to `.env`:

```bash
git clone --recurse-submodules https://github.com/legalquants/lq-ai.git
cd lq-ai
cp .env.example .env
```

The commands ahead build the app from source, so allow time and disk space for both the build and the image downloads.

<!-- docsite:optional -->
### Details

- **A provider key isn't required yet.** You can bring the stack up, sign in and upload a test document with no AI-provider key set at all — only the four secrets in [Step 2](#2-set-four-secrets) are required. A key is only needed once you want the app to actually call a model — see [Step 6](#6-connect-an-ai-model).
- **What you don't need at all:** any pre-existing legal-AI experience, or a working knowledge of LangGraph, OpenWebUI, or any of the other components.
- **Timing.** About 15 minutes once the stack is up. The first `docker compose up` itself takes longer — it **builds** the application images (`api`, `gateway`, `web`, and the workers) as well as pulling the infrastructure images, so how long it takes depends on your hardware, Docker's build cache, and your network speed. Subsequent runs reuse the images and start in seconds.
- **Network.** The initial `docker compose up` needs a connection to pull and build images. If you go on to use a cloud provider (Mode 1), every chat request — and the default `embedding` alias used for knowledge-base search — also needs a connection for the whole demo, not just the first boot. Only Mode 2 (local Ollama, once fully set up — see [Step 6](#6-connect-an-ai-model)) runs offline after setup.
<!-- /docsite:optional -->

## 2. Set four secrets

In `.env`, give `POSTGRES_PASSWORD`, `OBJECT_STORE_SECRET_KEY`, `LQ_AI_GATEWAY_KEY` and `JWT_SECRET` separate random values. They protect the database, the file store, and communication between services. Docker Compose won't start while any of these is empty. Keep `.env` private; don't commit it to Git.

`.env.example`'s own comments give a one-liner for generating each one:

```bash
# POSTGRES_PASSWORD, OBJECT_STORE_SECRET_KEY, LQ_AI_GATEWAY_KEY
python -c 'import secrets; print(secrets.token_urlsafe(32))'

# JWT_SECRET
python -c 'import secrets; print(secrets.token_urlsafe(64))'
```

<!-- docsite:optional -->
### Details

- **`OBJECT_STORE_SECRET_KEY`** is the root secret for the bundled S3-compatible object store, `rustfs` (it replaced the earlier MinIO service; ADR 0036). The legacy name `MINIO_ROOT_PASSWORD` is still accepted as a fallback for existing installs, but a new install should set `OBJECT_STORE_SECRET_KEY`.
- Provider keys aren't limited to `.env`. Once `LQ_AI_GATEWAY_MASTER_KEY` is set, an admin can add, rotate, and revoke keys at runtime through the admin provider-keys surface (`/api/v1/admin/provider-keys`), which encrypts the key into `gateway.yaml` and hot-applies it to the live gateway — no restart. The `.env` path here is the simplest for a first run. See [`gateway.yaml.example`](../gateway.yaml.example).
<!-- /docsite:optional -->

## 3. Start the app

Run `docker compose config --quiet` first — it catches a blank `POSTGRES_PASSWORD`, `LQ_AI_GATEWAY_KEY`, or `JWT_SECRET` immediately, before anything is pulled or built. `OBJECT_STORE_SECRET_KEY` is checked separately, once the stack starts, by the `rustfs-init` service — leave it blank and the build will still run before the stack fails. Then bring the stack up:

```bash
docker compose config --quiet && docker compose up -d --build
```

Use `docker compose ps` to see whether the services have started. The initial admin password is printed once in the API container's logs:

```bash
docker compose logs api 2>&1 | grep "First-run admin password"
```

Save the password — you'll use it in the next step.

<!-- docsite:optional -->
### Details

- First run brings up the eight always-on services — `postgres`, `redis`, `rustfs`, `gateway`, `api`, `ingest-worker`, `arq-worker`, `web` — plus one one-shot init container, `rustfs-init`, that exits once it finishes. `postgres`, `redis` and `rustfs` are pulled; `gateway`, `api`, `web` and the two background workers are **built** from your checkout, so the first start does real build work, not just downloads. (The local-Ollama `--profile local` and Slack/Teams `--profile slack` / `--profile teams` services are opt-in Compose profiles, not part of a plain first start.)
- Database migrations run automatically too, inside the `api` container's own startup (`alembic upgrade head`) rather than as a separate container. A standalone `migrate` service exists behind `--profile ops`, but that's an on-demand ops tool for the MinIO→RustFS storage migration, not something a first `docker compose up` runs.
- `docker compose ps` should report the long-running services as `Up` (those with health checks show `healthy`); the init container shows as exited — that's expected, not a failure.
- The entry points, once it's up:
  - LQ.AI shell: <http://localhost:3000/lq-ai>
  - API documentation: <http://localhost:8000/docs>
  - Inference Gateway: <http://localhost:8001/docs>
<!-- /docsite:optional -->

## 4. Sign in

Open <http://localhost:3000/lq-ai>. Use `admin@lq.ai` and the password from the previous step, then set a permanent password when prompted. The home page then shows a **Getting started** card of five tasks: **Sign in and change your first password**, **Run a skill on a document**, **Try Enhance prompt from the + menu**, **Attach a knowledge base**, and **Save a prompt as a skill**. Each ticks itself: the password (already done by the time you see Home), the skill (once an answer uses a skill and a document attached to the chat or its matter), Enhance Prompt (once you use it), the knowledge base (once you attach one to a matter) and saving a skill. The skill, Enhance Prompt and knowledge base ticks are kept for your account in the browser you used. Close the card with **Hide getting started**; it stays hidden for your account in that browser. Tasks that ask the AI for a result need a connected model (Step 6).

<!-- docsite:optional -->
### Details

- The LQ.AI chat shell lives at `/lq-ai` per [ADR 0009](adr/0009-web-lq-ai-shell-coexistence.md); the upstream OpenWebUI shell at `/` is preserved untouched and isn't the canonical experience for this walkthrough.
- **Forgot to copy the bootstrap password?** Type any password and submit. While the deployment is still in fresh-install state, the login screen surfaces an inline hint with the exact log command above and a one-click copy button (M3-0.1 / DE-283). The hint hides itself once you've set your permanent password.
- The default admin email is `admin@lq.ai`. It comes from a backend setting read only on the very first boot; the shipped `docker-compose.yml` doesn't pass a value for it into the `api` container, and the container doesn't read your `.env` for it either, so setting it in `.env` alone has no effect. To change it before the first start, add `FIRST_RUN_ADMIN_EMAIL: <email>` to the `api` service's `environment:` block — e.g. in a `docker-compose.override.yml`.
- **Admin tip — Admin → Models.** Once signed in as an admin, the **Admin** row in the left sidebar opens the administration area; its **Models** page (`/lq-ai/admin/models`) is the model alias editor, where you can edit the `smart` / `fast` / `budget` / `local` / `embedding` aliases without restarting the gateway. Edits write `gateway.yaml` atomically and hot-reload the gateway in process; in-flight requests finish on the prior config. See [ADR 0010](adr/0010-gateway-config-hot-reload.md).
<!-- /docsite:optional -->

## 5. Upload a test document

Open **All matters** in the sidebar (`/lq-ai/matters`) — the shell calls Projects "matters" — and click **New matter** at the top right. Give it an obvious test name; its page opens. Type a first message in the box at the top ("Start a chat in this matter…") and press the round arrow: a chat in the matter opens with your text in its message box, not yet sent. In **Chat details** on the right, click **+ Files** and upload a short Markdown or plain-text file containing made-up information. Wait for its status to become `ready`. That confirms the app extracted the text; document search and AI answers need their own model settings (Step 6).

<!-- docsite:optional -->
### Details

- A matter (Project) is more than a folder for a file: it's a matter-scoped container for chats, files, skills, playbooks, and a free-form context document scoped to a single matter. Chats inside it automatically inherit its attachments and context.
- For a ready-made test document, the repository ships a short, synthetic mutual NDA with several deliberate issues at [`docs/quickstart/sample-nda.md`](quickstart/sample-nda.md) — built for exactly this walkthrough (and for [Try a skill when a model is connected](#try-a-skill-when-a-model-is-connected) below, once you have a model connected).
- An example matter, if you want a concrete one to follow along with:
  - **Name:** `Acme Discussions`
  - **Description:** `Northbrook–Acme NDA review for potential business relationship`
  - **Context document:** a sentence or two on who the parties are and where things stand — chats in the matter inherit this automatically.
- **Privileged flag.** Leave it off for a test matter. For a privileged matter, ticking **Attorney-client privileged** requires you to also set a minimum Inference Tier floor — the form won't submit without one — and marks every chat in the matter as privileged in the audit log. See [PRD §3.11](PRD.md#311-projects-m1) for the full mechanics.
<!-- /docsite:optional -->

## 6. Connect an AI model

LQ.AI has connections for Anthropic, OpenAI (or any OpenAI-compatible endpoint), Azure OpenAI, AWS Bedrock (not yet checked against a real AWS account) and Ollama (for a fully local setup). Choose a configured model name in the app. Ollama lets you run a model on your own computer — starting its Docker profile doesn't by itself switch the app to that model: check the chat model, its backup choices, and the document-search (embedding) model too.

### Details: a cloud provider key (Mode 1)

Applicable when you have chosen a supported cloud provider and are ready for that service to receive the request content.

Add a key to `.env` — the relevant lines:

```bash
# Anthropic (recommended — Claude is what the starter skills are calibrated to)
ANTHROPIC_API_KEY=sk-ant-...your-key-here...

# OR OpenAI
# OPENAI_API_KEY=sk-...your-key-here...
```

- There's no `.env` switch for the default model: chats default to the `smart` alias (`claude-opus-4-7` in the shipped `gateway.yaml.example`). Choose another model or alias in the chat's model picker, or repoint the alias under **Admin → Models** once signed in as an admin.
- The starter skills are model-agnostic but were drafted and calibrated against Anthropic's Claude family; a different provider's output will be similar in shape but may differ in calibration nuance.
- `gateway.yaml.example` also carries an example entry for Google Vertex, for which no adapter ships yet, so a Vertex key won't route anything. Its AWS Bedrock entry works through Bedrock's compatible APIs with a key in `AWS_BEARER_TOKEN_BEDROCK`. That adapter has not been verified against a real AWS account ([Bedrock verification](bedrock-verification.md)), and a `type: bedrock` entry without `bedrock_protocol` is skipped at startup.

<a id="details-local-ollama-mode-2-offline-once-set-up"></a>

### Details: local Ollama (Mode 2)

Applicable when you want the chat model to run on infrastructure you control. Check document-search and fallback settings separately; local chat alone does not establish that the whole workflow is offline.

```bash
docker compose --profile local up -d
docker compose exec ollama ollama pull qwen3.5:9b   # a few GB — pull before the first inference call
```

- The local profile does one thing: it starts an `ollama` container alongside the rest of the stack. It does **not** move your chats onto it.
- `gateway.yaml.example` ships three Tier-1 aliases that route to it at `http://ollama:11434`: `local` and `local-thinking` (both `qwen3.5:9b`), and `local-fast` (`qwen3.5:4b-nvfp4` — a different tag, pulled separately). The default `smart` / `fast` / `budget` aliases still point at cloud providers, and `embedding` still points at OpenAI (the Ollama adapter doesn't serve embeddings yet, so knowledge-base search stays cloud-backed even in this configuration). Pick a `local-*` alias in the chat's model picker, or repoint `smart` under **Admin → Models** and drop its cloud fallbacks.
- Repointing an alias at a different local model means editing the **live** `gateway.yaml`, not `gateway.yaml.example`: on first boot the gateway entrypoint copies the example into the config volume only if no `gateway.yaml` is there yet, and never reads the example again after that. Use **Admin → Models** (hot-applies), or edit the file inside the volume and `docker compose restart gateway`.
- Operators running Ollama on the host (rather than in the Compose stack) set `OLLAMA_BASE_URL=http://host.docker.internal:11434` in `.env` and skip `--profile local`. Nothing in the profile itself blocks egress — if you need that guarantee, isolate the network at the deployment layer.

---

## Check that it worked

Check each result separately:

- **Installation:** the long-running services are Up; services with health checks report healthy. The completed `rustfs-init` container may show as exited.
- **Access:** you can sign in at `/lq-ai` and have changed the initial password.
- **Extraction:** your fictional document reaches `ready`. This confirms text extraction, not a successful AI answer or knowledge-base search.
- **Model use:** after configuring the appropriate models, ask a test question and confirm you receive a result. Check the displayed Inference Tier against your intended arrangement.
- **Sources:** when testing a document-based answer, open its cited source and check the passage yourself.

Return to [Troubleshooting](#troubleshooting) if a check fails.

## Add your organization's background

An admin can edit the Organization Profile, a Markdown document at the deployment level with information about your team — voice, jurisdiction, industry, standard positions, and escalation thresholds. Signed-in users can read it. It's added automatically to the prompt of any attached skill unless that skill's own frontmatter turns it off (`use_organization_profile: false`); a chat with no skill attached doesn't include it this way. Skipping this and coming back later is fine.

### Details

The shell has no profile editor page yet: an admin sets it through the API — `PUT /api/v1/organization-profile` with a JSON body `{"content_md": "..."}` — try it from <http://localhost:8000/docs>, signed in as the admin. Read it back at any time with `GET /api/v1/organization-profile`; there's no hidden layer.

A simple starter Profile is fine for the demo:

```markdown
# Northbrook Legal Department

We are the in-house legal team at Northbrook Technologies, Inc., a B2B SaaS
company headquartered in California. Our customers are mid-market and
enterprise organizations across financial services, healthcare, and
professional services.

## Voice and tone
- Direct, plain-language. We avoid legalese where common-language equivalents
  exist; we preserve technical legal terminology where precision matters.
- Conservative on enforceability questions; we surface issues for escalation
  rather than asserting outcomes.

## Standard positions
- Customer-side MSAs: 12-month-fees liability cap is acceptable; uncapped
  indemnification for data-breach scenarios is not.
- Vendor-side MSAs: we negotiate suspension rights for non-payment; we do
  not accept unlimited customer-favorable IP indemnification.
- DPAs: GDPR Article 28(3) compliance is non-negotiable; SCCs are the
  preferred international transfer mechanism.

## Escalation thresholds
- Any contract value > $500K → engage outside counsel for review.
- Any litigation hold → escalate to GC.
- Any data breach affecting > 1,000 records → escalate to GC and Privacy Officer.
```

## Check the Inference Tier policy

There's no tier-policy page in the shell; an admin reads or adjusts it via `GET` / `PATCH /api/v1/admin/tier-policy` (the policy itself lives in the gateway's `tier_policy` block in `gateway.yaml`). By default the deployment allows Tiers 1–4 and warns on Tier 4 rather than blocking. For a first run, leave the defaults — a standard commercial cloud API key is most likely Tier 4, and the warning surfaces transparently in the chat UI.

If your provider account has enterprise terms with zero data retention (ZDR), you can configure that provider as Tier 3 in the gateway YAML instead. Check your provider's actual agreement before assigning a tier — the per-provider compliance matrix the PRD describes hasn't been written yet (`docs/compliance/` currently holds only a [README](compliance/README.md) stating the pack's scope and status).

## If you lose the password

```bash
docker compose exec api python -m app.cli reset-admin-password
```

This resets the admin password, prints the new one, sets `must_change_password=true` so it must be changed on the next login, and revokes existing sessions. You don't need to delete stored data to regain access, and it works the same whether the deployment is brand new or established. If you're scripting a reproducible setup rather than recovering a lost password, `--password VALUE --no-force-change` sets a known password directly instead of generating one.

Only if you explicitly want a clean slate on a brand-new install with nothing in it yet, wiping the volumes also re-runs the bootstrap — but this destroys **all** local data, so never use it on a deployment you actually use:

```bash
docker compose down -v   # WARNING: destroys ALL local data — first-run installs only
docker compose up -d
docker compose logs api 2>&1 | grep "First-run admin password"
```

## Try a skill when a model is connected

Attach your test document and choose a relevant skill, such as NDA Review for a made-up NDA. Supply the perspective and other inputs the skill asks for. Read its instructions first, then compare each quotation, finding and suggested change against the document. Check the model and privacy-tier information shown with the answer.

### Details: running NDA Review against the sample document

On the matter's page:

1. Type something like *"Please review."* in the box at the top and press the round arrow. A chat in the matter opens with your text in its message box, not yet sent, and with the matter's attachments and context document already in the chat's context.
2. In **Chat details**, click **+ Files** and upload `sample-nda.md` (or download it from [`docs/quickstart/sample-nda.md`](quickstart/sample-nda.md) on GitHub).
3. Press **+** in the message box, choose **Add a skill**, and select **NDA Review**.
4. Fill in **Perspective** (`recipient` — Northbrook is receiving the NDA from Acme) and **Deal type** (`vendor procurement`); leave other inputs at their defaults.
5. Press the round send button. This is also a chance to try **Enhance Prompt**: open **+** in the message box, choose **Enhance prompt**, and watch the prompt get rewritten into a structured one before submission.

Streaming output appears over roughly 30–60 seconds depending on your model and connection.

### Details: reading the output

The output is a structured markdown report:

- **Bottom line** — two-three sentences leading with the recommendation, not with analysis (e.g. *"We recommend negotiating before executing. The 5-year survival period and the asymmetric return-or-destruction certification are material to a recipient party…"*). If it instead opens with "This NDA contains the following provisions…", that's a calibration regression worth flagging.
- **Findings** — severity-tagged (`Critical` / `Material` / `Minor`, per the [severity rubric](skill-authoring-guide.md#severity-rubric-for-review-skills)) with citations, and usually clean, drop-in replacement language.
- **Citations are visibly verified.** Every `"<quote>" (Source: [N])` the skill emits is run through the [Citation Engine](citation-engine.md) — a 4-stage cascade (exact match → tolerant match → paraphrase judge → optional ensemble) that re-reads the cited text against the source document before rendering:
  - Check + **solid** underline — verified verbatim, or after minor formatting normalization (whitespace, smart quotes, OCR confusions).
  - Check + **dashed** underline — verified by the paraphrase judge or by ensemble; the source supports the claim, possibly with caveats — hover the citation chip for the judge's confidence.
  - **Greyed text** + `[unverified]` — the cascade couldn't match the model's quote against the source; treat it as unverified.
- **"What this skill does not do"** — every starter skill enumerates its own limits (e.g. NDA Review doesn't give jurisdiction-specific enforceability opinions, or substitute for review by qualified counsel). This tells you when to escalate rather than relying on the output as the answer.

### Details: inspecting the skill

Click the skill's badge under the answer. The skill's page opens and shows its actual `SKILL.md` and supporting reference files — the real prompt and references that ran, not a stylized version ([PRD §1.3](PRD.md#13-transparency-as-a-founding-principle)). If your team's calibration disagrees with it — say, a 5-year survival period should be `Critical` rather than `Material` in your practice — choose **Fork as my own** from the page's **More actions** menu, edit the reference file (e.g. `reference/severity_rubric.md`), and use your fork going forward. Your fork is yours.

### Details: the Inference Tier badge and audit log

Click the **Tier** badge under the answer for the routed tier, the provider, and what the tier implies (where the data is going, the provider's retention policy). The chat's **Chat details** sidebar also shows, under **Model and data**, the model you chose, where it resolves, its tier, and where the latest answer went. When the reply to an ordinary chat message finishes, the message is recorded in the audit log (**Admin → Audit log**) with the routed tier and provider. You can filter the log by privilege, tier, action, user and date, but not by chat ID; a message entry's details include its `chat_id`. An entry also records:

- `privilege_marked` / `privilege_basis` — whether the chat sat in a privileged matter, and which one.

A separate routing log records whether the gateway ran the anonymization check. To see it, press **Toggle receipts** in the message box and click an entry of the form *provider — model (tier N)*:

- `anonymization_applied` — `true` means the check ran, even if it replaced no personal details with pseudonyms. The pseudonym table itself lives only in process memory for the request and never persists. It's **off by default** (`anonymization.enabled: false` in `gateway.yaml.example`), so expect `false` on a fresh install until you opt in. See [`docs/security/anonymization.md`](security/anonymization.md).

Under [PRD §1.5.2](PRD.md#15-deployment-modes-and-the-inference-choice-spectrum), lower tier numbers are stronger: `minimum_inference_tier: 2` allows Tier 1–2 and refuses Tier 3–5. Set a floor on a matter or on a specific skill, or disallow tiers globally via `allowed_tiers_global` in `gateway.yaml`. See also [§1.8 Security Posture](PRD.md#18-security-posture).

## Common setup problems

If a port is already in use, change the corresponding `*_HOST_PORT` value in `.env` — another Postgres installation commonly already uses `5432`. If no model is available, check both the provider settings and the selected model name. A privacy-tier refusal means the selected route doesn't meet the request's requirement; choose a permitted model rather than weakening the requirement just to clear the error. Exact error text and fixes are in [Troubleshooting](#troubleshooting) below.

## Set access before inviting others

Change the initial password. MFA is recommended for any deployment handling client-confidential data, and skippable for a quickstart on a personal machine.

> **Do not turn MFA on in any release up to and including v0.9.2, including the Mac app.** You can turn it on there, but the web sign-in page has no step for the code, so your next sign-in to the web app fails. The current `main` branch, which the commands in this guide build, asks for the code.

To turn it on, each person opens **Account settings** in the sidebar, presses **Set up MFA**, adds the account to an authenticator app, saves the recovery codes, and enters a code to confirm.

Decide who should have admin access and which matters they should see. An organization profile gives a skill background information; it does not replace permissions or privacy settings.

## Commands for a new installation

Copy the example settings, edit `.env`, then run the configuration check before starting. Use these commands for a new installation:

```bash
git clone --recurse-submodules https://github.com/legalquants/lq-ai.git
cd lq-ai
cp .env.example .env
# Edit .env: set POSTGRES_PASSWORD, OBJECT_STORE_SECRET_KEY, LQ_AI_GATEWAY_KEY,
# JWT_SECRET, and at least one provider key.
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs api 2>&1 | grep "First-run admin password"
```

---

## Verify the M3 surfaces (optional, fresh-install walkthrough)

Everything above covers getting the app running and trying your first document and skill. This section is a deeper, optional walkthrough of the **M3** capabilities — Playbooks, Tabular Review, and the Word add-in — end to end, using a synthetic NDA corpus. It isn't needed for a first run; skip it unless you specifically want to exercise these surfaces.

### Bring the stack up with the optional intake bridges

The Slack and Teams intake bridges are opt-in Compose profiles:

```bash
docker compose --profile slack --profile teams up -d --build
```

You should see ten healthy services: `api`, `gateway`, `web`, `postgres`, `redis`, `rustfs`, `arq-worker`, `ingest-worker`, `slack-bridge`, `teams-bridge`. (Omit the `--profile` flags to skip the bridges — see [the intake-bridges doc](intake-bridges.md) for what the bridges need before they're useful; a real Slack/Teams OAuth round-trip hasn't yet been exercised end-to-end — [DE-312](PRD.md#9-deferred-enhancements-and-identified-future-work).)

Confirm the migration head is current:

```bash
docker compose exec api alembic current   # expect a revision marked (head)
```

### Attach the synthetic corpus

The repo ships five synthetic mutual NDAs at [`docs/quickstart/sample-ndas/`](quickstart/sample-ndas/) (and sample MSAs at `docs/quickstart/sample-msas/`). Upload the five NDA PDFs (**Customise → Knowledge** → upload, or attach them to a matter) and wait for each to reach `ready`. The corpus varies on five negotiation axes — see [its README](quickstart/sample-ndas/README.md).

### Run a built-in Playbook

Open **Customise → Playbooks**. Five built-ins are seeded (NDA — Mutual, NDA — Unilateral, MSA — SaaS, MSA — Commercial-Purchase, DPA — GDPR). Apply **NDA — Mutual** to one uploaded NDA — the run retrieves, classifies, redlines, and compiles a per-position assessment (for NDA-Mutual, eight positions, each with a verdict, a confidence, and the verbatim `matched_text`). See [docs/playbooks.md](playbooks.md). *(These references are FTS-anchored `matched_text`, not the M2 Citation Engine cascade — that integration is deferred.)*

### Generate a Playbook from prior agreements

Open **Customise → Playbooks → Generate from prior agreements**. Pick contract type **NDA**, upload (or select) all five sample NDAs, and click **Generate playbook** — the wizard parses each file, then runs clustering on the `arq-worker` (typically 3–6 minutes for five documents). Edit / approve / save the resulting positions. See [docs/playbooks.md](playbooks.md). *(Clustering over-segmentation mitigations landed under [DE-308](PRD.md#9-deferred-enhancements-and-identified-future-work) — target is 5–10 positions covering the corpus's five designed axes; a live re-run confirming the numbers is still pending, so some extra positions may appear.)*

### Run a Tabular Review across the five NDAs

Open **Tabular**, select the five NDAs, and define a few columns (or pick a `output_format: table` skill). Confirm the cost preview, run, then select any cell to see its citations in the right sidebar. Export to **XLSX** or **CSV**. See [docs/tabular-review.md](tabular-review.md). *(A cell whose value is found verbatim in its cited passage carries a citation, and the right sidebar highlights the source; a cell whose value cannot be found shows no citation. Each cell records its routed tier and reported cost.)*

### Install the Word add-in (unsigned-manifest path)

This walkthrough builds from source. Before generating the manifest, serve the app, pane and API on [one HTTPS origin](operate/reverse-proxy-tls.md). The default development URL `http://localhost:8000/api/v1` cannot be used for Word.

1. Set `LQ_AI_WORD_ORIGIN` in `.env` to the exact HTTPS origin, omitting `:443`, paths and trailing slashes.
2. [Build the pane and rebuild web](../word-addin/README.md#build) with the same public API path. The split proxy uses `/lq-ai-api/v1`. Recreate `api` using your deployment's Compose options.
3. [Check the pane pages and version URL](word-addin.md#turn-it-on). That guide also covers release images.
4. Open **Admin → Word add-in** (`/lq-ai/admin/word-addin`), verify the generated URLs and sideload the unsigned manifest through Microsoft 365 Admin Center.

Document chat, skills and tracked edits are experimental. Playbooks and the tier badge remain deferred ([DE-287](PRD.md#9-deferred-enhancements-and-identified-future-work)). Signing is community-led ([DE-295](PRD.md#9-deferred-enhancements-and-identified-future-work)).

---

## Troubleshooting

### `docker compose up` hangs on first run

First-run image pulls and the application-image builds are the slow steps. Verify with the build output in your terminal and `docker compose logs -f` — if images are downloading or build steps are progressing, it's working. If logs are silent, check Docker Desktop is running and `docker info` succeeds.

### `docker compose up` fails with "address already in use"

If startup fails with `ports are not available: ... bind: address already in use` on `5432` (Postgres), `6379` (Redis), or `9000`/`9001` (RustFS), you already have a host service holding that port — commonly a Homebrew/Postgres.app Postgres on `5432`. Remap the host-side port in `.env` and re-run:

```bash
# .env — host-side mapping only; the stack's internal traffic stays on 5432
POSTGRES_HOST_PORT=15432
```

The application services reach Postgres over the Docker network at `postgres:5432` regardless, so remapping the host port only changes how you reach it with host tooling (`psql -h localhost -p 15432`). The same pattern applies to `REDIS_HOST_PORT` / `OBJECT_STORE_API_HOST_PORT` / `OBJECT_STORE_CONSOLE_HOST_PORT`.

### "First-run admin password" doesn't appear in logs

See [If you lose the password](#if-you-lose-the-password) above: `docker compose exec api python -m app.cli reset-admin-password` works on a fresh install and an established deployment alike, without touching any data. Wiping the volumes with `docker compose down -v` also re-triggers the bootstrap, but only do that on a brand-new install with nothing in it yet — it destroys all local data.

### Chat returns "no model configured"

Verify your `.env` has at least one provider key set and that it matches the model alias in your chat. The default model alias is `smart`; verify the alias resolves to a configured provider in `gateway.yaml`.

### Citation engine fails on the sample NDA

The sample is markdown rather than PDF. The Citation Engine handles markdown with synthetic page boundaries; if you see verification errors, check the API logs. The ingestion pipeline is PyMuPDF and parses text-bearing documents only — there is no OCR step (scanned-PDF OCR is not implemented; DE-320), so a verification miss on your own upload usually means the file has no extractable text, not an OCR configuration issue. Confirm the document carries extractable text rather than being a scanned image.

### "Tier N not allowed" message

Your deployment's `allowed_tiers_global` disallows that tier, or the routed provider doesn't match your policy — either re-enable the tier for the quickstart or upgrade your provider configuration in `gateway.yaml`.

### "I want to use Mode 2 (local Ollama) instead"

See [Connect an AI model → Details: local Ollama](#6-connect-an-ai-model) above for the setup commands and the alias/gateway-config gotchas. Mode 2 is the air-gap-capable mode: once images are pulled, models are downloaded, and every alias you use (including `embedding`, if you use knowledge bases) points at a local provider, the deployment runs without internet. The starter skills run against a local model with calibration nuance that differs from the cloud Tier 4 path — expect different (typically slightly less polished) output than Claude / GPT-4.

To exercise the local path with `curl`:

```bash
# After the stack is up and qwen3.5:9b is pulled, the local-thinking alias
# dispatches to Ollama at Tier 1. (local-fast expects qwen3.5:4b-nvfp4 instead.)
curl -X POST http://localhost:8001/v1/chat/completions \
  -H "X-LQ-AI-Gateway-Key: ${LQ_AI_GATEWAY_KEY}" \
  -H "content-type: application/json" \
  -d '{"model": "local-thinking", "messages": [{"role": "user", "content": "hello"}]}'
```

### "I see the OpenWebUI shell at `/`, not the LQ.AI shell"

That's expected: the upstream OpenWebUI fork's chat shell lives at `/` and is preserved untouched per [ADR 0009](adr/0009-web-lq-ai-shell-coexistence.md). The LQ.AI canonical experience is at `/lq-ai` — point your bookmark there. If you want `/` to redirect to `/lq-ai` instead, add a one-line `+page.svelte` at `web/src/routes/+page.svelte` (or `(app)/+page.svelte`) that calls `goto('/lq-ai')` on mount. This is an operator-side decision; the upstream-shell-at-`/` posture is the default so the OpenWebUI fork's other features (admin, RAG, model management) remain reachable for operators who want them.

### My issue isn't here

File a GitHub issue with the `quickstart` label. Include: your OS and Docker version, the output of `docker compose ps`, the relevant log excerpt, and what you were doing when the issue surfaced. We'll add common gotchas to this section as they surface.

---

*Quickstart maintained alongside the PRD. Updates land in the same release cadence; substantive changes warrant cross-reference updates in the README.*
