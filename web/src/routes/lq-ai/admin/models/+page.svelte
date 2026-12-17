<script lang="ts">
	/**
	 * /lq-ai/admin/models — admin alias editor (D0.5).
	 *
	 * Route guard: redirects non-admins to /lq-ai with a flash error.
	 * Lists all configured aliases; supports create / edit / delete.
	 *
	 * After a successful mutation, the page refreshes BOTH the alias
	 * list AND the model picker's cache (via invalidating
	 * sessionStorage so the next /lq-ai navigation refetches /v1/models).
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';

	import { adminApi, modelsApi } from '$lib/lq-ai/api';
	import { auth } from '$lib/lq-ai/auth/store';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import type { Alias, AliasFallback, ProviderKeyStatus } from '$lib/lq-ai/api/admin';

	import { guardThen } from '$lib/lq-ai/admin/gates';
	import AliasTable from '$lib/lq-ai/components/AliasTable.svelte';
	import AliasForm from '$lib/lq-ai/components/AliasForm.svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';

	let aliases: Alias[] = [];
	let availableProviders: Array<{ name: string; type: string }> = [];
	let providerModels: Record<string, string[]> = {};
	let loading = true;
	let busy = false;
	let editing: Alias | null | 'new' = null;
	let serverError: string | null = null;
	/** A failed Delete. Separate from the form's error; cleared when a form opens. */
	let deleteError: string | null = null;
	$: if (editing !== null) deleteError = null;
	let listError: string | null = null;
	let keys: ProviderKeyStatus[] | null = null;
	let keysSettled = false;

	// Route guard (`guardThen`): sign-in without a session, back to /lq-ai
	// without admin rights, and no request either way.
	function bootstrap(): Promise<boolean> {
		return guardThen($auth.user, goto, '/lq-ai/admin/models', loadAll);
	}

	async function loadAll() {
		loading = true;
		// The provider-key status the Provider keys page shows, read on its own
		// so a failure never stops the aliases loading: an alias whose provider
		// has no key set is marked (C26); without the status nothing is marked
		// and the page says so.
		const keyRequest = adminApi.listProviderKeys().then(
			(res) => res.provider_keys,
			(err) => {
				console.error('admin: provider key status failed', err);
				return null;
			}
		);
		try {
			// Three sources, in parallel:
			//   1. listAliases — current admin alias config
			//   2. getAdminConfig — provider definitions (names + types,
			//      used for the provider dropdown)
			//   3. listModels — D0's *live* discovery from each provider
			//      (Ollama /api/tags + Anthropic /v1/models). This is the
			//      authoritative source for "what can this provider serve
			//      RIGHT NOW", not gateway.yaml's static curated list.
			const [list, cfg, models] = await Promise.all([
				adminApi.listAliases(),
				adminApi.getAdminConfig(),
				modelsApi.listModels()
			]);
			aliases = list.data;
			availableProviders = (cfg.providers ?? [])
				.filter((p) => p.enabled !== false)
				.map((p) => ({ name: p.name, type: p.type }));

			// Build providerModels from D0's live discovery. Each
			// `provider_native` row is `<provider>/<model>` owned_by the
			// provider name; collect them grouped by owned_by.
			const dynamic: Record<string, string[]> = {};
			for (const m of models.data) {
				if (m.lq_ai_kind !== 'provider_native') continue;
				const slash = m.id.indexOf('/');
				if (slash < 0) continue;
				const provider = m.owned_by;
				const model = m.id.slice(slash + 1);
				if (!dynamic[provider]) dynamic[provider] = [];
				if (!dynamic[provider].includes(model)) dynamic[provider].push(model);
			}

			// Fall back to gateway.yaml's static `providers[].models` ONLY for
			// providers where dynamic discovery returned nothing (e.g.,
			// provider with no live catalog endpoint, or the operator
			// running offline). The static list is the operator's
			// curated guidance; the dynamic list is reality.
			for (const p of cfg.providers ?? []) {
				if (!dynamic[p.name] && Array.isArray(p.models)) {
					dynamic[p.name] = p.models;
				}
			}
			providerModels = dynamic;
		} catch (e) {
			console.error('admin: bootstrap failed', e);
			listError = e instanceof Error ? e.message : 'Failed to load aliases';
		} finally {
			loading = false;
		}
		keys = await keyRequest;
		keysSettled = true;
	}

	function invalidateModelPickerCache() {
		// The picker reads /v1/models on shell-mount. Bump a sessionStorage
		// key so a navigation back to /lq-ai forces a fresh fetch on the
		// next page load. Belt-and-suspenders: even without this, the
		// shell remounts on goto('/lq-ai') and listModels runs again.
		try {
			if (typeof window !== 'undefined') {
				window.sessionStorage.setItem('lq-ai:models-stale', String(Date.now()));
			}
		} catch {
			// sessionStorage unavailable (private mode) — best effort.
		}
	}

	async function refreshList() {
		try {
			const list = await adminApi.listAliases();
			aliases = list.data;
		} catch (e) {
			console.error('admin: refresh failed', e);
		}
	}

	async function handleCreate(payload: {
		name: string;
		provider: string;
		model: string;
		fallback: AliasFallback[];
	}) {
		busy = true;
		serverError = null;
		try {
			await adminApi.createAlias(payload);
			editing = null;
			invalidateModelPickerCache();
			await refreshList();
		} catch (e) {
			serverError = describeError(e);
		} finally {
			busy = false;
		}
	}

	async function handleUpdate(
		original: Alias,
		payload: { provider: string; model: string; fallback: AliasFallback[] }
	) {
		busy = true;
		serverError = null;
		try {
			await adminApi.updateAlias(original.name, payload);
			editing = null;
			invalidateModelPickerCache();
			await refreshList();
		} catch (e) {
			serverError = describeError(e);
		} finally {
			busy = false;
		}
	}

	// Called once Delete is confirmed in the row's menu (AliasTable), which asks
	// the question this page's confirm dialog asked, word for word.
	async function handleDelete(alias: Alias) {
		busy = true;
		deleteError = null;
		try {
			await adminApi.deleteAlias(alias.name);
			invalidateModelPickerCache();
			await refreshList();
		} catch (e) {
			// Its own error, shown on the page only (never inside a form opened
			// later), with the server's message as the other Admin pages show it.
			deleteError = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	function describeError(e: unknown): string {
		if (e instanceof LQAIApiError) {
			return `${e.code}: ${e.message}`;
		}
		return e instanceof Error ? e.message : 'Request failed';
	}

	onMount(bootstrap);

	// The page title in the shell header (interface-redesign S2-2), with its
	// main action, "New alias", at the header's end (board #39, C14, C48). As
	// before, it shows only while no form is open and waits for the list.
	const pageShell = usePageShell({ title: 'Models' });
	$: pageShell.header({
		title: 'Models',
		actions:
			editing === null
				? [
						{
							label: 'New alias',
							variant: 'primary',
							disabled: loading,
							onSelect: () => (editing = 'new'),
							testId: 'lq-ai-admin-new-alias'
						}
					]
				: []
	});
</script>

<div class="p-6 max-w-4xl mx-auto space-y-4" data-testid="lq-ai-admin-models">
	<LqText as="p" size="14" tone="secondary" class="mt-1">
		The model aliases skills and the model picker use. Changes apply to new requests at once;
		requests already running finish on the old settings.
	</LqText>

	{#if listError}
		<LqText as="div" size="13.5" tone="danger" style="background: var(--lq-error-soft); border: 1px solid var(--lq-error); border-radius: var(--lq-radius-input); padding: var(--lq-space-2) var(--lq-space-3);">
			{listError}
		</LqText>
	{/if}

	{#if deleteError && editing === null}
		<!-- A failed Delete, kept apart from the form's own error: it shows only here, while no
		     form is open (one alert per error). On main a failed Delete was silent. -->
		<LqText
			as="div"
			size="13.5"
			tone="danger"
			role="alert"
			data-testid="lq-ai-admin-models-action-error"
			style="background: var(--lq-error-soft); border: 1px solid var(--lq-error); border-radius: var(--lq-radius-input); padding: var(--lq-space-2) var(--lq-space-3);"
		>
			{deleteError}
		</LqText>
	{/if}

	{#if loading}
		<LqText as="div" size="14" tone="secondary">Loading…</LqText>
	{:else}
		<AliasTable
			{aliases}
			{busy}
			{keys}
			onEdit={(alias) => (editing = alias)}
			onDelete={handleDelete}
		/>
		{#if keysSettled && keys === null && aliases.length > 0}
			<LqText as="p" size="12.5" tone="secondary" data-testid="lq-ai-alias-key-status-unknown">
				Could not load the provider key status, so aliases are not checked for a missing key.
			</LqText>
		{/if}
	{/if}

	{#if editing === 'new'}
		<AliasForm
			alias={null}
			{availableProviders}
			{providerModels}
			submitting={busy}
			{serverError}
			onSubmit={handleCreate}
			onCancel={() => {
				editing = null;
				serverError = null;
			}}
		/>
	{:else if editing && typeof editing !== 'string'}
		<AliasForm
			alias={editing}
			{availableProviders}
			{providerModels}
			submitting={busy}
			{serverError}
			onSubmit={(p) => editing && typeof editing !== 'string' && handleUpdate(editing, p)}
			onCancel={() => {
				editing = null;
				serverError = null;
			}}
		/>
	{/if}
</div>
