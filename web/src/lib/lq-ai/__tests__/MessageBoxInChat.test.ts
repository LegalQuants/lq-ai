/**
 * The chat's message box (interface redesign P2.1a; C12, C13): what ChatPanel puts in the box,
 * and the panels the + menu opens above it. Server renders and ChatPanel's source (it is too
 * large to render here, as the other ChatPanel tests say).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import SkillPicker from '../components/SkillPicker.svelte';
import SavedPromptsPanel from '../components/SavedPromptsPanel.svelte';
import ModelPicker from '../components/ModelPicker.svelte';

const here = dirname(fileURLToPath(import.meta.url));
const source = (rel: string) => readFileSync(resolve(here, rel), 'utf8');
const markup = (component: unknown, props: Record<string, unknown> = {}) =>
	render(component as never, { props } as never).body;

const skill = (name: string) => ({ name, title: `Title ${name}`, description: '' });

describe('the skill list the + menu opens', () => {
	it('draws nothing above the box until a skill is attached or the list is opened', () => {
		const html = markup(SkillPicker, {
			availableSkills: [skill('nda-review')],
			projectAttachedSkills: ['msa-review']
		});
		expect(html).not.toContain('data-testid="lq-ai-skill-picker"');
	});

	it('opens with its search, the matter’s skills and a Close button, and no "+ Skills" toggle', () => {
		const html = markup(SkillPicker, {
			open: true,
			availableSkills: [skill('nda-review')],
			projectAttachedSkills: ['msa-review']
		});
		expect(html).toContain('data-testid="lq-ai-skill-picker"');
		expect(html).toContain('data-testid="lq-ai-skill-picker-search"');
		expect(html).toContain('data-testid="lq-ai-skill-attach-nda-review"');
		expect(html).toContain('msa-review');
		expect(html).toMatch(/data-testid="lq-ai-skill-picker-toggle"[^>]*>\s*Close\s*</);
		expect(html).not.toContain('+ Skills');
	});

	it('keeps the attached skills and their Detach in view with the list closed', () => {
		const html = markup(SkillPicker, {
			selectedSkillNames: ['nda-review'],
			projectAttachedSkills: ['msa-review']
		});
		expect(html).toContain('data-testid="lq-ai-skill-picker"');
		expect(html).toContain('data-testid="lq-ai-skill-detach-nda-review"');
		expect(html).not.toContain('data-testid="lq-ai-skill-picker-search"');
		expect(html).not.toContain('data-testid="lq-ai-skill-picker-toggle"');
		// The matter's skills are counted by the box's chip; the list names them when open.
		expect(html).not.toContain('msa-review');
	});
});

describe('the saved prompts the + menu opens', () => {
	it('in a chat starts open, and its toggle closes it through the chat', () => {
		const html = markup(SavedPromptsPanel, { onClose: () => undefined });
		expect(html).toMatch(/data-testid="lq-ai-saved-prompts-toggle"[^>]*>\s*Close\s*</);
		// Open: the list's loading line shows (onMount, which loads, does not run on the server).
		expect(html).toContain('No saved prompts yet');
	});

	it('keeps Show and Hide where nothing closes it from outside', () => {
		const html = markup(SavedPromptsPanel);
		expect(html).toMatch(/data-testid="lq-ai-saved-prompts-toggle"[^>]*>\s*Show\s*</);
		expect(html).not.toContain('No saved prompts yet');
		// The standalone page has no toggle at all.
		expect(markup(SavedPromptsPanel, { alwaysOpen: true })).not.toContain(
			'lq-ai-saved-prompts-toggle'
		);
	});
});

describe('the model button in the box', () => {
	const models = {
		object: 'list',
		data: [
			{
				id: 'smart',
				object: 'model',
				owned_by: 'lq-ai',
				lq_ai_kind: 'alias',
				lq_ai_resolves_to: 'anthropic-prod/claude',
				routed_inference_tier: 1
			}
		]
	};

	it('reads "smart · Tier 1" as the boards write it, with "Model:" for a screen reader', () => {
		const html = markup(ModelPicker, { models, selectedId: 'smart' });
		expect(html).toContain('<span class="lq-sr-only svelte-');
		expect(html).toMatch(/lq-sr-only[^"]*">Model:<\/span>/);
		expect(html).toMatch(/data-testid="lq-ai-model-picker-tier">\s*Tier 1\s*</);
		expect(html).toContain('tabler-icon-chevron-down');
		// Where the alias resolves stays on the button (ADR 0011) unless the chat says "Model and data"
		// is on screen (P2.1b; ChatDetails.test.ts).
		expect(html).toMatch(/data-testid="lq-ai-model-picker-resolution">\s*→ anthropic-prod\/claude/);
	});

	it('opens its list from the right edge when the box puts it at its right end', () => {
		const dropdown = (align: string) =>
			markup(ModelPicker, { models, selectedId: 'smart', open: true, align }).match(
				/<div class="lq-dropdown[^"]*"/
			)?.[0] ?? '';
		expect(dropdown('end')).toContain('right-0');
		expect(dropdown('start')).not.toContain('right-0');
	});

	it('is a quiet pill in the box: no border, the secondary text colour', () => {
		const css = source('../components/ModelPicker.svelte');
		const at = css.indexOf('.lq-model-pill {');
		const rule = css.slice(at, css.indexOf('}', at));
		expect(rule).toContain('border: 0');
		expect(rule).toContain('color: var(--lq-text-secondary)');
		expect(rule).toContain('height: 34px');
		// The ID can shrink while the tier stays visible.
		expect(css).toMatch(/\.lq-model-id \{[^}]*text-overflow: ellipsis;/);
		expect(rule).toContain('min-width: 0');
		expect(rule).toContain('overflow: hidden');
		expect(css).toMatch(/\.lq-model-pill > \* \{\s*flex: none;/);
		expect(css).toMatch(
			/@media \(max-width: 479px\) \{\s*\.lq-model-pill > \.lq-resolution--button \{\s*display: none;/
		);
		// "Tier 1" as written, not the list's capitals.
		const chipAt = css.indexOf('.lq-model-pill .lq-tier-chip {');
		expect(css.slice(chipAt, css.indexOf('}', chipAt))).toContain('text-transform: none');
	});
});

describe('ChatPanel’s message box', () => {
	const panel = source('../components/ChatPanel.svelte');
	const markupOf = panel.slice(panel.lastIndexOf('</script>'));
	const box = markupOf.slice(markupOf.indexOf('<MessageBox'), markupOf.indexOf('</MessageBox>'));

	it('draws one message box holding the model button, receipts and Attach knowledge base', () => {
		expect(markupOf.match(/<MessageBox\b/g)).toHaveLength(1);
		expect(markupOf.match(/<ModelPicker\b/g)).toHaveLength(1);
		expect(box).toMatch(/<svelte:fragment slot="model">\s*<ModelPicker[^>]*align="end"/);
		for (const id of ['lq-ai-receipts-toggle', 'lq-ai-attach-kb-btn']) {
			expect(box, id).toContain(`data-testid="${id}"`);
		}
		// Enhance is a + menu entry now (F7, committee 13 December 2026), not a button in the box.
		expect(markupOf).not.toContain('data-testid="lq-ai-enhance-btn"');
		// Cmd/Ctrl+E still opens the same review panel.
		expect(panel).toMatch(/e\.key === 'e'\) \{\n\t\t\te\.preventDefault\(\);\n\t\t\texpansionPanel\?\.open\(\);/);
		expect(box).toContain('data-testid="lq-ai-slash-popover-anchor"');
	});

	it('wires + to the file chooser, the skill list, Enhance and the saved prompts', () => {
		expect(panel).toMatch(
			/function handleAdd\(id: AddMenuId\): boolean \{\s*if \(id === 'files'\) composerFileInput\?\.click\(\);\s*else if \(id === 'skills'\) void openSkillList\(\);\s*else if \(id === 'enhance'\) void expansionPanel\?\.open\(\);\s*else void openSavedPrompts\(\);\s*return addMovesFocus\(id\);/
		);
		// Enhance's entry follows the draft, the stream and the §7.1 Refine wording.
		expect(box).toMatch(
			/hasDraft: !!composerText\.trim\(\),\s*streaming: !!streamingMessageId,\s*refine: enhanceIsRefine/
		);
		expect(markupOf).toMatch(/<SkillPicker\s*bind:this=\{skillPicker\}\s*bind:open=\{skillListOpen\}/);
		expect(markupOf).toMatch(/\{#if savedPromptsOpen \|\| savedPromptDraft\}\s*<SavedPromptsPanel\s+hidden=\{!savedPromptsOpen\}/);
		expect(markupOf).toContain('onClose={closeSavedPrompts}');
		// An uploaded file goes through the same path as the sidebar's "+ Files".
		expect(panel).toMatch(/revealRightSidebar\(\);\s*void uploadAttached\(file\);/);
	});

	it('keeps Send’s old rules: what disables it, its title beside New harness, and Stop while streaming', () => {
		expect(box).toContain(
			'sendDisabled={harnessChosen ? sendBlock !== null || proposing : !composerText.trim()}'
		);
		expect(box).toContain('streaming={!!streamingMessageId}');
		expect(box).toContain('onStop={abortStream}');
		expect(box).toContain('runMode={harnessChosen}');
		expect(box).toContain('on:keydown={handleComposerKeydown}');
	});

	it('draws no "Chat options" toggle: a run\u2019s notices sit in the dock\u2019s own flow', () => {
		// P2.1b: "Keep skills on" left for the right sidebar; P2.3: the matter page no longer
		// embeds the chat, so its narrow "Chat options" toggle went with it.
		expect(markupOf).not.toContain('Chat options');
		expect(markupOf).toMatch(
			/<div class="lq-chat-options">\s*<!--[^>]*-->\s*\{#if !harnessChosen && runProfilesError\}\s*<span[^>]*data-testid="lq-ai-run-profiles-error"/
		);
		expect(markupOf).not.toContain('lq-ai-sticky-toggle');
		// The spacing after the notices stays inside the composer.
		expect(panel).toContain('.lq-composer-dock > .lq-chat-options + :global(*) {');
	});

	it('puts focus in what + opens, and back in the box when it closes', () => {
		expect(panel).toMatch(
			/async function openSkillList\(\): Promise<void> \{\s*\(\{ skillListOpen, savedPromptsOpen \} = pickerFlags\('skills'\)\);\s*await tick\(\);\s*skillPicker\?\.focusSearch\(\);/
		);
		expect(panel).toMatch(
			/async function openSavedPrompts\(\): Promise<void> \{\s*\(\{ skillListOpen, savedPromptsOpen \} = pickerFlags\('prompts'\)\);\s*await tick\(\);\s*savedPromptsPanel\?\.focusFirst\(\);/
		);
		expect(panel).toMatch(/function closeSavedPrompts\(\): void \{\s*savedPromptsOpen = false;\s*messageBox\?\.focus\(\);/);
		expect(markupOf).toContain('onClose={() => messageBox?.focus()}');
	});

	it('keeps a half-written saved prompt when the panel closes, and appends an inserted one', () => {
		expect(markupOf).toContain('bind:editing={savedPromptDraft}');
		expect(markupOf).toContain('composerText = appendSavedPrompt(composerText, text);');
	});

	it('closes what + opened when the chat changes', () => {
		expect(panel).toMatch(
			/\$: if \(\(activeChat\?\.id \?\? null\) !== addPanelsChatId\) \{\s*addPanelsChatId = activeChat\?\.id \?\? null;\s*skillListOpen = false;\s*savedPromptsOpen = false;/
		);
	});

	it('hides the tools while an answer streams', () => {
		expect(box).toMatch(/<svelte:fragment slot="tools">\s*\{#if !streamingMessageId\}/);
	});

	it('keeps what + opens in one capped scroll region above the box, which gives way beside New harness', () => {
		expect(markupOf).toMatch(
			/\{#if showSkillPanel \|\| savedPromptsOpen \|\| savedPromptDraft\}[\s\S]*?<div class="lq-composer-extras space-y-2" data-testid="lq-ai-composer-extras"/
		);
		const at = panel.indexOf('\n\t.lq-composer-extras {');
		const rule = panel.slice(at, panel.indexOf('}', at));
		expect(rule).toContain('max-height: min(40vh, 24rem)');
		expect(rule).toContain('overflow-y: auto');
		// The dock never outgrows the column: the region gives way, nothing else does.
		expect(panel).toMatch(/\.lq-composer-dock \{[^}]*display: flex;\s*flex-direction: column;\s*min-height: 0;/);
		expect(panel).toMatch(/\.lq-composer-dock > \.lq-composer-extras \{\s*flex-shrink: 1;/);
		const fit = panel.indexOf('.lq-composer-fit .lq-composer-extras {');
		expect(panel.slice(fit, panel.indexOf('}', fit))).toContain('flex-shrink: 1');
	});

	it('makes the chip open the skill list where the matter has skills', () => {
		expect(box).toContain(
			'onChip={projectAttachedSkills.length > 0 ? () => void openSkillList() : null}'
		);
		expect(box).toContain(
			'chipLabel={matterChipLabel(projectAttachedSkills.length, composerAttachedKbIds.length)}'
		);
	});

	it('shows the matter chip only where the chat’s skills apply', () => {
		expect(box).toMatch(/chip=\{harnessChosen\s*\? null\s*: matterChipText\(projectAttachedSkills\.length, composerAttachedKbIds\.length\)\}/);
	});
});
