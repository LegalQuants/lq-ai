// Open WebUI reloads or redirects every open tab when its session changes in one of
// them. LQ.AI signs in separately, so a tab in the shell has to stay where it is.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Loaded by path, so upstream's files stay out of the scoped typecheck.
const upstream = import.meta.glob<{
	watchSession: () => void;
	setBrowserSession: (expiresAt: number) => void;
	hasSession: () => boolean;
}>('../../stores/session.ts');
const load = () => upstream['../../stores/session.ts']();

let send: (data: string) => void;
const location = { pathname: '', search: '', replace: vi.fn(), reload: vi.fn() };

beforeEach(async () => {
	vi.resetModules();
	vi.stubGlobal('localStorage', { removeItem: vi.fn(), getItem: () => null, setItem: vi.fn() });
	vi.stubGlobal('location', location);
	vi.stubGlobal(
		'BroadcastChannel',
		class {
			onmessage: (event: { data: string }) => void = () => {};
			constructor() {
				send = (data) => this.onmessage({ data });
			}
			postMessage() {}
			close() {}
		}
	);
	location.replace.mockClear();
	location.reload.mockClear();
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe('an Open WebUI sign-in or sign-out in another tab', () => {
	it.each(['/lq-ai', '/lq-ai/chats/1', '/lq-ai/login'])('leaves %s alone', async (path) => {
		location.pathname = path;
		const session = await load();
		session.watchSession();
		session.setBrowserSession(9999999999);
		send('login');
		expect(session.hasSession()).toBe(false);
		send('logout');
		expect(location.replace).not.toHaveBeenCalled();
		expect(location.reload).not.toHaveBeenCalled();
	});

	it('still moves an Open WebUI tab', async () => {
		location.pathname = '/c/1';
		const session = await load();
		session.watchSession();
		send('login');
		expect(location.reload).toHaveBeenCalledOnce();
		send('logout');
		expect(location.replace).toHaveBeenCalledWith('/auth?state=logout');
	});
});
