<script lang="ts">
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	import { goto } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import { auth, clearSession } from '$lib/lq-ai/auth/store';
	import { wordWindow } from '$lib/lq-ai/auth/wordWindow';
	import { connectWord, type WordDialog } from '$lib/lq-ai/auth/wordDialog';
	import ChangePasswordCard from '$lib/lq-ai/components/ChangePasswordCard.svelte';
	import MfaEnrollmentPanel from '$lib/lq-ai/components/MfaEnrollmentPanel.svelte';

	import { authApi, bootstrapApi } from '$lib/lq-ai/api';
	import { LQAIApiError, MfaRequiredError } from '$lib/lq-ai/api/client';
	import { mfaFailure } from '$lib/lq-ai/auth/mfaFailure';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqTitle from '$lib/lq-ai/components/shared/LqTitle.svelte';

	let email = '';
	let password = '';
	let error: string | null = null;
	let busy = false;
	// Account settings said the other devices would be signed out too.
	let signOutUnconfirmed = false;
	onMount(() => {
		const reason = new URLSearchParams(window.location.search).get('reason');
		signOutUnconfirmed = !wordWindow && reason === 'sign-out-unconfirmed';
	});
	// M3-0.1 / DE-283 — populated after the first 401 if the deployment is
	// still in fresh-install state. Stays null in all other paths so the
	// hint never appears to operators who have already rotated.
	let bootstrapLogsHint: string | null = null;
	let hintCopied = false;
	// Set while the second (MFA) step is showing. Held in memory only.
	let mfaToken: string | null = null;
	let code = '';
	let codeInput: HTMLInputElement | undefined;
	let passwordInput: HTMLInputElement | undefined;

	let dialog: WordDialog | null = null;
	let step: 'connecting' | 'login' | 'password' | 'consent' | 'enroll' | 'closed' = wordWindow
		? 'connecting'
		: 'login';
	const lifetime = new AbortController();

	function closeDialog() {
		step = 'closed';
		lifetime.abort();
		clearSession();
		password = code = '';
		mfaToken = null;
	}

	onMount(() => {
		if (!wordWindow) return;
		const timer = setTimeout(closeDialog, 5 * 60_000);
		void connectWord(new URL(window.location.href), lifetime.signal).then((connection) => {
			if (lifetime.signal.aborted) return;
			dialog = connection;
			step = 'login';
		}, closeDialog);
		return () => {
			clearTimeout(timer);
			closeDialog();
		};
	});

	function deny() {
		try {
			dialog?.deny();
		} finally {
			closeDialog();
		}
	}

	async function allow() {
		if (!dialog || !$auth.user || busy) return;
		busy = true;
		try {
			await dialog.authorize($auth.user.id);
			closeDialog();
		} catch (e) {
			if (
				!lifetime.signal.aborted &&
				e instanceof LQAIApiError &&
				e.code === 'mfa_enrollment_required'
			) {
				step = 'enroll';
			} else {
				deny();
			}
		} finally {
			busy = false;
		}
	}

	function finishSignIn(user: { must_change_password: boolean }) {
		if (wordWindow) {
			if (lifetime.signal.aborted) return closeDialog();
			password = code = '';
			mfaToken = null;
			step = user.must_change_password ? 'password' : 'consent';
			return;
		}
		if (user.must_change_password) {
			goto('/lq-ai/change-password');
		} else {
			goto('/lq-ai');
		}
	}

	async function submit() {
		error = null;
		busy = true;
		try {
			const res = await authApi.login({ email, password });
			finishSignIn(res.user);
		} catch (e: unknown) {
			if (e instanceof MfaRequiredError) {
				mfaToken = e.mfaToken;
				password = '';
				code = '';
				bootstrapLogsHint = null;
				await tick();
				codeInput?.focus();
			} else if (e instanceof LQAIApiError) {
				error = e.status === 401 ? 'Invalid email or password.' : e.message;
				if (e.status === 401 && !wordWindow) {
					// Probe the fresh-install state lazily — only after the
					// operator has already tried and failed. A clean 401 from a
					// rotated deployment is the common case; we don't want to
					// load extra signal there.
					void checkBootstrapStatus();
				}
			} else if (e instanceof Error) {
				error = e.message;
			} else {
				error = 'Login failed.';
			}
		} finally {
			busy = false;
		}
	}

	async function submitCode() {
		if (!mfaToken) return;
		error = null;
		busy = true;
		try {
			const res = await authApi.mfaVerify(mfaToken, code.trim());
			finishSignIn(res.user);
		} catch (e: unknown) {
			const failure = mfaFailure(e);
			error = failure.message;
			code = '';
			if (failure.restart) {
				await backToPassword();
			} else {
				await tick();
				codeInput?.focus();
			}
		} finally {
			busy = false;
		}
	}

	async function backToPassword() {
		mfaToken = null;
		code = '';
		await tick();
		passwordInput?.focus();
	}

	function cancelCodeStep() {
		error = null;
		void backToPassword();
	}

	async function checkBootstrapStatus() {
		try {
			const status = await bootstrapApi.getBootstrapStatus();
			bootstrapLogsHint = status.default_password_active ? status.logs_hint : null;
		} catch {
			// Best-effort surface: if the probe itself fails, fall back to the
			// plain 401. Don't mask the real auth error with a hint error.
			bootstrapLogsHint = null;
		}
	}

	async function copyHint() {
		if (!bootstrapLogsHint) return;
		try {
			await navigator.clipboard.writeText(bootstrapLogsHint);
			hintCopied = true;
			setTimeout(() => {
				hintCopied = false;
			}, 1500);
		} catch {
			// Clipboard write can fail under restrictive iframe sandboxes; the
			// command stays visible inline so manual copy still works.
		}
	}
</script>

<div class="lq-signin-ground lq-t-text" data-testid="lq-ai-login-page">
	<main class="lq-signin-main">
		{#if step === 'connecting' || step === 'closed'}
			<div class="lq-signin-card" role="status">
				{step === 'connecting'
					? 'Connecting to Word…'
					: 'This sign-in has ended. Close this window and return to Word.'}
			</div>
		{:else if step === 'password'}
			<ChangePasswordCard
				onComplete={() => {
					if (!lifetime.signal.aborted) step = 'login';
				}}
			/>
		{:else if step === 'consent' || step === 'enroll'}
			<div class="lq-signin-card">
				<LqTitle order={1} size="24" weight="bold" tone="primary" leading="tight"
					>Connect Word</LqTitle
				>
				<LqText as="p" size="14" tone="primary">
					Allow document chat in Word to use your LQ.AI account ({$auth.user?.email})?
				</LqText>
				{#if step === 'enroll' && !$auth.user?.mfa_enabled}
					<LqText as="p" size="14" tone="secondary">Set up MFA to continue.</LqText>
					<MfaEnrollmentPanel />
				{:else}
					<button type="button" class="lq-btn-primary" disabled={busy} on:click={allow}
						>Continue to Word</button
					>
				{/if}
				<button type="button" class="lq-signin-back" on:click={deny}>Cancel</button>
			</div>
		{:else}
			<form class="lq-signin-card" on:submit|preventDefault={mfaToken ? submitCode : submit}>
				<!-- The plain wordmark, the title and the line beneath it (board #00, C32). -->
				<div class="lq-signin-head">
					<span class="lq-wordmark">LQ.AI</span>
					<LqTitle order={1} size="24" weight="bold" tone="primary" leading="tight">Sign in</LqTitle
					>
					<LqText as="p" size="14" tone="secondary">
						{wordWindow
							? 'Sign in to connect Word to this account.'
							: "Open-source legal AI, running in your firm's stack."}
					</LqText>
					{#if signOutUnconfirmed}
						<p
							class="lq-bootstrap-hint text-sm rounded-[var(--lq-radius-input)] border px-3 py-2"
							data-testid="lq-ai-sign-out-unconfirmed"
							role="status"
						>
							You are signed out of this browser. The server did not confirm it, so your other devices
							may still be signed in.
						</p>
					{/if}
				</div>

				{#if mfaToken}
					<label class="lq-signin-field">
						<LqText as="span" size="12.5" weight="semibold" tone="primary">
							Authentication code
						</LqText>
						<input
							type="text"
							autocomplete="one-time-code"
							required
							maxlength="64"
							autocapitalize="off"
							spellcheck="false"
							class="lq-signin-input"
							bind:value={code}
							bind:this={codeInput}
							aria-describedby="lq-ai-mfa-help"
							data-testid="lq-ai-login-code"
						/>
					</label>
					<LqText as="p" size="12.5" tone="secondary" id="lq-ai-mfa-help">
						Enter the 6-digit code from your authenticator app, or one of your recovery codes.
					</LqText>
				{:else}
					<label class="lq-signin-field">
						<LqText as="span" size="12.5" weight="semibold" tone="primary">Email</LqText>
						<input
							type="email"
							autocomplete="username"
							required
							class="lq-signin-input"
							bind:value={email}
							data-testid="lq-ai-login-email"
						/>
					</label>

					<label class="lq-signin-field">
						<LqText as="span" size="12.5" weight="semibold" tone="primary">Password</LqText>
						<input
							type="password"
							autocomplete="current-password"
							required
							class="lq-signin-input"
							bind:value={password}
							bind:this={passwordInput}
							data-testid="lq-ai-login-password"
						/>
					</label>
				{/if}

				{#if error}
					<div
						role="alert"
						class="text-sm lq-t-error lq-t-error-bg border lq-t-error-border rounded-[var(--lq-radius-input)] px-3 py-2"
						data-testid="lq-ai-login-error"
					>
						{error}
					</div>
				{/if}

				{#if bootstrapLogsHint}
					<div
						class="lq-bootstrap-hint text-sm rounded-[var(--lq-radius-input)] border px-3 py-2 space-y-2"
						data-testid="lq-ai-bootstrap-hint"
						role="status"
						aria-live="polite"
					>
						<p class="font-medium"><LqToneIcon tone="warning" /> First-run deployment?</p>
						<p>
							The bootstrap admin password is printed once to the API container's logs. Run the
							command below to retrieve it, sign in, then rotate immediately.
						</p>
						<div class="flex items-stretch gap-2">
							<code
								class="flex-1 px-2 py-1 rounded-[var(--lq-radius-input)] lq-t-canvas border lq-t-warning-border text-xs overflow-x-auto whitespace-nowrap"
								data-testid="lq-ai-bootstrap-hint-command"
							>
								{bootstrapLogsHint}
							</code>
							<button
								type="button"
								class="px-3 py-1 text-xs rounded-[var(--lq-radius-pill)] border lq-t-warning-border lq-t-warning-hover"
								on:click={copyHint}
								data-testid="lq-ai-bootstrap-hint-copy"
								aria-label="Copy command to clipboard"
							>
								{hintCopied ? 'Copied' : 'Copy'}
							</button>
						</div>
					</div>
				{/if}

				<button
					type="submit"
					class="lq-btn-primary"
					disabled={busy}
					data-testid="lq-ai-login-submit"
				>
					{busy ? 'Signing in…' : mfaToken ? 'Verify' : 'Sign in'}
				</button>

				{#if mfaToken}
					<button
						type="button"
						class="lq-signin-back"
						disabled={busy}
						on:click={cancelCodeStep}
						data-testid="lq-ai-login-code-back"
					>
						Back to sign in
					</button>
				{/if}
				{#if wordWindow}<button type="button" class="lq-signin-back" on:click={deny}>Cancel</button
					>{/if}
			</form>
		{/if}
	</main>
</div>

<style>
	/* The page is the inset grey and the card raised, as the redesign draws it
	   (board #00). In dark the card is the raised neutral and the fields the
	   canvas, so each reads against the other. */
	.lq-signin-ground {
		min-height: 100%;
		display: flex;
		flex-direction: column;
		background-color: var(--lq-inset);
	}

	.lq-signin-main {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: var(--lq-space-6) var(--lq-space-4);
	}

	.lq-signin-card {
		width: 100%;
		max-width: 400px;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		padding: var(--lq-space-8);
		border-radius: var(--lq-radius-card);
		border: 1px solid var(--lq-border);
		background: var(--lq-raised);
		box-shadow:
			0 1px 2px color-mix(in srgb, var(--lq-shadow-ink) 4%, transparent),
			0 6px 20px color-mix(in srgb, var(--lq-shadow-ink) 6%, transparent);
	}

	@media (max-width: 480px) {
		.lq-signin-card {
			padding: var(--lq-space-6);
		}
	}

	.lq-signin-head {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	/* The plain wordmark of C32, in place of the old "LQ" tile. */
	.lq-wordmark {
		font-size: 20px;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--lq-text);
	}

	.lq-signin-field {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	/* 44 px fields. The edge stays the strong border, which meets 3:1 against
	   the card in both themes (WCAG 1.4.11). */
	.lq-signin-input {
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

	.lq-signin-input:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	.lq-btn-primary {
		display: block;
		width: 100%;
		height: 44px;
		margin-top: var(--lq-space-1);
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 0;
		border-radius: var(--lq-radius-pill);
		font-size: 14.5px;
		font-weight: 600;
		cursor: pointer;
	}

	.lq-btn-primary:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	.lq-btn-primary:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.lq-signin-back {
		align-self: flex-start;
		padding: 0;
		background: transparent;
		border: 0;
		color: var(--lq-text-secondary);
		font: inherit;
		font-size: 13px;
		text-decoration: underline;
		cursor: pointer;
	}

	.lq-signin-back:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	.lq-signin-back:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.lq-bootstrap-hint {
		background: var(--lq-warning-soft);
		border-color: var(--lq-warning-border);
		color: var(--lq-warning);
	}

	/* Colour tokens replacing Tailwind palette utilities (S1-1b). */
	.lq-t-canvas {
		background-color: var(--lq-canvas);
	}
	.lq-t-error {
		color: var(--lq-error);
	}
	.lq-t-error-bg {
		background-color: var(--lq-error-bg);
	}
	.lq-t-error-border {
		border-color: var(--lq-error-border);
	}
	.lq-t-text {
		color: var(--lq-text);
	}
	.lq-t-warning-border {
		border-color: var(--lq-warning-border);
	}
	.lq-t-warning-hover:hover {
		background-color: var(--lq-warning-soft);
	}
</style>
