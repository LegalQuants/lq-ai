/**
 * /api/v1/auth — login, logout, change-password, /users/me.
 *
 * The login call bypasses the auth header (no token yet); the rest carry the
 * bearer token via `apiRequest`. Refresh lives in `client.ts` as
 * `refreshSession`, so every caller shares one refresh.
 */
import { apiRequest } from './client';
import {
	beginSignOut,
	clearSession,
	currentSessionGeneration,
	finishSignOut,
	setSession,
	setUser
} from '../auth/store';
import type {
	ChangePasswordRequest,
	LoginRequest,
	LoginResponse,
	MfaSetupResponse,
	User
} from '../types';

function startSession(res: LoginResponse): LoginResponse {
	setSession({
		access_token: res.access_token,
		refresh_token: res.refresh_token ?? null,
		expires_in: res.expires_in,
		user: res.user
	});
	return res;
}

/**
 * POST /api/v1/auth/login. On success, populates the auth store. Throws
 * `MfaRequiredError` when the account also needs a code (see `mfaVerify`).
 */
export async function login(req: LoginRequest): Promise<LoginResponse> {
	const res = await apiRequest<LoginResponse>('/auth/login', {
		method: 'POST',
		body: req,
		skipAuth: true,
		skipRefresh: true
	});
	return startSession(res);
}

/**
 * POST /api/v1/auth/mfa/verify — the second sign-in step, with a 6-digit code or
 * a recovery code. On success, populates the auth store as `login` does.
 */
export async function mfaVerify(mfaToken: string, code: string): Promise<LoginResponse> {
	const res = await apiRequest<LoginResponse>('/auth/mfa/verify', {
		method: 'POST',
		body: { mfa_token: mfaToken, code },
		skipAuth: true,
		skipRefresh: true
	});
	return startSession(res);
}

/** How long signing out waits for the server before it ends the session here anyway. */
export const LOGOUT_WAIT_MS = 10_000;

/**
 * POST /api/v1/auth/logout, which ends the person's sessions on every device.
 * This browser is signed out, in every tab, even when the server fails or does
 * not answer. Resolves `false` then: other devices may still be signed in.
 */
export async function logout(): Promise<boolean> {
	const requested = beginSignOut();
	const server = apiRequest<void>('/auth/logout', { method: 'POST' }).then(
		() => true,
		() => false
	);
	// A limit on the whole attempt, not a signal on the request: with an expired
	// access token the request first waits for a refresh, which takes no signal.
	const limit = new Promise<boolean>((resolve) => setTimeout(resolve, LOGOUT_WAIT_MS, false));
	const confirmed = await Promise.race([server, limit]);
	finishSignOut(requested);
	return confirmed;
}

/** POST /api/v1/auth/change-password. Server revokes all sessions on success. */
export async function changePassword(req: ChangePasswordRequest): Promise<void> {
	await apiRequest<void>('/auth/change-password', {
		method: 'POST',
		body: req
	});
	// Server revoked our sessions; clear locally too. Caller redirects to login.
	clearSession();
}

/** GET /api/v1/users/me. Updates the cached user in the auth store. */
export async function getCurrentUser(): Promise<User> {
	const owner = currentSessionGeneration();
	const user = await apiRequest<User>('/users/me');
	if (owner !== null && owner === currentSessionGeneration()) setUser(user);
	return user;
}

/** POST /api/v1/auth/mfa/setup — issues a fresh TOTP secret + recovery codes. */
export async function mfaSetup(): Promise<MfaSetupResponse> {
	return apiRequest<MfaSetupResponse>('/auth/mfa/setup', { method: 'POST' });
}

/** POST /api/v1/auth/mfa/enable — verify code, flip mfa_enabled to true. */
export async function mfaEnable(code: string): Promise<void> {
	await apiRequest<void>('/auth/mfa/enable', { method: 'POST', body: { code } });
}

/** POST /api/v1/auth/mfa/disable — password + code; clears MFA state. */
export async function mfaDisable(password: string, code: string): Promise<void> {
	await apiRequest<void>('/auth/mfa/disable', { method: 'POST', body: { password, code } });
}
