/**
 * What the sign-in page does when `/auth/mfa/verify` fails.
 */
import { LQAIApiError } from '../api/client';

export interface MfaFailure {
	message: string;
	/** The challenge is spent: start again from the password. */
	restart: boolean;
}

export function mfaFailure(e: unknown): MfaFailure {
	if (e instanceof LQAIApiError && e.status === 401) {
		// The server answers 401 for both and tells them apart only in the text.
		return e.message === 'Invalid MFA challenge'
			? {
					message: 'Your sign-in attempt expired. Enter your email and password again.',
					restart: true
				}
			: { message: 'Invalid code. Try again.', restart: false };
	}
	return { message: e instanceof Error ? e.message : 'Login failed.', restart: false };
}
