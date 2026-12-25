/**
 * A skill's page (interface-redesign P2.4b; board #10; C47): pure helpers.
 *
 * The board draws two tabs, Instructions (the SKILL.md as a document) and
 * Versions, with Try it and Fork as my own in a ⋯ menu at the end of the
 * tab row. Main also has "View source" (frontmatter, file paths, Copy raw,
 * script files): C47 cuts it, but nothing else shows those, so it stays as a
 * third tab until that is ruled. Try it is reached from the menu and shows
 * as a tab while it is open. Old `?tab=use` links land on Instructions.
 */
import type { Skill } from '../types';
import type { PageHeaderAction } from '../rightSidebar';

/** What the skill wizard hands its page so the page header can draw its actions. */
export interface SkillWizardActions {
	saveable: boolean;
	saving: boolean;
	save: () => void | Promise<void>;
	discard: () => void;
}

/**
 * The new-skill page's header actions (#11, C48): "Cancel" (the wizard's
 * Discard, with its confirm) and "Create skill" (its Save, disabled until
 * the form can be saved). They keep the wizard's test ids.
 */
export function wizardHeaderActions(a: SkillWizardActions): PageHeaderAction[] {
	return [
		{ label: 'Cancel', onSelect: a.discard, testId: 'lq-ai-wizard-discard' },
		{
			label: a.saving ? 'Saving…' : 'Create skill',
			variant: 'primary',
			disabled: !a.saveable,
			onSelect: () => void a.save(),
			testId: 'lq-ai-wizard-save'
		}
	];
}

export type SkillTab = 'instructions' | 'versions' | 'source' | 'try';

/** `?tab=` to a tab; unknown, absent and the old "use" land on Instructions. */
export function skillTabFromParam(param: string | null): SkillTab {
	if (param === 'versions' || param === 'source' || param === 'try') return param;
	return 'instructions';
}

/** The tabs drawn, in order: Try it only while it is the open tab. */
export function skillTabs(active: SkillTab): { id: SkillTab; label: string }[] {
	const tabs: { id: SkillTab; label: string }[] = [
		{ id: 'instructions', label: 'Instructions' },
		{ id: 'versions', label: 'Versions' },
		{ id: 'source', label: 'View source' }
	];
	if (active === 'try') tabs.push({ id: 'try', label: 'Try it' });
	return tabs;
}

/**
 * Where choosing a tab goes. `?tab=` changes so the tab can be linked to,
 * and the history entry is replaced so one Back leaves the skill. keepFocus
 * leaves focus on the tab button.
 */
export function skillTabNavigation(
	url: URL,
	tab: SkillTab
): { href: string; options: { keepFocus: true; replaceState: true } } {
	const next = new URL(url);
	next.searchParams.set('tab', tab);
	return { href: next.pathname + next.search, options: { keepFocus: true, replaceState: true } };
}

/** "nda-review · v1.0.1 · built-in" (#10). */
export function skillPageSubtitle(skill: Pick<Skill, 'name' | 'version' | 'scope'>): string {
	const scope = skill.scope === 'builtin' ? 'built-in' : skill.scope === 'team' ? 'team' : 'personal';
	const version = skill.version ? ` · v${skill.version}` : '';
	return `${skill.name}${version} · ${scope}`;
}

/**
 * "LegalQuants · tags: contracts, nda · jurisdiction: US-default" (#10):
 * each part only when the skill declares it; empty when it declares none.
 */
export function skillAttribution(
	skill: Pick<Skill, 'author' | 'tags' | 'jurisdiction'>
): string {
	const parts: string[] = [];
	if (skill.author) parts.push(skill.author);
	if (skill.tags && skill.tags.length > 0) parts.push(`tags: ${skill.tags.join(', ')}`);
	if (skill.jurisdiction) parts.push(`jurisdiction: ${skill.jurisdiction}`);
	return parts.join(' · ');
}
