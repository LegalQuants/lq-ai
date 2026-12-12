/**
 * P2.6 review — the Saved prompts page's actions, run against fake api calls:
 * which call each makes with which body, whether the list reloads, whether
 * the form closes, what error shows and where focus goes. Plus the render of
 * the page's alerts (one role="alert" at a time) and of the rows (text is
 * escaped; each "Use in chat" names its own prompt; the busy state shows).
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

import SavedPromptTable from '../components/SavedPromptTable.svelte';
import SavedPromptsAlerts from '../components/SavedPromptsAlerts.svelte';
import { LQAIApiError } from '../api/client';
import {
	DELETE_ERROR_TESTID,
	PROMOTE_ERROR_TESTID,
	SEARCH_TESTID,
	alertRoles,
	deletePrompt,
	loadPrompts,
	promptById,
	promotePrompt,
	savePrompt,
	type SavedPromptsDeps
} from '../savedPrompts/savedPromptsFlow';
import type { SavedPrompt } from '../types';

vi.spyOn(console, 'error').mockImplementation(() => undefined);

function sp(overrides: Partial<SavedPrompt> = {}): SavedPrompt {
	return {
		id: 'sp1',
		user_id: 'u1',
		name: 'Summarise for the GC',
		prompt_text: 'Summarise this for the General Counsel.',
		tags: ['summary'],
		created_at: '2026-10-01T00:00:00Z',
		updated_at: '2026-10-02T00:00:00Z',
		...overrides
	};
}

function fakeDeps(overrides: Partial<SavedPromptsDeps> = {}) {
	const after = [sp({ id: 'after' })];
	const deps = {
		list: vi.fn(async () => after),
		create: vi.fn(async () => ({})),
		update: vi.fn(async () => ({})),
		remove: vi.fn(async () => undefined),
		promote: vi.fn(async () => ({ id: 'skill-9' })),
		...overrides
	};
	return { deps, after };
}

describe('loading', () => {
	it('returns the list, or an error and no list (the page keeps its rows)', async () => {
		const { deps, after } = fakeDeps();
		expect(await loadPrompts(deps)).toEqual({ prompts: after, loadError: null });
		const failing = fakeDeps({ list: vi.fn(async () => Promise.reject(new Error('down'))) });
		expect(await loadPrompts(failing.deps)).toEqual({ prompts: null, loadError: 'down' });
	});
});

describe('saving the form', () => {
	const form = { id: null, name: '  Board summary ', prompt_text: 'Summarise.', tagsInput: 'a, b' };

	it('creates with the trimmed name and parsed tags, reloads, and closes the form', async () => {
		const { deps, after } = fakeDeps();
		const out = await savePrompt(deps, form);
		expect(deps.create).toHaveBeenCalledWith({
			name: 'Board summary',
			prompt_text: 'Summarise.',
			tags: ['a', 'b']
		});
		expect(deps.update).not.toHaveBeenCalled();
		expect(deps.list).toHaveBeenCalledTimes(1);
		expect(out).toEqual({ saveError: null, close: true, reload: { prompts: after, loadError: null } });
	});

	it('updates the prompt it edits', async () => {
		const { deps } = fakeDeps();
		await savePrompt(deps, { ...form, id: 'sp7' });
		expect(deps.update).toHaveBeenCalledWith('sp7', {
			name: 'Board summary',
			prompt_text: 'Summarise.',
			tags: ['a', 'b']
		});
		expect(deps.create).not.toHaveBeenCalled();
	});

	it('keeps the form open, without a call, when a field is empty', async () => {
		const { deps } = fakeDeps();
		const out = await savePrompt(deps, { ...form, name: '  ' });
		expect(out).toEqual({
			saveError: 'Name and prompt text are required.',
			close: false,
			reload: null
		});
		expect(deps.create).not.toHaveBeenCalled();
	});

	it('keeps the form open, with the error, when the save is refused', async () => {
		const { deps } = fakeDeps({ create: vi.fn(async () => Promise.reject(new Error('Save failed'))) });
		const out = await savePrompt(deps, form);
		expect(out).toEqual({ saveError: 'Save failed', close: false, reload: null });
		expect(deps.list).not.toHaveBeenCalled();
	});
});

describe('deleting', () => {
	it('deletes that prompt, reloads the list, and sends focus to the search box', async () => {
		const { deps, after } = fakeDeps();
		const out = await deletePrompt(deps, sp({ id: 'sp2' }));
		expect(deps.remove).toHaveBeenCalledWith('sp2');
		expect(deps.list).toHaveBeenCalledTimes(1);
		expect(out).toEqual({
			deleteError: null,
			reload: { prompts: after, loadError: null },
			focus: SEARCH_TESTID
		});
	});

	it('on a refusal keeps the list and sends focus to the error', async () => {
		const { deps } = fakeDeps({ remove: vi.fn(async () => Promise.reject(new Error('nope'))) });
		const out = await deletePrompt(deps, sp());
		expect(out).toEqual({ deleteError: 'nope', reload: null, focus: DELETE_ERROR_TESTID });
		expect(deps.list).not.toHaveBeenCalled();
	});
});

describe('promoting', () => {
	it('posts the promote body and opens the new skill in its editor', async () => {
		const { deps } = fakeDeps();
		const out = await promotePrompt(deps, sp({ name: 'Board summary', tags: ['x'] }));
		expect(deps.promote).toHaveBeenCalledWith(
			expect.objectContaining({ slug: 'board-summary', display_name: 'Board summary', tags: ['x'] })
		);
		expect(out).toEqual({
			promoteError: null,
			goto: '/lq-ai/skills/skill-9/edit?created=1',
			focus: null
		});
	});

	it('on a 409 gives the slug advice, stays, and sends focus to the error', async () => {
		const { deps } = fakeDeps({
			promote: vi.fn(async () => Promise.reject(new LQAIApiError(409, 'conflict', 'exists')))
		});
		const out = await promotePrompt(deps, sp({ name: 'Board summary' }));
		expect(out.goto).toBeNull();
		expect(out.focus).toBe(PROMOTE_ERROR_TESTID);
		expect(out.promoteError).toContain('slug "board-summary"');
	});
});

describe('one alert at a time', () => {
	it('makes the first error shown the alert and any other a status', () => {
		expect(alertRoles([null, null, null])).toEqual([null, null, null]);
		expect(alertRoles(['load', null, 'promote'])).toEqual(['alert', null, 'status']);
		expect(alertRoles([null, 'delete', 'promote'])).toEqual([null, 'alert', 'status']);
		expect(alertRoles([null, null, 'promote'])).toEqual([null, null, 'alert']);
	});

	it('renders the errors with those roles; the delete and promote errors can take focus', () => {
		const html = render(SavedPromptsAlerts, {
			props: { loadError: 'down', deleteError: null, promoteError: 'exists' }
		}).body;
		expect(html.match(/role="alert"/g)).toHaveLength(1);
		expect(html).toMatch(/role="alert"[^>]*data-testid="lq-ai-saved-prompts-error"/);
		expect(html).toMatch(/role="status"[^>]*tabindex="-1"[^>]*data-testid="lq-ai-saved-prompt-promote-error"/);

		const alone = render(SavedPromptsAlerts, { props: { deleteError: 'nope' } }).body;
		expect(alone).toMatch(/role="alert"[^>]*tabindex="-1"[^>]*data-testid="lq-ai-saved-prompts-delete-error"/);
		expect(alone).toContain("Couldn't delete the prompt: nope");
	});
});

describe('the rows', () => {
	const base = { menuItemsFor: () => [], onUseInChat: () => undefined };

	it('escape a hostile name, tags and text', () => {
		const html = render(SavedPromptTable, {
			props: {
				...base,
				prompts: [
					sp({
						name: '<img src=x onerror=alert(1)>',
						tags: ['<b>bold</b>'],
						prompt_text: '<script>alert(2)</script>'
					})
				]
			}
		}).body;
		expect(html).not.toContain('<img');
		expect(html).not.toContain('<b>bold');
		expect(html).not.toContain('<script>');
		expect(html).toContain('&lt;img src=x onerror=alert(1)>');
		expect(html).toContain('&lt;b>bold&lt;/b>');
	});

	it('each "Use in chat" names its own prompt, which the click looks up', () => {
		const prompts = [sp({ id: 'a', name: 'First' }), sp({ id: 'b', name: 'Second' })];
		const html = render(SavedPromptTable, { props: { ...base, prompts } }).body;
		const pairs = [
			...html.matchAll(/data-insert-id="([^"]+)"[^>]*data-testid="lq-ai-saved-prompt-insert-([^"]+)"/g)
		].map((m) => [m[1], m[2]]);
		expect(pairs).toEqual([
			['a', 'a'],
			['b', 'b']
		]);
		expect(promptById(prompts, 'b')?.name).toBe('Second');
		expect(promptById(prompts, 'gone')).toBeNull();
	});

	it('shows "Promoting…" on the row being promoted, and only there', () => {
		const prompts = [sp({ id: 'a' }), sp({ id: 'b' })];
		const html = render(SavedPromptTable, { props: { ...base, prompts, busyId: 'b' } }).body;
		expect(html.match(/data-testid="lq-ai-saved-prompt-busy"/g)).toHaveLength(1);
		const rowB = html.slice(html.indexOf('data-testid="lq-ai-saved-prompt-b"'));
		expect(rowB).toContain('Promoting…');
	});
});
