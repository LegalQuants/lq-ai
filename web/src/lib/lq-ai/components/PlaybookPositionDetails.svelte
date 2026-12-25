<script lang="ts">
	/**
	 * One position of a playbook result, shown in the right sidebar when it is
	 * selected (board #17; C19; interface-redesign P2.6). It carries exactly
	 * what the row used to expand in place: severity, outcome and confidence,
	 * the contract's clause, the justification, the suggested redline and the
	 * cited chunk ids. Everything is the run's own record, rendered as plain
	 * text (nothing here is markdown or HTML).
	 *
	 * Not here, and why (forks for the maintainer): the board's "Your
	 * standard" and "Redline strategy" would come from the playbook as it is
	 * now, which may have changed since the run; the clause link needs a
	 * clause reference the result does not carry; "Ask about this in a chat"
	 * is a new action.
	 */
	import type { PlaybookPositionResult } from '../types';
	import {
		positionMetaLine,
		positionName,
		severityBars,
		severityLabel
	} from '../playbooks/playbookResult';

	export let position: PlaybookPositionResult;
</script>

<div class="lq-pbp" data-testid="lq-pbx-position-details" data-position-id={position.position_id}>
	<div class="lq-pbp-head">
		<h3 class="lq-pbp-name">{positionName(position)}</h3>
		<p class="lq-pbp-meta" data-testid="lq-pbx-position-meta">{positionMetaLine(position)}</p>
		<span class="lq-pbp-bars" aria-hidden="true" title={severityLabel(position.severity_if_missing)}
			>{#each [1, 2, 3, 4] as n (n)}<span
					class="lq-pbp-bar"
					class:lq-pbp-bar-on={n <= severityBars(position.severity_if_missing)}
				></span>{/each}</span
		>
	</div>

	{#if position.matched_text}
		<section class="lq-pbp-section">
			<h4 class="lq-pbp-label">The contract says</h4>
			<blockquote class="lq-pbp-quote">{position.matched_text}</blockquote>
		</section>
	{/if}

	<section class="lq-pbp-section">
		<h4 class="lq-pbp-label">Justification</h4>
		<p class="lq-pbp-text">{position.justification}</p>
	</section>

	{#if position.redline}
		<section class="lq-pbp-section" data-testid="lq-pbx-redline">
			<h4 class="lq-pbp-label">Suggested redline</h4>
			<p class="lq-pbp-redline lq-pbp-redline-old">
				<span class="lq-pbp-redline-tag">Replace</span><del>{position.redline.old_text}</del>
			</p>
			<p class="lq-pbp-redline lq-pbp-redline-new">
				<span class="lq-pbp-redline-tag">With</span><ins>{position.redline.new_text}</ins>
			</p>
			<p class="lq-pbp-note">{position.redline.justification}</p>
		</section>
	{/if}

	{#if position.cited_chunk_ids.length > 0}
		<section class="lq-pbp-section">
			<h4 class="lq-pbp-label">Cited chunks</h4>
			<div class="lq-pbp-chunks">
				{#each position.cited_chunk_ids as chunkId (chunkId)}
					<code class="lq-pbp-chunk">{chunkId}</code>
				{/each}
			</div>
		</section>
	{/if}
</div>

<style>
	.lq-pbp {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-5);
		/* The sidebar's body has no padding of its own (as SkillDetailsPanel). */
		padding: var(--lq-space-4) var(--lq-space-5) var(--lq-space-5);
		min-width: 0;
		overflow-wrap: break-word;
	}
	.lq-pbp-head {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-1);
	}
	.lq-pbp-name {
		margin: 0;
		font-size: 17px;
		font-weight: 600;
		line-height: 1.3;
		color: var(--lq-text);
	}
	.lq-pbp-meta {
		margin: 0;
		font-size: 13px;
		color: var(--lq-text-tertiary);
	}
	.lq-pbp-bars {
		display: inline-flex;
		align-items: flex-end;
		gap: 2px; /* the board's bar gap; not on the scale */
		height: 12px;
		margin-top: var(--lq-space-1);
	}
	.lq-pbp-bar {
		width: 3px; /* bar width from the board */
		border-radius: var(--lq-radius-pill);
		background: var(--lq-border-strong);
	}
	.lq-pbp-bar:nth-child(1) {
		height: 4px;
	}
	.lq-pbp-bar:nth-child(2) {
		height: 7px;
	}
	.lq-pbp-bar:nth-child(3) {
		height: 10px;
	}
	.lq-pbp-bar:nth-child(4) {
		height: 12px;
	}
	.lq-pbp-bar-on {
		background: var(--lq-text);
	}
	.lq-pbp-section {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}
	.lq-pbp-label {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--lq-text-tertiary);
	}
	.lq-pbp-text,
	.lq-pbp-note {
		margin: 0;
		font-size: 13.5px;
		line-height: 1.5;
		color: var(--lq-text);
		white-space: pre-wrap;
	}
	.lq-pbp-note {
		font-size: 13px;
		color: var(--lq-text-secondary);
	}
	.lq-pbp-quote {
		margin: 0;
		padding: var(--lq-space-2) var(--lq-space-3);
		border-left: 3px solid var(--lq-border-strong);
		background: var(--lq-inset);
		border-radius: 0 var(--lq-radius-input) var(--lq-radius-input) 0;
		font-size: 13.5px;
		line-height: 1.5;
		color: var(--lq-text);
		white-space: pre-wrap;
	}
	/* Red marks errors only (C26): the redline is ink, struck through and
	   underlined, each with its word. */
	.lq-pbp-redline {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 13.5px;
		line-height: 1.5;
		color: var(--lq-text);
		white-space: pre-wrap;
	}
	.lq-pbp-redline-tag {
		font-size: 11.5px;
		font-weight: 600;
		color: var(--lq-text-tertiary);
	}
	.lq-pbp-redline del {
		color: var(--lq-text-secondary);
		text-decoration: line-through;
	}
	.lq-pbp-redline ins {
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 2px;
	}
	.lq-pbp-chunks {
		display: flex;
		flex-wrap: wrap;
		gap: var(--lq-space-1);
	}
	.lq-pbp-chunk {
		font-size: 12px;
		padding: 2px var(--lq-space-2);
		background: var(--lq-inset);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-input);
		overflow-wrap: anywhere;
	}
</style>
