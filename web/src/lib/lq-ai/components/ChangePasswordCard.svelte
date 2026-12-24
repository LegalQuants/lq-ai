<script lang="ts">
	import { authApi } from '../api';

	export let onComplete: () => void = () => undefined;

	let currentPassword = '';
	let newPassword = '';
	let confirmPassword = '';
	let busy = false;
	let error: string | null = null;

	async function submit() {
		error = null;
		if (newPassword.length < 12) {
			error = 'New password must be at least 12 characters.';
			return;
		}
		if (newPassword !== confirmPassword) {
			error = 'New password and confirmation do not match.';
			return;
		}
		if (newPassword === currentPassword) {
			error = 'New password must differ from the current password.';
			return;
		}
		busy = true;
		try {
			await authApi.changePassword({
				current_password: currentPassword,
				new_password: newPassword
			});
			// Server revoked our sessions; the auth store is now empty.
			onComplete();
		} catch (e: unknown) {
			error = e instanceof Error ? e.message : 'Failed to change password.';
		} finally {
			busy = false;
		}
	}
</script>

<form
	class="lq-change-password-card"
	on:submit|preventDefault={submit}
	data-testid="lq-ai-change-password-form"
>
	<div class="lq-change-password-head">
		<span class="lq-wordmark">LQ.AI</span>
		<h1 class="lq-change-password-title">Change your password</h1>
		<p class="lq-change-password-lede">
			Choose a new password of at least 12 characters, different from your current one. You will
			be signed out everywhere and asked to sign in again.
		</p>
	</div>

	<label class="lq-change-password-field">
		<span class="lq-change-password-label">Current password</span>
		<input
			type="password"
			class="lq-change-password-input"
			bind:value={currentPassword}
			required
			data-testid="lq-ai-current-password"
		/>
	</label>

	<label class="lq-change-password-field">
		<span class="lq-change-password-label">New password</span>
		<input
			type="password"
			class="lq-change-password-input"
			bind:value={newPassword}
			minlength="12"
			required
			data-testid="lq-ai-new-password"
		/>
	</label>

	<label class="lq-change-password-field">
		<span class="lq-change-password-label">Confirm new password</span>
		<input
			type="password"
			class="lq-change-password-input"
			bind:value={confirmPassword}
			minlength="12"
			required
			data-testid="lq-ai-confirm-password"
		/>
	</label>

	{#if error}
		<div
			class="text-sm lq-t-error lq-t-error-bg border lq-t-error-border rounded-[var(--lq-radius-input)] px-3 py-2"
			data-testid="lq-ai-change-password-error"
		>
			{error}
		</div>
	{/if}

	<button
		type="submit"
		class="lq-change-password-submit"
		disabled={busy}
		data-testid="lq-ai-change-password-submit"
	>
		{busy ? 'Changing…' : 'Change password'}
	</button>
</form>

<style>
	/* The raised card on the inset grey, as sign-in draws it (board #01). The
	   shadow mixes the shadow ink, so dark has none (ADR 0045 §1). */
	.lq-change-password-card {
		width: 100%;
		max-width: 440px;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		padding: var(--lq-space-8);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-raised);
		box-shadow:
			0 1px 2px color-mix(in srgb, var(--lq-shadow-ink) 4%, transparent),
			0 6px 20px color-mix(in srgb, var(--lq-shadow-ink) 6%, transparent);
	}

	@media (max-width: 480px) {
		.lq-change-password-card {
			padding: var(--lq-space-6);
		}
	}

	.lq-change-password-head {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.lq-wordmark {
		font-size: 20px;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--lq-text);
	}

	.lq-change-password-title {
		margin: 0;
		font-size: 24px;
		font-weight: 700;
		line-height: 1.3;
		letter-spacing: -0.02em;
		color: var(--lq-text);
	}

	.lq-change-password-lede {
		margin: 0;
		font-size: 14px;
		line-height: 1.5;
		color: var(--lq-text-secondary);
	}

	.lq-change-password-field {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.lq-change-password-label {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--lq-text);
	}

	/* 44 px fields. The edge stays the strong border, which meets 3:1 against
	   the card in both themes (WCAG 1.4.11). */
	.lq-change-password-input {
		display: block;
		width: 100%;
		height: 44px;
		box-sizing: border-box;
		padding: 0 14px;
		border: 1px solid var(--lq-border-strong);
		border-radius: var(--lq-radius-input);
		background: var(--lq-canvas);
		color: var(--lq-text);
		font: inherit;
		font-size: 14.5px;
	}

	.lq-change-password-input:focus-visible,
	.lq-change-password-submit:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	.lq-change-password-submit {
		display: block;
		width: 100%;
		height: 44px;
		margin-top: var(--lq-space-1);
		border: 0;
		border-radius: var(--lq-radius-pill);
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		font-size: 14.5px;
		font-weight: 600;
		cursor: pointer;
	}

	.lq-change-password-submit:hover:not(:disabled) {
		opacity: 0.85;
	}

	.lq-change-password-submit:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	/* Colour tokens replacing Tailwind palette utilities (S1-1b). */
	.lq-t-error {
		color: var(--lq-error);
	}
	.lq-t-error-bg {
		background-color: var(--lq-error-bg);
	}
	.lq-t-error-border {
		border-color: var(--lq-error-border);
	}
</style>
