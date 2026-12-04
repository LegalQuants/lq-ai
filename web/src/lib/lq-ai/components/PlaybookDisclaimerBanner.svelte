<script lang="ts">
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	/**
	 * PlaybookDisclaimerBanner — the standard not-legal-advice posture
	 * for the playbook execution surface, per Decision F (M3-A3 session)
	 * + §5.3 of the M3-A4 plan.
	 *
	 * Renders on both /lq-ai/playbooks and /lq-ai/playbook-executions/[id].
	 * Matches the project's "lean into transparency + disclaim warranties"
	 * posture: built-in playbooks are reasonable starting points drafted
	 * by the maintainer team, NOT legal advice, NOT a substitute for
	 * licensed counsel review.
	 *
	 * Visual: a neutral note (interface redesign P2.6; flag F4 is open, so
	 * the notice stays on the list, the generator and the result as a
	 * neutral note): the info tokens and the note icon (ADR 0045 §1), two
	 * short sentences, and no dismiss affordance (this is a persistent
	 * posture statement, not a toast).
	 */
</script>

<aside class="lq-playbook-disclaimer" role="note" data-testid="lq-playbook-disclaimer">
	<LqToneIcon tone="info" size={16} class="lq-playbook-disclaimer__icon" />
	<div class="lq-playbook-disclaimer__body">
		<strong>Not legal advice.</strong>
		Playbooks codify one reasonable market position. Apply your own professional judgment; review results
		with counsel licensed in the relevant jurisdiction before relying on them.
	</div>
</aside>

<style>
	.lq-playbook-disclaimer {
		display: flex;
		gap: 0.625rem;
		align-items: flex-start;
		padding: 0.75rem 1rem;
		border: 1px solid var(--lq-info-border);
		background: var(--lq-info-soft);
		color: var(--lq-text-primary);
		border-radius: var(--lq-radius-input);
		font-size: 0.875rem;
		line-height: 1.4;
	}

	.lq-playbook-disclaimer :global(.lq-playbook-disclaimer__icon) {
		flex-shrink: 0;
		color: var(--lq-text-secondary);
		margin-top: 0.125rem;
	}

	.lq-playbook-disclaimer__body strong {
		font-weight: 600;
		margin-right: 0.25rem;
	}
</style>
