/**
 * Hand-typed wire shapes for the LQ.AI backend.
 *
 * Source of truth: docs/api/backend-openapi.yaml. These are the schemas the
 * LQ.AI chat shell consumes; not every backend schema is mirrored here.
 *
 * Contract test in __tests__/types.contract.test.ts pins the field set against
 * the OpenAPI sketch's required-list. If you add a property here, add it to
 * the contract test too.
 */

// ----- Auth / users -----

export type UserRole = 'admin' | 'member' | 'viewer';

export type ReasoningVisibility = 'always_show' | 'disclosure' | 'on_request';
export type FeaturedTools = 'prominent' | 'inline';
export type WorkspaceLayout = 'three_pane' | 'two_pane' | 'one_pane';
export type TrustPills = 'labels' | 'dots';
export type ProvenancePills = 'always' | 'collapsed';

/** `appearance_theme` on `/api/v1/users/me/preferences`: Light, Dark or Match system. */
export type AppearanceTheme = 'light' | 'dark' | 'system';

export interface Preferences {
	reasoning_visibility: ReasoningVisibility;
	featured_tools: FeaturedTools;
	workspace_layout: WorkspaceLayout;
	trust_pills: TrustPills;
	provenance_pills: ProvenancePills;
	autonomous_enabled: boolean;
	/**
	 * The theme choice saved to the account (ADR 0045 §2). Optional: an API
	 * from before the preference existed leaves it out, and the browser's copy
	 * then stands.
	 */
	appearance_theme?: AppearanceTheme;
}

export type PreferencesUpdate = Partial<Preferences>;

export interface User {
	deletion_scheduled_at?: string | null;
	id: string;
	email: string;
	display_name?: string | null;
	is_admin: boolean;
	role?: UserRole;
	mfa_enabled: boolean;
	must_change_password: boolean;
	created_at: string;
	last_login_at?: string | null;
	reasoning_visibility?: ReasoningVisibility;
	featured_tools?: FeaturedTools;
	workspace_layout?: WorkspaceLayout;
	trust_pills?: TrustPills;
	provenance_pills?: ProvenancePills;
	autonomous_enabled?: boolean;
}

export interface LoginRequest {
	email: string;
	password: string;
}

export interface LoginResponse {
	access_token: string;
	token_type: 'Bearer';
	expires_in: number;
	refresh_token?: string;
	user: User;
}

export interface TokenResponse {
	access_token: string;
	refresh_token: string;
	token_type: 'Bearer';
	expires_in: number;
}

export interface ChangePasswordRequest {
	current_password: string;
	new_password: string;
}

// ----- MFA -----

export interface MfaSetupResponse {
	secret: string;
	provisioning_uri: string;
	recovery_codes: string[];
}

export interface MfaEnableRequest {
	code: string;
}

export interface MfaDisableRequest {
	password: string;
	code: string;
}

// ----- Account ops -----

export type ExportJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface ExportJob {
	job_id: string;
	status: ExportJobStatus;
	download_url?: string | null;
	/** For a downloadable ZIP, [] confirms all copies succeeded. Older results may be null or absent. */
	missing_files?: string[] | null;
}

export interface DeleteScheduledResponse {
	scheduled_deletion_at: string;
	grace_period_days: number;
}

// ----- Errors -----

export interface ErrorBody {
	/**
	 * FastAPI surfaces three distinct detail shapes:
	 *   1. string         — plain-text error message (most common, e.g. HTTPException with str detail)
	 *   2. object         — LQ.AI structured error { code, message, details? }
	 *   3. array          — Pydantic ValidationError [ { msg, type, loc } ]
	 *
	 * The `errorFor` function in api/client.ts handles all three shapes.
	 */
	detail?:
		| string
		| { code: string; message: string; details?: Record<string, unknown> }
		| Array<{ msg: string; type?: string; loc?: unknown[] }>;
}

// ----- Projects -----

export interface Project {
	id: string;
	name: string;
	slug: string;
	description?: string | null;
	context_md?: string | null;
	owner_id: string;
	privileged: boolean;
	minimum_inference_tier?: 1 | 2 | 3 | 4 | 5 | null;
	attached_skill_names?: string[];
	attached_file_ids?: string[];
	attached_knowledge_base_ids?: string[];
	archived_at?: string | null;
	/**
	 * Wave D.2 Task 2.2 — true for the per-user system-managed try-it
	 * sandbox matter (slug ``__sandbox__``). Sandboxes are excluded from
	 * the default ``GET /projects`` listing; the caller opts in via
	 * ``include_sandbox=true`` / ``only_sandbox=true``.
	 */
	is_sandbox?: boolean;
	/**
	 * Who the matter reaches beyond its members (migration 0074): `personal` and `members` reach
	 * the owner and explicit members only; `org` gives everyone in the deployment read access.
	 * Every project response carries it; optional here for older fixtures.
	 */
	share_scope?: 'personal' | 'members' | 'org';
	/**
	 * What the caller may do in the matter: `read`, `write` (contribute) or `lead` (govern). Every
	 * project response carries it; the web uses it to word a refusal, not to hide controls.
	 */
	caller_access?: 'read' | 'write' | 'lead';
	created_at: string;
	updated_at: string;
}

export interface ProjectCreate {
	name: string;
	slug?: string;
	description?: string;
	context_md?: string;
	privileged?: boolean;
	minimum_inference_tier?: 1 | 2 | 3 | 4 | 5;
}

// ----- Chats / messages -----

export interface Chat {
	id: string;
	title: string;
	owner_id: string;
	project_id?: string | null;
	archived_at?: string | null;
	message_count?: number;
	created_at: string;
	updated_at: string;
	/**
	 * Issue #207 finding 4 — the chat's active "sticky skills" set. Empty (or
	 * absent) means the sticky toggle is off; a new chat never inherits it.
	 * When non-empty, these skills are auto-applied to every turn until cleared.
	 */
	sticky_skills?: string[];
}

export interface ChatCreate {
	title?: string;
	project_id?: string | null;
}

export interface ChatUpdate {
	title?: string;
	archived?: boolean;
}

export interface PaginatedChats {
	items: Chat[];
	next_cursor: string | null;
}

// ----- Chat search (Wave B — /chats/search) -----

export interface ChatSearchHit {
	chat_id: string;
	title: string;
	snippet: string;
	match_source: 'title' | 'message';
	rank: number;
	created_at: string;
	updated_at: string;
}

export interface ChatSearchResponse {
	items: ChatSearchHit[];
	query: string;
}

/**
 * Which verification stage validated this citation. Mirrors
 * `MessageCitation.verification_method` in the backend (M2-A2 / M2-B1 / M2-C1 / M2-D1).
 *
 * - `exact_match` — Stage 1, byte-for-byte (M2-A2).
 * - `tolerant_match` — Stage 2, normalized-whitespace + OCR artefacts (M2-B1).
 * - `paraphrase_judge` — Stage 3, paraphrase judge (M2-C1).
 * - `llm_judge` — reserved for future LLM-based semantic-match stages.
 * - `ensemble_strict` — Stage 4 with strict aggregation: every judge
 *   verified (M2-D1).
 * - `ensemble_majority` — Stage 4 with majority aggregation: simple
 *   majority of judges verified (M2-D1). `partial=true` flags
 *   disagreement (some judges dissented) per the M2-D1 UI spec.
 * - `failed` — every stage rejected; rendered as unverified in the M2-C2 UI.
 */
export type CitationVerificationMethod =
	| 'exact_match'
	| 'tolerant_match'
	| 'paraphrase_judge'
	| 'llm_judge'
	| 'ensemble_strict'
	| 'ensemble_majority'
	| 'failed';

export interface Citation {
	id: string;
	source_file_id: string;
	source_offset_start: number;
	source_offset_end: number;
	source_page?: number | null;
	source_text: string;
	verified: boolean;
	/** Which verification stage validated this citation. Null on legacy rows. */
	verification_method?: CitationVerificationMethod | null;
	/** Stage-reported confidence in [0, 1]. Null on legacy rows. */
	verification_confidence?: number | null;
	/**
	 * M2-C1: true when the paraphrase judge returned `partial` — the source
	 * supports the claim only partially. Drives the M2-C2 UI's "verified
	 * with caveats" rendering. Defaults to `false` server-side.
	 *
	 * M2-D1 reuses the same flag for ensemble disagreement: an
	 * `ensemble_majority` row with `partial=true` indicates at least one
	 * judge dissented (the tooltip surfaces "Models disagreed").
	 */
	partial?: boolean;
	/**
	 * M2-D1: the maximum (weakest) inference tier across the judge
	 * models that ran for ensemble-verified rows. Null for non-ensemble
	 * methods. 1-5 per PRD §1.5.2. Audit-only; the UI does not gate
	 * rendering on this value, but a future Receipts surface may
	 * highlight ensembles that exposed citations to weaker tiers.
	 */
	tier_envelope?: number | null;
	/** ISO-8601 timestamp the citation row was written. */
	created_at?: string;
}

/** External-source provenance row returned by GET /api/v1/chats/{chat_id}/messages/{message_id}/sources (PR6c). */
export interface ToolSource {
	id: string;
	message_id: string;
	source_kind: string;
	label: string;
	subtitle?: string | null;
	url?: string | null;
	external_ref?: string | null;
	provider: string;
	tool: string;
	created_at?: string;
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

/**
 * Discriminator over the kind of row carried in a `messages` table entry.
 * Mirrors the T4 backend `MessageResponse.kind` field. The default rendering
 * path keys off `role` (legacy); the refusal-bubble dispatch in
 * `MessageBubble.svelte` keys off `kind === 'refusal'`. Optional on the
 * canonical Message type because pre-T4 rows + the streaming draft path
 * don't populate it; consumers default to the role-driven path when missing.
 *
 * `run` (ADR 0038 D1) is the assistant reply to a governed run: it is bound to
 * the run's root autonomous session, has no content until the run delivers an
 * answer, and is presented by the run components rather than as a plain bubble.
 */
export type MessageKind = 'user' | 'ai' | 'refusal' | 'system' | 'run';

export interface Message {
	id: string;
	chat_id: string;
	directed_by_user_id?: string | null;
	role: MessageRole;
	content: string;
	/**
	 * Discriminator over the message row variant (per T4). Optional for
	 * back-compat with rows persisted before this column landed and with
	 * client-side optimistic/draft messages; the chat surface treats a
	 * missing `kind` as equivalent to the role-driven path.
	 */
	kind?: MessageKind;
	/**
	 * The root autonomous session this message is bound to (ADR 0038 D1). Set on
	 * `kind: 'run'` messages; null on ordinary turns.
	 */
	autonomous_session_id?: string | null;
	applied_skills?: string[];
	routed_inference_tier?: 1 | 2 | 3 | 4 | 5 | null;
	routed_provider?: string | null;
	routed_model?: string | null;
	/**
	 * Originally-requested model alias or `provider/model` (ADR 0011
	 * follow-on). Differs from `routed_model` when an alias resolved
	 * server-side; null on rows persisted before this column existed.
	 */
	requested_model?: string | null;
	prompt_tokens?: number | null;
	completion_tokens?: number | null;
	cost_estimate?: number | null;
	error_code?: string | null;
	citations?: Citation[];
	created_at: string;
	/**
	 * Refusal-specific surfacings (only populated when `kind === 'refusal'`).
	 * Whether the backend Message schema itself carries these fields or they
	 * come via `inference_routing_log` is a v1.1+ refinement; for M1 they
	 * remain optional on the type. RefusalMessageBubble has safe defaults
	 * when they are absent.
	 */
	refusal_reason?: string;
	requested_tier?: string;
	enforced_tier?: string;
	/**
	 * Wave D.1 T20 follow-on — true when the message's `applied_skills`
	 * contains `'enhance-prompt'` (ADR 0007 denormalization). Derived
	 * server-side by `message_to_response`. The chat surface keys the
	 * ✨ enhanced provenance pill off this field.
	 */
	is_enhanced?: boolean;
}

export interface PaginatedMessages {
	items: Message[];
	next_cursor: string | null;
}

export interface MessageCreate {
	content: string;
	model?: string;
	stream?: boolean;
	skills?: string[];
	skill_inputs?: Record<string, Record<string, unknown>>;
	/**
	 * Wave D.2 Task 3.0 — per-turn skill attachment for slash invocation
	 * and try-it sandboxing. Each entry carries EITHER ``slug`` (saved
	 * skill — built-in or user / team) OR ``inline_body`` (wizard draft).
	 * Runtime XOR validation lives in the backend; we deliberately keep
	 * the TS shape loose so the SkillTryItPane (Task 3.4) can pass either
	 * mode without a discriminated-union dance.
	 */
	attached_skills?: Array<{
		slug?: string;
		inline_body?: string;
		source?: string;
		inputs?: Record<string, unknown>;
	}>;
	/**
	 * Issue #207 finding 4 — opt-in "sticky skills" toggle. `true` makes this
	 * turn's applied skills sticky for the chat (auto-applied to later turns);
	 * `false` clears the set; omitted leaves it unchanged. Off by default.
	 */
	set_sticky?: boolean | null;
	/**
	 * Chat-scoped attached file ids (owner's file UUIDs). The backend
	 * (chats.py `_load_attached_file_contexts`) loads each file's
	 * `Document.normalized_content` and injects it as a system message so
	 * the model can review the full document. Capped at 16 server-side.
	 */
	file_ids?: string[];
}

export interface MessagePostResponse {
	message: Message;
	citations: Citation[];
	routed_inference_tier?: 1 | 2 | 3 | 4 | 5 | null;
	routed_provider?: string | null;
	cost_estimate?: number | null;
	applied_skills?: string[];
	skipped_matter_skills?: string[];
	applied_file_ids?: string[];
}

// ----- SSE message-stream events -----

export interface MessageStartFrame {
	type: 'start';
	lq_ai_message_id: string;
	chat_id: string;
	skipped_matter_skills?: string[];
}

export interface MessageDeltaFrame {
	type: 'delta';
	delta: string;
	lq_ai_message_id: string;
	routed_inference_tier?: 1 | 2 | 3 | 4 | 5 | null;
	applied_skills?: string[];
}

export interface MessageCompleteFrame {
	type: 'complete';
	lq_ai_message_id: string;
	message: Message;
	citations?: Citation[];
	applied_skills?: string[];
	skipped_matter_skills?: string[];
	applied_file_ids?: string[];
	routed_inference_tier?: 1 | 2 | 3 | 4 | 5 | null;
	routed_provider?: string | null;
}

export interface MessageErrorFrame {
	type: 'error';
	error: {
		code: string;
		message: string;
		details?: Record<string, unknown>;
	};
}

export interface ToolConfirmationRequiredFrame {
	type: 'tool_confirmation_required';
	lq_ai_message_id: string;
	pending_call_id: string;
	provider: string;
	tool: string;
	function_name: string;
	args_summary: string;
	tier: number | null;
	destructive: boolean;
}

export interface McpAuthorizationRequiredFrame {
	type: 'mcp_authorization_required';
	lq_ai_message_id: string;
	server: string;
	authorize_url: string;
}

export type MessageStreamEvent =
	| MessageStartFrame
	| MessageDeltaFrame
	| MessageCompleteFrame
	| MessageErrorFrame
	| ToolConfirmationRequiredFrame
	| McpAuthorizationRequiredFrame;

// ----- Skills -----

export interface SkillInputDef {
	name: string;
	/**
	 * Free-form per the corpus (mirrors `SkillInputDef.type` in
	 * `api/app/skills/schema.py`): `text`, `document`, `enum`, `boolean`,
	 * `integer`, `structured`, `file`. The form renders a text field for
	 * anything it does not special-case.
	 */
	type?: string | null;
	required?: boolean;
	description?: string | null;
	enum?: string[] | null;
	/** The authoring guide's spelling of an enum's options; passed through by the api. */
	values?: string[] | null;
	default?: unknown;
}

export interface SkillSummary {
	name: string;
	version: string;
	scope: 'builtin' | 'user' | 'team';
	title: string;
	/**
	 * Attribution source on the wire (`api/app/skills/schema.py`):
	 * "built-in", "community", "user" or "team". Optional here because older
	 * fixtures omit it.
	 */
	source?: string;
	/** `lq_ai.author` from the frontmatter (DE-316); null when omitted. */
	author?: string | null;
	description?: string;
	tags?: string[];
	jurisdiction?: string;
	minimum_inference_tier?: 1 | 2 | 3 | 4 | 5;
	output_format?: string;
	/**
	 * Wave D.2 — leading-slash chat invocation alias for user / team skills
	 * (``^/[a-z0-9-]{1,32}$``). Null on built-ins (the surface lives only
	 * on the DB-backed mutable rows).
	 */
	slash_alias?: string | null;
	/**
	 * Wave D.2 — slug of the skill this row was forked from (built-in or
	 * user / team), set when the Skill Creator's "fork from existing" path
	 * spawned the row. Null for from-scratch creates.
	 */
	forked_from?: string | null;
	/**
	 * C5 (PR6d) — tool integrations declared in the skill's frontmatter.
	 * Null/absent = skill makes no tool declarations.
	 */
	tool_usage?: string[] | null;
}

export interface SkillReferenceFile {
	path: string;
	content: string;
}

export interface SkillReferencePage extends SkillReferenceFile {
	size_bytes: number;
	offset_bytes: number;
	end_offset_bytes: number;
	returned_bytes: number;
	has_more: boolean;
	next_offset_bytes: number | null;
	sha256: string;
}

export interface SkillResourceFile {
	path: string;
	size_bytes: number;
}

export interface Skill extends SkillSummary {
	/**
	 * Wave D.2 — underlying ``user_skills.id`` row UUID for user/team scope;
	 * ``null`` for built-in (filesystem-canonical) skills which have no DB
	 * row. The skill detail page's Versions tab consumes this to call the
	 * audit-history endpoint without a second round-trip to resolve
	 * slug → id. Mirrors the ``id`` field on the backend ``Skill`` schema.
	 */
	id?: string | null;
	content_yaml: string;
	content_md: string;
	reference_files?: SkillReferenceFile[];
	example_files?: SkillReferenceFile[];
	script_files?: SkillReferenceFile[];
	/** Available on-demand references; file contents are fetched only for human inspection. */
	on_demand_files?: SkillResourceFile[];
	reference_read_enabled?: boolean;
	/** Present on the human-facing /contents response, never model-facing metadata. */
	on_demand_contents?: SkillReferencePage[];
	/**
	 * Declared inputs driving the composer's input form: required first,
	 * then optional. Not part of the `GET /skills/{name}` payload — the chat
	 * panel fills it from `GET /skills/{name}/inputs` when a skill is attached.
	 */
	inputs?: SkillInputDef[];
	/**
	 * C5 (PR6d) — tools declared in tool_usage that are not configured in
	 * this deployment. Empty array = all declared tools available; null/absent
	 * = availability undeterminable (e.g. gateway did not report).
	 */
	unavailable_tool_usage?: string[] | null;
}

/** Response shape for GET /api/v1/skills/{name}/inputs. Resolves user > team > built-in. */
export interface SkillInputs {
	name: string;
	required: SkillInputDef[];
	optional: SkillInputDef[];
}

// ----- Files -----

export type IngestionStatus = 'pending' | 'processing' | 'ready' | 'failed';

/**
 * Knowledge base record. Mirrors ``KnowledgeBase`` in
 * ``docs/api/backend-openapi.yaml`` §components.schemas. ``ingestion_status``
 * is a frontend-side derived/optional convenience — the backend KB row itself
 * does not carry a single status (the constituent files do, per IngestionStatus)
 * but C5/C7 surfaces a roll-up via the GET response in some builds; treat as
 * optional and fall back to ``file_count > 0 ? 'ready' : 'pending'`` when
 * absent.
 */
export interface KnowledgeBase {
	id: string;
	name: string;
	description?: string | null;
	owner_id: string;
	project_id?: string | null;
	hybrid_alpha: number;
	file_count: number;
	chunk_count: number;
	ingestion_status?: IngestionStatus;
	/**
	 * The active matters this base is attached to that the caller can read
	 * (interface-redesign A2). Absent until the A2 api change is deployed; a
	 * matter the caller cannot read is left out, so an empty list does not
	 * prove the base is in no matter.
	 */
	used_in?: KnowledgeBaseMatterRef[];
	/**
	 * When retrieval last searched this base, to the minute (A2). Absent
	 * until A2 is deployed; null when no use has been recorded since then.
	 */
	last_used_at?: string | null;
	archived_at?: string | null;
	created_at: string;
	updated_at: string;
}

/** One matter a knowledge base is attached to ("Used in", A2). */
export interface KnowledgeBaseMatterRef {
	id: string;
	name: string;
}

export interface KnowledgeBaseCreate {
	name: string;
	description?: string | null;
	project_id?: string | null;
	hybrid_alpha?: number;
}

export interface FileMeta {
	id: string;
	owner_id: string;
	project_id?: string | null;
	filename: string;
	mime_type: string;
	size_bytes: number;
	hash_sha256?: string;
	ingestion_status?: IngestionStatus;
	ingestion_error?: string | null;
	page_count?: number | null;
	character_count?: number | null;
	/**
	 * M3-A6 Phase 6: parsed-content Document UUID, distinct from `id`
	 * (the File UUID). Null until the C5 parse pipeline writes the
	 * documents row; the Easy Playbook wizard polls GET /files/{id}
	 * until this surfaces, then passes it to POST /playbooks/easy.
	 */
	document_id?: string | null;
	created_at: string;
}

/**
 * One row of `GET /knowledge-bases/{kb_id}/files`. Mirrors `FileMeta`
 * (the canonical `File` shape) plus `attached_at` from the join row.
 * Drives the Knowledge surface's detail-page document list (Wave C of
 * the M1 frontend redesign).
 */
export interface KnowledgeBaseFile {
	id: string;
	owner_id: string;
	project_id?: string | null;
	filename: string;
	mime_type: string;
	size_bytes: number;
	hash_sha256: string;
	ingestion_status: IngestionStatus;
	ingestion_error?: string | null;
	/**
	 * M3-0.3 / DE-276: document-level ingest status. `ok` is the steady
	 * state once chunks are embedded; `embed_failed` and `partial` flag
	 * silent-degrade failures the file-level `ingestion_status` cannot
	 * detect. `null` for files that haven't yet produced a documents row
	 * (parse pending / parse failed before document creation — in those
	 * cases `ingestion_status` already tells the operator).
	 */
	ingest_status?: 'ok' | 'embed_failed' | 'partial' | 'parse_failed' | null;
	ingest_failure_reason?: string | null;
	page_count?: number | null;
	character_count?: number | null;
	/**
	 * M3-A4: the parsed-content Document UUID, distinct from `id` (the File
	 * UUID). Null until the C5 parse pipeline produces a documents row.
	 * Surfaces here so playbook-execute callers can pass the right id without
	 * a second fetch.
	 */
	document_id?: string | null;
	created_at: string;
	attached_at: string;
}

// ----- Saved prompts (D7 / DE-013) -----

/**
 * Per-user saved prompt fragment. Lighter than a skill (no folder, no
 * frontmatter, no semver) — the in-chat reuse case for "the way I always
 * ask for an executive summary." Mirrors the ``SavedPrompt`` schema in
 * ``docs/api/backend-openapi.yaml``.
 */
export interface SavedPrompt {
	id: string;
	user_id: string;
	name: string;
	prompt_text: string;
	tags: string[];
	created_at: string;
	updated_at: string;
}

export interface SavedPromptCreate {
	name: string;
	prompt_text: string;
	tags?: string[];
}

export interface SavedPromptUpdate {
	name?: string;
	prompt_text?: string;
	tags?: string[];
}

// ----- User skills (D8 / ADR 0012) -----

/**
 * A DB-backed user- or team-scope skill. Shadows filesystem-canonical
 * built-ins (per ADR 0004) at slug collision when resolved for the
 * owning user's chats (user shadow) or for any team member's chats
 * (team shadow). The D8.1b resolver picks user > team > built-in.
 * Mirrors the ``UserSkill`` schema in ``docs/api/backend-openapi.yaml``.
 *
 * Exactly one of ``owner_user_id`` / ``owner_team_id`` is set (DB
 * CHECK ``ck_user_skills_scope_owner_consistency``); the other is
 * null.
 */
export interface UserSkill {
	id: string;
	scope: 'user' | 'team';
	owner_user_id: string | null;
	owner_team_id: string | null;
	slug: string;
	display_name: string;
	description: string;
	version: string;
	tags: string[];
	frontmatter_extra: Record<string, unknown>;
	body: string;
	/**
	 * Wave D.2 — leading-slash chat invocation alias
	 * (``^/[a-z0-9-]{1,32}$``). Null when unset.
	 */
	slash_alias: string | null;
	/**
	 * Wave D.2 — slug of the skill this row was forked from (built-in or
	 * user / team), set when the Skill Creator's "fork from existing" path
	 * spawned the row. Null for from-scratch creates.
	 */
	forked_from: string | null;
	/** Original community installation record; read-only even after edits. */
	installation_provenance?: Record<string, unknown> | null;
	archived_at: string | null;
	created_at: string;
	updated_at: string;
}

export interface UserSkillCreate {
	slug: string;
	display_name: string;
	description: string;
	body: string;
	version?: string;
	tags?: string[];
	frontmatter_extra?: Record<string, unknown>;
	/** D8.1b — defaults to 'user' on the server when omitted. */
	scope?: 'user' | 'team';
	/** Required when scope='team'; must be null/omitted when scope='user'. */
	owner_team_id?: string | null;
	/**
	 * Wave D.2 — leading-slash invocation alias; backend validates
	 * ``^/[a-z0-9-]{1,32}$``. Null/undefined means "no alias".
	 */
	slash_alias?: string | null;
	/**
	 * Wave D.2 — documentary slug of the source skill when this row was
	 * forked (built-in or user / team). Write-once at create time.
	 */
	forked_from?: string | null;
	/**
	 * Wave D.2 — capture-flow metadata: source AI message id when the
	 * skill was distilled from a chat message. Documentary; not persisted
	 * as a column — rides the create-time audit-log row.
	 */
	source_message_id?: string | null;
}

export interface UserSkillUpdate {
	display_name?: string;
	description?: string;
	body?: string;
	version?: string;
	tags?: string[];
	frontmatter_extra?: Record<string, unknown>;
}

// ----- Enhance Prompt (T6) -----

export interface EnhancePromptAttachedSkill {
	name: string;
	description?: string | null;
}

export interface EnhancePromptAttachedFile {
	file_id?: string | null;
	filename: string;
	mime_type?: string | null;
	description?: string | null;
}

export interface EnhancePromptRequest {
	raw_input: string;
	chat_id?: string | null;
	attached_skills?: EnhancePromptAttachedSkill[];
	attached_files?: EnhancePromptAttachedFile[];
	jurisdiction?: string | null;
	model?: string | null;
}

export interface EnhancePromptResponse {
	interaction_id: string;
	expansion_applied: boolean;
	expanded_prompt: string;
	reasoning: string[];
	skip_reason?: string | null;
	preview_to_user?: string;
	routed_inference_tier?: 1 | 2 | 3 | 4 | 5 | null;
	routed_provider?: string | null;
	routed_model?: string | null;
}

export interface EnhancePromptOutcomeUpdate {
	used?: boolean;
	edited_before_use?: boolean;
}

// ----- Admin usage -----

export type UsageGroupBy = 'user' | 'provider' | 'model' | 'tier' | 'day';

export interface UsageRow {
	group_key: string;
	request_count: number;
	tokens_in_sum: number;
	tokens_out_sum: number;
	cost_estimate_sum: number;
}

export interface UsageResponse {
	rows: UsageRow[];
	group_by: UsageGroupBy;
	total_request_count: number;
	total_tokens_in: number;
	total_tokens_out: number;
	total_cost_estimate: number;
}

export interface UsageQuery {
	group_by?: UsageGroupBy;
	date_from?: string;
	date_to?: string;
	user_id?: string;
	provider?: string;
	tier?: number;
}

// ----- Admin users -----

export interface AdminUserCreateRequest {
	email: string;
	display_name?: string | null;
	role?: UserRole | 'auditor';
}

export interface AdminUserCreatedResponse {
	user_id: string;
	email: string;
	display_name: string | null;
	role: UserRole | 'auditor';
	is_admin: boolean;
	must_change_password: boolean;
	initial_password: string;
}

export interface AdminPasswordResetResponse {
	user_id: string;
	email: string;
	initial_password: string;
	sessions_revoked: number;
}

export interface AdminUserRow {
	id: string;
	email: string;
	display_name?: string | null;
	role: UserRole;
	is_admin: boolean;
	mfa_enabled: boolean;
	must_change_password: boolean;
	created_at: string;
	last_login_at?: string | null;
	deletion_scheduled_at?: string | null;
}

export interface AdminUserListResponse {
	users: AdminUserRow[];
	total_count: number;
	limit: number;
	offset: number;
}

export interface AdminUserListQuery {
	role?: UserRole;
	email_q?: string;
	limit?: number;
	offset?: number;
}

// ----- Teams (D8.1a + D8.1c caller_role) -----

/**
 * Compact team shape returned by the listing endpoints. ``caller_role``
 * (D8.1c) is populated for user-facing ``GET /api/v1/teams`` responses
 * and null for operator-admin views where the admin isn't a member.
 */
export interface TeamSummary {
	id: string;
	slug: string;
	name: string;
	description: string | null;
	created_by_user_id: string;
	member_count: number;
	caller_role: 'admin' | 'member' | null;
	created_at: string;
	updated_at: string;
}

export interface TeamMember {
	user_id: string;
	email: string;
	display_name: string | null;
	role: 'admin' | 'member';
	added_by_user_id: string;
	created_at: string;
}

export interface Team extends TeamSummary {
	members: TeamMember[];
}

// ----- Skill autocomplete (Wave D.2 Task 2.5) -----

/**
 * One row in the ``GET /skills/autocomplete`` response. Lightweight by
 * design — the autocomplete dropdown needs slug + slash badge + a short
 * label, not the full skill body. ``slash_alias`` is null on built-ins
 * (slash invocation lives only on DB-backed user / team rows).
 */
export interface SkillAutocompleteItem {
	slug: string;
	slash_alias: string | null;
	title: string;
	description: string | null;
	scope: 'user' | 'team' | 'builtin';
	icon: string | null;
}

export interface SkillAutocompleteResponse {
	results: SkillAutocompleteItem[];
}

// ----- User-skill version history (Wave D.2 Task 2.6) -----

/**
 * One audit-log row projected onto the version-history view. The
 * ``details`` blob is the raw ``audit_log.details`` JSON column;
 * ``version`` is surfaced as a top-level convenience because every
 * create / update row carries it (extracted from
 * ``details.version`` / ``details.version_after``).
 */
export interface UserSkillVersion {
	timestamp: string;
	actor_user_id: string | null;
	actor_email: string | null;
	action: string;
	version: string | null;
	details: Record<string, unknown> | null;
}

export interface UserSkillVersionsResponse {
	items: UserSkillVersion[];
}

// ----- Playbooks (M3-A1/A2/A3/A4) -----

export type PositionSeverity = 'critical' | 'high' | 'medium' | 'low';

export type PlaybookExecutionStatus = 'pending' | 'running' | 'completed' | 'error';

export type PlaybookPositionVerdict =
	| 'matches_standard'
	| 'matches_fallback'
	| 'deviates'
	| 'missing';

export interface FallbackTier {
	rank: number;
	description: string;
	language: string;
}

export interface Position {
	id: string;
	issue: string;
	description: string;
	standard_language: string;
	fallback_tiers: FallbackTier[];
	redline_strategy: string;
	severity_if_missing: PositionSeverity;
	detection_keywords: string[];
	detection_examples: string[];
	position_order: number;
}

export interface Playbook {
	id: string;
	name: string;
	contract_type: string;
	description: string;
	version: string;
	created_by: string | null;
	created_at: string;
	updated_at: string;
	positions: Position[];
}

export interface PlaybookPositionRedline {
	old_text: string;
	new_text: string;
	justification: string;
}

export interface PlaybookPositionResult {
	position_id: string;
	issue: string;
	severity_if_missing: PositionSeverity;
	verdict: PlaybookPositionVerdict;
	confidence: number;
	matched_fallback_rank: number | null;
	cited_chunk_ids: string[];
	matched_text: string;
	redline: PlaybookPositionRedline | null;
	justification: string;
}

export interface PlaybookExecutionSummary {
	matches_standard: number;
	matches_fallback: number;
	deviates: number;
	missing: number;
}

export interface PlaybookExecutionResults {
	schema_version: string;
	positions: PlaybookPositionResult[];
	summary: PlaybookExecutionSummary;
}

export interface PlaybookExecution {
	id: string;
	playbook_id: string;
	target_document_id: string;
	user_id: string | null;
	project_id: string | null;
	status: PlaybookExecutionStatus;
	results: PlaybookExecutionResults | null;
	error: string | null;
	created_at: string;
	completed_at: string | null;
}

export interface PlaybookExecutionCreate {
	target_document_id: string;
	project_id?: string | null;
}

// ----- Playbook CRUD + Easy Playbook (M3-A6) -----

/**
 * Request shape for one position when creating or updating a playbook
 * (M3-A6). Identical to `Position` minus the server-assigned `id`.
 * Mirrors `PositionCreate` in `docs/api/backend-openapi.yaml`.
 */
export interface PositionCreate {
	issue: string;
	description?: string;
	standard_language: string;
	fallback_tiers?: FallbackTier[];
	redline_strategy?: string;
	severity_if_missing: PositionSeverity;
	detection_keywords?: string[];
	detection_examples?: string[];
	position_order?: number;
}

/**
 * Request shape for `POST /api/v1/playbooks` (M3-A6). The server sets
 * `created_by` to the caller unconditionally — there is no path to mint
 * a built-in via the HTTP surface.
 */
export interface PlaybookCreate {
	name: string;
	contract_type: string;
	description?: string;
	version?: string;
	positions?: PositionCreate[];
}

/**
 * Request shape for `PATCH /api/v1/playbooks/{id}` (M3-A6). All fields
 * optional; missing = "leave alone". If `positions` is supplied, the
 * server **atomically replaces** the entire list. To leave positions
 * alone, omit; to clear, send `[]`.
 */
export interface PlaybookUpdate {
	name?: string;
	contract_type?: string;
	description?: string;
	version?: string;
	positions?: PositionCreate[] | null;
}

export type EasyPlaybookGenerationStatus = 'pending' | 'running' | 'completed' | 'error';

/**
 * Request shape for `POST /api/v1/playbooks/easy` (M3-A6). The
 * document corpus the wizard's Step 1 collected, plus the contract
 * family and an optional caller-supplied playbook name.
 */
export interface EasyPlaybookGenerationCreate {
	document_ids: string[];
	contract_type: string;
	name?: string | null;
	persist_documents_after_generation?: boolean;
}

/**
 * One row from `easy_playbook_generations`. Returned by `POST
 * /api/v1/playbooks/easy` (at `status='pending'`) and by `GET
 * /api/v1/playbooks/easy/{id}` (the wizard's poll target).
 * `draft_playbook` is populated only on `status='completed'` and
 * carries the assembled `PlaybookCreate` shape for the inline editor.
 */
export interface EasyPlaybookGeneration {
	id: string;
	user_id: string | null;
	contract_type: string;
	status: EasyPlaybookGenerationStatus;
	document_ids: string[];
	draft_playbook: PlaybookCreate | null;
	error_message?: string | null;
	created_at: string;
}

// ----- Tabular / Multi-Document Review (M3-C2 / M3-C3) -----

/**
 * Lifecycle states for a `TabularExecution`. Matches the backend
 * `Literal["pending","running","completed","failed","cancelled"]`
 * (migration 0036's CHECK constraint on `tabular_executions.status`).
 * Note: this enum carries a `cancelled` state that the M3-A4 playbook
 * execution surface does NOT have — tabular runs can be hours long, so
 * cancellation matters.
 */
export type TabularExecutionStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

/**
 * Per-cell confidence from the Citation Engine cascade. `failed` is
 * the Decision C-10 state for cells where extraction itself errored —
 * distinct from the Citation Engine's red `unverified` state on a
 * non-tabular surface.
 */
export type TabularCellConfidence = 'high' | 'medium' | 'low' | 'failed';

/**
 * One column in a tabular execution's column spec. Mirrors the
 * backend `ColumnSpec` Pydantic shape (and the skill-side
 * `lq_ai.columns` frontmatter entry from M3-C1).
 *
 * - `ensemble_verification` overrides the skill-level field (M2-D1
 *   ensemble cascade).
 * - `minimum_inference_tier` (1-5) overrides the skill-level tier
 *   floor — high-stakes columns can demand Tier 4+ while routine
 *   columns route Tier 1.
 */
export interface TabularColumnSpec {
	name: string;
	query: string;
	ensemble_verification?: boolean | null;
	minimum_inference_tier?: number | null;
}

/**
 * Lightweight citation projection used inside `TabularCellResult`.
 * Distinct from the existing `Citation` interface above — the
 * Includes source passages and chunk-local offsets for the cell dialog.
 */
export interface TabularCitation {
	citation_id: string;
	document_id: string;
	chunk_id?: string | null;
	confidence: TabularCellConfidence;
	source_file_id?: string | null;
	source_page?: number | null;
	source_text?: string | null;
	source_offset_start?: number | null;
	source_offset_end?: number | null;
	verification_method?: string | null;
	verification_confidence?: number | null;
}

/**
 * One cell in the grid. Failed extraction renders as `confidence:
 * 'failed'` + `error` populated (Decision C-10). Successful
 * extractions carry the extracted `value` plus the citation list the
 * Citation Engine grounded it against.
 *
 * Decimal-typed fields (`cost_usd`) come over the wire as JSON
 * strings because the backend uses `Decimal` for monetary precision.
 */
export interface TabularCellResult {
	value: string | null;
	citations: TabularCitation[];
	confidence: TabularCellConfidence;
	tier_used?: number | null;
	cost_usd?: string | null;
	error?: string | null;
}

/**
 * One row in the tabular grid — all cells for a single document.
 * Rows are returned in the order of the execution's `document_ids`
 * array (NOT sorted by document name), so the grid matches the
 * operator's selection order.
 */
export interface TabularRow {
	document_id: string;
	document_name: string;
	cells: Record<string, TabularCellResult>;
}

/**
 * Aggregated grid shape persisted in `tabular_executions.results`
 * once status is `completed`.
 */
export interface TabularResults {
	rows: TabularRow[];
	/** Absent on older results; defaults to false. Estimated backstop only. */
	ensemble_halted_at_ceiling?: boolean;
	/** Absent on older results; defaults to zero. */
	ensemble_halted_cells?: number;
}

/**
 * Full execution row returned by every `/api/v1/tabular/executions`
 * endpoint. The `results` payload is only populated once status is
 * terminal (`completed`); pending / running rows return `null`.
 *
 * Note `error_text` not `error` — matches the migration 0036 column
 * name + the backend Pydantic field, sidestepping a collision with
 * the bare `error` field on `PlaybookExecution`.
 */
export interface TabularExecution {
	id: string;
	user_id: string | null;
	parent_execution_id: string | null;
	skill_name: string | null;
	status: TabularExecutionStatus;
	document_ids: string[];
	/**
	 * Filenames in the same order as `document_ids` — joined from
	 * `documents → files.filename` at response build time. Lets the
	 * grid render human-readable headers from execution creation,
	 * before any row is populated by the worker. Missing entries
	 * (file soft-deleted between create and fetch) surface as the
	 * empty string.
	 */
	document_names: string[];
	columns: TabularColumnSpec[];
	results: TabularResults | null;
	cost_estimate_usd: string | null;
	cost_actual_usd: string | null;
	error_text: string | null;
	created_at: string;
	started_at: string | null;
	completed_at: string | null;
	/**
	 * Bulk operations run over this execution, recent-first (DE-304 /
	 * ADR 0040). Optional so responses predating the field parse
	 * unchanged.
	 */
	bulk_ops?: TabularBulkOp[];
}

/**
 * Compact list-shape returned by `GET /api/v1/tabular/executions`.
 * Drops the (potentially large) `results` payload — operators fetch
 * the full execution row only when they open one.
 */
export interface TabularExecutionSummary {
	id: string;
	user_id: string | null;
	parent_execution_id: string | null;
	skill_name: string | null;
	status: TabularExecutionStatus;
	document_count: number;
	column_count: number;
	cost_estimate_usd: string | null;
	cost_actual_usd: string | null;
	created_at: string;
	completed_at: string | null;
}

/**
 * Request body for `POST /api/v1/tabular/execute`. Either
 * `skill_name` (resolved at execution start to snapshot the skill's
 * `lq_ai.columns`) OR `columns` (ad-hoc spec) is required.
 *
 * `confirmed_cost_usd` is the echo of the
 * `POST /api/v1/tabular/preview-cost` response value; persisting it
 * gives an audit trail of the operator confirming a specific cost
 * ceiling before kickoff.
 */
export interface TabularExecutionCreate {
	document_ids: string[];
	skill_name?: string | null;
	columns?: TabularColumnSpec[] | null;
	confirmed_cost_usd?: string | null;
}

/**
 * Request body for `POST /api/v1/tabular/preview-cost`. Same shape
 * as `TabularExecutionCreate` minus the `confirmed_cost_usd` echo —
 * preview is the operation that produces the cost; confirmation
 * echoes it back on the subsequent execute call.
 */
export interface TabularPreviewCostRequest {
	document_ids: string[];
	skill_name?: string | null;
	columns?: TabularColumnSpec[] | null;
}

/**
 * Response from `POST /api/v1/tabular/preview-cost`. The UI uses
 * `estimated_cost_usd` to decide whether to render the
 * confirmation-checkbox gate (Decision C-5: gate above $1.00, no
 * friction below).
 */
export interface TabularPreviewCostResponse {
	cells_count: number;
	estimated_tokens: number;
	estimated_cost_usd: string;
	per_tier_breakdown: Record<string, number>;
}

// ----- Tabular bulk operations (DE-304 / ADR 0040) -----

/**
 * The two v1 bulk operations over a completed execution:
 * `redline_rows` (one redline-style review memo per grid row,
 * combined into a redline report) and `summarize_column` (one memo
 * synthesizing a chosen column across all rows).
 */
export type TabularBulkOpKind = 'redline_rows' | 'summarize_column';

/**
 * Lifecycle of a bulk op. `completed` includes batches with per-item
 * failures (ADR 0040 D4) — failed items live inside `results.items`
 * and MUST render as failures; `failed` is whole-batch crashes only
 * (`error_text` populated).
 */
export type TabularBulkOpStatus = 'pending' | 'running' | 'completed' | 'failed';

/**
 * One item of a bulk op's results. `document_id`/`document_name` are
 * null on the summarize-column memo (it spans the whole grid).
 * Decimal-typed `cost_usd` comes over the wire as a JSON string.
 */
export interface TabularBulkOpItem {
	document_id: string | null;
	document_name: string | null;
	status: 'completed' | 'failed';
	output_text: string | null;
	error: string | null;
	cost_usd: string | null;
	finish_reason?: string | null;
	source_rows?: {
		document_name: string;
		value: string | null;
		status: 'available' | 'missing';
	}[];
}

export interface TabularBulkOpResults {
	schema_version: string;
	items: TabularBulkOpItem[];
	summary: {
		total_items: number;
		failed_items: number;
	};
}

/**
 * One row from `tabular_bulk_ops`, embedded in
 * `TabularExecution.bulk_ops` (the detail endpoint the page already
 * polls is the read-side — ADR 0040 D2).
 */
export interface TabularBulkOp {
	id: string;
	execution_id: string | null;
	source_execution_id: string;
	provenance: Record<string, unknown>;
	user_id: string | null;
	kind: TabularBulkOpKind;
	status: TabularBulkOpStatus;
	params: Record<string, string | null>;
	results: TabularBulkOpResults | null;
	confirmed_cost_usd: string | null;
	cost_actual_usd: string | null;
	error_text: string | null;
	created_at: string;
	started_at: string | null;
	completed_at: string | null;
}

/**
 * Request body for
 * `POST /api/v1/tabular/executions/{id}/bulk-ops/preview-cost`.
 * `column_name` is required for `summarize_column`.
 */
export interface TabularBulkOpPreviewRequest {
	kind: TabularBulkOpKind;
	column_name: string;
	skill_name: string;
	skill_inputs?: Record<string, unknown>;
}

export interface TabularBulkOpPreviewResponse {
	skill_name: string;
	skill_version: string;
	skill_content_hash: string;
	kind: TabularBulkOpKind;
	calls_count: number;
	per_call_cost_usd: string;
	estimated_cost_usd: string;
}

/**
 * Request body for `POST /api/v1/tabular/executions/{id}/bulk-ops`.
 * `confirmed_cost_usd` echoes the preview value (audit trail; the
 * $1.00 confirmation gate is UI-side, per Decision C-5).
 */
export interface TabularBulkOpCreateRequest {
	kind: TabularBulkOpKind;
	column_name: string;
	skill_name: string;
	skill_inputs?: Record<string, unknown>;
	skill_content_hash: string;
	confirmed_cost_usd?: string | null;
}

// ----- Citation Ledger (P1-A3 / P1-C1) -----

export interface LedgerPassage {
	text: string;
	offset_start: number;
	offset_end: number;
	page?: number | null;
}
export interface LedgerSource {
	kind: string; // kb_document | caselaw | mcp | ...
	source_file_id?: string;
	opinion_id?: number;
	cluster_id?: number;
	label?: string | null;
	subtitle?: string | null;
	url?: string | null;
	external_ref?: string | null;
	tool?: string | null;
	passages?: LedgerPassage[];
}
export interface LedgerCitingRef {
	cluster_id?: number | null;
	opinion_id?: number | null;
	case_name?: string | null;
	court?: string | null;
	date_filed?: string | null;
}
export interface LedgerTreatment {
	cited_by_count: number;
	as_of: string;
	derived_method: string;
	citing: LedgerCitingRef[];
}
export interface LedgerEntry {
	id: string;
	message_id: string;
	source_kind: string;
	verification_status: string;
	confidence: number | null;
	provider: string | null;
	retrieved_at: string | null;
	treatment_id: string | null;
	treatment?: LedgerTreatment | null;
	created_at: string;
	source: LedgerSource;
}
export type GateStatus = 'fiduciary_grade' | 'supported_only' | 'flagged';
export interface LedgerGate {
	message_id: string;
	gate_status: GateStatus;
	pass_count: number;
	supported_count: number;
	fail_count: number;
	total_assertions: number;
	confidence: number | null;
	created_at: string;
}
export interface ChatLedger {
	chat_id: string;
	entries: LedgerEntry[];
	gates: LedgerGate[];
}
