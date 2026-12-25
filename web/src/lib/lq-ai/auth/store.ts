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
	typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

export interface AuthState {
	access_token: string | null;
	refresh_token: string | null;
	/** Unix-millis when the access token expires. Null when no session. */
	expires_at: number | null;
	user: User | null;
}

const STORAGE_KEY = 'lq_ai_auth';

const empty: AuthState = {
	access_token: null,
	refresh_token: null,
	expires_at: null,
	user: null
};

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
			user: parsed.user ?? null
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

export const auth: Writable<AuthState> = writable(loadInitial());

/** Set in place of `empty` when the stored session is someone else's and stays. */
const emptyHere: AuthState = { ...empty };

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
		user: params.user ?? state.user
	}));
	// A renewal says nothing about the person: a page that polls renews too.
	if (params.user) shareActivity(now);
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

/**
 * When the signed-in person last did something in any tab, and who that was:
 * "<time> <user id>". A tab left alone must not end a session another tab is
 * using, and must not take the next person's activity for this one's.
 */
export const LAST_ACTIVITY_KEY = 'lq_ai_last_activity';

/** Record activity by the signed-in person. Without a session there is none. */
export function shareActivity(at: number): void {
	const { access_token, user } = get(auth);
	if (!browser || !access_token) {
		return;
	}
	try {
		localStorage.setItem(LAST_ACTIVITY_KEY, `${at} ${user?.id ?? ''}`);
	} catch {
		// localStorage may be unavailable (private mode, quota); ignore.
	}
}

/**
 * When this tab's person was last active in any tab, or null when that is not
 * known. A time in the future is not trusted: the clock may have moved back.
 */
export function readSharedActivity(now: number): number | null {
	if (!browser) {
		return null;
	}
	try {
		const [at, who] = (localStorage.getItem(LAST_ACTIVITY_KEY) ?? '').split(' ');
		const ms = Number(at);
		return ms > 0 && ms <= now && who === (getCurrentUser()?.id ?? '') ? ms : null;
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
