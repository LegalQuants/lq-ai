<script lang="ts">
	/**
	 * A selected tabular cell, shown in the right sidebar (board #20, C19;
	 * interface-redesign P2.7). It replaces main's citation dialog and carries
	 * everything the dialog showed: the extracted value, the confidence, the
	 * inference tier, a failed cell's error, and every citation with its page,
	 * the located span highlighted, and its details. It adds what the board
	 * draws: the row ("2 of 3 · name"), the column and the column's question.
	 *
	 * The board's "Open pinpoint" link is left out: no LQ.AI route opens a
	 * document at a passage yet.
	 *
	 * The sidebar's own heading is "Cell" (an h2), so the column name here is
	 * an h3 and the sections are h4s.
	 */
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	import type { TabularCellResult } from '$lib/lq-ai/types';
	import { citationPassage } from './tabular-citation';

	export let documentName: string;
	export let columnName: string;
	/** The row's position in the grid, from 1. */
	export let rowNumber: number;
	export let rowCount: number;
	/** The column's question (its query), or null when unknown. */
	export let question: string | null = null;
	export let cell: TabularCellResult;
</script>

<div class="lq-tabcell-details" data-testid="lq-tabcm">
	<h3 class="lq-tabcell-details__title" id="lq-tabcm-title">{columnName}</h3>
	<dl class="lq-tabcell-details__facts">
		<div>
			<dt>Row</dt>
			<dd data-testid="lq-tabcm-row">{rowNumber} of {rowCount} · {documentName}</dd>
		</div>
		<div>
			<dt>Column</dt>
			<dd>{columnName}</dd>
		</div>
		{#if cell.confidence !== 'failed'}
			<div>
				<dt>Confidence</dt>
				<dd>{cell.confidence}</dd>
			</div>
			{#if cell.tier_used !== null && cell.tier_used !== undefined}
				<div>
					<dt>Inference tier</dt>
					<dd>Tier {cell.tier_used}</dd>
				</div>
			{/if}
		{/if}
	</dl>

	{#if cell.confidence === 'failed'}
		<p class="lq-tabcell-details__failed">
			<LqToneIcon tone="warning" /> <strong>Not found.</strong> Extraction failed for this cell.
		</p>
		{#if cell.error}
			<pre class="lq-tabcell-details__error" data-testid="lq-tabcm-error">{cell.error}</pre>
		{/if}
	{:else}
		<section class="lq-tabcell-details__section">
			<h4>Extracted value</h4>
			<p class="lq-tabcell-details__value" data-testid="lq-tabcm-value">{cell.value ?? '—'}</p>
		</section>
	{/if}

	{#if question}
		<section class="lq-tabcell-details__section">
			<h4>Question</h4>
			<p data-testid="lq-tabcm-question">{question}</p>
		</section>
	{/if}

	<section class="lq-tabcell-details__section lq-tabcell-details__section--ruled">
		<h4>Source passage</h4>
		{#if cell.citations.length === 0}
			<p class="lq-tabcell-details__empty">
				No citations were attached to this cell. This value has no verified source location.
			</p>
		{:else}
			<ul class="lq-tabcell-details__cites" data-testid="lq-tabcm-citations">
				{#each cell.citations as cite (cite.citation_id)}
					{@const passage = citationPassage(cite)}
					<li class="lq-tabcell-details__cite">
						<div class="lq-tabcell-details__source-label">
							<strong>{documentName}</strong>{#if cite.source_page != null}<span
									>Page {cite.source_page}</span
								>{/if}
						</div>
						{#if cite.source_text}
							<blockquote class="lq-tabcell-details__passage" data-testid="lq-tabcm-source">
								{#if passage}{passage.before}<mark>{passage.match}</mark
									>{passage.after}{:else}{cite.source_text}{/if}
							</blockquote>
						{:else}
							<p class="lq-tabcell-details__empty">Source text is unavailable for this citation.</p>
						{/if}
						{#if passage}<p class="lq-tabcell-details__location">
								Highlighted text is the located source span.
							</p>{/if}
						<details class="lq-tabcell-details__more">
							<summary>Citation details</summary>
							<dl>
								<div>
									<dt>Citation</dt>
									<dd><code>{cite.citation_id}</code></dd>
								</div>
								<div>
									<dt>Document</dt>
									<dd><code>{cite.document_id}</code></dd>
								</div>
								{#if cite.chunk_id}<div>
										<dt>Chunk</dt>
										<dd><code>{cite.chunk_id}</code></dd>
									</div>{/if}
								{#if cite.verification_method}<div>
										<dt>Verification</dt>
										<dd>{cite.verification_method.replaceAll('_', ' ')}</dd>
									</div>{/if}
							</dl>
						</details>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>

<style>
	.lq-tabcell-details {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: var(--lq-space-4) var(--lq-space-5) var(--lq-space-5);
		font-size: 13.5px;
		line-height: 1.5;
		color: var(--lq-text);
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.lq-tabcell-details__title {
		margin: 0;
		font-size: 18px;
		font-weight: 700;
	}
	.lq-tabcell-details__facts {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0;
		font-size: 13px;
	}
	.lq-tabcell-details__facts > div {
		display: flex;
		justify-content: space-between;
		gap: 12px;
	}
	.lq-tabcell-details__facts dt {
		flex: none;
		color: var(--lq-text-tertiary);
	}
	.lq-tabcell-details__facts dd {
		margin: 0;
		min-width: 0;
		text-align: right;
	}
	.lq-tabcell-details__section {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.lq-tabcell-details__section--ruled {
		border-top: 1px solid var(--lq-border);
		padding-top: 14px;
	}
	.lq-tabcell-details h4 {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--lq-text-secondary);
	}
	.lq-tabcell-details p {
		margin: 0;
	}
	.lq-tabcell-details__value {
		font-weight: 600;
		white-space: pre-wrap;
	}
	.lq-tabcell-details__failed {
		padding: 0.75rem;
		background: var(--lq-warn-soft);
		border: 1px solid var(--lq-warn-border);
		border-radius: var(--lq-radius-input);
	}
	.lq-tabcell-details__error {
		margin: 0;
		padding: 0.75rem;
		background: var(--lq-surface-muted);
		border-radius: var(--lq-radius-tile);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-size: 12.5px;
	}
	.lq-tabcell-details__empty {
		color: var(--lq-text-secondary);
	}
	.lq-tabcell-details__cites {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.lq-tabcell-details__source-label {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 13px;
	}
	.lq-tabcell-details__source-label span,
	.lq-tabcell-details__location {
		color: var(--lq-text-secondary);
		font-size: 12.5px;
	}
	.lq-tabcell-details__passage {
		margin: 8px 0;
		border-left: 2px solid var(--lq-text);
		padding: 2px 0 2px 12px;
		white-space: pre-wrap;
		line-height: 1.55;
	}
	.lq-tabcell-details mark {
		background: var(--lq-accent-soft);
		color: var(--lq-text);
		font-weight: 600;
		text-decoration: underline;
		text-decoration-color: var(--lq-accent);
		text-underline-offset: 0.2em;
	}
	.lq-tabcell-details__more {
		margin-top: 6px;
		font-size: 12.5px;
	}
	.lq-tabcell-details__more summary {
		cursor: pointer;
		color: var(--lq-text-secondary);
	}
	.lq-tabcell-details__more summary:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-tabcell-details__more dl {
		display: grid;
		gap: 0.5rem;
		margin: 0.5rem 0 0;
	}
	.lq-tabcell-details__more dt {
		color: var(--lq-text-secondary);
	}
	.lq-tabcell-details__more dd {
		margin: 0;
	}
	.lq-tabcell-details code {
		font-size: 11.5px;
	}
</style>
