import { beforeEach, describe, expect, it, vi } from 'vitest';

const open = async () => {
	const { load } = await import('../../../routes/(app)/+page');
	return (path: string) => load({ url: new URL(path, 'http://localhost') });
};
const toShell = expect.objectContaining({ status: 307, location: '/lq-ai' });

describe('the root address', () => {
	beforeEach(() => {
		vi.resetModules();
	});

	it.each(['/', '/?model=x'])('sends %s to the LQ.AI shell', async (path) => {
		const load = await open();
		expect(() => load(path)).toThrow(toShell);
	});

	it('keeps an Open WebUI settings link, and the plain address it turns into', async () => {
		const load = await open();
		expect(() => load('/?settings=admin%3Ausers')).not.toThrow();
		expect(() => load('/')).not.toThrow();
	});
});
