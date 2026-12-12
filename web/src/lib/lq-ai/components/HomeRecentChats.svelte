<script lang="ts">
	/**
	 * The chats you started most recently, on Home. No board draws this list; it stays where main
	 * has it, restyled (common brief rule 8). It is one page of the caller's own chats, newest
	 * started first (the api's order), so it says so and shows when each was started, not a
	 * "recent activity" Home does not know. The rows keep main's `a.chat-row` and `.chat-title`.
	 */
	import type { Chat } from '../types';
	import { ALL_CHATS_HREF } from '../nav';
	import { chatHref } from '../run/links';
	import { chatTitle } from '../chat/chatsList';
	import { listDate } from '../lists/updated';
	import { fullDate } from '../home/home';

	export let state: 'loading' | 'ready' | 'error';
	export let chats: Chat[] = [];
	export let now: number = Date.now();
</script>

<section class="lq-home-section" aria-labelledby="lq-home-chats-title" data-testid="lq-home-chats">
	<div class="lq-home-section-head">
		<h2 id="lq-home-chats-title">Chats you started most recently</h2>
		<a class="lq-home-all" href={ALL_CHATS_HREF} data-testid="lq-home-all-chats">All chats</a>
	</div>
	{#if state === 'loading'}
		<p class="lq-home-note">Loading…</p>
	{:else if state === 'error'}
		<p class="lq-home-alert" role="alert">Couldn't load your chats. Reload the page to try again.</p>
	{:else if chats.length === 0}
		<p class="lq-home-note">No chats yet. <a href="/lq-ai/chats">Start one</a></p>
	{:else}
		<ul class="lq-home-chat-list">
			{#each chats as chat (chat.id)}
				<li>
					<a href={chatHref(chat.id)} class="chat-row">
						<span class="chat-title">{chatTitle(chat)}</span>
						<span class="chat-date">
							Started <time datetime={chat.created_at}
								><span aria-hidden="true">{listDate(chat.created_at, now)}</span><span class="sr-only"
									>{fullDate(chat.created_at)}</span
								></time
							>
						</span>
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.lq-home-chat-list {
		list-style: none;
		margin: 0;
		padding: 0;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-raised);
		overflow: hidden;
	}
	.lq-home-chat-list li + li {
		border-top: 1px solid var(--lq-border);
	}
	.chat-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--lq-space-3);
		padding: var(--lq-space-2) var(--lq-space-3);
		color: var(--lq-text);
		text-decoration: none;
		font-size: 13.5px;
	}
	.chat-row:hover {
		background: var(--lq-surface-muted);
	}
	.chat-row:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: -2px;
	}
	.chat-title {
		min-width: 0;
		flex: 1;
		overflow-wrap: break-word;
	}
	.chat-date {
		flex: none;
		font-size: 12px;
		color: var(--lq-text-tertiary);
	}
	@media (max-width: 480px) {
		.chat-row {
			flex-direction: column;
			gap: 2px; /* title and date read as one item when stacked */
		}
	}
</style>
