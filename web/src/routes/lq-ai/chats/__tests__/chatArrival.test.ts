/**
 * Arriving at a chat: its title is in the document title and is announced once. The page is
 * rendered on the server; the announcer, which needs the browser to run, is tested as a function.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

const at = vi.hoisted(() => ({ url: new URL('http://lq.test/lq-ai/chats?id=c1') }));
vi.mock('$app/stores', () => ({
	page: {
		subscribe: (run: (value: { url: URL }) => void) => {
			run({ url: at.url });
			return () => undefined;
		}
	}
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/lq-ai/components/ChatPanel.svelte', () => ({ default: () => undefined }));
vi.mock('$lib/lq-ai/components/AllChats.svelte', () => ({ default: () => undefined }));

import Page from '../+page.svelte';
import { createArrivalAnnouncer } from '$lib/lq-ai/chat/arrival';
import { activeChatStore } from '$lib/lq-ai/stores';

const chat = (id: string, title: string) => ({
	id,
	title,
	owner_id: 'u1',
	project_id: null,
	created_at: '',
	updated_at: ''
});

afterEach(() => activeChatStore.set(null));

describe('the chat page', () => {
	it('puts the open chat’s title in the document title', () => {
		activeChatStore.set(chat('c1', 'Liability cap'));
		const { head, body } = render(Page);
		expect(head).toContain('<title>Liability cap · LQ.AI</title>');
		// The live region is on the page before there is anything to say.
		expect(body).toMatch(/role="status" aria-live="polite"[^>]*>\s*<\/div>/);
	});

	it('feeds the announcer and the live region, and resets only its own title on leaving', () => {
		const here = dirname(fileURLToPath(import.meta.url));
		const page = readFileSync(resolve(here, '../+page.svelte'), 'utf8');
		expect(page).toContain('$: announceArrival(initialChatId, chatTitle);');
		expect(page).toMatch(/data-testid="lq-ai-chat-arrival">\s*\{announcement\}/);
		expect(page).toContain("document.title === pageTitle) document.title = 'LQ.AI';");
	});

	it('does not title the page with another chat, or with none open', () => {
		activeChatStore.set(chat('other', 'Someone else’s heading'));
		expect(render(Page).head).toContain('<title>LQ.AI</title>');
		activeChatStore.set(null);
		expect(render(Page).head).toContain('<title>LQ.AI</title>');
	});
});

describe('the arrival announcement', () => {
	function heard() {
		const said: string[] = [];
		const announce = createArrivalAnnouncer((text) => said.push(text));
		return { announce, last: () => said.at(-1), titles: () => said.filter(Boolean) };
	}

	it('says the title once it is known, and not again for a rename', () => {
		const { announce, last, titles } = heard();
		announce('c1', null);
		expect(last()).toBe('');
		announce('c1', 'Liability cap');
		announce('c1', 'Liability cap');
		announce('c1', 'Renamed');
		expect(titles()).toEqual(['Liability cap']);
	});

	it('speaks again on arriving at another chat, or back at the first', () => {
		const { announce, titles } = heard();
		announce('c1', 'One');
		announce('c2', 'Two');
		announce(undefined, null);
		announce('c1', 'One');
		expect(titles()).toEqual(['One', 'Two', 'One']);
	});

	it('clears when the chat is taken off the screen', () => {
		const { announce, last } = heard();
		announce('c1', 'One');
		announce('c1', null);
		expect(last()).toBe('');
	});
});
