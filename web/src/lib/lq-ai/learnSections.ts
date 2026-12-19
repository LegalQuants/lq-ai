/**
 * The sections of each Learn article, in page order (interface-redesign
 * Stage 2, P2.9). Each article renders its section headings from this list
 * and its "On this page" contents list links to the same ids
 * (`$lib/lq-ai/onThisPage`), so a heading and its contents entry cannot
 * disagree. The keys are the suffixes of the sections' existing test ids.
 */
import type { ArticleSectionSpec } from './onThisPage';

export const USE_SECTIONS = [
	{ key: 'send', title: '1. Send a message' },
	{ key: 'skill-invoke', title: '2. Use a built-in skill' },
	{ key: 'capture', title: '3. Capture a chat reply as a skill' },
	{ key: 'fork', title: '4. Fork a built-in skill' },
	{ key: 'wizard', title: '5. Author a skill from scratch' },
	{ key: 'kb', title: '6. Attach a knowledge base to a chat' },
	{ key: 'saved-prompts', title: '7. Use a saved prompt' },
	{ key: 'receipts', title: '8. Read receipts' },
	{ key: 'tier', title: '9. Privileged matter and admin override' },
	{ key: 'gdpr', title: '10. Export your data or delete your account' },
	{ key: 'citations', title: '11. Read verified citations' },
	{ key: 'playbooks', title: '12. Run a playbook against a document' },
	{ key: 'tabular', title: '13. Compare many documents in a grid' },
	{ key: 'word-addin', title: '14. Word add-in (scaffold only)' },
	{ key: 'intake-bridges', title: '15. Intake bridges: Slack and Teams (admin)' }
] as const satisfies readonly ArticleSectionSpec[];

export const HOW_SECTIONS = [
	{ key: 'architecture', title: '1. The big picture: system architecture' },
	{ key: 'lifecycle', title: '2. A request, end to end: lifecycle of a chat send' },
	{ key: 'tier', title: '3. The tier system: when the Gateway says no' },
	{ key: 'skill-composition', title: '4. What the model actually sees: skill composition' },
	{ key: 'citation-engine', title: '5. Verifying what the model said: Citation Engine cascade' },
	{ key: 'anonymization', title: '6. Confidentiality: Anonymization Layer pre/post' },
	{ key: 'data-residency', title: '7. Where your data lives: data residency' },
	{ key: 'playbook-cascade', title: '8. Reviewing a contract: the playbook execution cascade' },
	{ key: 'tabular-review', title: '9. Comparing many contracts: the Tabular Review grid' },
	{ key: 'word-addin-flow', title: '10. Into the editor: the Word add-in install and auth flow' },
	{ key: 'otel-eval', title: '11. Seeing it all at once: the observability trace' },
	{ key: 'autonomous-flow', title: '12. Autonomy you can audit: the Autonomous flow' },
	{
		key: 'autonomous-primitives',
		title: '13. The four autonomous primitives: watches, schedules, memory, precedent'
	},
	{
		key: 'kb-hybrid-retrieval',
		title: '14. Finding the right chunks: knowledge-base hybrid retrieval'
	},
	{
		key: 'projects-org-tiers',
		title: "15. The matter's context: projects, org profile, and tier floors"
	},
	{ key: 'intake-bridges', title: '16. Getting work in: the Slack/Teams intake bridges' },
	{ key: 'governed-tool-flow', title: '17. Case-law & connectors: the governed tool boundary' },
	{
		key: 'authority-sources',
		title: '18. Where authority comes from: the content-source registry'
	},
	{ key: 'citation-ledger', title: '19. The record of what was read: the Citation Ledger' },
	{ key: 'fiduciary-gate', title: "20. Derive, don't assert: the fiduciary-grade gate" },
	{ key: 'treatment-layer', title: '21. Is it still good law? the derived treatment layer' },
	{
		key: 'matter-session-flow',
		title: '22. Putting it together: a governed agentic matter session'
	}
] as const satisfies readonly ArticleSectionSpec[];

export const BUILD_SECTIONS = [
	{ key: 'path', title: 'The contribution path' },
	{ key: 'skill', title: 'Want to contribute a skill? Start here.' },
	{ key: 'mini-prds', title: 'Curated mini-PRDs (shortest-path contributions)' },
	{ key: 'dev-viz', title: 'Before you open a PR: what must pass, and how to trace it' },
	{ key: 'agentic-flow', title: 'Anatomy of an aligned agentic flow (M4)' },
	{ key: 'roadmap', title: 'The roadmap' },
	{ key: 'github', title: 'GitHub' }
] as const satisfies readonly ArticleSectionSpec[];

export const COMPARE_SECTIONS = [
	{ key: 'truths', title: 'The three fundamental truths' },
	{ key: 'matrix', title: 'Highlight matrix' }
] as const satisfies readonly ArticleSectionSpec[];
