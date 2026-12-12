/**
 * The Saved prompts page's actions as plain async functions (interface
 * redesign P2.6), so each one's behaviour is tested without a DOM: which
 * call it makes with which body, whether the list reloads, whether the form
 * closes, what error it shows and where focus goes. The page only applies
 * what they return (assign the fields, then focus the named element).
 *
 * The calls and bodies are the old panel's (`SavedPromptsPanel.svelte`):
 * `GET /saved-prompts`, `POST` / `PATCH /saved-prompts[/{id}]`,
 * `DELETE /saved-prompts/{id}`, `POST /user-skills`.
 */
import type {
	SavedPrompt,
	SavedPromptCreate,
	SavedPromptUpdate,
	UserSkillCreate
} from '../types';
import { parseTags, promoteBody, promoteErrorMessage, saveInputError } from './savedPromptsList';

/** The api calls the page makes; the page passes the real ones. */
export interface SavedPromptsDeps {
	list: () => Promise<SavedPrompt[]>;
	create: (body: SavedPromptCreate) => Promise<unknown>;
	update: (id: string, body: SavedPromptUpdate) => Promise<unknown>;
	remove: (id: string) => Promise<void>;
	promote: (body: UserSkillCreate) => Promise<{ id: string }>;
}

/** Elements focus moves to after an action (their test ids). */
export const SEARCH_TESTID = 'lq-ai-saved-prompts-search';
export const DELETE_ERROR_TESTID = 'lq-ai-saved-prompts-delete-error';
export const PROMOTE_ERROR_TESTID = 'lq-ai-saved-prompt-promote-error';

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** A (re)load: the new list, or an error and no list (the page keeps the rows it has). */
export interface Reloaded {
	prompts: SavedPrompt[] | null;
	loadError: string | null;
}

export async function loadPrompts(deps: SavedPromptsDeps): Promise<Reloaded> {
	try {
		return { prompts: await deps.list(), loadError: null };
	} catch (e) {
		console.error('lq-ai: saved-prompts list failed', e);
		return { prompts: null, loadError: message(e, 'Failed to load saved prompts') };
	}
}

/** The form's fields; `id` null means a new prompt. */
export interface PromptForm {
	id: string | null;
	name: string;
	prompt_text: string;
	/** Comma-separated, as typed. */
	tagsInput: string;
}

export interface Saved {
	saveError: string | null;
	/** Whether the form closes (only after a save that went through). */
	close: boolean;
	reload: Reloaded | null;
}

/** Create or update, then reload the list; the form closes only on success. */
export async function savePrompt(deps: SavedPromptsDeps, form: PromptForm): Promise<Saved> {
	const name = form.name.trim();
	const prompt_text = form.prompt_text;
	const invalid = saveInputError(name, prompt_text);
	if (invalid) return { saveError: invalid, close: false, reload: null };
	const tags = parseTags(form.tagsInput);
	try {
		if (form.id === null) {
			await deps.create({ name, prompt_text, tags });
		} else {
			await deps.update(form.id, { name, prompt_text, tags });
		}
	} catch (e) {
		console.error('lq-ai: saved-prompt save failed', e);
		return { saveError: message(e, 'Failed to save prompt'), close: false, reload: null };
	}
	return { saveError: null, close: true, reload: await loadPrompts(deps) };
}

export interface Deleted {
	deleteError: string | null;
	reload: Reloaded | null;
	/** Where focus goes: the search box (the row is gone) or the error. */
	focus: string;
}

/** Delete (already confirmed in the row menu), then reload the list. */
export async function deletePrompt(deps: SavedPromptsDeps, prompt: SavedPrompt): Promise<Deleted> {
	try {
		await deps.remove(prompt.id);
	} catch (e) {
		console.error('lq-ai: saved-prompt delete failed', e);
		return {
			deleteError: message(e, 'Failed to delete prompt'),
			reload: null,
			focus: DELETE_ERROR_TESTID
		};
	}
	return { deleteError: null, reload: await loadPrompts(deps), focus: SEARCH_TESTID };
}

export interface Promoted {
	promoteError: string | null;
	/** The new skill's editor, after a promote that went through. */
	goto: string | null;
	/** The error, after one that did not (the menu has closed). */
	focus: string | null;
}

/** Create a user-scope skill from the prompt and open it in the skill editor. */
export async function promotePrompt(
	deps: SavedPromptsDeps,
	prompt: SavedPrompt
): Promise<Promoted> {
	const body = promoteBody(prompt);
	try {
		const created = await deps.promote(body);
		return { promoteError: null, goto: `/lq-ai/skills/${created.id}/edit?created=1`, focus: null };
	} catch (e) {
		console.error('lq-ai: promote-to-skill failed', e);
		return {
			promoteError: promoteErrorMessage(e, body.slug),
			goto: null,
			focus: PROMOTE_ERROR_TESTID
		};
	}
}

/** The prompt a row's button names (by its `data-prompt-id`), or null. */
export function promptById(prompts: SavedPrompt[], id: string | undefined): SavedPrompt | null {
	return prompts.find((p) => p.id === id) ?? null;
}

/**
 * One `role="alert"` at a time: the first error shown (load, then delete, then
 * promote) is the alert; any other shown with it is a polite status.
 */
export function alertRoles(
	errors: (string | null)[]
): ('alert' | 'status' | null)[] {
	let alerted = false;
	return errors.map((error) => {
		if (!error) return null;
		if (alerted) return 'status';
		alerted = true;
		return 'alert';
	});
}
