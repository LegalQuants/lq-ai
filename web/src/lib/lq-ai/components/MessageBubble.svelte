<script lang="ts">
	import { IconNotes } from '@tabler/icons-svelte';
	/**
	 * Single message bubble.
	 *
	 * - Assistant content renders as Markdown (M1: client-side via `marked`,
	 *   sanitised with `DOMPurify`; both already deps of the OpenWebUI fork).
	 * - Applied-skills chips on assistant messages.
	 * - Tier badge on assistant messages.
	 * - error_code surfaces as a red-line banner (per Task C8 spec).
	 * - Citations: when the array is non-empty, render a count summary;
	 *   when empty, render nothing (the citation engine lands in a future
	 *   release — until then we don't telegraph a roadmap to users).
	 * - Wave D.1 T15: when `message.kind === 'refusal'` the bubble dispatches
	 *   to `RefusalMessageBubble` and forwards the rerun / override /
	 *   explainer callbacks; the default rendering below is skipped.
	 * - ADR 0038 D1: when `message.kind === 'run'` the governed run's panel
	 *   (plan, approval, task progress, receipts) is rendered above, and the
	 *   assistant treatment below (badges, skill chips, citations, ledger) renders
	 *   the delivered answer once the message has content. Its Markdown is rendered
	 *   more strictly than an ordinary reply: raw HTML is shown as text and no image
	 *   is loaded (`run/answer.ts`). Until there is content only the panel is shown:
	 *   no empty bubble, no capture affordance, no citation, source or ledger lookups.
	 */
	import DOMPurify from 'dompurify';
	import { marked } from 'marked';

	import { captureAffordanceInline } from '$lib/lq-ai/preferences/capture-affordance';
	import { citationsApi, sourcesApi, ledgerApi, LQAIApiError } from '$lib/lq-ai/api';
	import { decorateCitationsInline } from '$lib/lq-ai/citations/decorate-inline';
	import { gateBadge } from '$lib/lq-ai/citations/ledger-state';

	import type { OrchestrationChatRun } from '../api/orchestration';
	import { runAnswerHtml } from '../run/answer';
	import type { Citation, Message, ToolSource, ChatLedger, LedgerGate } from '../types';
	import AppliedSkillsChip from './AppliedSkillsChip.svelte';
	import CaptureSkillModal from './CaptureSkillModal.svelte';
	import EnhancedDiffModal from './EnhancedDiffModal.svelte';
	import M2Citations from './M2Citations.svelte';
	import MessageOverflowMenu from './MessageOverflowMenu.svelte';
	import ProvenancePill from './ProvenancePill.svelte';
	import RefusalMessageBubble from './RefusalMessageBubble.svelte';
	import TierBadge from './TierBadge.svelte';
	import TierDetailsPanel from './TierDetailsPanel.svelte';
	import ToolGatePrompt from './ToolGatePrompt.svelte';
	import ToolSourcesPanel, { sourcesPillLabel } from './ToolSourcesPanel.svelte';
	import CitationLedgerPanel from './CitationLedgerPanel.svelte';
	import RunMessage from './run/RunMessage.svelte';
	import TrustPill from './TrustPill.svelte';
	import LqStack from './shared/LqStack.svelte';
	import type { PendingGate } from '../chat/toolGate';

	export let message: Message;
	export let isStreaming: boolean = false;
	export let onAppliedSkillClicked: ((name: string) => void) | undefined = undefined;

	// Wave D.1 T20 follow-on — the original prompt the operator typed
	// before clicking "Use enhanced" on the EnhancePromptExpansion panel.
	// Session scope (in-memory, not persisted server-side); undefined when
	// this is a historical message from a prior session. The ✨ pill is
	// still rendered when `message.is_enhanced` is true even if the
	// original is missing — the modal then shows a "not preserved"
	// fallback so the operator gets the right transparency signal.
	export let originalEnhancedPrompt: string | undefined = undefined;

	// Wave D.1 T15 — refusal-bubble plumbing. Defaults are no-ops so the
	// chat surface keeps working when the parent doesn't wire these (e.g.
	// historical chats with no refusal rows). ChatPanel owns the modal +
	// re-run state; this component only forwards the per-message callback.
	export let currentUserRole: 'admin' | 'member' | 'viewer' = 'member';
	export let onRefusalRerun: (msg: Message) => void = () => {};
	export let onRefusalOverrideRequested: (msg: Message) => void = () => {};
	export let onRefusalExplainerRequested: (msg: Message) => void = () => {};

	// PR6b — governed tool-loop gate. Non-null only on the assistant message
	// whose turn paused on a confirmation/connect frame; the card renders below
	// the assistant content. Defaults keep every existing caller unaffected.
	export let gateForMessage: PendingGate | null = null;
	export let gateBusy: boolean = false;
	export let onGateApprove: () => void = () => {};
	export let onGateDeny: () => void = () => {};
	export let onGateConnect: () => void = () => {};

	// ADR 0038 D1 — a governed run's reply. Called when the run reaches a finished
	// state so the parent can read this message row again (the answer, skills, tier
	// and cost are written into it at delivery). Undefined for every other message.
	export let onRunSettled: ((message: Message, run: OrchestrationChatRun) => void) | undefined =
		undefined;
	// Called with every read of the run, so the composer's notice about the owner's
	// active run can keep step with the message that shows it.
	export let onRunUpdate: ((message: Message, run: OrchestrationChatRun) => void) | undefined =
		undefined;

	// A run message holds no content until the run delivers an answer. Until then the
	// run panel stands alone: the assistant bubble, its badges, the capture
	// affordance and the citation / source / ledger lookups below all wait for it.
	$: isRun = message.kind === 'run';
	$: hasAnswer = !isRun || (message.content ?? '').trim() !== '';

	// D2: tier badge opens a click-for-details panel surfacing the
	// resolved provider/model + token usage. Per PRD §1.3 the user
	// can always answer "what just ran?" from the message they
	// received. State stays local to this bubble so multiple open
	// panels are not possible (the modal is exclusive).
	let tierDetailsOpen = false;

	// Wave D.1 T20 follow-on — ✨ enhanced pill state. Per-message-local
	// so the diff modal is exclusive: clicking the pill on one message
	// does not surface another message's diff.
	let enhancedDiffOpen = false;

	// Wave D.2 Task 5.3 — capture-as-skill modal trigger. Per-message-local
	// so each bubble owns its own modal instance and the right
	// `sourceMessage` is captured in the closure. The inline 📝 / overflow
	// "Capture as skill" item are conditional on the
	// `captureAffordanceInline` preference (Wave D.2 Task 5.1) — auto-
	// subscribed in the template via `$captureAffordanceInline` so Svelte
	// handles teardown.
	let captureOpen = false;

	// M2-C2 — Citation Engine UI. Lazy-fetch per-message citations from
	// `GET /messages/{id}/citations` once the assistant message has
	// finished streaming (Decision B). `fetchedCitations === null` means
	// "not yet fetched"; `[]` means "fetched, no rows". The decorator and
	// the sidecar chip list both consume this array. DE-275 captures the
	// future option to embed citations in the message envelope and skip
	// this round-trip entirely.
	let fetchedCitations: Citation[] | null = null;
	let citationFetchInflight = false;

	async function loadCitations(chatId: string, messageId: string): Promise<void> {
		citationFetchInflight = true;
		try {
			fetchedCitations = await citationsApi.getMessageCitations(chatId, messageId);
		} catch (err) {
			// Degrade gracefully — a 404 here just means no rows have been
			// persisted for this message yet (skills that don't cite, or
			// pre-M2 historical messages). Anything else is logged but the
			// bubble keeps rendering its content cleanly.
			if (!(err instanceof LQAIApiError) || err.status !== 404) {
				console.warn('[M2-C2] failed to load citations', err);
			}
			fetchedCitations = [];
		} finally {
			citationFetchInflight = false;
		}
	}

	$: if (
		message.role === 'assistant' &&
		hasAnswer &&
		message.id &&
		message.chat_id &&
		!isStreaming &&
		fetchedCitations === null &&
		!citationFetchInflight
	) {
		void loadCitations(message.chat_id, message.id);
	}

	// PR6c — Tool-source provenance. Lazy-fetch per-message sources from
	// `GET /messages/{id}/sources` once the assistant message has finished
	// streaming (mirrors the citations lazy-fetch above). `fetchedSources === null`
	// means "not yet fetched"; `[]` means "fetched, no rows".
	let fetchedSources: ToolSource[] | null = null;
	let sourcesFetchInflight = false;

	async function loadSources(chatId: string, messageId: string): Promise<void> {
		sourcesFetchInflight = true;
		try {
			fetchedSources = await sourcesApi.getMessageSources(chatId, messageId);
		} catch (err) {
			// Degrade gracefully — a 404 means no tool-source rows for this
			// message (non-caselaw turns, pre-PR6c history). Anything else is
			// logged but the bubble keeps rendering its content cleanly.
			if (!(err instanceof LQAIApiError) || err.status !== 404) {
				console.warn('[PR6c] failed to load tool sources', err);
			}
			fetchedSources = [];
		} finally {
			sourcesFetchInflight = false;
		}
	}

	$: if (
		message.role === 'assistant' &&
		hasAnswer &&
		message.id &&
		message.chat_id &&
		!isStreaming &&
		fetchedSources === null &&
		!sourcesFetchInflight
	) {
		void loadSources(message.chat_id, message.id);
	}

	// P1-C1 — Citation Ledger. Lazy-fetch per-message ledger from
	// `GET /chats/{chat_id}/ledger?message_id={id}` once the assistant
	// message has finished streaming (mirrors loadSources above).
	// `fetchedLedger === null` means "not yet fetched"; `{ entries: [], gates: [] }`
	// means "fetched, no rows". Degrades silently on error.
	let fetchedLedger: ChatLedger | null = null;
	let ledgerFetchInflight = false;
	let ledgerPanelOpen = false;

	async function loadLedger(chatId: string, messageId: string): Promise<void> {
		ledgerFetchInflight = true;
		try {
			fetchedLedger = await ledgerApi.getChatLedger(chatId, messageId);
		} catch (e) {
			if (!(e instanceof LQAIApiError)) console.error(e);
			fetchedLedger = { chat_id: chatId, entries: [], gates: [] };
		} finally {
			ledgerFetchInflight = false;
		}
	}

	$: if (
		message.role === 'assistant' &&
		hasAnswer &&
		message.id &&
		message.chat_id &&
		!isStreaming &&
		fetchedLedger === null &&
		!ledgerFetchInflight
	) {
		void loadLedger(message.chat_id, message.id);
	}

	$: ledgerGate = fetchedLedger?.gates?.[0] as LedgerGate | undefined;
	$: ledgerBadge = gateBadge(ledgerGate);

	$: bubbleClasses =
		message.role === 'user'
			? 'lq-t-user-bubble lq-t-text self-end'
			: message.role === 'assistant'
				? 'lq-t-canvas lq-t-text border lq-t-border self-start'
				: 'lq-t-inset lq-t-text2 self-center text-sm';

	// A run's answer is model output built from documents the run read, so it is
	// rendered more strictly than an ordinary reply: Markdown structure is kept, raw
	// HTML is shown as text and no image is loaded (see `run/answer.ts`).
	$: rendered =
		message.role !== 'assistant'
			? ''
			: isRun
				? runAnswerHtml(message.content || '')
				: DOMPurify.sanitize(marked.parse(message.content || '', { async: false }) as string);
</script>

{#if message.kind === 'refusal'}
	<LqStack gap={0} align="flex-start" data-testid={`lq-ai-message-${message.id}`}>
		<RefusalMessageBubble
			{message}
			{currentUserRole}
			onRerun={() => onRefusalRerun(message)}
			onOverrideRequested={() => onRefusalOverrideRequested(message)}
			onExplainerRequested={() => onRefusalExplainerRequested(message)}
		/>
	</LqStack>
{:else}
	<LqStack
		gap={0}
		align={message.role === 'user' ? 'flex-end' : 'flex-start'}
		data-testid={`lq-ai-message-${message.id}`}
	>
		{#if isRun}
			<div class="w-full max-w-full" class:mb-2={hasAnswer}>
				<RunMessage
					{message}
					on:settled={(event) => onRunSettled?.(message, event.detail.run)}
					on:update={(event) => onRunUpdate?.(message, event.detail.run)}
				/>
			</div>
		{/if}

		{#if hasAnswer}
			<div class="rounded-[var(--lq-radius-card)] px-3 py-2 {bubbleClasses} max-w-full">
				{#if message.role === 'assistant'}
					<div
						class="prose prose-sm max-w-none"
						data-testid="lq-ai-message-content"
						use:decorateCitationsInline={{
							citations: fetchedCitations ?? [],
							enabled: !isStreaming
						}}
					>
						{@html rendered}
					</div>
					{#if isStreaming}
						<div class="mt-1 text-xs lq-t-text2 italic">Streaming…</div>
					{/if}
				{:else}
					<div class="whitespace-pre-wrap text-sm" data-testid="lq-ai-message-content">
						{message.content}
					</div>
				{/if}
			</div>

			{#if gateForMessage}
				<div class="mt-2 w-full max-w-full" data-testid="lq-ai-tool-gate">
					<ToolGatePrompt
						variant={gateForMessage.kind}
						confirm={gateForMessage.kind === 'confirm' ? gateForMessage.frame : null}
						connect={gateForMessage.kind === 'connect' ? gateForMessage.frame : null}
						busy={gateBusy}
						onApprove={onGateApprove}
						onDeny={onGateDeny}
						onConnect={onGateConnect}
					/>
				</div>
			{/if}

			{#if message.role === 'user' && message.is_enhanced}
				<div
					class="mt-1 flex items-center gap-2 flex-wrap justify-end"
					data-testid="provenance-pill-enhanced"
				>
					<ProvenancePill
						kind="enhanced"
						summary="enhanced"
						onTap={() => (enhancedDiffOpen = true)}
					/>
				</div>
				{#if enhancedDiffOpen}
					<EnhancedDiffModal
						original={originalEnhancedPrompt}
						enhanced={message.content}
						on:close={() => (enhancedDiffOpen = false)}
					/>
				{/if}
			{/if}

			{#if message.role === 'assistant'}
				<div class="mt-1 flex items-center gap-2 flex-wrap justify-start w-full">
					<div class="flex items-center gap-2 flex-wrap">
						{#if message.routed_inference_tier}
							<TierBadge
								tier={message.routed_inference_tier}
								provider={message.routed_provider ?? null}
								on:open={() => (tierDetailsOpen = true)}
							/>
						{/if}
						<AppliedSkillsChip
							appliedSkills={message.applied_skills ?? []}
							onSkillClicked={onAppliedSkillClicked}
						/>
						{#if fetchedSources && fetchedSources.length > 0}
							<ProvenancePill kind="caselaw" summary={sourcesPillLabel(fetchedSources.length)} />
						{/if}
						{#if ledgerBadge && (fetchedLedger?.entries.length || ledgerGate)}
							<TrustPill
								variant="audit"
								tone={ledgerBadge.tone}
								label={ledgerBadge.label}
								onClick={() => (ledgerPanelOpen = true)}
							/>
						{/if}
					</div>
					<div class="flex items-center gap-1">
						{#if $captureAffordanceInline}
							<button
								type="button"
								class="text-base leading-none px-2 py-1 rounded-[var(--lq-radius-pill)] lq-t-text2 lq-t-hover disabled:opacity-40 disabled:cursor-not-allowed"
								aria-label={isStreaming
									? 'Capture as skill (available when streaming completes)'
									: 'Capture as skill'}
								title={isStreaming
									? 'Capture as skill (available when streaming completes)'
									: 'Capture as skill'}
								disabled={isStreaming}
								data-testid="lq-ai-message-capture-inline"
								on:click={() => (captureOpen = true)}
								><IconNotes size={16} stroke={1.75} aria-hidden="true" /></button
							>
						{/if}
						<MessageOverflowMenu
							captureInOverflow={!$captureAffordanceInline}
							captureDisabled={isStreaming}
							onCapture={() => (captureOpen = true)}
						/>
					</div>
				</div>

				{#if captureOpen}
					<CaptureSkillModal sourceMessage={message} onClose={() => (captureOpen = false)} />
				{/if}

				{#if tierDetailsOpen}
					<TierDetailsPanel
						tier={message.routed_inference_tier ?? null}
						provider={message.routed_provider ?? null}
						model={message.routed_model ?? null}
						requestedModel={message.requested_model ?? null}
						promptTokens={message.prompt_tokens ?? null}
						completionTokens={message.completion_tokens ?? null}
						costEstimate={message.cost_estimate ?? null}
						on:close={() => (tierDetailsOpen = false)}
					/>
				{/if}

				{#if message.error_code}
					<div
						class="mt-2 px-2 py-1 rounded-[var(--lq-radius-input)] border lq-t-error-border lq-t-error-bg lq-t-error-strong text-xs max-w-full"
						data-testid="lq-ai-message-error"
					>
						Error: <strong>{message.error_code}</strong>. The assistant message was persisted with
						the partial content above for audit.
					</div>
				{/if}

				<!--
			M2-C2 — Citation Engine sidecar chip list. Renders one chip per
			`"<quote>" (Source: [N])` marker the assistant emitted, joined
			to its persisted MessageCitation row. Markers without a row are
			the unverified signal (per `_persist_message_citations` in
			api/app/api/chats.py). The component returns nothing when the
			message has no citation markers — older skills + non-RAG turns
			stay visually unchanged.
		-->
				{#if fetchedCitations !== null}
					<div data-testid="lq-ai-message-citations">
						<M2Citations citations={fetchedCitations} messageContent={message.content} />
					</div>
				{/if}

				{#if fetchedSources && fetchedSources.length > 0}
					<ToolSourcesPanel sources={fetchedSources} />
				{/if}

				{#if fetchedLedger}
					<CitationLedgerPanel
						entries={fetchedLedger.entries}
						gate={ledgerGate}
						open={ledgerPanelOpen}
						onClose={() => (ledgerPanelOpen = false)}
					/>
				{/if}
			{/if}
		{/if}
	</LqStack>
{/if}

<style>
	.prose :global(blockquote) {
		margin-block: var(--lq-space-3);
		padding: var(--lq-space-2) var(--lq-space-3);
		border-inline-start: 4px solid var(--lq-border-strong);
		background-color: var(--lq-surface-muted);
		color: var(--lq-text);
	}
	.prose :global(blockquote > :first-child) {
		margin-block-start: 0;
	}
	.prose :global(blockquote > :last-child) {
		margin-block-end: 0;
	}

	/* Colour tokens replacing Tailwind palette utilities (S1-1b). */
	.lq-t-border {
		border-color: var(--lq-border);
	}
	.lq-t-canvas {
		background-color: var(--lq-canvas);
	}
	.lq-t-error-bg {
		background-color: var(--lq-error-bg);
	}
	.lq-t-error-border {
		border-color: var(--lq-error-border);
	}
	.lq-t-error-strong {
		color: var(--lq-error-text);
	}
	.lq-t-hover:hover {
		background-color: var(--lq-surface-hover);
	}
	.lq-t-inset {
		background-color: var(--lq-inset);
	}
	/* The person's own message: ink on the muted surface, not an ink fill (ADR 0045,
	   the redesign pictures; tokens.json: lq-surface is the user's message bubble). */
	.lq-t-user-bubble {
		background-color: var(--lq-surface-muted);
	}
	.lq-t-text {
		color: var(--lq-text);
	}
	.lq-t-text2 {
		color: var(--lq-text-secondary);
	}
</style>
