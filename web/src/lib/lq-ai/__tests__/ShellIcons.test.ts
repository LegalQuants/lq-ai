/**
 * ADR 0045 §1 and §5 (S1-3b): icons are Tabler line icons, info and warning are neutral
 * ink with a distinct icon, and a privileged matter carries a lock in the governance
 * colour. Rendered to HTML in node (`svelte/server`), as the other component tests are.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from 'svelte/server';

import LqToneIcon, { LQ_TONE_ICON_NAME } from '../components/shared/LqToneIcon.svelte';
import LqAlert from '../components/shared/LqAlert.svelte';
import MatterListName from '../components/MatterListName.svelte';
import AttachedSkillPill from '../components/AttachedSkillPill.svelte';
import ColumnEditor from '../components/ColumnEditor.svelte';
import ShellSidebar from '../components/ShellSidebar.svelte';
import { createSidebarLists } from '../sidebarLists';
import type { Project } from '../types';
import type { User } from '../nav';

const svgWith = (name: string, ...attrs: string[]) =>
	new RegExp(`<svg(?=[^>]*tabler-icon-${name}\\b)${attrs.map((a) => `(?=[^>]*${a})`).join('')}`);

describe('LqToneIcon: one icon per note and caution', () => {
	it('draws a triangle for a caution and a circle for a note, hidden by default', () => {
		expect(LQ_TONE_ICON_NAME).toEqual({ warning: 'alert-triangle', info: 'info-circle' });
		for (const tone of ['warning', 'info'] as const) {
			const html = render(LqToneIcon, { props: { tone } }).body;
			expect(html).toMatch(svgWith(LQ_TONE_ICON_NAME[tone], 'aria-hidden="true"'));
			expect(html).not.toContain('role="img"');
		}
	});

	it('names itself when it stands alone', () => {
		const html = render(LqToneIcon, { props: { tone: 'warning', label: 'Caution' } }).body;
		expect(html).toMatch(svgWith('alert-triangle', 'role="img"', 'aria-label="Caution"'));
		expect(html).not.toContain('aria-hidden');
	});
});

describe('LqAlert carries its tone icon for info and warning only', () => {
	const alert = (tone: string) =>
		render(LqAlert, { props: { tone: tone as never, role: 'status' } }).body;

	it('warning and info draw their icon, hidden from assistive technology', () => {
		expect(alert('warning')).toMatch(svgWith('alert-triangle', 'aria-hidden="true"'));
		expect(alert('info')).toMatch(svgWith('info-circle', 'aria-hidden="true"'));
	});

	it('neutral and danger draw none (danger keeps its colour)', () => {
		expect(alert('neutral')).not.toContain('tabler-icon-');
		expect(alert('danger')).not.toContain('tabler-icon-');
	});
});

describe('a privileged matter carries a lock', () => {
	const matter = {
		id: 'm1',
		name: 'Larkspur',
		slug: 'larkspur',
		description: null,
		minimum_inference_tier: null,
		archived_at: null,
		updated_at: '2026-01-01T00:00:00Z'
	};

	it('on All matters, as a hidden icon inside the pill named "Privileged"', () => {
		const html = render(MatterListName, { props: { matter: { ...matter, privileged: true } } as never })
			.body;
		const pill = html.match(/<button[^>]*aria-label="Privileged"[^>]*>[\s\S]*?<\/button>/);
		expect(pill).not.toBeNull();
		expect(pill![0]).toMatch(svgWith('lock', 'aria-hidden="true"'));
		const plain = render(MatterListName, { props: { matter: { ...matter, privileged: false } } as never })
			.body;
		expect(plain).not.toContain('tabler-icon-lock');
	});

	it('in the sidebar, after the matter name, named "Privileged"', () => {
		const member: User = {
			id: 'u1',
			email: 'm@x',
			is_admin: false,
			must_change_password: false,
			role: 'member'
		};
		const project = (id: string, name: string, privileged: boolean): Project => ({
			id,
			name,
			slug: id,
			owner_id: 'u1',
			privileged,
			created_at: '2026-11-01T00:00:00Z',
			updated_at: '2026-11-05T00:00:00Z'
		});
		const lists = createSidebarLists({
			listProjects: async () => {
				throw new Error('SSR tests must not fetch');
			},
			listChats: async () => {
				throw new Error('SSR tests must not fetch');
			}
		});
		lists.seed({
			projects: [project('m1', 'Larkspur', true), project('m2', 'Kestrel', false)],
			chats: [],
			loadedAt: 1
		});
		const html = render(ShellSidebar, { props: { user: member, pathname: '/lq-ai', lists } }).body;
		const row = (id: string) => {
			const m = html.match(new RegExp(`<a[^>]*data-sidebar-matter="${id}"[^>]*>[\\s\\S]*?</a>`));
			expect(m, id).not.toBeNull();
			return m![0];
		};
		expect(row('m1')).toMatch(
			svgWith('lock', 'lq-sidebar-privileged', 'role="img"', 'aria-label="Privileged"')
		);
		expect(row('m2')).not.toContain('tabler-icon-lock');
	});
});

describe("a skill's icon", () => {
	const pill = (icon: string | null) =>
		render(AttachedSkillPill, { props: { skill: { slug: 's', title: 'NDA review', icon } } as never })
			.body;

	it('falls back to a hidden Tabler icon when the skill has none', () => {
		const html = pill(null);
		expect(html).toMatch(svgWith('tool'));
		expect(html).toMatch(/<span class="lq-skill-pill__icon[^"]*" aria-hidden="true">/);
		expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
	});

	it("shows the skill's own authored icon exactly as written, with no fallback", () => {
		const html = pill('🛡️');
		expect(html).toContain('🛡️');
		expect(html).not.toContain('tabler-icon-tool');
	});
});

describe('ColumnEditor: reorder buttons draw Tabler arrows', () => {
	it('draws arrow-up and arrow-down, hidden, behind the buttons own names', () => {
		const columns = [
			{ name: 'Term', query: 'q', ensemble_verification: null, minimum_inference_tier: null }
		];
		const html = render(ColumnEditor, { props: { columns } as never }).body;
		expect(html).toMatch(svgWith('arrow-up', 'aria-hidden="true"'));
		expect(html).toMatch(svgWith('arrow-down', 'aria-hidden="true"'));
		expect(html).toContain('aria-label="move column 1 up"');
		expect(html).not.toMatch(/[↑↓]/);
	});
});

describe('no emoji as icons in the LQ.AI shell', () => {
	// No file is exempt: the old tab definitions (`tabs.ts`), the last emoji, are gone.
	// (A skill's own emoji icon is skill data, read from the skill at run time, so it is
	// not in this source.) An entry here would be an emoji that is content, not an icon,
	// such as sample text in a Learn article, with its reason.
	const ALLOWED = new Set<string>();
	const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
	const walk = (dir: string): string[] =>
		readdirSync(dir).flatMap((f) => {
			const p = join(dir, f);
			if (statSync(p).isDirectory()) return f.startsWith('__') ? [] : walk(p);
			return /\.(svelte|ts|js|css)$/.test(f) ? [p] : [];
		});
	// What stays as text. A symbol is text when a reader takes it as punctuation or as the
	// name of a key, not as a picture; three families qualify, each allowed whole:
	// - arrows, U+2190 to U+21FF (the external-link mark, prose arrows, the Shift key);
	// - disclosure triangles, the small and large right, down, up and left pointers
	//   (U+25B2, 25B4, 25B6, 25B8, 25BC, 25BE, 25C0, 25C2), drawn by CSS and summaries;
	// - keyboard key signs: Control U+2303, Command U+2318, Option U+2325, Escape U+238B;
	// - the bullets U+25E6 (white bullet) and U+2022 (bullet; outside the scanned blocks).
	// Everything else in the scanned blocks is an icon, check and cross marks
	// (U+2713, U+2715, U+2717), the warning sign, filled dots (U+25CF), stars and
	// hourglasses included.
	const TEXT_GLYPHS = /[\u2190-\u21ff\u25b2\u25b4\u25b6\u25b8\u25bc\u25be\u25c0\u25c2\u2303\u2318\u2325\u238b\u25e6]/g;
	const ICON_GLYPH =
		/[\p{Extended_Pictographic}\u2300-\u23ff\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff\ufe0f]/u;
	// Written another way, the same symbols are caught: numeric HTML entities (&#10003;,
	// &#x2713;), the named entities for the common marks (&check;, &cross;, &star;, ...),
	// CSS escapes (content: '\2713') and JavaScript escapes ('\u2713', '\u{1F4DD}').
	// Known misses: other named entities, and symbols built at run time.
	const NAMED_ENTITIES: Record<string, number> = {
		check: 0x2713,
		checkmark: 0x2713,
		cross: 0x2717,
		star: 0x2606,
		starf: 0x2605,
		bigstar: 0x2605,
		hearts: 0x2665,
		spades: 0x2660,
		clubs: 0x2663,
		diams: 0x2666,
		phone: 0x260e,
		malt: 0x2720,
		sext: 0x2736,
		cir: 0x25cb,
		squf: 0x25aa,
		utrif: 0x25b4,
		dtrif: 0x25be,
		rtrif: 0x25b8,
		ltrif: 0x25c2
	};
	const fromCode = (code: number) => (code > 0x10ffff ? '' : String.fromCodePoint(code));
	const decoded = (line: string) =>
		line
			.replace(/&#x([0-9a-f]+);/gi, (_, h) => fromCode(parseInt(h, 16)))
			.replace(/&#(\d+);/g, (_, d) => fromCode(parseInt(d, 10)))
			.replace(/&([a-z]+);/gi, (m, n) => (n in NAMED_ENTITIES ? fromCode(NAMED_ENTITIES[n]) : m))
			.replace(/\\u\{([0-9a-f]+)\}/gi, (_, h) => fromCode(parseInt(h, 16)))
			.replace(/\\u([0-9a-f]{4})/gi, (_, h) => fromCode(parseInt(h, 16)))
			.replace(/\\([0-9a-f]{4,6})\s?/gi, (_, h) => fromCode(parseInt(h, 16)));
	const iconGlyphIn = (line: string) => ICON_GLYPH.test(decoded(line).replace(TEXT_GLYPHS, ''));

	it('treats check marks, cautions and dots as icons, and arrows, triangles and key signs as text', () => {
		for (const icon of ['\u2713 Done', '\u2715', '\u2717 failed', '\u26a0 Caution', '\u25cf live', '\u2605', '\u23f3', '\u2728', '\ud83d\udcdd'])
			expect(iconGlyphIn(icon), icon).toBe(true);
		for (const text of [
			'Open \u2192',
			'source \u2197',
			"content: '\u25b6 ';",
			"content: '\u25b8';",
			"content: '\u25bc ';",
			"content: '\u25be';",
			'(\u2318E)',
			'\u2325\u2318K',
			'\u25e6 item',
			'plain words'
		])
			expect(iconGlyphIn(text), text).toBe(false);
	});

	it('catches the same icons written as entities or escapes', () => {
		for (const icon of [
			'<span>&check; Saved</span>',
			'<span>&#10003;</span>',
			'<span>&#x2713;</span>',
			"content: '\\2713';",
			"const mark = '\\u26a0';",
			"const memo = '\\u{1F4DD}';"
		])
			expect(iconGlyphIn(icon), icon).toBe(true);
		for (const text of ['&times; close', '&amp; &nbsp;', "content: '\\25B6';", '&#8594; next'])
			expect(iconGlyphIn(text), text).toBe(false);
	});

	it('finds none outside the allowed files', () => {
		const found: string[] = [];
		for (const file of [...walk(join(src, 'lib/lq-ai')), ...walk(join(src, 'routes/lq-ai'))]) {
			const rel = relative(src, file);
			if (ALLOWED.has(rel)) continue;
			readFileSync(file, 'utf8')
				.split('\n')
				.forEach((line, i) => {
					const t = line.trim();
					if (/^(\*|\/\/|\/\*|<!--)/.test(t)) return;
					if (iconGlyphIn(line)) found.push(`${rel}:${i + 1}`);
				});
		}
		expect(found).toEqual([]);
	});
});
