<script lang="ts">
	/**
	 * /lq-ai/saved-prompts — standalone Saved Prompts surface (D7
	 * deliverable per the M1 frontend design spec).
	 *
	 * Wraps `SavedPromptsPanel` (the in-chat side panel) with `alwaysOpen`
	 * + `insertLabel="Use in chat"` so users get a full-width browseable
	 * list rather than the compressed side-of-composer view. Same CRUD,
	 * promote-to-skill, and export-as-SKILL.md affordances.
	 *
	 * "Use in chat" starts a new chat outside any matter (as All chats' "New
	 * chat" does), leaves the prompt for that chat only (`chat/composerPrefill`,
	 * session storage, never the address) and opens it, where it fills the
	 * message box, unsent (P2.3; it used to wait for whichever chat opened next).
	 */
	import { onDestroy } from 'svelte';
	import { getCurrentUser } from '$lib/lq-ai/auth/store';
	import { goto } from '$app/navigation';
	import { createListedChat } from '$lib/lq-ai/chat/selection';
	import { stashComposerPrefill } from '$lib/lq-ai/chat/composerPrefill';
	import { startChatOnce, singleFlight } from '$lib/lq-ai/chat/startChat';
	import { chatHref } from '$lib/lq-ai/run/links';
	import SavedPromptsPanel from '$lib/lq-ai/components/SavedPromptsPanel.svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';

	let alive = true;
	onDestroy(() => { alive = false; });
	let useError: string | null = null;
	const useInChat = singleFlight(async (text: string): Promise<void> => {
		useError = null;
		try {
			const result = await startChatOnce('saved-prompts', {
				current: () => alive,
				create: () => createListedChat(null),
				stash: (chatId) => stashComposerPrefill(chatId, text, getCurrentUser()?.id),
				open: (chat) => goto(chatHref(chat.id))
			});
			if (!alive) return;
			if (result.kind === 'failed') throw result.error;
			if (result.kind === 'stranded')
				useError = 'A chat was started, but this browser would not carry the prompt to it.';
		} catch (e) {
			useError = `Couldn't start a chat: ${e instanceof Error ? e.message : 'unknown error'}`;
		}
	});

	// The page title in the shell header (interface-redesign S2-2).
	usePageShell({ title: 'Saved prompts' });
</script>

<main class="lq-saved-prompts-page" data-testid="lq-ai-saved-prompts-page">
	<header class="lq-page-header">
		<LqText as="p" size="14" tone="secondary" class="lq-page-intro">
			Reusable prompt fragments scoped to your account. Insert into a chat,
			edit them in place, or promote one to a skill when a fragment outgrows
			its prompt and starts deserving inputs / examples / a versioned home.
		</LqText>
	</header>

	{#if useError}<p class="lq-saved-prompts-error" role="alert">{useError}</p>{/if}
	<SavedPromptsPanel alwaysOpen insertLabel="Use in chat" onInsert={(text) => void useInChat(text)} />
</main>

<style>
	.lq-saved-prompts-error {
		margin: 0 0 var(--lq-space-3);
		padding: var(--lq-space-2) var(--lq-space-3);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		border: 1px solid var(--lq-error-border);
		color: var(--lq-error-text);
		font-size: 13px;
	}
	.lq-saved-prompts-page {
		padding: var(--lq-space-6);
		max-width: 920px;
		margin: 0 auto;
	}
	.lq-page-header {
		margin-bottom: var(--lq-space-5);
	}
	.lq-page-header :global(.lq-page-intro) {
		margin-top: var(--lq-space-2);
		max-width: 60ch;
	}
</style>
