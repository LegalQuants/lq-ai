/**
 * P2.4b — how the Skills pages wire their governed actions and their
 * renderer. `web/` has no DOM test environment, so the page components
 * cannot be mounted here; these tests read the source and fail if a piece
 * of wiring that the unit tests cannot reach is removed: the archive's
 * confirm and server call, the matters load, the selected row's state, the
 * rows kept on a failed reload, Edit only on editable skills, the wizard
 * handing its actions to the page header, and the sanitiser's rules. The
 * behaviour itself is covered by the Cypress specs named in each test.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
	SKILL_MARKDOWN_FORBID_ATTR,
	SKILL_MARKDOWN_FORBID_TAGS,
	SKILL_MARKDOWN_PURIFY_CONFIG,
	demoteHeadings,
	renderSkillInstructions,
	stripLeadingTitle
} from '../skills/skillMarkdown';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), 'utf8');
const ROUTES = '../../../routes/lq-ai/(customise)/skills';
const list = () => read(`${ROUTES}/+page.svelte`);
const detail = () => read(`${ROUTES}/[id]/+page.svelte`);
const newPage = () => read(`${ROUTES}/new/+page.svelte`);
const wizard = () => read('../components/SkillWizard.svelte');
const renderer = () => read('../skills/skillMarkdown.ts');

describe('the Skills list wiring (lq-ai-table-skill-flow archives through it)', () => {
	it('Archive is a destructive menu entry: it confirms first, with the old wording', () => {
		const src = list();
		expect(src).toMatch(
			/id: 'archive',[\s\S]*?destructive: true,[\s\S]*?confirmTitle: archiveConfirmTitle\(row\),[\s\S]*?onSelect: \(\) => void archive\(row\)/
		);
	});

	it('a confirmed Archive makes the same server call and reloads', () => {
		const src = list();
		expect(src).toMatch(
			/async function archive[\s\S]*?await userSkillsApi\.deleteUserSkill\(row\.userSkillId\);[\s\S]*?await load\(false\);/
		);
	});

	it('the first load also loads the matters for Used in', () => {
		const src = list();
		expect(src).toMatch(/async function load\(withMatters = true\)/);
		expect(src).toMatch(/withMatters\s*\?\s*projectsApi\.listProjects\(\)/);
		expect(src).toMatch(/onMount\([\s\S]*?void load\(\);/);
	});

	it('the row button states whether it is selected', () => {
		expect(list()).toContain('aria-pressed={selectedKey === row.key}');
	});

	it('a failed reload keeps the rows already on screen', () => {
		expect(list()).toContain('{:else if !listError || rows.length > 0}');
	});

	it('a selected skill hidden by the search or filters is dropped', () => {
		expect(list()).toMatch(
			/function refreshSelection[\s\S]*?visibleRows\.find\(\(r\) => r\.key === key\)[\s\S]*?else dropSelection\(\);/
		);
	});
});

describe('the skill page and the new-skill page', () => {
	it('Edit shows only for a skill the caller owns (not a built-in)', () => {
		expect(detail()).toMatch(
			/\{#if skill\.scope !== 'builtin' && skill\.id\}\s*<a[^>]*href=\{`\/lq-ai\/skills\/\$\{encodeURIComponent\(skill\.id\)\}\/edit`\}/
		);
	});

	it('the Instructions tab renders through the shared sanitising renderer', () => {
		expect(detail()).toMatch(/renderSkillInstructions\(skill\.content_md,/);
		expect(detail()).not.toMatch(/\bmarked\(/);
	});

	it('the wizard hands its actions to the page, which puts them in the header', () => {
		expect(wizard()).toContain('$: onActionsChange?.({ saveable, saving, save, discard });');
		expect(newPage()).toContain('{onActionsChange}');
		expect(newPage()).toMatch(/actions: wizardActions \? wizardHeaderActions\(wizardActions\) : undefined/);
	});

	it('the wizard keeps Enter saving with an unseen default button, under the same rule', () => {
		expect(wizard()).toMatch(
			/type="submit"\s*class="implicit-submit"[\s\S]*?disabled=\{!saveable\}/
		);
	});

	it('a failed save is announced and brought into view', () => {
		const src = wizard();
		expect(src).toMatch(/class="error banner"\s*role="alert"/);
		expect(src).toMatch(/if \(saveError \|\| slashAliasError\) \{[\s\S]*?target\?\.focus\(\);/);
	});
});

describe("the renderer's rules (wave-b-surfaces Test 8 checks them in a browser)", () => {
	it('forbids style sheets, inline styles, forms and their controls, frames and embeds', () => {
		for (const tag of ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta', 'base']) {
			expect(SKILL_MARKDOWN_FORBID_TAGS, tag).toContain(tag);
		}
		expect(SKILL_MARKDOWN_FORBID_ATTR).toContain('style');
		expect(SKILL_MARKDOWN_PURIFY_CONFIG.FORBID_TAGS).toEqual([...SKILL_MARKDOWN_FORBID_TAGS]);
		expect(SKILL_MARKDOWN_PURIFY_CONFIG.FORBID_ATTR).toEqual([...SKILL_MARKDOWN_FORBID_ATTR]);
		// Everyday document content is not forbidden.
		for (const tag of ['table', 'pre', 'code', 'a', 'img', 'details', 'summary', 'blockquote']) {
			expect(SKILL_MARKDOWN_FORBID_TAGS as readonly string[], tag).not.toContain(tag);
		}
	});

	it('passes those rules to DOMPurify', () => {
		expect(renderer()).toMatch(/DOMPurify\.sanitize\(\s*marked\([^)]*\)[^,]*,\s*SKILL_MARKDOWN_PURIFY_CONFIG\s*\)/);
	});
});

describe('the Instructions document keeps the page to one h1', () => {
	it('drops a leading heading that repeats the title, keeps any other', () => {
		expect(stripLeadingTitle('# NDA Review\n\nBody', 'NDA review')).toBe('\nBody');
		expect(stripLeadingTitle('# Something else\n\nBody', 'NDA Review')).toBe(
			'# Something else\n\nBody'
		);
		expect(stripLeadingTitle('Intro\n# NDA Review', 'NDA Review')).toBe('Intro\n# NDA Review');
		expect(stripLeadingTitle(null, 'x')).toBe('');
	});

	it('moves every heading down one level, h6 staying h6', () => {
		expect(demoteHeadings('<h1 id="a">A</h1><h2>B</h2><h5>E</h5><h6>F</h6><hr>')).toBe(
			'<h2 id="a">A</h2><h3>B</h3><h6>E</h6><h6>F</h6><hr>'
		);
	});

	it('the Instructions renderer strips the title, sanitises, then demotes', () => {
		// DOMPurify needs a DOM, which vitest here lacks, so read the order.
		expect(renderer()).toMatch(
			/export function renderSkillInstructions[\s\S]*?return demoteHeadings\(renderSkillMarkdown\(stripLeadingTitle\(md, title\)\)\);/
		);
		expect(typeof renderSkillInstructions).toBe('function');
	});
});
