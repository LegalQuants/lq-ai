/// <reference types="cypress" />
import { rejectUnexpectedApiRequests } from '../support/mocked-api';
import type { AdminUserListResponse } from '../../src/lib/lq-ai/types';

const provider = 'fixture';
const key = { provider, type: 'openai', configured: true, source: 'runtime', last4: '1234' };
const aliases = ['first', 'second'].map((name) => ({
	name,
	provider,
	model: 'test',
	fallback: []
}));

function visitAdmin(area: string, isAdmin = true) {
	visitAs('/lq-ai/admin' + area, isAdmin);
}

function visitAs(path: string, isAdmin: boolean) {
	const user = {
		id: 'admin-test',
		email: 'test@example.invalid',
		role: 'admin',
		is_admin: isAdmin,
		must_change_password: false
	};
	cy.intercept('GET', '**/api/v1/users/me', { body: user });
	cy.visit(path, {
		onBeforeLoad(win) {
			win.localStorage.setItem(
				'lq_ai_auth',
				JSON.stringify({
					access_token: 'admin-fixture',
					expires_at: Date.now() + 3600000,
					user
				})
			);
		}
	});
}

beforeEach(() => {
	rejectUnexpectedApiRequests();
	cy.intercept('GET', '**/api/config', { name: 'LQ.AI', features: { enable_websocket: false } });
	cy.intercept('GET', '**/api/version', { version: 'test' });
	cy.intercept('GET', '**/api/v1/users/me/preferences', { autonomous_enabled: false });
	cy.intercept('GET', '**/api/v1/chats*', { body: { items: [], next_cursor: null } });
	cy.intercept('GET', '**/api/v1/projects*', { body: [] });
});

function interceptHome() {
	cy.intercept('GET', '**/api/v1/admin/bootstrap-status', { default_password_active: false });
	for (const path of [
		'skills',
		'user-skills',
		'saved-prompts',
		'teams',
		'knowledge-bases',
		'playbooks'
	]) {
		cy.intercept('GET', '**/api/v1/' + path + '*', { body: [] });
	}
	cy.intercept('GET', '**/api/v1/models', { body: { data: [] } });
}

it('hides Admin and redirects role-only accounts without loading overview data', () => {
	interceptHome();
	visitAdmin('', false);
	cy.location('pathname').should('eq', '/lq-ai');
	cy.get('[data-testid="lq-shell-sidebar"]').should('be.visible');
	cy.get('[data-nav-id="admin"], [data-testid="lq-admin-nav"]').should('not.exist');
});

it('redirects a direct Admin address without a page, a request or a Back entry', () => {
	interceptHome();
	cy.intercept('GET', '**/api/v1/admin/audit-log*', cy.spy().as('auditRequest'));
	// The query marks this entry, so Back is seen to land here and not on a
	// second redirect from the Admin address.
	visitAs('/lq-ai?entry=first', false);
	cy.get('[data-testid="lq-shell-sidebar"]').should('be.visible');
	visitAdmin('/audit-log', false);
	cy.location('pathname').should('eq', '/lq-ai');
	cy.location('search').should('eq', '');
	cy.get('[data-testid="lq-ai-admin-audit-log"]').should('not.exist');
	cy.go('back');
	cy.location('search').should('eq', '?entry=first');
	cy.location('pathname').should('eq', '/lq-ai');
	cy.get('@auditRequest').should('not.have.been.called');
});

it('requests deletion only after confirmation and keeps errors visible during editing', () => {
	cy.intercept('GET', '**/api/v1/admin/aliases', { body: { data: aliases } });
	cy.intercept('GET', '**/api/v1/admin/config', {
		providers: [{ name: provider, type: 'openai', models: ['test'] }]
	});
	cy.intercept('GET', '**/api/v1/models', { body: { data: [] } });
	cy.intercept('GET', '**/api/v1/admin/provider-keys', {
		statusCode: 503,
		body: { detail: { message: 'Unavailable', details: { context: 'fixture' } } }
	});
	cy.intercept('DELETE', '**/api/v1/admin/aliases/*', {
		statusCode: 409,
		body: { detail: 'Alias in use' }
	}).as('deleteAlias');
	visitAdmin('/models');
	cy.get('[data-testid="lq-ai-alias-key-status-unknown"]').should('be.visible');
	cy.get('[data-alias-name="first"] [data-testid="lq-ai-alias-edit-btn"]').click();
	const menu = '[data-alias-name="second"] [data-testid="lq-ai-alias-menu"]';
	function armDelete() {
		cy.get(menu).click();
		cy.contains('[role="menuitem"]', 'Delete').click();
		cy.get('[data-lq-cancel]').should('have.focus');
	}
	armDelete();
	cy.focused().type('{enter}');
	cy.get(menu).should('have.focus');
	cy.get('@deleteAlias.all').should('have.length', 0);
	armDelete();
	cy.focused().type('{uparrow}{enter}');
	cy.wait('@deleteAlias')
		.its('request.url')
		.should('match', /\/aliases\/second$/);
	cy.get('[data-testid="lq-ai-admin-models-action-error"]')
		.should('be.visible')
		.and('contain', 'Alias in use');
	cy.get('[data-testid="lq-ai-alias-form"]').should('contain', 'first');
	cy.get('[data-testid="lq-ai-alias-form-error"]').should('not.exist');
	// The other order: a form opened after the error keeps it on screen.
	cy.get('[data-testid="lq-ai-alias-form-cancel"]').click();
	cy.get('[data-alias-name="first"] [data-testid="lq-ai-alias-edit-btn"]').click();
	cy.get('[data-testid="lq-ai-alias-form"]').should('contain', 'first');
	cy.get('[data-testid="lq-ai-admin-models-action-error"]')
		.should('be.visible')
		.and('contain', 'Alias in use');
	cy.get('[data-testid="lq-ai-alias-form-error"]').should('not.exist');
	cy.get('@deleteAlias.all').should('have.length', 1);
});

it('sends one Revoke request only after accepting the provider confirmation', () => {
	cy.intercept('GET', '**/api/v1/admin/provider-keys', { provider_keys: [key] });
	cy.intercept('DELETE', '**/api/v1/admin/provider-keys/*', { statusCode: 204 }).as('revoke');
	const confirm = cy.stub().onFirstCall().returns(false).onSecondCall().returns(true);
	cy.on('window:confirm', confirm);
	visitAdmin('/provider-keys');
	cy.contains('button', 'Revoke').click();
	cy.then(() => {
		expect(confirm).to.have.been.calledOnce;
		expect(confirm.firstCall.args[0]).to.contain('Revoke the runtime key for "fixture"?');
	});
	cy.get('@revoke.all').should('have.length', 0);
	cy.contains('button', 'Revoke').click();
	cy.wait('@revoke')
		.its('request.url')
		.should('match', /\/provider-keys\/fixture$/);
	cy.get('@revoke.all').should('have.length', 1);
	cy.then(() => expect(confirm).to.have.been.calledTwice);
});

it('renders the five Developer Support cards', () => {
	const emptyPage: AdminUserListResponse = { users: [], total_count: 0, limit: 50, offset: 0 };
	cy.intercept('GET', '**/api/v1/admin/users*', { body: emptyPage });
	cy.intercept('GET', '**/api/v1/admin/config', { body: {} });
	visitAdmin('/developer');
	cy.contains('.dev-grid', 'No users found.').should('exist');
	cy.get('.dev-grid h2').should('have.length', 5);
	for (const title of [
		'API documentation',
		'API playground',
		'Role management',
		'Skill reference policy',
		'Build your own front end'
	]) {
		cy.contains('.dev-grid h2', title).scrollIntoView().should('be.visible');
	}
});
