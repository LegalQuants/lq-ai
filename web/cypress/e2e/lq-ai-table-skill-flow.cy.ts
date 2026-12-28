/// <reference types="cypress" />

/**
 * DE-297 + DE-298 browser wiring regression, not live-backend UAT.
 * Stateful HTTP fixtures echo the submitted authoring payload into subsequent
 * detail/edit/execution responses. No database, worker, or model is exercised.
 * Unknown API calls fail closed instead of reaching a running local backend.
 */
import { stringify } from 'yaml';
import { rejectUnexpectedApiRequests } from '../support/mocked-api';
import type { UserSkill, TabularColumnSpec } from '../../src/lib/lq-ai/types';

const user = {
	id: 'u1',
	email: 'admin@lq.ai',
	display_name: 'Admin',
	is_admin: true,
	role: 'admin',
	mfa_enabled: false,
	must_change_password: false,
	created_at: '2026-01-01T00:00:00Z'
};
const columns: TabularColumnSpec[] = [
	{
		name: 'Term',
		query: 'What is the term?',
		ensemble_verification: false,
		minimum_inference_tier: 2
	},
	{
		name: 'Governing law',
		query: 'Which law governs?',
		ensemble_verification: true,
		minimum_inference_tier: 4
	}
];
const builtin = (name: string, title: string) => ({
	name,
	title,
	scope: 'builtin',
	version: '1.0.0',
	description: 'Table extraction fixture',
	output_format: 'table',
	content_md: 'Extract the requested columns.',
	content_yaml: stringify({
		name,
		lq_ai: {
			output_format: 'table',
			columns,
			ensemble_verification: true,
			minimum_inference_tier: 3
		}
	})
});
const builtins = [
	builtin('alpha-table', 'Alpha Table'),
	builtin('zulu-table', 'Zulu Table'),
	{ ...builtin('prose-skill', 'Prose Skill'), output_format: 'prose' }
];
const byTestId = (id: string) => cy.get(`[data-testid="${id}"]`);

function visit(path: string) {
	cy.visit(path, {
		onBeforeLoad(win) {
			win.localStorage.setItem(
				'lq_ai_auth',
				JSON.stringify({
					access_token: 'fake-table-flow-token',
					refresh_token: null,
					expires_at: Date.now() + 3600000,
					user
				})
			);
		}
	});
}

function runTable(slug: string, names: string[], preselected = false) {
	byTestId('lq-tabwiz-kb-select').select('kb1');
	byTestId('lq-tabwiz-file-checkbox').check();
	byTestId('lq-tabwiz-next').click();
	if (preselected) byTestId('lq-tabwiz-skill-select').should('have.value', slug);
	else byTestId('lq-tabwiz-skill-select').select(slug);
	byTestId('lq-tabwiz-view-columns').should('have.attr', 'target', '_blank');
	byTestId('lq-tabwiz-view-columns').should('have.attr', 'rel', 'noopener');
	byTestId('lq-tabwiz-view-columns').should('have.attr', 'href', `/lq-ai/skills/${slug}`);
	byTestId('lq-tabwiz-next').click();
	cy.wait('@preview').its('request.body').should('include', { skill_name: slug });
	byTestId('lq-tabwiz-preview-cells').should('contain.text', '2');
	byTestId('lq-tabwiz-next').click();
	byTestId('lq-tabwiz-next').click();
	cy.wait('@execute').then(({ request }) => {
		expect(request.body.skill_name).to.equal(slug);
		expect(request.body.document_ids).to.deep.equal(['doc1']);
	});
	byTestId('lq-tabres-status').should('contain.text', 'Completed');
	byTestId('lq-tabgrid-header').should(($headers) => {
		expect([...$headers].map((el) => el.textContent?.trim())).to.deep.equal(names);
	});
	byTestId('lq-tabgrid-row').should('have.length', 1).and('contain.text', 'fixture-value');
}

describe('Table skill authoring and built-in discovery (mocked HTTP)', () => {
	beforeEach(() => {
		const rows: UserSkill[] = [];
		let execution: Record<string, unknown>;
		let executionCount = 0;
		rejectUnexpectedApiRequests();
		cy.intercept('GET', '**/api/config', {
			name: 'Open WebUI',
			default_locale: 'en-US',
			features: { enable_websocket: false }
		});
		cy.intercept('GET', '**/api/version', { version: 'test' });
		cy.intercept('GET', '**/api/v1/users/me', user);
		cy.intercept('GET', '**/api/v1/users/me/preferences', {});
		cy.intercept('GET', '**/api/v1/admin/bootstrap-status', {
			default_password_active: false,
			logs_hint: ''
		});
		for (const path of ['projects', 'teams', 'saved-prompts'])
			cy.intercept('GET', `**/api/v1/${path}*`, []);
		cy.intercept('GET', '**/api/v1/chats*', { items: [], next_cursor: null });
		cy.intercept('GET', '**/api/v1/user-skills*', (req) => req.reply(rows));
		cy.intercept('GET', '**/api/v1/user-skills/*', (req) => {
			const row = rows.find((r) => r.id === req.url.split('/').pop());
			req.reply(row ? { body: row } : { statusCode: 404, body: { detail: 'Unknown ID' } });
		});
		cy.intercept('POST', '**/api/v1/user-skills', (req) => {
			const row = {
				id: `skill-${rows.length + 1}`,
				owner_user_id: 'u1',
				owner_team_id: null,
				tags: [],
				slash_alias: null,
				forked_from: null,
				archived_at: null,
				created_at: '2026-11-01T00:00:00Z',
				updated_at: '2026-11-01T00:00:00Z',
				...req.body
			};
			rows.push(row);
			req.reply({ statusCode: 201, body: row });
		}).as('create');
		cy.intercept('PATCH', '**/api/v1/user-skills/*', (req) => {
			const index = rows.findIndex((r) => r.id === req.url.split('/').pop());
			expect(index, 'PATCH uses persistent ID').to.be.gte(0);
			rows[index] = { ...rows[index], ...req.body };
			req.reply(rows[index]);
		}).as('update');
		cy.intercept('DELETE', '**/api/v1/user-skills/*', (req) => {
			const index = rows.findIndex((r) => r.id === req.url.split('/').pop());
			expect(index, 'DELETE uses persistent ID').to.be.gte(0);
			rows.splice(index, 1);
			req.reply({ statusCode: 204 });
		}).as('archive');
		const summary = (row: UserSkill) => ({
			id: row.id,
			name: row.slug,
			title: row.display_name,
			scope: row.scope,
			version: row.version,
			description: row.description,
			output_format: row.frontmatter_extra.output_format
		});
		cy.intercept('GET', '**/api/v1/skills*', (req) => {
			if (req.query.recent_only === 'true') {
				req.reply([builtins[1]]);
			} else if (req.query.scope === 'builtin') {
				req.reply(builtins);
			} else {
				req.reply([...builtins.filter((b) => !rows.some((r) => r.slug === b.name)), ...rows.map(summary)]);
			}
		});
		cy.intercept('GET', '**/api/v1/skills/*', (req) => {
			const slug = req.url.split('/').pop();
			const row = rows.find((r) => r.slug === slug);
			req.reply(
				row
					? {
							...summary(row),
							content_md: row.body,
							content_yaml: stringify({ id: row.id, name: row.slug, lq_ai: row.frontmatter_extra })
						}
					: builtins.find((b) => b.name === slug)
			);
		});
		cy.intercept('GET', '**/api/v1/knowledge-bases', [{ id: 'kb1', name: 'Fixture documents' }]);
		cy.intercept('GET', '**/api/v1/knowledge-bases/kb1/files', [
			{
				id: 'file1',
				document_id: 'doc1',
				filename: 'contract.pdf',
				ingest_status: 'ok',
				ingestion_status: 'ready'
			}
		]);
		cy.intercept('POST', '**/api/v1/tabular/preview-cost', {
			cells_count: 2,
			estimated_tokens: 100,
			estimated_cost_usd: '0.01',
			per_tier_breakdown: {}
		}).as('preview');
		cy.intercept('POST', '**/api/v1/tabular/execute', (req) => {
			const row = rows.find((r) => r.slug === req.body.skill_name);
			expect(row, 'execution resolves the saved skill').not.to.equal(undefined);
			const savedColumns = row!.frontmatter_extra.columns as TabularColumnSpec[];
			execution = {
				id: `execution-${++executionCount}`,
				user_id: 'u1',
				parent_execution_id: null,
				skill_name: row!.slug,
				status: 'completed',
				document_ids: ['doc1'],
				columns: savedColumns,
				cost_estimate_usd: '0.01',
				cost_actual_usd: '0.01',
				error_text: null,
				created_at: '2026-11-01T00:00:00Z',
				started_at: '2026-11-01T00:00:00Z',
				completed_at: '2026-11-01T00:00:01Z',
				bulk_ops: [],
				results: {
					rows: [
						{
							document_id: 'doc1',
							document_name: 'contract.pdf',
							cells: Object.fromEntries(
								savedColumns.map((c) => [
									c.name,
									{
										value: 'fixture-value',
										confidence: 'high',
										citations: [],
										tier_used: 2,
										cost_usd: '0.005',
										error: null
									}
								])
							)
						}
					]
				}
			};
			req.reply({ statusCode: 202, body: execution });
		}).as('execute');
		cy.intercept('GET', '**/api/v1/tabular/executions/*', (req) => req.reply(execution));
	});

	it('creates, displays, runs, edits and reloads column flags/order, then runs the saved revision', () => {
		visit('/lq-ai/skills/new');
		byTestId('lq-ai-wizard-display-name').type('My Table');
		byTestId('lq-ai-wizard-description').type('Contract extraction');
		byTestId('lq-ai-wizard-mode-table').check();
		columns.forEach((col, index) => {
			if (index) byTestId('lq-ai-column-add').click();
			byTestId('lq-ai-column-name').eq(index).type(col.name);
			byTestId('lq-ai-column-query').eq(index).type(col.query);
			byTestId('lq-ai-column-ensemble').eq(index).select(String(col.ensemble_verification));
			byTestId('lq-ai-column-tier').eq(index).select(String(col.minimum_inference_tier));
		});
		// New specs must not silently overwrite same-named grid cells.
		byTestId('lq-ai-column-name').eq(1).clear().type('Term').blur();
		byTestId('lq-ai-wizard-save').should('be.disabled');
		byTestId('lq-ai-column-name-error').should('be.visible');
		cy.get('@create.all').should('have.length', 0);
		byTestId('lq-ai-column-name').eq(1).clear().type('Governing law').blur();
		byTestId('lq-ai-column-name-error').should('not.exist');
		byTestId('lq-ai-wizard-save').should('not.be.disabled').click();
		cy.wait('@create')
			.its('request.body.frontmatter_extra')
			.should('deep.equal', { output_format: 'table', columns });
		cy.location('pathname').should('eq', '/lq-ai/skills/my-table');
		byTestId('lq-ai-skill-column')
			.should('have.length', 2)
			.first()
			.should('contain.text', 'Term')
			.and('contain.text', 'ensemble: off');
		byTestId('lq-ai-skill-use-in-tabular').click();
		runTable('my-table', ['Term', 'Governing law'], true);
		visit('/lq-ai/skills/my-table');
		cy.contains('a', /^Edit$/)
			.should('have.attr', 'href', '/lq-ai/skills/skill-1/edit')
			.click();
		byTestId('lq-ai-user-skill-edit-mode-table').should('be.checked');
		byTestId('lq-ai-column-ensemble').first().should('have.value', 'false');
		byTestId('lq-ai-column-tier').eq(1).should('have.value', '4');
		byTestId('lq-ai-column-up').eq(1).click();
		byTestId('lq-ai-column-ensemble').first().select('false');
		byTestId('lq-ai-column-tier').first().select('5');
		byTestId('lq-ai-user-skill-edit-save-btn').click();
		const revised = [
			{ ...columns[1], ensemble_verification: false, minimum_inference_tier: 5 },
			columns[0]
		];
		cy.wait('@update').its('request.body.frontmatter_extra.columns').should('deep.equal', revised);
		cy.reload();
		byTestId('lq-ai-column-name').first().should('have.value', 'Governing law');
		byTestId('lq-ai-column-ensemble').first().should('have.value', 'false');
		byTestId('lq-ai-column-tier').first().should('have.value', '5');
		visit('/lq-ai/tabular/execution-1');
		byTestId('lq-tabres-rerun').click();
		runTable('my-table', ['Governing law', 'Term']);
		cy.location('pathname').should('eq', '/lq-ai/tabular/execution-2');
	});

	it('deep-links format/sort, changes ordering and forks a built-in with its table flags intact', () => {
		// P2.4b: the format and sort chips are filter dropdowns (#09); the
		// ?format= / ?sort= deep links are unchanged.
		const pick = (filter: string, option: string) => {
			byTestId(filter).click();
			cy.contains('[role="option"]', option).click();
		};
		visit('/lq-ai/skills?format=table&sort=recent');
		byTestId('lq-ai-skills-filter-format').should('have.attr', 'aria-label', 'Format: Tabular');
		byTestId('lq-ai-builtin-skill-link').first().should('contain.text', 'Zulu Table');
		pick('lq-ai-skills-filter-format', 'Prose');
		byTestId('lq-ai-builtin-table-skill')
			.should('have.length', 1)
			.and('contain.text', 'Prose Skill');
		cy.location('search').should('contain', 'format=prose');
		pick('lq-ai-skills-filter-format', 'Tabular');
		byTestId('lq-ai-builtin-table-skill').should('have.length', 2);
		pick('lq-ai-skills-sort', 'A–Z');
		cy.location('search').should('contain', 'sort=name').and('contain', 'format=table');
		cy.reload();
		// Selecting a skill shows it on the right; Fork as my own is in its ⋯ menu (C44).
		byTestId('lq-ai-builtin-skill-link').first().should('contain.text', 'Alpha Table').click();
		byTestId('lq-ai-skill-details-menu').click();
		cy.contains('[role="menuitem"]', 'Fork as my own').click();
		byTestId('lq-ai-wizard-mode-table').should('be.checked');
		byTestId('lq-ai-column-name').first().should('have.value', 'Term');
		byTestId('lq-ai-column-ensemble').first().should('have.value', 'false');
		byTestId('lq-ai-column-tier').eq(1).should('have.value', '4');
		byTestId('lq-ai-wizard-description').clear().type('Edited fork draft');
		byTestId('lq-ai-wizard-save-draft').click();
		cy.location('search').should('contain', 'draft=');
		cy.reload();
		byTestId('lq-ai-wizard-description').should('have.value', 'Edited fork draft');
		byTestId('lq-ai-wizard-mode-table').should('be.checked');
		byTestId('lq-ai-wizard-save').click();
		cy.wait('@create').then(({ request }) => {
			expect(request.body.forked_from).to.equal('alpha-table');
			expect(request.body.frontmatter_extra).to.deep.equal({
				output_format: 'table',
				columns,
				ensemble_verification: true,
				minimum_inference_tier: 3
			});
		});
		cy.location('pathname').should('eq', '/lq-ai/skills/alpha-table-fork');
		byTestId('lq-ai-skill-column').should('have.length', 2);
	});
	it('renders a legacy source with repeated column labels without crashing the detail page', () => {
		cy.intercept('GET', '**/api/v1/skills/alpha-table', {
			...builtins[0],
			content_yaml: stringify({
				lq_ai: { output_format: 'table', columns: [columns[0], { ...columns[1], name: 'Term' }] }
			})
		});
		visit('/lq-ai/skills/alpha-table');
		byTestId('lq-ai-skill-column').should('have.length', 2);
		byTestId('lq-ai-skill-column').eq(1).should('contain.text', 'Which law governs?');
		byTestId('lq-ai-skill-use-in-tabular').should('be.visible');
	});

	it('restores a fork draft with no columns without reseeding them', () => {
		visit('/lq-ai/skills/new?fork=alpha-table');
		byTestId('lq-ai-column-row').should('have.length', 2);
		byTestId('lq-ai-column-remove').first().click();
		byTestId('lq-ai-column-remove').first().click();
		byTestId('lq-ai-wizard-save-draft').click();
		cy.reload();
		byTestId('lq-ai-wizard-mode-table').should('be.checked');
		byTestId('lq-ai-column-row').should('not.exist');
		byTestId('lq-ai-column-list-error').scrollIntoView();
		byTestId('lq-ai-column-list-error')
			.should('be.visible')
			.and('contain.text', 'at least one column');
		byTestId('lq-ai-wizard-save').should('be.disabled');
	});
	it('resolves team actions by ID and disarms Archive when selection changes', () => {
		const team = { ...builtins[0], scope: 'team', id: 'winner' };
		const rows = ['winner', 'other'].map((id) => ({
			...team, id, slug: team.name, display_name: 'Team ' + id, owner_team_id: id
		}));
		cy.intercept('GET', '**/api/v1/user-skills*', rows);
		cy.intercept('GET', '**/api/v1/skills*', (req) => {
			req.reply(req.query.scope || req.query.recent_only ? [] : [{ name: team.name, scope: 'team' }]);
		});
		cy.intercept('GET', '**/api/v1/skills/' + team.name, team);
		visit('/lq-ai/skills');
		byTestId('lq-ai-user-skill-link').contains('Team winner').click();
		byTestId('lq-ai-skill-details-try').should('be.visible');
		byTestId('lq-ai-skill-details-menu').click();
		cy.contains('[role="menuitem"]', 'Fork as my own').should('be.visible');
		cy.contains('[role="menuitem"]', 'Archive').click();
		cy.get('[data-lq-confirm]').should('be.visible');
		// Dismiss the modal menu before choosing a different row.
		cy.get('[data-lq-confirm]').type('{esc}');
		cy.get('[data-lq-confirm]').should('not.exist');
		byTestId('lq-ai-user-skill-link').contains('Team other').click();
		cy.contains('Another team version is active').should('be.visible');
		cy.get('[data-lq-confirm]').should('not.exist');
		byTestId('lq-ai-skill-details-try').should('not.exist');
		byTestId('lq-ai-skill-details-link').should('not.exist');
		byTestId('lq-ai-skill-details-menu').click();
		cy.contains('[role="menuitem"]', 'Edit').should('be.visible');
		cy.contains('[role="menuitem"]', 'Archive').should('be.visible');
		// The overridden row forks by its own ID, not by the shared slug.
		// Wrapped in `body`: a skill has a `body` field of its own, and Cypress would otherwise
		// take the whole object for a response and send only that field.
		cy.intercept('GET', '**/api/v1/user-skills/other', {
			body: {
				...rows[1],
				description: 'Other team version',
				body: 'Other team instructions.',
				tags: [],
				// A table source, so the wizard does not start a try-out sandbox.
				frontmatter_extra: {
					output_format: 'table',
					columns: [{ name: 'Other term', query: 'What does the other team ask?' }]
				}
			}
		});
		cy.contains('[role="menuitem"]', 'Fork as my own').click();
		cy.location('search').should('contain', 'fork_id=other');
		byTestId('lq-ai-column-name').should('have.value', 'Other term');
		byTestId('lq-ai-wizard-description').should('have.value', 'Other team version');
	});

	it('labels a shadow, opens its personal version, and restores the built-in after archive', () => {
		visit('/lq-ai/skills/new?fork=alpha-table');
		byTestId('lq-ai-wizard-slug').clear().type('alpha-table');
		byTestId('lq-ai-wizard-display-name').clear().type('Personal Alpha');
		byTestId('lq-ai-wizard-save').click();
		cy.wait('@create');
		cy.location('pathname').should('eq', '/lq-ai/skills/alpha-table');
		visit('/lq-ai/skills');
		// P2.4b: both sides of the shadow are marked in the list; the notice
		// shows with the overridden built-in in the right sidebar (#09).
		byTestId('lq-ai-builtin-overridden-chip').should('have.length', 1);
		byTestId('lq-ai-user-skill-shadow-chip').should('have.length', 1);
		byTestId('lq-ai-builtin-skill-link').contains('Alpha Table').click();
		byTestId('lq-ai-builtin-shadow-notice')
			.should('have.length', 1)
			.and('contain.text', 'Your personal version overrides this built-in.');
		byTestId('lq-ai-builtin-shadow-notice').contains('a', 'Open active version').click();
		cy.contains('h1', 'Personal Alpha').should('be.visible');
		cy.contains('a', /^Edit$/).should('have.attr', 'href', '/lq-ai/skills/skill-1/edit');
		visit('/lq-ai/skills');
		byTestId('lq-ai-builtin-overridden-chip').should('exist');
		// Archive moved from an inline button with the browser's confirm into
		// the selected skill's ⋯ menu, which confirms in place (C29). A pointer
		// confirm within 400 ms of arming is ignored (LqRowMenu), so wait it out.
		byTestId('lq-ai-user-skill-link').contains('Personal Alpha').click();
		byTestId('lq-ai-skill-details-menu').click();
		cy.contains('[role="menuitem"]', 'Archive').click();
		cy.contains('[role="group"]', 'Archive "Personal Alpha"?').should('be.visible');
		cy.wait(450);
		cy.get('[data-lq-confirm]').click();
		cy.wait('@archive').its('response.statusCode').should('eq', 204);
		// No navigation/reload: the catalog must refresh merged precedence itself.
		byTestId('lq-ai-user-skill-row').should('not.exist');
		byTestId('lq-ai-builtin-overridden-chip').should('not.exist');
		byTestId('lq-ai-builtin-skill-link').contains('Alpha Table').click();
		byTestId('lq-ai-skill-details-link').click();
		cy.contains('h1', 'Alpha Table').should('be.visible');
		cy.contains('a', /^Edit$/).should('not.exist');
	});
});
