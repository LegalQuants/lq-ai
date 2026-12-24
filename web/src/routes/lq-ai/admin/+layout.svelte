<script lang="ts">
	/**
	 * Admin pages: the one gate for every address under /lq-ai/admin. Only a
	 * person with the `is_admin` flag (`adminGate`) gets anything rendered;
	 * for anyone else no page mounts, so nothing of Admin shows before the
	 * redirect. The left sidebar carries Admin's own navigation (C54), and the
	 * api keeps its own admin checks.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { adminGate, redirectNonAdmin } from '$lib/lq-ai/admin/gates';
	import { auth } from '$lib/lq-ai/auth/store';

	$: allowed = adminGate($auth.user) === 'allowed';

	// The redirect runs from mount onwards and again whenever the person stops
	// passing the gate (the session is cleared, or the flag is lost on a
	// /users/me refresh), so the page never sits empty under Admin.
	let mounted = false;
	let redirected = false;
	onMount(() => {
		mounted = true;
	});
	$: if (mounted && !allowed && !redirected) {
		redirected = true;
		void redirectNonAdmin($auth.user, goto, $page.url.pathname);
	}
</script>

{#if allowed}
	<div class="admin-shell">
		<div class="admin-content">
			<slot />
		</div>
	</div>
{/if}

<style>
	.admin-shell {
		display: flex;
		flex-direction: column;
		gap: 0;
		width: 100%;
		min-height: 0;
	}

	.admin-content {
		flex: 1;
		min-width: 0;
	}
</style>
