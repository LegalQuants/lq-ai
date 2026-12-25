/// <reference types="cypress" />
import { rejectUnexpectedApiRequests } from '../support/mocked-api';

const MINUTE = 60_000;
const user = {
	id: 'idle-fixture',
	email: 'idle@example.invalid',
	role: 'user',
	is_admin: false,
	mfa_enabled: false,
	must_change_password: false
};

function stubShell() {
	rejectUnexpectedApiRequests();
	cy.intercept('GET', '**/api/config', {
		body: { name: 'LQ.AI', features: { enable_websocket: false } }
	});
	cy.intercept('GET', '**/api/version', { body: { version: 'test' } });
	// The server would still accept this session: only the browser can end it here.
	cy.intercept('GET', '**/api/v1/users/me', { body: user });
	cy.intercept('GET', '**/api/v1/users/me/preferences', { body: { autonomous_enabled: false } });
	cy.intercept('GET', '**/api/v1/chats*', { body: { items: [], next_cursor: null } });
	cy.intercept('GET', '**/api/v1/projects*', { body: [] });
	// What the home page loads after sign-in.
	cy.intercept('GET', '**/api/v1/user-skills*', { body: [] });
	cy.intercept('GET', '**/api/v1/skills*', { body: [] });
	cy.intercept('GET', '**/api/v1/saved-prompts*', { body: [] });
	cy.intercept('GET', '**/api/v1/models*', { body: { data: [] } });
}

function expectSignedOut() {
	cy.location('pathname').should('eq', '/lq-ai/login');
	cy.get('[data-testid="lq-ai-login-email"]').should('be.visible');
	cy.window().then((win) => expect(win.localStorage.getItem('lq_ai_auth')).to.equal(null));
}

describe('Idle sign-out', () => {
	it('signs the browser out, so opening the app again asks for the password', () => {
		stubShell();
		cy.clock(Date.now(), ['Date', 'setInterval', 'clearInterval']);
		cy.visit('/lq-ai/settings/account', {
			onBeforeLoad(win) {
				win.localStorage.setItem(
					'lq_ai_auth',
					JSON.stringify({ access_token: 'fixture', expires_at: Date.now() + 8 * 3600000, user })
				);
			}
		});
		cy.contains('a', 'Change password').should('be.visible');
		cy.window().then((win) => Object.assign(win, { heldInMemory: true }));
		cy.tick(26 * MINUTE);
		cy.contains('Session expires in 5 minutes.').should('be.visible');
		cy.tick(5 * MINUTE);
		cy.window().should('not.have.property', 'heldInMemory');
		expectSignedOut();
		cy.go('back');
		expectSignedOut();

		cy.visit('/lq-ai/settings/account');
		expectSignedOut();
	});

	it('also watches a session that began on the sign-in page', () => {
		stubShell();
		cy.intercept('POST', '**/api/v1/auth/login', {
			body: { access_token: 'fixture', token_type: 'Bearer', expires_in: 8 * 3600, user }
		});
		cy.clock(Date.now(), ['Date', 'setInterval', 'clearInterval']);
		cy.visit('/lq-ai/login');
		cy.get('[data-testid="lq-ai-login-email"]').type(user.email);
		cy.get('[data-testid="lq-ai-login-password"]').type('password-fixture');
		cy.get('[data-testid="lq-ai-login-submit"]').click();
		cy.location('pathname').should('eq', '/lq-ai');
		cy.get('[data-testid="lq-shell-sidebar"]').should('be.visible');
		cy.tick(31 * MINUTE);
		expectSignedOut();
	});
});
