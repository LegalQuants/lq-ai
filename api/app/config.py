"""Application configuration via pydantic-settings.

All values are loaded from environment variables (or a `.env` file) and
validated by Pydantic. The variable names match the inventory in
`.env.example` so a deployment configured per the documented quickstart
flows directly into this object.

The settings object is cached via `lru_cache` so importing modules can
call `get_settings()` cheaply; tests that need a different configuration
clear the cache via `get_settings.cache_clear()` after monkeypatching env.
"""

from __future__ import annotations

from decimal import Decimal
from functools import lru_cache
from typing import Any, Literal

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.mounted_secrets import credential

LogLevel = Literal["debug", "info", "warning", "warn", "error", "critical"]

# Published development default for the JWT signing secret. Refused at startup
# outside dev mode (see ``assert_production_secrets``) so a deployment can never
# silently ship with a public signing key.
DEV_JWT_SECRET = "dev-jwt-secret-change-me"


class Settings(BaseSettings):
    """Backend API configuration.

    Field grouping mirrors `.env.example`. Only fields the backend reads are
    declared here — provider keys and Mode-2 / Ollama variables are read by
    the gateway, not by `api/`.
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Easy Playbook structured extraction and descriptions. Leave unset for
    # provider defaults; local thinking models can use 'none' to reserve the
    # output budget for JSON rather than hidden reasoning.
    lq_ai_easy_playbook_reasoning_effort: Literal[
        "", "none", "minimal", "low", "medium", "high"
    ] = ""
    lq_ai_easy_playbook_job_timeout_seconds: int = Field(default=900, ge=60, le=7200)

    # Structured playbook answers need room for reasoning and quoted clauses.
    # These are hard per-call ceilings, not targets or unbounded retries.
    lq_ai_playbook_classify_max_tokens: int = Field(default=4096, ge=256, le=32768)
    lq_ai_playbook_redline_max_tokens: int = Field(default=4096, ge=256, le=32768)
    lq_ai_playbook_executor_reasoning_effort: Literal[
        "", "none", "minimal", "low", "medium", "high"
    ] = ""

    # ----- Postgres -----
    # SQLAlchemy async URL form, e.g. postgresql+asyncpg://user:pass@host:5432/db.
    # In Compose this is composed in docker-compose.yml; in local dev it is
    # typically taken straight from .env.
    database_url: str = Field(
        default="postgresql+asyncpg://lq_ai:lq_ai@localhost:5432/lq_ai",
        description="Async SQLAlchemy URL for Postgres.",
    )

    # ----- Redis -----
    redis_url: str = Field(
        default="redis://localhost:6379/0",
        description="Redis URL used for sessions, queues, and rate limits.",
    )

    # ----- S3-compatible object storage -----
    s3_endpoint_url: str = Field(
        default="http://localhost:9000",
        description="S3-compatible endpoint URL (RustFS in Compose; operator-supplied S3 allowed).",
    )
    s3_access_key: str = Field(default="", description="S3 access key.")
    s3_secret_key: str = Field(default="", description="S3 secret key.")
    s3_bucket: str = Field(default="lq-ai-files", description="S3 bucket for uploaded files.")
    s3_region: str = Field(default="us-east-1", description="S3 region.")

    # ----- File upload limits (Task C4) -----
    # Per-request cap on uploaded-file size. Documented in `.env.example`
    # as ``LQ_AI_MAX_UPLOAD_SIZE_MB``. The handler streams the body and
    # raises 413 (PayloadTooLarge) the instant the running byte count
    # exceeds the limit; we never load the full body into memory just to
    # check the size. Operators raising this should ensure their reverse
    # proxy / ingress (nginx/Traefik) raises its own ``client_max_body_size``
    # in step.
    lq_ai_max_upload_size_mb: int = Field(
        default=100,
        description=(
            "Per-request cap on uploaded-file size in MB. M1 default: 100. "
            "Streamed enforcement; never loads the body into memory to "
            "measure. Operators raising this must also raise their "
            "ingress's body-size limit."
        ),
    )

    # ----- Document pipeline (Task C5) -----
    # Concurrency: how many ingest jobs the arq worker runs in parallel.
    # 2 is the conservative default for M1 — both Docling and PyMuPDF are
    # CPU-bound and we don't want to starve the host. Operators with
    # multi-core dedicated hosts should bump this.
    lq_ai_ingest_worker_concurrency: int = Field(
        default=2,
        description=(
            "Concurrency of the document-pipeline arq worker. Each job runs "
            "Docling + PyMuPDF (CPU-bound); 2 is conservative."
        ),
    )

    # Docling can take a while on multi-page PDFs (legal contracts run
    # 20-100 pages routinely). 5 minutes per file is a generous default;
    # operators with structurally larger documents should raise.
    lq_ai_docling_timeout_seconds: int = Field(
        default=300,
        description=(
            "Per-job timeout for the document pipeline (Docling + PyMuPDF + "
            "chunking + persistence). Default 300 seconds."
        ),
    )

    # When False, skip the Docling pass entirely and run PyMuPDF only.
    # Useful for environments where Docling can't be installed (e.g.
    # constrained Python builds or CI runners without HuggingFace
    # network access).
    lq_ai_docling_enabled: bool = Field(
        default=True,
        description=(
            "When True (default), run Docling for structured-content "
            "extraction. When False, skip Docling and use PyMuPDF only "
            "for offsets and content."
        ),
    )

    # Chunker target / overlap. The defaults are tuned for ~500-token
    # chunks at the typical English-prose char/token ratio.
    lq_ai_chunk_target_chars: int = Field(
        default=2_000,
        description=(
            "Target chunk size in characters. The chunker snaps the actual "
            "boundary to a sentence terminator within a 200-char lookback "
            "when possible."
        ),
    )
    lq_ai_chunk_overlap_chars: int = Field(
        default=200,
        description=(
            "Characters of overlap between consecutive chunks. Aids "
            "boundary-spanning citations during retrieval."
        ),
    )

    # ----- Inference Gateway -----
    lq_ai_gateway_url: str = Field(
        default="http://localhost:8001",
        description="Inference Gateway base URL.",
    )
    lq_ai_gateway_key: str = Field(
        default="",
        repr=False,
        exclude=True,
        description="Shared secret for backend ↔ gateway. Required in prod.",
    )
    lq_ai_gateway_key_file: str | None = Field(default=None, repr=False, exclude=True)

    def model_post_init(self, context: Any) -> None:
        super().model_post_init(context)
        self.lq_ai_gateway_key = credential(
            "LQ_AI_GATEWAY_KEY",
            self.lq_ai_gateway_key,
            self.lq_ai_gateway_key_file,
            http_header=True,
        )

    lq_ai_gateway_timeout_seconds: float = Field(
        default=900.0,
        gt=0,
        allow_inf_nan=False,
        description=(
            "HTTP timeout in seconds for backend to Inference Gateway calls "
            "(ADR 0027). Must exceed the gateway's adapter timeouts "
            "(600 seconds by default) so the gateway can report failures first. "
            "Connection establishment is capped at 10 seconds. "
            "Restart API and workers after changing this deployment setting."
        ),
    )

    # ----- Chat history (multi-turn memory) -----
    # The chat send path (api/app/api/chats.py) replays prior turns of the
    # conversation to the model so chat is genuinely multi-turn — previously
    # only the current turn was sent. History is trimmed most-recent-first to
    # fit BOTH a token budget and a hard message-count cap; oldest turns drop
    # first when either is exceeded. Token counts use a cheap ~4-chars/token
    # heuristic (no tokenizer dependency — CLAUDE.md SBOM posture). Operators
    # on long-context models can raise the budget; set it to 0 to disable
    # history replay entirely (revert to single-turn requests).
    lq_ai_chat_history_token_budget: int = Field(
        default=64_000,
        ge=0,
        description=(
            "Approximate token budget (~4 chars/token) for prior chat turns "
            "replayed to the model. 0 disables multi-turn history."
        ),
    )
    # Raised from 6,000 (issue #503): at 6k a ~47,000-token case file supplied
    # in turn 1 was silently gone by turn 2, on models whose context windows
    # are 200k-1M, and nothing in the response said trimming had occurred.
    # This raises a ceiling; the category fix — not counting injected
    # attached-document blocks (``_format_attached_files_block``) against the
    # *chat-history* budget at all — is DE-391.
    lq_ai_chat_history_max_messages: int = Field(
        default=20,
        ge=0,
        description=(
            "Hard cap on the number of prior chat messages replayed to the "
            "model, independent of the token budget. 0 disables history."
        ),
    )

    # ----- Matter access control (migration 0078) -----
    lq_ai_matter_default_share_scope: str = Field(
        default="personal",
        pattern="^(personal|members|org)$",
        description=(
            "Ambient grant applied to a newly created matter when the caller "
            "does not set one. 'personal' (the default) is fail-restrictive: "
            "a new matter reaches only its owner until someone is added. "
            "'org' gives every non-blocked user in the deployment READ on new "
            "matters, which suits a small firm where ambient visibility is the "
            "working assumption and an ethical screen is the exception. It "
            "never widens WRITE, and a 'blocked' membership row overrides it. "
            "Sandbox matters ignore this and stay 'personal' (DB CHECK)."
        ),
    )

    # ----- JWT (per ADR 0002 — backend owns auth) -----
    jwt_secret: str = Field(
        default=DEV_JWT_SECRET,
        description="Signing secret for JWT access and refresh tokens.",
    )
    jwt_access_token_ttl_seconds: int = Field(
        default=900,
        description="Access-token TTL in seconds. Default: 15 minutes.",
    )
    jwt_refresh_token_ttl_seconds: int = Field(
        default=604800,
        description="Refresh-token TTL in seconds. Default: 7 days.",
    )

    # M-Sec.1 — session timeouts per PRD §5.1. Both are configurable;
    # defaults match the PRD's stated floor (8h absolute, 30m idle).
    # The refresh handler enforces both; access tokens themselves use
    # ``jwt_access_token_ttl_seconds``. Setting either timeout shorter
    # than the access-token TTL effectively means "the access token
    # outlives the session" — operators tuning the absolute below
    # ``jwt_access_token_ttl_seconds`` should also shorten the access
    # token to match (or accept the implicit drift).
    session_absolute_timeout_seconds: int = Field(
        default=28800,  # 8h
        description=(
            "Absolute session timeout in seconds. Copied verbatim "
            "across refresh-token rotations; the refresh endpoint "
            "401s when exceeded. PRD §5.1 default: 8 hours."
        ),
    )
    session_idle_timeout_seconds: int = Field(
        default=1800,  # 30m
        description=(
            "Idle session timeout in seconds. Refreshing the access "
            "token resets the clock; the refresh endpoint 401s when "
            "exceeded. PRD §5.1 default: 30 minutes."
        ),
    )

    # ----- Autonomous (M4) -----
    # Global fallback cap on per-session cost for autonomous sessions
    # whose spawning trigger (watch or schedule) did not specify
    # ``max_cost_usd``. Mirrors the gateway.yaml default. R4 (the
    # economic brake) trips when projected cost would exceed this cap.
    autonomous_default_max_cost_usd: Decimal = Field(
        default=Decimal("5.00"),
        description=(
            "Global default per-session cost cap (USD) for autonomous sessions "
            "spawned by a watch or schedule that did not set max_cost_usd. "
            "Mirrors the gateway.yaml default. R4 (economic brake) trips when "
            "projected cost would exceed this cap."
        ),
        validation_alias=AliasChoices("LQ_AI_AUTONOMOUS_DEFAULT_MAX_COST_USD"),
    )

    # Default model the analysis node passes to the gateway when neither
    # the spawning trigger (watch/schedule ``params["model"]``) nor the
    # target skill/playbook pinned one. Defaults to the ``smart`` alias —
    # the same alias the playbook and tabular executors use — so the
    # fallback follows the operator's routing table instead of pinning one
    # provider-native model id (a deployment that does not route a pinned
    # model sees every autonomous analysis rejected at the gateway).
    # Operators may override via the env var; the value must be a model id
    # or alias the gateway recognises in its routing table.
    autonomous_default_model: str = Field(
        default="smart",
        description=(
            "Fallback chat-completion model used by the autonomous "
            "analysis node when ``params['model']`` is not set on the "
            "session. Must be a model id or alias the gateway can route."
        ),
        validation_alias=AliasChoices("LQ_AI_AUTONOMOUS_DEFAULT_MODEL"),
    )

    orchestration_chat_enabled: bool = Field(
        default=False, validation_alias="LQ_AI_ORCHESTRATION_CHAT_ENABLED"
    )
    orchestration_chat_project_id: str = Field(
        default="", validation_alias="LQ_AI_ORCHESTRATION_CHAT_PROJECT_ID"
    )
    orchestration_chat_provider: str = Field(
        default="", validation_alias="LQ_AI_ORCHESTRATION_CHAT_PROVIDER"
    )
    orchestration_chat_model: str = Field(
        default="", validation_alias="LQ_AI_ORCHESTRATION_CHAT_MODEL"
    )
    orchestration_chat_budget_usd: Decimal = Field(
        default=Decimal("2.0000"),
        gt=0,
        max_digits=10,
        decimal_places=4,
        validation_alias="LQ_AI_ORCHESTRATION_CHAT_BUDGET_USD",
    )
    orchestration_chat_minimum_tier: int = Field(
        default=1, ge=1, le=5, validation_alias="LQ_AI_ORCHESTRATION_CHAT_MINIMUM_TIER"
    )
    orchestration_chat_timeout_seconds: int = Field(
        default=120, ge=1, le=900, validation_alias="LQ_AI_ORCHESTRATION_CHAT_TIMEOUT_SECONDS"
    )

    # ADR 0038 D1, D3 — New harness, the run profile the chat composer offers
    # as an experimental model. It has its own switch and its own pinned
    # route: enabling the fictional profile above never enables this one, and
    # nothing is inherited from it.
    new_harness_enabled: bool = Field(default=False, validation_alias="LQ_AI_NEW_HARNESS_ENABLED")
    new_harness_provider: str = Field(default="", validation_alias="LQ_AI_NEW_HARNESS_PROVIDER")
    new_harness_model: str = Field(default="", validation_alias="LQ_AI_NEW_HARNESS_MODEL")
    new_harness_budget_usd: Decimal = Field(
        default=Decimal("5.0000"),
        gt=0,
        max_digits=10,
        decimal_places=4,
        validation_alias="LQ_AI_NEW_HARNESS_BUDGET_USD",
    )
    new_harness_minimum_tier: int = Field(
        default=1, ge=1, le=5, validation_alias="LQ_AI_NEW_HARNESS_MINIMUM_TIER"
    )
    new_harness_timeout_seconds: int = Field(
        default=300,
        ge=1,
        le=900,
        validation_alias="LQ_AI_NEW_HARNESS_TIMEOUT_SECONDS",
    )
    new_harness_reasoning_effort: Literal["", "none", "minimal", "low", "medium", "high"] = Field(
        default="",
        validation_alias="LQ_AI_NEW_HARNESS_REASONING_EFFORT",
        description=(
            "How much hidden reasoning a New harness call asks the model for. The "
            "gateway maps it to Ollama's think, sends it as it is to OpenAI and Azure "
            "OpenAI, and sends nothing for it to Anthropic. Hidden reasoning counts "
            "against the output limit. Empty, the default, sends nothing and leaves the "
            "model's own default. What a level does depends on the model: some treat "
            "every level as on, and a model that does not take the setting may refuse "
            "every call. Try a value against the pinned model before relying on it."
        ),
    )

    # Agents (the agent builder, Stage 1): the operator's setting for the whole
    # install, off by default and experimental. Until the stage's last slice
    # merges, the setting is refused unless the developer-preview variable is
    # also set: an API started with agents on and the preview off refuses to
    # start (assert_agents_setting). Agents are in effect only with both.
    agents_enabled: bool = Field(default=False, validation_alias="LQ_AI_AGENTS_ENABLED")
    agents_developer_preview: bool = Field(
        default=False, validation_alias="LQ_AI_AGENTS_DEVELOPER_PREVIEW"
    )

    @property
    def agents_in_effect(self) -> bool:
        """True when agents are switched on and the developer preview is set."""
        return self.agents_enabled and self.agents_developer_preview

    orchestration_deployment_children: int | None = Field(
        default=None,
        ge=1,
        le=32,
        validation_alias="LQ_AI_ORCHESTRATION_DEPLOYMENT_CHILDREN",
        description="Explicit shared child capacity. Required before enabling any run profile.",
    )

    @property
    def orchestration_enabled(self) -> bool:
        """True when the operator has switched on at least one run profile."""
        return self.orchestration_chat_enabled or self.new_harness_enabled

    @field_validator("orchestration_deployment_children", mode="before")
    @classmethod
    def empty_orchestration_capacity(cls, value: object) -> object:
        # Compose forwards an unset optional setting as an empty string.
        # It remains unconfigured; enabling without a limit still refuses.
        return None if value == "" else value

    # M-Sec.1 — MFA-mandatory deployment flag per PRD §5.1. When True,
    # the backend treats any authenticated user without MFA enrolled
    # as not-fully-authenticated for normal endpoints — they can only
    # call the MFA enrollment flow (and a small whitelist of safe
    # endpoints like ``/users/me`` and ``/auth/logout``). Operators
    # handling client-confidential data are expected to enable this.
    mfa_mandatory: bool = Field(
        default=False,
        description=(
            "Require MFA enrollment for every user. When True, "
            "non-enrolled users are gated to the MFA-setup endpoints "
            "until they enroll."
        ),
    )

    # ----- Password hashing (per ADR 0002) -----
    # Default 12 rounds matches bcrypt's library default and the OWASP
    # password-storage recommendation. Operators may tune downward in CI
    # (where speed matters and threat-model is internal) or upward for
    # high-assurance deployments. The cost factor is per-hash; verifying
    # an existing hash respects whatever cost factor it was minted with.
    bcrypt_rounds: int = Field(
        default=12,
        description="Bcrypt cost factor for password hashing. Default 12.",
    )

    # ----- First-run admin (per Task B2) -----
    # Email used for the auto-created first-run admin. Operators can override
    # this via environment before the first `docker compose up` to control
    # which address the bootstrapped admin uses. The email is never changed
    # after first-run by the bootstrap (only by manual operator action).
    first_run_admin_email: str = Field(
        default="admin@lq.ai",
        description=(
            "Email for the auto-created first-run admin user. Set before "
            "first deployment; ignored on subsequent restarts."
        ),
    )

    # Minimum length for user-set passwords (the change-password endpoint
    # rejects shorter inputs). 12 is a reasonable floor for an admin tool;
    # individual operators may raise but should not lower it.
    password_min_length: int = Field(
        default=12,
        description="Minimum length for user-set passwords. Default: 12 characters.",
    )

    # ----- MFA challenge token (per ADR 0002 / PRD §5.1) -----
    # Issued by /auth/login when the user has mfa_enabled=true; redeemed
    # by /auth/mfa/verify (D5) within this window. Short-lived: 5 minutes
    # is enough for a user to fish their TOTP code out of an authenticator
    # app and submit it; longer windows widen the replay surface.
    mfa_token_ttl_seconds: int = Field(
        default=300,
        description="MFA challenge token TTL in seconds. Default: 5 minutes.",
    )

    # ----- GDPR Article 17 grace period (per Task D6 / PRD §5.3) -----
    # When a user calls /users/me/delete, deletion_scheduled_at is set to
    # now() + this many days. The hard-delete worker scans daily and only
    # touches users whose schedule has elapsed. 30 days is the GDPR-typical
    # default; operators with stricter retention policies may shorten it,
    # and tests use 0 to exercise the cascade path immediately.
    gdpr_grace_period_days: int = Field(
        default=30,
        ge=0,
        description=(
            "Days between a user's account-deletion request and hard "
            "deletion. 0 hard-deletes on the next worker tick; the GDPR-"
            "typical default is 30."
        ),
    )

    # ----- Skill registry (per Task C1 / ADR 0004) -----
    # Filesystem path the skill loader walks at startup (and re-walks on
    # SIGHUP). Defaults to the repo's `skills/` directory; in tests and
    # operator-side overlays this is overridden to a fixture or merged
    # directory. Resolved against the process working directory if
    # relative — the API container's WORKDIR is `/app`, so a relative
    # default is anchored there.
    skills_dir: str = Field(
        default="../skills",
        description=(
            "Filesystem directory the skill loader walks at startup and "
            "on SIGHUP. Default is the repo's `skills/` folder."
        ),
    )

    # Optional override for the community skills directory. When unset (the
    # default), the loader auto-discovers the community submodule at
    # ``<skills_dir>/community/skills/`` (i.e., ``skills/community/skills/``
    # relative to the repo root). Set this to a different path if you mount
    # the community corpus at a custom location. An empty string or a path
    # that does not exist disables community skill loading silently.
    community_skills_dir: str | None = Field(
        default=None,
        description=(
            "Override for the community skills directory. Defaults to "
            "`skills/community/skills/` relative to the repo root. "
            "Set to an empty string to disable community skill loading."
        ),
    )

    # ----- M3-D1 slack-bridge integration -----
    # The slack-bridge runs the OAuth dance with Slack then POSTs the
    # resulting workspace record to
    # ``POST /api/v1/integrations/slack/workspaces``. Both secrets here
    # live on the api ONLY (NOT on the gateway): the gateway has no
    # role in the Slack OAuth surface, and keeping its secret surface
    # minimal is a load-bearing posture. Different from the gateway's
    # ``LQ_AI_GATEWAY_MASTER_KEY`` on purpose — Slack bot tokens enable
    # bot impersonation; provider keys enable inference routing.
    # Different blast radii → different keys.
    lq_ai_bridge_token: str = Field(
        default="",
        description=(
            "Shared bearer token the slack-bridge presents on POSTs to "
            "/api/v1/integrations/slack/workspaces. Constant-time matched."
        ),
    )
    lq_ai_bridge_master_key: str = Field(
        default="",
        description=(
            "urlsafe-base64 Fernet master key used to encrypt Slack bot "
            "tokens at rest (and any future bridge-issued secret)."
        ),
    )

    # ----- Chat tool-loop (PR5b / L4) -----
    # Hard cap on tool-call rounds per chat turn. Once calls_used reaches this
    # limit the loop issues one final gateway round WITHOUT tools (tool_choice
    # "none") so the model can synthesise what it has gathered, then returns
    # LoopFinal. Operator-overridable; 8 is the conservative M1 default that
    # keeps turn latency bounded while allowing multi-hop research workflows.
    # Referenced in docs/PRD.md §L4 (chat tool-loop).
    chat_tool_call_cap: int = Field(
        default=8,
        ge=1,
        description=(
            "Maximum number of tool calls the chat tool-loop will execute in a "
            "single turn before issuing a final no-tools round (PRD §L4). "
            "Default: 8. Operator-overridable via LQ_AI_CHAT_TOOL_CALL_CAP."
        ),
        # Settings has no env_prefix, so the field name alone would bind to the
        # bare CHAT_TOOL_CALL_CAP. Accept the documented LQ_AI_-prefixed name
        # (matching the autonomous settings convention) while keeping the bare
        # name working for any existing deployment that set it.
        validation_alias=AliasChoices("LQ_AI_CHAT_TOOL_CALL_CAP", "CHAT_TOOL_CALL_CAP"),
    )

    # ----- Tool-egress ceiling (issue #593) -----
    # Operator-wide default ceiling for governed tool egress, tiers 1
    # (most private) to 5 (least private). Unset (None) means no operator
    # ceiling — existing deployments keep today's unconstrained behavior
    # until an operator opts in. A Project-level max_egress_tier can only
    # tighten this default, never loosen it; the effective ceiling is
    # min() over the values that are set (see
    # app.tools.governance.resolve_tool_egress_ceiling).
    tool_max_egress_tier: int | None = Field(
        default=None,
        ge=1,
        le=5,
        description=(
            "Operator default ceiling for tool egress tiers (1-5). Unset "
            "disables the operator ceiling. Operator-overridable via "
            "LQ_AI_TOOL_MAX_EGRESS_TIER."
        ),
        validation_alias=AliasChoices("LQ_AI_TOOL_MAX_EGRESS_TIER", "TOOL_MAX_EGRESS_TIER"),
    )

    @field_validator("tool_max_egress_tier", mode="before")
    @classmethod
    def empty_tool_egress_ceiling(cls, value: object) -> object:
        # Compose forwards an unset optional value as an empty string.
        # Only that blank means unset; invalid nonblank values still fail.
        return None if value == "" else value

    # ----- Skill references, data and tools -----
    # Optional skill data/tools. Bundled execution is confined to a separately
    # configured local broker; no command or host-process fallback exists.
    skill_reference_read_enabled: bool = Field(
        default=True,
        validation_alias=AliasChoices(
            "LQ_AI_SKILL_REFERENCE_READ_ENABLED", "SKILL_REFERENCE_READ_ENABLED"
        ),
        description="Allow activated skills to read installed references/. Human inspection remains available.",
    )
    skill_workspaces_enabled: bool = Field(
        default=False, validation_alias="LQ_AI_SKILL_WORKSPACES_ENABLED"
    )
    skill_script_runner_url: str | None = Field(
        default=None, validation_alias="LQ_AI_SKILL_SCRIPT_RUNNER_URL"
    )
    skill_script_runner_token: str = Field(
        default="", repr=False, validation_alias="LQ_AI_SKILL_SCRIPT_RUNNER_TOKEN"
    )

    # ----- Operational -----
    log_level: LogLevel = Field(default="info", description="Log level for the api/ service.")
    lq_ai_dev_mode: bool = Field(
        default=False,
        description="When true, relax some safety checks for local development.",
    )

    # ----- SMTP / email transport (M4-C1) -----
    # Optional best-effort email transport for autonomous notifications.
    # Email is enabled IFF ``smtp_host`` is set; with it unset the notify
    # handler's email step is a clean no-op (the durable in-app row is the
    # record regardless). No new dependency — the sender uses stdlib
    # ``smtplib`` run via ``asyncio.to_thread`` (CLAUDE.md SBOM posture).
    smtp_host: str | None = Field(
        default=None,
        description=(
            "SMTP server hostname for autonomous-notification email. "
            "Unset disables email transport (in-app notifications still work)."
        ),
    )
    smtp_port: int = Field(
        default=587,
        description="SMTP server port. Default 587 (STARTTLS submission).",
    )
    smtp_username: str | None = Field(
        default=None,
        description="SMTP auth username. Unset skips login (open relay / no auth).",
    )
    smtp_password: str | None = Field(
        default=None,
        description="SMTP auth password. Unset skips login.",
    )
    smtp_from: str | None = Field(
        default=None,
        description=(
            "From address for notification email. Falls back to ``smtp_username`` when unset."
        ),
    )
    smtp_use_tls: bool = Field(
        default=True,
        description="Issue STARTTLS after connecting. Default True.",
    )
    smtp_timeout: int = Field(
        default=10,
        description=(
            "Socket timeout (seconds) for the SMTP connection — applies to "
            "connect, STARTTLS, and send. Bounds the best-effort send so a "
            "hung/black-holing mail server can't tie up a worker thread."
        ),
    )

    # ----- CORS -----
    # Comma-separated list of origins allowed to call the api from the
    # browser. Production deployments typically front web + api at the
    # same origin via a reverse proxy and leave this UNSET (no CORS).
    # Local Compose dev needs http://localhost:3000 because web (:3000)
    # and api (:8000) live at different origins.
    lq_ai_cors_origins: str = Field(
        default="",
        description=(
            "Comma-separated allowed origins for CORS. Empty disables CORS. "
            "For local Compose dev set to http://localhost:3000."
        ),
    )


# WS-D PR1: default maximum number of plan→act steps in the agentic analysis loop.
# Session params["max_analysis_steps"] overrides this per-session.
DEFAULT_MAX_ANALYSIS_STEPS: int = 6


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return the cached Settings instance.

    Tests that need a different config call `get_settings.cache_clear()` after
    monkeypatching environment variables.
    """
    return Settings()


def assert_production_secrets(settings: Settings) -> None:
    """Fail closed at startup if a known development default is used in prod.

    Called from the app lifespan startup gate (``app.main.lifespan``), NOT as a
    Settings validator — construction with the published defaults must stay
    valid so ``test_config`` and any Settings() in tests keep working. The
    guard fires only when the process actually starts serving.

    ``jwt_secret`` signs and verifies every access/MFA token; shipping the
    published default (``DEV_JWT_SECRET``) lets an attacker forge a token for
    any user. Refuse to boot unless the operator sets a real secret, or opts
    into ``LQ_AI_DEV_MODE`` for local development.
    """
    if settings.jwt_secret == DEV_JWT_SECRET and not settings.lq_ai_dev_mode:
        raise RuntimeError(
            "Refusing to start: JWT_SECRET is the published development default "
            f"({DEV_JWT_SECRET!r}). Set JWT_SECRET to a strong random secret, or "
            "set LQ_AI_DEV_MODE=true for local development."
        )

    require_gateway_credential(settings)


def require_gateway_credential(settings: Settings) -> None:
    if not settings.lq_ai_dev_mode and not settings.lq_ai_gateway_key:
        raise RuntimeError("Configure LQ_AI_GATEWAY_KEY or LQ_AI_GATEWAY_KEY_FILE before starting")


def assert_agents_setting(settings: Settings) -> None:
    """Refuse to start when agents are switched on without the developer preview.

    Agents are not finished: the pieces that make them usable land over
    several releases. Until then a release must not let an operator turn them
    on by the setting alone, so ``LQ_AI_AGENTS_ENABLED=true`` is refused unless
    ``LQ_AI_AGENTS_DEVELOPER_PREVIEW=true`` is also set. This is temporary and
    goes when agents are ready to announce. Called from the API's lifespan.
    """
    if settings.agents_enabled and not settings.agents_developer_preview:
        raise RuntimeError(
            "Refusing to start: LQ_AI_AGENTS_ENABLED=true is set, but agents are "
            "not finished and are available only as a developer preview. Unset "
            "LQ_AI_AGENTS_ENABLED, or also set LQ_AI_AGENTS_DEVELOPER_PREVIEW=true "
            "on a development install. Do not do this on an install with real "
            "matter data."
        )


def is_allowed_return_url(url: str, settings: Settings) -> bool:
    """Return True iff *url*'s origin is in the operator's CORS allowlist.

    Parses ``settings.lq_ai_cors_origins`` the same way ``app/main.py`` does —
    comma-split, strip, drop empties.  Builds the origin
    (``{scheme}://{netloc}``) from *url* and checks membership.

    Security invariants:
    * Only ``http`` and ``https`` schemes are accepted; ``javascript:``,
      ``data:``, etc. always return False.
    * An empty allowlist returns False (fail closed — no redirect allowed when
      the operator has not configured any origins).
    * The check is exact origin membership, not substring/prefix matching.

    Callers (the ``/authorize`` handler) validate BEFORE storing ``return_url``
    on the state row; the callback reads from the row, never from the query
    string — so this validator is the only enforcement point needed.
    """
    from urllib.parse import urlparse  # stdlib — no new dependency

    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"}:
        return False
    if not parsed.netloc:
        return False
    origin = f"{parsed.scheme}://{parsed.netloc}"
    allowed = [o.strip() for o in (settings.lq_ai_cors_origins or "").split(",") if o.strip()]
    if not allowed:
        return False
    # Case-sensitive exact membership — intentional, matches CORS-allowlist semantics.
    return origin in allowed
