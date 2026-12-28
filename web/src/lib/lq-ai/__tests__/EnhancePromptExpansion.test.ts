/**
 * What the Enhance Prompt panel tells the server when the person picks Use
 * enhanced, Edit enhanced, Keep original, Got it on a skipped result, or the X.
 *
 * `web/` has no DOM test environment, so the panel cannot be clicked here. The
 * first tests check the request each action makes. The rest read the panel's
 * source and check that those five buttons record the right action.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearSession, setSession } from '../auth/store';
import { recordEnhanceAction } from '../chat/promptEnhancer';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '../components/EnhancePromptExpansion.svelte'), 'utf8');

const realFetch = global.fetch;

describe('EnhancePromptExpansion action → outcome mapping', () => {
	beforeEach(() => {
		setSession({ access_token: 'tok', expires_in: 900 });
	});

	afterEach(() => {
		global.fetch = realFetch;
		clearSession();
	});

	async function sentFor(action: Parameters<typeof recordEnhanceAction>[1]): Promise<unknown> {
		const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));
		global.fetch = fetchSpy as unknown as typeof fetch;
		await recordEnhanceAction('interaction-1', action);
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toMatch(/\/enhance-prompt\/interaction-1$/);
		return JSON.parse(init.body as string);
	}

	it('"use enhanced" sends { used: true, edited_before_use: false }', async () => {
		expect(await sentFor('use')).toStrictEqual({ used: true, edited_before_use: false });
	});

	it('"edit enhanced" sends { used: true, edited_before_use: true }', async () => {
		expect(await sentFor('edit')).toStrictEqual({ used: true, edited_before_use: true });
	});

	it('"keep original" sends { used: false } with no edited_before_use key', async () => {
		expect(await sentFor('keep')).toStrictEqual({ used: false });
	});

	it('"dismiss (X)" sends { used: false } — same as keep original', async () => {
		expect(await sentFor('dismiss')).toStrictEqual({ used: false });
	});
});

describe('the panel records through that mapping', () => {
	/** The actions a handler in the panel's script records. */
	function recordedBy(handler: string): string[] {
		const body = source.match(new RegExp(`function ${handler}\\(\\)[\\s\\S]*?\\n\\t\\}\\n`))?.[0];
		expect(body, `${handler} is in the panel`).toBeDefined();
		return [...body!.matchAll(/recordEnhanceAction\(\w+, '(\w+)'\)/g)].map((m) => m[1]);
	}

	it.each([
		['Use enhanced', 'handleUseEnhanced', 'use'],
		['Edit enhanced', 'handleEditEnhanced', 'edit'],
		['Keep original', 'handleKeepOriginal', 'keep'],
		['Got it (nothing to expand)', 'handleSkippedDismiss', 'keep'],
		['the X', 'handleDismiss', 'dismiss']
	])('%s', (_button, handler, action) => {
		expect(recordedBy(handler)).toEqual([action]);
	});

	it('wires those five buttons to their handlers', () => {
		for (const [handler, id] of [
			['handleUseEnhanced', 'use'],
			['handleEditEnhanced', 'edit'],
			['handleKeepOriginal', 'keep'],
			['handleSkippedDismiss', 'skipped-ok']
		]) {
			expect(source).toMatch(
				new RegExp(`on:click=\\{${handler}\\}\\s*data-testid="lq-ai-enhance-${id}"`)
			);
		}
		expect(source).toMatch(/aria-label="Dismiss enhancement"\s*on:click=\{handleDismiss\}/);
	});

	it('has no second copy of the mapping', () => {
		expect(source).not.toMatch(/recordOutcome|\bused:|edited_before_use/);
	});
});
