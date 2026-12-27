<script lang="ts">
	/**
	 * "Used in" and "Last used" on a knowledge base's page, with the list
	 * table's helpers, wording and empty states. A field the response did
	 * not send is left out, never shown empty.
	 */
	import type { KnowledgeBase } from '$lib/lq-ai/types';
	import LqPillCell from '$lib/lq-ai/components/shared/LqPillCell.svelte';
	import KnowledgeDate from '$lib/lq-ai/components/KnowledgeDate.svelte';
	import {
		LAST_USED_NONE_TEXT,
		USED_IN_NONE_TEXT,
		lastUsedLabel,
		rowHasLastUsed,
		rowHasUsedIn,
		usedInPills
	} from '$lib/lq-ai/knowledge/knowledgeList';

	export let kb: KnowledgeBase;
	/** "Today" and the year on short dates are judged against this. */
	export let now: Date = new Date();
</script>

{#if rowHasUsedIn(kb) || rowHasLastUsed(kb)}
	<dl class="lq-kbu" data-testid="lq-ai-knowledge-usage">
		{#if rowHasUsedIn(kb)}
			<div class="lq-kbu-item">
				<dt>Used in</dt>
				<dd><LqPillCell items={usedInPills(kb)} noun="matter" emptyText={USED_IN_NONE_TEXT} /></dd>
			</div>
		{/if}
		{#if rowHasLastUsed(kb)}
			<div class="lq-kbu-item">
				<dt>Last used</dt>
				<dd>
					{#if kb.last_used_at}
						<KnowledgeDate
							iso={kb.last_used_at}
							label={lastUsedLabel(kb.last_used_at, now)}
							data-testid="lq-ai-knowledge-last-used"
						/>
					{:else}
						<span data-testid="lq-ai-knowledge-last-used">{LAST_USED_NONE_TEXT}</span>
					{/if}
				</dd>
			</div>
		{/if}
	</dl>
{/if}

<style>
	.lq-kbu {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-1);
		min-width: 0;
		font-size: 13px;
		color: var(--lq-text-tertiary);
	}
	.lq-kbu-item {
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
		min-width: 0;
	}
	.lq-kbu dt {
		flex: none;
		font-weight: 600;
	}
	/* The pill cell fills the room it is given and folds the rest into "+N". */
	.lq-kbu dd {
		flex: 1 1 auto;
		margin: 0;
		min-width: 0;
	}
</style>
