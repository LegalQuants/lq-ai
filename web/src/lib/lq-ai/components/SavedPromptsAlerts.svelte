<script lang="ts">
	/**
	 * The Saved prompts page's errors (interface redesign P2.6): a failed load,
	 * delete, promote or "Use in chat". One `role="alert"` at a time
	 * (`alertRoles`): the first error shown is the alert, any other beside it is
	 * a polite status. Delete and promote errors take focus after their action
	 * (the menu has closed), so they are focusable. A "Use in chat" whose chat
	 * was created without its text links to that chat.
	 */
	import type { Chat } from '$lib/lq-ai/types';
	import { chatHref } from '$lib/lq-ai/run/links';
	import { alertRoles } from '$lib/lq-ai/savedPrompts/savedPromptsFlow';

	export let loadError: string | null = null;
	export let deleteError: string | null = null;
	export let promoteError: string | null = null;
	export let useError: string | null = null;
	/** The chat created by "Use in chat" without its text, or null. */
	export let useStranded: Chat | null = null;

	$: [loadRole, deleteRole, promoteRole, useRole] = alertRoles([
		loadError,
		deleteError,
		promoteError,
		useError
	]);
</script>

{#if loadError}
	<p class="lq-spa-alert" role={loadRole} data-testid="lq-ai-saved-prompts-error">
		Couldn't load saved prompts: {loadError}
	</p>
{/if}
{#if deleteError}
	<p
		class="lq-spa-alert"
		role={deleteRole}
		tabindex="-1"
		data-testid="lq-ai-saved-prompts-delete-error"
	>
		Couldn't delete the prompt: {deleteError}
	</p>
{/if}
{#if promoteError}
	<p
		class="lq-spa-alert"
		role={promoteRole}
		tabindex="-1"
		data-testid="lq-ai-saved-prompt-promote-error"
	>
		{promoteError}
	</p>
{/if}
{#if useError}
	<p class="lq-spa-alert" role={useRole} data-testid="lq-ai-saved-prompts-use-error">
		{useError}
		{#if useStranded}<a href={chatHref(useStranded.id)} data-testid="lq-ai-saved-prompts-use-chat"
				>Open the new chat</a
			>{/if}
	</p>
{/if}

<style>
	.lq-spa-alert {
		margin: 0;
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-error-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		font-size: 14px;
		overflow-wrap: break-word;
	}
	.lq-spa-alert a {
		color: inherit;
		text-decoration: underline;
	}
</style>
