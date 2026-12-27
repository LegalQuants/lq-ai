/**
 * "Fork as my own" from one exact `user_skills` row: the new-skill wizard's
 * seed for `?fork_id=<row id>`. `?fork=<slug>` resolves user > team >
 * built-in, so it cannot reach a team skill that another version overrides.
 *
 * The slug is left to the page, which picks one that is free.
 */
import type { UserSkill } from '../types';
import { tableDefaultsFromRaw, type TableSkillDefaults } from './builtinsBrowser';
import {
	columnsFromRaw,
	modeFromExtra,
	type EditableColumn,
	type SkillOutputMode
} from './tableColumns';

export interface UserSkillForkSeed {
	displayName: string;
	description: string;
	body: string;
	tags: string[];
	slashAlias: null;
	version: string;
	scope: 'user';
	forkedFrom: string;
	/** Table-mode sources only, as for a fork by slug. */
	outputMode?: SkillOutputMode;
	columns?: EditableColumn[];
	tableDefaults?: TableSkillDefaults;
}

export function forkSeedFromUserSkill(row: UserSkill): UserSkillForkSeed {
	const seed: UserSkillForkSeed = {
		displayName: `${row.display_name} (fork)`,
		description: row.description,
		body: row.body,
		tags: row.tags,
		slashAlias: null,
		version: '1.0.0',
		scope: 'user',
		forkedFrom: row.slug
	};
	const extra = row.frontmatter_extra;
	const columns = modeFromExtra(extra) === 'table' ? columnsFromRaw(extra['columns']) : null;
	if (columns && columns.length > 0) {
		seed.outputMode = 'table';
		seed.columns = columns;
		seed.tableDefaults = tableDefaultsFromRaw(extra);
	}
	return seed;
}
