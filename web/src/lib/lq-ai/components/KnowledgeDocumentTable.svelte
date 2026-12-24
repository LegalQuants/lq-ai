<script lang="ts">
	/**
	 * A knowledge base's documents (board #14; C29, C51; interface-redesign
	 * P2.5): Document, Status, Size, Pages, Added and a ⋯ menu per row.
	 *
	 * Status keeps the words, icons and tones it had: a failed parse, a
	 * failed or partial embedding and the reason under it stay as visible as
	 * before. The ⋯ menu holds Detach, which confirms in the menu with the
	 * old dialog's wording; the page supplies the items and the focus move
	 * after a confirmed Detach.
	 */
	import { IconCheck, IconHourglass } from '@tabler/icons-svelte';
	import type { KnowledgeBaseFile } from '$lib/lq-ai/types';
	import LqTable from '$lib/lq-ai/components/shared/LqTable';
	import LqRowMenu from '$lib/lq-ai/components/shared/LqRowMenu.svelte';
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	import type { LqRowMenuItem } from '$lib/lq-ai/components/shared/types';
	import {
		docStatusIcon,
		docStatusLabel,
		effectiveFailureReason,
		effectiveStatus,
		formatBytes
	} from '$lib/lq-ai/knowledge/knowledgeBasePage';
	import { shortDay } from '$lib/lq-ai/knowledge/knowledgeList';
	import KnowledgeDate from '$lib/lq-ai/components/KnowledgeDate.svelte';

	export let files: KnowledgeBaseFile[];
	export let menuItemsFor: (file: KnowledgeBaseFile) => LqRowMenuItem[];
	export let onAfterConfirm: ((file: KnowledgeBaseFile) => void) | undefined = undefined;
	export let now: Date = new Date();
</script>

<LqTable caption="Documents in this knowledge base" size="sm" data-testid="lq-ai-knowledge-doc-table">
	<LqTable.Head>
		<LqTable.Row>
			<LqTable.Th>Document</LqTable.Th>
			<LqTable.Th width="170px">Status</LqTable.Th>
			<LqTable.Th width="90px">Size</LqTable.Th>
			<LqTable.Th width="60px">Pages</LqTable.Th>
			<LqTable.Th width="100px">Added</LqTable.Th>
			<LqTable.Th width="48px" align="end"><span class="lq-kdt-hidden">Actions</span></LqTable.Th>
		</LqTable.Row>
	</LqTable.Head>
	<LqTable.Body>
		{#each files as file (file.id)}
			{@const status = effectiveStatus(file)}
			{@const reason = effectiveFailureReason(file)}
			<LqTable.Row data-testid="lq-ai-knowledge-doc-row" data-doc-status={status}>
				<LqTable.Th scope="row" class="lq-kdt-filename">{file.filename}</LqTable.Th>
				<LqTable.Td>
					<span class="lq-kdt-status lq-kdt-status--{status}">
						{#if docStatusIcon(status) === 'check'}<IconCheck
								size={12}
								stroke={2}
								aria-hidden="true"
							/>{:else if docStatusIcon(status) === 'hourglass'}<IconHourglass
								size={12}
								stroke={1.75}
								aria-hidden="true"
							/>{:else}<LqToneIcon tone="warning" size={12} />{/if}
						{docStatusLabel(status)}
					</span>
					{#if reason}
						<div class="lq-kdt-reason" data-testid="lq-ai-doc-failure-reason">{reason}</div>
					{/if}
				</LqTable.Td>
				<LqTable.Td class="lq-kdt-num">{formatBytes(file.size_bytes)}</LqTable.Td>
				<LqTable.Td class="lq-kdt-num">{file.page_count ?? '—'}</LqTable.Td>
				<LqTable.Td>
					<KnowledgeDate iso={file.attached_at} label={shortDay(file.attached_at, now)} />
				</LqTable.Td>
				<LqTable.Td align="end">
					<LqRowMenu
						rowId={file.id}
						subject={file.filename}
						items={menuItemsFor(file)}
						onAfterConfirm={() => onAfterConfirm?.(file)}
						data-testid="lq-ai-knowledge-doc-menu"
						data-doc-id={file.id}
					/>
				</LqTable.Td>
			</LqTable.Row>
		{/each}
	</LqTable.Body>
</LqTable>

<style>
	.lq-kdt-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	:global(.lq-kdt-filename) {
		font-weight: 500;
		/* Break between words; a longer word widens the column and the frame scrolls. */
		overflow-wrap: break-word;
	}
	:global(.lq-kdt-num) {
		font-variant-numeric: tabular-nums;
		color: var(--lq-text-secondary);
		white-space: nowrap;
	}
	.lq-kdt-status {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: 11px;
		padding: 2px var(--lq-space-2);
		border-radius: var(--lq-radius-pill);
		white-space: nowrap;
	}
	.lq-kdt-status--ready {
		background: var(--lq-accent-soft);
		color: var(--lq-accent);
		border: 1px solid var(--lq-accent-border);
	}
	.lq-kdt-status--processing,
	.lq-kdt-status--pending,
	.lq-kdt-status--partial {
		background: var(--lq-warn-soft);
		color: var(--lq-warn);
		border: 1px solid var(--lq-warn-border);
	}
	.lq-kdt-status--failed,
	.lq-kdt-status--embed_failed {
		background: var(--lq-error-soft);
		color: var(--lq-error);
		border: 1px solid var(--lq-error-border);
	}
	.lq-kdt-reason {
		margin-top: var(--lq-space-1);
		font-size: 11px;
		color: var(--lq-error);
		overflow-wrap: anywhere;
	}
</style>
