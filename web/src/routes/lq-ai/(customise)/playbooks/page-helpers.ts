/**
 * Pure helpers for the `/lq-ai/playbooks` list page, extracted to a sibling
 * `.ts` file so vitest can exercise them without the svelte transformer
 * (matching the pattern in the M3-A4 plan, Task 5).
 */
import type { Playbook } from '$lib/lq-ai/types';

/**
 * Returns a new array sorted case-insensitively by playbook name, numbers in
 * names by value ("NDA 2" before "NDA 10").
 */
export function sortPlaybooksByName(playbooks: Playbook[]): Playbook[] {
	return [...playbooks].sort((a, b) =>
		a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
	);
}

/** Prefix a version string with "v" (now shared with the list's table). */
export { formatVersion } from '$lib/lq-ai/playbooks/playbooksList';
