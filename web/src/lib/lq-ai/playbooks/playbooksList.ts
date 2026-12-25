/**
 * The Playbooks list under Customise (interface-redesign P2.6; board #15;
 * C45, C48): pure helpers, so vitest covers them without a DOM.
 *
 * The page makes the call it made before, `GET /playbooks` (every playbook the
 * caller can see: built-ins and their own; admins see all), and searches the
 * loaded list on the client. Nothing here changes who may run what: "Apply"
 * opens the same execute dialog for every row, as before.
 */
import type { Playbook } from '../types';

/** Lower-case, accent-folded text for matching a search. */
function fold(value: string): string {
	return value
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase();
}

/**
 * The playbooks whose name, contract type or description contain every word
 * of `query` (case- and accent-insensitive). An empty query keeps them all.
 */
export function filterPlaybooks(playbooks: Playbook[], query: string): Playbook[] {
	const words = fold(query).split(/\s+/).filter(Boolean);
	if (words.length === 0) return playbooks;
	return playbooks.filter((p) => {
		const haystack = fold(`${p.name} ${p.contract_type} ${p.description ?? ''}`);
		return words.every((w) => haystack.includes(w));
	});
}

/**
 * Whose playbook this is, for the note beside its contract type (board #15
 * draws "nda · yours"): "yours" when the caller created it, "built-in" for a
 * shipped one (`created_by` null), and nothing for another person's (an admin
 * sees those too). `userId` null (not known yet) says nothing about authors.
 */
export function playbookOwnerNote(
	playbook: Pick<Playbook, 'created_by'>,
	userId: string | null
): 'yours' | 'built-in' | null {
	if (playbook.created_by === null) return 'built-in';
	if (userId !== null && playbook.created_by === userId) return 'yours';
	return null;
}

/** Prefix a version string with "v"; empty input passes through. */
export function formatVersion(version: string): string {
	if (!version) return '';
	return `v${version}`;
}

/**
 * The line under a playbook's name on a phone, where its Contract type and
 * Version columns fold away: "nda · yours · v1.0.0".
 */
export function playbookMetaLine(
	playbook: Pick<Playbook, 'contract_type' | 'version'>,
	owner: 'yours' | 'built-in' | null
): string {
	return [playbook.contract_type, owner, formatVersion(playbook.version)]
		.filter((part) => part)
		.join(' · ');
}

/**
 * What Apply does, said once on the list page (the old subtitle, shortened):
 * a user should know a run reviews a document and drafts redlines before
 * pressing it.
 */
export const APPLY_EXPLAINED =
	'Apply reviews one contract against a playbook’s positions: each position is compared with the contract, and a redline is drafted where it deviates. You choose the document before it runs.';

/** The playbook an Apply button names (by its `data-playbook-id`), or null. */
export function playbookById(playbooks: Playbook[], id: string | undefined): Playbook | null {
	return playbooks.find((p) => p.id === id) ?? null;
}

/** The Apply button's accessible name: which playbook it applies. */
export function applyLabel(playbook: Pick<Playbook, 'name'>): string {
	return `Apply ${playbook.name}`;
}
