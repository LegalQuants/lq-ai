<script lang="ts">
	/**
	 * /lq-ai/chats — the chat screen, or All chats when no chat is open (P2.3).
	 *
	 *   ?id={chatId}       — opens that chat in <ChatPanel>
	 *   (no id)            — All chats, the list page (board #04); `?view=all`, the sidebar's
	 *                        All chats link, lands here too
	 *   ?project_id={id}   — All chats listing that matter's chats
	 *
	 * PR6b — MCP connect-on-demand return. When a tool-gate "Connect" redirect
	 * (ChatPanel.connectMcp → gateway authorize URL) completes, PR4d lands back
	 * here with `?mcp_connected` (or `?mcp_error&server=`). We surface a banner
	 * with a Continue button that re-sends the last user message so the paused
	 * turn resumes, then strip the query so a refresh doesn't re-trigger it.
	 */
	import { onDestroy, onMount, tick } from 'svelte';
	import { get } from 'svelte/store';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import ChatPanel from '$lib/lq-ai/components/ChatPanel.svelte';
	import AllChats from '$lib/lq-ai/components/AllChats.svelte';
	import { createArrivalAnnouncer } from '$lib/lq-ai/chat/arrival';
	import { activeChatStore } from '$lib/lq-ai/stores';
	import { parseOAuthReturn } from '$lib/lq-ai/chat/toolGate';

	$: initialChatId = $page.url.searchParams.get('id') || undefined;
	$: matterParam = $page.url.searchParams.get('project_id') || undefined;

	// The open chat's title, only while it is the chat the address names.
	$: chatTitle =
		initialChatId && $activeChatStore?.id === initialChatId ? $activeChatStore.title : null;
	$: pageTitle = chatTitle ? `${chatTitle} · LQ.AI` : 'LQ.AI';

	// Said after a tick: the live region has to be on the page, empty, before its text changes.
	let announcement = '';
	const announceArrival = createArrivalAnnouncer(
		(text) => void tick().then(() => (announcement = text))
	);
	$: announceArrival(initialChatId, chatTitle);
	// Leaving does not put the title back by itself, and the next page may set none. A title the
	// next page has already set is left alone.
	onDestroy(() => {
		if (typeof document !== 'undefined' && document.title === pageTitle) document.title = 'LQ.AI';
	});

	let chatPanel: ChatPanel | null = null;
	let mcpReturn: { status: 'connected' | 'error'; server: string | null } | null = null;

	onMount(() => {
		const r = parseOAuthReturn(get(page).url.searchParams);
		if (r.status === 'none') return;
		mcpReturn = { status: r.status, server: r.server };
		// Strip the OAuth-return params so a refresh doesn't re-trigger the banner.
		const url = new URL(get(page).url);
		url.searchParams.delete('mcp_connected');
		url.searchParams.delete('mcp_error');
		url.searchParams.delete('server');
		void goto(url.pathname + url.search, {
			replaceState: true,
			noScroll: true,
			keepFocus: true
		});
	});

	function continueAfterConnect(): void {
		chatPanel?.resendLastUserMessage();
		mcpReturn = null;
	}
</script>

<svelte:head>
	<title>{pageTitle}</title>
</svelte:head>

<div class="sr-only" role="status" aria-live="polite" data-testid="lq-ai-chat-arrival">
	{announcement}
</div>

{#if mcpReturn?.status === 'connected'}
	<div
		class="flex items-center gap-3 px-4 py-2 text-sm lq-t-success-bg border-b lq-t-success-border lq-t-success"
		data-testid="mcp-return-connected"
	>
		<span>Connected{mcpReturn.server ? ` to ${mcpReturn.server}` : ''}.</span>
		<button
			type="button"
			class="lq-banner-primary"
			data-testid="mcp-continue"
			on:click={continueAfterConnect}
		>
			Continue
		</button>
		<button type="button" class="lq-banner-dismiss" on:click={() => (mcpReturn = null)}>
			Dismiss
		</button>
	</div>
{:else if mcpReturn?.status === 'error'}
	<div
		class="flex items-center gap-3 px-4 py-2 text-sm lq-t-error-bg border-b lq-t-error-border lq-t-error-strong"
		data-testid="mcp-return-error"
	>
		<span>Couldn't connect{mcpReturn.server ? ` ${mcpReturn.server}` : ''} — try again.</span>
		<button type="button" class="lq-banner-dismiss" on:click={() => (mcpReturn = null)}>
			Dismiss
		</button>
	</div>
{/if}

{#if initialChatId}
	<ChatPanel bind:this={chatPanel} {initialChatId} />
{:else}
	<!-- Keyed: following the sidebar's All chats link from a matter's list starts it afresh. -->
	{#key matterParam}
		<AllChats initialMatter={matterParam} />
	{/key}
{/if}

<style>
	.lq-banner-primary {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 0;
		padding: 3px 10px;
		border-radius: var(--lq-radius-pill);
		cursor: pointer;
		font-size: 12px;
	}
	.lq-banner-primary:hover {
		opacity: 0.85;
	}
	.lq-banner-dismiss {
		background: transparent;
		color: inherit;
		border: 0;
		padding: 3px 8px;
		cursor: pointer;
		font-size: 12px;
		text-decoration: underline;
	}

	/* Colour tokens replacing Tailwind palette utilities (S1-1b). */
	.lq-t-error-bg {
		background-color: var(--lq-error-bg);
	}
	.lq-t-error-border {
		border-color: var(--lq-error-border);
	}
	.lq-t-error-strong {
		color: var(--lq-error-text);
	}
	.lq-t-success {
		color: var(--lq-success);
	}
	.lq-t-success-bg {
		background-color: var(--lq-success-bg);
	}
	.lq-t-success-border {
		border-color: var(--lq-success-border);
	}
</style>
