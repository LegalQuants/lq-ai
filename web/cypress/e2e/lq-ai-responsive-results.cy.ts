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

function visit(path: string, width: number) {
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

for (const width of [390, 768, 1440]) {
	describe('Result and Knowledge layouts at ' + width + 'px', () => {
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
