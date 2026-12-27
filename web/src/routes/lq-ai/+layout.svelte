<script lang="ts">
	/**
	 * LQ.AI shell layout. Acts as the auth gate + force-change-password gate
	 * for every route under `/lq-ai/*` except `/lq-ai/login` and
	 * `/lq-ai/change-password`.
	 *
	 * - No access token → redirect to /lq-ai/login.
	 * - Access token but `must_change_password` → redirect to /lq-ai/change-password.
	 * - Otherwise: render the child route.
	 *
	 * The chrome (ADR 0045 §6): the left sidebar, the page header over the
	 * main column and the right sidebar, on every signed-in route. The sign-in
	 * and forced password change routes keep their minimal chrome: the page
	 * and the attribution footer only. The gates stay here, not in the chrome.
	 */
	import { onMount, onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';

	import { wordWindow } from '$lib/lq-ai/auth/wordWindow';
	import { auth, onSignedOutElsewhere } from '$lib/lq-ai/auth/store';
	import { authApi } from '$lib/lq-ai/api';
	import { LQAIApiError, PasswordChangeRequiredError } from '$lib/lq-ai/api/client';
	import ShellAttribution from '$lib/lq-ai/components/ShellAttribution.svelte';
	import SessionTimeoutWarning from '$lib/lq-ai/components/SessionTimeoutWarning.svelte';
	import ShellSidebar from '$lib/lq-ai/components/ShellSidebar.svelte';
	import PageHeader from '$lib/lq-ai/components/PageHeader.svelte';
	import RightSidebar from '$lib/lq-ai/components/RightSidebar.svelte';
	import { autonomousChromeEnabled, initPreferences } from '$lib/lq-ai/stores/preferences';
	import { startTracker, stopTracker, noteActivity } from '$lib/lq-ai/stores/sessionActivity';
	import '$lib/lq-ai/styles/practice.css';
	import '$lib/lq-ai/styles/typography.css';
	import '$lib/lq-ai/styles/prose.css';

	let booted = false;
	let mounted = false;
	let gateRun = 0;

	function isAuthExempt(pathname: string): boolean {
		return pathname === '/lq-ai/login' || pathname === '/lq-ai/change-password';
	}

	$: pathname = $page.url.pathname;
	// The layout survives redirects. Check again when entering or leaving an
	// auth page, while keeping the shell mounted between protected pages.
	$: authPage = isAuthExempt(pathname) ? pathname : null;
	$: if (mounted) void gate(authPage);

	async function gate(authPage: string | null) {
		const run = ++gateRun;
		booted = false;
		if (!$auth.access_token) {
			if (!authPage) {
				void goto('/lq-ai/login');
				return;
			}
			booted = true;
			return;
		}

		// Refresh `/users/me` to pick up server-side flag changes.
		try {
			const user = await authApi.getCurrentUser();
			if (run !== gateRun) return;
			if (user.must_change_password && authPage !== '/lq-ai/change-password') {
				void goto('/lq-ai/change-password');
				return;
			}
		} catch (e: unknown) {
			if (run !== gateRun) return;
			if (e instanceof PasswordChangeRequiredError) {
				if (authPage !== '/lq-ai/change-password') {
					void goto('/lq-ai/change-password');
					return;
				}
			} else if (e instanceof LQAIApiError && e.status === 401) {
				if (authPage !== '/lq-ai/login') {
					void goto('/lq-ai/login');
					return;
				}
			} else {
				console.error('lq-ai: failed to refresh user', e);
			}
		}
		booted = true;
	}

	let activityHandler: (() => void) | null = null;
	// `wheel` because pages here scroll in panels, whose `scroll` events do not reach the window.
	// Nor should they: a chat scrolls itself as an answer arrives.
	const ACTIVITY_EVENTS = ['mousedown', 'keydown', 'scroll', 'wheel', 'touchstart'] as const;

	// The sidebar chrome is for a signed-in person. Sign-in and forced password
	// change keep their minimal chrome, and so does the moment a signed-out
	// visit spends redirecting to sign-in: the sidebar's lists and bell never
	// load without a session.
	$: sidebarChrome = !isAuthExempt(pathname) && !!$auth.access_token;

	// Signed out in another tab. Load the app afresh, so that nothing this tab
	// holds in memory stays; the gate then opens sign-in, or the new session.
	onMount(() =>
		onSignedOutElsewhere(() => {
			if (pathname !== '/lq-ai/login') window.location.assign('/lq-ai');
		})
	);

	onMount(() => {
		if (wordWindow) {
			booted = true;
			return;
		}
		// Layouts survive client-side sign-in/navigation. Sync each new signed-in user,
		// and let the store discard responses from an earlier session.
		let preferenceUserId: string | null = null;
		const unsubscribePreferences = auth.subscribe((session) => {
			const userId = session.access_token ? (session.user?.id ?? null) : null;
			if (userId === preferenceUserId) return;
			preferenceUserId = userId;
			if (userId) void initPreferences();
		});
		mounted = true;
		// Also when the first page is sign-in: this layout then survives into the
		// signed-in pages, and onMount does not run again.
		startTracker(() => {
			if (pathname === '/lq-ai/login') return;
			// The reload drops the chats and matters held in memory. It comes second so
			// that Back leads to sign-in, not to a page the browser had kept.
			void goto('/lq-ai/login?reason=idle-timeout').then(() => window.location.reload());
		});
		activityHandler = () => noteActivity();
		ACTIVITY_EVENTS.forEach((e) =>
			window.addEventListener(e, activityHandler!, { passive: true })
		);
		return unsubscribePreferences;
	});

	onDestroy(() => {
		gateRun++;
		if (!wordWindow) stopTracker();
		if (activityHandler) {
			ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, activityHandler!));
			activityHandler = null;
		}
	});
</script>

{#if booted}
	<div class="lq-shell" class:lq-shell-sidebar={sidebarChrome}>
		{#if sidebarChrome}
			<ShellSidebar
				user={$auth.user ?? null}
				{pathname}
				urlChatId={$page.url.searchParams.get('id')}
				automations={$autonomousChromeEnabled}
			/>
			<PageHeader {pathname} search={$page.url.search} />
		{/if}
		<main id="lq-main">
			<slot />
		</main>
		{#if sidebarChrome}
			<RightSidebar {pathname} search={$page.url.search} />
		{/if}
		<ShellAttribution {sidebarChrome} />
		{#if !wordWindow}<SessionTimeoutWarning />{/if}
	</div>
{/if}

<style>
	/* OpenWebUI's app.html pins html { overflow-y: hidden !important; } so
	   the chat UI can manage its own scroll containers. The LQ.AI shell's
	   non-chat surfaces (settings, admin sub-routes, trust page) need a
	   scrollable main; the chat shell already wraps itself in flex+
	   overflow-hidden and manages internal scroll, so adding overflow-y
	   here doesn't disturb it. min-height: 0 lets flex children shrink
	   correctly inside the column. */
	.lq-shell { background: var(--lq-canvas); color: var(--lq-text); height: 100vh; display: flex; flex-direction: column; }
	/* Tailwind's preflight makes every svg a block. LQ.AI's Tabler icons sit in a line of text
	   (a note's warning icon, an icon in a sentence), so they flow inline with it; in a flex
	   row they are flex items either way (ADR 0045 §5, S1-3b). */
	.lq-shell :global(.tabler-icon) { display: inline-block; vertical-align: -0.125em; }
	main { flex: 1; min-height: 0; overflow-y: auto; }
	/* Signed in: left sidebar | page header over main | right sidebar. The
	   header and the right sidebar are absent when the page has nothing for
	   them, and the middle column takes the space. Explicit placement keeps
	   main in its row when the header is absent. */
	.lq-shell-sidebar {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		grid-template-rows: auto minmax(0, 1fr) auto;
	}
	.lq-shell-sidebar > :global(.lq-sidebar) {
		grid-column: 1;
		grid-row: 1 / -1;
	}
	.lq-shell-sidebar > :global(.lq-page-header) {
		grid-column: 2;
		grid-row: 1;
	}
	.lq-shell-sidebar main {
		grid-column: 2;
		grid-row: 2;
		min-width: 0;
	}
	/* The attribution footer below the page, present only while the left
	   sidebar is collapsed to its strip (see ShellAttribution). */
	.lq-shell-sidebar > :global([data-testid='lq-ai-dual-branding-footer']) {
		grid-column: 2;
		grid-row: 3;
		min-width: 0;
	}
	.lq-shell-sidebar > :global(.lq-right-sidebar) {
		grid-column: 3;
		grid-row: 1 / -1;
	}
</style>
