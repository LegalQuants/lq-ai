import { wordWindow } from './wordWindow';
/**
 * LQ.AI auth store.
 *
 * Holds the access token, refresh token, expiry timestamp, and the current
 * user. Persists to `localStorage` under keys distinct from OpenWebUI's
 * `token` key (per ADR 0009).
 */
import { writable, get, type Writable } from 'svelte/store';

import { discardComposerPrefill } from '../chat/composerPrefill';
import type { User } from '../types';

// Avoid `$app/environment` so this module is portable to vitest's node
// runner without SvelteKit alias setup. Direct feature-detection on
// `localStorage` is equivalent for our purposes.
const browser =
	!wordWindow && typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

export interface AuthState {
	access_token: string | null;
	refresh_token: string | null;
	/** Unix-millis when the access token expires. Null when no session. */
	expires_at: number | null;
	user: User | null;
	/** Last sign-out already requested when this login completed. Survives rotation. */
	signed_in_after: number;
}

const STORAGE_KEY = 'lq_ai_auth';
const ACTIVITY_PREFIX = 'lq_ai_last_activity:';
export const IDLE_LOGOUT_AT_MS = 30 * 60 * 1000;

const empty: AuthState = {
	access_token: null,
	refresh_token: null,
	expires_at: null,
	user: null,
	signed_in_after: 0
};

/** Set in place of `empty` when the stored session is someone else's and stays. */
const emptyHere: AuthState = { ...empty };

function loadInitial(): AuthState {
	if (!browser) {
		return empty;
	}
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) {
			return empty;
		}
		const parsed = JSON.parse(raw) as Partial<AuthState>;
		return {
			access_token: parsed.access_token ?? null,
			refresh_token: parsed.refresh_token ?? null,
			expires_at: parsed.expires_at ?? null,
			user: parsed.user ?? null,
			signed_in_after: parsed.signed_in_after ?? 0
		};
	} catch {
		return empty;
	}
}

// A new sign-in owns a new cache, even when the same person signs in again.
let sessionGeneration = 0;

export function currentSessionGeneration(): number | null {
	return getAccessToken() ? sessionGeneration : null;
}

// Opening or typing on the login page must not renew another tab's session.
const onLoginPage = browser && window.location?.pathname === '/lq-ai/login';
export const auth: Writable<AuthState> = writable(onLoginPage ? emptyHere : loadInitial());

if (browser) {
	let owner = getCurrentUser()?.id;
	auth.subscribe((value) => {
		if (!value.access_token || value.user?.id !== owner) discardComposerPrefill();
		owner = value.user?.id;
		try {
			if (value.access_token) {
				localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
			} else if (value !== emptyHere) {
				localStorage.removeItem(STORAGE_KEY);
			}
		} catch {
			// localStorage may be unavailable (private mode, quota); ignore.
		}
	});
}

/**
 * Apply a successful login or refresh response to the store.
 */
export function setSession(params: {
	access_token: string;
	refresh_token?: string | null;
	expires_in: number;
	user?: User | null;
}): void {
	// Token rotation keeps the current generation. Login supplies a user.
	if (params.user || !getAccessToken()) sessionGeneration++;
	const now = Date.now();
	auth.update((state) => ({
		access_token: params.access_token,
		refresh_token: params.refresh_token ?? state.refresh_token,
		expires_at: now + params.expires_in * 1000,
		user: params.user ?? state.user,
		signed_in_after: params.user ? lastSignOutRequest() : state.signed_in_after
	}));
	// A renewal says nothing about the person: a page that polls renews too.
	if (params.user) {
		shareActivity(now);
		pruneExpiredActivity(now);
	}
}

/**
 * Update only the cached user (e.g. after `/users/me` or a password change
 * that clears `must_change_password`).
 */
export function setUser(user: User | null): void {
	auth.update((state) => ({ ...state, user }));
}

/**
 * Clear the session entirely, whoever stored it (logout, password change).
 */
export function clearSession(): void {
	auth.set(empty);
}

/**
 * Written when someone chooses to sign out, so that their other open tabs hear
 * of it. A session cleared for another reason does not write it: without Web
 * Locks a tab can clear the session because another tab has just renewed it.
 */
const SIGNED_OUT_KEY = 'lq_ai_signed_out_at';
const SIGN_OUT_REQUESTED_KEY = 'lq_ai_sign_out_requested_at';

function lastSignOutRequest(): number {
	try {
		return browser ? Number(localStorage.getItem(SIGN_OUT_REQUESTED_KEY)) || 0 : 0;
	} catch {
		return 0;
	}
}

/** Mark the click before waiting for the server, even for two clicks in one millisecond. */
export function beginSignOut(): number {
	const requested = Math.max(Date.now(), lastSignOutRequest() + 1);
	try {
		if (browser) localStorage.setItem(SIGN_OUT_REQUESTED_KEY, String(requested));
	} catch {
		// Storage is optional. Local sign-out must still work.
	}
	return requested;
}

/** End every login already present at the click, leaving subsequent sign-ins alone. */
export function finishSignOut(requested: number): void {
	if (get(auth).signed_in_after < requested) {
		auth.set(loadInitial().signed_in_after >= requested ? emptyHere : empty);
	}
	announceSignOut(requested);
}

/** Tell this browser's other tabs that the person has signed out. */
export function announceSignOut(requested = beginSignOut()): void {
	if (!browser) {
		return;
	}
	try {
		localStorage.setItem(SIGNED_OUT_KEY, String(requested));
	} catch {
		// localStorage may be unavailable (private mode, quota); ignore.
	}
}

/**
 * Call `handler` when this page outlives the session it was showing, so that it
 * can load afresh. That happens in two ways:
 *
 * - The person signs out in another tab. Each tab holds its own copy of the
 *   session in memory, which would go on working until the access token expires.
 * - The Back button brings back a page the browser had frozen. It hears nothing
 *   while frozen, and returns with everything it was showing.
 */
export function onSignedOutElsewhere(handler: () => void): () => void {
	if (!browser) {
		return () => undefined;
	}
	const onStorage = (event: StorageEvent) => {
		if (event.key !== SIGNED_OUT_KEY || !event.newValue) return;
		if (get(auth).signed_in_after >= Number(event.newValue)) return;
		// Someone may have signed in again before this tab heard. Clearing the
		// store clears storage too, so leave a session that is not this tab's.
		const stored = loadInitial().access_token;
		if (!stored || stored === getAccessToken()) clearSession();
		handler();
	};
	const onPageShow = (event: PageTransitionEvent) => {
		if (!event.persisted) return;
		const stored = loadInitial();
		const samePerson = stored.user?.id === getCurrentUser()?.id;
		if (!stored.access_token || !getAccessToken() || !samePerson) handler();
	};
	window.addEventListener('storage', onStorage);
	window.addEventListener('pageshow', onPageShow);
	return () => {
		window.removeEventListener('storage', onStorage);
		window.removeEventListener('pageshow', onPageShow);
	};
}

/**
 * Take the session another tab stored, when it is a newer session for the
 * same user. Refresh tokens rotate (PRD §5.1), so once another tab refreshes,
 * the token this tab holds is revoked and refreshing with it would fail.
 * Newer means a later expiry: every refresh sets one, while a tab that only
 * caches the user (`setUser`) writes back the older session it holds.
 * Returns `true` when a session was taken.
 */
export function adoptStoredSession(): boolean {
	if (!browser) {
		return false;
	}
	const stored = loadInitial();
	const current = get(auth);
	if (
		!stored.access_token ||
		!stored.refresh_token ||
		stored.refresh_token === current.refresh_token ||
		(stored.expires_at ?? 0) <= (current.expires_at ?? 0) ||
		(stored.user?.id ?? null) !== (current.user?.id ?? null)
	) {
		return false;
	}
	auth.set(stored);
	return true;
}

/**
 * End the session this tab holds, because it went idle or the server refused
 * it. Tabs share one stored session, and another tab may have stored a later
 * sign-in. That one stays: nothing here says it is over.
 */
export function endOwnSession(): void {
	const stored = loadInitial();
	const theirs =
		stored.access_token && stored.user && stored.user.id !== getCurrentUser()?.id;
	auth.set(theirs ? emptyHere : empty);
}

// On a new sign-in the stored session is fresh. Expired markers left by
// closed tabs can now be dropped without losing the expiry of a saved login.
function pruneExpiredActivity(now: number): void {
	if (!browser) return;
	try {
		for (let i = localStorage.length - 1; i >= 0; i--) {
			const key = localStorage.key(i);
			if (!key?.startsWith(ACTIVITY_PREFIX)) continue;
			const at = Number(localStorage.getItem(key));
			if (!Number.isFinite(at) || now - at >= IDLE_LOGOUT_AT_MS) {
				localStorage.removeItem(key);
			}
		}
	} catch {
		// Storage may be unavailable.
	}
}

/** Record activity by the signed-in person. Without a session there is none. */
export function shareActivity(at: number): void {
	const { access_token, user } = get(auth);
	if (!browser || !access_token || !user) {
		return;
	}
	try {
		// Separate keys keep simultaneous writes by different people independent.
		localStorage.setItem(ACTIVITY_PREFIX + user.id, String(at));
	} catch {
		// localStorage may be unavailable (private mode, quota); ignore.
	}
}

/**
 * When this tab's person was last active in any tab, or null when that is not
 * known. A time in the future is not trusted: the clock may have moved back.
 */
export function readSharedActivity(now: number): number | null {
	const user = getCurrentUser();
	if (!browser || !user) {
		return null;
	}
	try {
		const ms = Number(localStorage.getItem(ACTIVITY_PREFIX + user.id));
		return ms > 0 && ms <= now ? ms : null;
	} catch {
		return null;
	}
}

export function getAccessToken(): string | null {
	return get(auth).access_token;
}

export function getRefreshToken(): string | null {
	return get(auth).refresh_token;
}

export function getCurrentUser(): User | null {
	return get(auth).user;
}

/**
 * `true` when the access token is missing or within `marginSeconds` of
 * expiry. The default 60-second margin gives the refresh call a
 * safe window before the token actually expires.
 */
export function tokenIsStale(marginSeconds = 60): boolean {
	const state = get(auth);
	if (!state.access_token || !state.expires_at) {
		return true;
	}
	return Date.now() + marginSeconds * 1000 >= state.expires_at;
}
