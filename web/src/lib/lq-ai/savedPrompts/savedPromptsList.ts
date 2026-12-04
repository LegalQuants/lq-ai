/**
 * The Saved prompts list under Customise (interface-redesign P2.6; board #21;
 * C29, C45, C48): pure helpers, so vitest covers them without a DOM.
 *
 * The page makes the calls the old panel made, with the same bodies:
 * `GET /saved-prompts`, `POST` / `PATCH /saved-prompts[/{id}]` from the form,
 * `DELETE /saved-prompts/{id}`, and `POST /user-skills` for "Promote to skill".
 *
 * `parseTags`, `slugify`, `escapeYamlString`, the promote body and the
 * SKILL.md draft are the same as in `components/SavedPromptsPanel.svelte`,
 * which the chat still uses. They are copied, not shared, while the chat's
 * panel is being changed on another branch (P2.3); once both have landed the
 * panel should import them from here. `savedPromptsList.test.ts` pins the
 * outputs so the two cannot drift silently.
 */
import { LQAIApiError } from '../api/client';
import type { SavedPrompt, UserSkillCreate } from '../types';

/** "a, b , ,c" → ["a", "b", "c"]. */
export function parseTags(raw: string): string[] {
	return raw
		.split(',')
		.map((t) => t.trim())
		.filter((t) => t.length > 0);
}

export function slugify(value: string): string {
	const base = value
		.toLowerCase()
		.replace(/[^a-z0-9\s-]/g, '')
		.trim()
		.replace(/\s+/g, '-')
		.replace(/-+/g, '-');
	return base || 'saved-prompt';
}

/** Conservative double-quote escaping for the small frontmatter values generated here. */
export function escapeYamlString(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** What the form says when Name or Prompt is empty; null when it may be saved. */
export function saveInputError(name: string, promptText: string): string | null {
	if (!name.trim() || !promptText) return 'Name and prompt text are required.';
	return null;
}

/**
 * The row menu's Promote and Export entries say where their result goes (the
 * old buttons' hover titles did; a keyboard or screen-reader user never got
 * those): the entry's name is what everyone hears.
 */
export const PROMOTE_LABEL = 'Promote to skill (opens it in Skills to edit)';
export const PROMOTE_BUSY_LABEL = 'Promoting…';
export const EXPORT_LABEL = 'Export as SKILL.md draft (downloads a file)';

/** The confirmation question for Delete, in the old dialog's words. */
export function deleteConfirmTitle(prompt: Pick<SavedPrompt, 'name'>): string {
	return `Delete saved prompt "${prompt.name}"? This cannot be undone.`;
}

/** The body of `POST /user-skills` for "Promote to skill". */
export function promoteBody(prompt: SavedPrompt): UserSkillCreate {
	return {
		slug: slugify(prompt.name),
		display_name: prompt.name,
		description: `Promoted from saved prompt "${prompt.name}".`,
		body: prompt.prompt_text,
		version: '0.1.0',
		tags: prompt.tags
	};
}

/** What a failed promote says: a slug the caller already uses gets its own advice. */
export function promoteErrorMessage(error: unknown, slug: string): string {
	if (error instanceof LQAIApiError && error.status === 409) {
		return `You already have a user-scope skill at slug "${slug}". Open Skills to edit it, or rename this prompt first.`;
	}
	return error instanceof Error ? error.message : 'Failed to promote prompt to skill.';
}

/** The SKILL.md draft "Export" downloads: its file name and its text. */
export function skillMdDraft(prompt: SavedPrompt): { filename: string; content: string } {
	const slug = slugify(prompt.name);
	const safeName = escapeYamlString(prompt.name);
	const description = `Promoted from saved prompt "${prompt.name}".`;
	const tagsLine =
		prompt.tags.length > 0
			? `tags: [${prompt.tags.map((t) => `"${escapeYamlString(t)}"`).join(', ')}]\n`
			: '';
	const yaml = [
		'---',
		`name: ${slug}`,
		`title: "${safeName}"`,
		`description: "${escapeYamlString(description)}"`,
		'version: 0.1.0',
		tagsLine ? tagsLine.trimEnd() : '',
		'lq_ai:',
		'  minimum_inference_tier: 2',
		'---',
		''
	]
		.filter((l) => l !== '')
		.join('\n');
	const body = [
		`# ${prompt.name}`,
		'',
		'> Drafted from a saved prompt. Review the frontmatter (name, ' +
			'description, tier) and submit via PR per CONTRIBUTING.md, or ' +
			'drop the file into your local ``skills/`` directory.',
		'',
		prompt.prompt_text,
		''
	].join('\n');
	return { filename: `${slug}.SKILL.md`, content: yaml + '\n' + body };
}

/** Lower-case, accent-folded text for matching a search. */
function fold(value: string): string {
	return value
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase();
}

/**
 * The prompts whose name, tags or text contain every word of `query` (case-
 * and accent-insensitive). An empty query keeps them all, in the server's order
 * (most recently updated first).
 */
export function filterSavedPrompts(prompts: SavedPrompt[], query: string): SavedPrompt[] {
	const words = fold(query).split(/\s+/).filter(Boolean);
	if (words.length === 0) return prompts;
	return prompts.filter((p) => {
		const haystack = fold(`${p.name} ${p.tags.join(' ')} ${p.prompt_text}`);
		return words.every((w) => haystack.includes(w));
	});
}
