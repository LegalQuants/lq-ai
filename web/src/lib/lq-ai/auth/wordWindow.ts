/** Decide before initializing the auth store. A dialog never adopts a browser session. */
export const wordWindow =
	typeof window !== 'undefined' &&
	window.location?.pathname === '/lq-ai/login' &&
	new URLSearchParams(window.location.search).has('word');

export function validWordMount(api: string): boolean {
	return /^\/(?:[A-Za-z0-9_-]+\/)*v1$/.test(api);
}
