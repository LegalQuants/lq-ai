<script lang="ts">
	/**
	 * The one alert under a box that opens a new chat (Home, the matter page): why the chat did
	 * not open, and, when it was created without its text, a link to it.
	 */
	import type { Chat } from '../types';
	import { chatHref } from '../run/links';

	export let error: string | null;
	export let stranded: Chat | null = null;
	export let testId: string | undefined = undefined;
</script>

{#if error}
	<p class="lq-box-start-alert" role="alert" data-testid={testId}>
		{error}
		{#if stranded}<a href={chatHref(stranded.id)}>Open the new chat</a>{/if}
	</p>
{/if}

<style>
	.lq-box-start-alert {
		margin: 0;
		padding: var(--lq-space-2) var(--lq-space-3);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		border: 1px solid var(--lq-error-border);
		color: var(--lq-error-text);
		font-size: 13px;
	}
	.lq-box-start-alert a {
		color: inherit;
		text-decoration: underline;
	}
</style>
