/**
 * The chat's header and its "Chat details" right sidebar (interface redesign P2.1b; C9, C13, C18;
 * board #05): the pure decisions in `chat/chatDetails.ts`, the page header's rename control and the
 * sidebar's sections rendered in node (`svelte/server`), and how ChatPanel wires them (its source:
 * it is too large to render here, as the other ChatPanel tests say).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('../api/receipts', () => ({
	listChatReceipts: vi.fn(async () => []),
	exportChatReceiptsJsonl: vi.fn(async () => ({ jsonl: '', filename: 'x.jsonl' }))
}));

import PageHeader from '../components/PageHeader.svelte';
import ChatDetailsPanel from '../components/ChatDetailsPanel.svelte';
import ModelPicker from '../components/ModelPicker.svelte';
import { publishShellContext, setPageHeader } from '../rightSidebar';
import {
	CHAT_RENAME_FORM_ID,
	FALLBACK_NOTE,
	MODEL_DATA_VISIBLE_RATIO,
	createChatRename,
	createKnowledgeReader,
	knowledgeNote,
	modelDataSectionVisible,
	readMatterKnowledge,
	withLiveTitles,
	chatDetailsInView,
	chatHeader,
	chatSkillGroups,
	chatTitleError,
	lastAnswerRouting,
	matterTierFloorLabel,
	modelAndDataRows,
	whereItRuns
} from '../chat/chatDetails';
import type { ModelEntry } from '../api/models';
import type { Project } from '../types';

const here = dirname(fileURLToPath(import.meta.url));
const source = (rel: string) => readFileSync(resolve(here, rel), 'utf8');
const strip = (body: string) => body.replace(/<!--[\s\S]*?-->/g, '');
const owner = Symbol('chat-details-test');

afterEach(() => {
	publishShellContext(Symbol('reset'), null, null);
});

const smart: ModelEntry = {
	id: 'smart',
	object: 'model',
	created: 0,
	owned_by: 'lq-ai',
	lq_ai_kind: 'alias',
	routed_inference_tier: 1,
	lq_ai_resolves_to: 'ollama-local/qwen3:27b',
	lq_ai_fallback_count: 2
};

const matter = (over: Partial<Project> = {}): Project =>
	({
		id: 'm1',
		name: 'Kestrel Logistics — MSA renewal',
		slug: 'kestrel',
		description: 'Renegotiating the MSA.',
		owner_id: 'u1',
		privileged: false,
		attached_skill_names: ['msa-review-saas'],
		attached_knowledge_base_ids: [],
		created_at: '',
		updated_at: '',
		...over
	}) as Project;

describe('the chat header (C18)', () => {
	const noop = () => undefined;

	it('reads "matter / title" in a matter, the matter a link to its page', () => {
		const header = chatHeader({
			title: 'Liability cap',
			projectId: 'm1',
			projectName: 'Kestrel',
			renaming: false,
			onRename: noop
		});
		expect(header.title).toBe('Liability cap');
		expect(header.breadcrumb).toEqual([{ label: 'Kestrel', href: '/lq-ai/matters/m1' }]);
	});

	it('has no breadcrumb outside a matter, and names an untitled chat', () => {
		const header = chatHeader({ title: '', projectId: null, projectName: null, renaming: false, onRename: noop });
		expect(header.title).toBe('Untitled chat');
		expect(header.breadcrumb).toBeUndefined();
	});

	it('calls the rename control "Rename this chat" (no move: the api cannot move a chat)', () => {
		const onRename = vi.fn();
		const header = chatHeader({ title: 'T', projectId: 'm1', projectName: null, renaming: true, onRename });
		expect(header.breadcrumb?.[0].label).toBe('Matter');
		expect(header.titleAction).toMatchObject({
			label: 'Rename this chat',
			controls: CHAT_RENAME_FORM_ID,
			expanded: true,
			testId: 'lq-ai-chat-rename-toggle'
		});
		header.titleAction?.onSelect();
		expect(onRename).toHaveBeenCalledOnce();
	});

	it('refuses an empty or over-long title', () => {
		expect(chatTitleError('   ')).toBe('A chat needs a title.');
		expect(chatTitleError('x'.repeat(201))).toMatch(/at most 200/);
		// 200 is allowed, and the limit counts the trimmed title.
		expect(chatTitleError('x'.repeat(200))).toBeNull();
		expect(chatTitleError(` ${'x'.repeat(200)} `)).toBeNull();
		expect(chatTitleError('  Fine  ')).toBeNull();
	});

	it('draws the rename control as a chevron right after the title, named and pointing at the form', () => {
		setPageHeader(owner, chatHeader({ title: 'Liability cap', projectId: 'm1', projectName: 'Kestrel', renaming: false, onRename: noop }));
		const html = strip(render(PageHeader, { props: { pathname: '/lq-ai/chats' } }).body);
		expect(html).toMatch(
			/<h1 class="lq-page-header-title[^"]*"[^>]*>Liability cap<\/h1>\s*<button[^>]*aria-label="Rename this chat"/
		);
		// Closed: expanded is false and nothing is pointed at (the form is not in the page).
		expect(html).toMatch(/data-page-header-title-action[^>]*/);
		expect(html).toMatch(/aria-label="Rename this chat"[^>]*aria-expanded="false"/);
		expect(html).not.toContain('aria-controls="lq-ai-chat-rename"');
		expect(html).toContain('data-testid="lq-ai-chat-rename-toggle"');
		expect(html).toMatch(/<a href="\/lq-ai\/matters\/m1"[^>]*>Kestrel<\/a>/);
	});

	it('draws no title control on a page that did not publish one', () => {
		setPageHeader(owner, { title: 'Skills' });
		const html = render(PageHeader, { props: { pathname: '/lq-ai/skills' } }).body;
		expect(html).not.toContain('data-page-header-title-action');
	});
});

describe('when "Model and data" is on screen', () => {
	it('is only with a chat, the sidebar open as a column and nothing over it', () => {
		const base = {
			hasChat: true,
			open: true,
			narrow: false,
			overlay: false,
			receiptsOpen: false,
			sectionVisible: true
		};
		expect(chatDetailsInView(base)).toBe(true);
		expect(chatDetailsInView({ ...base, hasChat: false })).toBe(false);
		expect(chatDetailsInView({ ...base, open: false })).toBe(false);
		expect(chatDetailsInView({ ...base, narrow: true })).toBe(false);
		expect(chatDetailsInView({ ...base, overlay: true })).toBe(false);
	});

	it('is not while the receipts, drawn first, push it below the fold', () => {
		const base = {
			hasChat: true,
			open: true,
			narrow: false,
			overlay: false,
			receiptsOpen: true,
			sectionVisible: true
		};
		expect(chatDetailsInView(base)).toBe(false);
	});

	it('is not while the section has not been measured as on screen (scrolled or pushed below the fold)', () => {
		const state = {
			hasChat: true,
			open: true,
			narrow: false,
			overlay: false,
			receiptsOpen: false,
			sectionVisible: false
		};
		expect(chatDetailsInView(state)).toBe(false);
	});

	it('counts the section as seen only when nearly all of it is inside the sidebar and the window', () => {
		expect(modelDataSectionVisible(null)).toBe(false);
		expect(modelDataSectionVisible({ isIntersecting: false, intersectionRatio: 0 })).toBe(false);
		// The reviewer's 1280 x 720 case: 68 of 188 px showing.
		expect(modelDataSectionVisible({ isIntersecting: true, intersectionRatio: 68 / 188 })).toBe(false);
		expect(modelDataSectionVisible({ isIntersecting: true, intersectionRatio: 0.94 })).toBe(false);
		expect(modelDataSectionVisible({ isIntersecting: true, intersectionRatio: MODEL_DATA_VISIBLE_RATIO })).toBe(true);
		expect(modelDataSectionVisible({ isIntersecting: true, intersectionRatio: 1 })).toBe(true);
	});
});

describe('"Model and data" (C13)', () => {
	const none = { provider: null, tier: null };

	it('names the alias, where it resolves with its fallbacks, its tier and where that tier runs', () => {
		const rows = modelAndDataRows({ model: smart, harness: null, lastAnswer: none });
		expect(rows.map((r) => r.id)).toEqual(['model', 'tier', 'where', 'last-answer']);
		expect(rows[0]).toMatchObject({ value: 'smart', detail: '→ ollama-local/qwen3:27b (+2 fallbacks)' });
		// The rows describe the primary; with fallbacks, a note says they may run elsewhere.
		expect(rows[1]).toMatchObject({ value: 'Tier 1', tierMark: true, detail: FALLBACK_NOTE });
		expect(rows[2].value).toBe('On-prem / air-gapped');
		expect(rows[3].value).toBe('No answer yet');
	});

	it('says where the latest answer went, as the line under the box did', () => {
		const lastAnswer = lastAnswerRouting([
			{ role: 'assistant', routed_provider: 'old', routed_inference_tier: 4 },
			{ role: 'user', routed_provider: null, routed_inference_tier: null },
			{ role: 'assistant', routed_provider: 'ollama-local', routed_inference_tier: 1 }
		] as never);
		const rows = modelAndDataRows({ model: smart, harness: null, lastAnswer });
		expect(rows.at(-1)?.value).toBe('ollama-local · Tier 1');
		expect(
			modelAndDataRows({ model: null, harness: null, lastAnswer: { provider: 'x', tier: null } }).at(-1)
				?.value
		).toBe('x · tier not recorded');
	});

	it('beside New harness names the run’s pinned route and why it waits, never the default alias', () => {
		const rows = modelAndDataRows({
			model: smart,
			harness: { label: 'New harness', resolves: 'anthropic/claude', disabledReason: 'A run is active.' },
			lastAnswer: none
		});
		expect(rows.map((r) => r.id)).toEqual(['model', 'status', 'tier', 'where', 'last-answer']);
		expect(rows[0]).toMatchObject({ value: 'New harness (experimental)', detail: '→ anthropic/claude' });
		expect(rows[1].value).toBe('A run is active.');
		// No routed_tier from the server: said, not left out.
		expect(rows[2]).toMatchObject({ value: 'not reported', tierMark: false });
		expect(rows[3].value).toBe('not reported');
		expect(JSON.stringify(rows)).not.toContain('smart');
	});

	it('beside New harness gives the tier the server reports for the pinned route', () => {
		const rows = modelAndDataRows({
			model: null,
			harness: { label: 'New harness', resolves: 'anthropic/claude', disabledReason: null, tier: 3 },
			lastAnswer: none
		});
		expect(rows.map((r) => r.id)).toEqual(['model', 'tier', 'where', 'last-answer']);
		expect(rows[1]).toMatchObject({ value: 'Tier 3', tierMark: true, detail: null });
		expect(rows[2].value).toBe('Commercial enterprise (ZDR addendum)');
	});

	it('adds no fallback note to an alias without fallbacks', () => {
		const rows = modelAndDataRows({
			model: { ...smart, lq_ai_fallback_count: 0 },
			harness: null,
			lastAnswer: none
		});
		expect(rows[1]).toMatchObject({ value: 'Tier 1', detail: null });
	});

	it('names the id Send will use when the model list does not have it, never "no model"', () => {
		const rows = modelAndDataRows({ model: null, modelId: 'gone-model', harness: null, lastAnswer: none });
		expect(rows[0]).toMatchObject({ value: 'gone-model', detail: 'Not in the model list' });
		const empty = modelAndDataRows({ model: null, modelId: null, harness: null, lastAnswer: none });
		expect(empty[0].value).toBe("The server's default");
		expect(JSON.stringify([rows, empty])).not.toContain('No model chosen');
	});

	it('words a tier in the tier table’s words, and a matter’s floor as the matter page does', () => {
		expect(whereItRuns(4)).toBe('Standard commercial API');
		expect(whereItRuns(null)).toBeNull();
		expect(matterTierFloorLabel(1)).toBe('Tier 1 only');
		expect(matterTierFloorLabel(3)).toBe('Tier 3 or stronger');
		expect(matterTierFloorLabel(null)).toBeNull();
	});
});

describe('the Skills section’s lists', () => {
	it('keeps conditional matter skills separate and shows each name once', () => {
		expect(chatSkillGroups(matter(), ['nda-review'], ['nda-review', 'summary', 'summary'])).toEqual({
			fromMatter: ['msa-review-saas'],
			fromChat: ['summary'],
			thisMessage: ['nda-review']
		});
		expect(chatSkillGroups(matter(), [], ['msa-review-saas'])).toEqual({
			fromMatter: [], fromChat: ['msa-review-saas'], thisMessage: []
		});
		expect(chatSkillGroups(null, [], ['nda-review']).fromChat).toEqual(['nda-review']);
		expect(chatSkillGroups(null, [], []).fromChat).toEqual([]);
	});
});

describe('ChatDetailsPanel (C9)', () => {
	const rows = modelAndDataRows({ model: smart, harness: null, lastAnswer: { provider: null, tier: null } });
	const panel = (props: Record<string, unknown>) =>
		strip(render(ChatDetailsPanel, { props: { chatId: 'c1', modelRows: rows, ...props } }).body);

	it('in a matter draws Matter, Files, Knowledge, Skills, Model and data, in the board’s order', () => {
		const html = panel({ project: matter(), skillsFromMatter: ['msa-review-saas'] });
		const order = ['lq-chat-details-matter', 'lq-ai-attached-files-panel', 'lq-chat-details-knowledge', 'lq-chat-details-skills', 'lq-chat-details-model'].map(
			(id) => html.indexOf(`data-testid="${id}"`)
		);
		expect(order.every((at) => at > -1)).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);
		expect(html).toContain('Kestrel Logistics — MSA renewal');
		expect(html).toMatch(/href="\/lq-ai\/matters\/m1"[^>]*data-testid="lq-chat-details-open-matter"/);
	});

	it('outside a matter draws no Matter or Knowledge section', () => {
		const html = panel({});
		expect(html).not.toContain('lq-chat-details-matter');
		expect(html).not.toContain('lq-chat-details-knowledge');
		expect(html).toContain('data-testid="lq-chat-details-skills"');
	});

	it('leaves "Open matter" out on the matter page, and shows a privileged matter’s pill and floor', () => {
		const html = panel({ project: matter({ privileged: true, minimum_inference_tier: 2 }), onMatterPage: true });
		expect(html).not.toContain('lq-chat-details-open-matter');
		expect(html).toContain('Privileged');
		expect(html).toContain('Tier 2 or stronger');
	});

	it('puts the receipts first when their toggle opens them', () => {
		const html = panel({ project: matter(), receiptsOpen: true });
		expect(html.indexOf('receipts-drawer')).toBeGreaterThan(-1);
		expect(html.indexOf('receipts-drawer')).toBeLessThan(html.indexOf('lq-chat-details-matter'));
	});

	it('holds "Keep skills on for the next message" as a switch named by its words, with the skills on', () => {
		const html = panel({ skillsFromMatter: ['msa-review-saas'], skillsThisMessage: ['nda-review'], stickyEnabled: true });
		expect(html).toMatch(/id="lq-ai-sticky-label"[^>]*>Keep skills on for the next message</);
		expect(html).toContain('aria-labelledby="lq-ai-sticky-label"');
		expect(html).toContain('data-testid="lq-ai-sticky-toggle"');
		expect(html).toMatch(/aria-checked="true"|data-state="checked"/);
		expect(html).toContain('>msa-review-saas<');
		expect(html).toContain('Matter skills apply when their required inputs are available.');
		expect(html).toContain('>nda-review<');
	});

	it('has no Skills section beside New harness, which uses no chat skill', () => {
		const html = panel({ newHarness: true, skillsFromMatter: ['msa-review-saas'] });
		expect(html).not.toContain('lq-chat-details-skills');
		expect(html).not.toContain('lq-ai-sticky-toggle');
	});

	it('shows where the model resolves, its tier, and a link to Trust & Privacy, and never "audit on"', () => {
		const html = panel({});
		expect(html).toMatch(/data-testid="lq-chat-details-model"[\s\S]*→ ollama-local\/qwen3:27b \(\+2 fallbacks\)/);
		expect(html).toContain('data-testid="lq-chat-details-row-tier"');
		// Each test id once: the section and its Model row do not share one.
		expect(html.match(/data-testid="lq-chat-details-model"/g)).toHaveLength(1);
		expect(html).toContain('lq-chat-details-tier-mark');
		expect(html).toMatch(/<a class="lq-chat-details-trust[^"]*" href="\/lq-ai\/trust">Trust &amp; Privacy<\/a>/);
		expect(html).not.toContain('audit on');
	});
});

describe('the model button beside "Model and data"', () => {
	const models = { object: 'list' as const, data: [smart] };

	it('leaves where the model resolves to the sidebar while it is on screen, and keeps it in the title and list', () => {
		const hidden = render(ModelPicker, { props: { models, selectedId: 'smart', showResolution: false, open: true } }).body;
		expect(hidden).not.toContain('data-testid="lq-ai-model-picker-resolution"');
		expect(hidden).toContain('title="smart → ollama-local/qwen3:27b (+2 fallbacks)"');
		expect(hidden).toContain('data-testid="lq-ai-model-picker-alias-resolution"');
		// Only the target leaves the button: its tier stays.
		expect(hidden).toMatch(/data-testid="lq-ai-model-picker-tier">\s*Tier 1\s*</);
		const shown = render(ModelPicker, { props: { models, selectedId: 'smart' } }).body;
		expect(shown).toContain('data-testid="lq-ai-model-picker-resolution"');
	});

	it('does the same for New harness’s pinned route', () => {
		const harness = { id: 'new-harness', label: 'New harness', resolves: 'anthropic/claude', disabledReason: null };
		const hidden = render(ModelPicker, { props: { models, selectedId: 'new-harness', harness, showResolution: false } }).body;
		expect(hidden).not.toContain('data-testid="lq-ai-model-picker-resolution"');
		expect(hidden).toContain('New harness (experimental) → anthropic/claude');
	});
});

describe('ChatPanel’s header and sidebar wiring', () => {
	const panel = source('../components/ChatPanel.svelte');
	const markup = panel.slice(panel.lastIndexOf('</script>'));

	it('has no second header: no in-column title, "In project" line or tier badge', () => {
		expect(markup).not.toContain('lq-ai-chat-header');
		expect(markup).not.toContain('In project:');
		expect(markup).not.toContain('<TierBadge');
		expect(markup).toMatch(/\{#if !activeChat\}\s*<div class="lq-chat-empty" data-testid="lq-ai-chat-empty">/);
	});

	it('publishes "matter / title" with the rename control, and the full Chat details', () => {
		expect(panel).toMatch(/activeChat\s*\? chatHeader\(\{/);
		for (const prop of [
			'project: activeChatProject',
			'onMatterPage,',
			'skillsFromMatter: skillGroups.fromMatter',
			'skillsThisMessage: skillGroups.thisMessage',
			'skillsFromChat: skillGroups.fromChat',
			'stickyEnabled,',
			'modelRows'
		]) {
			expect(panel, prop).toContain(prop);
		}
		// The switch marks a real change, so set_sticky is sent only then (issue #207).
		expect(panel).toMatch(/function onStickyChange\(checked: boolean\) \{\s*stickyEnabled = checked;\s*stickyDirty = true;/);
	});

	it('reads New harness from the picker’s entry with its route’s tier, never the default alias', () => {
		expect(panel).toContain('model: harnessChosen ? null : selectedModelEntry');
		expect(panel).toContain('modelId: harnessChosen ? null : currentModelId');
		expect(panel).toMatch(/\{ \.\.\.pickerHarness, tier: harness\?\.profile\.routed_tier \?\? null \}/);
	});

	it('keeps the alias target on the button and the provider line under the box unless the section is measured on screen', () => {
		expect(markup).toContain('showResolution={!detailsInView}');
		// Hidden with its room kept, so the message box never moves when it flips.
		expect(markup).toMatch(
			/class:lq-footer-slot-hidden=\{detailsInView\}[\s\S]{0,200}<AmbientFooter/
		);
		expect(panel).toMatch(/\.lq-footer-slot-hidden \{\s*visibility: hidden;/);
		expect(markup).not.toMatch(/\{#if !detailsInView\}\s*<AmbientFooter/);
		expect(panel).toMatch(
			/receiptsOpen: receiptsDrawerOpen,\s*sectionVisible: \$modelDataVisible/
		);
	});

	it('hides "Open matter" only on the matter page itself, which says so', () => {
		expect(panel).toMatch(/export let onMatterPage = false;/);
		expect(panel).toMatch(/\n\t\t\t\t\t\tonMatterPage,\n/);
		const route = source('../../../routes/lq-ai/matters/[id]/+page.svelte');
		expect(route).toMatch(/<ChatPanel[^>]*\sonMatterPage\s/);
		const chats = source('../../../routes/lq-ai/chats/+page.svelte');
		expect(chats).not.toContain('onMatterPage');
	});

	it('wires the rename form to the controller', () => {
		expect(markup).toMatch(/<form\s*id=\{CHAT_RENAME_FORM_ID\}/);
		expect(markup).toContain('on:keydown={(e) => rename.keydown(e)}');
		expect(markup).toContain("aria-invalid={renameState.invalid ? 'true' : undefined}");
		expect(panel).toContain('rename.chatChanged(activeChat?.id ?? null);');
		expect(panel).toContain('patch: (id, title) => chatsApi.patchChat(id, { title })');
	});
});

describe('the matter page’s chat list after a rename', () => {
	it('takes the renamed title from the chats store, keeping its own order and other fields', () => {
		const rail = [
			{ id: 'a', title: 'Old', updated_at: '1' },
			{ id: 'b', title: 'Other', updated_at: '2' }
		];
		expect(withLiveTitles(rail, [{ id: 'a', title: 'New' }])).toEqual([
			{ id: 'a', title: 'New', updated_at: '1' },
			{ id: 'b', title: 'Other', updated_at: '2' }
		]);
		expect(source('../components/MatterRail.svelte')).toContain(
			'$: shownChats = withLiveTitles(chats, $chatsStore);'
		);
		expect(source('../components/MatterRail.svelte')).toContain('{#each shownChats as chat (chat.id)}');
	});
});

describe('the Knowledge section (C9)', () => {
	it('counts a base it cannot open instead of dropping it', async () => {
		const get = vi.fn(async (id: string) => {
			if (id === 'theirs') throw new Error('404');
			return { id, name: `KB ${id}` };
		});
		const result = await readMatterKnowledge(['mine', 'theirs'], get);
		expect(result.found).toEqual([{ id: 'mine', name: 'KB mine' }]);
		expect(result.unreadable).toBe(1);
	});

	it('never says "none" when ids are attached', () => {
		expect(knowledgeNote(0, 0, false)).toBe('No knowledge base is attached to this matter.');
		expect(knowledgeNote(2, 0, true)).toBe('Loading…');
		expect(knowledgeNote(2, 0, false)).toBe(
			'2 knowledge bases are attached to this matter. You cannot open them here.'
		);
		expect(knowledgeNote(1, 0, false)).toBe(
			'1 knowledge base is attached to this matter. You cannot open it here.'
		);
		expect(knowledgeNote(3, 2, false)).toBe('1 more is attached that you cannot open here.');
		expect(knowledgeNote(2, 2, false)).toBeNull();
	});

	it('reads only when the attached ids change, not on every republish', async () => {
		const get = vi.fn(async (id: string) => ({ id }));
		const updates: unknown[] = [];
		const reader = createKnowledgeReader(get, (r) => updates.push(r));
		reader.request(['a', 'b']);
		reader.request(['a', 'b']);
		reader.request(['a', 'b']);
		await Promise.resolve();
		await Promise.resolve();
		expect(get).toHaveBeenCalledTimes(2);
		reader.request(['a']);
		expect(get).toHaveBeenCalledTimes(3);
		reader.request([]);
		expect(updates.at(-1)).toEqual({ found: [], unreadable: 0, attached: 0, loading: false });
	});

	it('ignores the original A read after switching from A to B and back', async () => {
		const pending: Array<(name: string) => void> = [];
		const completed: string[][] = [];
		const reader = createKnowledgeReader(
			() => new Promise<string>((resolve) => pending.push(resolve)),
			({ loading, found }) => { if (!loading) completed.push(found); }
		);
		reader.request(['a']);
		reader.request(['b']);
		reader.request(['a']);
		pending[2]('latest A');
		await vi.waitFor(() => expect(completed).toEqual([['latest A']]));
		pending[1]('old B');
		pending[0]('old A');
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(completed).toEqual([['latest A']]);
	});

	it('shows the count note in the panel while the names load, never "none"', () => {
		const html = strip(
			render(ChatDetailsPanel, {
				props: { chatId: 'c1', project: matter({ attached_knowledge_base_ids: ['k1', 'k2'] }) }
			}).body
		);
		expect(html).toContain('data-testid="lq-chat-details-knowledge-note"');
		expect(html).not.toContain('No knowledge base is attached');
	});
});

describe('the rename form (C18)', () => {
	type Chat = { id: string; title: string };
	function setup(patch?: (id: string, title: string) => Promise<{ title?: string }>) {
		let active: Chat | null = { id: 'c1', title: 'Old title' };
		const calls = { opener: 0, field: 0, saved: [] as [string, string][] };
		const host = {
			activeChat: () => active,
			patch: vi.fn(patch ?? (async (_id: string, title: string) => ({ title }))),
			saved: (id: string, title: string) => calls.saved.push([id, title]),
			focusOpener: () => void calls.opener++,
			focusField: () => void calls.field++,
			changed: () => undefined
		};
		const rename = createChatRename(host);
		return { rename, host, calls, switchTo: (chat: Chat | null) => (active = chat) };
	}

	it('opens on the chat’s title with focus in the field, and Escape closes it with focus back on the control', () => {
		const { rename, calls } = setup();
		rename.open();
		expect(rename.state).toMatchObject({ open: true, chatId: 'c1', draft: 'Old title' });
		expect(calls.field).toBe(1);
		const event = { key: 'Escape', preventDefault: vi.fn() };
		rename.keydown(event);
		expect(event.preventDefault).toHaveBeenCalled();
		expect(rename.state.open).toBe(false);
		expect(calls.opener).toBe(1);
		rename.keydown({ key: 'a', preventDefault: vi.fn() });
		expect(calls.opener).toBe(1);
	});

	it('saves the trimmed title for the chat it was opened on, then closes', async () => {
		const { rename, host, calls } = setup();
		rename.open();
		rename.input('  New title  ');
		await rename.save();
		expect(host.patch).toHaveBeenCalledWith('c1', 'New title');
		expect(calls.saved).toEqual([['c1', 'New title']]);
		expect(rename.state.open).toBe(false);
		expect(calls.opener).toBe(1);
	});

	it('marks the field invalid only for its own error, not for a server failure', async () => {
		const { rename } = setup(async () => {
			throw new Error('Server said no');
		});
		rename.open();
		rename.input('   ');
		await rename.save();
		expect(rename.state).toMatchObject({ error: 'A chat needs a title.', invalid: true, open: true });
		rename.input('Fine');
		await rename.save();
		expect(rename.state).toMatchObject({ error: 'Server said no', invalid: false, open: true });
	});

	it.each([true, false])('preserves edits made during a save (reopened=%s)', async (reopen) => {
		const { rename, calls } = setup(async () => ({ title: 'First' }));
		rename.open();
		rename.input('First');
		const pending = rename.save();
		if (reopen) {
			rename.keydown({ key: 'Escape', preventDefault: vi.fn() });
			rename.open();
		}
		rename.input('Second');
		await pending;
		expect(calls.saved).toEqual([['c1', 'First']]);
		expect(rename.state).toMatchObject({ open: true, draft: 'Second', saving: false, error: null });
		expect(calls.opener).toBe(reopen ? 1 : 0);
	});

	it('does not put an earlier error on a reopened rename form', async () => {
		const { rename } = setup(async () => { throw new Error('Previous save failed'); });
		rename.open();
		rename.input('First');
		const pending = rename.save();
		rename.close();
		rename.open();
		await pending;
		expect(rename.state).toMatchObject({ open: true, draft: 'Old title', saving: false, error: null });
	});

	it('closes without moving focus when another chat opens', () => {
		const { rename, calls, switchTo } = setup();
		rename.open();
		switchTo({ id: 'c2', title: 'Second' });
		rename.chatChanged('c2');
		expect(rename.state.open).toBe(false);
		expect(calls.opener).toBe(0);
	});

	it('finishing a save after a switch renames the first chat but opens or focuses nothing in the new one', async () => {
		let resolve: (v: { title: string }) => void = () => undefined;
		const { rename, calls, switchTo } = setup(
			() => new Promise((r) => (resolve = r as typeof resolve))
		);
		rename.open();
		rename.input('Renamed');
		const saving = rename.save();
		switchTo({ id: 'c2', title: 'Second' });
		rename.chatChanged('c2');
		resolve({ title: 'Renamed' });
		await saving;
		expect(calls.saved).toEqual([['c1', 'Renamed']]);
		expect(rename.state.open).toBe(false);
		expect(rename.state.chatId).toBe('c1');
		expect(calls.opener).toBe(0);
	});
});
