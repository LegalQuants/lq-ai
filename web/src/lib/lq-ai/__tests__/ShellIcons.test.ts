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
import { parse, type AST } from 'svelte/compiler';

import LqToneIcon, { LQ_TONE_ICON_NAME } from '../components/shared/LqToneIcon.svelte';
import LqAlert from '../components/shared/LqAlert.svelte';
import MatterListName from '../components/MatterListName.svelte';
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
	// SlashPopover loads its rows in onMount, which a server render skips, so these read the
	// row's icon markup from source. SlashPopover.test.ts covers displayIcon itself.
	const popover = readFileSync(
		resolve(dirname(fileURLToPath(import.meta.url)), '../components/SlashPopover.svelte'),
		'utf8'
	);
	const icon = popover.match(/<span class="lq-slash-popover__icon"[\s\S]*?<\/span\s*>/)?.[0] ?? '';

	it('falls back to a hidden Tabler icon when the skill has none', () => {
		expect(popover).toContain("import { IconTool } from '@tabler/icons-svelte';");
		expect(icon).toMatch(/^<span class="lq-slash-popover__icon" aria-hidden="true"\s*>/);
		expect(icon).toMatch(/\{:else\}<IconTool\s[^<>]*\/>\{\/if\}<\/span\s*>$/);
		expect(icon).not.toMatch(/\p{Extended_Pictographic}/u);
	});

	it("shows the skill's own authored icon exactly as written, with no fallback", () => {
		expect(icon).toContain('>{#if displayIcon(r.icon)}{displayIcon(r.icon)}{:else}');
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

describe('Tabler icons in shell controls', () => {
	// Inspect static UI markup only. Prose, code examples and data supplied by
	// users (including authored skill icons) do not define shell icons.
	const textGlyphs = /[\u2190-\u21ff\u25b2\u25b4\u25b6\u25b8\u25bc\u25be\u25c0\u25c2\u2303\u2318\u2325\u238b\u25e6]/g;
	const icon = /\p{Regional_Indicator}{2}|[\p{Extended_Pictographic}\u2300-\u23ff\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff\ufe0f]/u;

	function iconLines(source: string): number[] {
		const lines: number[] = [];
		function visit(value: unknown): void {
			if (!value || typeof value !== 'object') return;
			const node = value as AST.TemplateNode;
			if (node.type === 'RegularElement' || node.type === 'Component') {
				if (['pre', 'code', 'textarea'].includes(node.name)) return;
				const inspect = (text: AST.Text) => {
					if (icon.test(text.data.replace(textGlyphs, ''))) {
						lines.push(source.slice(0, text.start).split('\n').length);
					}
				};
				let control = ['button', 'a', 'LqButton'].includes(node.name);
				for (const attr of node.attributes) {
					if (attr.type !== 'Attribute' || !Array.isArray(attr.value)) continue;
					for (const part of attr.value) {
						if (part.type !== 'Text') continue;
						if (attr.name === 'icon') inspect(part);
						if (attr.name === 'role' && part.data === 'button') control = true;
						if (attr.name === 'class' && /\bicon\b/.test(part.data)) control = true;
					}
				}
				if (control) {
					for (const child of node.fragment.nodes) {
						if (child.type === 'Text') inspect(child);
					}
				}
			}
			Object.values(value).forEach(visit);
		}
		visit(parse(source, { modern: true }).fragment);
		return lines;
	}

	it('identifies flags, pictographs and encoded marks in UI controls', () => {
		for (const markup of [
			'<button>🇸🇬</button>',
			'<LqButton>📝 Edit</LqButton>',
			'<a href="/">&#x2713; Saved</a>',
			'<span class="status-icon">⚠</span>',
			'<Action icon="⭐" />'
		]) expect(iconLines(markup), markup).toEqual([1]);
	});

	it('allows emoji in content and preserves text arrows and keyboard signs', () => {
		expect(iconLines('<p>Welcome 🇸🇬</p><code>📝</code><span>{skill.icon}</span>')).toEqual([]);
		expect(iconLines('<button>⌘K</button><a href="/">Open →</a>')).toEqual([]);
	});

	it('checks shell components and routes for hard-coded icon glyphs', () => {
		const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
		const walk = (dir: string): string[] =>
			readdirSync(dir).flatMap((name) => {
				const file = join(dir, name);
				if (statSync(file).isDirectory()) return name.startsWith('__') ? [] : walk(file);
				if (!name.endsWith('.svelte')) return [];
				const source = readFileSync(file, 'utf8');
				if (!icon.test(source) && !source.includes('&')) return [];
				return iconLines(source).map((line) => relative(src, file) + ':' + line);
			});
		expect([...walk(join(src, 'lib/lq-ai')), ...walk(join(src, 'routes/lq-ai'))]).toEqual([]);
	});
});
