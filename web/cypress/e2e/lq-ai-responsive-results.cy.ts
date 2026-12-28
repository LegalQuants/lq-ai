/// <reference types="cypress" />
import { rejectUnexpectedApiRequests } from '../support/mocked-api';

const user = {
	id: 'reviewer',
	display_name: 'Reviewer',
	role: 'admin',
	is_admin: true,
	must_change_password: false
};
const position = {
	position_id: 'notice',
	issue: 'Notice period',
	severity_if_missing: 'high',
	verdict: 'deviates',
	confidence: 0.9,
	cited_chunk_ids: [],
	matched_text: 'Thirty days of written notice.',
	justification: 'Compare the notice period.'
};

const longMatter = {
	id: 'harbour',
	name: 'North Harbour disclosure timetable ' + 'and supporting documents '.repeat(5).trim(),
	owner_id: user.id,
	updated_at: '2026-01-12T08:00:00Z',
	archived_at: null,
	attached_file_ids: [],
	attached_skill_names: []
};

const personalSkill = {
	id: 'notice-review',
	slug: 'commercial-contract-notice-period-review',
	display_name: 'Commercial contract notice period review',
	scope: 'user',
	description: 'Check the notice period before renewal.',
	version: '1.0.0',
	updated_at: '2026-01-12T08:00:00Z'
};

function visit(path: string, width: number, setup?: () => void) {
	rejectUnexpectedApiRequests();
	cy.intercept('GET', '**/api/config', {
		body: { name: 'LQ.AI', features: { enable_websocket: false } }
	});
	cy.intercept('GET', '**/api/version', { body: { version: 'test' } });
	cy.intercept('GET', '**/api/v1/users/me', { body: user });
	cy.intercept('GET', '**/api/v1/users/me/preferences', { body: { autonomous_enabled: false } });
	cy.intercept('GET', '**/api/v1/projects*', { body: path === '/lq-ai' ? [longMatter] : [] });
	if (path === '/lq-ai') {
		cy.intercept('GET', '**/api/v1/projects/harbour', { body: longMatter });
		for (const endpoint of ['skills', 'user-skills', 'teams', 'saved-prompts']) {
			cy.intercept('GET', '**/api/v1/' + endpoint + '*', { body: [] });
		}
		cy.intercept('GET', '**/api/v1/models*', { body: { data: [] } });
		cy.intercept('GET', '**/api/v1/admin/usage*', { body: { rows: [], total_request_count: 0 } });
	}
	if (path === '/lq-ai/skills') {
		const builtin = { name: 'nda-review', title: 'NDA review', scope: 'builtin' };
		const personal = { name: personalSkill.slug, title: personalSkill.display_name, scope: 'user' };
		cy.intercept('GET', '**/api/v1/skills*', (req) => {
			if (req.query.scope === 'builtin') req.reply([builtin]);
			else if (req.query.recent_only) req.reply([]);
			else req.reply([personal, builtin]);
		});
		cy.intercept('GET', '**/api/v1/teams*', []);
		cy.intercept('GET', '**/api/v1/user-skills*', [personalSkill]);
		cy.intercept('GET', '**/api/v1/skills/' + personalSkill.slug, {
			...personalSkill,
			name: personalSkill.slug,
			title: personalSkill.display_name,
			content_md: 'Review the notice period.',
			content_yaml: 'name: ' + personalSkill.slug
		});
		cy.intercept('GET', '**/api/v1/skills/' + personalSkill.slug + '/inputs', {
			required: [], optional: []
		});
	}
	cy.intercept('GET', '**/api/v1/chats*', { body: { items: [], next_cursor: null } });
	cy.intercept('GET', '**/api/v1/knowledge-bases*', { body: [] });
	cy.intercept('GET', '**/api/v1/playbooks/review', {
		body: { id: 'review', name: 'Contract review', positions: [] }
	});
	cy.intercept('GET', '**/api/v1/playbook-executions/complete', {
		body: {
			id: 'complete',
			playbook_id: 'review',
			status: 'completed',
			created_at: '2026-01-12T08:00:00Z',
			results: {
				positions: [
					position,
					{
						...position,
						position_id: 'renew',
						issue: 'Renewal and termination notice',
						verdict: 'matches_fallback'
					}
				],
				summary: { matches_standard: 0, matches_fallback: 1, deviates: 1, missing: 0 }
			}
		}
	});
	setup?.();
	cy.viewport(width, width === 390 ? 844 : width === 768 ? 1024 : 900);
	cy.visit(path, {
		onBeforeLoad(win) {
			win.localStorage.setItem('lq-ai.shell', 'sidebar');
			win.localStorage.setItem(
				'lq_ai_auth',
				JSON.stringify({ user, access_token: 'fixture', expires_at: Date.now() + 3600000 })
			);
		}
	});
}

// Measure the painted label itself. A label's box also includes its select.
function textRects(el: Element) {
	const node = Array.from(el.childNodes).find(
		(n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()
	);
	expect(node, el.textContent).to.exist;
	const range = el.ownerDocument.createRange();
	range.selectNodeContents(node!);
	return Array.from(range.getClientRects()).filter((r) => r.width && r.height);
}
function checkPageWidth() {
	cy.get('html, #lq-main').each(($el) =>
		expect($el[0].scrollWidth).to.be.at.most($el[0].clientWidth + 1)
	);
}

describe('Saved prompt actions under Customise', () => {
	const endpoint = '**/api/v1/saved-prompts';
	const rows = ['a', 'b'].map((id) => ({
		id, user_id: user.id, name: 'Prompt ' + id, prompt_text: 'Draft ' + id, tags: [],
		created_at: longMatter.updated_at, updated_at: longMatter.updated_at
	}));
	const menu = (id: string) => cy.get('[data-prompt-menu="' + id + '"]').click();
	const action = (label: string) => cy.contains('[role="menuitem"]', label);
	const newButton = '[data-testid="lq-ai-saved-prompts-new"]';
	const saveButton = '[data-testid="lq-ai-saved-prompt-save"]';

	function holdResponse() {
		let release!: () => void;
		const pending = new Promise<void>((resolve) => { release = resolve; });
		return { pending, release };
	}

	function confirmDelete(id: string) {
		menu(id);
		action('Delete').click();
		cy.wait(450); // Shared confirmation pointer guard.
		cy.get('[data-lq-confirm]').click();
	}

	beforeEach(() => {
		visit('/lq-ai/saved-prompts', 1440, () => {
			cy.intercept('GET', endpoint, { body: rows });
			cy.intercept('GET', '**/api/v1/playbooks*', []);
		});
		cy.get('[data-prompt-menu]').should('have.length', 2);
	});

	it('carries the owner’s prompt into a new chat without sending it', () => {
		const chat = { id: 'review', title: 'Notice review', project_id: null, archived_at: null };
		cy.intercept('POST', '**/api/v1/chats', { statusCode: 201, body: chat }).as('createChat');
		cy.intercept('GET', '**/api/v1/chats*', { body: { items: [chat], next_cursor: null } });
		cy.intercept('GET', '**/api/v1/chats/review', { body: chat });
		cy.intercept('GET', '**/api/v1/chats/review/ledger*', { body: { chat_id: chat.id, entries: [], gates: [] } });
		cy.intercept('GET', '**/api/v1/chats/review/messages*', { body: { items: [], next_cursor: null } });
		cy.intercept('GET', '**/api/v1/chats/review/run-profiles*', {
			body: { chat_id: chat.id, project_id: null, profiles: [], active_run: null }
		});
		cy.intercept('GET', '**/api/v1/models*', { body: { data: [] } });
		for (const key of ['skills', 'skills/autocomplete', 'user-skills', 'teams']) {
			cy.intercept('GET', '**/api/v1/' + key + '*', []);
		}
		cy.get('[data-testid="lq-ai-saved-prompt-insert-a"]').click();
		cy.wait('@createChat').its('request.body.project_id').should('be.null');
		cy.location('search').should('eq', '?id=review');
		cy.get('[data-testid="lq-ai-composer-input"]').should('have.value', rows[0].prompt_text).and('be.focused');
	});

	it('serializes deletions through refresh and keeps a deleted row out after a failed reload', () => {
		const refresh = holdResponse();
		cy.intercept('DELETE', endpoint + '/*', { statusCode: 204 });
		cy.intercept('GET', endpoint, async (req) => {
			await refresh.pending;
			req.reply([rows[1]]);
		}).as('reload');
		confirmDelete('a');
		cy.get('[data-prompt-id="a"]').should('not.exist');
		menu('b');
		action('Delete').should('have.attr', 'data-disabled');
		cy.get('body').type('{esc}');
		cy.get(newButton).should('be.disabled').then(() => refresh.release());
		cy.wait('@reload');
		cy.get(newButton).should('be.enabled');
		cy.intercept('GET', endpoint, { statusCode: 503, body: { detail: 'Unavailable' } });
		confirmDelete('b');
		cy.get('[data-testid="lq-ai-saved-prompts-error"]').should('be.visible');
		cy.get('[data-prompt-id]').should('not.exist');
	});

	for (const statusCode of [200, 409]) {
		it('protects the draft while saving and recovers after HTTP ' + statusCode, () => {
			const save = holdResponse();
			cy.intercept('PATCH', endpoint + '/a', async (req) => {
				await save.pending;
				req.reply({ statusCode, body: statusCode === 200 ? rows[0] : { detail: 'Conflict' } });
			}).as('update');
			menu('a');
			action('Edit').click();
			cy.get(saveButton).click();
			cy.get(newButton).should('be.disabled');
			cy.get('[data-testid="lq-ai-saved-prompt-editor"] input, [data-testid="lq-ai-saved-prompt-editor"] textarea')
				.should('have.length', 3).each(($field) => expect($field).to.be.disabled);
			cy.get(saveButton).should('have.attr', 'aria-disabled', 'true').then(() => save.release());
			cy.wait('@update');
			if (statusCode === 200) cy.get('[data-prompt-menu="a"]').should('be.visible');
			else cy.get('[data-testid="lq-ai-saved-prompt-text"]').should('be.enabled').and('have.value', 'Draft a');
		});
	}

	it('announces a failed delete and invalid form with only one alert', () => {
		cy.intercept('DELETE', endpoint + '/a', { statusCode: 409, body: { detail: 'Conflict' } });
		confirmDelete('a');
		cy.get('[data-testid="lq-ai-saved-prompts-delete-error"]').should('be.visible');
		cy.get(newButton).click();
		cy.get(saveButton).click();
		cy.get('[data-testid="lq-ai-saved-prompt-save-error"]').should('have.attr', 'role', 'status');
		cy.get('[data-testid="lq-ai-saved-prompts-page"] [role="alert"]').should('have.length', 1);
	});

	it('locks other promotions and leaves the next page alone after navigation', () => {
		const promote = holdResponse();
		cy.intercept('POST', '**/api/v1/user-skills', async (req) => {
			await promote.pending;
			req.reply({ id: 'promoted' });
		}).as('promote');
		menu('a');
		action('Promote to skill').click();
		menu('b');
		action('Promote to skill').should('have.attr', 'data-disabled');
		cy.get('body').type('{esc}');
		cy.get('[data-customise-tab="playbooks"]').click();
		cy.location('pathname').should('eq', '/lq-ai/playbooks').then(() => promote.release());
		cy.wait('@promote');
		cy.get('[data-testid="lq-ai-saved-prompts-page"]').should('not.exist');
		cy.location('pathname').should('eq', '/lq-ai/playbooks');
	});
});

describe('Knowledge under Customise', () => {
	const base = {
		id: 'contracts', name: 'Contracts', archived_at: null, file_count: 2, chunk_count: 8,
		hybrid_alpha: 0.5, updated_at: '2026-01-01T00:00:00Z'
	};
	const endpoint = '**/api/v1/knowledge-bases/contracts';
	const path = '/lq-ai/knowledge/contracts';

	function openBase(files: object[] = []) {
		visit(path, 1440, () => {
			cy.intercept('GET', endpoint, { body: base });
			cy.intercept('GET', endpoint + '/files', { body: files });
		});
		cy.contains('h1', 'Contracts').should('be.visible');
	}

	it('confirms archive and neutral unarchive and updates both title and pill', () => {
		openBase();
		cy.intercept('PATCH', endpoint, (req) => {
			req.reply({ ...base, archived_at: req.body.archived ? base.updated_at : null });
		}).as('toggleArchive');
		for (const archived of [true, false]) {
			const label = archived ? 'Archive' : 'Unarchive';
			cy.get('[data-testid="lq-ai-knowledge-actions-menu"]').click();
			cy.contains('[role="menuitem"]', label).click();
			cy.contains('[data-lq-confirm]', label).should(
				archived ? 'have.class' : 'not.have.class', 'lq-row-menu-item-danger'
			);
			cy.wait(450); // Shared menu's 400 ms pointer guard.
			cy.get('[data-lq-confirm]').click();
			cy.wait('@toggleArchive').its('request.body').should('deep.equal', { archived });
			cy.get('h1').should('have.text', archived ? 'Contracts (archived)' : 'Contracts');
			cy.get('[data-testid="lq-ai-knowledge-archived-pill"]').should(archived ? 'be.visible' : 'not.exist');
		}
	});

	it('keeps search focus during a delayed count refresh after Detach', () => {
		openBase(['A', 'B'].map((id) => ({
			id, filename: id + '.txt', ingestion_status: 'ready', ingest_status: 'embed_failed',
			ingest_failure_reason: id === 'A' ? 'Timeout' : null,
			size_bytes: 18, attached_at: base.updated_at
		})));
		cy.get('[data-testid="lq-ai-doc-failure-reason"]').should('have.length', 1).and('contain', 'Timeout');
		cy.get('[data-testid="lq-ai-knowledge-embed-note"]').should('contain', 'when available');
		let finish: () => void;
		const pending = new Promise<void>((resolve) => { finish = resolve; });
		cy.intercept('DELETE', endpoint + '/files/A', { statusCode: 204 });
		cy.intercept('GET', endpoint, async (req) => {
			await pending;
			req.reply({ ...base, file_count: 1 });
		}).as('refreshCounts');
		cy.get('[data-doc-id="A"]').click();
		cy.contains('[role="menuitem"]', 'Detach').click();
		cy.wait(450);
		cy.get('[data-lq-confirm]').click();
		cy.get('[data-doc-id="A"]').should('not.exist');
		const search = '[data-testid="lq-ai-knowledge-doc-search"]';
		cy.get(search).type('B').then(() => finish());
		cy.wait('@refreshCounts');
		cy.get('[data-testid="lq-ai-knowledge-meta"]').should('contain', '1 doc');
		cy.get(search).should('have.focus').and('have.value', 'B');
	});

	it('updates Today across midnight and expires the rolling seven-day filter', () => {
		const start = new Date();
		start.setHours(23, 59, 59, 0);
		cy.clock(+start, ['Date', 'setTimeout', 'clearTimeout']);
		visit('/lq-ai/knowledge', 1440, () => {
			cy.intercept('GET', '**/api/v1/knowledge-bases*', [
				{ ...base, last_used_at: start.toISOString() },
				{ ...base, id: 'old', name: 'Older', last_used_at: new Date(+start - 7 * 86400000 + 5000).toISOString() }
			]);
		});
		const used = '[data-testid="lq-ai-knowledge-last-used"]';
		// Open WebUI draws nothing until i18next's zero-delay start timer fires. tick(0)
		// fires it without moving the time.
		cy.clock().then((clock) => {
			cy.get('body').should(($body) => {
				clock.tick(0);
				expect($body.find(used)).to.have.length(2);
			});
		});
		cy.get(used).should('contain', 'Today');
		cy.tick(1000);
		cy.get(used).should('not.contain', 'Today');
		cy.get('[data-testid="lq-ai-knowledge-filter-last-used"]').click();
		cy.contains('[role="option"]', 'Past 7 days').click();
		cy.tick(4000);
		cy.get(used).should('have.length', 2);
		cy.tick(1);
		cy.get(used).should('have.length', 1);
	});
});

describe('Skills selection during a delayed archive', () => {
	for (const statusCode of [204, 409]) {
		it('preserves the new selection and focus after HTTP ' + statusCode, () => {
			visit('/lq-ai/skills', 1440);
			let finish: () => void;
			const pending = new Promise<void>((resolve) => { finish = resolve; });
			cy.intercept('DELETE', '**/api/v1/user-skills/' + personalSkill.id, async (req) => {
				await pending;
				req.reply({ statusCode, body: statusCode === 204 ? '' : { detail: 'Archive failed' } });
			}).as('pendingArchive');
			cy.get('[data-testid="lq-ai-user-skill-link"]').click();
			cy.get('[data-testid="lq-ai-skill-details-menu"]').click();
			cy.contains('[role="menuitem"]', 'Archive').click();
			// The shared menu guards against accidental double clicks for 400 ms.
			cy.wait(450);
			cy.get('[data-lq-confirm]').click();
			cy.get('[data-testid="lq-ai-builtin-skill-link"]').click();
			const link = '[data-testid="lq-ai-skill-details-link"]';
			cy.contains(link, 'NDA review').focus();
			if (statusCode === 204) {
				cy.intercept('GET', '**/api/v1/user-skills*', []).as('refreshed');
			}
			cy.then(() => finish());
			cy.wait('@pendingArchive');
			if (statusCode === 204) {
				cy.wait('@refreshed');
				cy.get('[data-testid="lq-ai-user-skill-row"]').should('not.exist');
			}
			cy.contains(link, 'NDA review').should('have.focus');
			cy.get('[data-testid="lq-ai-skill-details"] [role="alert"]').should('not.exist');
		});
	}
});

for (const width of [390, 768, 1440]) {
	describe('Responsive layouts at ' + width + 'px', () => {
		it('keeps editable skills readable and opens their details from the unified list', () => {
			visit('/lq-ai/skills', width);
			const row = '[data-testid="lq-ai-user-skill-row"]';
			cy.get('[data-testid="lq-ai-skills-table"] thead th').should('have.length', 3);
			cy.get('[data-testid="lq-ai-builtin-table-skill"]').should('exist');
			cy.get(row + ' .lq-skills-title, ' + row + ' .lq-skills-slug').should(($labels) => {
				expect($labels).to.have.length(2);
				for (const label of $labels.toArray()) {
					expect(textRects(label).length, label.textContent).to.be.within(1, 3);
					if (width <= 768) expect(label.scrollWidth).to.be.at.most(label.clientWidth + 1);
				}
			});
			cy.get(row).closest('.lq-table-frame').should(($frame) => {
				expect($frame[0].scrollWidth).to.be.at.most($frame[0].clientWidth + 1);
			});
			cy.get(row).find('a, button').each(($action) => {
				const rect = $action[0].getBoundingClientRect();
				expect(rect.left).to.be.at.least(0);
				expect(rect.right).to.be.at.most(width);
			});
			checkPageWidth();
			cy.contains(row + ' button', personalSkill.display_name).click();
			cy.get('[data-testid="lq-ai-skill-details-menu"]').click();
			for (const action of ['Edit', 'Archive']) {
				cy.contains('[role="menuitem"]', action).should('be.visible').and(($item) => {
					const rect = $item[0].getBoundingClientRect();
					expect(rect.left).to.be.at.least(0);
					expect(rect.right).to.be.at.most(width);
				});
			}
			cy.get('body').type('{esc}');
			cy.get('[data-testid="lq-ai-skill-details-link"]').click();
			cy.contains('h1', personalSkill.display_name).should('be.visible');
			cy.contains('button[role="tab"]', 'View source').click();
			cy.contains('h2', 'Frontmatter').should('be.visible');
		});

		it('keeps the long Recent Matters link inside its card and focusable', () => {
			visit('/lq-ai', width);
			const grid = '[data-testid="lq-ai-recent-activity"]';
			const link = grid + ' a[href="/lq-ai/matters/harbour"]';
			// Home P2.2: the matter is a card (the whole card is the link); its name wraps
			// between words instead of being cut, and the chats section sits under the matters.
			cy.contains(link + ' .lq-home-matter-title', longMatter.name).should(
				'have.text',
				longMatter.name
			);
			cy.get(link).should(($link) => {
				const card = $link[0].getBoundingClientRect();
				expect(card.right).to.be.at.most(width);
				expect(card.left).to.be.at.least(0);
				const name = $link[0].querySelector('.lq-home-matter-title') as HTMLElement;
				expect(name.scrollWidth).to.be.at.most(name.clientWidth + 1);
			});
			cy.get(grid).should(($grid) => {
				const matters = $grid[0].querySelector('[data-testid="lq-home-matters"]')!;
				const chats = $grid[0].querySelector('[data-testid="lq-home-chats"]')!;
				expect(chats.getBoundingClientRect().top).to.be.at.least(
					matters.getBoundingClientRect().bottom
				);
			});
			cy.get(link).focus().should('have.focus').click();
			cy.location('pathname').should('equal', '/lq-ai/matters/harbour');
		});

		it('keeps playbook labels and columns readable and retains access to every position', () => {
			// P2.6 (board #17): the filters are dropdown buttons with the count
			// beside them, the table is LqTable, and a position's details open in
			// the right sidebar (a modal sheet below 1,280 px) instead of in place.
			visit('/lq-ai/playbook-executions/complete', width);
			cy.get('[data-testid="lq-pbx-filter-severity"], [data-testid="lq-pbx-filter-outcome"]')
				.should('have.length', 2)
				.each(($el) => expect($el[0].scrollWidth).to.be.at.most($el[0].clientWidth + 1));
			cy.get('[data-testid="lq-pbx-count"]').should(($p) =>
				expect(textRects($p[0])).to.have.length(1)
			);
			cy.get('.lq-pbx-tile-label').each(($el) =>
				expect(textRects($el[0]).length).to.be.at.most(2)
			);
			cy.get('[data-testid="lq-pbx-table"] th[scope="col"]')
				.should('have.length', 4)
				.each(($el) => expect(textRects($el[0])).to.have.length(1));
			cy.contains('[data-testid="lq-pbx-position"]', 'Notice period').should(($b) =>
				expect(textRects($b[0]).length).to.be.at.most(2)
			);
			cy.get('[data-testid="lq-pbx-filter-outcome"]').click();
			cy.contains('[role="option"]', 'Deviates').click();
			cy.contains('[data-testid="lq-pbx-count"]', '1 of 2 positions').should('be.visible');
			const region = '[role="region"][aria-label="Playbook positions"]';
			if (width === 390) {
				cy.get(region).should('have.attr', 'tabindex', '0');
				cy.get(region).focus().should('be.focused').scrollTo('right');
				cy.contains('th', 'Citations').should(($th) => {
					const port = $th.closest(region)[0].getBoundingClientRect();
					const cell = $th[0].getBoundingClientRect();
					expect(cell.left).to.be.at.least(port.left);
					expect(cell.right).to.be.at.most(port.right + 1);
				});
				cy.get(region).scrollTo('left');
			} else {
				cy.get(region + '[tabindex="0"]').should('not.exist');
			}
			cy.contains('[data-testid="lq-pbx-position"]', 'Notice period').focus().type('{enter}');
			cy.contains('#lq-right-sidebar', 'Thirty days of written notice.').should('be.visible');
			cy.get('#lq-right-sidebar [data-right-sidebar-close]').should('have.focus').type('{enter}');
			cy.get('[data-testid="lq-pbx-position-details"]').should('not.exist');
			cy.contains('[data-testid="lq-pbx-position"]', 'Notice period').should('have.focus');
			checkPageWidth();
		});
		it('keeps the Knowledge search box readable and New knowledge base usable', () => {
			// P2.5 (board #13): the intro paragraph and "Back to chat" are gone;
			// the search row carries the main action, as on the Skills tab.
			visit('/lq-ai/knowledge', width);
			cy.get('[data-testid="lq-ai-knowledge-search"]').should(($input) => {
				expect($input[0].getBoundingClientRect().width).to.be.greaterThan(200);
			});
			cy.get('[data-testid="lq-ai-knowledge-empty"]').should('contain.text', 'No knowledge bases yet.');
			cy.get('[data-testid="lq-ai-knowledge-new-btn"]').focus().type('{enter}');
			cy.get('[data-testid="lq-ai-knowledge-create-name"]').should('have.focus');
			cy.get('[data-testid="lq-ai-knowledge-create-name"]').type('Notice library');
			cy.get('[data-testid="lq-ai-knowledge-create-submit"]').should('be.enabled');
			cy.contains('button', 'Cancel').click();
			cy.get('[data-testid="lq-ai-knowledge-create-form"]').should('not.exist');
			checkPageWidth();
		});
	});
}
