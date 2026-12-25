/**
 * Home's tools (board #03, C23): the board's five, in its order and wording, then the two main
 * has that the board leaves out, kept so nothing becomes unreachable: Enhance Prompt (kept by the
 * committee on 13 December 2026, F7) and Autonomous (no board). Every destination is main's. The ids are main's test ids
 * (`lq-nav-{id}`).
 */
export type HomeToolId =
	| 'apply-skill'
	| 'playbooks'
	| 'tabular'
	| 'skill-creator'
	| 'knowledge'
	| 'enhance'
	| 'autonomous';

export interface HomeTool {
	id: HomeToolId;
	title: string;
	description: string;
	href: string;
}

/**
 * Autonomous is off by default. A user who has not turned it on goes to the Settings opt-in, so
 * the toggle is reachable without hunting for it; one who has goes straight to the layer.
 */
export function homeTools(autonomousEnabled: boolean): HomeTool[] {
	return [
		{
			id: 'apply-skill',
			title: 'Apply a skill',
			description: 'Run a saved skill on a document or message.',
			href: '/lq-ai/skills'
		},
		{
			id: 'playbooks',
			title: 'Run a playbook',
			description: 'Review a contract against your standard positions, with citations.',
			href: '/lq-ai/playbooks'
		},
		{
			id: 'tabular',
			title: 'Tabular review',
			description: 'Ask the same questions of many documents; every cell cites its source.',
			href: '/lq-ai/tabular'
		},
		{
			id: 'skill-creator',
			title: 'Create a skill',
			description: 'Build a reusable skill from a prompt or a template.',
			href: '/lq-ai/skills/new'
		},
		{
			id: 'knowledge',
			title: 'Add knowledge',
			description: 'Ground answers in your own documents with a knowledge base.',
			href: '/lq-ai/knowledge'
		},
		{
			id: 'enhance',
			title: 'Enhance Prompt',
			description: 'Rewrite and strengthen your prompt before sending.',
			href: '/lq-ai/chats'
		},
		{
			id: 'autonomous',
			title: autonomousEnabled ? 'Autonomous' : 'Turn on Autonomous',
			description: autonomousEnabled
				? 'Run a skill or playbook on a schedule or when documents arrive.'
				: 'Let LQ.AI run a skill or playbook on a schedule or when documents arrive. Off by default.',
			href: autonomousEnabled ? '/lq-ai/autonomous' : '/lq-ai/settings/autonomous'
		}
	];
}
