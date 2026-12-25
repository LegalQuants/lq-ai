/**
 * Session-activity tracker.
 *
 * Tracks user idle time, posts /auth/refresh (debounced to once per minute)
 * on activity, shows a warning at 25 minutes idle, and signs this browser out
 * at 30 minutes idle.
 *
 * The browser has to end the session itself. The backend checks the idle
 * window only when a token is refreshed (migration 0018, PRD §5.1), and a page
 * that polls refreshes with nobody there, so the backend alone never sees that
 * session as idle.
 */
import { writable, get } from 'svelte/store';

import { refreshSession } from '../api';
import {
	endOwnSession,
	getAccessToken,
	getRefreshToken,
	readSharedActivity,
	shareActivity
} from '../auth/store';

export const IDLE_WARN_AT_MS = 25 * 60 * 1000; // 25 minutes
export const IDLE_LOGOUT_AT_MS = 30 * 60 * 1000; // 30 minutes
export const REFRESH_DEBOUNCE_MS = 60 * 1000; // refresh at most once per minute
export const CHECK_INTERVAL_MS = 30 * 1000; // check twice per minute

/** Scrolling fires constantly; other tabs need the time only to the second. */
const SHARE_EVERY_MS = 1000;

export interface SessionActivityState {
	lastActivityMs: number;
	showWarning: boolean;
}

export const sessionActivity = writable<SessionActivityState>({
	lastActivityMs: Date.now(),
	showWarning: false
});

let watchInterval: ReturnType<typeof setInterval> | null = null;
let onIdle: (() => void) | null = null;
let lastRefreshMs = 0;
let lastSharedMs = 0;

/**
 * How long the signed-in person has done nothing in any tab. A tab whose
 * session was refused counts its own time: what it shows still has to go.
 */
function idleFor(now: number): number {
	return now - Math.max(get(sessionActivity).lastActivityMs, readSharedActivity(now) ?? 0);
}

/**
 * Sign this browser out. Only the stored session goes: POST /auth/logout would
 * end the person's sessions on every device. This tab's idle time starts again
 * so that it fires once, but the shared time stays, because another idle tab
 * still holds the session in memory and has to reach the same decision.
 */
function endIdleSession(now: number): void {
	sessionActivity.set({ lastActivityMs: now, showWarning: false });
	endOwnSession();
	onIdle?.();
}

export function noteActivity(): void {
	const now = Date.now();
	// The check runs on a timer, which stops while a computer sleeps. The first
	// click after that must not renew a session that is already over.
	if (watchInterval && idleFor(now) >= IDLE_LOGOUT_AT_MS) {
		endIdleSession(now);
		return;
	}
	sessionActivity.set({ lastActivityMs: now, showWarning: false });
	if (Math.abs(now - lastSharedMs) >= SHARE_EVERY_MS) {
		lastSharedMs = now;
		shareActivity(now);
	}
	if (now - lastRefreshMs > REFRESH_DEBOUNCE_MS) {
		lastRefreshMs = now;
		if (getRefreshToken()) {
			// Shares the client's refresh, so it never spends the refresh token
			// a 401 retry is already spending.
			refreshSession().catch(() => {
				// Silent — a network or server error leaves the session as it is,
				// and the next API call or activity refresh tries again.
			});
		}
	}
}

/**
 * Start watching for idle time. `onLogout` runs after the session is cleared,
 * to take the person to sign-in.
 */
export function startTracker(onLogout: () => void): void {
	if (watchInterval) return;
	onIdle = onLogout;
	watchInterval = setInterval(() => {
		const now = Date.now();
		const idleMs = idleFor(now);
		if (idleMs >= IDLE_LOGOUT_AT_MS) {
			endIdleSession(now);
			return;
		}
		// Without a session, as on the sign-in page, there is nothing to warn about.
		const showWarning = !!getAccessToken() && idleMs >= IDLE_WARN_AT_MS;
		sessionActivity.update((s) => ({ ...s, showWarning }));
	}, CHECK_INTERVAL_MS);

	// Opening a page is activity, unless the session a closed tab left in
	// storage has gone idle since.
	if (!getAccessToken()) return;
	const now = Date.now();
	const lastUsed = readSharedActivity(now);
	if (lastUsed !== null && now - lastUsed >= IDLE_LOGOUT_AT_MS) {
		endIdleSession(now);
	} else {
		shareActivity(now);
	}
}

export function stopTracker(): void {
	if (watchInterval) {
		clearInterval(watchInterval);
		watchInterval = null;
	}
	onIdle = null;
}

/** Reset internal state between tests. Not intended for production use. */
export function _resetTracker(): void {
	stopTracker();
	lastRefreshMs = 0;
	lastSharedMs = 0;
	sessionActivity.set({ lastActivityMs: Date.now(), showWarning: false });
}
