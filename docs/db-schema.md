# LQ.AI — Canonical Database Schema

> **Purpose:** Single source of truth for the LQ.AI PostgreSQL schema. Every table, column, foreign key, and index lands here. When a feature requires a schema change, this document is updated in the same PR as the Alembic migration that implements it. Drift between this document and the migrations indicates a process failure.

The schema runs on PostgreSQL 16 with the `pgvector` extension for vector storage and `pg_trgm` for fuzzy text matching. The full-text search uses Postgres' built-in `tsvector` rather than an external service.

This document is structured by subsystem; tables that span subsystems (audit log, inference routing log) have their own section.

---

## Conventions

- **Primary keys:** the DDL blocks in this document are written with UUID v7 (`uuid_generate_v7()`) defaults for time-ordered insertion. The shipped migrations (`api/alembic/versions/`) instead default every primary key to `gen_random_uuid()` (UUIDv4, via the `pgcrypto` extension enabled in `0001_initial.py`) because the project has not taken on the `pg_uuidv7` extension dependency. Read the v7 defaults below as design intent, not as the deployed schema: primary keys are **not** time-ordered, so order by `created_at` / `timestamp`, never by `id`.
- **Timestamps:** `TIMESTAMPTZ` (with timezone). `created_at` and `updated_at` are required on every entity table; `updated_at` is set by trigger on UPDATE.
- **Soft deletes:** entities that should retain history use `deleted_at TIMESTAMPTZ NULL`. Hard deletes are reserved for GDPR Article 17 requests after the grace period.
- **Foreign keys:** named explicitly (`fk_<source_table>_<column>`); ON DELETE behavior specified.
- **Indexes:** named explicitly (`idx_<table>_<columns>`); composite indexes ordered by selectivity.
- **JSONB vs. dedicated tables:** dedicated tables for any field queried by index; JSONB for opaque payloads (audit details, skill examples on disk).
- **Naming:** snake_case for all identifiers; pluralized table names; singular column names.

---

## Core entity tables

### `users`

```sql
CREATE TABLE users (
    id                    UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
    email                 CITEXT NOT NULL UNIQUE,
    display_name          TEXT,
    hashed_password       TEXT NOT NULL,
    credential_version    INTEGER NOT NULL DEFAULT 0,  -- 0073: invalidates issued JWTs on password change
    is_admin              BOOLEAN NOT NULL DEFAULT FALSE,
    role                  TEXT NOT NULL DEFAULT 'member',       -- PRD §5.2 RBAC; CHECK (role IN ('admin','member','viewer','auditor'))
    mfa_enabled           BOOLEAN NOT NULL DEFAULT FALSE,
    must_change_password  BOOLEAN NOT NULL DEFAULT FALSE,  -- B2: first-run admin + reset-admin
    totp_secret           TEXT,
    recovery_codes        TEXT[],  -- bcrypt-hashed
    -- PRD §3.2 Wave A — Enhance Prompt reasoning visibility
    reasoning_visibility  TEXT NOT NULL DEFAULT 'disclosure',  -- CHECK (reasoning_visibility IN ('always_show','disclosure','on_request'))
    -- PRD §3.2.1 Wave B v2 — personalization preferences (frontend spec §4.3)
    featured_tools        TEXT NOT NULL DEFAULT 'prominent',   -- CHECK (featured_tools IN ('prominent','inline'))
    workspace_layout      TEXT NOT NULL DEFAULT 'three_pane',  -- CHECK (workspace_layout IN ('three_pane','two_pane','one_pane'))
    trust_pills           TEXT NOT NULL DEFAULT 'labels',      -- CHECK (trust_pills IN ('labels','dots'))
    provenance_pills      TEXT NOT NULL DEFAULT 'always',      -- CHECK (provenance_pills IN ('always','collapsed'))
    -- ADR 0045 §2 (migration 0080) — shell theme preference; stored, not yet acted on.
    appearance_theme      TEXT NOT NULL DEFAULT 'system',      -- CHECK (appearance_theme IN ('light','dark','system'))
    -- M4-C2 (migration 0044) — Autonomous Layer per-user opt-in; off by default.
    autonomous_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at         TIMESTAMPTZ,
    deleted_at            TIMESTAMPTZ,
    deletion_scheduled_at TIMESTAMPTZ
);

CREATE INDEX idx_users_email_active ON users(email) WHERE deleted_at IS NULL;
CREATE INDEX idx_users_deletion_scheduled ON users(deletion_scheduled_at) WHERE deletion_scheduled_at IS NOT NULL;
```

**Column notes.**

| Column | Migration | Notes |
|---|---|---|
| `role` | 0017; widened 0065 | RBAC per PRD §5.2 (`admin`, `member`, `viewer`, `auditor`). Kept in sync with `is_admin` (role=`admin` iff `is_admin=true`). `auditor` (0065) is a read-only, deployment-wide cross-user reviewer role — non-mutating like `viewer`, but distinct: see the cross-user auditor spec. |
| `credential_version` | 0073 | Starts at zero for existing and new users; incremented under a user-row lock on admin reset, self-service password change, and CLI reset. Access and MFA JWTs must match it. Refresh sessions are revoked in the same transaction. |
| `reasoning_visibility` | 0015 | Enhance Prompt reasoning display mode (§3.2). Default `disclosure` = collapsed behind toggle. |
| `featured_tools` | 0019 | Dashboard tool surfacing: `prominent` (cards) vs. `inline` (toolbar only). |
| `workspace_layout` | 0019 | Matter workspace pane count for Wave C: `three_pane`, `two_pane`, `one_pane`. |
| `trust_pills` | 0019 | Ambient trust label format: `labels` (full text) vs. `dots` (minimal). |
| `provenance_pills` | 0019 | Per-message skill/tier/provider pill row: `always` visible vs. `collapsed`. |
| `appearance_theme` | 0080 | LQ.AI shell theme ([ADR 0045 §2](adr/0045-lq-ai-shell-redesign.md)): `light`, `dark`, or `system` (Match system; the default, which existing users receive). CHECK `chk_users_appearance_theme_enum`. |
| `autonomous_enabled` | 0044 | M4-C2 Autonomous Layer opt-in. `FALSE` by default; the autonomous executor and trigger surfaces are inert for a user until they flip this on. |

`must_change_password` is set to TRUE for:
- the auto-created first-run admin (Task B2 / migration `0002`),
- any user touched by `python -m app.cli reset-admin-password`.
- users provisioned or reset through the admin user API.

Authenticated endpoints (other than `GET /users/me`, `POST /auth/logout`, and `POST /auth/change-password`) return HTTP 403 with `error.code = "password_change_required"` while this flag is true. The flag is cleared by a successful `POST /auth/change-password`.

### `user_sessions`

Refresh tokens, hashed; access JWTs are not stored, but their credential version is checked
against the user row on every request.

```sql
CREATE TABLE user_sessions (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_token_hash  TEXT NOT NULL,
    user_agent          TEXT,
    ip_address          INET,
    expires_at          TIMESTAMPTZ NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at          TIMESTAMPTZ
);

CREATE INDEX idx_user_sessions_user_id ON user_sessions(user_id);
CREATE INDEX idx_user_sessions_token_hash ON user_sessions(refresh_token_hash) WHERE revoked_at IS NULL;
CREATE INDEX idx_user_sessions_expires ON user_sessions(expires_at);
```

### `user_export_jobs`

Per-user GDPR Article 20 export job, tracked from queued → processing →
completed/failed. The actual ZIP bytes live in S3-compatible object storage under
`storage_key`; the table itself is a job-state ledger that
`POST /users/me/export` writes to and the worker mutates.

```sql
CREATE TABLE user_export_jobs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status          TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at      TIMESTAMPTZ,
    completed_at    TIMESTAMPTZ,
    storage_key     TEXT,
    error_message   TEXT,
    expires_at      TIMESTAMPTZ
);

CREATE INDEX idx_user_export_jobs_user_created ON user_export_jobs (user_id, created_at DESC);
CREATE INDEX idx_user_export_jobs_expires ON user_export_jobs (expires_at) WHERE storage_key IS NOT NULL;
```

`expires_at` is set to `now() + 7 days` when the worker completes; an
hourly GC cron clears `storage_key` (and deletes the object-store bytes) once
that timestamp passes. The row itself is retained so status polling
remains deterministic for a recently-deleted bundle.

`status` is TEXT + CHECK rather than a Postgres ENUM so adding a state
later doesn't require a schema migration; the running set is fixed at
4 values.

ON DELETE CASCADE on `user_id` so the D6 hard-delete worker can drop a
user without needing to manually clear export-job rows first.

---

## Projects (matter-scoped containers)

### `projects`

Landed in migration `0004_create_projects.py` (Task C7). The migration
ships what's runnable today; the doc-aspirational `uuid_generate_v7()`
default is replaced with `gen_random_uuid()` (UUIDv4, via the pgcrypto
extension enabled in 0001) until the project takes on the
`pg_uuidv7` extension dependency.

Soft-delete uses `archived_at` (not `deleted_at`) to match the PRD §3.11
language ("archive a Project when the matter closes; it is searchable
but does not clutter the active list"). The semantics are equivalent;
the column-name choice keeps the user-facing concept grounded.

```sql
CREATE TABLE projects (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id                 UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    name                     TEXT NOT NULL,
    slug                     TEXT NOT NULL,  -- URL-friendly identifier; unique-per-owner-active
    description              TEXT,
    context_md               TEXT,  -- free-form markdown
    privileged               BOOLEAN NOT NULL DEFAULT FALSE,
    minimum_inference_tier   SMALLINT,
    max_egress_tier          SMALLINT,  -- 0070: matter-scoped tool-egress ceiling, 1-5, NULL = none
    is_sandbox               BOOLEAN NOT NULL DEFAULT FALSE,  -- 0022: system-managed try-it sandbox
    share_scope              TEXT NOT NULL DEFAULT 'personal',  -- 0078: personal | members | org
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    archived_at              TIMESTAMPTZ,  -- soft-delete; NULL means active
    CONSTRAINT chk_projects_tier_range CHECK (
        minimum_inference_tier IS NULL OR (minimum_inference_tier BETWEEN 1 AND 5)
    ),
    CONSTRAINT chk_projects_max_egress_tier_range CHECK (  -- 0070
        max_egress_tier IS NULL OR (max_egress_tier BETWEEN 1 AND 5)
    ),
    CONSTRAINT chk_projects_privileged_implies_tier CHECK (
        (privileged = false) OR (minimum_inference_tier IS NOT NULL)
    ),
    CONSTRAINT chk_projects_name_len CHECK (
        char_length(name) > 0 AND char_length(name) <= 200
    ),
    CONSTRAINT chk_projects_slug_len CHECK (
        char_length(slug) > 0 AND char_length(slug) <= 80
    ),
    -- Migration 0078.
    CONSTRAINT chk_projects_share_scope_enum CHECK (
        share_scope IN ('personal', 'members', 'org')
    ),
    -- A sandbox is per-user scratch space; sharing one would leak a
    -- colleague's try-it project into the matter list.
    CONSTRAINT chk_projects_sandbox_personal CHECK (
        (is_sandbox = false) OR (share_scope = 'personal')
    )
);

CREATE INDEX idx_projects_owner_active
    ON projects (owner_id, created_at DESC)
    WHERE archived_at IS NULL;

-- Migration 0022: non-sandbox active projects (the default list query).
CREATE INDEX idx_projects_not_sandbox
    ON projects (owner_id, created_at)
    WHERE is_sandbox = false AND archived_at IS NULL;

-- Slug uniqueness scoped to (owner, active). Archived projects free
-- their slug so a user can reuse it on a new active project.
CREATE UNIQUE INDEX idx_projects_slug_owner_active
    ON projects (owner_id, slug)
    WHERE archived_at IS NULL;

CREATE TRIGGER trg_projects_set_updated_at
    BEFORE UPDATE ON projects
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
```

**Column notes.**

| Column | Migration | Notes |
|---|---|---|
| `is_sandbox` | 0022 | System-managed flag for the per-user skill try-it sandbox (`slug='__sandbox__'`). `POST /projects/sandbox/ensure` creates or returns the row. Sandbox projects are excluded from the default `GET /projects` list; the `include_sandbox` / `only_sandbox` query params control visibility. |
| `share_scope` | 0078 | Ambient grant over the matter. `personal` — owner + explicit `project_members` rows only. `members` — same reach; marks a matter as deliberately restricted rather than never shared. `org` — every non-blocked user in the deployment gets **read**; writing still requires an explicit membership row. A `blocked` membership row overrides all three. New matters take `LQ_AI_MATTER_DEFAULT_SHARE_SCOPE` (default `personal`) unless the caller sets one. Only a matter lead may change it. |

### `project_members` (migration 0078)

The matter roster. PRD §3.11 listed `share_scope` in the Project data
model and named `POST /api/v1/projects/{id}/share`; §3.11's M1 status
recorded share-with-group as deferred. This is that surface, shaped as a
roster rather than a one-shot share call so "who was on this matter, and
who put them there" is a table rather than an inference from an event log.

A matter is a `projects` row (ADR 0020 D3 — there is no separate `Matter`
model), so matter membership is project membership. The shape mirrors
`team_members` (0014) deliberately: composite PK, the same
CASCADE membership links and a nullable inviter field; the audit log retains invitation events.

```sql
CREATE TABLE project_members (
    project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id          UUID NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
    role             TEXT NOT NULL,
    added_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_project_members PRIMARY KEY (project_id, user_id),
    CONSTRAINT ck_project_members_role_enum CHECK (
        role IN ('lead', 'contributor', 'reader', 'blocked')
    )
);

-- Drives the "which matters can this user see" list query.
CREATE INDEX idx_project_members_user ON project_members (user_id);
```

**Roles.** `lead` — manage the roster, the share scope, the privilege
flag, the tier floor, and archiving. `contributor` — read and write the
matter and its attachments. `reader` — read only. `blocked` — a
**negative** grant: an ethical screen or conflict wall.

`blocked` is a role value rather than a separate table so the composite
primary key guarantees "is this person screened?" has exactly one answer
— a grant and a screen can never coexist on the same matter — and so the
roster answers both halves of a conflicts check from one indexed query.

**Resolution order** (`app/authz/matters.py`, the only place this is
decided):

1. a `blocked` row → no access. **Absolute**, and it beats `is_admin`: a
   wall an operator-admin can walk through is not a wall, and in a small
   firm the operator-admin is usually also a practising lawyer.
2. `projects.owner_id == caller` → `lead`. Ownership grants lead only after explicit denial is checked, so a matter whose lead row was deleted by hand never
   becomes unreachable by its own owner.
3. an explicit row → `lead` / `write` / `read`.
4. `share_scope = 'org'` → `read`, never write.
5. otherwise → no access, surfaced as **404 rather than 403** so an id
   probe cannot distinguish "no such matter" from "not yours". 403 is
   reserved for a caller who can already read the matter and is asking
   for more than their role allows.

There is deliberately **no operator-admin bypass and no `auditor`
branch**: before this table existed, `is_admin` did not let anyone read
another user's matter, and adding such a branch here would be a silent,
unaudited widening of cross-user access smuggled in under a collaboration
feature. The deployment-wide `auditor` role (migration 0065) retains legacy rights for non-matter ledger and receipt surfaces; matter-linked
content requires matter access before any privileged-reader shortcut.

**Backfill.** 0078 writes one `lead` row per existing project for its
owner (`added_by_user_id = owner_id`, `created_at = projects.created_at`),
so the resolver returns exactly the pre-migration answer for every
existing row.

### `project_files` and `project_skills`

Many-to-many join tables. A project can have multiple skills attached
and multiple files attached. `skill_name` is **text, not a FK** —
skills are filesystem-canonical per ADR 0004; there is no `skills`
SQL table.

```sql
CREATE TABLE project_files (
    project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file_id      UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    attached_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, file_id)
);

CREATE INDEX idx_project_files_file ON project_files (file_id);

CREATE TABLE project_skills (
    project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    skill_name   TEXT NOT NULL,
    attached_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, skill_name),
    CONSTRAINT chk_project_skills_name_len CHECK (
        char_length(skill_name) > 0 AND char_length(skill_name) <= 200
    )
);

CREATE INDEX idx_project_skills_skill ON project_skills (skill_name);
```

### `files.project_id` FK constraint (closed C4 deferred)

Migration 0003 (Task C4) added `files.project_id` as a nullable
column without an FK constraint because `projects` did not exist yet.
Migration 0004 closes that deferred item:

```sql
ALTER TABLE files
    ADD CONSTRAINT fk_files_project_id
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL;
```

`ON DELETE SET NULL` rather than `CASCADE` because the file is
independently owned by its `owner_id` and may be in other projects via
the `project_files` join (the `files.project_id` column is the file's
*primary* project; the join table is the many-to-many relation).

### `project_knowledge_bases` (migration 0021)

Many-to-many join binding knowledge bases to projects (a project can
surface multiple KBs; a KB can be attached to multiple projects).
Distinct from `knowledge_bases.project_id`, which is the KB's *primary*
project; this table is the many-to-many attach relation.

```sql
CREATE TABLE project_knowledge_bases (
    project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,            -- fk_project_knowledge_bases_project_id
    knowledge_base_id    UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,     -- fk_project_knowledge_bases_kb_id
    attached_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    attached_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,                       -- fk_project_knowledge_bases_attached_by
    CONSTRAINT pk_project_knowledge_bases PRIMARY KEY (project_id, knowledge_base_id)
);

CREATE INDEX idx_project_knowledge_bases_kb_id
    ON project_knowledge_bases (knowledge_base_id);
```

---

## Chats and messages

> **Implementation notes (Task C3, migration 0006).** The shapes below
> are what migration `0006_create_chats_and_messages.py` actually
> creates. They diverge from the PRD-era sketch in three places that
> were resolved during C3 — recording them here so the doc and the
> migration stay in lockstep:
>
> 1. **Soft-delete column is `archived_at`, not `deleted_at`.** Matches
>    C7's projects soft-delete posture (we don't conflate "user
>    archived this" with "this is scheduled for hard-delete"; D6 owns
>    the latter).
> 2. **`title` is NOT NULL with default `'New chat'`.** The API
>    auto-renames the chat from the first user message's first 80
>    chars on the first `POST /messages`; the default is what stands
>    if the user never sends a message.
> 3. **`messages.cost_estimate_micros` is BIGINT (USD micros)**, not
>    `NUMERIC(10,4)`. Storing as integer micros avoids float
>    round-trip drift in the audit log. Conversion factor is `1 micro
>    = 1e-6 USD`; the API's `usd_to_micros` / `micros_to_usd` helpers
>    in `app/schemas/chats.py` translate.
> 4. **`messages.applied_skills` is `text[]`** (denormalized per ADR
>    0007), not a join table. Skills are filesystem-canonical (no SQL
>    `skills` table to FK to), and audit reads are write-light.
> 5. **`messages.error_code`** is a new column persisted when an
>    assistant message fails mid-stream or the gateway raises. Carries
>    the canonical `app.errors` code (e.g., `provider_unavailable`).
> 6. **`messages.citations`** is `JSONB` with default `'[]'`. M1 stored
>    the empty list; M2-A2 chose the relational
>    `message_citations` table (one row per citation, see below) over
>    JSONB-on-message for queryability. The JSONB column stays at its
>    `'[]'` default and the M2-A2 chat-send path leaves it alone — it
>    is slated for retirement by M2-C2 (failed-citation UI rendering),
>    which will read exclusively from `message_citations`.

### `chats`

```sql
CREATE TABLE chats (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id    UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    project_id  UUID REFERENCES projects(id) ON DELETE SET NULL,
    title       TEXT NOT NULL DEFAULT 'New chat'
                  CHECK (char_length(title) > 0 AND char_length(title) <= 200),
    archived_at TIMESTAMPTZ,
    -- Opt-in per-chat "sticky skills" set (issue #207 finding 4, migration 0056).
    -- Empty = sticky toggle OFF (fail-restrictive; a new chat never inherits it).
    -- When non-empty, these skill slugs are unioned into every turn's effective
    -- skills until cleared. Set via MessageCreate.set_sticky.
    sticky_skills TEXT[] NOT NULL DEFAULT '{}',
    -- Session-owned chat marker (WS-D PR2, migration 0063). Non-null when this
    -- chat was manufactured by an autonomous session to route its work product
    -- through the citation ledger + fiduciary gate. Excluded from list_chats and
    -- search_chats so it is invisible in the user's chat list. Direct GET by id
    -- still works. ON DELETE SET NULL so archiving the session doesn't cascade.
    autonomous_session_id UUID REFERENCES autonomous_sessions(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_chats_owner_active ON chats(owner_id, created_at DESC)
    WHERE archived_at IS NULL;
CREATE INDEX idx_chats_project_active ON chats(project_id)
    WHERE project_id IS NOT NULL AND archived_at IS NULL;

-- updated_at maintenance via the set_updated_at() trigger from migration 0001.
CREATE TRIGGER trg_chats_set_updated_at
    BEFORE UPDATE ON chats FOR EACH ROW EXECUTE FUNCTION set_updated_at();
```

### `chat_attached_skills` and `chat_attached_files`

> **Status (M1).** Not implemented yet. The C3 implementation captures
> per-message `applied_skills` directly on the `messages` row — see
> below — which is sufficient for the M1 audit-log requirement. Chat-
> level (rather than per-message) attachment surfaces would land in a
> later task if the UI needs them; the schema below is preserved as a
> forward-looking sketch.

```sql
-- Forward-looking; not in M1.
-- CREATE TABLE chat_attached_skills (
--     chat_id      UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
--     skill_name   TEXT NOT NULL,
--     skill_version TEXT,
--     skill_inputs JSONB,
--     attached_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
--     PRIMARY KEY (chat_id, skill_name)
-- );
-- CREATE TABLE chat_attached_files (
--     chat_id      UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
--     file_id      UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
--     attached_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
--     PRIMARY KEY (chat_id, file_id)
-- );
```

### `messages`

```sql
CREATE TABLE messages (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    chat_id                  UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role                     TEXT NOT NULL CHECK (role IN ('user','assistant','system','tool')),
    content                  TEXT NOT NULL,
    -- Per ADR 0007: skills the gateway applied for THIS exchange.
    -- Denormalized text array; skills are filesystem-canonical.
    applied_skills           TEXT[] NOT NULL DEFAULT '{}'::text[],
    -- Routing metadata (assistant messages only; NULL for user/system/tool).
    routed_inference_tier    SMALLINT CHECK (routed_inference_tier IS NULL
                                             OR (routed_inference_tier BETWEEN 1 AND 5)),
    routed_provider          TEXT,
    routed_model             TEXT,
    prompt_tokens            INTEGER CHECK (prompt_tokens IS NULL OR prompt_tokens >= 0),
    completion_tokens        INTEGER CHECK (completion_tokens IS NULL OR completion_tokens >= 0),
    -- Cost stored as integer USD micros (1 micro = 1e-6 USD) to avoid
    -- float-precision drift in the audit trail. Wire shape converts
    -- back to a USD float for client friendliness.
    cost_estimate_micros     BIGINT,
    -- Populated when the assistant message failed mid-stream or the
    -- gateway raised an LQAIError. Carries the canonical lq_ai.errors
    -- code (e.g., 'provider_unavailable', 'gateway_timeout'). NULL on
    -- success.
    error_code               TEXT,
    -- M2's citation engine populates this. C3 stores [].
    citations                JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_messages_chat_created ON messages(chat_id, created_at);
```

#### Runs in chat: `kind = 'run'` and `autonomous_session_id` (0074; ADR 0038 proposed)

The sketch above does not show `messages.kind`. Migration 0020 added it, with
`chk_messages_kind` over `user`, `ai`, `refusal` and `system`. Migration
[0074](../api/alembic/versions/0074_runs_in_chat.py) changes `messages` as below.
The migration shipped in v0.9.1 with the experimental implementation described
in [ADR 0038](adr/0038-governed-runs-in-chat.md).

```sql
ALTER TABLE messages DROP CONSTRAINT chk_messages_kind;
ALTER TABLE messages ADD CONSTRAINT chk_messages_kind
  CHECK (kind IN ('user', 'ai', 'refusal', 'system', 'run'));
ALTER TABLE messages ADD COLUMN autonomous_session_id uuid
  CONSTRAINT fk_messages_autonomous_session_id
  REFERENCES autonomous_sessions(id) ON DELETE SET NULL;
ALTER TABLE messages ADD CONSTRAINT chk_messages_run_binding
  CHECK (autonomous_session_id IS NULL OR (kind = 'run' AND role = 'assistant'));
CREATE UNIQUE INDEX uq_messages_autonomous_session
  ON messages(autonomous_session_id) WHERE autonomous_session_id IS NOT NULL;
```

- A governed run's reply is one assistant message of kind `run`.
  `autonomous_session_id` links it to the run's root autonomous session and is
  NULL on every other message. Deleting the session leaves the message and
  clears the link (`ON DELETE SET NULL`).
- `chk_messages_run_binding` allows the link only on an assistant message of
  kind `run`. The partial unique index `uq_messages_autonomous_session` allows
  one message per session and indexes only rows where the link is set.
- `chats.autonomous_session_id` is not reused for this: it marks hidden,
  session-owned chats and removes them from chat lists.
- The message holds the link. Run records stay authoritative. At delivery one
  transaction writes the answer into `content`, the message's `applied_skills`,
  tier, provider, model, token and cost fields, and its `work_product_attribution`
  row, together with the delivery audit row. A run that ends without an answer
  leaves `content` empty, and history replay skips assistant messages with no
  content.
- Downgrade refuses while any message has `kind = 'run'` or a session link;
  see [Governed runs in chat and closing a run](#governed-runs-in-chat-and-closing-a-run-0074-to-0077-adr-0038-proposed).

### Agent store: `agents`, `agent_versions` and the agent pointers (migration 0083)

> **Status.** The tables and columns exist. The agent endpoints
> (`api/app/api/agents.py`, through `api/app/agents/store.py`) save a user's
> agent file as an agent and its versions, and read them back; they also
> retire an agent and delete an agent or one version
> (`api/app/agents/lifecycle.py`). A function that stores the built-in
> default agent's row and this release's version of it exists
> (`store_default_agent`, `api/app/agents/builtin.py`). The API calls it
> at start-up only when the operator has agents in effect
> (`LQ_AI_AGENTS_ENABLED` with `LQ_AI_AGENTS_DEVELOPER_PREVIEW`;
> `api/app/agents/setting.py`); with agents off no agent row is stored, so
> the downgrade below stays possible. Switching agents off later leaves the
> built-in row in place, and the downgrade then refuses. A delete moves the chats on the deleted
> versions. With agents in effect, a chat's owner sets the chat's pointer by
> creating or editing the chat, and a turn's start sets a chat with none to
> the default agent's newest active version and moves a chat on a retired
> agent there (`api/app/agents/chat_agent.py`). The chat send path does not
> set the reply's pointers or `ended`.
> Every existing chat and message has NULL pointers after the upgrade;
> nothing is backfilled. The file these rows hold is the agent file format
> in `api/app/agents/file_format.py` and [`agents/README.md`](../agents/README.md).

```sql
CREATE TABLE agents (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- NULL only for a built-in agent.
    owner_id    UUID REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL
                  CHECK (name ~ '^[a-z][a-z0-9-]*$' AND char_length(name) <= 64),
    is_builtin  BOOLEAN NOT NULL DEFAULT false,
    state       TEXT NOT NULL DEFAULT 'active'
                  CHECK (state IN ('active', 'retired', 'deleted')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_agents_builtin_has_no_owner CHECK (is_builtin = (owner_id IS NULL)),
    CONSTRAINT chk_agents_builtin_active CHECK (NOT is_builtin OR state = 'active')
);
CREATE UNIQUE INDEX uq_agents_owner_name ON agents(owner_id, name)
    WHERE owner_id IS NOT NULL AND state <> 'deleted';
CREATE UNIQUE INDEX uq_agents_builtin_name ON agents(name) WHERE is_builtin;
CREATE TRIGGER trg_agents_set_updated_at
    BEFORE UPDATE ON agents FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE agent_versions (
    agent_id    UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    version     INTEGER NOT NULL CHECK (version >= 1),
    -- The saved file. NULL only once the version is deleted.
    text        TEXT,
    -- SHA-256 of text with line endings normalised (fingerprint_agent_text).
    fingerprint TEXT NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    state       TEXT NOT NULL DEFAULT 'active'
                  CHECK (state IN ('active', 'withdrawn', 'deleted')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_agent_versions PRIMARY KEY (agent_id, version),
    CONSTRAINT chk_agent_versions_text_kept CHECK ((state = 'deleted') = (text IS NULL))
);

-- The version a chat runs on, and whether it is kept out of the chat list.
ALTER TABLE chats ADD COLUMN agent_id UUID;
ALTER TABLE chats ADD COLUMN agent_version INTEGER;
ALTER TABLE chats ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE chats ADD CONSTRAINT chk_chats_agent_pointer_pair
    CHECK ((agent_id IS NULL) = (agent_version IS NULL));
ALTER TABLE chats ADD CONSTRAINT fk_chats_agent_version
    FOREIGN KEY (agent_id, agent_version)
    REFERENCES agent_versions(agent_id, version) ON DELETE RESTRICT;
ALTER TABLE chats ADD CONSTRAINT chk_chats_hidden_has_agent
    CHECK (NOT hidden OR agent_id IS NOT NULL);
CREATE INDEX idx_chats_agent_version ON chats(agent_id, agent_version)
    WHERE agent_id IS NOT NULL;
CREATE INDEX idx_chats_hidden_by_agent ON chats(agent_id, owner_id, created_at DESC)
    WHERE hidden;

-- On a reply: the version its turn ran on, and how the turn ended.
ALTER TABLE messages ADD COLUMN agent_id UUID;
ALTER TABLE messages ADD COLUMN agent_version INTEGER;
ALTER TABLE messages ADD COLUMN ended TEXT;
ALTER TABLE messages ADD CONSTRAINT chk_messages_agent_pointer_pair
    CHECK ((agent_id IS NULL) = (agent_version IS NULL));
ALTER TABLE messages ADD CONSTRAINT fk_messages_agent_version
    FOREIGN KEY (agent_id, agent_version)
    REFERENCES agent_versions(agent_id, version) ON DELETE RESTRICT;
ALTER TABLE messages ADD CONSTRAINT chk_messages_agent_on_reply
    CHECK (agent_id IS NULL OR role = 'assistant');
ALTER TABLE messages ADD CONSTRAINT chk_messages_ended
    CHECK (ended IS NULL OR (role = 'assistant' AND ended IN (
        'completed', 'rounds_limit', 'spend_limit', 'stopped_by_user',
        'connection_closed', 'failed', 'pause_expired')));
CREATE INDEX idx_messages_agent_version ON messages(agent_id, agent_version)
    WHERE agent_id IS NOT NULL;
```

- **Agents.** A user's agent has an owner. The built-in default agent has
  no owner and `is_builtin = true`; the checks hold the two together and
  keep a built-in agent `active`, so it cannot be retired or deleted. An
  agent's owner and built-in flag never change (rule 5 below), and a
  trigger refuses a built-in agent's version marked `deleted` (rule 2).
  The schema does not stop other edits to a built-in agent's version
  rows, and it does not stop a user's version being marked `withdrawn`;
  those are the API's rules. The user export does not include these
  tables or columns yet. `retired` takes an agent out of the lists and
  out of new chats (rule 6 below). Chats already on a retired agent stay
  on it until the server moves them off it (at the chat's next turn, a
  later slice), which is why retiring, unlike deleting or withdrawing,
  does not have to move chats in the same transaction. A `deleted` agent keeps its row and `name`, so replies
  that ran on it still name it. A name is unique per owner among agents
  that are not deleted, and unique among built-in agents. Restoring a
  deleted agent or version, or making a withdrawn version active again,
  is allowed by the database and left to the API.
- **Versions.** One row per saved version, numbered per agent from 1.
  `text` is the file as saved; a built-in agent's version holds the file
  as shipped, `version` line included. A `withdrawn` version keeps its
  text and can no longer be run. A `deleted` version keeps its row and
  `fingerprint` and loses its text, so the pointers to it stay valid.
  Rows are not removed while a chat or a reply points at them
  (`ON DELETE RESTRICT`), and a version never moves to another agent.
- **Pointers.** Both halves of a pointer are set or both are NULL; with
  only one set, the foreign key would not be checked. A chat with no agent
  has a NULL pointer. A reply's pointer and `ended` are allowed only on
  `role = 'assistant'`. `ended` is NULL on every message written before
  this migration and on every message today.
- **Hidden chats.** `hidden` marks a chat kept out of the chat list. A
  hidden chat always has an agent. `idx_chats_hidden_by_agent` finds a
  user's hidden chats for an agent, newest first. Nothing sets `hidden`
  yet, and the chat list and search do not read it yet.
- **Deleting a user account.** The account-deletion job removes the
  user's chats first; the user's agents and their versions then go with
  the user (`ON DELETE CASCADE`). The only foreign keys into the agent
  tables are `agent_versions.agent_id`, `chats` (agent_id, agent_version)
  and `messages` (agent_id, agent_version). Because a chat's agent and a
  reply's agent must be the chat owner's or the built-in one (rule 1
  below), every pointer to a user's agent sits in that user's own chats,
  which the job removes first. No state the database admits lets an agent
  pointer block the deletion.
- **Downgrade** refuses while any `agents` row or any `messages.ended`
  value exists. It drops the rule triggers and their functions.

#### Rules across tables (triggers, migration 0083)

| Rule | Refused | Trigger (function) and what fires it |
|---|---|---|
| 1. A chat's agent is its owner's or the built-in agent | a chat pointing at another user's agent | `trg_chats_agent_pointer` (`enforce_chat_agent`): insert, or update of `agent_id`, `agent_version`, `owner_id`, when the pointer is set |
| 1. A reply's agent is its chat owner's or the built-in agent | a reply naming another user's agent | `trg_messages_agent_pointer` (`enforce_reply_agent`): insert, or update of `agent_id`, `agent_version`, `chat_id`, when the pointer is set. `trg_chats_owner_replies` (`enforce_chat_owner_replies`): a change of the chat's `owner_id` |
| 2. A built-in agent's version is never deleted | a built-in version with `state = 'deleted'` | `trg_agent_versions_rules` (`enforce_agent_version_rules`): insert, or update of `agent_id`, `state`, `text` |
| 3. An agent is deleted only once every version has lost its text | an agent marked `deleted` while a version keeps its text | `trg_agents_rules` (`enforce_agent_rules`): an agent's `state` becoming `deleted`. `trg_agent_versions_rules`: a version with text written to a deleted agent |
| 4. A chat points only at an `active` version | a chat on a `withdrawn` or `deleted` version | `trg_chats_agent_pointer`; `trg_agent_versions_rules`: a version leaving `active` while a chat points at it |
| 5. An agent's owner and built-in flag, and a version's agent, never change | any such update | `trg_agents_rules`: update of `owner_id` or `is_builtin`. `trg_agent_versions_rules`: update of `agent_id` |
| 6. A chat is never set to a retired agent | a chat inserted with, or changed to, a version of a retired agent, including another version of the retired agent it is already on | `trg_chats_agent_pointer`: insert, or an update that changes `agent_id` or `agent_version`. An update that leaves the pointer as it is (a title, `updated_at`, or the pointer named but unchanged) passes; retiring an agent is never refused, and moving a chat off a retired agent is allowed |
| 7. The built-in agent's only active version never leaves use | a built-in version going from `active` to `withdrawn` when no other version of the built-in agent is active (`deleted` is already refused by rule 2) | `trg_agent_versions_rules`: update of `state`. Inserting the built-in agent's row with no version yet, then its first version, is allowed |

- A reply may name any version: an old reply names the version it ran on,
  even after that version is withdrawn or deleted. Rule 4 is for chats
  only. Version rows are never removed, so those replies keep a valid
  foreign key, and a deleted agent's row keeps its name.
- The triggers run after the row is written and fire only on the columns
  listed. A message or chat written without an agent pointer runs no rule
  query, with one exception: changing the owner of any chat checks that
  chat's replies.
- **Locks.** For each pair of writes that could break a rule between
  them, one side locks the row the other side writes, so the second waits
  for the first and then sees its committed result. Not every read is
  locked; each pair is covered once:
  - *A reply against a change of its chat's owner.* The reply takes
    `FOR KEY SHARE` on the chat (as its foreign key check does) and reads
    the owner afterwards; the owner change locks its own chat row
    `FOR UPDATE`, which waits for open replies, before it checks them.
  - *A chat against its version leaving use.* The chat takes `FOR SHARE`
    on the version; the version's own update waits for it.
  - *A reply against a delete of the version it names* (the delete's
    open-matter check, in the API, not a trigger). The reply's foreign key
    check takes `FOR KEY SHARE` on the version; a delete of a version, or
    of an agent, locks the version rows `FOR UPDATE` before it reads the
    replies. So a version with a reply in an ordinary chat of an open
    matter, committed before the delete, cannot be deleted: the delete
    waits for that reply and then finds it. A reply written after the
    lock waits for the delete to commit and is then written naming the
    deleted version: a turn already under way may still finish on it.
  - *A version with text against its agent being deleted.* The version
    takes `FOR KEY SHARE` on the agent and reads its state afterwards; the
    trigger on the agent's own update to `deleted` locks its row
    `FOR UPDATE` before it checks the versions. (Separately, the write
    order below has an agent's delete lock that row at its start, so it
    and a version save through the API wait for each other.)
  - *Two withdrawals of the built-in agent's versions.* Each takes
    `FOR NO KEY UPDATE` on the built-in agent's row before counting its
    other active versions, so the second waits for the first and counts
    after it. That lock does not conflict with the `KEY SHARE` version
    saves hold.
  - An agent's owner and built-in flag, and a version's agent, never
    change, so reads of them take no lock.
  - *A chat set to an agent against the agent being retired.* No lock:
    retiring never reads chats, so a chat set while a retirement is still
    open is the same as one set just before it, and stays on the agent
    like any other chat already on it. Once the retirement has committed,
    a new chat on that agent is refused.
- **What the locks cost.** `KEY SHARE` does not conflict with ordinary
  updates, so a chat's title or `updated_at` never waits for an open
  reply. An agent's row is different: a version save through the API
  holds `FOR NO KEY UPDATE` on it until it commits (see the write order),
  so any other update of that agent (retiring it, its `updated_at`, its
  delete) waits behind an open save of it. The `FOR SHARE` lock on
  a version is held by every open transaction that points a chat at it,
  so withdrawing or deleting that version (for the built-in agent, an
  old default version that many chats may still use) waits for those
  transactions. A chat owner change, or an agent delete, waits for open
  replies on that chat, or open version saves on that agent. A delete of
  a version or an agent waits for every open transaction that wrote a
  reply naming those versions, and a reply naming them waits while such a
  delete is open.
- **Where the wait becomes a deadlock.** Two interleavings end with
  one of the two transactions failing with a deadlock error (SQLSTATE
  `40P01`). Each involves a rare operation that would have to wait or
  fail anyway. Which side PostgreSQL fails depends on timing; the writer
  that gets `40P01` retries its transaction. The retire and delete
  endpoints do not retry: they roll back and answer 409
  `agent_change_conflict` (also for a serialization failure, `40001`),
  and the caller sends the request again.
  - *A chat's owner changes while a turn is open in it.* The turn saves a
    reply (with an agent pointer or without one) and then updates the
    chat; meanwhile another transaction changes that chat's owner. The
    owner change waits for the reply, and the turn's chat update waits
    for the owner change. This applies to any chat, with or without an
    agent, because the owner-change trigger fires on every chat. Nothing
    in the API changes a chat's owner today.
  - *A release withdraws an old default version while a user moves a
    chat onto it.* The release has moved some chats off the version and
    is waiting to withdraw it; the user's transaction has set a chat to
    that version and then edits a chat the release already moved. Each
    waits for the other. Two release transactions withdrawing default
    versions at once can deadlock the same way, on the version rows and
    on the built-in agent's row that rule 7 locks. The default agent's
    write (`store_default_agent`, not yet called) serialises that work across API processes
    with a transaction-scoped advisory lock, and every chat move locks
    chats in id order; the first interleaving, with a user's own
    transaction, remains possible once chats can be set by users.
  - *A turn writes its reply while the version it ran on is deleted, and
    already holds a lock the delete needs.* The delete holds the version
    row; the reply waits for it. If the turn's transaction had already
    updated its chat before writing the reply, the delete's move of that
    chat waits for the turn. A turn that writes its reply first and then
    updates its chat, as in the first interleaving above, does not meet
    this.
    In a hidden try chat, the delete removes the chat before it locks the
    version, so a try reply written after that fails on its chat's foreign
    key, or, if its version lock was granted first, with `40P01`.
- **An agent deleted while a version is saved does not deadlock.** The
  save locks the agent's row first, so the two never hold locks the other
  needs in the opposite order. What happens depends on the delete
  (tested in `api/tests/agents/test_agent_store_saves.py`):
  - A delete that locks the agent's row `FOR UPDATE` first, as the write
    order below requires, waits for an open save; once the save commits,
    it sees the new version, clears it with the others, and succeeds. A
    save that starts while such a delete is open waits for it, then
    finds the name free and makes a new agent.
  - A delete written without that lock clears the versions it can see,
    then waits on the agent's row behind the open save. Once the save
    commits, its new version still has text, so marking the agent
    `deleted` is refused by rule 3 (SQLSTATE `23514`), not by a deadlock.
  - A delete that commits after a save's insert found the name taken and
    before the save locks the row leaves the save nothing to lock; the
    save tries its insert once more and makes a new agent.
- **Write order.** The triggers are immediate, not deferred, so each
  statement must leave the rules true. Writers follow this order inside
  one transaction:
  - *Saving a version of a user's agent* (`save_agent_text`): insert the
    agent if the owner has none of that name (`ON CONFLICT DO NOTHING`),
    then lock the agent's row `FOR NO KEY UPDATE`, then read its newest
    version, then insert the next version, then update the agent's
    `updated_at`. The lock comes before any version row, so two saves of
    one agent take consecutive numbers. If the agent the insert found
    was deleted before the lock, the save inserts once more and makes a
    new agent.
  - *A release replacing the default version* (`store_default_agent`,
    run by the API at start-up with agents in effect): take the advisory
    lock, add the built-in agent's row if absent, then add the new default version, then, for each version the
    release withdraws, move every chat on it to the newest active default
    version and mark it `withdrawn`. The old one cannot be withdrawn while
    it is the built-in agent's only active version (rule 7).
  - *Withdrawing any other version*: first move every chat on it to
    another active version, then mark it `withdrawn`. Nothing does this
    today.
  - *Deleting a version* (`delete_agent_version`): first lock the agent's
    row `FOR UPDATE`, then delete the hidden try chats that ran the
    version, then lock the version's row `FOR UPDATE`, then check that it
    has not answered in an ordinary chat of an open matter (refused if it
    has), then delete again any try chat made before the lock, then move
    every other chat on it (archived ones included) to
    the built-in agent's newest active version, then set
    `state = 'deleted'` and `text = NULL`.
  - *Deleting an agent* (`delete_agent`): first lock the agent's row
    (`SELECT ... FOR UPDATE`), so that an open version save finishes
    first and no new one starts; then delete its hidden try chats, then
    lock all its version rows `FOR UPDATE` in version order, then check
    that none has answered in an open matter, then delete again any try
    chat made before the lock, then move its other chats
    to the built-in agent's newest active version, then delete every
    version (as above), then mark the agent `deleted`.
  - *Moving chats* (`move_chats`): lock the chats `FOR NO KEY UPDATE` in
    id order, then point each at the built-in agent's newest active
    version other than those being left, or clear the pointer when no
    such version is stored. Each move writes a `chat.agent_reassigned`
    audit row with no user as actor.
  - *Retiring an agent* (`retire_agent`): lock the agent's row
    `FOR NO KEY UPDATE`, then set `state = 'retired'`. Its chats stay.
    Retiring reads no replies and changes no version, so it takes no
    version lock.
  - *Moving a chat to another owner*: only when every reply in it that
    names an agent names the new owner's agent or the built-in one, and
    the chat's own agent is the new owner's or the built-in one.

### `inference_routing_log` FK closure (Task C3)

Migration 0006 also closes the A2-deferred FK constraints on the
`inference_routing_log.chat_id` and `inference_routing_log.message_id`
columns. Both `ON DELETE SET NULL` so audit history survives the
deletion of the underlying chat or message.

```sql
ALTER TABLE inference_routing_log
    ADD CONSTRAINT fk_inference_routing_log_chat_id
        FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE SET NULL,
    ADD CONSTRAINT fk_inference_routing_log_message_id
        FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE SET NULL;
```

### `message_citations`

Per M2-A2 (migration `0025_create_message_citations.py`). One row per
model-emitted citation, written by the chat-send path after the
assistant message is persisted and the Citation Engine has run its
verification cascade.

```sql
CREATE TABLE message_citations (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id                UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    source_file_id            UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    source_offset_start       INTEGER NOT NULL,
    source_offset_end         INTEGER NOT NULL,
    source_page               INTEGER,
    source_text               TEXT NOT NULL,
    verified                  BOOLEAN NOT NULL DEFAULT FALSE,
    verification_method       TEXT,  -- enum below
    verification_confidence   NUMERIC(3,2),
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_message_citations_offset_start_nonneg
        CHECK (source_offset_start >= 0),
    CONSTRAINT chk_message_citations_offset_end_gt_start
        CHECK (source_offset_end > source_offset_start),
    CONSTRAINT chk_message_citations_method_values
        CHECK (
            verification_method IS NULL
            OR verification_method IN (
                'exact_match', 'tolerant_match', 'llm_judge', 'ensemble', 'failed'
            )
        ),
    CONSTRAINT chk_message_citations_confidence_range
        CHECK (
            verification_confidence IS NULL
            OR (verification_confidence >= 0 AND verification_confidence <= 1)
        ),
    CONSTRAINT chk_message_citations_verified_has_method
        CHECK ((verified = false) OR (verification_method IS NOT NULL))
);

CREATE INDEX idx_message_citations_message ON message_citations(message_id);
CREATE INDEX idx_message_citations_file ON message_citations(source_file_id);
```

The `verification_method` enum carries the stage that produced the
verdict — every stage writes into the same row shape so the
persistence layer (and the UI) don't need to switch on stage:

| Value | Stage | Confidence | Lands in |
|---|---|---|---|
| `'exact_match'` | Stage 1: byte-for-byte against `documents.normalized_content[start:end]` | always `1.0` | **M2-A2 (here)** |
| `'tolerant_match'` | Stage 2: whitespace + OCR-artefact + smart-quote normalization | similarity-based | M2-B1 |
| `'llm_judge'` | Stage 3: LLM paraphrase judge | judge-reported | M2-C1 |
| `'ensemble'` | Stage 4: multi-model agreement for high-stakes ops | quorum-derived | M2-D1 |
| `'failed'` | Every stage rejected; rendered as unverified | NULL | M2-C2 wiring |

The `verified=true ⇒ verification_method IS NOT NULL` CHECK constraint
prevents a row from claiming verification without naming which stage
passed.

M2-A2 ships Stage 1 only: extraction (`app.citation.extraction`) finds
`"..." (Source: [N])` pairs in the assistant response, locates the
quote inside the cited retrieved chunk's content, and derives byte-
precise document offsets. The verifier (`app.citation.verification`)
confirms `normalized_content[start:end] == source_text` byte-for-byte.
Candidates that fail Stage 1 are dropped (not persisted) until later
stages ship; the M2-C2 UI work decides what to render for "model
emitted but we couldn't verify."

### `message_tool_sources` (migration 0055, PR6c)

One row per external source (e.g. a CourtListener case-law cluster) that a
research tool *returned* during an assistant turn. This is
**retrieval-provenance** — "sources consulted" — and is deliberately distinct
from `message_citations` (which is byte-offset quote-verification against
uploaded documents). PR6c scope: `source_kind='caselaw'` only; generic MCP
result provenance is deferred to DE-350.

```sql
CREATE TABLE message_tool_sources (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id   UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,  -- fk_message_tool_sources_message
    source_kind  VARCHAR(32) NOT NULL,   -- 'caselaw' in PR6c
    label        TEXT NOT NULL,          -- display name, e.g. "Roe v. Wade"
    subtitle     TEXT,                   -- e.g. "scotus · 1973-01-22"
    url          TEXT,                   -- canonical URL (CourtListener permalink)
    external_ref TEXT,                   -- provider's opaque identifier (e.g. cluster id)
    provider     VARCHAR(64) NOT NULL,   -- e.g. 'courtlistener'
    tool         VARCHAR(64) NOT NULL,   -- tool name that returned this source, e.g. 'search_case_law'
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ix_message_tool_sources_message_id ON message_tool_sources(message_id);
```

**Contrast with `message_citations`:**

| Concern | `message_citations` | `message_tool_sources` |
|---|---|---|
| What it records | Quote extracted from assistant response, byte-matched against uploaded document | External source a research tool returned during a turn |
| Input | Uploaded documents (KB / project files) | External provider APIs (CourtListener, etc.) |
| Verification | Byte-offset exact-match → tolerant → LLM judge | None — provenance only |
| Granularity | Byte span within a document chunk | One row per returned source cluster |
| Scope | M2+ (all document types) | PR6c (case-law); DE-350 for generic MCP |

The `(message_id)` index supports the per-turn sources fetch used by the
sources endpoint (Task 4) and the frontend citation rail (Task 5).

### `message_caselaw_citations` (migration 0057, P1-A1)

Quote-verified citations against external CourtListener opinions (P1-A1);
parallels `message_citations` but keyed to `opinion_id`/`cluster_id` with
offsets into the stored opinion plaintext, no `file_id`. One row per
verbatim passage in an assistant turn that was character-verified against a
CourtListener opinion the turn consulted. Written by the chat-finalize path
after the assistant message is persisted. ADR 0018 D2.

```sql
CREATE TABLE message_caselaw_citations (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id                UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,  -- fk_message_caselaw_citations_message
    opinion_id                BIGINT NOT NULL,
    cluster_id                BIGINT NOT NULL,
    source_offset_start       INTEGER NOT NULL,
    source_offset_end         INTEGER NOT NULL,
    source_text               TEXT NOT NULL,
    verified                  BOOLEAN NOT NULL DEFAULT FALSE,
    verification_method       TEXT,   -- 'exact_match' | 'tolerant_match' | NULL
    verification_confidence   FLOAT,
    partial                   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_message_caselaw_citations_offset_start_nonneg
        CHECK (source_offset_start >= 0),
    CONSTRAINT chk_message_caselaw_citations_offset_end_gt_start
        CHECK (source_offset_end > source_offset_start),
    CONSTRAINT chk_message_caselaw_citations_method_values
        CHECK (
            verification_method IS NULL
            OR verification_method IN ('exact_match', 'tolerant_match')
        ),
    CONSTRAINT chk_message_caselaw_citations_confidence_range
        CHECK (
            verification_confidence IS NULL
            OR (verification_confidence >= 0 AND verification_confidence <= 1)
        ),
    CONSTRAINT chk_message_caselaw_citations_verified_has_method
        CHECK ((verified = false) OR (verification_method IS NOT NULL))
);

CREATE INDEX ix_message_caselaw_citations_message_id ON message_caselaw_citations(message_id);
```

Unlike `message_citations`, there is no `source_file_id` — CourtListener opinions
are external sources, not uploaded `files`. `opinion_id` and `cluster_id` are
CourtListener's numeric identifiers; offsets are into the opinion plaintext stored
by the research service. The `partial` flag indicates the quote was found but only
partially matched. Stages 3–4 (LLM judge, ensemble) are deferred to a later
milestone; only `'exact_match'` and `'tolerant_match'` are written by the P1-A1
verifier.

**Contrast with `message_citations`:**

| Concern | `message_citations` | `message_caselaw_citations` |
|---|---|---|
| Source | Uploaded documents (KB / project files) | External CourtListener opinions |
| Key | `source_file_id` (FK to `files`) | `opinion_id` / `cluster_id` (BigInt) |
| Offset target | Uploaded document normalized content | Stored opinion plaintext |
| Method values | `exact_match`, `tolerant_match`, `llm_judge`, `ensemble`, `failed` | `exact_match`, `tolerant_match` (P1-A1) |
| Confidence type | `NUMERIC(3,2)` | `FLOAT` |

### `citation_ledger_entry` (migration 0058, P1-A2)

The Citation Ledger (ADR 0018 D1) — one thin referencing row per (turn, source), unifying KB-document citations, caselaw citations, and tool-source provenance; metadata-only (no content), in the P3 tripwire.

One row per *(assistant turn, source brought into context)*, accumulated per matter (`project_id`). It **references** exactly one of `message_citations`, `message_caselaw_citations`, or `message_tool_sources` by id (a CHECK constraint enforces exactly-one-non-null) and mirrors that source's verification status as a queryable label. It holds **no content** (`source_text` and payloads live on the referenced rows); it is a metadata index.

```sql
CREATE TABLE citation_ledger_entry (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id                  UUID REFERENCES projects(id) ON DELETE CASCADE,         -- fk_citation_ledger_entry_project; nullable (chat may be matter-less)
    chat_id                     UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,   -- fk_citation_ledger_entry_chat
    message_id                  UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE, -- fk_citation_ledger_entry_message
    source_kind                 TEXT NOT NULL,    -- 'kb_document' | 'caselaw' | 'mcp' | 'kb_chunk'
    message_citation_id         UUID REFERENCES message_citations(id) ON DELETE CASCADE,          -- fk_citation_ledger_entry_msg_citation; nullable
    message_caselaw_citation_id UUID REFERENCES message_caselaw_citations(id) ON DELETE CASCADE,  -- fk_citation_ledger_entry_caselaw_citation; nullable
    message_tool_source_id      UUID REFERENCES message_tool_sources(id) ON DELETE CASCADE,       -- fk_citation_ledger_entry_tool_source; nullable
    verification_status         TEXT NOT NULL,    -- mirrored cascade label: 'exact_match' | 'tolerant_match' | 'provenance' | etc.
    confidence                  FLOAT,            -- mirrored cascade confidence [0,1] or NULL
    provider                    TEXT,             -- retrieval provider (e.g. 'courtlistener') or NULL for KB sources
    retrieved_at                TIMESTAMPTZ,      -- time the external source was fetched, or NULL for KB sources
    treatment_id                UUID,             -- reserved for WS-G derived treatment (ADR 0018 D6); always NULL in Phase 1
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_citation_ledger_entry_exactly_one_source
        CHECK (
            (message_citation_id IS NOT NULL)::int
            + (message_caselaw_citation_id IS NOT NULL)::int
            + (message_tool_source_id IS NOT NULL)::int = 1
        ),
    CONSTRAINT chk_citation_ledger_entry_confidence_range
        CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1))
);

CREATE INDEX ix_citation_ledger_entry_chat_id    ON citation_ledger_entry(chat_id);
CREATE INDEX ix_citation_ledger_entry_message_id ON citation_ledger_entry(message_id);
CREATE INDEX ix_citation_ledger_entry_project_id ON citation_ledger_entry(project_id);
```

**Columns:**

| Column | Type | Nullable | Purpose |
|---|---|---|---|
| `id` | UUID PK | NOT NULL | Entry identity |
| `project_id` | UUID FK → `projects.id` CASCADE | nullable | Matter scope; NULL when the chat belongs to no project |
| `chat_id` | UUID FK → `chats.id` CASCADE | NOT NULL | Conversation scope |
| `message_id` | UUID FK → `messages.id` CASCADE | NOT NULL | The assistant turn that brought this source into context |
| `source_kind` | TEXT | NOT NULL | Kind label: `kb_document`, `caselaw`, `mcp`, `kb_chunk` |
| `message_citation_id` | UUID FK → `message_citations.id` CASCADE | nullable | Set when source produced a `MessageCitation` (KB quote-verified) |
| `message_caselaw_citation_id` | UUID FK → `message_caselaw_citations.id` CASCADE | nullable | Set when source produced a `MessageCaselawCitation` (external quote-verified) |
| `message_tool_source_id` | UUID FK → `message_tool_sources.id` CASCADE | nullable | Set when source is retrieval-provenance only (no quote verification) |
| `verification_status` | TEXT | NOT NULL | Mirrored cascade label (e.g. `exact_match`, `tolerant_match`, `provenance`) — a label, never payload |
| `confidence` | FLOAT | nullable | Mirrored cascade confidence [0, 1]; NULL for provenance-only rows |
| `provider` | TEXT | nullable | Retrieval provider (e.g. `courtlistener`); NULL for KB-document sources |
| `retrieved_at` | TIMESTAMPTZ | nullable | When the external source was fetched; NULL for KB-document sources |
| `treatment_id` | UUID | nullable | **Reserved** for WS-G derived treatment (ADR 0018 D6); always NULL in Phase 1 |
| `created_at` | TIMESTAMPTZ | NOT NULL | Append time; server default `now()` |

**CHECK constraints:**

- `chk_citation_ledger_entry_exactly_one_source` — `(message_citation_id IS NOT NULL)::int + (message_caselaw_citation_id IS NOT NULL)::int + (message_tool_source_id IS NOT NULL)::int = 1`. Exactly one source FK must be non-null; the other two must be null. Enforces the ledger's single-source-per-row invariant.
- `chk_citation_ledger_entry_confidence_range` — `confidence IS NULL OR (confidence >= 0 AND confidence <= 1)`. Mirrors the range constraint on the underlying citation tables.

**Indexes:**

- `ix_citation_ledger_entry_chat_id` on `(chat_id)` — supports the per-conversation ledger read endpoint (ADR 0018 D4).
- `ix_citation_ledger_entry_message_id` on `(message_id)` — supports per-turn ledger queries.
- `ix_citation_ledger_entry_project_id` on `(project_id)` — supports matter-scoped ledger queries and P9 export/delete.

**P3 note:** the ledger intentionally holds **no content** (no `source_text`, no tool payloads). It is added to the `test_transparency_invariants.py` no-raw-payload tripwire scan (ADR 0018 D5) so any future content-bearing column fails CI at collection.

### `enhance_prompt_interactions` (migration 0015)

One row per Enhance Prompt (⌘E) invocation. Records the raw input, the
expanded output (or the skip reason if expansion did not apply), the
model's reasoning trace, whether the user used/edited the result, and
the routing metadata for the enhance call.

```sql
CREATE TABLE enhance_prompt_interactions (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,    -- fk_enhance_prompt_interactions_user
    chat_id                UUID REFERENCES chats(id) ON DELETE SET NULL,            -- fk_enhance_prompt_interactions_chat
    raw_input              TEXT NOT NULL,
    expansion_applied      BOOLEAN NOT NULL,
    expanded_output        TEXT,
    reasoning              JSONB NOT NULL DEFAULT '[]'::jsonb,
    skip_reason            TEXT,
    used                   BOOLEAN NOT NULL DEFAULT FALSE,
    edited_before_use      BOOLEAN NOT NULL DEFAULT FALSE,
    routed_inference_tier  INTEGER,
    routed_provider        TEXT,
    routed_model           TEXT,
    prompt_tokens          INTEGER,
    completion_tokens      INTEGER,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_enhance_prompt_tier_range
        CHECK (routed_inference_tier IS NULL OR (routed_inference_tier BETWEEN 1 AND 5)),
    CONSTRAINT chk_enhance_prompt_skip_has_reason
        CHECK (expansion_applied OR skip_reason IS NOT NULL)
);
```

### `work_product_attribution` (migration 0017)

One row per assistant message that constitutes attributable work
product (PRD §5 work-product attribution). Captures the routing/skill/
playbook provenance and a content hash so a given output can be tied
back to the actor, matter, model, and skills that produced it. The
`message_id` FK is `UNIQUE` — at most one attribution row per message.

```sql
CREATE TABLE work_product_attribution (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id             UUID NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,  -- fk_work_product_attribution_message
    user_id                UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,            -- fk_work_product_attribution_user
    chat_id                UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,            -- fk_work_product_attribution_chat
    project_id             UUID REFERENCES projects(id) ON DELETE SET NULL,                 -- fk_work_product_attribution_project
    routed_inference_tier  INTEGER,
    provider               TEXT,
    model                  TEXT,
    model_version          TEXT,
    skill_ids              TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
    playbook_id            UUID,                                          -- plain UUID; no FK (playbooks land in M3)
    content_hash           TEXT NOT NULL,
    timestamp              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_work_product_tier_range
        CHECK (routed_inference_tier IS NULL OR (routed_inference_tier BETWEEN 1 AND 5))
);

CREATE INDEX idx_work_product_user_timestamp
    ON work_product_attribution (user_id, timestamp DESC);
CREATE INDEX idx_work_product_chat
    ON work_product_attribution (chat_id);
```

`playbook_id` is a plain UUID column with no FK constraint — migration
0017 (M1) predates the `playbooks` table (migration 0031, M3), so the
reference is stored unbound.

---

## Skills (sketch — **not built**; superseded by `user_skills`)

> **Status: NOT created by any migration.** The `skills`,
> `skill_reference_files`, and `skill_example_files` tables below are an
> early sketch from before [ADR 0004](adr/0004-skill-loader-locus.md)
> made skills **filesystem-canonical**. There is no `skills` SQL table,
> no `skill_reference_files` table, and no `skill_example_files` table in
> the shipped schema (verified against migrations 0001–0047 and
> `api/app/models/` — no `Skill` ORM model exists). Built-in skills load
> from disk at startup; user/team-scoped skills are stored in the
> **`user_skills`** table (migration 0013, documented below), and the
> singleton Organization Profile is the **`organization_profile`** table
> (migration 0010, documented below). The blocks here are retained only
> as a record of the original sketch.

The original sketch stored skills both on disk (the canonical source for built-in skills loaded at startup) and in the database (for user-scoped and team-scoped skills, plus any forks of built-ins).

### `skills` (sketch — not built)

```sql
CREATE TABLE skills (
    id                       UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
    name                     TEXT NOT NULL,
    version                  TEXT NOT NULL,
    scope                    TEXT NOT NULL CHECK (scope IN ('builtin','user','team')),
    owner_id                 UUID REFERENCES users(id) ON DELETE CASCADE,
    is_organization_profile  BOOLEAN NOT NULL DEFAULT FALSE,
    title                    TEXT NOT NULL,
    description              TEXT NOT NULL,
    tags                     TEXT[],
    jurisdiction             TEXT,
    output_format            TEXT NOT NULL CHECK (output_format IN ('report','issues_list','table','redline')),
    minimum_inference_tier   SMALLINT CHECK (minimum_inference_tier BETWEEN 1 AND 5),
    use_organization_profile BOOLEAN NOT NULL DEFAULT TRUE,
    self_improvement         BOOLEAN NOT NULL DEFAULT FALSE,
    content_yaml             TEXT NOT NULL,  -- frontmatter
    content_md               TEXT NOT NULL,  -- body
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at               TIMESTAMPTZ,
    UNIQUE (name, version, scope, owner_id),
    CONSTRAINT chk_org_profile_singleton CHECK (
        NOT is_organization_profile OR (scope = 'team' AND owner_id IS NULL)
    )
);

CREATE UNIQUE INDEX idx_skills_org_profile_singleton 
    ON skills(is_organization_profile) 
    WHERE is_organization_profile = TRUE AND deleted_at IS NULL;
CREATE INDEX idx_skills_name_active ON skills(name) WHERE deleted_at IS NULL;
CREATE INDEX idx_skills_owner_active ON skills(owner_id, scope) WHERE deleted_at IS NULL;
```

The `idx_skills_org_profile_singleton` partial unique index enforces that there is at most one Organization Profile in the deployment.

### `skill_reference_files` and `skill_example_files` (sketch — not built)

Reference and example files associated with a skill. For built-in skills these are loaded from disk at startup; user/team skills store them here. **Like `skills` above, these tables were never created** — reference/example files for built-ins live on disk, and user-skill bodies are stored inline in `user_skills.body` / `user_skills.frontmatter_extra`.

```sql
CREATE TABLE skill_reference_files (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
    skill_id     UUID NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    path         TEXT NOT NULL,  -- e.g. 'reference/severity_rubric.md'
    content      TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (skill_id, path)
);

CREATE TABLE skill_example_files (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
    skill_id     UUID NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    path         TEXT NOT NULL,  -- e.g. 'examples/example_recipient.md'
    content      TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (skill_id, path)
);
```

### `organization_profile` (Task D4, migration 0010)

The Organization Profile is a "singleton skill" per PRD §3.12 — same
SKILL.md format and inspectability, treated as a singleton by the Skill
Service. Because ADR 0004 keeps built-in skills filesystem-canonical
(there is no `skills` SQL table to add an `is_organization_profile`
column to), D4 backs the GET/PUT API with a focused single-row table.
The gateway-side prompt-assembler fetches the row's content and prepends
it to every attached skill whose frontmatter does not opt out
(`use_organization_profile: false`).

```sql
CREATE TABLE organization_profile (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content_md  TEXT NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  UUID REFERENCES users(id) ON DELETE SET NULL  -- fk_org_profile_updated_by
);

-- Singleton enforcement — Postgres "at most one row" pattern: the
-- expression index collapses every row to the same literal, so a second
-- insert violates the unique index (23505).
CREATE UNIQUE INDEX idx_organization_profile_singleton
    ON organization_profile ((true));

CREATE TRIGGER trg_organization_profile_updated_at
    BEFORE UPDATE ON organization_profile
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
```

---

## Files and document pipeline

### `files`

Original uploaded files; the bytes themselves live in S3-compatible object storage.

```sql
CREATE TABLE files (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
    owner_id        UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    project_id      UUID REFERENCES projects(id) ON DELETE SET NULL,
    filename        TEXT NOT NULL,
    mime_type       TEXT NOT NULL,
    size_bytes      BIGINT NOT NULL,
    hash_sha256     TEXT NOT NULL,
    storage_path    TEXT NOT NULL,  -- object-storage key
    ingestion_status TEXT NOT NULL DEFAULT 'pending' 
        CHECK (ingestion_status IN ('pending','processing','ready','failed')),
    ingestion_error TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at      TIMESTAMPTZ
);

CREATE INDEX idx_files_owner_active ON files(owner_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_files_project ON files(project_id) WHERE project_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX idx_files_status ON files(ingestion_status) WHERE ingestion_status IN ('pending','processing');
CREATE INDEX idx_files_hash ON files(hash_sha256);  -- dedup detection
```

### `documents`

Parsed-document metadata after the document pipeline runs (Task C5,
migration `0004_create_documents_and_chunks.py`).

```sql
CREATE TABLE documents (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    file_id             UUID NOT NULL UNIQUE REFERENCES files(id) ON DELETE CASCADE,
    parser              TEXT NOT NULL,  -- 'docling+pymupdf', 'pymupdf', 'pymupdf-only'
    parser_version      TEXT,            -- e.g. 'pymupdf=1.24.0'
    page_count          INTEGER,
    character_count     INTEGER,
    structured_content  JSONB,            -- reserved structured sidecar; currently unused (no reader). See ADR 0026.
    normalized_content  TEXT NOT NULL DEFAULT '',  -- M2-A1 (migration 0024); see below
    was_ocrd            BOOLEAN NOT NULL DEFAULT FALSE,  -- M2-A1 (migration 0024); see below
    ingest_status       TEXT NOT NULL DEFAULT 'ok'    -- M3-0.3 (migration 0030); see below
        CHECK (ingest_status IN ('ok','parse_failed','embed_failed','partial')),
    ingest_failure_reason TEXT,                       -- M3-0.3 (migration 0030); populated when ingest_status <> 'ok'
    processed_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_documents_file_id ON documents(file_id);
-- Partial index — only the failure-state rows. The 'ok' rows are
-- the steady-state majority; including them would bloat the index
-- and add write cost on the dominant insert path. Powers the
-- /api/v1/admin/ingest-health aggregate without a sequential scan.
CREATE INDEX idx_documents_ingest_status ON documents(ingest_status)
    WHERE ingest_status IN ('parse_failed','embed_failed','partial');
```

Per ADR 0006, the `parser` column carries the cascade outcome:
`docling+pymupdf` (both succeeded), `pymupdf` (Docling fell through),
or `pymupdf-only` (Docling intentionally disabled via
`LQ_AI_DOCLING_ENABLED=false`). **In practice `docling+pymupdf` has never
occurred** — the Docling pass has never been operational (broken since C5),
so every row is `pymupdf`; Docling is being removed per ADR 0026, after which
the value set collapses to PyMuPDF-only.

Per M2-A1 (migration 0024), `normalized_content` carries the full,
canonical PyMuPDF text stream — the source the M2 Citation Engine
slices at chunk offsets when verifying that a citation appears in the
source document. The fidelity invariant is
`document_chunks.content == normalized_content[char_offset_start:char_offset_end]`,
held at write time by `app.pipeline.ingest`. Pre-M2 rows landed with
the empty-string default and were reconstructed from their chunks via
the one-time script `scripts/backfill_normalized_content.py` (which
remains idempotent and re-runnable should a future migration require
it).

`was_ocrd` is a forward-looking flag: a later M2 task adds an OCR
fallback for image-only PDFs, and the tolerant-match verification stage
(M2-B1) uses this flag to enable OCR-artifact normalization. Every M1
ingest and every backfilled row sets `was_ocrd = FALSE` because M1's
parsers never OCR (image-only PDFs are rejected with `parse_failed`).

Per M3-0.3 / DE-276 (migration 0030), `ingest_status` records the
**post-parse** outcome that `files.ingestion_status` cannot detect: an
embed batch failure that leaves chunks with NULL embeddings and
silently degrades hybrid retrieval to FTS-only. `embed_failed` is set
when zero chunks were embedded before the batch raised; `partial` is
set when some succeeded but later batches did not — the operator can
re-run ingest to recover from either state. `parse_failed` is a
reserved value (no v0.3 code path writes it; parse failures stop
before a `documents` row is created and are tracked at the file
level instead). The `/api/v1/admin/ingest-health` endpoint aggregates
this column alongside `files.ingestion_status` so operators see a
single ingest-health summary across both pipelines.

### `document_chunks`

Chunked content with embeddings and full-text indexing (Task C5).

```sql
CREATE TABLE document_chunks (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id          UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index          INTEGER NOT NULL,
    content              TEXT NOT NULL,
    page_start           INTEGER,
    page_end             INTEGER,
    char_offset_start    INTEGER NOT NULL,
    char_offset_end      INTEGER NOT NULL,
    tokens               INTEGER,                  -- C6 backfills alongside embeddings
    embedding            VECTOR(1536),             -- nullable for M1 (ADR 0006); C6 backfills
    content_tsv          TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
    metadata_json        JSONB,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

    UNIQUE (document_id, chunk_index),
    CHECK (char_offset_start >= 0),
    CHECK (char_offset_end >= char_offset_start),
    CHECK (chunk_index >= 0)
);

CREATE INDEX idx_chunks_embedding ON document_chunks USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);
CREATE INDEX idx_chunks_tsv ON document_chunks USING gin (content_tsv);
CREATE INDEX idx_chunks_document ON document_chunks(document_id, chunk_index);
```

The `ivfflat` index is appropriate for moderate scale; transition to `hnsw` (Postgres 16+) for larger deployments. Per ADR 0008 we keep `ivfflat` for M1 — the differential against HNSW only shows at corpus sizes well above what M1 deployments will see.

Per ADR 0006, the `embedding` column was **nullable for M1** — the C5
pipeline writes chunks with `embedding=NULL` and C6 backfills via the
gateway's `/v1/embeddings`. The pgvector extension is enabled by
migration 0005. The dimension `vector(1536)` matches OpenAI's
`text-embedding-3-small` per ADR 0008 (the embedding-model decision).
Per [ADR 0045](adr/0045-short-embedding-storage-compatibility.md), shorter
native embeddings are zero-padded at eager/lazy writes and vector-search
queries. Provider results retain native dimensions. Changing the
embedding model requires re-embedding stored documents; padding does not
make different models comparable. Empty, non-finite, or oversized vectors
are rejected before storage. No column or index migration is needed.

C6 closes the embedding deferral via two backfill paths:

* **Eager (worker-driven).** `app.workers.document_pipeline.embed_chunks_for_file_job` walks every `embedding IS NULL` chunk for a file and calls the gateway's `/v1/embeddings` in 64-row batches. Triggered by `POST /api/v1/knowledge-bases/{id}/files` (when the file has unembedded chunks) and by the ingest-completion hook (every successful ingest enqueues an embed job for forward chunks).
* **Lazy (query-driven).** `app.knowledge.embed.ensure_embeddings_for_chunk_ids` covers the gap when a query runs before the worker has caught up.

Token counts (`document_chunks.tokens`) are populated alongside the embedding via `tiktoken`'s `cl100k_base` BPE — closing the C5-deferred per-chunk token-count item. The tokenizer choice tracks the embedding-model choice per ADR 0008.

The `(document_id, chunk_index)` UNIQUE constraint
backs the C5 worker's idempotent-replace strategy: re-running ingest
for a file deletes prior chunks and re-inserts them in the same
transaction.

#### Hybrid retrieval score formula (C6 / ADR 0008)

The KB query handler computes a per-chunk `hybrid_score`:

```
vector_score_raw = 1 - cosine_distance(embedding, query_embedding)
fts_score_raw    = ts_rank_cd(content_tsv, plainto_tsquery('english', query))

vector_score = min_max_normalize(vector_score_raw across candidate union)
fts_score    = min_max_normalize(fts_score_raw across candidate union)

hybrid_score = (1 - alpha) * vector_score + alpha * fts_score
```

* `alpha` is `KBQueryRequest.hybrid_alpha` (per-query override) or
  `knowledge_bases.hybrid_alpha` (KB default; default 0.5).
* `0` means vector-only; `1` means FTS-only; `0.5` means balanced.
* Each side returns `top_k * 4` candidates; the union is normalized
  per-side then linearly combined; top-`k` by combined score returns.
* If embedding generation fails for the query string, the handler
  drops to FTS-only ranking gracefully (`vector_score = 0` everywhere).
* If a chunk's embedding is `NULL` it's invisible to the vector side
  but still visible to the FTS side; the embed-on-write path closes
  this for new chunks.

Min-max (rather than z-score) is used because z-score requires
non-trivial standard deviation — fragile on small candidate sets
common at M1 scale. Min-max also gives values in `[0, 1]` that
operators can read directly.

The `metadata_json` column is named with the `_json` suffix because
the bare `metadata` identifier conflicts with SQLAlchemy's declarative
`Base.metadata` attribute. Functionally it's the JSONB column the
schema doc has historically called `metadata`.

The `char_offset_start` and `char_offset_end` columns are 0-based
half-open offsets (`[start, end)`, Python slice semantics) into the
canonical PyMuPDF character stream of the document. The fidelity
invariant the M2 Citation Engine consumes is:

```
canonical_text[char_offset_start:char_offset_end] == content
```

The C5 chunker tests assert this byte-for-byte against three fixture
PDFs of varying complexity.

---

## Knowledge bases

### `knowledge_bases`

Lands in migration 0007 (Task C6). The schema below reflects what's
shipped; minor naming differences from earlier sketches (`archived_at`
rather than `deleted_at`; `gen_random_uuid()` rather than v7; explicit
`hybrid_alpha`) are documented inline.

```sql
CREATE TABLE knowledge_bases (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id     UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    project_id   UUID REFERENCES projects(id) ON DELETE SET NULL,
    name         TEXT NOT NULL,
    description  TEXT,
    hybrid_alpha REAL NOT NULL DEFAULT 0.5,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    archived_at  TIMESTAMPTZ,

    CONSTRAINT chk_knowledge_bases_alpha_range
        CHECK (hybrid_alpha >= 0.0 AND hybrid_alpha <= 1.0),
    CONSTRAINT chk_knowledge_bases_name_len
        CHECK (char_length(name) > 0 AND char_length(name) <= 200)
);

CREATE INDEX idx_kbs_owner_active
    ON knowledge_bases (owner_id, created_at DESC)
    WHERE archived_at IS NULL;
CREATE INDEX idx_kbs_project
    ON knowledge_bases (project_id)
    WHERE project_id IS NOT NULL;

CREATE TRIGGER trg_knowledge_bases_updated_at
    BEFORE UPDATE ON knowledge_bases
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
```

* `hybrid_alpha` is the per-KB default for the score combine (see the
  document_chunks section above for the formula). `0 ↔ vector-only`,
  `1 ↔ FTS-only`, `0.5 ↔ balanced`. The CHECK constraint is the safety
  net; the API also clamps at the request boundary.
* `archived_at` is the soft-delete column (matching projects/chats).
  Hard-delete is D6 territory.
* `owner_id ON DELETE RESTRICT` — KBs outlive their owner's
  soft-delete; D6's hard-delete cascade will remove them.
* `project_id ON DELETE SET NULL` — KBs outlive their projects (an
  operator may dissolve a project without losing its research
  artifacts).

### `knowledge_base_files`

```sql
CREATE TABLE knowledge_base_files (
    kb_id        UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
    file_id      UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    attached_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (kb_id, file_id)
);

CREATE INDEX idx_kb_files_file_id ON knowledge_base_files (file_id);
```

The `(file_id)` inverse index supports the embed-on-write trigger's
"which KBs contain this file?" query when ingest completes for a
chunk.

### `knowledge_base_usage` (migration 0082)

When a knowledge base was last searched, for the Knowledge list's "Last
used" column (interface redesign C49).

```sql
CREATE TABLE knowledge_base_usage (
    knowledge_base_id UUID NOT NULL
        REFERENCES knowledge_bases(id) ON DELETE CASCADE,
    last_used_at      TIMESTAMPTZ NOT NULL,
    CONSTRAINT pk_knowledge_base_usage PRIMARY KEY (knowledge_base_id)
);
```

* Written only by `app.knowledge.usage.record_kb_use`, once per retrieval
  (chat retrieval for a turn, `POST /knowledge-bases/{id}/query`, and a
  governed run's query-mode and knowledge-search tools; not the run's
  file-scoped or "since" fetches, which are not searches). One
  `INSERT ... SELECT ... ON CONFLICT DO UPDATE` per retrieval, whose
  `WHERE` leaves a row written less than a minute ago alone, so the value
  is accurate to the minute.
* The write is off the request path. `record_kb_use` schedules it as a
  background task and returns at once, so retrieval never waits for a
  database connection, even with the pool exhausted, and no error in the
  write reaches retrieval. The task runs in a session of its own under a
  2-second timeout; on timeout or error it logs and gives up, so a use can
  go unrecorded. Writes still pending at API or worker shutdown are drained
  for up to 3 seconds, then dropped.
* Each process also coalesces: a knowledge base already scheduled within
  the last minute is not scheduled again, so a busy knowledge base costs
  at most one write a minute per process (the upsert's `WHERE` is the rule
  across processes). A write that fails is therefore not retried for up to
  a minute.
* It is not transactional with the retrieval: the write commits on its
  own, so a retrieval whose transaction later rolls back still records a
  use.
* One value per knowledge base, not per user. Every writer is a retrieval
  by the knowledge base's owner (knowledge bases are owner-scoped on every
  retrieval path), so the value never reflects another person's activity.
* Not an audit event and not part of the user data export; it is display
  metadata for the Knowledge list.
* A side table rather than a `knowledge_bases.last_used_at` column, for two
  reasons: a column write would fire `trg_knowledge_bases_updated_at`, so
  "Updated" would follow "Last used"; and a governed run share-locks the
  `knowledge_bases` rows it searches until it commits, which an UPDATE of
  those rows would have to wait on, while an insert here takes only the
  key-share lock its foreign key needs.
* Not an entity table: a 1:1 side row with one timestamp, so it has no
  `created_at`/`updated_at` of its own. No row means no use has been
  recorded; the API returns `last_used_at: null`.

---

## Saved prompts (per [DE-013](PRD.md#de-013--saved-prompts-library) / Issue 04)

```sql
CREATE TABLE saved_prompts (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    prompt_text TEXT NOT NULL,
    tags        TEXT[],
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_saved_prompts_user ON saved_prompts(user_id, updated_at DESC);
CREATE INDEX idx_saved_prompts_tags ON saved_prompts USING gin (tags);
```

---

## User skills (per [ADR 0012](adr/0012-db-backed-user-skills.md))

DB-backed user-scope skills that shadow filesystem-canonical built-ins (per ADR 0004) on slug collision when resolved for the owning user's chats. D8 ships the user-scope CRUD; team-scope columns are present from the start but the FK and API surface land in D8.1.

```sql
CREATE TABLE user_skills (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope             TEXT NOT NULL CHECK (scope IN ('user', 'team')),
    owner_user_id     UUID REFERENCES users(id) ON DELETE CASCADE,
    owner_team_id     UUID,                                       -- FK target ships in D8.1
    slug              TEXT NOT NULL,
    display_name      TEXT NOT NULL,
    description       TEXT NOT NULL,
    version           TEXT NOT NULL DEFAULT '1.0.0',              -- free-form, user-set semver
    tags              TEXT[] NOT NULL DEFAULT '{}',
    frontmatter_extra JSONB NOT NULL DEFAULT '{}',
    body              TEXT NOT NULL,
    slash_alias       TEXT,                                       -- 0023: chat-composer trigger alias (e.g. '/nda')
    installation_provenance JSONB,                              -- 0072: immutable installation snapshot
    forked_from       TEXT,                                       -- 0023: source skill slug when created via fork
    archived_at       TIMESTAMPTZ,                                -- soft-delete
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_user_skills_scope_owner_consistency CHECK (
        (scope = 'user' AND owner_user_id IS NOT NULL AND owner_team_id IS NULL)
        OR (scope = 'team' AND owner_team_id IS NOT NULL AND owner_user_id IS NULL)
    ),
    CONSTRAINT chk_user_skills_slash_alias_format CHECK (
        slash_alias IS NULL OR slash_alias ~ '^/[a-z0-9-]{1,32}$'
    )
);

-- Slug is unique within an owner for non-archived rows; archived rows free the slug.
CREATE UNIQUE INDEX ux_user_skills_user_slug ON user_skills(owner_user_id, slug)
    WHERE scope = 'user' AND archived_at IS NULL;
CREATE UNIQUE INDEX ux_user_skills_team_slug ON user_skills(owner_team_id, slug)
    WHERE scope = 'team' AND archived_at IS NULL;

CREATE INDEX idx_user_skills_owner_user ON user_skills(owner_user_id, updated_at DESC)
    WHERE scope = 'user' AND archived_at IS NULL;
CREATE INDEX idx_user_skills_owner_team ON user_skills(owner_team_id, updated_at DESC)
    WHERE scope = 'team' AND archived_at IS NULL;

-- Migration 0023: slash_alias uniqueness per owner within active rows.
CREATE UNIQUE INDEX idx_user_skills_slash_alias_owner_active
    ON user_skills (owner_user_id, slash_alias)
    WHERE slash_alias IS NOT NULL AND archived_at IS NULL AND scope = 'user';
CREATE UNIQUE INDEX idx_user_skills_slash_alias_team_active
    ON user_skills (owner_team_id, slash_alias)
    WHERE slash_alias IS NOT NULL AND archived_at IS NULL AND scope = 'team';
```

**Column notes.**

| Column | Migration | Notes |
|---|---|---|
| `slash_alias` | 0023 | Optional chat-composer trigger alias. Must match `^/[a-z0-9-]{1,32}$` (enforced by `chk_user_skills_slash_alias_format`). Unique per active owner (partial unique indexes above). `POST` and `PATCH /user-skills` return 422 with `"slash_alias '...' is already used by another of your skills."` on collision. |
| `forked_from` | 0023 | Slug of the source skill when this row was created via the fork button on the skill detail page. Stored as plain text — the source may be a filesystem-canonical built-in with no DB row (per ADR 0004). Set on create; read-only afterward. |
| `installation_provenance` | 0072 | Nullable JSONB for community-installed skills: original installed fields, versioned SHA-256 content/review hashes, sanitized repository identity, known revision, skill path, declared author/attestation/license, installing admin, time, receiving scope/team and skill ID. API read-only; a database trigger rejects updates. A checkout revision or operator manifest is a declaration, not content verification. Downgrade refuses to discard populated provenance. |

Resolution path during prompt assembly (`/internal/skills/{slug}?user_id=…`): user-scope row for the requesting user wins on slug match; falls through to the filesystem registry otherwise. D8.1's only addition is the `teams` FK target and a middle resolution slot for team-scope rows.

---

## Teams (D8.1a, per [ADR 0012](adr/0012-db-backed-user-skills.md))

Operator-admin-controlled groupings that scope shared skills. `is_admin=true` users create teams and add members; each `team_members` row carries a `role` (`admin` or `member`) that D8.1b uses to gate mutate rights on team-scope `user_skills` rows. The migration closing the `user_skills.owner_team_id` FK lands here.

```sql
CREATE TABLE teams (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name               TEXT NOT NULL,
    slug               TEXT NOT NULL UNIQUE,                       -- stable lowercase identifier
    description        TEXT,
    created_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE team_members (
    team_id           UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role              TEXT NOT NULL CHECK (role IN ('admin', 'member')),
    added_by_user_id  UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, user_id)
);

CREATE INDEX idx_team_members_user ON team_members(user_id);

-- Closes the user_skills.owner_team_id FK that 0013 left unbound.
ALTER TABLE user_skills
    ADD CONSTRAINT fk_user_skills_team
    FOREIGN KEY (owner_team_id) REFERENCES teams(id) ON DELETE CASCADE;
```

Team deletion CASCADEs to `team_members` and to `user_skills` with `scope='team'`. User deletion CASCADEs into membership rows but is RESTRICTed by the `created_by_user_id` and `added_by_user_id` references — deleting a user requires re-assigning or deleting the teams they created and removing their membership audit trail first.

---

## Audit log (cross-cutting)

The most consequential table in the schema. Every privilege-affecting action lands here. Privileged-marked entries and routed-inference-tier values are first-class fields, not buried in JSONB.

### `audit_log`

```sql
CREATE TABLE audit_log (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    timestamp             TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),  -- wall-clock insert time, not transaction start (0069)
    user_id               UUID REFERENCES users(id) ON DELETE SET NULL,
    action                TEXT NOT NULL,           -- e.g. 'chat.create', 'message.send', 'skill.fork'
    resource_type         TEXT NOT NULL,           -- e.g. 'chat', 'project', 'skill'
    resource_id           TEXT,                    -- typically a UUID stringified
    privilege_marked      BOOLEAN NOT NULL DEFAULT FALSE,
    privilege_basis       TEXT,                    -- 'project_privileged_flag', 'matter_attorney_directive', etc.
    routed_inference_tier SMALLINT CHECK (routed_inference_tier BETWEEN 1 AND 5),
    routed_provider       TEXT,
    ip_address            INET,
    user_agent            TEXT,
    request_id            TEXT,                    -- correlation across services
    details               JSONB,                   -- opaque payload, queryable but not indexed by default
    CONSTRAINT chk_privileged_with_basis CHECK (
        NOT privilege_marked OR privilege_basis IS NOT NULL
    )
);

CREATE INDEX idx_audit_log_timestamp ON audit_log(timestamp DESC);
CREATE INDEX idx_audit_log_user_timestamp ON audit_log(user_id, timestamp DESC);
CREATE INDEX idx_audit_log_resource ON audit_log(resource_type, resource_id);
CREATE INDEX idx_audit_log_privileged ON audit_log(privilege_marked, timestamp DESC) WHERE privilege_marked = TRUE;
CREATE INDEX idx_audit_log_tier ON audit_log(routed_inference_tier, timestamp DESC) WHERE routed_inference_tier IS NOT NULL;
```

The audit log is **append-only** at the application layer; the database does not enforce this directly (the maintainer-team can add a trigger if desired).

The `timestamp` default records wall-clock insert time with `clock_timestamp()`
(migration 0069). The shared `audit_action` writer uses this default unless the
caller supplies an explicit timestamp; audit rows still share the caller's
atomic transaction. Wall-clock values may tie or move backwards if the clock is
adjusted, so timestamp sorting does not guarantee write order.

**`details` JSONB conventions.**

The `details` column carries action-specific payloads. Documented keys by action:

| Action | Key | Value |
|---|---|---|
| `chat.message_sent` | `user_message_id` | UUID (as string) of the `messages` row for the user-turn that initiated the exchange (Wave 7.2 — receipts source enrichment). The receipts builder joins `audit_log` to `chat_messages` via `details->>'user_message_id'` to correlate receipt rows with their originating user message. |
| `user_skill.created` | `slug`, `scope`, `version` | Identifies the created row. `team_id` also present for `scope='team'` rows. |
| `user_skill.updated` | `slug`, `scope`, `changed_fields`, `version_before`, `version_after` | `changed_fields` is a sorted array of mutated keys; `version_before`/`version_after` present only when `version` changed. `team_id` present for team-scope rows. |
| `user_skill.deleted` | `slug`, `scope` | Identity of the archived row. |
| `agent.version_saved` | `name`, `version`, `fingerprint`, `new_agent` | The saved version; `resource_id` is the agent's id. `new_agent` is true when the save made the agent. No file text. |
| `agent.retired` | `name` | `resource_id` is the agent's id. Not written when the agent was already retired. |
| `agent.version_deleted` | `name`, `version`, `try_chats_deleted`, `chats_moved` | `resource_id` is the agent's id. The counts are the hidden try chats removed and the other chats moved in the same transaction. |
| `agent.deleted` | `name`, `versions`, `try_chats_deleted`, `chats_moved` | `resource_id` is the agent's id; `versions` lists the version numbers this delete removed the text of. |
| `chat.agent_reassigned` | `from`, `to`, `reason` | The server moved a chat off an agent version; `user_id` is NULL (no user as actor) and `resource_id` is the chat's id. `from` is `{agent_id, version, name}`; `to` is the same for the default agent's version moved to, or null when none was stored and the pointer was cleared. `reason` is `agent_deleted`, `version_deleted`, `version_withdrawn`, or `agent_retired` (written at the start of a turn on a chat whose agent is retired, with agents in effect). |
| `autonomous_session.tool_call` | `tool`, `outcome` | Retrieval ownership-predicate refusals use `tool='retrieve_chunks'`, `outcome='ownership_denied'` (#494) as the one closing row after `started`, without a duplicate generic `error` row (#656) or raw arguments/results. Ordinary failures retain their generic error audit. Actor and run are in `user_id` and `resource_id`; rows share the caller's transaction. See [audit logging](security/audit-logging.md) for scope and rollback limits. |

### `inference_routing_log`

Distinct from the general audit log because it has a different access pattern (every inference request, hot path) and different retention policy (operator-configurable, often shorter than audit log). Not a simple subset of audit_log.

```sql
CREATE TABLE inference_routing_log (
    id                       UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
    timestamp                TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_id                  UUID REFERENCES users(id) ON DELETE SET NULL,
    chat_id                  UUID REFERENCES chats(id) ON DELETE SET NULL,
    message_id               UUID REFERENCES messages(id) ON DELETE SET NULL,
    requested_model          TEXT,
    routed_provider          TEXT NOT NULL,
    routed_model             TEXT NOT NULL,
    routed_inference_tier    SMALLINT NOT NULL CHECK (routed_inference_tier BETWEEN 1 AND 5),
    tokens_in                INTEGER,
    tokens_out               INTEGER,
    cost_estimate            NUMERIC(10,4),
    latency_ms               INTEGER,
    anonymization_applied    BOOLEAN NOT NULL DEFAULT FALSE,
    refused                  BOOLEAN NOT NULL DEFAULT FALSE,
    refusal_reason           TEXT,                    -- 'tier_below_minimum', 'provider_unavailable', etc.
    request_id               TEXT
);

CREATE INDEX idx_inference_log_timestamp ON inference_routing_log(timestamp DESC);
CREATE INDEX idx_inference_log_user ON inference_routing_log(user_id, timestamp DESC) WHERE user_id IS NOT NULL;
CREATE INDEX idx_inference_log_tier_time ON inference_routing_log(routed_inference_tier, timestamp DESC);
CREATE INDEX idx_inference_log_provider_time ON inference_routing_log(routed_provider, timestamp DESC);
CREATE INDEX idx_inference_log_refused ON inference_routing_log(timestamp DESC) WHERE refused = TRUE;
```

The sketch omits `purpose`. Migration 0029 added it as `purpose VARCHAR(32)`, nullable,
with `idx_inference_log_model_purpose_timestamp` on `(routed_model, purpose, timestamp DESC)`.
It labels the kind of traffic so cost calibration and receipts can tell the kinds
apart. The gateway sets it from the request's `lq_ai_purpose` field, or to
`embedding` on the embeddings path. A request with no label records `chat`, and so
does a label outside the gateway's closed set, so a caller cannot add a value by
sending a string. A row written before migration 0029 has NULL, which cost
calibration reads as `chat`. The set is the gateway's `_KNOWN_PURPOSES`
(`gateway/app/api/inference.py`):

| Value | Recorded for |
|---|---|
| `chat` | Ordinary chat completions; also the fallback for no label or an unknown one |
| `embedding` | Embeddings calls |
| `judge_paraphrase` | Citation Engine paraphrase and ensemble judge calls (stages 3 and 4) |
| `judge_case_content` | Citation Engine whole-opinion judge for case law |
| `judge_authority_content` | The same judge for other authority sources |
| `judge_treatment` | Case-law treatment-layer judge |
| `tabular_extraction` | Tabular Review cell extraction |
| `tabular_bulk_op` | Tabular Review bulk operations: redline reports and summary memos |
| `playbook_executor` | Playbook executor |
| `playbook_easy_extract` | Easy Playbook extraction |
| `autonomous_executor` | A legacy single autonomous session's model calls |
| `orchestration_run` | A governed run's model calls: planning, tasks and the combined answer |

Only `chat`, `embedding`, `judge_paraphrase` and `tabular_bulk_op` were in the set
before ADR 0038 (proposed). The other labels were already sent by the backend and
recorded as `chat`; recording them as themselves is implemented. Two
Easy Playbook assembly labels, `playbook_easy_assemble_describe_position` and
`playbook_easy_assemble_describe_tier`, are longer than the 32-character column
and are not in the set, so those rows still record `chat`.

---

### `tool_egress_log`

Gateway-written (ADR 0014 D3); counts/types only, never raw payloads. One row per outbound tool/data-source call through the gateway. Distinct from `inference_routing_log` (different access pattern and retention) and from `audit_log` (hot path, per-call counts only).

| Column                  | Type        | Nullable | Default              | Notes                                             |
|-------------------------|-------------|----------|----------------------|---------------------------------------------------|
| `id`                    | UUID        | NO       | `gen_random_uuid()`  | Primary key                                       |
| `timestamp`             | TIMESTAMPTZ | NO       | `now()`              | When the call was made                            |
| `request_id`            | TEXT        | YES      |                      | Correlates with gateway request span              |
| `provider`              | TEXT        | NO       |                      | Tool provider name (e.g. `courtlistener`)         |
| `tool`                  | TEXT        | NO       |                      | Tool/endpoint called (e.g. `search_opinions`)     |
| `tier`                  | INTEGER     | NO       |                      | Egress tier: `0` = no provider resolved (pre-resolution refusal); `1`–`5` = egress tier; CHECK enforced |
| `bytes_out`             | INTEGER     | YES      |                      | Bytes sent to provider                            |
| `bytes_in`              | INTEGER     | YES      |                      | Bytes received from provider                      |
| `anonymization_applied` | BOOLEAN     | NO       | `false`              | Whether PII anonymization ran before egress       |
| `refused`               | BOOLEAN     | NO       | `false`              | Whether the call was refused by the gateway       |
| `refusal_reason`        | TEXT        | YES      |                      | E.g. `tier_below_minimum`, `provider_unavailable` |

```sql
CREATE INDEX ix_tool_egress_log_provider  ON tool_egress_log(provider);
CREATE INDEX ix_tool_egress_log_timestamp ON tool_egress_log(timestamp);
```

---

### `research_cluster_metadata` + `research_opinion_metadata` (WS3b)

Read-through metadata cache for CourtListener case law. One row per fetched cluster (case) and one row per fetched opinion. Opinion full-text BODIES live in object storage, referenced by `storage_path`; only metadata is stored in the DB. Introduced by migration `0049_research_metadata.py`.

**`research_cluster_metadata`**

| Column         | Type        | Nullable | Default   | Notes                                    |
|----------------|-------------|----------|-----------|------------------------------------------|
| `cluster_id`   | BIGINT      | NO       |           | Primary key; CourtListener cluster ID    |
| `case_name`    | TEXT        | YES      |           | Case name (e.g. "Obergefell v. Hodges")  |
| `court`        | TEXT        | YES      |           | Court slug (e.g. `scotus`)               |
| `date_filed`   | TEXT        | YES      |           | ISO date string from CourtListener       |
| `absolute_url` | TEXT        | YES      |           | Relative URL on CourtListener            |
| `cached_at`    | TIMESTAMPTZ | NO       | `now()`   | When this row was fetched and cached     |

**`research_opinion_metadata`**

| Column            | Type        | Nullable | Default   | Notes                                                      |
|-------------------|-------------|----------|-----------|------------------------------------------------------------|
| `opinion_id`      | BIGINT      | NO       |           | Primary key; CourtListener opinion ID                      |
| `cluster_id`      | BIGINT      | NO       |           | FK-by-convention to `research_cluster_metadata.cluster_id` |
| `text_field_used` | TEXT        | YES      |           | Which CourtListener field supplied the text                |
| `storage_path`    | TEXT        | NO       |           | Object-storage key for the opinion body (never in DB)      |
| `char_length`     | INTEGER     | NO       |           | Character count of stored body; used for quota checks      |
| `cached_at`       | TIMESTAMPTZ | NO       | `now()`   | When this row was fetched and cached                       |

```sql
CREATE INDEX ix_research_opinion_metadata_cluster_id ON research_opinion_metadata(cluster_id);
```

---

## Playbooks (per [PRD §3.7](PRD.md#37-playbooks), M3-A1)

Substrate for the Playbook engine landing in M3. A playbook codifies an
organization's standard positions and fallback positions on common
contract issues; the LangGraph executor (M3-A2) walks each position
against a target contract and produces a per-position assessment with
redline suggestions. Three tables, all introduced by migration
`0031_playbooks.py`:

* `playbooks` — header row per playbook (name, contract type, version,
  author).
* `playbook_positions` — one row per issue inside a playbook. The
  per-position list of acceptable alternatives lives in a JSONB
  `fallback_tiers` column rather than a third normalized table (small
  per-position lists; always fetched together with the position).
* `playbook_executions` — one row per run of a playbook against a
  target document. `results` is JSONB shaped per the M3-A2 executor.

### `playbooks` (M3)

```sql
CREATE TABLE playbooks (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    contract_type   TEXT NOT NULL,         -- e.g. 'NDA' | 'MSA-SaaS' | 'DPA' | 'MSA-Commercial'
    description     TEXT NOT NULL DEFAULT '',
    version         TEXT NOT NULL DEFAULT '1.0.0',
    created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

`created_by` is nullable + `ON DELETE SET NULL` so a deleted operator's
playbook stays available to the rest of the team — playbooks outlive
their individual authors (matches the project / skill ownership model).

`contract_type` is free-form per [PRD §3.7](PRD.md#37-playbooks);
the canonical values used by the M3-A3 / M3-A5 built-ins are `'NDA'`,
`'NDA-unilateral'`, `'MSA-SaaS'`, `'MSA-Commercial'`, `'DPA'`, but
operators may define their own without a migration.

### `playbook_positions` (M3)

```sql
CREATE TABLE playbook_positions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    playbook_id         UUID NOT NULL REFERENCES playbooks(id) ON DELETE CASCADE,
    issue               TEXT NOT NULL,                                  -- e.g. 'Limitation of Liability'
    description         TEXT NOT NULL DEFAULT '',
    standard_language   TEXT NOT NULL,                                  -- the org's preferred clause
    fallback_tiers      JSONB NOT NULL DEFAULT '[]'::jsonb,             -- ranked acceptable alternatives
    redline_strategy    TEXT NOT NULL DEFAULT '',
    severity_if_missing TEXT NOT NULL
        CHECK (severity_if_missing IN ('critical','high','medium','low')),
    detection_keywords  TEXT[] NOT NULL DEFAULT '{}'::text[],           -- lexical match
    detection_examples  TEXT[] NOT NULL DEFAULT '{}'::text[],           -- embedding match
    position_order      INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_playbook_positions_playbook_order
    ON playbook_positions(playbook_id, position_order);
```

The `fallback_tiers` JSONB array carries objects matching the Pydantic
`FallbackTier` shape (`{rank, description, language}`). Storing as
JSONB rather than a normalized table avoids a join on every executor
read — the per-position list is small (typically 2-3 alternatives) and
always loaded with the position.

`detection_keywords` and `detection_examples` feed the M3-A2 executor's
retrieval step: keywords drive a lexical match against the target
contract; examples drive an embedding-based match.

### `playbook_executions` (M3)

```sql
CREATE TABLE playbook_executions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    playbook_id         UUID NOT NULL REFERENCES playbooks(id) ON DELETE CASCADE,
    target_document_id  UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    user_id             UUID REFERENCES users(id) ON DELETE SET NULL,
    project_id          UUID REFERENCES projects(id) ON DELETE SET NULL,
    status              TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','running','completed','error')),
    results             JSONB,                                          -- M3-A2 executor's payload
    error               TEXT,                                           -- populated when status='error'
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at        TIMESTAMPTZ
);

-- "My recent executions" view for the UI (M3-A4).
CREATE INDEX idx_playbook_executions_user_created
    ON playbook_executions(user_id, created_at DESC);

-- "What playbooks have been run against this document?" — drives the
-- document-detail view's playbook-history surface (M3-A4).
CREATE INDEX idx_playbook_executions_target_document
    ON playbook_executions(target_document_id);
```

Status lifecycle: `pending → running → completed | error`. The CHECK
constraint pins the enum at the storage layer.

`user_id` and `project_id` are both `ON DELETE SET NULL` so historical
executions survive operator or project deletion — audit trails stay
intact even after the actor or matter is removed. The
`target_document_id` FK is `ON DELETE CASCADE` because an execution
against a deleted document has no anchor (the source the executor
ran against is gone).

### `easy_playbook_generations` (M3-A6, migration 0035)

Backs the async Easy Playbook generation pipeline. `POST /api/v1/playbooks/easy`
returns 202 with a generation-row id; the ARQ worker on the `arq:m3a6`
queue runs the extract → cluster → assemble pipeline against the supplied
documents and writes progress back to this row. The Phase-6 wizard's
Step-3 inline editor consumes `draft_playbook` once `status='completed'`.

```sql
CREATE TABLE easy_playbook_generations (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID REFERENCES users(id) ON DELETE SET NULL,        -- fk_easy_playbook_generations_user_id
    contract_type  TEXT NOT NULL,                                       -- free-form per PRD §3.7 ('NDA', 'MSA-SaaS', ...)
    status         TEXT NOT NULL DEFAULT 'pending',
    document_ids   UUID[] NOT NULL DEFAULT '{}'::uuid[],                -- source corpus snapshot; NOT an FK (docs may be soft-deleted)
    draft_playbook JSONB,                                               -- assembled PlaybookCreate shape; populated on status='completed'
    error_message  TEXT,                                                -- populated on status='error'
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at     TIMESTAMPTZ,                                         -- set on pending → running
    completed_at   TIMESTAMPTZ,                                         -- set on either terminal state
    CONSTRAINT chk_easy_playbook_generations_status
        CHECK (status IN ('pending','running','completed','error'))
);

-- The wizard's history view sorts the caller's recent generations by recency.
CREATE INDEX idx_easy_playbook_generations_user_recent
    ON easy_playbook_generations (user_id, created_at DESC);
```

`user_id` is `ON DELETE SET NULL` so historical generations survive
operator deletion (matches `playbook_executions`). `document_ids` is a
snapshot array, deliberately not an FK, so the audit row is preserved
even after a source document is soft-deleted.

---

## Tabular review (per [PRD §3.14](PRD.md#314-tabular--multi-document-review-m3), M3-C2)

Substrate for the Tabular / Multi-Document Review surface
([docs/tabular-review.md](tabular-review.md)) landing in M3. Each
execution walks a `documents × columns` grid and produces a
row-per-document by column-per-spec result, run as a LangGraph workflow
on the existing `arq:m3a6` queue (Decision C-3 from the Phase C prep
doc: reuse the queue rather than add a second worker container). Three
tables:

* `tabular_executions` (migration `0036_tabular_executions.py`) — one
  row per execution; persists the inputs + status + assembled grid so
  the result view can re-render a week later.
* `tabular_bulk_ops` (migration `0071_tabular_bulk_ops.py`) — one row
  per bulk operation over a completed execution (DE-304 / ADR 0040);
  persists op params + per-item results linked to the parent execution.
* `tabular_cell_citations` (migration `0079_tabular_cell_citations.py`,
  DE-309) — offset-bearing Citation-Engine provenance rows for grounded
  cells; one row per (cell, cited chunk) pair whose extracted value was
  deterministically located in the chunk's canonical text.

### `tabular_executions` (M3)

```sql
CREATE TABLE tabular_executions (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id              UUID REFERENCES users(id) ON DELETE SET NULL,
    parent_execution_id  UUID REFERENCES tabular_executions(id) ON DELETE SET NULL,
    skill_name           TEXT,                                          -- filesystem-canonical skill name; NULL for ad-hoc column lists
    status               TEXT NOT NULL DEFAULT 'pending',
    document_ids         UUID[] NOT NULL DEFAULT '{}'::uuid[],          -- snapshot of source documents; NOT an FK
    columns              JSONB NOT NULL DEFAULT '[]'::jsonb,            -- resolved column spec snapshotted at execution start
    results              JSONB,                                         -- assembled grid; populated when status='completed'
    cost_estimate_usd    NUMERIC(10,4),                                 -- operator-confirmed estimate at start
    cost_actual_usd      NUMERIC(10,4),                                 -- backfilled incrementally as cells complete
    error_text           TEXT,                                          -- populated when status='failed'
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at           TIMESTAMPTZ,
    completed_at         TIMESTAMPTZ,
    deleted_at           TIMESTAMPTZ,                                   -- soft-delete

    CONSTRAINT chk_tabular_executions_status
        CHECK (status IN ('pending','running','completed','failed','cancelled')),
    CONSTRAINT fk_tabular_executions_user_id
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT fk_tabular_executions_parent_execution_id
        FOREIGN KEY (parent_execution_id) REFERENCES tabular_executions(id) ON DELETE SET NULL
);

-- The list endpoint sorts the caller's non-deleted executions by recency.
CREATE INDEX idx_tabular_executions_user_recent
    ON tabular_executions (user_id, created_at DESC)
    WHERE deleted_at IS NULL;

-- Bulk-op siblings query their parent.
CREATE INDEX idx_tabular_executions_parent
    ON tabular_executions (parent_execution_id)
    WHERE parent_execution_id IS NOT NULL;
```

Status lifecycle: `pending → running → completed | failed | cancelled`.
The CHECK constraint pins the enum at the storage layer so an
application bug can't insert an invalid value. `cancelled` is reached
via `POST /tabular/executions/{id}/cancel` before the worker finishes;
all three terminal states set `completed_at`.

`user_id` is `ON DELETE SET NULL` so historical executions survive
operator deletion (matches `playbook_executions` and
`easy_playbook_generations`).

`parent_execution_id` is a nullable self-FK (`ON DELETE SET NULL`),
non-NULL only on bulk-op sibling rows. Per Decision C-9, a bulk
operation (e.g., "Redline column N") spawns a child `tabular_executions`
row pointing at the original rather than mutating the original grid —
preserving the original's auditability. Deleting a parent does not
cascade-delete its siblings.

`document_ids` is the snapshot of source document UUIDs from the
caller's selection. It is deliberately **not** a foreign key: documents
can be soft-deleted after the execution completes, and the audit row is
preserved regardless (matches the `easy_playbook_generations` pattern).
Document display names are carried inside the `results` grid rows, not
in a dedicated column.

`columns` is the resolved column spec snapshotted at execution start —
either the skill's `lq_ai.columns` block at that moment, or the
operator's ad-hoc list typed in the wizard's column step. Snapshotting
is the load-bearing invariant: re-rendering the grid later must be
honest about what was actually run, not what the skill currently says.

`results` is the assembled grid shape
`{rows: [{document_id, document_name, cells: {column_name: CellResult}}]}`,
populated once status is `completed` (may carry partial output on
`failed`).

Soft delete via `deleted_at` matches the `playbooks.deleted_at` posture
from M3-A6's migration 0034.

### `tabular_cell_citations` (DE-309)

```sql
CREATE TABLE tabular_cell_citations (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    execution_id             UUID NOT NULL REFERENCES tabular_executions(id) ON DELETE CASCADE,
    document_id              UUID NOT NULL,      -- grid-row key; NOT an FK (snapshot/audit posture)
    column_name              TEXT NOT NULL,      -- grid-column key; matches results.rows[*].cells keys
    chunk_id                 UUID NOT NULL,      -- cited document_chunks.id; NOT an FK
    source_offset_start      INTEGER NOT NULL,   -- char offsets into the chunk's content
    source_offset_end        INTEGER NOT NULL,
    verification_method      TEXT NOT NULL,      -- cascade method that established the offsets
    verification_confidence  NUMERIC(3,2),
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_tabular_cell_citations_offset_start_nonneg
        CHECK (source_offset_start >= 0),
    CONSTRAINT chk_tabular_cell_citations_offset_end_gt_start
        CHECK (source_offset_end > source_offset_start),
    CONSTRAINT chk_tabular_cell_citations_method_values
        CHECK (verification_method IN
            ('exact_match','tolerant_match','paraphrase_judge',
             'ensemble_strict','ensemble_majority')),
    CONSTRAINT chk_tabular_cell_citations_confidence_range
        CHECK (verification_confidence IS NULL OR
               (verification_confidence >= 0 AND verification_confidence <= 1))
);

-- The read side loads all of an execution's rows in one query.
CREATE INDEX ix_tabular_cell_citations_execution_id
    ON tabular_cell_citations (execution_id);
```

Minted by the executor's aggregate node, in the same transaction as the
`results` write: for each grounded cell, the extracted value is located
verbatim (`locate_passage` + verification cascade Stages 1–2,
`gateway=None`) inside each cited chunk's canonical text; every hit
mints one row. **Fail-closed:** an unlocatable value mints no row and
the cell renders unverified — a row's existence is itself the
verification claim, which is why `verification_method` is NOT NULL
(this table has no unverified state).

A cell is addressed by `(execution_id, document_id, column_name)` —
the same keying as the `results` payload (rows by document, cells by
column name). `source_offset_start/end` are char offsets into the cited
chunk's `document_chunks.content` (served as the citation's
`source_text` on `GET /tabular/executions/{id}`), so
`source_text[start:end]` re-derives the located value.

`document_id` / `chunk_id` are deliberately **not** foreign keys,
matching `tabular_executions.document_ids`' snapshot posture — a
re-ingest or hard delete of the source must not cascade-clear the
provenance audit row. `execution_id` cascades with its parent execution.

Executions stamped `m3-c2-v2` use these minted rows on GET and cancel,
including an empty citation list when no value was located. Legacy
`m3-c2-v1` executions keep display-only uuid5-bridge citations with null
offsets. The discriminator is `results.schema_version`, not row presence:
a new execution can legitimately mint zero rows. Export keeps the bridge.

### `tabular_bulk_ops` (DE-304 / [ADR 0040](adr/0040-tabular-bulk-operations.md))

One row per selected-column report/memo operation (migration 0071).

```sql
CREATE TABLE tabular_bulk_ops (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    execution_id UUID REFERENCES tabular_executions(id) ON DELETE SET NULL,
    source_execution_id UUID NOT NULL,
    provenance JSONB NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('redline_rows','summarize_column')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','completed','failed')),
    params JSONB NOT NULL DEFAULT '{}'::jsonb,
    results JSONB,
    confirmed_cost_usd NUMERIC(10,4),
    cost_actual_usd NUMERIC(10,4),
    error_text TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);
CREATE INDEX idx_tabular_bulk_ops_execution_recent ON tabular_bulk_ops (execution_id, created_at DESC);
CREATE INDEX idx_tabular_bulk_ops_owner_recent ON tabular_bulk_ops (user_id, created_at);
```

`execution_id` is a nullable live link. `source_execution_id` preserves the original identity after hard deletion. `provenance` stores column/document metadata and the immutable skill snapshot (body, references, version, scope, hash, input bindings and tier floor); it does not duplicate source documents or the full grid. `params` identifies the selected column and skill.

Source soft/hard deletion retains outputs; owner-scoped list/detail endpoints remain available independently. Account deletion cascades through the owner FK and removes work product, and account export includes `tabular_bulk_ops.json`. Queued work fails if its source is gone. Migration downgrade refuses while retained rows exist.

`completed` includes visible per-item failures. Results use `{schema_version: 'de304-v1', items: [{document_id, document_name, status, output_text, error, cost_usd}], summary: {total_items, failed_items}}`. Per-call costs currently remain unreconciled; the aggregate is not metered spend.

---

## Intake bridges (per [PRD §3.15](PRD.md#315-intake-bridges-m3), M3-D)

Substrate for the Slack and Microsoft Teams intake bridges
([docs/intake-bridges.md](intake-bridges.md)) landing in M3-D. Each
bridge runs its own OAuth install flow in a dedicated service
(`slack-bridge`, `teams-bridge`) and POSTs the resulting install tuple
to the backend, which persists one row per connected workspace/tenant.
Two tables, introduced by migrations `0037_slack_workspaces.py` and
`0038_teams_tenants.py`. Both use a natural-key unique constraint and
soft-delete; the persistence endpoints **upsert on the natural key**,
reviving a soft-deleted row (setting `deleted_at` back to NULL) on
re-install.

### `slack_workspaces` (M3-D1)

```sql
CREATE TABLE slack_workspaces (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id                  TEXT NOT NULL,                            -- Slack workspace id (T0123456...); natural key
    team_name                TEXT NOT NULL,                           -- snapshotted at install; not auto-refreshed
    bot_token_encrypted      BYTEA NOT NULL,                          -- Fernet-wrapped xoxb-... bot token
    bot_user_id              TEXT NOT NULL,                           -- Slack user id of the install's bot user (U0123456...)
    installer_slack_user_id  TEXT NOT NULL,                           -- operator who clicked install; audit-only
    scope                    TEXT NOT NULL,                           -- comma-separated OAuth scope list, verbatim
    installed_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at               TIMESTAMPTZ,                             -- soft-delete; upsert revives to NULL

    CONSTRAINT uq_slack_workspaces_team_id UNIQUE (team_id)
);
```

`bot_token_encrypted` is `BYTEA` holding the Fernet ciphertext of the
bot user OAuth token (`xoxb-...`). It is encrypted at rest under
`LQ_AI_BRIDGE_MASTER_KEY` — deliberately **separate** from the
gateway's provider-key master key (Decision M3-D1-1: Slack bot tokens
enable bot impersonation, provider keys enable inference routing —
different blast radii, different keys). Decrypted in-memory only when
the bridge needs to post a reply.

`team_id` is the natural key from Slack's side and carries the only
unique constraint; the upsert path conflicts on it. Per Decision
M3-D1-2, Slack rotates the bot token on re-install, so the upsert
replaces `bot_token_encrypted` + `installer_slack_user_id` + `scope`
and revives `deleted_at`. No separate index on `team_id` — the unique
constraint's backing index covers it.

`installer_slack_user_id` is audit-only and grants no LQ.AI
permissions; `scope` is stored verbatim so an operator can audit what
the workspace consented to.

### `teams_tenants` (M3-D3)

```sql
CREATE TABLE teams_tenants (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      TEXT NOT NULL,                                    -- Microsoft tenant (M365 directory) GUID; natural key
    tenant_name    TEXT NOT NULL,                                   -- displayName at install; not auto-refreshed
    installer_oid  TEXT NOT NULL,                                   -- M365 oid claim of the admin who consented; audit-only
    installed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at     TIMESTAMPTZ,                                     -- soft-delete; upsert revives to NULL

    CONSTRAINT uq_teams_tenants_tenant_id UNIQUE (tenant_id)
);
```

There is **no encrypted-token column**, and this is deliberate. Unlike
Slack (which issues per-workspace bot tokens), Microsoft Teams uses
**app-level bot credentials** — the bot authenticates to the Bot
Framework with the operator's single `MICROSOFT_APP_ID` +
`MICROSOFT_APP_PASSWORD` regardless of which tenant it runs in. So
there is no per-tenant secret to persist; this table only carries the
identity-binding fields the admin UI (M3-D4) needs to surface "the bot
is installed in tenant X". (Per-user refresh-token storage for an M4
on-behalf-of flow is a future column, not present today.)

`tenant_id` is the natural key from Microsoft's side and carries the
only unique constraint. Per Decision M3-D3-2 the persistence endpoint
upserts on it: a re-install in the same M365 tenant replaces
`tenant_name` + `installer_oid` and revives `deleted_at`. The bridge
runs as a multi-tenant Microsoft identity-platform app (Decision
M3-D3-4), so this table can hold rows for many tenants concurrently.

`installer_oid` is audit-only and grants no LQ.AI permissions.

## Autonomous layer (per [PRD §3.10](PRD.md#310-autonomous-layer-m4), M4)

The per-user Autonomous agent's data substrate (migration
`0039_autonomous_layer.py`, M4-A1; see
[ADR-0013](adr/0013-autonomous-layer-design-influences.md)). Five
tables: the brake-bearing run record (`autonomous_sessions`) plus four
primitive tables for triggers (`autonomous_schedules`,
`autonomous_watches`), curated memory (`autonomous_memory`), and
observed precedent (`precedent_entries`).

**Hard per-user isolation.** Every table carries a non-null `user_id`
FK with `ON DELETE CASCADE`. Unlike the playbook tables (which
`SET NULL` to preserve shared audit history), autonomous state is
private to the operator who ran it and carries no shared work product,
so a user's deletion removes all of their autonomous state.

### `autonomous_sessions` (M4)

The run record carrying the brakes — cost cap, halt state, idle-halt
window, and the phase machine the executor (later M4 tasks) walks.
`halt_state` is orthogonal to `status`: `status` is the terminal-or-
running lifecycle, `halt_state` is the brake the executor checks at
every step.

```sql
CREATE TABLE autonomous_sessions (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,        -- fk_autonomous_sessions_user_id
    project_id        UUID REFERENCES projects(id) ON DELETE SET NULL,             -- fk_autonomous_sessions_project_id
    trigger_kind      TEXT NOT NULL CHECK (trigger_kind IN ('watch','schedule','suggestion','manual')),
    trigger_ref       UUID,                                                        -- id of the schedule/watch/suggestion that started it
    -- 0067 / ADR 0035: legacy inserts receive root_session_id=id from a trigger.
    parent_session_id UUID REFERENCES autonomous_sessions(id) ON DELETE CASCADE,
    root_session_id   UUID NOT NULL REFERENCES autonomous_sessions(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    delegation_depth INTEGER NOT NULL DEFAULT 0,
    child_order      INTEGER,
    current_phase     TEXT NOT NULL DEFAULT 'intake'
                          CHECK (current_phase IN ('intake','analysis','drafting','ethics_review','delivery')),
    halt_state        TEXT NOT NULL DEFAULT 'running'
                          CHECK (halt_state IN ('running','halt_requested','halted','paused')),
    max_cost_usd      NUMERIC(10,4),                                               -- per-session cost cap; NULL = no cap
    cost_total_usd    NUMERIC(10,4) NOT NULL DEFAULT 0,                            -- accumulates as the executor spends
    cost_cap_reached  BOOLEAN NOT NULL DEFAULT FALSE,                              -- latches TRUE when the cap is hit
    idle_halt_minutes INT NOT NULL DEFAULT 5,                                      -- self-halt after this much inactivity
    last_activity_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    status            TEXT NOT NULL DEFAULT 'running'
                          CHECK (status IN ('running','completed','halted','failed')),
    result            JSONB,
    error             TEXT,
    -- M4-B3 (migration 0042): trigger→target seam. Every trigger source
    -- populates the non-null subset of {kb_id, playbook_id, skill_ref,
    -- query}; the executor reads it into initial_state — uniform across
    -- all trigger kinds, decoupled from the schedule/watch tables.
    params            JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at      TIMESTAMPTZ
);

-- "My recent sessions" view for the UI.
CREATE INDEX idx_autonomous_sessions_user_created ON autonomous_sessions(user_id, created_at DESC);
-- The scheduler's "which running sessions need a halt/idle check?" scan (partial).
CREATE INDEX idx_autonomous_sessions_active ON autonomous_sessions(halt_state, last_activity_at) WHERE status = 'running';
```

### Governed orchestration records (0067)

These private tables implement accepted ADR 0035. The implementation connects
them to the closed demonstration API and arq worker; live research remains disabled.
The authoritative governance DDL is
[`0067_orchestration_governance.py`](../api/alembic/versions/0067_orchestration_governance.py);
the [lifecycle and transaction contract](adr/0035-governed-orchestration-run-tree.md#d5--durable-admission-short-transactions-and-explicit-uncertain-effects)
defines allowed transitions and remaining integration gates.

Revision **0067** includes `profile` (`demonstration` by default, or
`model_demo_v1`) and nullable private `planning_snapshot JSONB` on
`orchestration_roots`. Model roots have a snapshot before their first provider
call and may have `current_revision = NULL` until a valid proposal is retained.
The new `planning` status participates in the one-active-root-per-owner index.
Sample roots continue to require a current prepared revision and no planning
snapshot. A root in `planning` cannot reference a prepared revision. Migration 0074
later replaces the enumerated `profile` check, 0075 adds the `closed` status, 0076
lets `project_id` be null and 0077 lets a registry run complete without a plan; see
[Governed runs in chat and closing a run](#governed-runs-in-chat-and-closing-a-run-0074-to-0077-adr-0038-proposed).

The immutable intake snapshot pins owner/project, skill and packet digests,
gateway revision, direct route, grants, deadlines, and root/planning allowances.
The existing account and effect ledger charge planning before approval;
promotion writes plan revision 1 with a `planning_digest`, preserving that
ledger. No child admission is authorized by a planning snapshot. Invalid model
output, halt, expiry and uncertain effects retain the snapshot and receipts.
Downgrade to 0066 refuses retained orchestration runs instead of discarding their history.
See [0067](../api/alembic/versions/0067_orchestration_governance.py) and the
[model demo tests](../api/tests/autonomous/orchestration/test_chat_demo.py).

`autonomous_sessions` gains immutable tree identity. Depth-zero roots have no
parent/order and reference themselves. Depth-one children reference the same
parent and root, with order 1–4. A check constraint and trigger reject deeper
delegation, cycles and cross-owner/project edges. The migration backfills old
sessions; the insert trigger supplies root identity for unchanged callers.
Partial parent and full root indexes support tree reads. Parent/root deletion
cascades children. Existing single-session status/phase enums are unchanged.

| Table | Keys and fields | Constraints and lifecycle |
|---|---|---|
| `orchestration_roots` | `session_id` PK/FK; `owner_id`, `project_id` (nullable from 0076), unique `plan_id`; `current_revision`, nullable `admitted_revision`; `status`, `stop_reason`, created/updated timestamps | One active root per owner, including approval/child waits and uncertainty. Deferred composite FK binds current revision to a stored plan. An admitted revision equals the current revision and prevents recreating a deleted batch. |
| `orchestration_plans` | PK `(root_id, revision)`; `plan_hash`, private JSONB `snapshot`, `status`, nullable JSONB `approval`, creation timestamp | Positive revision; SHA-256 digest shape; proposed/approved/rejected/superseded states. Approved requires consent. Superseding retains prior consent for inspection; never edits old snapshot content. |
| `orchestration_admissions` | `session_id` PK/FK; `root_id`, `revision`, `dispatch_id`, `child_order`, creation timestamp | FK to stored plan; unique `(root, revision, dispatch)` and `(root, revision, order)`. Approval, child sessions, fixed allocations and admission audit are serialized by the root transaction. |
| `orchestration_accounts` | `session_id` PK/FK; `root_id`; `allocation_usd NUMERIC(10,4)`, `spent_usd/reserved_usd NUMERIC(14,4)`; generation, worker UUID, lease expiry, fixed attempt deadline | Nonnegative amounts/generation. Worker, lease and attempt deadline are all set or all null; lease cannot exceed attempt deadline. Larger spent field records observed overruns honestly; admission enforces available allocation in a locked transaction. |
| `orchestration_effects` | PK `(session_id, effect_key)`; request hash, phase, intent, generation, status; reservation, nullable charge/result/completion time, creation timestamp | One admitted/uncertain effect per run. Bounded stable effect key and digest shape. Completed requires charge/result/time. Result JSONB is private content; audit does not contain it. Uncertain effects retain reservations. |

The internal `release_claim` transaction clears account worker/lease fields and
increments the generation only for the exact unexpired claim with no admitted or
uncertain effect and zero reserved balance. It writes `orchestration.claim_released`
in the same transaction; audit failure rolls back ownership changes. Cleanup
remains possible after execution permission is revoked and preserves consent,
root lifecycle and accounting. A replacement claim rechecks current authority.
No new columns or migration are needed for this operation.

The schema includes `attempt_deadline TIMESTAMPTZ` on each account. New claims
fix it to the earlier of the approved root deadline and claim time plus the
approved attempt timeout; renewable `lease_until` cannot exceed it. Release
and uncertainty recovery clear both timestamps. `renew_claim` revalidates current
authority, preserves generation/accounting/activity, and atomically audits actual
extensions as `orchestration.claim_renewed`. Downgrade refuses retained runs and
preserves legacy sessions once drained. Rebuild all API workers together. See the
[lease renewal tests](../api/tests/autonomous/orchestration/test_leases.py).

The internal `recover_expired_claims` transaction drains expired account ownership
without requiring current execution permission. It advances each generation,
clears worker/lease/attempt fields and records `orchestration.claim_expired`
atomically across the root's affected accounts. Clean accounts preserve lifecycle,
progress and receipts; pending effects or orphaned reservations keep funds and
mark the root uncertain. Live accounts are skipped. This also supplies cleanup
for expired idle accounts before a schema downgrade; no additional migration is
needed. See [recovery tests](../api/tests/autonomous/orchestration/test_guard_recovery.py).

The private `expire_root` operation validates the stored current plan and compares
its deadline with database time under the root lock. At/past that deadline, clean
awaiting/queued/running/waiting roots become `expired`. Unresolved tree-wide
accounting remains `uncertain`, including unowned accounts; clean prior terminal
outcomes are preserved. Claim cleanup and `orchestration.root_expired` or
`orchestration.deadline_uncertain` audits share one transaction. It changes no
legacy session status/phase, budget or receipt schema. See
[root deadline tests](../api/tests/autonomous/orchestration/test_deadlines.py).

The internal recovery sweep discovers only root IDs, using UUID pagination with
existing root/account indexes available, then closes discovery before invoking independent
claim/deadline transactions. Its caller-carried scan cursor is not persisted in
these tables and does not represent execution continuation. Page limits and
per-stage timeouts bound work; there is no migration or new authority record.
See [recovery sweep tests](../api/tests/autonomous/orchestration/test_watchdog.py).

Revision **0067** also creates the separate `orchestration_checkpoints` schema for
the pinned Postgres saver 3.1.2: `checkpoint_migrations` (versions 0–9),
`checkpoints`, `checkpoint_blobs` and `checkpoint_writes`. The three content tables
retain the saver's composite primary keys and add generated `session_id UUID`
foreign keys to `autonomous_sessions`, with cascading deletion and indexes.
Only UUID session thread IDs are accepted. Checkpoint state contains identifiers;
bounded findings/synthesis live in `autonomous_sessions.result` and effect
receipts. Node errors are sanitized before framework error writes. The application
migration, not a worker startup or request, creates these tables. Downgrade
refuses retained checkpoints or owned accounts; it never silently erases history.

Each graph invocation owns its saver connection and a session advisory lock.
That exact connection performs checkpoint writes; it cannot reconnect and keep
writing after losing ownership. Additional advisory slots and serialized durable
account admission enforce root/deployment child limits. Approval and child waits
release worker ownership. The legacy idle watchdog excludes governed trees;
their dedicated sweep handles leases, deadlines and lost arq wakeups.

The same revision adds `orchestration_files`, keyed by `(session_id, name)`.
`session_id` references the run's `orchestration_accounts` row with `ON DELETE
CASCADE`. Columns hold bounded UTF-8 `content`, `revision` (1–32), SHA-256 `digest`,
`size_bytes`, `shared` and `updated_at`. Database checks restrict names and content
size; guarded writes enforce eight files and 256 KiB per session, 64 KiB per file,
expected revisions and immutability after sharing. The root may read an approved
child's shared file; siblings and other runs cannot. Owner receipt access includes
private notes after halt. This table has no host directory or cross-run skill namespace.
File writes and effect receipts commit atomically under the existing lock order.
Downgrade refuses retained files or owned accounts; explicit session deletion
removes the corresponding files. See [storage evidence](plans/issue-563-workspace.md).

All root-owned records cascade on root/session deletion. Projects use RESTRICT
while orchestration roots exist; ordinary archival remains available. Deleting
an admitted child removes its private account/effects but leaves the plan and
root's admitted marker; recovery refuses to recreate an incomplete batch.
Downgrade refuses to drop this schema while roots/children exist, requiring an
explicit drain/export/removal procedure. No automatic loss of receipts is allowed.

### Optional persistent skill workspaces (0068, local implementation)

These tables are independent of the run tree and LangGraph checkpoints.

| Table | Key and fields | Lifetime and constraints |
|---|---|---|
| `skill_workspaces` | UUID `id`; `owner_id`, nullable `project_id`; `skill_key`, `skill_name`; integer `format_version` | Owner/project FKs cascade on hard deletion. `UNIQUE NULLS NOT DISTINCT(owner_id, project_id, skill_key, format_version)` isolates the personal null-project namespace too. Names/keys are 1–256 characters; version 1–1000. |
| `skill_workspace_files` | PK `(workspace_id, name)`; `content`, UUID `revision`, `size_bytes`, `updated_at` | Parent FK cascades. Name regex excludes paths; content at most 65,536 bytes and size must equal `octet_length(content)`. |

`skill_key` uses built-in/community slug identity or user/team skill UUID, so
shadowing does not alias saved data. Tools bind it server-side. Names match
`[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}`. Guarded application writes enforce 32 files and
1 MiB per workspace under the owner/project lock order, require an expected
revision (`null` for creation) and allocate a fresh revision UUID for every write.
This prevents stale overwrites after reset. Writes share the caller's audit/effect
transaction. File reads do not inject data into future prompts automatically.

Run/chat deletion does not remove these rows. Skill disablement/removal preserves
them for owner inspection/export/reset. Project archival blocks tool access but
retains inspection. Account export includes `skill_workspaces.json`. Migration
0068 refuses downgrade while any workspace remains: export and intentionally
clear retained work first. See [capability evidence](plans/issue-563-skill-capabilities.md).

### Tool-egress ceiling columns (0070, DE-358 item 6 / AG-03)

Migration 0070 adds the nullable columns behind the API-side matter-scoped
tool-egress ceiling ([ADR 0014 amendment 2026-10-01](adr/0014-gateway-egress-boundary-for-tool-providers.md),
[ADR 0015 amendment 2026-10-01](adr/0015-governed-tool-calling-model.md)).
The effective ceiling is the numeric `min()` over the operator default
(`LQ_AI_TOOL_MAX_EGRESS_TIER`), `projects.max_egress_tier`, and the
orchestration `ExecutionScope.maximum_egress_tier` — a project can only
tighten the operator default, never loosen it. The policy is independent
of `minimum_inference_tier` and `privileged`.

| Table | New columns | Constraints |
|---|---|---|
| `projects` | `max_egress_tier` SMALLINT, NULL = no project ceiling | `chk_projects_max_egress_tier_range`: NULL or 1–5 |
| `chat_pending_tool_call` | `max_egress_tier` SMALLINT — ceiling resolved at proposal time; approval re-resolves and executes under `min(original, current)` | `chk_chat_pending_tool_call_max_egress_tier_range`: NULL or 1–5 |
| `tool_call_log` | `max_allowed_tier` SMALLINT — the ceiling actually applied; `ceiling_source` TEXT — which policy bound it | `chk_tool_call_log_max_allowed_tier_range`: NULL or 0–5 (0 = a scope "no egress" refusal was audited); `chk_tool_call_log_ceiling_source`: NULL or one of `operator`, `project`, `execution_scope`, `pending_original`, `unresolved` |

A scope ceiling of `0` refuses in the API and is never sent to the gateway.
An unreadable policy fail-closes: no dispatch, refused audit row with
`ceiling_source="unresolved"`.

### Governed runs in chat and closing a run (0074 to 0077; ADR 0038 proposed)

The experimental implementation described in [ADR 0038](adr/0038-governed-runs-in-chat.md)
shipped in v0.9.1. The four migrations are additive on a 0.8.0 database, which
already carries the orchestration tables. The authoritative DDL for the first two is in
[`0074_runs_in_chat.py`](../api/alembic/versions/0074_runs_in_chat.py) and
[`0075_close_uncertain_runs.py`](../api/alembic/versions/0075_close_uncertain_runs.py);
0076 and 0077 are described further down, each with its file.
This section names the constraints they replace. The `messages` changes of 0074 are
described [with that table](#runs-in-chat-kind--run-and-autonomous_session_id-0074-adr-0038-proposed).

**0074: registry profiles.** The profile is validated against the application's
closed profile registry, so the database keeps only its shape.

| Constraint on `orchestration_roots` | Before | After |
|---|---|---|
| `orchestration_roots_profile_check` | `profile IN ('demonstration','model_demo_v1')` | `profile ~ '^[a-z][a-z0-9_]{0,63}$'` |
| `ck_orchestration_planning` | A model-planned root: `profile = 'model_demo_v1'` and a planning snapshot | A model-planned root: `profile <> 'demonstration'` and a planning snapshot |

`demonstration` stays reserved for the earlier sample profile, which was removed; a
registry profile cannot use it. The registered profiles are `model_demo_v1`, the
fictional agreement, and `new_harness_v1`, the profile the chat composer offers as the
experimental New harness model.

**0075: closing an uncertain run.** ADR 0035 D5 stands: an effect with an uncertain
outcome is never repeated, and its reservation is retained. Closing is the owner's way
to end such a run without a retry.

| Constraint | Change |
|---|---|
| `orchestration_roots_status_check` | `status` also accepts `closed`. |
| `ck_orchestration_planning` | A root with no current plan revision may also have status `closed`: it was closed while its planning call was uncertain. |
| `orchestration_effects_status_check` | `status` also accepts `closed`. |
| `orchestration_effects_check` | The row-shape rule gains the `closed` branch below. |

```sql
CHECK (
  (status = 'completed' AND charged_usd IS NOT NULL AND result IS NOT NULL
    AND completed_at IS NOT NULL)
  OR (status = 'closed' AND charged_usd IS NOT NULL AND result IS NULL
    AND completed_at IS NOT NULL)
  OR (status IN ('admitted','uncertain') AND charged_usd IS NULL AND result IS NULL
    AND completed_at IS NULL))
```

A `closed` effect is one whose outcome was never established. Its reservation was
settled as a charge (`charged_usd` holds the reserved amount), it has no `result`, and
`completed_at` is set. Closing a run does this to each unresolved effect, ends the
root as `closed` with stop reason `owner_closed`, and sets the run's running sessions
to `halted`. `closed` is outside the partial unique indexes
`uq_orchestration_active_owner` (one active root per owner) and
`uq_orchestration_one_inflight` (one admitted or uncertain effect per session), so
closing releases the owner's single active-run allowance and a closed effect no longer
blocks its session.

**0076: a run outside a matter.** Authoritative DDL:
[`0076_runs_outside_a_matter.py`](../api/alembic/versions/0076_runs_outside_a_matter.py).
`orchestration_roots.project_id` becomes nullable. A run started from a chat that is in
no matter has no project, and neither do its sessions (`autonomous_sessions.project_id`
was already nullable, and the tree trigger from 0067 compares projects with
`IS DISTINCT FROM`). The foreign key and its `ON DELETE RESTRICT` are unchanged, so a
matter still cannot be deleted from under a run that belongs to it.

The column says only that there is no matter. What follows from that is enforced by the
application, at intake, on every policy check while the run is live, and at each read:

| Rule | Where |
|---|---|
| It reads the owner's undeleted files wherever they are filed (ADR 0038, ruling 4). | `reading.readable_documents`, used by `policy.CurrentPolicy` and `boundary.constrain_call`; intake lists and refuses with the same predicates (`reading.filed_in_a_matter`, `reading.filed_in_another_matter`) |
| It runs under the strictest terms of the matters that hold its selected documents (`files.project_id`, a `project_files` row, or a knowledge base the matter has attached through `project_knowledge_bases`, archived or not): the lowest `projects.minimum_inference_tier` any of them sets, and privileged if any is. With none, it is not privileged and its floor is the profile's own. | `reading.selection_terms`, set by `begin_run` |
| Those terms are worked out again at every admission. A floor that has tightened, or a privilege flag that no longer matches, stops the run. A privilege flag with no privileged matter behind it is refused. | `store._data_terms` |
| Nothing is attached to a matter for it. | `store.start_planning` |

A file that belongs to a matter carries that matter's tier floor and privilege flag, and
a run with no matter takes them on when it reads the file. A profile says
whether it may start outside a matter (`project_scope = "any"`); New harness may, and
the fictional profile, which is limited to one dedicated matter, may not.

**0077: a run answered without a plan.** Authoritative DDL:
[`0077_runs_answered_without_a_plan.py`](../api/alembic/versions/0077_runs_answered_without_a_plan.py).
`ck_orchestration_planning` is replaced once more. Until 0077 a registry run with no plan
revision (`current_revision IS NULL`) could end only as `uncertain`, `halted`, `failed`,
`expired` or `closed`. It may now also end `completed`: the orchestrator answered the
request by itself, so there is no `orchestration_plans` row, no admission and no child
session. No column or table is added. The answer is the bound chat message's content, and
the root session's `result` holds `{"kind": "orchestration_direct_answer", "verification":
"unverified", "summary": ...}`.

The constraint cannot say that such a run made one model call and admitted no child. The
application holds that: the planning call is the only effect a run may admit before it has
an approved plan (`store.begin_effect`), and children are admitted only under one
(`store.admit_children`). A sample (`demonstration`) root still requires a prepared
revision, and no run can wait for approval, be queued or run without one.

Knowledge-base search adds no schema. The knowledge bases a run may search and its frozen
terms are in `orchestration_roots.planning_snapshot` and the plan snapshot. A search
step's `orchestration_effects.result` holds the passages the search returned, as a document
read's holds the text it returned. The source number a search gives a file is in that
result's step note (`result.step.summary`), with the file's identifiers and name and no
passage text; it is read back from there when a delivered answer's quotations are checked.
Of a search step's result, the step note is the only part that a view of the run or the
owner's export returns.

**Downgrade.** All four migrations refuse to downgrade while the rows they introduced
are retained, as 0067 does: 0074 while any message has `kind = 'run'` or a session link,
or any root has a profile other than `demonstration` and `model_demo_v1`; 0075 while any
root or effect has status `closed`; 0076 while any root has no project; 0077 while any
root is `completed` with no plan revision. Nothing is dropped silently; those runs need an
explicit export and removal first.

### `autonomous_schedules` (M4)

A cron-triggered run definition. `cron_expr` is a standard five-field
cron string. `playbook_id` / `skill_ref` / `target_kb_id` describe what
the triggered session runs. Soft-deleted via `deleted_at`.

```sql
CREATE TABLE autonomous_schedules (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,           -- fk_autonomous_schedules_user_id
    project_id    UUID REFERENCES projects(id) ON DELETE SET NULL,                -- fk_autonomous_schedules_project_id
    name          TEXT,
    cron_expr     TEXT NOT NULL,
    playbook_id   UUID REFERENCES playbooks(id) ON DELETE SET NULL,               -- fk_autonomous_schedules_playbook_id
    skill_ref     TEXT,
    target_kb_id  UUID REFERENCES knowledge_bases(id) ON DELETE SET NULL,         -- fk_autonomous_schedules_target_kb_id
    enabled       BOOLEAN NOT NULL DEFAULT TRUE,
    -- Donna #8 (migration 0047): opt-in document-grade artifact emission
    -- for the schedule's sessions; default off — existing automations
    -- see zero behavior/cost change.
    emit_artifacts BOOLEAN NOT NULL DEFAULT FALSE,
    last_run_at   TIMESTAMPTZ,
    next_run_at   TIMESTAMPTZ,
    -- M4 real-executor work (migration 0045): per-schedule cost cap.
    -- NULL = fall back to settings.autonomous_default_max_cost_usd at spawn.
    max_cost_usd  NUMERIC(10,4),
    deleted_at    TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- M4-B3 (migration 0042): the dispatcher scan
--   WHERE enabled AND deleted_at IS NULL AND next_run_at <= now()
-- The partial predicate matches the always-true filter so the planner
-- reads only live, enabled schedules ordered by next_run_at.
CREATE INDEX idx_autonomous_schedules_due
    ON autonomous_schedules (next_run_at)
    WHERE enabled AND deleted_at IS NULL;
```

### `autonomous_watches` (M4)

A KB-change-triggered run definition. When the watched
`knowledge_base_id` changes (a new file ingested), the agent starts a
session running `playbook_id` / `skill_ref` against the change.
Soft-deleted via `deleted_at`.

```sql
CREATE TABLE autonomous_watches (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,      -- fk_autonomous_watches_user_id
    project_id         UUID REFERENCES projects(id) ON DELETE SET NULL,           -- fk_autonomous_watches_project_id
    knowledge_base_id  UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,  -- fk_autonomous_watches_knowledge_base_id
    playbook_id        UUID REFERENCES playbooks(id) ON DELETE SET NULL,          -- fk_autonomous_watches_playbook_id
    skill_ref          TEXT,
    enabled            BOOLEAN NOT NULL DEFAULT TRUE,
    -- Donna #8 (migration 0047): opt-in document-grade artifact emission
    -- for the watch's sessions; default off — existing automations see
    -- zero behavior/cost change.
    emit_artifacts     BOOLEAN NOT NULL DEFAULT FALSE,
    -- M4 real-executor work (migration 0045): per-watch cost cap.
    -- NULL = fall back to settings.autonomous_default_max_cost_usd at spawn.
    max_cost_usd       NUMERIC(10,4),
    deleted_at         TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The watch dispatcher's "which watches fire for this KB?" lookup; only live, enabled watches matter (partial).
CREATE INDEX idx_autonomous_watches_kb_enabled ON autonomous_watches(knowledge_base_id) WHERE enabled AND deleted_at IS NULL;
```

### `autonomous_memory` (M4)

Memory notes the agent proposes for user curation. `state` walks
`proposed → kept | dismissed`. `category` is a free-form bucket (e.g.
`drafting_preference`). `source_session_id` links back to the proposing
session (`SET NULL` if that session is later deleted). Soft-deleted via
`deleted_at`.

```sql
CREATE TABLE autonomous_memory (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,      -- fk_autonomous_memory_user_id
    state              TEXT NOT NULL CHECK (state IN ('proposed','kept','dismissed')),
    category           TEXT NOT NULL,
    content            TEXT NOT NULL,
    source_session_id  UUID REFERENCES autonomous_sessions(id) ON DELETE SET NULL,  -- fk_autonomous_memory_source_session_id
    kept_at            TIMESTAMPTZ,
    deleted_at         TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The "show me my memory notes in state X" curation view.
CREATE INDEX idx_autonomous_memory_user_state ON autonomous_memory(user_id, state);
```

### `precedent_entries` (M4)

Observed precedent patterns across a user's sessions. `pattern_kind` is
a free-form classifier; `observed_count` increments each time the
pattern recurs. `source_session_id` links to the first observing
session (`SET NULL` on delete). `dismissed_at` is set when the user
dismisses the precedent.

```sql
CREATE TABLE precedent_entries (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,      -- fk_precedent_entries_user_id
    pattern_kind       TEXT NOT NULL,
    summary            TEXT NOT NULL,
    observed_count     INT NOT NULL DEFAULT 1,
    source_session_id  UUID REFERENCES autonomous_sessions(id) ON DELETE SET NULL,  -- fk_precedent_entries_source_session_id
    dismissed_at       TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The "my live precedents for pattern kind X" lookup; dismissed precedents drop out (partial).
CREATE INDEX idx_precedent_entries_user_kind ON precedent_entries(user_id, pattern_kind) WHERE dismissed_at IS NULL;

-- M4-B2 (migration 0041): backs the race-safe propose_precedent upsert
-- (INSERT ... ON CONFLICT). The recurrence key is (user_id, pattern_kind,
-- summary), but `summary` is unbounded TEXT and a btree tuple has a
-- ~2704-byte limit; hashing with md5() yields a fixed 32-char digest. The
-- partial WHERE preserves "a dismissed precedent is not reused": a new
-- observation after dismissal does not conflict and inserts a fresh row.
CREATE UNIQUE INDEX uq_precedent_entries_user_kind_summary_active
    ON precedent_entries (user_id, pattern_kind, md5(summary))
    WHERE dismissed_at IS NULL;
```

> **Note (UUID default):** these tables use `gen_random_uuid()` (UUIDv4)
> rather than the doc-aspirational `uuid_generate_v7()`, matching what
> the migrations actually ship (see the Conventions note and the
> `audit_log` / `inference_routing_log` precedent above).

### `autonomous_notifications` (M4-A3.2)

In-app notification substrate written by the `notify` chokepoint handler
(A3.3). Pulled forward from M4-C1 so A3.3 has a durable write target.
M4-C1 adds email/SMTP transport, the read/dismiss API, the web surface,
and webhook dispatch.

**Hard per-user isolation.** Both `user_id` and `session_id` carry `ON
DELETE CASCADE` — notifications cascade with their parent session and
their owner user.

**Channel enum.** `channel` allows `('in_app','email','webhook')`. The
`webhook` value is **RESERVED** (not dispatched until DE-312, Decision
M4-8); its presence means M4-C1's fold-in is purely additive.

**Body contract.** `body` carries counts/types/IDs + a link to the
receipt — **never raw entity values**. `payload` is optional structured
JSONB the web renders (same constraint).

**Read index (added in migration 0043, M4-C1).** Migration 0040 deferred
the read index until the read-API query shape was concrete; 0043 adds it
now that the shape is known —
`GET /api/v1/autonomous/notifications WHERE user_id = :u [AND read_at IS NULL] ORDER BY created_at DESC`.
The index is a **partial** `(user_id, created_at DESC) WHERE read_at IS NULL`,
serving the hot `?unread=true` query (the predicate matches `read_at IS NULL`
exactly; the `created_at DESC` trailing column matches the newest-first sort).
The all-notifications list is low-volume per user and rides the `user_id`
prefix.

```sql
CREATE TABLE autonomous_notifications (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,               -- fk_autonomous_notifications_user_id
    session_id  UUID NOT NULL REFERENCES autonomous_sessions(id) ON DELETE CASCADE, -- fk_autonomous_notifications_session_id
    channel     TEXT NOT NULL DEFAULT 'in_app'
                    CHECK (channel IN ('in_app','email','webhook')),                 -- chk_autonomous_notifications_channel
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,  -- counts/types/IDs + receipt link; NO raw entity values
    payload     JSONB,          -- optional structured counts/IDs for the web (no raw values)
    read_at     TIMESTAMPTZ,    -- NULL = unread; set by M4-C1 read/dismiss API
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Migration 0043 (M4-C1): partial read index serving
--   GET /autonomous/notifications?unread=true
--   WHERE user_id = :u AND read_at IS NULL ORDER BY created_at DESC
CREATE INDEX idx_autonomous_notifications_user_unread
    ON autonomous_notifications (user_id, created_at DESC)
    WHERE read_at IS NULL;
```

### `project_context_proposals` (M4-B2, migration 0041)

Records the autonomous agent's *proposals* to promote a recurring
precedent into a Project's context document. The agent NEVER writes
`projects.context_md` directly (ADR 0013 D5): it writes a proposal here,
and the user accepting it
(`POST /autonomous/project-context-proposals/{id}/accept`) is the
authorized write that appends `suggested_md` to the Project's context.

**Hard per-user isolation.** All three FKs (`user_id`, `precedent_id`,
`project_id`) are `ON DELETE CASCADE` — a proposal is meaningless without
its precedent or target project, and autonomous state is private to its
owner.

```sql
CREATE TABLE project_context_proposals (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,                 -- fk_project_context_proposals_user_id
    precedent_id  UUID NOT NULL REFERENCES precedent_entries(id) ON DELETE CASCADE,      -- fk_project_context_proposals_precedent_id
    project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,               -- fk_project_context_proposals_project_id
    suggested_md  TEXT NOT NULL,                                                         -- server-derived from the precedent's summary at promote time
    state         TEXT NOT NULL DEFAULT 'proposed',
    accepted_at   TIMESTAMPTZ,
    rejected_at   TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_project_context_proposals_state
        CHECK (state IN ('proposed','accepted','rejected'))
);

-- (user_id, state) backs the per-user, state-filtered list query that
-- GET /autonomous/project-context-proposals issues.
CREATE INDEX idx_project_context_proposals_user_state
    ON project_context_proposals (user_id, state);
```

### `autonomous_findings` (migration 0046)

Persists one row per finding a run emits via the `emit_finding`
chokepoint, so the run's work-product can be read back after the run
(`GET /autonomous/sessions/{id}/findings`, stable `created_at, id`
order — rows from one run share a transaction-stable `now()`). Before
0046, findings were echoed into transient LangGraph state and only a
count survived.

**No `user_id` column.** Authz is via the owning session: the read
endpoint loads the owned session first (404 id-probing-safe), then
queries by `session_id`. The `session_id` FK is `ON DELETE CASCADE` — a
finding belongs to one session and is meaningless without it.

**No CHECK on `severity`.** Unlike the other autonomous enum columns,
`severity` is LLM-emitted free text (`info` | `warn` | `critical` are
the intended values, but a stray `high` etc. must store, not reject the
finding row).

```sql
CREATE TABLE autonomous_findings (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id  UUID NOT NULL REFERENCES autonomous_sessions(id) ON DELETE CASCADE,  -- fk_autonomous_findings_session_id
    severity    TEXT NOT NULL,  -- LLM-emitted free text; deliberately NO CHECK
    title       TEXT NOT NULL,
    content     TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The read endpoint's by-session query.
CREATE INDEX ix_autonomous_findings_session_id ON autonomous_findings(session_id);
```

### `autonomous_artifacts` (migration 0047, Donna #8)

References to document-grade artifacts (markdown memos) an **opted-in**
run persisted into its target knowledge base via the `emit_artifact`
chokepoint. This table is the *reference*, not the document — the
document itself lives in `files` / the KB like any other upload (the
handler writes File + Document + chunks + KB attach directly). Read
back via `GET /autonomous/sessions/{id}/artifacts` (stable
`created_at, id` order — rows from one run share a transaction-stable
`now()`);
`document_id` is enriched at read time via the unique
`documents.file_id` — it is not a column here.

**Deletion semantics.** `session_id` FK is `ON DELETE CASCADE` — the
artifact *reference* dies with its session. `file_id` FK is `ON DELETE
SET NULL` — the KB document **outlives** the session (it is the user's
deliverable); a hard file-delete nulls the ref while the name/size
metadata survives here.

**No `user_id` column.** Authz is via the owning session, exactly like
`autonomous_findings` (the read endpoint owner-gates by loading the
owned session, then queries by `session_id`).

**No CHECK on `name`/`mime`.** Both are LLM-emitted free text (the
`autonomous_findings.severity` precedent) — whatever the model produces
must store.

Migration 0047 also adds the opt-in `emit_artifacts` flag (BOOLEAN NOT
NULL DEFAULT FALSE) to `autonomous_schedules` and `autonomous_watches`
(documented in their blocks above).

```sql
CREATE TABLE autonomous_artifacts (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id  UUID NOT NULL REFERENCES autonomous_sessions(id) ON DELETE CASCADE,  -- fk_autonomous_artifacts_session_id
    file_id     UUID REFERENCES files(id) ON DELETE SET NULL,                        -- fk_autonomous_artifacts_file_id
    name        TEXT NOT NULL,    -- LLM-emitted free text; deliberately NO CHECK
    mime        TEXT NOT NULL,    -- LLM-emitted free text; deliberately NO CHECK
    size_bytes  BIGINT NOT NULL,  -- of the encoded bytes object storage holds
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The read endpoint's by-session query.
CREATE INDEX ix_autonomous_artifacts_session_id ON autonomous_artifacts(session_id);
```

## M4+ tables (sketched, land at the indicated milestone)

### `autonomous_tasks` (M4 — **superseded**)

> **Superseded by `autonomous_sessions` + the four primitive tables
> above.** `autonomous_tasks` was a single-table sketch that conflated
> the run record with its triggers. Per [ADR-0013](adr/0013-autonomous-layer-design-influences.md)
> the M4 design (landed in migration `0039`, M4-A1) split it into the
> brake-bearing `autonomous_sessions` run record plus
> `autonomous_schedules` / `autonomous_watches` (triggers),
> `autonomous_memory`, and `precedent_entries`. This block is retained
> only as a record of the original sketch; it is not created by any
> migration.

### `contract_relationships` (M4 — Contract Repository auto-relationship detection; **not built**)

> **Status: NOT created by any migration.** The Contract Repository
> auto-relationship graph is an M4-roadmap capability that was **not**
> built (see [HONEST-STATE.md](HONEST-STATE.md) §M4). The block below is
> the original sketch, retained as a forward-looking record only.

```sql
CREATE TABLE contract_relationships (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v7(),
    kb_id           UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
    source_file_id  UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    target_file_id  UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    relationship    TEXT NOT NULL CHECK (relationship IN ('amends','restates','references','master_of','sub_of')),
    confidence      NUMERIC(3,2) CHECK (confidence BETWEEN 0 AND 1),
    detected_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (kb_id, source_file_id, target_file_id, relationship)
);

CREATE INDEX idx_relationships_source ON contract_relationships(source_file_id);
CREATE INDEX idx_relationships_target ON contract_relationships(target_file_id);
```

---

## Schema diagram (logical)

```
                        ┌──────────────┐
                        │    users     │◄────────────────────────┐
                        └──────┬───────┘                         │
                               │                                  │
                ┌──────────────┼──────────────┐                  │
                ▼              ▼              ▼                  │
        ┌──────────────┐ ┌──────────────┐ ┌──────────────┐      │
        │   projects   │ │    chats     │ │    files     │      │
        └──────┬───────┘ └──────┬───────┘ └──────┬───────┘      │
               │                │                 │              │
        ┌──────┴──────┐  ┌──────┴──────┐         ▼              │
        ▼             ▼  ▼             ▼  ┌──────────────┐      │
  attached_skills  files  attached_skills  │   documents  │      │
  attached_files  messages attached_files  └──────┬───────┘      │
                     │                            ▼              │
                     ▼                    ┌──────────────┐      │
              message_citations            │document_chunks│     │
                                           └──────────────┘      │
                                                                  │
    ┌──────────────┐    ┌──────────────┐                         │
    │    skills    │    │  knowledge_  │                         │
    │              │    │    bases     │                         │
    └──────┬───────┘    └──────┬───────┘                         │
           │                    │                                 │
           ▼                    ▼                                 │
  reference_files       knowledge_base_files                     │
  example_files                                                   │
                                                                  │
    ┌──────────────────────────────────┐                         │
    │         audit_log                │─────────────────────────┘
    │  (privilege_marked, tier, etc.)  │
    └──────────────────────────────────┘
    ┌──────────────────────────────────┐
    │     inference_routing_log        │
    └──────────────────────────────────┘
```

---

## Migration approach

- **Alembic** for schema migrations. **Migration head is `0047`.** The
  `0001`–`0047` sequence in `api/alembic/versions/` is the schema truth;
  this document is reconciled to it.
- `0001_initial.py` creates the core M1 tables (`users`, `user_sessions`,
  `audit_log`, `inference_routing_log`, and the M1 foundation). Note:
  there is **no** `skills` SQL table — built-in skills are
  filesystem-canonical per ADR 0004; user/team skills land in
  `user_skills` (`0013`).
- M1 continues: files (`0003`), projects + documents/chunks (`0004`/`0005`),
  chats + messages (`0006`), knowledge bases (`0007`), user_export_jobs
  (`0009`), organization_profile (`0010`), saved_prompts (`0011`),
  user_skills (`0013`), teams + team_members (`0014`),
  enhance_prompt_interactions (`0015`), work_product_attribution (`0017`),
  project_knowledge_bases (`0021`).
- M2 (`0024`–`0029`) adds citation-engine fields and `message_citations`.
- M3 adds playbooks + positions + executions (`0031`),
  easy_playbook_generations (`0035`), tabular_executions (`0036`), and the
  intake-bridge tables slack_workspaces (`0037`) + teams_tenants (`0038`).
- M4 adds the autonomous layer: `0039` (autonomous_sessions,
  autonomous_schedules, autonomous_watches, autonomous_memory,
  precedent_entries — superseding the sketched `autonomous_tasks`),
  `0040` (autonomous_notifications), `0041` (project_context_proposals +
  precedent upsert index), `0042` (autonomous_sessions.params +
  schedule due-index), `0043` (notifications read-index), `0044`
  (users.autonomous_enabled), `0045` (per-trigger max_cost_usd on
  watches + schedules), `0046` (autonomous_findings — persisted run
  work-product), `0047` (autonomous_artifacts + the `emit_artifacts`
  opt-in flag on schedules/watches, Donna #8). `contract_relationships`
  remains a sketch — it is **not** created by any migration (see the M4+
  sketched section).

Migration conventions:
- Every migration is reversible (`downgrade()` always implemented).
- Every migration runs in a transaction.
- Backfill scripts for data-shape changes are in `scripts/backfill/`.
- Migration testing: spin up clean Postgres, run all migrations, run all-down + all-up cycle, verify schema is identical.

---

## Performance baseline expectations

- **Hot path:** `messages` and `inference_routing_log` see write-heavy traffic. Indexes minimized on these tables to reduce write amplification.
- **Audit log:** writes are queued and batched (every ~100ms or 100 entries) to reduce contention. Async-safe append.
- **Vector search:** ivfflat with `lists = 100` is appropriate for KBs up to ~1M chunks. Beyond that, transition to hnsw (Postgres 16+ supports it natively in pgvector 0.5+).
- **Full-text:** `tsvector` with GIN index handles document-corpus FTS well; for very large corpora (10M+ chunks), consider partitioning by knowledge_base_id.

---

*Schema maintained alongside the PRD. Substantive changes are documented in PRD §9 deferred-enhancements (if forward-looking) or in the changelog of the migration that lands them.*


### `storage_deletion_queue` (migration 0078)

Durable object-store erasure outbox: `storage_path` text primary key,
`created_at` timestamptz. Requests commit with relational user deletion; the daily
deletion worker removes committed objects and retries failed removals. Roster
`added_by_user_id` is nullable with ON DELETE SET NULL; invitation audit events survive.


Migration 0078 also adds `messages.directed_by_user_id` (nullable UUID FK to users,
ON DELETE SET NULL). Existing rows backfill from the chat's original owner.
Authenticated HTTP producers stamp their director explicitly; a BEFORE INSERT
trigger supplies the current chat owner for internal producers. Custody transfer
does not rewrite this field or historical work-product attribution. User erasure
anonymizes the reference while retaining the message under the new custodian.
