/**
 * P2.6 — the Saved prompts list (board #21): the helpers that carry the old
 * panel's behaviour (tags, the promote body and its 409 advice, the SKILL.md
 * draft, the Delete question, the form's check), the search, and the table
 * rendered in node (`svelte/server`; no DOM test environment, so menus are
 * not opened here).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import SavedPromptTable from '../components/SavedPromptTable.svelte';
import { LQAIApiError } from '../api/client';
import {
	deleteConfirmTitle,
	filterSavedPrompts,
	parseTags,
	promoteBody,
	promoteErrorMessage,
	saveInputError,
	skillMdDraft,
	slugify
} from '../savedPrompts/savedPromptsList';
import type { SavedPrompt } from '../types';

function sp(overrides: Partial<SavedPrompt> = {}): SavedPrompt {
	return {
		id: 'sp1',
		user_id: 'u1',
		name: 'Summarise for the GC',
		prompt_text: 'Summarise this for the General Counsel in five bullets.',
		tags: ['summary', 'internal'],
		created_at: '2026-10-01T00:00:00Z',
		updated_at: '2026-10-02T00:00:00Z',
		...overrides
	};
}

describe('the form', () => {
	it('splits tags on commas and drops blanks', () => {
		expect(parseTags(' a, b , ,c,')).toEqual(['a', 'b', 'c']);
		expect(parseTags('')).toEqual([]);
	});

	it('needs a name and a prompt, with the old message', () => {
		expect(saveInputError('', 'x')).toBe('Name and prompt text are required.');
		expect(saveInputError('   ', 'x')).toBe('Name and prompt text are required.');
		expect(saveInputError('Name', '')).toBe('Name and prompt text are required.');
		expect(saveInputError('Name', 'x')).toBeNull();
	});
});

describe('Delete', () => {
	it('asks the old dialog question', () => {
		expect(deleteConfirmTitle({ name: 'Issues list' })).toBe(
			'Delete saved prompt "Issues list"? This cannot be undone.'
		);
	});
});

describe('Promote to skill', () => {
	it('posts the same body as the panel', () => {
		expect(promoteBody(sp({ name: 'Plain-English explanation!', tags: ['drafting'] }))).toEqual({
			slug: 'plain-english-explanation',
			display_name: 'Plain-English explanation!',
			description: 'Promoted from saved prompt "Plain-English explanation!".',
			body: 'Summarise this for the General Counsel in five bullets.',
			version: '0.1.0',
			tags: ['drafting']
		});
	});

	it('slugs a name with nothing usable to the fallback', () => {
		expect(slugify('!!!')).toBe('saved-prompt');
		expect(slugify('  A  b -- c ')).toBe('a-b-c');
	});

	it('gives the slug advice for a 409 only, else the error message', () => {
		const conflict = new LQAIApiError(409, 'conflict', 'exists');
		expect(promoteErrorMessage(conflict, 'issues-list')).toBe(
			'You already have a user-scope skill at slug "issues-list". Open Skills to edit it, or rename this prompt first.'
		);
		expect(promoteErrorMessage(new LQAIApiError(500, 'x', 'Server said no'), 's')).toBe(
			'Server said no'
		);
		expect(promoteErrorMessage(new Error('Network down'), 's')).toBe('Network down');
		expect(promoteErrorMessage('?', 's')).toBe('Failed to promote prompt to skill.');
	});
});

describe('Export', () => {
	it('downloads the same SKILL.md draft as the panel', () => {
		const { filename, content } = skillMdDraft(sp({ name: 'Say "hi"', tags: ['a"b'] }));
		expect(filename).toBe('say-hi.SKILL.md');
		expect(content).toBe(
			[
				'---',
				'name: say-hi',
				'title: "Say \\"hi\\""',
				'description: "Promoted from saved prompt \\"Say \\"hi\\"\\"."',
				'version: 0.1.0',
				'tags: ["a\\"b"]',
				'lq_ai:',
				'  minimum_inference_tier: 2',
				'---',
				'# Say "hi"',
				'',
				'> Drafted from a saved prompt. Review the frontmatter (name, description, tier) and submit via PR per CONTRIBUTING.md, or drop the file into your local ``skills/`` directory.',
				'',
				'Summarise this for the General Counsel in five bullets.',
				''
			].join('\n')
		);
	});

	it('leaves the tags line out when there are none', () => {
		expect(skillMdDraft(sp({ tags: [] })).content).not.toContain('tags:');
	});

	it('is what the chat panel uses: it imports these helpers and keeps no copy of its own', () => {
		const here = dirname(fileURLToPath(import.meta.url));
		const panel = readFileSync(join(here, '../components/SavedPromptsPanel.svelte'), 'utf8');
		const imported = panel.match(
			/import\s*\{([^}]*)\}\s*from\s*'\$lib\/lq-ai\/savedPrompts\/savedPromptsList';/
		);
		expect(imported, 'imports from savedPromptsList').not.toBeNull();
		const names = imported![1].split(',').map((n) => n.trim());
		for (const name of ['parseTags', 'slugify', 'promoteBody', 'promoteErrorMessage', 'skillMdDraft'])
			expect(names).toContain(name);
		// The panel builds nothing it could get wrong: no local helper, no frontmatter, no body.
		expect(panel).not.toMatch(/function (parseTags|slugify|escapeYamlString)\b/);
		expect(panel).not.toContain('minimum_inference_tier');
		expect(panel).not.toContain('Promoted from saved prompt');
		expect(panel).not.toContain('user-scope skill at slug');
		expect(panel).toContain('createUserSkill(promoteBody(prompt))');
		expect(panel).toContain('promoteError = promoteErrorMessage(e, slug)');
		expect(panel).toContain('const { filename, content } = skillMdDraft(prompt)');
		expect(panel).toContain('a.download = filename;');
	});
});

describe('filterSavedPrompts', () => {
	const list = [
		sp({ id: 'a', name: 'Summarise for the GC', tags: ['summary'] }),
		sp({ id: 'b', name: 'Issues list', tags: ['contracts', 'review'], prompt_text: 'List the issues.' }),
		sp({ id: 'c', name: 'Plain-English explanation', tags: ['drafting'], prompt_text: 'Explain simply.' })
	];

	it('keeps every prompt, in order, for an empty query', () => {
		expect(filterSavedPrompts(list, ' ')).toEqual(list);
	});

	it('matches the name, a tag or the text, every word, any case', () => {
		expect(filterSavedPrompts(list, 'issues').map((p) => p.id)).toEqual(['b']);
		expect(filterSavedPrompts(list, 'DRAFTING').map((p) => p.id)).toEqual(['c']);
		expect(filterSavedPrompts(list, 'explain simply').map((p) => p.id)).toEqual(['c']);
		expect(filterSavedPrompts(list, 'issues drafting')).toEqual([]);
	});
});

describe('SavedPromptTable', () => {
	const props = {
		prompts: [sp(), sp({ id: 'sp2', name: 'Issues list', tags: [] })],
		menuItemsFor: () => [],
		onUseInChat: () => undefined
	};

	it('keeps the row and insert test ids and names each Use in chat', () => {
		const html = render(SavedPromptTable, { props }).body;
		expect(html).toContain('data-testid="lq-ai-saved-prompt-sp1"');
		expect(html).toContain('data-testid="lq-ai-saved-prompt-insert-sp1"');
		expect(html).toContain('aria-label="Use in chat: Summarise for the GC"');
		expect(html.match(/>Use in chat</g)).toHaveLength(2);
		// One ⋯ menu per row, named for its prompt.
		expect(html).toContain('More actions for Issues list');
	});

	it('shows the tags beside the name and the text as plain text', () => {
		const html = render(SavedPromptTable, {
			props: { ...props, prompts: [sp({ prompt_text: '<b>bold</b> # not a heading' })] }
		}).body;
		expect(html).toContain('summary');
		expect(html).toContain('internal');
		expect(html).toContain('&lt;b>bold&lt;/b> # not a heading');
		expect(html).not.toMatch(/<h1/);
	});

	it('gives no element inside a row a test id with the row prefix, so wave-m1 finds the row', () => {
		const html = render(SavedPromptTable, { props }).body;
		const ids = [...html.matchAll(/data-testid="(lq-ai-saved-prompt-[^"]*)"/g)].map((m) => m[1]);
		expect(ids.sort()).toEqual(
			[
				'lq-ai-saved-prompt-insert-sp1',
				'lq-ai-saved-prompt-insert-sp2',
				'lq-ai-saved-prompt-sp1',
				'lq-ai-saved-prompt-sp2'
			].sort()
		);
	});
});
