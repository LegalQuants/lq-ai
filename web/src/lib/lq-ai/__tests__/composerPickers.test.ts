/**
 * One picker above the message box at a time, and Escape closes it. ChatPanel is too large to
 * render here, so the rules are tested as functions and the wiring from its source.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { pickerClosedByKey, pickerFlags } from '../chat/messageBox';

const key = (over: Partial<Parameters<typeof pickerClosedByKey>[0]> = {}) => ({
	key: 'Escape',
	isComposing: false,
	keyCode: 27,
	defaultPrevented: false,
	...over
});

describe('the pickers above the message box', () => {
	it('opens one at a time', () => {
		expect(pickerFlags('skills')).toEqual({ skillListOpen: true, savedPromptsOpen: false });
		expect(pickerFlags('prompts')).toEqual({ skillListOpen: false, savedPromptsOpen: true });
		expect(pickerFlags(null)).toEqual({ skillListOpen: false, savedPromptsOpen: false });
	});

	it('closes the open one on Escape', () => {
		expect(pickerClosedByKey(key(), pickerFlags('skills'))).toBe('skills');
		expect(pickerClosedByKey(key(), pickerFlags('prompts'))).toBe('prompts');
	});

	it('leaves other keys, a composing input method, a used Escape and a closed region alone', () => {
		const open = pickerFlags('skills');
		for (const event of [
			key({ key: 'Enter' }),
			key({ isComposing: true }),
			key({ keyCode: 229 }),
			key({ defaultPrevented: true })
		])
			expect(pickerClosedByKey(event, open)).toBeNull();
		expect(pickerClosedByKey(key(), pickerFlags(null))).toBeNull();
	});

	it('is wired into the chat panel, which gives the caret back to the message box', () => {
		const panel = readFileSync('src/lib/lq-ai/components/ChatPanel.svelte', 'utf8');
		expect(panel).toContain("pickerFlags('skills')");
		expect(panel).toContain("pickerFlags('prompts')");
		expect(panel).toMatch(/pickerFlags\(null\)\);\s*await tick\(\);\s*messageBox\?\.focus\(\);/);
		expect(panel).toContain('on:keydown={onPickerKeydown}');
	});

	it('lets an open tooltip use its Escape without closing the panel around it', () => {
		const tip = readFileSync('src/lib/lq-ai/components/InfoTip.svelte', 'utf8');
		expect(tip).toMatch(/'Escape' && show\) \{[\s\S]{0,120}e\.preventDefault\(\);/);
	});

	// Escape is heard only inside the composer region, so a control that removes or disables
	// itself must hand focus on: otherwise it falls to the body and Escape does nothing.
	it('keeps focus in the skill list after a skill is picked', () => {
		const picker = readFileSync('src/lib/lq-ai/components/SkillPicker.svelte', 'utf8');
		expect(picker).toMatch(
			/function attach\(name: string\): void \{\s*onAttach\(name\);\s*searchInput\?\.focus\(\);/
		);
		expect(picker).toContain('on:click={() => attach(s.name)}');
		expect(picker).not.toContain('on:click={() => onAttach(s.name)}');
	});

	it("moves focus into the new saved prompt form when '+ New' disables itself", () => {
		const prompts = readFileSync('src/lib/lq-ai/components/SavedPromptsPanel.svelte', 'utf8');
		expect(prompts).toMatch(
			/async function openCreate\(\): Promise<void> \{[\s\S]*?await tick\(\);\s*nameInput\?\.focus\(\);/
		);
		expect(prompts).toMatch(
			/bind:this=\{nameInput\}[\s\S]{0,80}data-testid="lq-ai-saved-prompt-name"/
		);
	});
});
