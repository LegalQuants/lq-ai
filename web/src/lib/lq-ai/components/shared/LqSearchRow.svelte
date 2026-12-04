<script lang="ts">
	/**
	 * LqSearchRow — a list's search box, full width, with the list's main
	 * action at its end (C48: "New skill", "New knowledge base", …):
	 *
	 *   <LqSearchRow label="Search skills" bind:value={query}>
	 *     <LqButton slot="action" on:click={newSkill}>New skill</LqButton>
	 *   </LqSearchRow>
	 *
	 * The input is `type="search"` and labelled by `label` (visually hidden;
	 * `placeholder` defaults to it). Attributes such as `name` or
	 * `data-testid` go to the input; `class` goes to the row. Pages that put
	 * their main action in the page header (All matters, All chats) leave the
	 * `action` slot empty.
	 */
	import { IconSearch } from '@tabler/icons-svelte';

	export let label: string;
	export let value = '';
	export let placeholder: string | undefined = undefined;
	let klass = '';
	export { klass as class };
</script>

<div class="lq-search-row {klass}">
	<label class="lq-search-field">
		<IconSearch size={16} stroke={1.75} aria-hidden="true" />
		<span class="lq-search-label">{label}</span>
		<input
			{...$$restProps}
			type="search"
			class="lq-search-input"
			placeholder={placeholder ?? label}
			bind:value
			on:input
			on:change
			on:keydown
		/>
	</label>
	{#if $$slots.action}
		<div class="lq-search-action"><slot name="action" /></div>
	{/if}
</div>

<style>
	.lq-search-row {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
	}

	.lq-search-field {
		flex: 1;
		min-width: 0;
		height: 38px;
		box-sizing: border-box;
		display: flex;
		align-items: center;
		gap: var(--lq-space-2, 8px);
		padding: 0 14px;
		border: 1px solid var(--lq-border, #e4e4e7);
		/* An input: 12 px (DESIGN.md rounded.input), not the boards' pill. */
		border-radius: var(--lq-radius-input, 12px);
		background: var(--lq-raised, #ffffff);
		color: var(--lq-text-tertiary, #65676f);
		cursor: text;
	}
	.lq-search-field:focus-within {
		outline: 2px solid var(--lq-accent, #111114);
		outline-offset: 2px;
	}

	.lq-search-label {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	.lq-search-input {
		flex: 1;
		min-width: 0;
		padding: 0;
		border: 0;
		outline: none;
		background: transparent;
		font: inherit;
		font-size: 14px;
		color: var(--lq-text, #111114);
	}
	.lq-search-input::placeholder {
		color: var(--lq-text-tertiary, #65676f);
	}

	.lq-search-action {
		display: flex;
		flex: none;
		align-items: center;
	}
</style>
