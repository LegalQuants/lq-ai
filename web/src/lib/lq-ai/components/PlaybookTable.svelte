<script lang="ts">
	/**
	 * The Playbooks list's table (board #15; C45, C52; interface-redesign
	 * P2.6): Playbook, Contract type, Version and Apply. There is no page for a
	 * single playbook, so the name is plain text and its description stays under
	 * it (two lines; nowhere else shows it). "Apply" opens the page's execute
	 * dialog, as before; the page owns what it does.
	 */
	import type { Playbook } from '$lib/lq-ai/types';
	import LqTable from '$lib/lq-ai/components/shared/LqTable';
	import {
		applyLabel,
		formatVersion,
		playbookById,
		playbookMetaLine,
		playbookOwnerNote
	} from '$lib/lq-ai/playbooks/playbooksList';

	export let playbooks: Playbook[];
	/** The caller's id, for "yours"; null while it is not known. */
	export let userId: string | null = null;
	export let onApply: (playbook: Playbook, opener: HTMLElement) => void;

	/** Each Apply names its own row's playbook (`data-apply-id`); apply that one. */
	function applyFrom(event: MouseEvent): void {
		const button = event.currentTarget as HTMLElement;
		const playbook = playbookById(playbooks, button.dataset.applyId);
		if (playbook) onApply(playbook, button);
	}
</script>

<!-- On a phone (640 px and below) the Contract type and Version columns fold under
     the name, so the table fits the column (minWidth 280px) and Apply is on screen
     without scrolling sideways; wider, they are their own columns. -->
<LqTable
	caption="Playbooks"
	size="sm"
	minWidth="280px"
	class="lq-pbt-frame"
	data-testid="lq-playbooks-table"
>
	<LqTable.Head>
		<LqTable.Row>
			<LqTable.Th>Playbook</LqTable.Th>
			<LqTable.Th width="200px" class="lq-pbt-wide">Contract type</LqTable.Th>
			<LqTable.Th width="90px" class="lq-pbt-wide">Version</LqTable.Th>
			<LqTable.Th width="100px" align="end"><span class="lq-pbt-vh">Actions</span></LqTable.Th>
		</LqTable.Row>
	</LqTable.Head>
	<LqTable.Body>
		{#each playbooks as p (p.id)}
			{@const owner = playbookOwnerNote(p, userId)}
			<LqTable.Row data-testid="lq-playbook-row" data-playbook-id={p.id}>
				<LqTable.Th scope="row" class="lq-pbt-name-cell">
					<span class="lq-pbt-name">{p.name}</span>
					<span class="lq-pbt-narrow-meta" data-testid="lq-playbook-narrow-meta"
						>{playbookMetaLine(p, owner)}</span
					>
					{#if p.description}
						<span class="lq-pbt-desc">{p.description}</span>
					{/if}
				</LqTable.Th>
				<LqTable.Td class="lq-pbt-wide">
					<span class="lq-pbt-type">{p.contract_type}</span>{#if owner}<span
							class="lq-pbt-owner"
							data-testid="lq-playbook-owner">{` · ${owner}`}</span
						>{/if}
				</LqTable.Td>
				<LqTable.Td class="lq-pbt-wide"
					><span class="lq-pbt-version">{formatVersion(p.version)}</span></LqTable.Td
				>
				<LqTable.Td align="end">
					<button
						type="button"
						class="lq-pbt-apply"
						aria-label={applyLabel(p)}
						data-apply-id={p.id}
						data-testid="lq-playbook-apply"
						on:click={applyFrom}>Apply</button
					>
				</LqTable.Td>
			</LqTable.Row>
		{/each}
	</LqTable.Body>
</LqTable>

<style>
	.lq-pbt-vh {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	/* Break between words; a word longer than the column widens it and the
	   frame scrolls, rather than the word breaking mid-way. */
	:global(.lq-pbt-name-cell) {
		overflow-wrap: break-word;
	}
	.lq-pbt-name {
		display: block;
		font-size: 14px;
		font-weight: 600;
		color: var(--lq-text);
	}
	.lq-pbt-desc {
		display: -webkit-box;
		margin-top: var(--lq-space-1);
		font-size: 13px;
		font-weight: 400;
		color: var(--lq-text-secondary);
		/* The seed playbooks have long descriptions: two lines, as before. */
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.lq-pbt-type {
		color: var(--lq-text);
	}
	.lq-pbt-owner,
	.lq-pbt-version {
		color: var(--lq-text-tertiary);
		white-space: nowrap;
	}
	/* The board's 30 px pill with 12 px sides (not on the spacing scale). */
	.lq-pbt-apply {
		height: 30px;
		box-sizing: border-box;
		padding: 0 var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		background: transparent;
		color: var(--lq-text);
		font: inherit;
		font-size: 13px;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	.lq-pbt-apply:hover {
		background: var(--lq-inset);
	}
	.lq-pbt-apply:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	/* Wide: the type and version are their own columns, so the line under the
	   name is not drawn (and not read twice). */
	.lq-pbt-narrow-meta {
		display: none;
	}
	@media (max-width: 640px) {
		:global(.lq-pbt-frame .lq-pbt-wide) {
			display: none;
		}
		.lq-pbt-narrow-meta {
			display: block;
			margin-top: 2px; /* tight under the name, as the board's second lines */
			font-size: 12.5px;
			font-weight: 400;
			color: var(--lq-text-tertiary);
		}
	}
</style>
