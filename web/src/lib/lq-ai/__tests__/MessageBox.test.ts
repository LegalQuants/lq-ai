/**
 * The message box (interface redesign P2.1a; C12, C13; boards #05, #03, #07, #08).
 *
 * Like the other web tests this runs without a DOM: the decisions are pure functions in
 * `chat/messageBox.ts`, and the box itself renders on the server. The + menu's open state,
 * its keyboard and its focus are bits-ui's DropdownMenu (as LqRowMenu's are); its contents
 * render only when open, so they are checked through `addMenuEntries`, not the markup.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import MessageBox from '../components/MessageBox.svelte';
import {
	addMenuEntries,
	addMenuLabel,
	addMovesFocus,
	appendSavedPrompt,
	composerPlaceholder,
	fitTextareaHeight,
	matterChipLabel,
	matterChipText,
	matterChipTitle,
	sendButtonLabel
} from '../chat/messageBox';

const here = dirname(fileURLToPath(import.meta.url));
const source = (rel: string) => readFileSync(resolve(here, rel), 'utf8');

const markup = (props: Record<string, unknown> = {}) =>
	render(MessageBox as never, { props } as never).body;

const tag = (html: string, testid: string) =>
	html.match(new RegExp(`<[a-z]+[^>]*data-testid="${testid}"[^>]*>`))?.[0] ?? null;

const base = {
	newHarness: false,
	uploading: false,
	attachLimitReached: false,
	fileLimit: 16,
	hasDraft: true,
	streaming: false,
	refine: false
};

describe('the + menu', () => {
	it('offers files, skills, saved prompts and Enhance, in that order', () => {
		const entries = addMenuEntries(base);
		expect(entries.map((e) => e.id)).toEqual(['files', 'skills', 'prompts', 'enhance']);
		expect(entries.map((e) => e.label)).toEqual([
			'Upload a file',
			'Add a skill',
			'Insert a saved prompt',
			'Enhance prompt'
		]);
		expect(entries.every((e) => !e.disabled && e.reason === null)).toBe(true);
	});

	it('leaves skills and Enhance out beside New harness, as the Skills panel and enhancer were', () => {
		expect(addMenuEntries({ ...base, newHarness: true }).map((e) => e.id)).toEqual([
			'files',
			'prompts'
		]);
	});

	it('words Enhance as Refine for a long draft (spec §7.1)', () => {
		const enhance = addMenuEntries({ ...base, refine: true }).at(-1);
		expect(enhance?.id).toBe('enhance');
		expect(enhance?.label).toBe('Refine prompt');
	});

	it('disables Enhance on an empty draft and while an answer streams, and says why', () => {
		expect(addMenuEntries({ ...base, hasDraft: false }).at(-1)).toEqual({
			id: 'enhance',
			label: 'Enhance prompt',
			disabled: true,
			reason: 'Write a message first, then enhance it.'
		});
		expect(addMenuEntries({ ...base, streaming: true }).at(-1)).toEqual({
			id: 'enhance',
			label: 'Enhance prompt',
			disabled: true,
			reason: 'Wait for the answer to finish.'
		});
		// The other entries stay usable.
		expect(
			addMenuEntries({ ...base, hasDraft: false, streaming: true })
				.slice(0, -1)
				.every((e) => !e.disabled)
		).toBe(true);
	});

	it('disables the file entry while a file uploads, and says so', () => {
		const files = addMenuEntries({ ...base, uploading: true })[0];
		expect(files).toEqual({
			id: 'files',
			label: 'Uploading…',
			disabled: true,
			reason: 'A file is uploading.'
		});
	});

	it('disables the file entry when the chat holds as many files as it may, with the limit', () => {
		const files = addMenuEntries({ ...base, attachLimitReached: true, fileLimit: 16 })[0];
		expect(files.disabled).toBe(true);
		expect(files.label).toBe('Upload a file');
		expect(files.reason).toBe('Limit of 16 files per chat reached. Detach one to add another.');
		// The other entries stay usable.
		expect(addMenuEntries({ ...base, attachLimitReached: true }).slice(1).every((e) => !e.disabled)).toBe(
			true
		);
	});

	it('moves focus into the skill list and the saved prompts, not the file chooser or Enhance', () => {
		expect(addMovesFocus('skills')).toBe(true);
		expect(addMovesFocus('prompts')).toBe(true);
		expect(addMovesFocus('files')).toBe(false);
		// Enhance's review panel opens below the box without taking focus, so + gets it back.
		expect(addMovesFocus('enhance')).toBe(false);
	});

	it('names the button by what its menu holds', () => {
		expect(addMenuLabel(false)).toBe('Add files, skills or a saved prompt, or enhance your prompt');
		expect(addMenuLabel(true)).toBe('Add files or a saved prompt');
	});
});

describe('the matter chip', () => {
	it('words the boards’ three cases', () => {
		expect(matterChipText(2, 0)).toBe('2 skills from the matter');
		expect(matterChipText(1, 0)).toBe('1 skill from the matter');
		expect(matterChipText(2, 1)).toBe('2 skills and 1 knowledge base from the matter');
	});

	it('counts knowledge bases alone, and says nothing when the matter brings nothing', () => {
		expect(matterChipText(0, 1)).toBe('1 knowledge base from the matter');
		expect(matterChipText(0, 3)).toBe('3 knowledge bases from the matter');
		expect(matterChipText(0, 0)).toBeNull();
	});

	it('names the chip button by its count and what it does, only where there are skills to show', () => {
		expect(matterChipLabel(2, 1)).toBe(
			"2 skills and 1 knowledge base from the matter. Show the matter's skills"
		);
		expect(matterChipLabel(0, 1)).toBe('1 knowledge base from the matter');
		expect(matterChipLabel(0, 0)).toBeNull();
	});

	it('appends a saved prompt to the draft, and never replaces it', () => {
		expect(appendSavedPrompt('', 'List the risks.')).toBe('List the risks.');
		expect(appendSavedPrompt('  \n', 'List the risks.')).toBe('List the risks.');
		expect(appendSavedPrompt('Read the MSA.\n', 'List the risks.')).toBe(
			'Read the MSA.\n\nList the risks.'
		);
	});

	it('names the skills behind the count in its title', () => {
		expect(matterChipTitle(['nda-review', 'msa-review'], 1)).toBe(
			'Skills: nda-review, msa-review\n1 knowledge base'
		);
		expect(matterChipTitle([], 0)).toBeNull();
	});
});

describe('the words in the box', () => {
	it('asks before a conversation, replies in one, and names New harness beside it', () => {
		expect(composerPlaceholder({ newHarness: false, hasMessages: false })).toBe('Ask LQ.AI…');
		expect(composerPlaceholder({ newHarness: false, hasMessages: true })).toBe('Reply to LQ.AI…');
		expect(composerPlaceholder({ newHarness: true, hasMessages: true })).toBe('Ask New harness…');
		expect(composerPlaceholder({ newHarness: true, hasMessages: false })).toBe('Ask New harness…');
	});

	it('says Sending while a request is sent, and Send otherwise', () => {
		expect(sendButtonLabel(false)).toBe('Send');
		expect(sendButtonLabel(true)).toBe('Sending…');
	});
});

describe('the box’s height', () => {
	it('grows with the text between one row and the cap', () => {
		expect(fitTextareaHeight(10, 24, 240)).toBe(24);
		expect(fitTextareaHeight(96.4, 24, 240)).toBe(97);
		expect(fitTextareaHeight(900, 24, 240)).toBe(240);
		expect(fitTextareaHeight(Number.NaN, 48, 240)).toBe(48);
	});
});

describe('MessageBox, rendered', () => {
	it('draws one box with the input, the + button and the round send arrow', () => {
		const html = markup({ placeholder: 'Reply to LQ.AI…', addEntries: addMenuEntries(base) });
		expect(html).toContain('data-testid="lq-ai-message-box"');
		const input = tag(html, 'lq-ai-composer-input');
		expect(input).toMatch(/^<textarea/);
		expect(input).toContain('aria-label="Message"');
		expect(input).toContain('placeholder="Reply to LQ.AI…"');
		expect(input).toContain('rows="1"');
		const add = tag(html, 'lq-ai-composer-add');
		expect(add).toContain('aria-label="Add files, skills or a saved prompt"');
		expect(add).toContain('aria-haspopup="menu"');
		const send = tag(html, 'lq-ai-send-btn');
		expect(send).toContain('aria-label="Send"');
		expect(send).not.toContain('disabled');
		expect(html).not.toContain('data-testid="lq-ai-abort-btn"');
		// The send arrow is a Tabler icon, not text.
		expect(html).toMatch(/data-testid="lq-ai-send-btn"[^>]*>(\s|<!--[^>]*-->)*<svg/);
		expect(tag(html, 'lq-ai-send-btn')).not.toContain('aria-busy');
	});

	it('hides the + button when the page offers nothing to add', () => {
		expect(markup()).not.toContain('data-testid="lq-ai-composer-add"');
	});

	it('swaps Send for a round Stop while an answer streams', () => {
		const html = markup({ streaming: true });
		expect(html).not.toContain('data-testid="lq-ai-send-btn"');
		expect(tag(html, 'lq-ai-abort-btn')).toContain('aria-label="Stop"');
	});

	it('carries the page’s send state: disabled, sending, title and run mode', () => {
		const send = tag(
			markup({ sendDisabled: true, sending: true, sendTitle: 'Makes one model call.', runMode: true }),
			'lq-ai-send-btn'
		)!;
		expect(send).toContain('disabled');
		expect(send).toContain('aria-label="Sending…"');
		expect(send).toContain('title="Makes one model call."');
		expect(send).toContain('data-run-mode="true"');
		expect(tag(markup(), 'lq-ai-send-btn')).not.toContain('data-run-mode');
	});

	it('shows the chip with its title only when the page gives one, its text in a block that can be cut short', () => {
		const html = markup({ chip: '2 skills from the matter', chipTitle: 'Skills: a, b' });
		expect(tag(html, 'lq-ai-composer-chip')).toMatch(/^<span class="lq-message-box-chip[^"]*" title="Skills: a, b"/);
		expect(html).toMatch(
			/data-testid="lq-ai-composer-chip"><span class="lq-message-box-chip-text[^"]*">2 skills from the matter<\/span><\/span>/
		);
		expect(markup()).not.toContain('lq-ai-composer-chip');
	});

	it('makes the chip a button, named with its count, when the page gives it something to do', () => {
		const chip = tag(
			markup({
				chip: '2 skills from the matter',
				chipLabel: "2 skills from the matter. Show the matter's skills",
				onChip: () => undefined
			}),
			'lq-ai-composer-chip'
		)!;
		expect(chip).toMatch(/^<button type="button"/);
		expect(chip).toContain('aria-label="2 skills from the matter. Show the matter\'s skills"');
	});

	it('shows a busy Send while a request is sent', () => {
		const html = markup({ sending: true });
		expect(tag(html, 'lq-ai-send-btn')).toContain('aria-busy="true"');
		expect(html).toContain('lq-message-box-spinner');
	});

	it('names why a + entry cannot be used in view (the menu renders only when open, so checked in source)', () => {
		const src = source('../components/MessageBox.svelte');
		expect(src).toMatch(
			/\{#if entry\.reason\}[\s\S]*?<span class="lq-message-box-menu-detail">\{entry\.reason\}<\/span>/
		);
	});

	it('Stop stops and Send sends', () => {
		const src = source('../components/MessageBox.svelte');
		expect(src).toMatch(/on:click=\{onStop\}\s*data-testid="lq-ai-abort-btn"/);
		expect(src).toMatch(/on:click=\{onSend\}\s*data-testid="lq-ai-send-btn"/);
	});

	it('keeps focus where the page put it when an entry moves it, and refits when the box narrows', () => {
		const src = source('../components/MessageBox.svelte');
		expect(src).toContain('focusHandedOff = onAdd(id) === true;');
		expect(src).toMatch(/function onCloseAutoFocus\(e: Event\): void \{\s*if \(!focusHandedOff\) return;\s*focusHandedOff = false;\s*e\.preventDefault\(\);/);
		expect(src).toContain('resizeObserver.observe(textarea);');
	});

	it('groups the model slot with Send and Stop in the same action container', () => {
		const src = source('../components/MessageBox.svelte');
		const actions = src.match(/<div class="lq-message-box-act">([\s\S]*?)<\/div>/)?.[1] ?? '';
		expect(actions).toContain('<slot name="model"');
		expect(actions).toContain('data-testid="lq-ai-send-btn"');
		expect(actions).toContain('data-testid="lq-ai-abort-btn"');
	});

	it('opens the slash popover above the box itself, not inside its padding', () => {
		const src = source('../components/MessageBox.svelte');
		const markup = src.slice(src.lastIndexOf('</script>'));
		expect(markup.indexOf('lq-message-box-popover')).toBeLessThan(
			markup.indexOf('lq-message-box-input-wrap')
		);
	});

	it('starts Home’s box two rows tall', () => {
		const input = tag(markup({ minRows: 2 }), 'lq-ai-composer-input')!;
		expect(input).toContain('rows="2"');
		expect(input).toContain('min-height: 48px');
	});
});

describe('MessageBox, its styles (ADR 0045)', () => {
	const css = source('../components/MessageBox.svelte');
	const rule = (selector: string) => {
		const at = css.indexOf(`${selector} {`);
		return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
	};

	it('is a raised box with the message-box radius and the shadow ink, which dark makes transparent', () => {
		const box = rule('.lq-message-box');
		expect(box).toContain('background: var(--lq-raised)');
		expect(box).toContain('border-radius: var(--lq-radius-composer)');
		expect(box).toMatch(/box-shadow:[^;]*var\(--lq-shadow-ink\)/);
		// Nothing clips it: the model list and the slash popover open out of the box.
		expect(box).not.toMatch(/^\s*overflow[-a-z]*:/m);
	});

	it('sets its text at 16 px', () => {
		expect(rule('.lq-message-box-input')).toContain('font-size: 16px');
	});

	it('draws the chip on the muted surface, not the canvas alias', () => {
		expect(rule('.lq-message-box-chip')).toContain('background: var(--lq-surface-muted)');
	});
});
