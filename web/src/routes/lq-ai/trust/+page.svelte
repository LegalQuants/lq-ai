<script lang="ts">
	import TrustDataResidencyCard from '$lib/lq-ai/components/TrustDataResidencyCard.svelte';
	import TrustProvidersCard from '$lib/lq-ai/components/TrustProvidersCard.svelte';
	import TrustExternalTurnsCard from '$lib/lq-ai/components/TrustExternalTurnsCard.svelte';
	import TrustArtifactsCard from '$lib/lq-ai/components/TrustArtifactsCard.svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';

	// The page title in the shell header (interface-redesign S2-2).
	usePageShell({ title: 'Trust & Privacy' });
</script>

<div class="trust-page">
	<div class="trust-header">
		<LqText as="p" size="14" tone="secondary" class="intro-body">
			This is what we know about your deployment. Every claim here links to an artefact you can
			verify in this repository or on your operator's machine.
		</LqText>
	</div>

	<div class="trust-grid">
		<TrustDataResidencyCard />
		<TrustProvidersCard />
		<TrustExternalTurnsCard />
		<TrustArtifactsCard />
	</div>
</div>

<style>
	.trust-page {
		padding: var(--lq-space-6);
		max-width: 1100px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-6);
	}

	.trust-header {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}

	.trust-header :global(.intro-body) {
		max-width: 680px;
	}

	.trust-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--lq-space-6);
	}

	/* Each card shrinks with its column instead of widening the page. */
	.trust-grid > :global(*) {
		min-width: 0;
	}

	@media (max-width: 720px) {
		.trust-grid {
			grid-template-columns: 1fr;
		}
	}
</style>
