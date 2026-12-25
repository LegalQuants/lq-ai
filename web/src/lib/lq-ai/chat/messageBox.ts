/**
 * The message box's decisions (interface redesign P2.1a; C12, C13). Pure: no Svelte, no network.
 *
 * `MessageBox.svelte` draws the one rounded box; the page that holds it (today `ChatPanel`, later
 * Home and the matter page) decides what goes in it with these functions.
 */

/** What the + button can add, or do to the draft. */
export type AddMenuId = 'files' | 'skills' | 'prompts' | 'enhance';

export interface AddMenuEntry {
	id: AddMenuId;
	label: string;
	disabled: boolean;
	/** Why a disabled entry cannot be used, read as its title. */
	reason: string | null;
}

export interface AddMenuInput {
	/** New harness is the chat's model. A run does not use the chat's skills. */
	newHarness: boolean;
	/** A file is being uploaded. */
	uploading: boolean;
	/** The chat holds as many files as it may. */
	attachLimitReached: boolean;
	/** The most files a chat may hold, for the reason given when the limit is reached. */
	fileLimit: number;
	/** The draft holds text. Enhance rewrites the draft, so it needs one. */
	hasDraft: boolean;
	/** An answer is streaming in. Enhance waits for it, as the old button did. */
	streaming: boolean;
	/** The draft is long enough that Enhance tightens it rather than expands it (spec §7.1). */
	refine: boolean;
}

/**
 * The + menu's entries, in order: files, skills, saved prompts, Enhance. Skills and Enhance are
 * left out beside New harness, as the Skills panel and the enhancer were. Uploading or a full
 * chat disables the file entry, as they disable "+ Files" in the chat's right sidebar.
 *
 * Enhance is here, not a button in the box, by the committee's ruling of 13 December 2026
 * (mini-PRD F7): it rewrites the draft and shows the result for review before it is used.
 */
export function addMenuEntries(input: AddMenuInput): AddMenuEntry[] {
	const fileReason = input.uploading
		? 'A file is uploading.'
		: input.attachLimitReached
			? `Limit of ${input.fileLimit} files per chat reached. Detach one to add another.`
			: null;
	const entries: AddMenuEntry[] = [
		{
			id: 'files',
			label: input.uploading ? 'Uploading…' : 'Upload a file',
			disabled: fileReason !== null,
			reason: fileReason
		}
	];
	if (!input.newHarness) {
		entries.push({ id: 'skills', label: 'Add a skill', disabled: false, reason: null });
	}
	entries.push({ id: 'prompts', label: 'Insert a saved prompt', disabled: false, reason: null });
	if (!input.newHarness) {
		const enhanceReason = input.streaming
			? 'Wait for the answer to finish.'
			: !input.hasDraft
				? 'Write a message first, then enhance it.'
				: null;
		entries.push({
			id: 'enhance',
			label: input.refine ? 'Refine prompt' : 'Enhance prompt',
			disabled: enhanceReason !== null,
			reason: enhanceReason
		});
	}
	return entries;
}

/** The + button's accessible name: what its menu holds. */
export function addMenuLabel(newHarness: boolean): string {
	return newHarness
		? 'Add files or a saved prompt'
		: 'Add files, skills or a saved prompt, or enhance your prompt';
}

function count(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}

/**
 * The chip in the box that says what the matter brings to every chat in it (#05, #07): "2 skills
 * from the matter", "1 knowledge base from the matter", "2 skills and 1 knowledge base from the
 * matter". Null when the matter brings nothing, or the chat is in no matter.
 */
export function matterChipText(skills: number, knowledgeBases: number): string | null {
	const parts: string[] = [];
	if (skills > 0) parts.push(count(skills, 'skill', 'skills'));
	if (knowledgeBases > 0) parts.push(count(knowledgeBases, 'knowledge base', 'knowledge bases'));
	if (parts.length === 0) return null;
	return `${parts.join(' and ')} from the matter`;
}

/**
 * The chip's title: the names behind the count, so they can be read without opening anything.
 * Knowledge bases are counted only (the chat holds their ids, not their names).
 */
export function matterChipTitle(skillNames: string[], knowledgeBases: number): string | null {
	const lines: string[] = [];
	if (skillNames.length > 0) lines.push(`Skills: ${skillNames.join(', ')}`);
	if (knowledgeBases > 0) lines.push(count(knowledgeBases, 'knowledge base', 'knowledge bases'));
	return lines.length > 0 ? lines.join('\n') : null;
}

/**
 * The box's placeholder. Beside New harness it names New harness, as before. Otherwise the
 * board's "Reply to LQ.AI…" once there is a conversation to reply to, and "Ask LQ.AI…" before.
 */
export function composerPlaceholder(input: { newHarness: boolean; hasMessages: boolean }): string {
	if (input.newHarness) return 'Ask New harness…';
	return input.hasMessages ? 'Reply to LQ.AI…' : 'Ask LQ.AI…';
}

/**
 * The chip's accessible name when it is a button (it opens the skill list, where the matter's
 * skills are named): the count, then what pressing it does.
 */
export function matterChipLabel(skills: number, knowledgeBases: number): string | null {
	const text = matterChipText(skills, knowledgeBases);
	if (text === null) return null;
	return skills > 0 ? `${text}. Show the matter's skills` : text;
}

/**
 * Whether choosing a + entry moves focus into what it opens (the skill search, the saved
 * prompts), so the closing menu must not put focus back on +. The file chooser does not, and
 * neither does Enhance: its review panel opens below the box without taking focus.
 */
export function addMovesFocus(id: AddMenuId): boolean {
	return id === 'skills' || id === 'prompts';
}

/**
 * A saved prompt inserted into the draft: appended after a blank line, never replacing what is
 * there (as the Saved prompts panel always did); an empty draft takes the prompt as it is.
 */
export function appendSavedPrompt(draft: string, text: string): string {
	return draft.trim() ? `${draft.trimEnd()}\n\n${text}` : text;
}

/**
 * The round send button's accessible name while a request is or is not being sent. A box that
 * does not send (Home's, the matter page's: `sendLabel` "Open in a new chat") says "Opening…"
 * while its chat is created; the chat screen's box says "Sending…".
 */
export function sendButtonLabel(sending: boolean, sendLabel?: string): string {
	if (sending) return sendLabel ? 'Opening…' : 'Sending…';
	return sendLabel ?? 'Send';
}

/**
 * Whether a keydown in a message box asks to send: Enter without Shift, and not while an input
 * method is composing (`isComposing`, or the 229 key code some browsers report instead).
 */
export function isSendKey(e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing' | 'keyCode'>): boolean {
	if (e.key !== 'Enter' || e.shiftKey) return false;
	return !(e.isComposing || e.keyCode === 229);
}

/**
 * The textarea's height as it grows with its text: never below one row's worth (`min`), never
 * above `max` (past it the text scrolls inside the box). All in pixels.
 */
export function fitTextareaHeight(scrollHeight: number, min: number, max: number): number {
	if (!Number.isFinite(scrollHeight)) return min;
	return Math.min(max, Math.max(min, Math.ceil(scrollHeight)));
}

/** The two panels the + menu opens above the box. */
export type ComposerPicker = 'skills' | 'prompts';

/** Which panels are open when `picker` is the open one: never both. */
export function pickerFlags(picker: ComposerPicker | null): {
	skillListOpen: boolean;
	savedPromptsOpen: boolean;
} {
	return { skillListOpen: picker === 'skills', savedPromptsOpen: picker === 'prompts' };
}

/**
 * The panel a keydown in the region above the box closes, or null. Escape only, and not one an
 * input method is composing with or something inside (an open tooltip) has already used.
 */
export function pickerClosedByKey(
	e: Pick<KeyboardEvent, 'key' | 'isComposing' | 'keyCode' | 'defaultPrevented'>,
	open: { skillListOpen: boolean; savedPromptsOpen: boolean }
): ComposerPicker | null {
	if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return null;
	if (open.skillListOpen) return 'skills';
	return open.savedPromptsOpen ? 'prompts' : null;
}
