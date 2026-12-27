<script lang="ts">
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	import { onDestroy, onMount, tick } from 'svelte';
	import { auth, setUser } from '../auth/store';
	import { cancelDeletion, getExportJob, requestDeletion, startExport } from '../api/users';
	import type { ExportJob } from '../types';
	import {
		type FinishedExport,
		finishedExport,
		forgetExportJob,
		rememberExportJob,
		resumeExportJob
	} from '../exportJob';
	import { MODAL_FOCUSABLE, modalKeyAction } from '../focusTrap';
	import LqText from './shared/LqText.svelte';
	import LqTitle from './shared/LqTitle.svelte';

	// ----- Export state -----

	type ExportState =
		| { kind: 'idle' }
		| { kind: 'starting' }
		| { kind: 'polling'; jobId: string }
		| FinishedExport
		| { kind: 'failed' };

	/** Where the export stands. A prop so that a test can render each state. */
	export let exportState: ExportState = { kind: 'idle' };
	let pollInterval: ReturnType<typeof setInterval> | null = null;
	let pollCount = 0;
	const MAX_POLLS = 60;

	function stopPolling() {
		if (pollInterval !== null) {
			clearInterval(pollInterval);
			pollInterval = null;
		}
		pollCount = 0;
	}

	let mounted = false;
	let destroyed = false;

	onMount(() => {
		mounted = true;
	});

	onDestroy(() => {
		destroyed = true;
		stopPolling();
	});

	$: userId = $auth.user?.id;
	$: if (mounted && userId) void resumeExport(userId);

	/** After a reload, pick up the export this browser last started for the user. */
	async function resumeExport(userId: string) {
		const resumed = await resumeExportJob(userId, getExportJob);
		// Leave anything the user has started in the meantime alone.
		if (destroyed || exportState.kind !== 'idle' || resumed.kind === 'none') return;
		exportState = resumed;
		if (resumed.kind === 'polling') startPolling(userId, resumed.jobId);
	}

	async function handleStartExport() {
		const userId = $auth.user?.id;
		exportState = { kind: 'starting' };
		try {
			const job = await startExport();
			if (userId && job.status !== 'failed') rememberExportJob(userId, job.job_id);
			// The job is remembered; a panel that is gone must not start polling.
			if (destroyed) return;
			const finished = finishedExport(job);
			if (finished) {
				exportState = finished;
				return;
			}
			if (job.status === 'failed') {
				exportState = { kind: 'failed' };
				return;
			}
			exportState = { kind: 'polling', jobId: job.job_id };
			startPolling(userId, job.job_id);
		} catch {
			exportState = { kind: 'failed' };
		}
	}

	function startPolling(userId: string | undefined, jobId: string) {
		stopPolling();
		pollInterval = setInterval(async () => {
			pollCount++;
			if (pollCount > MAX_POLLS) {
				// Shown as failed, so forgotten as failed: a job left queued would otherwise
				// come back after every reload and hide the Export button for another five minutes.
				stopPolling();
				if (userId) forgetExportJob(userId, jobId);
				exportState = { kind: 'failed' };
				return;
			}
			try {
				const job: ExportJob = await getExportJob(jobId);
				const finished = finishedExport(job);
				if (finished) {
					stopPolling();
					exportState = finished;
				} else if (job.status === 'failed') {
					stopPolling();
					if (userId) forgetExportJob(userId, jobId);
					exportState = { kind: 'failed' };
				}
			} catch {
				stopPolling();
				exportState = { kind: 'failed' };
			}
		}, 5000);
	}

	// ----- Delete state -----

	type DeleteState =
		| { kind: 'idle' }
		| { kind: 'confirm' }
		| { kind: 'requesting' }
		| { kind: 'cancelling' }
		| { kind: 'error'; message: string };

	let deleteState: DeleteState = { kind: 'idle' };
	let confirmEmail = '';
	let deleteTrigger: HTMLButtonElement | undefined;
	let confirmInput: HTMLInputElement | undefined;
	let confirmDialog: HTMLDivElement | undefined;

	/** The dialog's focusable elements in document order, less disabled and hidden ones. */
	function dialogFocusables(): HTMLElement[] {
		if (!confirmDialog) return [];
		return [...confirmDialog.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)].filter(
			(el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0
		);
	}

	// On the window, not the dialog, so that Escape closes it and Tab comes back
	// into it wherever focus is (W099: Shift+Tab used to reach the page behind,
	// where Escape then did nothing).
	function handleWindowKeydown(e: KeyboardEvent) {
		if (deleteState.kind !== 'confirm') return;
		const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const action = modalKeyAction(e.key, e.shiftKey, dialogFocusables(), current);
		if (action.close) {
			e.preventDefault();
			void closeConfirm();
		} else if (action.focus) {
			e.preventDefault();
			action.focus.focus();
		}
	}

	// Focus that lands outside the open dialog by any other route goes back into it.
	function handleDocumentFocusin(e: FocusEvent) {
		if (deleteState.kind !== 'confirm' || !confirmDialog) return;
		if (e.target instanceof Node && confirmDialog.contains(e.target)) return;
		confirmInput?.focus();
	}

	$: userEmail = $auth.user?.email ?? '';
	$: confirmReady = userEmail.length > 0 && confirmEmail === userEmail;
	$: scheduledAt = $auth.user?.deletion_scheduled_at;

	function updateSchedule(userId: string, date: string | null) {
		if ($auth.user?.id === userId) {
			setUser({ ...$auth.user, deletion_scheduled_at: date });
		}
	}

	async function openConfirm() {
		confirmEmail = '';
		deleteState = { kind: 'confirm' };
		// Move into the dialog, so that Escape reaches it straight away.
		await tick();
		confirmInput?.focus();
	}

	async function closeConfirm() {
		deleteState = { kind: 'idle' };
		confirmEmail = '';
		// Cancel and Escape return focus to the button that opened the dialog.
		await tick();
		deleteTrigger?.focus();
	}

	async function handleRequestDeletion() {
		const userId = $auth.user?.id;
		if (!userId || !confirmReady || scheduledAt) return;
		deleteState = { kind: 'requesting' };
		try {
			const res = await requestDeletion();
			updateSchedule(userId, res.scheduled_deletion_at);
			deleteState = { kind: 'idle' };
		} catch (e: unknown) {
			const msg = e instanceof Error ? e.message : 'Request failed. Please try again.';
			deleteState = { kind: 'error', message: msg };
		}
	}

	async function handleCancelDeletion() {
		const userId = $auth.user?.id;
		if (!userId || !scheduledAt) return;
		deleteState = { kind: 'cancelling' };
		try {
			await cancelDeletion();
			updateSchedule(userId, null);
			deleteState = { kind: 'idle' };
		} catch (e: unknown) {
			const msg = e instanceof Error ? e.message : 'Cancellation failed. Please try again.';
			deleteState = { kind: 'error', message: msg };
		}
	}

	function formatDate(iso: string): string {
		try {
			return new Date(iso).toLocaleDateString(undefined, {
				year: 'numeric',
				month: 'long',
				day: 'numeric'
			});
		} catch {
			return iso;
		}
	}

	$: deleteErrorState = deleteState.kind === 'error' ? deleteState : null;
</script>

<!-- Inert behind the delete dialog, which is outside it: the trigger stays mounted there for
     focus to return to, and must not be reachable by Tab while the dialog is open. -->
<div class="aed-panel" inert={deleteState.kind === 'confirm'}>
	<!-- ── Export section ─────────────────────────────── -->
	<section class="aed-section">
		<h3 class="section-title">Export my data</h3>
		<LqText as="p" size="14" tone="secondary" style="margin-bottom: var(--lq-space-3);">
			Download a copy of your chats, files, matters, knowledge bases and saved skill work. The download link works for up to 24 hours.
		</LqText>

		{#if exportState.kind === 'idle'}
			<button type="button" class="lq-btn-secondary" on:click={handleStartExport}>
				Export my data
			</button>

		{:else if exportState.kind === 'starting' || exportState.kind === 'polling'}
			<p class="status-msg">Building export… (this can take a minute)</p>

		{:else if exportState.kind === 'done'}
			<div class="export-done">
				{#if exportState.missingFiles === null}
					<p class="status-msg status-msg--warn" role="alert">
						<LqToneIcon tone="warning" />
						We couldn’t verify that every upload was copied. Before deleting your account,
						check the ZIP’s <code>files/</code> folder for names ending in
						<code>__MISSING.txt</code>.
					</p>
				{:else if exportState.missingFiles.length}
					<div role="alert">
						<p class="status-msg status-msg--warn">
							<LqToneIcon tone="warning" />
							Your export is ready, but these files could not be copied into it:
						</p>
						<ul class="status-msg missing-files">
							{#each exportState.missingFiles as name}
								<li>{name}</li>
							{/each}
						</ul>
					</div>
				{:else}
					<p class="status-msg status-msg--ok">Your export is ready.</p>
				{/if}
				<a
					href={exportState.downloadUrl}
					class="lq-btn-primary download-link"
					download
					rel="noopener noreferrer"
				>
					Download (.zip)
				</a>
				<LqText as="p" size="12" tone="tertiary" style="margin-top: var(--lq-space-2);">
					Link expires within 24 hours.
				</LqText>
				<button type="button" class="lq-btn-ghost" on:click={handleStartExport}>
					{exportState.missingFiles?.length ? 'Try again' : 'Start a new export'}
				</button>
			</div>

		{:else if exportState.kind === 'failed'}
			<p class="status-msg status-msg--err">Export failed.</p>
			<button
				type="button"
				class="lq-btn-ghost"
				style="margin-top: var(--lq-space-2);"
				on:click={() => { exportState = { kind: 'idle' }; }}
			>
				Try again
			</button>
		{/if}
	</section>

	<div class="section-divider" role="separator"></div>

	<!-- ── Delete section ────────────────────────────── -->
	<section class="aed-section">
		<h3 class="section-title">Delete my account</h3>
		<LqText as="p" size="14" tone="secondary" style="margin-bottom: var(--lq-space-3);">
			Schedule your account for permanent deletion. To cancel during the grace period, sign in, open Account settings and select Cancel deletion.
		</LqText>

		{#if deleteState.kind === 'requesting' || deleteState.kind === 'cancelling'}
			<p class="status-msg">Please wait…</p>

		{:else if scheduledAt}
			<div class="scheduled-block">
				{#if deleteErrorState}
					<p role="alert" class="status-msg status-msg--err">{deleteErrorState.message}</p>
				{/if}
				<p class="status-msg status-msg--warn">
					<LqToneIcon tone="warning" />
					Your account is scheduled for deletion on
					<strong>{formatDate(scheduledAt)}</strong>.
				</p>
				<button
					type="button"
					class="lq-btn-secondary"
					style="margin-top: var(--lq-space-3);"
					on:click={handleCancelDeletion}
				>
					Cancel deletion
				</button>
			</div>

		{:else if deleteErrorState}
			<p class="status-msg status-msg--err">{deleteErrorState.message}</p>
			<button
				type="button"
				class="lq-btn-ghost"
				style="margin-top: var(--lq-space-2);"
				on:click={() => { deleteState = { kind: 'idle' }; }}
			>
				Dismiss
			</button>
		{:else if deleteState.kind === 'idle' || deleteState.kind === 'confirm'}
			<!-- Stays mounted behind the dialog so that focus can return to it. -->
			<button
				type="button"
				class="lq-btn-danger"
				bind:this={deleteTrigger}
				on:click={openConfirm}
			>
				Delete my account…
			</button>
		{/if}
	</section>
</div>

<!-- ── Confirmation modal ───────────────────────────── -->
{#if deleteState.kind === 'confirm'}
	<div
		class="modal-backdrop"
		role="dialog"
		aria-modal="true"
		aria-labelledby="delete-confirm-title"
		tabindex="-1"
		bind:this={confirmDialog}
	>
		<div class="modal" role="document">
			<LqTitle order={2} size="20" weight="bold" tone="primary" id="delete-confirm-title" style="margin-bottom: var(--lq-space-4);">
				Delete account
			</LqTitle>
			<LqText as="p" size="14" tone="primary" style="margin-bottom: var(--lq-space-4);">
				This will schedule your account for permanent deletion. To confirm, type your email address below.
			</LqText>
			<label class="field-label" for="confirm-email">
				Type <strong>{userEmail}</strong> to confirm
			</label>
			<input
				id="confirm-email"
				bind:this={confirmInput}
				type="email"
				class="lq-input"
				placeholder={userEmail}
				bind:value={confirmEmail}
				on:keydown={(e) => e.key === 'Enter' && confirmReady && handleRequestDeletion()}
				style="margin-bottom: var(--lq-space-6);"
				autocomplete="off"
			/>
			<div class="modal-actions">
				<button type="button" class="lq-btn-ghost" on:click={closeConfirm}>Cancel</button>
				<button
					type="button"
					class="lq-btn-danger"
					disabled={!confirmReady}
					on:click={handleRequestDeletion}
				>
					Confirm deletion
				</button>
			</div>
		</div>
	</div>
{/if}

<svelte:window on:keydown={handleWindowKeydown} />
<svelte:document on:focusin={handleDocumentFocusin} />

<style>
	.aed-panel {
		display: flex;
		flex-direction: column;
		gap: 0;
	}

	.aed-section {
		padding: var(--lq-space-4) 0;
	}

	.section-divider {
		border-top: 1px solid var(--lq-border);
	}

	.section-title {
		font-size: 16px;
		font-weight: 600;
		color: var(--lq-text);
		margin-bottom: var(--lq-space-2);
	}

	.status-msg {
		font-size: 14px;
		color: var(--lq-text-secondary);
	}
	.status-msg--ok { color: var(--lq-accent); font-weight: 500; }
	.status-msg--err { color: var(--lq-error); }
	.status-msg--warn { color: var(--lq-warn); }

	.missing-files {
		list-style: disc;
		padding-left: var(--lq-space-4);
		overflow-wrap: anywhere;
	}

	.export-done {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--lq-space-2);
	}

	.download-link {
		text-decoration: none;
		display: inline-block;
	}

	.scheduled-block {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
	}

	.field-label {
		display: block;
		font-size: 13px;
		color: var(--lq-text-secondary);
		margin-bottom: var(--lq-space-2);
	}

	.lq-input {
		display: block;
		width: 100%;
		padding: var(--lq-space-2) var(--lq-space-3);
		border: 1px solid var(--lq-border-strong);
		border-radius: var(--lq-radius-input);
		font-size: 14px;
		color: var(--lq-text);
		background: var(--lq-canvas);
		box-sizing: border-box;
	}
	.lq-input:focus { outline: 2px solid var(--lq-accent); outline-offset: 1px; }

	.modal-backdrop {
		position: fixed; inset: 0;
		background: color-mix(in srgb, var(--lq-scrim-ink) 35%, transparent);
		display: flex; align-items: center; justify-content: center;
		z-index: 100;
	}
	.modal {
		background: var(--lq-canvas);
		border-radius: var(--lq-radius-card);
		padding: var(--lq-space-6);
		max-width: 480px;
		width: calc(100% - 32px);
		box-shadow:
			0 24px 64px color-mix(in srgb, var(--lq-shadow-ink) 18%, transparent),
			0 0 0 1px var(--lq-raised-edge);
	}
	.modal-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--lq-space-2);
	}

	/* Danger variant — defined here per Wave A per-component pattern; downstream
	   forks can extract to practice.css when danger states appear elsewhere. */
	/* Red for the destructive role (ADR 0045 §1), at the sections' 32 px height. */
	.lq-btn-danger {
		height: 32px;
		box-sizing: border-box;
		background: var(--lq-canvas);
		color: var(--lq-error);
		border: 1.5px solid var(--lq-error);
		border-radius: var(--lq-radius-pill);
		padding: 0 13px;
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
	}
	.lq-btn-danger:hover { background: var(--lq-error); color: var(--lq-on-accent); }
	.lq-btn-danger:focus-visible { outline: 2px solid var(--lq-error); outline-offset: 2px; }
	.lq-btn-danger:disabled { opacity: 0.5; cursor: not-allowed; }

	.lq-btn-primary {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 0;
		border-radius: var(--lq-radius-pill);
		padding: var(--lq-space-2) var(--lq-space-4);
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
	}
	.lq-btn-primary:hover { opacity: 0.85; }
	.lq-btn-primary:focus-visible { outline: 2px solid var(--lq-accent); outline-offset: 2px; }

	/* The board's outline pill (#45), as Password's "Change password" draws it. */
	.lq-btn-secondary {
		height: 32px;
		box-sizing: border-box;
		background: transparent;
		color: var(--lq-text);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: 0 13px;
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
	}
	.lq-btn-secondary:hover { background: var(--lq-surface-hover); }
	.lq-btn-secondary:focus-visible { outline: 2px solid var(--lq-accent); outline-offset: 2px; }

	.lq-btn-ghost {
		background: transparent;
		color: var(--lq-text-secondary);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: var(--lq-space-2) var(--lq-space-4);
		font-size: 14px;
		cursor: pointer;
	}
	.lq-btn-ghost:hover { background: var(--lq-inset); }
	.lq-btn-ghost:focus-visible { outline: 2px solid var(--lq-accent); outline-offset: 2px; }
</style>
