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
		expect(chatTitleError('  Fine  ')).toBeNull();
	});

	it('draws the rename control as a chevron right after the title, named and pointing at the form', () => {
		setPageHeader(owner, chatHeader({ title: 'Liability cap', projectId: 'm1', projectName: 'Kestrel', renaming: false, onRename: noop }));
		const html = strip(render(PageHeader, { props: { pathname: '/lq-ai/chats' } }).body);
		expect(html).toMatch(
			/<h1 class="lq-page-header-title[^"]*"[^>]*>Liability cap<\/h1>\s*<button[^>]*aria-label="Rename this chat"/
		);
		expect(html).toMatch(/aria-controls="lq-ai-chat-rename"[^>]*aria-expanded="false"/);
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
		const base = { hasChat: true, open: true, narrow: false, overlay: false, receiptsOpen: false };
		expect(chatDetailsInView(base)).toBe(true);
		expect(chatDetailsInView({ ...base, hasChat: false })).toBe(false);
		expect(chatDetailsInView({ ...base, open: false })).toBe(false);
		expect(chatDetailsInView({ ...base, narrow: true })).toBe(false);
		expect(chatDetailsInView({ ...base, overlay: true })).toBe(false);
	});

	it('is not while the receipts, drawn first, push it below the fold', () => {
		const base = { hasChat: true, open: true, narrow: false, overlay: false, receiptsOpen: true };
		expect(chatDetailsInView(base)).toBe(false);
	});
});

describe('"Model and data" (C13)', () => {
	const none = { provider: null, tier: null };

	it('names the alias, where it resolves with its fallbacks, its tier and where that tier runs', () => {
		const rows = modelAndDataRows({ model: smart, harness: null, lastAnswer: none });
		expect(rows.map((r) => r.id)).toEqual(['model', 'tier', 'where', 'last-answer']);
		expect(rows[0]).toMatchObject({ value: 'smart', detail: '→ ollama-local/qwen3:27b (+2 fallbacks)' });
		expect(rows[1]).toMatchObject({ value: 'Tier 1', tierMark: true });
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
		expect(rows.map((r) => r.id)).toEqual(['model', 'status', 'last-answer']);
		expect(rows[0]).toMatchObject({ value: 'New harness (experimental)', detail: '→ anthropic/claude' });
		expect(rows[1].value).toBe('A run is active.');
		expect(JSON.stringify(rows)).not.toContain('smart');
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
	it('names the matter’s skills, then this message’s, each once', () => {
		expect(chatSkillGroups(matter(), ['nda-review', 'msa-review-saas'])).toEqual({
			fromMatter: ['msa-review-saas'],
			thisMessage: ['nda-review']
		});
		expect(chatSkillGroups(null, ['nda-review'])).toEqual({ fromMatter: [], thisMessage: ['nda-review'] });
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
			'onMatterPage: !!projectIdFilter',
			'skillsFromMatter: skillGroups.fromMatter',
			'skillsThisMessage: skillGroups.thisMessage',
			'stickyEnabled,',
			'modelRows'
		]) {
			expect(panel, prop).toContain(prop);
		}
		// The switch marks a real change, so set_sticky is sent only then (issue #207).
		expect(panel).toMatch(/onStickyChange: \(checked: boolean\) => \{\s*stickyEnabled = checked;\s*stickyDirty = true;/);
	});

	it('reads New harness from the picker’s entry, never the default alias it falls back to', () => {
		expect(panel).toContain('model: harnessChosen ? null : selectedModelEntry');
		expect(panel).toContain('harness: harnessChosen && pickerHarness ? pickerHarness : null');
	});

	it('keeps the alias target on the button and the provider line under the box whenever "Model and data" is not on screen', () => {
		expect(markup).toContain('showResolution={!detailsInView}');
		expect(markup).toMatch(/\{#if !detailsInView\}\s*<AmbientFooter/);
		expect(panel).toMatch(/open: \$rightSidebarOpen,\s*narrow: \$rightSidebarNarrow,\s*overlay: \$rightSidebarOverlayLabel !== null,\s*receiptsOpen: receiptsDrawerOpen/);
	});

	it('shows a renamed title in the matter page’s own chat list too', () => {
		const rail = source('../components/MatterRail.svelte');
		expect(rail).toMatch(/\$: shownChats = chats\.map\(\(chat\) => \{\s*const live = \$chatsStore\.find/);
		expect(rail).toContain('{#each shownChats as chat (chat.id)}');
	});

	it('renames through the api and updates the open chat and the sidebar’s lists', () => {
		expect(panel).toContain('await chatsApi.patchChat(chat.id, { title })');
		expect(panel).toMatch(/chatsStore\.update\(/);
		expect(panel).toMatch(/activeChatStore\.set\(next\)/);
		expect(markup).toMatch(/<form\s*id=\{CHAT_RENAME_FORM_ID\}/);
		expect(markup).toContain('on:keydown={onRenameKeydown}');
	});
});
