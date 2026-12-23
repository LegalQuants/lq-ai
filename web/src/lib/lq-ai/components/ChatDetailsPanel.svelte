<script lang="ts">
	/**
	 * "Chat details", what a chat shows in the shell's right sidebar (interface redesign P2.1b;
	 * C9, C13; board #05). ChatPanel publishes it with `publishShellContext`. The sections, in the
	 * board's order:
	 *
	 * - **Matter** (in a matter): its name, description, the Privileged pill and tier floor, and
	 *   "Open matter" (not on the matter page itself, where it would lead nowhere new).
	 * - **Files**: the same `AttachedFilesPanel` as before, inside the same `CompactPanel`.
	 * - **Knowledge** (in a matter): the matter's knowledge bases.
	 * - **Skills**: the matter's skills, the skills attached to this message, and "Keep skills on
	 *   for the next message". Not beside New harness, which uses no chat skill. The attached
	 *   skills' input forms stay above the message box, where a missing required input that
	 *   blocks Send can be seen at every width.
	 * - **Model and data**: the chosen model and where it resolves, its tier, where that tier runs,
	 *   and where the latest answer went (`modelAndDataRows`), with a link to Trust & Privacy.
	 *
	 * The receipts, when their toggle in the message box opens them, come first: that is what the
	 * person just asked to see.
	 */
	import { onDestroy, onMount } from 'svelte';
	import { knowledgeBasesApi } from '../api';
	import type { FileMeta, KnowledgeBase, Project } from '../types';
	import {
		MODEL_DATA_VISIBLE_RATIO,
		createKnowledgeReader,
		knowledgeNote,
		matterHref,
		matterTierFloorLabel,
		modelDataSectionVisible,
		type ModelDataRow
	} from '../chat/chatDetails';
	import { modelDataVisible } from '../chat/modelDataVisibility';
	import AttachedFilesPanel from './AttachedFilesPanel.svelte';
	import CompactPanel from './CompactPanel.svelte';
	import ReceiptsDrawer from './ReceiptsDrawer.svelte';
	import TrustPill from './TrustPill.svelte';
	import LqSwitch from './shared/LqSwitch.svelte';

	export let chatId: string;
	export let chatFiles: FileMeta[] = [];
	export let newHarness = false;
	export let projectFiles: FileMeta[] = [];
	export let uploading = false;
	export let attachLimitReached = false;
	export let onUpload: (file: File) => void = () => undefined;
	export let onDetach: (file: FileMeta) => void = () => undefined;
	/** True in a matter, where ChatPanel collapses its panels on narrow screens. */
	export let compact = false;
	export let receiptsOpen = false;
	export let onCloseReceipts: () => void = () => undefined;
	/** The chat's matter, or null outside one. */
	export let project: Project | null = null;
	/** True on the matter page, where "Open matter" would lead back to the same page. */
	export let onMatterPage = false;
	export let skillsFromMatter: string[] = [];
	export let skillsThisMessage: string[] = [];
	export let skillsFromChat: string[] = [];
	export let stickyEnabled = false;
	export let onStickyChange: (checked: boolean) => void = () => undefined;
	export let modelRows: ModelDataRow[] = [];

	$: tierFloor = matterTierFloorLabel(project?.minimum_inference_tier);

	// The matter's knowledge bases, by name, read only when the attached ids change
	// (`createKnowledgeReader`). A base this person cannot open is counted, never dropped.
	let knowledgeBases: KnowledgeBase[] = [];
	let knowledgeAttached = (project?.attached_knowledge_base_ids ?? []).length;
	// Until the first read answers, the attached bases are "loading", never "none".
	let knowledgeLoading = knowledgeAttached > 0;
	const knowledgeReader = createKnowledgeReader(
		(id: string) => knowledgeBasesApi.getKnowledgeBase(id),
		(result) => {
			knowledgeBases = result.found;
			knowledgeAttached = result.attached;
			knowledgeLoading = result.loading;
		}
	);
	onDestroy(() => knowledgeReader.stop());
	$: if (typeof window !== 'undefined') knowledgeReader.request(project?.attached_knowledge_base_ids);
	$: knowledgeText = knowledgeNote(knowledgeAttached, knowledgeBases.length, knowledgeLoading);

	// ADR 0011: whether "Model and data" is actually on screen, inside the sidebar's scroll area
	// and the window. ChatPanel drops the button's alias target and the line under the box only
	// while it is. False before the first measurement, without an observer, and once gone.
	let modelSection: HTMLElement | null = null;
	onMount(() => {
		modelDataVisible.set(false);
		if (typeof IntersectionObserver === 'undefined' || !modelSection) return;
		const observer = new IntersectionObserver(
			(entries) => {
				const entry = entries[entries.length - 1];
				modelDataVisible.set(modelDataSectionVisible(entry));
			},
			{ threshold: [0, 0.5, MODEL_DATA_VISIBLE_RATIO, 1] }
		);
		observer.observe(modelSection);
		return () => observer.disconnect();
	});
	onDestroy(() => modelDataVisible.set(false));
</script>

<div class="lq-chat-details" data-testid="lq-chat-details">
	{#if receiptsOpen}
		<ReceiptsDrawer open={receiptsOpen} {chatId} onClose={onCloseReceipts} embedded />
	{/if}

	{#if project}
		<section class="lq-chat-details-section" data-testid="lq-chat-details-matter">
			<h3 class="lq-chat-details-heading">Matter</h3>
			<div class="lq-chat-details-card">
				<p class="lq-chat-details-matter-name">{project.name}</p>
				{#if project.description}
					<p class="lq-chat-details-muted">{project.description}</p>
				{/if}
				{#if project.privileged || tierFloor}
					<div class="lq-chat-details-pills">
						{#if project.privileged}
							<TrustPill variant="secure" tone="slate" lock label="Privileged" />
						{/if}
						{#if tierFloor}
							<TrustPill variant="tier" label={tierFloor} />
						{/if}
					</div>
				{/if}
				{#if !onMatterPage}
					<a
						class="lq-chat-details-pill-link"
						href={matterHref(project.id)}
						data-testid="lq-chat-details-open-matter">Open matter</a
					>
				{/if}
			</div>
		</section>
	{/if}

	<section class="lq-chat-details-files">
		<CompactPanel id="matter-files" title="Attached files" enabled={compact}>
			<AttachedFilesPanel
				{chatFiles}
				{newHarness}
				{projectFiles}
				{uploading}
				{attachLimitReached}
				{onUpload}
				{onDetach}
			/>
		</CompactPanel>
	</section>

	{#if project}
		<section class="lq-chat-details-section" data-testid="lq-chat-details-knowledge">
			<h3 class="lq-chat-details-heading">Knowledge</h3>
			{#if knowledgeBases.length}
				<ul class="lq-chat-details-list">
					{#each knowledgeBases as kb (kb.id)}
						<li>
							<span class="lq-chat-details-name">{kb.name}</span>
							<span class="lq-chat-details-muted"
								>From the matter · {kb.file_count}
								{kb.file_count === 1 ? 'document' : 'documents'}</span
							>
						</li>
					{/each}
				</ul>
			{/if}
			{#if knowledgeText}
				<p class="lq-chat-details-muted" data-testid="lq-chat-details-knowledge-note">
					{knowledgeText}
				</p>
			{/if}
		</section>
	{/if}

	{#if !newHarness}
		<section class="lq-chat-details-section" data-testid="lq-chat-details-skills">
			<h3 class="lq-chat-details-heading">Skills</h3>
			{#if skillsFromMatter.length || skillsFromChat.length || skillsThisMessage.length}
				<ul class="lq-chat-details-pills" aria-label="Attached skills">
					{#each skillsFromMatter as name (name)}
						<li class="lq-chat-details-skill" title="From the matter, when inputs are available">{name}</li>
					{/each}
					{#each skillsFromChat as name (name)}
						<li class="lq-chat-details-skill" title="Kept on for this chat">{name}</li>
					{/each}
					{#each skillsThisMessage as name (name)}
						<li class="lq-chat-details-skill" title="Attached to this message">{name}</li>
					{/each}
				</ul>
				{#if skillsFromMatter.length}
					<p class="lq-chat-details-muted">
						Matter skills apply when their required inputs are available.
					</p>
				{/if}
			{:else}
				<p class="lq-chat-details-muted">No skills on. Add one from + in the message box.</p>
			{/if}
			<!-- Issue #207 finding 4: off by default; when on, the skills applied here stay applied to
			     follow-up messages in this chat (a new chat starts fresh). -->
			<div class="lq-chat-details-switch">
				<span id="lq-ai-sticky-label" class="lq-chat-details-muted"
					>Keep skills on for the next message</span
				>
				<LqSwitch
					checked={stickyEnabled}
					onCheckedChange={onStickyChange}
					aria-labelledby="lq-ai-sticky-label"
					title="Keep the skills applied here active for follow-up messages in this chat. Off by default; a new chat starts fresh."
					data-testid="lq-ai-sticky-toggle"
				/>
			</div>
		</section>
	{/if}

	<section
		class="lq-chat-details-section"
		data-testid="lq-chat-details-model"
		bind:this={modelSection}
	>
		<h3 class="lq-chat-details-heading">Model and data</h3>
		<dl class="lq-chat-details-rows">
			{#each modelRows as row (row.id)}
				<div class="lq-chat-details-row" data-testid={`lq-chat-details-row-${row.id}`}>
					<dt>{row.label}</dt>
					<dd>
						<span class="lq-chat-details-value">
							{#if row.tierMark}<span class="lq-chat-details-tier-mark" aria-hidden="true"></span>{/if}
							{row.value}
						</span>
						{#if row.detail}
							<span class="lq-chat-details-detail">{row.detail}</span>
						{/if}
					</dd>
				</div>
			{/each}
		</dl>
		<a class="lq-chat-details-trust" href="/lq-ai/trust">Trust &amp; Privacy</a>
	</section>
</div>

<style>
	.lq-chat-details {
		display: flex;
		flex-direction: column;
		/* The board's 22 px, 14 px and 30 px below have no spacing token (the scale is 4, 8, 12, 16,
		   20, 24, 32); kept as drawn. */
		gap: 22px;
		min-height: 0;
		padding-bottom: var(--lq-space-4);
	}
	.lq-chat-details-section {
		padding: 0 var(--lq-space-4);
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}
	.lq-chat-details > :first-child {
		margin-top: var(--lq-space-4);
	}
	/* Secondary, not the board's faint: tertiary fails 4.5:1 at this size on --lq-inset. */
	.lq-chat-details-heading {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--lq-text-secondary);
	}
	.lq-chat-details-card {
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-canvas);
		padding: 14px;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--lq-space-2);
	}
	.lq-chat-details-matter-name {
		margin: 0;
		font-size: 14px;
		font-weight: 600;
		color: var(--lq-text);
	}
	.lq-chat-details-muted {
		margin: 0;
		font-size: 12.5px;
		line-height: 1.5;
		color: var(--lq-text-secondary);
	}
	.lq-chat-details-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.lq-chat-details-pill-link {
		display: inline-flex;
		align-items: center;
		height: 30px;
		padding: 0 14px;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		font-size: 12.5px;
		font-weight: 500;
		color: var(--lq-text);
		text-decoration: none;
	}
	.lq-chat-details-pill-link:hover {
		background: var(--lq-surface-hover);
	}
	.lq-chat-details-skill {
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: var(--lq-space-1) 11px;
		font-size: 12.5px;
		color: var(--lq-text);
	}
	.lq-chat-details-list {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}
	.lq-chat-details-list li {
		display: flex;
		flex-direction: column;
		line-height: 1.35;
	}
	.lq-chat-details-name {
		font-size: 13px;
		color: var(--lq-text);
	}
	.lq-chat-details-switch {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--lq-space-3);
		margin-top: var(--lq-space-1);
	}
	.lq-chat-details-rows {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 7px;
		font-size: 13px;
	}
	.lq-chat-details-row {
		display: flex;
		justify-content: space-between;
		gap: var(--lq-space-3);
	}
	.lq-chat-details-row dt {
		flex: none;
		color: var(--lq-text-secondary);
	}
	.lq-chat-details-row dd {
		margin: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		text-align: right;
		color: var(--lq-text);
	}
	.lq-chat-details-value {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	/* Where the model resolves (ADR 0011): read in full, so it wraps rather than being cut. */
	.lq-chat-details-detail {
		font-size: 12px;
		font-family: ui-monospace, monospace;
		color: var(--lq-text-secondary);
		overflow-wrap: anywhere;
	}
	.lq-chat-details-tier-mark {
		width: 7px;
		height: 7px;
		border-radius: var(--lq-radius-pill);
		background: var(--lq-governance);
	}
	.lq-chat-details-trust {
		align-self: flex-start;
		font-size: 12.5px;
		color: var(--lq-governance);
		text-decoration: none;
	}
	.lq-chat-details-trust:hover {
		text-decoration: underline;
	}
	.lq-chat-details a:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	/* The files panel brings its own column width and left border for its
	   place beside the chat; inside the sidebar it takes the sidebar's width. */
	.lq-chat-details :global(.lq-files-panel) {
		width: auto;
		border-left: 0;
		overflow-y: visible;
	}
</style>
