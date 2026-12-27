<script lang="ts">
	import { authApi } from '$lib/lq-ai/api';
	import MfaEnrollmentPanel from '$lib/lq-ai/components/MfaEnrollmentPanel.svelte';
	import AccountExportDeletePanel from '$lib/lq-ai/components/AccountExportDeletePanel.svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqTitle from '$lib/lq-ai/components/shared/LqTitle.svelte';

	let signingOut = false;

	async function signOut() {
		signingOut = true;
		const confirmed = await authApi.logout();
		// A full load, not `goto`: the chats and matters held in memory go too.
		window.location.assign(
			confirmed ? '/lq-ai/login' : '/lq-ai/login?reason=sign-out-unconfirmed'
		);
	}
</script>

<!-- The tab row names the section, so its heading is for screen readers only (board #45). -->
<LqTitle order={2} class="sr-only">Account</LqTitle>

<!-- ── Sign out ─────────────────────────────────────── -->
<section class="account-section">
	<h3 class="section-heading">Sign out</h3>
	<LqText as="p" size="14" tone="secondary" class="section-description">
		Sign out of this browser. Your other devices are signed out shortly after.
	</LqText>
	<button
		type="button"
		class="lq-btn-secondary"
		disabled={signingOut}
		data-testid="lq-ai-sign-out"
		on:click={signOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button
	>
</section>

<div class="section-divider" role="separator"></div>

<!-- ── Multi-factor authentication ──────────────────── -->
<section class="account-section">
	<h3 class="section-heading">Multi-factor authentication</h3>
	<LqText as="p" size="14" tone="secondary" class="section-description">
		Protect your account with an authenticator app (Google Authenticator, Authy, 1Password and the
		like).
	</LqText>
	<MfaEnrollmentPanel />
</section>

<div class="section-divider" role="separator"></div>

<!-- ── Change password ──────────────────────────────── -->
<section class="account-section">
	<h3 class="section-heading">Password</h3>
	<LqText as="p" size="14" tone="secondary" class="section-description">
		Change your sign-in password. You will be signed out of every session afterwards.
	</LqText>
	<a href="/lq-ai/change-password" class="lq-btn-secondary">Change password</a>
</section>

<div class="section-divider" role="separator"></div>

<!-- ── Export my data, Delete my account (two sections, board #45) ── -->
<AccountExportDeletePanel />

<style>
	.account-section {
		padding: var(--lq-space-4) 0;
	}

	.section-heading {
		font-size: 16px;
		font-weight: 600;
		color: var(--lq-text);
		margin-bottom: var(--lq-space-2);
	}

	.account-section :global(.section-description) {
		margin-bottom: var(--lq-space-3);
	}

	.section-divider {
		border-top: 1px solid var(--lq-border);
	}

	/* The board's outline pill (#45): 32 px, the hairline edge, ink text. */
	.lq-btn-secondary {
		display: inline-flex;
		align-items: center;
		height: 32px;
		box-sizing: border-box;
		background: transparent;
		color: var(--lq-text);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: 0 13px;
		font-size: 13px;
		font-weight: 500;
		text-decoration: none;
		cursor: pointer;
	}
	.lq-btn-secondary:hover { background: var(--lq-surface-hover); }
	.lq-btn-secondary:disabled { opacity: 0.5; cursor: not-allowed; }
	.lq-btn-secondary:focus-visible { outline: 2px solid var(--lq-accent); outline-offset: 2px; }
</style>
