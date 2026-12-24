<script lang="ts">
	import LqText from './shared/LqText.svelte';
	import LqTitle from './shared/LqTitle.svelte';
	import PillLink from './PillLink.svelte';
	/**
	 * TrustArtifactsCard — links to procurement-grade in-repo artifacts.
	 *
	 * The links are a row of pills (board #27, interface-redesign P2.9). A
	 * pill is only a link, never a status. Where a link does not go straight to
	 * the artefact itself, its note stays visible under the row and is tied to
	 * the pill (`aria-describedby`), so the pill never claims more than the
	 * note allows. The list is static: nothing is fetched, so there is no
	 * loading, empty or failed state.
	 *
	 * The SBOM is not a downloadable file: release.yml attaches it to each
	 * image as a signed attestation, so the link goes to the instructions for
	 * verifying and reading it.
	 */
	const artifacts = [
		{
			key: 'sbom',
			label: 'SBOM (Software Bill of Materials)',
			href: 'https://github.com/LegalQuants/lq-ai/blob/main/docs/security/releases/README.md#verify-the-sbom-attestation',
			external: true,
			note: 'Each release publishes a signed SPDX SBOM attestation for every container image; the link shows how to verify it'
		},
		{
			key: 'threat-model',
			label: 'Threat model',
			href: 'https://github.com/LegalQuants/lq-ai/blob/main/docs/security/threat-model.md',
			external: true,
			note: null
		},
		{
			key: 'signed-releases',
			label: 'Signed releases',
			href: 'https://github.com/LegalQuants/lq-ai/releases',
			external: true,
			note: null
		},
		{
			key: 'source-code',
			label: 'Source code',
			href: 'https://github.com/LegalQuants/lq-ai',
			external: true,
			note: null
		}
	] as const;

	const noteId = (key: string) => `trust-artifact-note-${key}`;
	const noted = artifacts.filter((a) => a.note !== null);
</script>

<div class="lq-card" data-testid="trust-artifacts-card">
	<LqTitle order={3} size="16" weight="semibold" tone="primary" class="card-title">Trust artefacts</LqTitle>
	<ul class="artifact-pills">
		{#each artifacts as a (a.key)}
			<li>
				<PillLink
					href={a.href}
					external={a.external}
					describedBy={a.note ? noteId(a.key) : undefined}
					testId="trust-artifact-link">{a.label}</PillLink
				>
			</li>
		{/each}
	</ul>
	{#if noted.length}
		<ul class="artifact-notes">
			{#each noted as a (a.key)}
				<li id={noteId(a.key)}>
					<LqText as="span" size="12" tone="secondary" class="artifact-note"
						><span class="artifact-note-label">{a.label}:</span> {a.note}</LqText
					>
				</li>
			{/each}
		</ul>
	{/if}
	<LqText as="p" size="12" tone="tertiary" class="footer-note">
		Share this page with your GC or procurement team. Every link above points to a verifiable, public artefact.
	</LqText>
</div>

<style>
	.lq-card {
		background: var(--lq-canvas);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		padding: var(--lq-space-5);
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-3);
		min-width: 0;
	}

	.lq-card :global(.card-title) {
		margin: 0;
	}

	.artifact-pills {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		gap: var(--lq-space-2);
	}

	.artifact-pills li {
		max-width: 100%;
	}

	.artifact-notes {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-1);
	}

	.artifact-notes :global(.artifact-note) {
		overflow-wrap: anywhere;
	}

	.artifact-note-label {
		font-weight: 600;
	}

	.lq-card :global(.footer-note) {
		margin: 0;
	}
</style>
