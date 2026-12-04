<script lang="ts">
	/**
	 * The getting-started card on Home (board #02, C25), drawn from what the page knows: each step
	 * done or not, and a Hide button. No "N of 5 done" count or progress bar: two steps are read
	 * from flags nothing sets yet (see `../home/home.ts`), so a count would understate.
	 */
	import { IconArrowRight, IconCheck, IconX } from '@tabler/icons-svelte';
	import { CHECKLIST_STEPS } from '../home/home';

	/** Which steps are done, by step id. */
	export let done: Record<string, boolean>;
	/** Hide the card for this account in this browser. */
	export let onHide: () => void = () => undefined;
</script>

<section class="lq-home-checklist" aria-labelledby="lq-home-checklist-title" data-testid="lq-home-checklist">
	<div class="lq-home-checklist-head">
		<h2 id="lq-home-checklist-title">Getting started</h2>
		<button
			type="button"
			class="lq-home-checklist-hide"
			aria-label="Hide getting started"
			title="Hide getting started"
			data-testid="lq-home-checklist-hide"
			on:click={onHide}
		>
			<IconX size={14} stroke={2} aria-hidden="true" />
		</button>
	</div>
	<ul>
		{#each CHECKLIST_STEPS as step (step.id)}
			{@const isDone = !!done[step.id]}
			<li class="lq-home-step" class:lq-home-step-done={isDone} data-step={step.id}>
				<span class="lq-home-step-mark" aria-hidden="true">
					{#if isDone}<IconCheck size={12} stroke={3} />{/if}
				</span>
				<span class="lq-home-step-label">
					{step.label}{#if isDone}<span class="sr-only">, done</span>{/if}
				</span>
				{#if isDone}
					<span class="lq-home-step-state" aria-hidden="true">Done</span>
				{:else}
					<a class="lq-home-step-cta" href={step.href}
						>{step.cta}<IconArrowRight size={13} stroke={2} aria-hidden="true" /></a
					>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	.lq-home-checklist {
		width: 100%;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-list);
		background: var(--lq-raised);
		overflow: hidden;
	}
	.lq-home-checklist-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--lq-space-4);
		padding: var(--lq-space-3) var(--lq-space-4);
		border-bottom: 1px solid var(--lq-border);
	}
	h2 {
		margin: 0;
		/* ADR 0045 §4: section header titles are 14.5 px. */
		font-size: 14.5px;
		font-weight: 600;
		color: var(--lq-text);
	}
	.lq-home-checklist-hide {
		/* 28 px: the board's close button. */
		width: 28px;
		height: 28px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: none;
		border-radius: var(--lq-radius-pill);
		background: transparent;
		color: var(--lq-text-tertiary);
		cursor: pointer;
		flex: none;
	}
	.lq-home-checklist-hide:hover {
		background: var(--lq-surface-muted);
		color: var(--lq-text);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.lq-home-step {
		display: flex;
		align-items: center;
		gap: var(--lq-space-3);
		padding: var(--lq-space-3) var(--lq-space-4);
		border-bottom: 1px solid var(--lq-border);
		font-size: 14px;
		color: var(--lq-text);
	}
	.lq-home-step:last-child {
		border-bottom: none;
	}
	.lq-home-step-mark {
		/* 18 px: the board's step circle. */
		width: 18px;
		height: 18px;
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 1.5px solid var(--lq-text-tertiary);
		border-radius: var(--lq-radius-pill);
		box-sizing: border-box;
	}
	.lq-home-step-done .lq-home-step-mark {
		border-color: var(--lq-text);
		background: var(--lq-text);
		color: var(--lq-canvas);
	}
	.lq-home-step-label {
		flex: 1;
		min-width: 0;
		overflow-wrap: break-word;
	}
	.lq-home-step-done .lq-home-step-label {
		color: var(--lq-text-tertiary);
		text-decoration: line-through;
	}
	.lq-home-step-state {
		font-size: 12.5px;
		color: var(--lq-text-tertiary);
		flex: none;
	}
	.lq-home-step-cta {
		display: inline-flex;
		align-items: center;
		gap: var(--lq-space-1);
		font-size: 13px;
		font-weight: 500;
		color: var(--lq-text);
		text-decoration: none;
		flex: none;
		border-radius: var(--lq-radius-tile);
	}
	.lq-home-step-cta:hover {
		text-decoration: underline;
	}
	.lq-home-checklist-hide:focus-visible,
	.lq-home-step-cta:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	@media (max-width: 480px) {
		.lq-home-step {
			flex-wrap: wrap;
		}
		/* The label takes the rest of the first line, so its words never break mid-way; the
		   link or "Done" drops below it. */
		.lq-home-step-label {
			flex: 1 1 calc(100% - 18px - var(--lq-space-3));
		}
		.lq-home-step-cta,
		.lq-home-step-state {
			/* Under the label: the 18 px step circle plus the row gap. */
			margin-left: calc(18px + var(--lq-space-3));
		}
	}
</style>
