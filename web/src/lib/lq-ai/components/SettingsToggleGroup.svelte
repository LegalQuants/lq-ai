<script lang="ts">
	import LqText from './shared/LqText.svelte';
	export let label: string;
	export let description: string;
	export let value: string;
	export let options: { value: string; label: string; description?: string }[];
	export let onChange: (v: string) => void;

	$: name = label.replace(/\s+/g, '-').toLowerCase();
</script>

<fieldset class="stg-fieldset">
	<LqText as="legend" size="16" weight="semibold" tone="primary" class="stg-legend">{label}</LqText>
	{#if description}
		<LqText as="p" size="12" tone="secondary" class="stg-desc">{description}</LqText>
	{/if}
	<div class="stg-options">
		{#each options as opt}
			<label class="stg-option" class:stg-option--selected={value === opt.value}>
				<input
					type="radio"
					{name}
					value={opt.value}
					checked={value === opt.value}
					on:change={() => onChange(opt.value)}
					class="stg-radio"
				/>
				<span class="stg-option-body">
					<LqText as="span" size="13.5" weight="semibold" tone="primary" class="stg-option-label">{opt.label}</LqText>
					{#if opt.description}
						<LqText as="span" size="12" tone="secondary" class="stg-option-desc">{opt.description}</LqText>
					{/if}
				</span>
			</label>
		{/each}
	</div>
</fieldset>

<style>
	.stg-fieldset {
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		padding: var(--lq-space-4);
		margin-bottom: var(--lq-space-5);
		background: var(--lq-raised);
	}

	.stg-fieldset :global(.stg-legend) {
		padding: 0 var(--lq-space-2);
	}

	.stg-fieldset :global(.stg-desc) {
		margin: 0 0 var(--lq-space-3) 0;
	}

	.stg-options {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}

	.stg-option {
		display: flex;
		align-items: flex-start;
		gap: var(--lq-space-3);
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-input);
		cursor: pointer;
		/* On the card: an unselected option takes the card's own fill, so it does
		   not look sunken in dark, where the inset grey is darker than the card. */
		background: transparent;
		transition: border-color 0.12s, background 0.12s;
	}

	.stg-option:hover {
		border-color: var(--lq-accent-border);
		background: var(--lq-surface-hover);
	}

	/* The chosen option is filled with the selection neutral. */
	.stg-option--selected,
	.stg-option--selected:hover {
		border-color: var(--lq-accent);
		background: var(--lq-selected);
	}

	.stg-radio {
		margin-top: 2px;
		accent-color: var(--lq-accent);
		flex-shrink: 0;
	}

	.stg-option-body {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-1);
	}
</style>
