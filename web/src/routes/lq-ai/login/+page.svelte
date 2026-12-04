<script lang="ts">
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	import { goto } from '$app/navigation';

	import { authApi, bootstrapApi } from '$lib/lq-ai/api';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqTitle from '$lib/lq-ai/components/shared/LqTitle.svelte';

	let email = '';
	let password = '';
	let error: string | null = null;
	let busy = false;
	// M3-0.1 / DE-283 — populated after the first 401 if the deployment is
	// still in fresh-install state. Stays null in all other paths so the
	// hint never appears to operators who have already rotated.
	let bootstrapLogsHint: string | null = null;
	let hintCopied = false;

	async function submit() {
		error = null;
		busy = true;
		try {
			const res = await authApi.login({ email, password });
			if (res.user.must_change_password) {
				goto('/lq-ai/change-password');
			} else {
				goto('/lq-ai');
			}
		} catch (e: unknown) {
			if (e instanceof LQAIApiError) {
				error = e.status === 401 ? 'Invalid email or password.' : e.message;
				if (e.status === 401) {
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

<div
	class="min-h-screen flex flex-col lq-login-ground lq-t-text"
	data-testid="lq-ai-login-page"
>
	<main class="flex-1 flex items-center justify-center">
		<form
			class="lq-form-card max-w-sm w-full space-y-3"
			on:submit|preventDefault={submit}
		>
			<div class="flex items-center gap-2">
				<span
					class="inline-flex items-center justify-center h-9 w-9 rounded-[var(--lq-radius-tile)] lq-t-primary-bg lq-t-on-accent font-semibold"
				>
					LQ
				</span>
				<div>
					<LqTitle order={1} size="20" weight="bold" tone="primary">Sign in to LQ.AI</LqTitle>
					<LqText as="p" size="12" tone="tertiary">Open-Source Legal AI</LqText>
				</div>
			</div>

			<label class="block">
				<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide">Email</LqText>
				<input
					type="email"
					autocomplete="username"
					required
					class="mt-1 block w-full text-sm border lq-t-border-strong rounded-[var(--lq-radius-input)] px-2 py-1"
					bind:value={email}
					data-testid="lq-ai-login-email"
				/>
			</label>

			<label class="block">
				<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide">Password</LqText>
				<input
					type="password"
					autocomplete="current-password"
					required
					class="mt-1 block w-full text-sm border lq-t-border-strong rounded-[var(--lq-radius-input)] px-2 py-1"
					bind:value={password}
					data-testid="lq-ai-login-password"
				/>
			</label>

			{#if error}
				<div
					class="text-sm lq-t-error lq-t-error-bg border lq-t-error-border rounded-[var(--lq-radius-input)] px-2 py-1"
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
						The bootstrap admin password is printed once to the API
						container's logs. Run the command below to retrieve it,
						sign in, then rotate immediately.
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
							class="px-2 py-1 text-xs rounded-[var(--lq-radius-pill)] border lq-t-warning-border lq-t-warning-hover"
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
				class="lq-btn-primary w-full"
				disabled={busy}
				data-testid="lq-ai-login-submit"
			>
				{busy ? 'Signing in…' : 'Sign in'}
			</button>
		</form>
	</main>
</div>

<style>
	/* The page is the inset grey and the card raised white, as the redesign draws it. */
	.lq-login-ground {
		background-color: var(--lq-inset);
	}

	.lq-form-card {
		padding: var(--lq-space-6);
		border-radius: var(--lq-radius-card);
		border: 1px solid var(--lq-border);
		background: var(--lq-canvas);
		box-shadow: 0 1px 4px color-mix(in srgb, var(--lq-shadow-ink) 6%, transparent);
	}

	.lq-btn-primary {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 0;
		border-radius: var(--lq-radius-pill);
		padding: 8px 16px;
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
		display: block;
	}

	.lq-btn-primary:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.lq-bootstrap-hint {
		background: var(--lq-warning-soft);
		border-color: var(--lq-warning-border);
		color: var(--lq-warning);
	}

	/* Colour tokens replacing Tailwind palette utilities (S1-1b). */
	.lq-t-border-strong {
		border-color: var(--lq-border-strong);
	}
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
	.lq-t-on-accent {
		color: var(--lq-on-accent);
	}
	.lq-t-primary-bg {
		background-color: var(--lq-accent);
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
