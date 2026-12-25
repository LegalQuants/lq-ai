/**
 * What the form that turns MFA off sends, or null while a field is empty.
 *
 * The code is an authenticator code or a recovery code. The server decides
 * whether it is good, so the form does not check its shape.
 */
export function mfaDisableRequest(
	password: string,
	code: string
): { password: string; code: string } | null {
	const trimmed = code.trim();
	return password && trimmed ? { password, code: trimmed } : null;
}
