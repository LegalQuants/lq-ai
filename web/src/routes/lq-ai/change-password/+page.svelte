<script lang="ts">
	import { goto } from '$app/navigation';
	import ChangePasswordCard from '$lib/lq-ai/components/ChangePasswordCard.svelte';
	import TrustPill from '$lib/lq-ai/components/TrustPill.svelte';
</script>

<div data-testid="lq-ai-change-password-page" class="lq-change-password-ground">
	<div class="lq-notice">
		<TrustPill variant="warn" label="Password change required before continuing" />
	</div>
	<ChangePasswordCard
		onComplete={() => {
			// Server revoked all sessions; the auth store is empty. Send the
			// user back through the login page so they re-auth with their
			// new password.
			goto('/lq-ai/login');
		}}
	/>
</div>

<style>
	/* The inset grey behind the card, as on sign-in (board #01). */
	.lq-change-password-ground {
		min-height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--lq-space-4);
		padding: var(--lq-space-6) var(--lq-space-4);
		background-color: var(--lq-inset);
	}

	.lq-notice {
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
	}
</style>
