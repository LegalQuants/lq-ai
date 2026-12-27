/// <reference types="cypress" />
// Standalone Vite fixture, independent of the application E2E stack. From web/:
// npx vite --config src/lib/lq-ai/__tests__/fixtures/design-primitives.vite.ts
// npx cypress run --config 'specPattern=cypress/component/list-pattern.cy.ts,supportFile=false,video=false,baseUrl=http://127.0.0.1:33183'
const list = '[data-testid="list-pattern"]';
const trigger = '[data-testid="selected-menu"]';
const row = list + ' tr[aria-current="true"] .lq-pillcell-row';
const more = row + ' button';
const card = '.lq-pillcell-card';

function armDelete() {
	cy.get(trigger).focus().type('{enter}');
	cy.get('[role="menuitem"]').first().should('have.focus').type('{end}');
	cy.focused().should('have.text', 'Delete').type('{enter}');
	cy.get('[data-lq-cancel]').should('have.focus');
}

describe('List controls in the S2-3 fixture', () => {
	beforeEach(() => {
		cy.visit('/src/lib/lq-ai/__tests__/fixtures/design-primitives.html');
		cy.get(list, { timeout: 20000 }).should('be.visible');
	});

	for (const theme of ['light', 'dark']) {
		it('renders the table and controls in ' + theme, () => {
			cy.get('html').invoke('attr', 'data-lq-theme', theme);
			cy.get(list).should(($list) => {
				const ink = getComputedStyle($list[0]).getPropertyValue('--lq-text').trim();
				expect(ink).to.equal(theme === 'dark' ? '#f4f4f5' : '#111114');
			});
			cy.get(list + ' table').should('have.length', 2);
			cy.get(list + ' input[type="search"]').should('be.visible');
			cy.get('[data-testid="filter-access"]').should('be.visible');
			cy.get('[data-testid="filter-status"]').should('be.visible');
			cy.get(list + ' .lq-list-count').should('have.text', '3 matters');
			cy.get(more).should('have.attr', 'aria-expanded', 'false');
		});
	}

	it('focuses Cancel and restores focus on keyboard cancellation and Escape', () => {
		armDelete();
		cy.focused().type('{enter}');
		cy.get(trigger).should('have.focus');
		armDelete();
		cy.focused().type('{esc}');
		cy.get(trigger).should('have.focus');
		cy.get('[data-testid="fired"]').should('contain', 'Fired: nothing');
	});

	it('disarms a reused menu even when the subject and action IDs are identical', () => {
		armDelete();
		// Change the selection without an outside pointer press dismissing the menu.
		cy.contains('button', 'Project Larkspur').then(($button) => $button[0].click());
		cy.get(trigger).should('have.attr', 'aria-expanded', 'false');
		cy.get('[data-lq-confirm]').should('not.exist');
		armDelete();
		cy.focused().type('{uparrow}');
		cy.get('[data-lq-confirm]').should('have.focus').type('{enter}');
		cy.get('[data-testid="fired"]').should('contain', 'Fired: delete larkspur;');
	});

	it('opens +N by keyboard, dismisses on Escape and forgets the pin when all pills fit', () => {
		cy.get(more).focus().type('{enter}');
		cy.get(card).should('be.visible');
		cy.get(more).type('{esc}');
		cy.get(card).should('not.exist');
		cy.get(more).focus().type('{enter}');
		cy.get(card).should('be.visible');
		cy.get(row).invoke('css', 'width', '900px');
		cy.get(more).should('not.exist');
		cy.get(card).should('not.exist');
		cy.get(row).invoke('css', 'width', '180px');
		cy.get(more).should('have.attr', 'aria-expanded', 'false');
		cy.get(card).should('not.exist');
	});
});
