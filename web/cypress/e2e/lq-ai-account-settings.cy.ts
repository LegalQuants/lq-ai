/// <reference types="cypress" />
import { rejectUnexpectedApiRequests } from '../support/mocked-api';

const pending = '2099-06-05T12:00:00Z';
const user = {
	id: 'settings-reader',
	email: 'settings@example.invalid',
	role: 'user',
	is_admin: false,
	must_change_password: false
};

function visitAccount(date: string | null, mfa = false) {
	rejectUnexpectedApiRequests();
	cy.intercept('GET', '**/api/config', {
		body: { name: 'LQ.AI', features: { enable_websocket: false } }
	});
	cy.intercept('GET', '**/api/version', { body: { version: 'test' } });
	cy.intercept('GET', '**/api/v1/users/me', {
		body: { ...user, deletion_scheduled_at: date, mfa_enabled: mfa }
	});
	cy.intercept('GET', '**/api/v1/users/me/preferences', { body: { autonomous_enabled: false } });
	cy.intercept('GET', '**/api/v1/chats*', { body: { items: [], next_cursor: null } });
	cy.intercept('GET', '**/api/v1/projects*', { body: [] });
	cy.visit('/lq-ai/settings/account', {
		onBeforeLoad(win) {
			win.localStorage.setItem('lq-ai.shell', 'sidebar');
			win.localStorage.setItem(
				'lq_ai_auth',
				JSON.stringify({ access_token: 'settings-fixture', expires_at: Date.now() + 3600000, user })
			);
		}
	});
}

describe('Account settings', () => {
	it('keeps MFA enabled when dismissed and shows the export link lifetime', () => {
		cy.viewport(375, 812);
		visitAccount(null, true);
		cy.contains('button', 'Disable MFA').click();
		cy.contains('.disable-form button', 'Disable MFA').should('be.disabled');
		cy.contains('.disable-form button', 'Cancel').click();
		cy.contains('button', 'Disable MFA').should('be.enabled');
		cy.intercept('POST', '**/api/v1/users/me/export', {
			body: { job_id: 'fixture', status: 'completed', download_url: '/fixture.zip' }
		});
		cy.contains('button', 'Export my data').click();
		cy.get('a[download]').should('have.attr', 'href', '/fixture.zip');
		cy.contains('Link expires within 24 hours.').should('exist');
	});

	it('turns MFA off with a recovery code', () => {
		cy.viewport(375, 812);
		visitAccount(null, true);
		cy.intercept('POST', '**/api/v1/auth/mfa/disable', { statusCode: 204 }).as('disable');
		cy.contains('button', 'Disable MFA').click();
		cy.get('#dis-password').type('the current password');
		cy.get('#dis-code').type(' 144f-7380-6a1f ');
		cy.contains('.disable-form button', 'Disable MFA').click();
		cy.wait('@disable')
			.its('request.body')
			.should('deep.equal', { password: 'the current password', code: '144f-7380-6a1f' });
		cy.contains('button', 'Set up MFA').should('be.visible');
	});

	it('warns about an unchecked ZIP on completion and after a reload', () => {
		visitAccount(null);
		cy.intercept('POST', '**/api/v1/users/me/export', {
			body: { job_id: 'fixture', status: 'completed', download_url: '/first.zip' }
		});
		cy.intercept('GET', '**/api/v1/users/me/export/fixture', {
			body: {
				job_id: 'fixture',
				status: 'completed',
				download_url: '/fresh.zip',
				missing_files: null
			}
		}).as('poll');
		cy.contains('button', 'Export my data').click();
		cy.get('a[download]').should('have.attr', 'href', '/first.zip');
		cy.contains('.export-done [role="alert"]', '__MISSING.txt').should('be.visible');
		cy.reload();
		cy.wait('@poll');
		cy.get('a[download]').should('have.attr', 'href', '/fresh.zip');
		cy.contains('.export-done [role="alert"]', 'Before deleting your account').should('be.visible');
		cy.contains('.export-done [role="alert"]', '__MISSING.txt').should('be.visible');
		cy.contains('button', 'Start a new export').should('be.visible');
	});

	it('keeps missing names on reload and clears the warning after a clean retry', () => {
		cy.viewport(375, 812);
		visitAccount(null);
		cy.intercept('POST', '**/api/v1/users/me/export', {
			body: { job_id: 'partial', status: 'queued' }
		});
		cy.intercept('GET', '**/api/v1/users/me/export/partial', {
			body: {
				job_id: 'partial',
				status: 'completed',
				download_url: '/partial.zip',
				missing_files: ['lease.pdf']
			}
		}).as('partial');
		cy.contains('button', 'Export my data').click();
		cy.wait('@partial', { requestTimeout: 10000 });
		cy.get('.export-done li').should('have.length', 1).and('have.text', 'lease.pdf');
		cy.reload();
		cy.wait('@partial');
		cy.get('.export-done li').should('have.length', 1).and('have.text', 'lease.pdf');
		cy.intercept('POST', '**/api/v1/users/me/export', {
			body: { job_id: 'retry', status: 'completed', download_url: '/clean.zip', missing_files: [] }
		});
		cy.contains('button', 'Try again').click();
		cy.get('a[download]').should('have.attr', 'href', '/clean.zip');
		cy.get('.export-done [role="alert"]').should('not.exist');
		cy.contains('Your export is ready.').should('be.visible');
	});

	it('restores pending deletion after sign-in, keeps cancellation on failure and clears it on retry', () => {
		cy.viewport(375, 812);
		visitAccount(pending, true);
		cy.contains('button', 'Disable MFA').should('be.visible');
		cy.contains('Your account is scheduled for deletion').should('exist');
		cy.contains('button', 'Delete my account…').should('not.exist');
		const endpoint = '**/api/v1/users/me/delete/cancel';
		cy.intercept('POST', endpoint, { statusCode: 204 }).as('retry');
		cy.intercept(
			{ method: 'POST', url: endpoint, times: 1 },
			{ statusCode: 503, body: { detail: 'Try again' } }
		).as('failure');
		cy.contains('button', 'Cancel deletion').click();
		cy.wait('@failure');
		cy.get('.scheduled-block [role="alert"]').should('be.visible');
		cy.contains('button', 'Cancel deletion').click();
		cy.wait('@retry');
		cy.contains('button', 'Delete my account…').should('exist');
		cy.contains('button', 'Cancel deletion').should('not.exist');
		cy.window().should((win) => {
			expect(
				JSON.parse(win.localStorage.getItem('lq_ai_auth')!).user.deletion_scheduled_at
			).to.equal(null);
		});
	});
	it('returns focus to the delete button when the dialog is cancelled or escaped', () => {
		visitAccount(null);
		cy.intercept('POST', '**/api/v1/users/me/delete', cy.spy().as('scheduleRequest'));
		cy.contains('button', 'Delete my account…').click();
		cy.get('#confirm-email').should('have.focus');
		cy.contains('[role="dialog"] button', 'Cancel').click();
		cy.get('[role="dialog"]').should('not.exist');
		cy.contains('button', 'Delete my account…').should('have.focus').click();
		cy.get('#confirm-email').should('have.focus').type('{esc}');
		cy.get('[role="dialog"]').should('not.exist');
		cy.contains('button', 'Delete my account…').should('have.focus');
		cy.get('@scheduleRequest').should('not.have.been.called');
	});

	it('requires the account email and keeps the scheduled date when navigating back', () => {
		cy.viewport(1440, 900);
		visitAccount(null);
		cy.intercept('POST', '**/api/v1/users/me/delete', {
			body: { scheduled_deletion_at: pending, grace_period_days: 30 }
		}).as('schedule');
		cy.contains('button', 'Set up MFA').should('be.visible');
		cy.contains('button', 'Delete my account…').click();
		cy.contains('button', 'Confirm deletion').should('be.disabled');
		cy.get('#confirm-email').type(user.email);
		cy.contains('button', 'Confirm deletion').click();
		cy.wait('@schedule');
		cy.contains('button', 'Cancel deletion').should('exist');
		cy.window().should((win) => {
			expect(
				JSON.parse(win.localStorage.getItem('lq_ai_auth')!).user.deletion_scheduled_at
			).to.equal(pending);
		});
		cy.intercept('GET', '**/api/v1/users/me', {
			body: { ...user, deletion_scheduled_at: pending }
		});
		cy.get('.settings-tabs a[href="/lq-ai/settings/appearance"]').click();
		cy.get('[data-testid="lq-theme-choice"]').should('be.visible');
		cy.get('[data-testid="lq-ai-auto-enhance-toggle"]').should('exist');
		cy.get('[data-testid="lq-ai-capture-affordance-toggle"]').should('exist');
		for (const label of ['Featured tools', 'Workspace layout', 'Trust pills', 'Provenance pills']) {
			cy.contains('.settings-content', label).should('not.exist');
		}
		cy.get('.settings-tabs a[href="/lq-ai/settings/account"]').click();
		cy.contains('button', 'Cancel deletion').should('exist');
	});

	function expectSignedOut() {
		cy.location('pathname').should('eq', '/lq-ai/login');
		cy.get('[data-testid="lq-ai-login-email"]').should('be.visible');
		cy.window().then((win) => expect(win.localStorage.getItem('lq_ai_auth')).to.equal(null));
	}

	for (const statusCode of [204, 503]) {
		it(`signs out, and asks for the password again (server answers ${statusCode})`, () => {
			visitAccount(null);
			cy.intercept('POST', '**/api/v1/auth/logout', { statusCode }).as('logout');
			cy.contains('button', 'Sign out').click();
			cy.wait('@logout')
				.its('request.headers.authorization')
				.should('eq', 'Bearer settings-fixture');
			expectSignedOut();
			cy.get('[data-testid="lq-ai-sign-out-unconfirmed"]').should(
				statusCode === 204 ? 'not.exist' : 'be.visible'
			);
			cy.visit('/lq-ai/settings/account');
			expectSignedOut();
		});
	}

	it('signs out when the person signs out in another tab', () => {
		visitAccount(null);
		cy.contains('button', 'Sign out').should('be.visible');
		cy.then(() => {
			// The spec runs in its own frame of this origin, so the app gets real storage events.
			window.localStorage.removeItem('lq_ai_auth');
			window.localStorage.setItem('lq_ai_signed_out_at', String(Date.now()));
		});
		expectSignedOut();
	});
});
