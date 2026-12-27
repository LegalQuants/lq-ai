<script lang="ts">
	/**
	 * /lq-ai/playbooks — the Playbooks list under Customise (board #15; C45,
	 * C48; interface-redesign P2.6). A search row with "Generate from prior
	 * agreements" at its end, the not-legal-advice note (F4, retained by committee ruling),
	 * one sentence on what Apply does, then the list (`PlaybookList`).
	 *
	 * The page makes the call it made before, `GET /playbooks`; the search
	 * works on the loaded list on the client. "Apply" opens the same execute
	 * dialog (`PlaybookExecuteModal`, unchanged), which owns the cost preview,
	 * the document choice and the one `POST /playbooks/{id}/execute`.
	 */
	import { onMount, tick } from 'svelte';
	import { IconSparkles } from '@tabler/icons-svelte';

	import { listPlaybooks } from '$lib/lq-ai/api/playbooks';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import { auth } from '$lib/lq-ai/auth/store';
	import PlaybookDisclaimerBanner from '$lib/lq-ai/components/PlaybookDisclaimerBanner.svelte';
	import PlaybookExecuteModal from '$lib/lq-ai/components/PlaybookExecuteModal.svelte';
	import PlaybookList from '$lib/lq-ai/components/PlaybookList.svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqSearchRow from '$lib/lq-ai/components/shared/LqSearchRow.svelte';
	import { APPLY_EXPLAINED } from '$lib/lq-ai/playbooks/playbooksList';
	import type { Playbook } from '$lib/lq-ai/types';

	import { sortPlaybooksByName } from './page-helpers';

	let playbooks: Playbook[] = [];
	let loading = false;
	let listError: string | null = null;

	let selectedPlaybook: Playbook | null = null;
	/** The Apply button that opened the dialog: focus goes back there when it closes. */
	let applyOpener: HTMLElement | null = null;

	let query = '';

	async function load(): Promise<void> {
		loading = true;
		listError = null;
		try {
			const fetched = await listPlaybooks();
			playbooks = sortPlaybooksByName(fetched);
		} catch (err) {
			listError = err instanceof LQAIApiError ? err.message : 'Failed to load playbooks.';
		} finally {
			loading = false;
		}
	}

	function openExecute(p: Playbook, opener: HTMLElement | null = null): void {
		applyOpener = opener;
		selectedPlaybook = p;
	}

	async function closeExecute(): Promise<void> {
		selectedPlaybook = null;
		const opener = applyOpener;
		applyOpener = null;
		await tick();
		if (opener?.isConnected) opener.focus();
	}

	async function clearSearch(): Promise<void> {
		query = '';
		await tick();
		document.querySelector<HTMLElement>('[data-testid="lq-playbooks-search"]')?.focus();
	}

	onMount(load);

	// The header title is the Customise layout's (P2.4a): the list pages show
	// "Customise" over the tab row, as the boards draw them.
</script>

<svelte:head>
	<title>Playbooks · LQ.AI</title>
</svelte:head>

<!-- Width and outer padding come from the Customise column (CustomisePage, P2.4a). -->
<div class="lq-playbooks" data-testid="lq-playbooks-page">
	<LqSearchRow
		label="Search playbooks"
		bind:value={query}
		class="lq-playbooks-search"
		data-testid="lq-playbooks-search"
	>
		<a
			slot="action"
			href="/lq-ai/playbooks/easy"
			class="lq-playbooks-cta"
			data-testid="lq-playbooks-generate-cta"
			><IconSparkles size={14} stroke={1.75} aria-hidden="true" />Generate from prior agreements</a
		>
	</LqSearchRow>

	<PlaybookDisclaimerBanner />

	<!-- What Apply does, before anyone presses it (the old subtitle, shortened). -->
	<LqText as="p" size="13.5" tone="secondary" data-testid="lq-playbooks-apply-explained"
		>{APPLY_EXPLAINED}</LqText
	>

	<PlaybookList
		{playbooks}
		{query}
		{loading}
		{listError}
		userId={$auth.user?.id ?? null}
		onApply={openExecute}
		onClearSearch={() => void clearSearch()}
	/>

	{#if selectedPlaybook}
		<PlaybookExecuteModal playbook={selectedPlaybook} on:close={closeExecute} />
	{/if}
</div>

<style>
	.lq-playbooks {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		min-width: 0;
	}
	/* The board's 38 px pill with a 6 px icon gap and 14 px sides, as the
	   other Customise tabs' buttons; none of the three is on the spacing scale. */
	.lq-playbooks-cta {
		height: 38px;
		box-sizing: border-box;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 14px;
		border-radius: var(--lq-radius-pill);
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 1px solid var(--lq-accent);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		text-decoration: none;
	}
	.lq-playbooks-cta:hover {
		opacity: 0.9;
	}
	.lq-playbooks-cta:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	/* Phone width: the button wraps under the search box instead of squashing it. */
	@media (max-width: 640px) {
		.lq-playbooks :global(.lq-playbooks-search) {
			flex-wrap: wrap;
		}
		.lq-playbooks :global(.lq-playbooks-search .lq-search-field) {
			flex: 1 1 100%;
		}
	}
</style>
