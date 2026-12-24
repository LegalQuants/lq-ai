<script lang="ts">
	/**
	 * The Knowledge list's table (board #13; C49; interface-redesign P2.5):
	 * Knowledge base, Documents, Used in, Last used, Updated. Each name links
	 * to the base's page, as each card did. "Used in" and "Last used" are
	 * drawn only when the response carries them (the A2 api change); the
	 * page decides with `hasUsedIn` / `hasLastUsed` and passes the flags.
	 */
	import { IconCheck, IconDatabase, IconHourglass } from '@tabler/icons-svelte';
	import type { KnowledgeBase } from '$lib/lq-ai/types';
	import LqTable from '$lib/lq-ai/components/shared/LqTable';
	import LqPillCell from '$lib/lq-ai/components/shared/LqPillCell.svelte';
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	import KnowledgeDate from '$lib/lq-ai/components/KnowledgeDate.svelte';
	import {
		LAST_USED_NONE_TEXT,
		NOT_AVAILABLE_TEXT,
		USED_IN_NONE_TEXT,
		documentsLabel,
		kbListStatus,
		kbStatusIcon,
		kbStatusNote,
		knowledgeBaseHref,
		lastUsedLabel,
		rowHasLastUsed,
		rowHasUsedIn,
		shortDay,
		usedInPills
	} from '$lib/lq-ai/knowledge/knowledgeList';

	export let kbs: KnowledgeBase[];
	export let showUsedIn = false;
	export let showLastUsed = false;
	/** "Today" and the year on short dates are judged against this. */
	export let now: Date = new Date();

	// The name column keeps at least about 240 px; narrower, the frame scrolls.
	$: minWidth = `${240 + 190 + 90 + (showUsedIn ? 210 : 0) + (showLastUsed ? 110 : 0)}px`;
</script>

<LqTable caption="Knowledge bases" size="sm" {minWidth} data-testid="lq-ai-knowledge-table">
	<LqTable.Head>
		<LqTable.Row>
			<LqTable.Th>Knowledge base</LqTable.Th>
			<LqTable.Th width="190px">Documents</LqTable.Th>
			{#if showUsedIn}
				<LqTable.Th width="210px">Used in</LqTable.Th>
			{/if}
			{#if showLastUsed}
				<LqTable.Th width="110px">Last used</LqTable.Th>
			{/if}
			<LqTable.Th width="90px" align="end">Updated</LqTable.Th>
		</LqTable.Row>
	</LqTable.Head>
	<LqTable.Body>
		{#each kbs as kb (kb.id)}
			{@const status = kbListStatus(kb)}
			{@const note = kbStatusNote(status)}
			<LqTable.Row data-testid="lq-ai-knowledge-row" data-kb-status={status}>
				<LqTable.Th scope="row" class="lq-kbt-name-cell">
					<a
						class="lq-kbt-name"
						href={knowledgeBaseHref(kb)}
						data-testid="lq-ai-knowledge-card"
						data-kb-status={status}
						><IconDatabase size={18} stroke={1.75} aria-hidden="true" class="lq-kbt-icon" /><span
							class="lq-kbt-title">{kb.name}</span
						></a
					>
					{#if kb.archived_at}
						<span class="lq-kbt-archived">Archived</span>
					{/if}
				</LqTable.Th>
				<LqTable.Td>
					<span class="lq-kbt-docs">
						<span>{documentsLabel(kb)}</span>
						{#if note}
							<span class="lq-kbt-status lq-kbt-status--{status}" data-testid="lq-ai-knowledge-status"
								>{#if kbStatusIcon(status) === 'check'}<IconCheck
										size={13}
										stroke={2}
										aria-hidden="true"
									/>{:else if kbStatusIcon(status) === 'hourglass'}<IconHourglass
										size={13}
										stroke={1.75}
										aria-hidden="true"
									/>{:else if kbStatusIcon(status) === 'warning'}<LqToneIcon
										tone="warning"
										size={13}
									/>{/if}{note}</span
							>
						{/if}
					</span>
				</LqTable.Td>
				{#if showUsedIn}
					<LqTable.Td>
						{#if rowHasUsedIn(kb)}
							<LqPillCell
								items={usedInPills(kb)}
								noun="matter"
								emptyText={USED_IN_NONE_TEXT}
							/>
						{:else}
							<!-- This row came without the field: nothing is known. -->
							<span class="lq-kbt-faint" data-testid="lq-ai-knowledge-not-available"
								><span aria-hidden="true">—</span><span class="lq-kbt-vh">{NOT_AVAILABLE_TEXT}</span></span
							>
						{/if}
					</LqTable.Td>
				{/if}
				{#if showLastUsed}
					<LqTable.Td>
						{#if !rowHasLastUsed(kb)}
							<span class="lq-kbt-faint" data-testid="lq-ai-knowledge-not-available"
								><span aria-hidden="true">—</span><span class="lq-kbt-vh">{NOT_AVAILABLE_TEXT}</span></span
							>
						{:else if kb.last_used_at}
							<KnowledgeDate
								iso={kb.last_used_at}
								label={lastUsedLabel(kb.last_used_at, now)}
								data-testid="lq-ai-knowledge-last-used"
							/>
						{:else}
							<span class="lq-kbt-faint" data-testid="lq-ai-knowledge-last-used"
								>{LAST_USED_NONE_TEXT}</span
							>
						{/if}
					</LqTable.Td>
				{/if}
				<LqTable.Td align="end">
					<KnowledgeDate iso={kb.updated_at} label={shortDay(kb.updated_at, now)} />
				</LqTable.Td>
			</LqTable.Row>
		{/each}
	</LqTable.Body>
</LqTable>

<style>
	/* Break between words; a word longer than the column widens it and the
	   table's frame scrolls, rather than the word breaking mid-way. */
	:global(.lq-kbt-name-cell) {
		overflow-wrap: break-word;
	}
	.lq-kbt-vh {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	.lq-kbt-name {
		display: inline-flex;
		align-items: flex-start;
		gap: var(--lq-space-3);
		min-width: 0;
		color: var(--lq-text);
		text-decoration: none;
		border-radius: var(--lq-radius-input);
	}
	.lq-kbt-name :global(.lq-kbt-icon) {
		flex: none;
		margin-top: 1px;
		color: var(--lq-text-secondary);
	}
	.lq-kbt-title {
		min-width: 0;
		font-size: 14px;
		font-weight: 600;
	}
	.lq-kbt-name:hover .lq-kbt-title {
		text-decoration: underline;
	}
	.lq-kbt-name:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-kbt-archived {
		display: inline-flex;
		margin-left: var(--lq-space-2);
		padding: 1px var(--lq-space-2);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		font-size: 11px;
		font-weight: 400;
		color: var(--lq-text-tertiary);
		vertical-align: middle;
	}
	.lq-kbt-docs {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		/* 10 px between count and status: not on the scale. */
		gap: var(--lq-space-1) 10px;
	}
	.lq-kbt-status {
		display: inline-flex;
		align-items: center;
		gap: var(--lq-space-1);
		font-size: 12.5px;
	}
	.lq-kbt-status--indexing {
		color: var(--lq-warn);
	}
	.lq-kbt-status--failed {
		color: var(--lq-error);
	}
	.lq-kbt-faint {
		color: var(--lq-text-tertiary);
		white-space: nowrap;
	}
</style>
