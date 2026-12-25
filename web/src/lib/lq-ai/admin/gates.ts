/**
 * The decisions Admin pages make before a request, as small functions the
 * pages call, so tests can check the decision itself and not only its text
 * (the web has no DOM test environment). Behaviour is the pages' own, moved
 * here unchanged: the same checks, the same order, the same messages.
 */

/** Where an Admin page sends a person: on, to sign-in, or back to /lq-ai. */
export type AdminGate = 'allowed' | 'sign-in' | 'not-admin';

/** The check the audit log and models pages made: a session, then `is_admin`. */
export function adminGate(user: { is_admin?: boolean } | null | undefined): AdminGate {
	if (!user) return 'sign-in';
	if (user.is_admin !== true) return 'not-admin';
	return 'allowed';
}

/**
 * Run `load` only for an admin. Without a session go to sign-in; without
 * admin rights warn and go back to /lq-ai. Either way nothing is requested.
 * Returns whether `load` ran.
 */
export async function guardThen(
	user: { is_admin?: boolean } | null | undefined,
	go: (href: string) => unknown,
	page: string,
	load: () => unknown
): Promise<boolean> {
	const gate = adminGate(user);
	if (gate === 'sign-in') {
		go('/lq-ai/login');
		return false;
	}
	if (gate === 'not-admin') {
		console.warn(`non-admin attempted ${page}; redirecting`);
		go('/lq-ai');
		return false;
	}
	await load();
	return true;
}

/**
 * The Admin layout's redirect for anyone who is not an admin: send them away
 * as `guardThen` does, replacing the Admin address in history so Back does not
 * return to it.
 */
export function redirectNonAdmin(
	user: { is_admin?: boolean } | null | undefined,
	go: (href: string, options: { replaceState: true }) => unknown,
	page: string
): Promise<boolean> {
	return guardThen(
		user,
		(href) => go(href, { replaceState: true }),
		page,
		() => {}
	);
}

/** Ask, and say whether the person agreed. Only a literal `true` counts. */
export function confirmed(ask: (message: string) => boolean, message: string): boolean {
	return ask(message) === true;
}

/**
 * Ask, and run `run` only when the person agreed: the confirmation and the
 * request it guards in one call, so a page has no path to the request that
 * skips the question. Returns whether `run` ran.
 */
export async function confirmThen(
	ask: (message: string) => boolean,
	message: string,
	run: () => unknown
): Promise<boolean> {
	if (!confirmed(ask, message)) return false;
	await run();
	return true;
}

/**
 * The community-skill installation to confirm, or null when there is nothing
 * to ask (a team install with no team chosen). Choosing Install only ever
 * produces this request; the install itself waits for the confirmation step.
 */
export function installationRequest<D, T>(
	detail: D,
	target: 'team' | 'user',
	selectedTeam: T | undefined
): { detail: D; target: 'team' | 'user'; team?: T } | null {
	const team = target === 'team' ? selectedTeam : undefined;
	if (target === 'team' && !team) return null;
	return { detail, target, team };
}
