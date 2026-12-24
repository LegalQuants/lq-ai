<script lang="ts" context="module">
	// Minimal ambient declaration for the Office.js surface this page
	// uses — keeps us from pulling @types/office-js (~140KB of types
	// for a single dialog page) into the web/ devDependencies. Full
	// types live in word-addin/ where the React task pane actually
	// uses the broader Office API surface.
	declare const Office: {
		onReady: (callback: () => void) => void;
		context: {
			ui: {
				messageParent: (message: string) => void;
			};
		};
	};
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { authApi } from '$lib/lq-ai/api';
	import { LQAIApiError } from '$lib/lq-ai/api/client';

	let email = '';
	let password = '';
	let error: string | null = null;
	let busy = false;
	let officeReady = false;
	let officeError: string | null = null;

	onMount(() => {
		// Office.js is loaded via the <svelte:head> script tag below. The
		// library may have already fired its `Office.onReady` callback
		// before this mount handler runs; guard for both timings.
		if (typeof Office === 'undefined') {
			officeError =
				'This page is intended to be opened from the LQ.AI Word add-in. The Office.js library did not load — close this window and try again.';
			return;
		}
		Office.onReady(() => {
			officeReady = true;
		});
	});

	function postToParent(message: unknown) {
		try {
			Office.context.ui.messageParent(JSON.stringify(message));
		} catch (e) {
			// In rare edge cases (Office host disconnect) messageParent
			// throws. Surface the error inline; the user can close the
			// dialog manually.
			officeError =
				'Could not post the sign-in result back to the LQ.AI add-in. ' +
				(e instanceof Error ? e.message : 'Unknown error.');
		}
	}

	async function submit() {
		if (!officeReady) {
			officeError = 'The Office.js bridge is not ready yet. Please wait a moment and try again.';
			return;
		}
		error = null;
		busy = true;
		try {
			const res = await authApi.login({ email, password });
			if (res.user.must_change_password) {
				// Word add-in doesn't have a change-password UI in M3-B2 — the
				// user has to set a new password in the web app first. Tell
				// the add-in to surface that path rather than getting stuck.
				postToParent({
					type: 'oauth-error',
					reason:
						'Your account requires a password change before you can use the add-in. Open the LQ.AI web app, sign in, change your password, and then return to the add-in to sign in.'
				});
				return;
			}
			postToParent({ type: 'oauth-success', login: res });
		} catch (e: unknown) {
			if (e instanceof LQAIApiError) {
				error = e.status === 401 ? 'Invalid email or password.' : e.message;
			} else if (e instanceof Error) {
				error = e.message;
			} else {
				error = 'Sign-in failed.';
			}
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	<title>Sign in to LQ.AI · Word add-in</title>
	<!-- Office.js is required for `Office.context.ui.messageParent` to
	     reach the parent task pane. Loaded from Microsoft's CDN; same
	     URL the task pane itself uses. -->
	<script src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js"></script>
</svelte:head>

<main class="oauth-page">
	<div class="oauth-card">
		<header class="oauth-header">
			<span class="oauth-wordmark">LQ.AI</span>
			<h1 class="oauth-title">Sign in</h1>
			<p class="oauth-subtitle">Word add-in is requesting access to this deployment.</p>
		</header>

		{#if officeError}
			<p class="oauth-status oauth-status-error" role="alert">{officeError}</p>
		{:else}
			<form class="oauth-form" on:submit|preventDefault={submit}>
				<div class="form-row">
					<label for="email">Email</label>
					<input
						id="email"
						type="email"
						autocomplete="username"
						required
						bind:value={email}
						disabled={busy}
					/>
				</div>
				<div class="form-row">
					<label for="password">Password</label>
					<input
						id="password"
						type="password"
						autocomplete="current-password"
						required
						bind:value={password}
						disabled={busy}
					/>
				</div>
				{#if error}
					<p class="oauth-status oauth-status-error" role="alert">{error}</p>
				{/if}
				<button type="submit" class="oauth-submit" disabled={busy || !officeReady}>
					{busy ? 'Signing in…' : officeReady ? 'Sign in' : 'Waiting for Office.js…'}
				</button>
			</form>
		{/if}

		<p class="oauth-footnote">
			Closing this window cancels the sign-in. You can retry from the add-in's task pane.
		</p>
	</div>
</main>

<style>
	.oauth-page {
		/* The Office dialog bypasses the shell's scrollable main. */
		height: 100vh;
		height: 100dvh;
		box-sizing: border-box;
		overflow-y: auto;
		display: flex;
		align-items: flex-start;
		justify-content: center;
		background: var(--lq-inset);
		color: var(--lq-text);
		padding: var(--lq-space-4);
		font-family:
			'Segoe UI',
			-apple-system,
			BlinkMacSystemFont,
			'Helvetica Neue',
			Arial,
			sans-serif;
	}

	.oauth-card {
		/* Center only when the entire card fits, including the error message. */
		margin-block: auto;
		min-width: 0;
		overflow-wrap: anywhere;
		width: 100%;
		max-width: 360px;
		box-sizing: border-box;
		background: var(--lq-raised);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		padding: var(--lq-space-5);
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		box-shadow: 0 4px 14px color-mix(in srgb, var(--lq-shadow-ink) 4%, transparent);
	}

	.oauth-header {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	/* The plain wordmark of C32, in place of the old "LQ" tile. */
	.oauth-wordmark {
		font-size: 20px;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--lq-text);
	}

	.oauth-title {
		margin: 0;
		font-size: 24px;
		font-weight: 700;
		line-height: 1.3;
		letter-spacing: -0.02em;
		color: var(--lq-text);
	}

	.oauth-subtitle {
		margin: 0;
		font-size: 14px;
		color: var(--lq-text-secondary);
	}

	.oauth-form {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-3);
	}

	.form-row {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.form-row label {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--lq-text);
	}

	.form-row input {
		height: 44px;
		box-sizing: border-box;
		padding: 0 14px;
		border: 1px solid var(--lq-border-strong);
		border-radius: var(--lq-radius-input);
		background: var(--lq-canvas);
		color: var(--lq-text);
		font-size: 14.5px;
		font-family: inherit;
	}

	.form-row input:focus {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
		border-color: var(--lq-accent);
	}

	.oauth-submit {
		margin-top: 4px;
		height: 44px;
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: none;
		border-radius: var(--lq-radius-pill);
		padding: 0 14px;
		font-weight: 600;
		font-size: 14.5px;
		cursor: pointer;
		transition: opacity 0.15s;
	}

	.oauth-submit:hover:not(:disabled) {
		opacity: 0.9;
	}

	.oauth-submit:disabled {
		cursor: not-allowed;
		opacity: 0.6;
	}

	.oauth-status {
		margin: 0;
		padding: 8px 10px;
		border-radius: var(--lq-radius-input);
		font-size: 13px;
	}

	.oauth-status-error {
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		border: 1px solid var(--lq-error-border);
	}

	.oauth-footnote {
		margin: 0;
		font-size: 12px;
		color: var(--lq-text-secondary);
		line-height: 1.5;
	}
</style>
