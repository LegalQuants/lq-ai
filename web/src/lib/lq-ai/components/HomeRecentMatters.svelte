<script lang="ts">
	/**
	 * "Recently updated matters" on Home (board #03, C23): cards with the description, what the
	 * matter holds and its governance marks (the privileged lock, the tier floor). Archived
	 * matters and the try-it sandbox are not listed (`../home/home.ts`). Drawn from props, so
	 * every state renders on the server.
	 */
	import { IconLock } from '@tabler/icons-svelte';
	import type { Project } from '../types';
	import { matterHref, tierFloorLabel } from '../matters/mattersList';
	import { listDate } from '../lists/updated';
	import { fullDate, matterCardContents } from '../home/home';

	export let state: 'loading' | 'ready' | 'error';
	/** Already picked and ordered (`recentlyUpdatedMatters`). */
	export let matters: Project[] = [];
	export let now: number = Date.now();
</script>

<section class="lq-home-section" aria-labelledby="lq-home-matters-title" data-testid="lq-home-matters">
	<div class="lq-home-section-head">
		<h2 id="lq-home-matters-title">Recently updated matters</h2>
		<a class="lq-home-all" href="/lq-ai/matters" data-testid="lq-home-all-matters">All matters</a>
	</div>
	{#if state === 'loading'}
		<p class="lq-home-note">Loading…</p>
	{:else if state === 'error'}
		<p class="lq-home-alert" role="alert">Couldn't load your matters. Reload the page to try again.</p>
	{:else if matters.length === 0}
		<p class="lq-home-note">
			No matters yet. <a href="/lq-ai/matters">Start a matter</a>
		</p>
	{:else}
		<ul class="lq-home-matter-cards">
			{#each matters as matter (matter.id)}
				{@const tier = tierFloorLabel(matter.minimum_inference_tier)}
				<li>
					<a class="lq-home-matter-card" href={matterHref(matter.id)} data-testid="lq-home-matter-card">
						<span class="lq-home-matter-name">
							<span class="lq-home-matter-title">{matter.name}</span>
							{#if matter.privileged}
								<span class="lq-home-matter-lock">
									<IconLock size={13} stroke={2} aria-hidden="true" /><span class="lq-sr">, privileged</span>
								</span>
							{/if}
						</span>
						{#if matter.description}
							<span class="lq-home-matter-desc">{matter.description}</span>
						{/if}
						<span class="lq-home-matter-meta">
							{matterCardContents(matter)}{#if tier}{' · '}<span class="lq-home-matter-tier">{tier}</span>{/if}
						</span>
						<span class="lq-home-matter-meta">
							Updated <time datetime={matter.updated_at}
								><span aria-hidden="true">{listDate(matter.updated_at, now)}</span><span class="lq-sr"
									>{fullDate(matter.updated_at)}</span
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
	.lq-home-matter-cards {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--lq-space-3);
	}
	.lq-home-matter-cards li {
		display: flex;
		min-width: 0;
	}
	.lq-home-matter-card {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 6px; /* the board's card gap; between the 4 and 8 steps */
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-raised);
		color: var(--lq-text);
		text-decoration: none;
	}
	.lq-home-matter-card:hover {
		border-color: var(--lq-text-tertiary);
	}
	.lq-home-matter-card:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-home-matter-name {
		display: flex;
		align-items: flex-start;
		gap: 6px; /* the board's gap between the name and the lock */
		font-size: 13.5px;
		font-weight: 600;
		line-height: 1.35;
	}
	.lq-home-matter-title {
		min-width: 0;
		overflow-wrap: break-word;
	}
	.lq-home-matter-lock {
		color: var(--lq-governance);
		flex: none;
		/* 2 px: sets the 13 px lock on the first line's cap height. */
		margin-top: 2px;
		display: inline-flex;
	}
	.lq-home-matter-desc {
		font-size: 12.5px;
		line-height: 1.45;
		color: var(--lq-text-secondary);
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: break-word;
	}
	.lq-home-matter-meta {
		font-size: 12px;
		color: var(--lq-text-tertiary);
	}
	.lq-home-matter-tier {
		color: var(--lq-governance);
	}
	@media (max-width: 720px) {
		.lq-home-matter-cards {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
