/// <reference types="cypress" />

describe('client-side redirects from the protected shell', () => {
	const user = {
		id: 'fixture',
		email: 'user@example.test',
		role: 'member',
		must_change_password: true
	};

	function visitHome(status: number) {
		cy.intercept('GET', '**/api/config', { name: 'LQ.AI', features: { enable_websocket: false } });
		cy.intercept('GET', '**/api/v1/auths/', user);
		cy.intercept('GET', '**/api/v1/users/me/preferences', { autonomous_enabled: false });
		cy.intercept('GET', '**/api/v1/users/me', {
			statusCode: status,
			body:
				status === 200
					? user
					: { detail: { code: status === 403 ? 'password_change_required' : 'unauthorized' } }
		});
		cy.intercept('GET', '**/api/v1/projects*', []).as('protectedProjects');
		cy.visit('/lq-ai', {
			onBeforeLoad(win) {
				win.localStorage.setItem('locale', 'en-US');
				win.localStorage.setItem('token', 'fixture');
				win.localStorage.setItem(
					'lq_ai_auth',
					JSON.stringify({
						access_token: 'fixture',
						expires_at: Date.now() + 3600000,
						user: { ...user, must_change_password: false }
					})
				);
			}
		});
	}

	for (const status of [200, 403]) {
		it(`renders the password form after the server requires a change (HTTP ${status})`, () => {
			visitHome(status);
			cy.location('pathname').should('eq', '/lq-ai/change-password');
			cy.get('[data-testid="lq-ai-change-password-form"]').should('be.visible');
			cy.get('[data-testid="lq-shell-sidebar"]').should('not.exist');
			cy.get('@protectedProjects.all').should('have.length', 0);

			cy.intercept('POST', '**/api/v1/auth/change-password', { statusCode: 204 }).as(
				'changePassword'
			);
			cy.get('[data-testid="lq-ai-current-password"]').type('previous-fixture');
			cy.get('[data-testid="lq-ai-new-password"]').type('replacement-fixture');
			cy.get('[data-testid="lq-ai-confirm-password"]').type('replacement-fixture');
			cy.get('[data-testid="lq-ai-change-password-submit"]').click();
			cy.wait('@changePassword');
			cy.location('pathname').should('eq', '/lq-ai/login');
			cy.get('[data-testid="lq-ai-login-email"]').should('be.visible');
			cy.get('[data-testid="lq-ai-dual-branding-footer"]').should('have.length', 1);
			cy.window().then((win) => expect(win.localStorage.getItem('lq_ai_auth')).to.be.null);
			cy.get('@protectedProjects.all').should('have.length', 0);
		});
	}

	it('announces a failed sign-in', () => {
		cy.intercept('GET', '**/api/config', { name: 'LQ.AI', features: { enable_websocket: false } });
		cy.intercept('GET', '**/api/v1/admin/bootstrap-status', { default_password_active: false });
		cy.intercept('POST', '**/api/v1/auth/login', {
			statusCode: 401,
			body: { detail: 'Invalid credentials' }
		});
		cy.visit('/lq-ai/login');
		cy.get('[data-testid="lq-ai-login-email"]').type(user.email);
		cy.get('[data-testid="lq-ai-login-password"]').type('wrong-fixture');
		cy.get('[data-testid="lq-ai-login-submit"]').click();
		cy.get('[data-testid="lq-ai-login-error"]')
			.should('have.attr', 'role', 'alert')
			.and('contain', 'Invalid email or password.');
	});

	for (const mustChange of [false, true]) {
		it(`signs in with an MFA code, then ${mustChange ? 'changes the password' : 'opens home'}`, () => {
			const signedIn = { ...user, must_change_password: mustChange, mfa_enabled: true };
			cy.intercept('GET', '**/api/config', {
				name: 'LQ.AI',
				features: { enable_websocket: false }
			});
			cy.intercept('GET', '**/api/v1/users/me', signedIn);
			cy.intercept('GET', '**/api/v1/users/me/preferences', { autonomous_enabled: false });
			cy.intercept('GET', '**/api/v1/projects*', []);
			cy.intercept('GET', '**/api/v1/chats*', { items: [], next_cursor: null });
			cy.intercept('POST', '**/api/v1/auth/login', {
				statusCode: 423,
				body: { mfa_token: 'challenge-fixture', methods: ['totp', 'recovery_code'] }
			});
			cy.intercept('POST', '**/api/v1/auth/mfa/verify', {
				body: {
					access_token: 'fixture',
					token_type: 'Bearer',
					expires_in: 3600,
					user: signedIn
				}
			}).as('verify');
			cy.intercept(
				{ method: 'POST', url: '**/api/v1/auth/mfa/verify', times: 1 },
				{ statusCode: 401, body: { detail: 'Invalid MFA code' } }
			).as('wrongCode');
			cy.visit('/lq-ai/login');
			cy.get('[data-testid="lq-ai-login-email"]').type(user.email);
			cy.get('[data-testid="lq-ai-login-password"]').type('password-fixture');
			cy.get('[data-testid="lq-ai-login-submit"]').click();
			cy.get('[data-testid="lq-ai-login-code"]').should('have.focus').type('000000{enter}');
			cy.wait('@wrongCode');
			cy.get('[data-testid="lq-ai-login-error"]').should('have.attr', 'role', 'alert');
			cy.get('[data-testid="lq-ai-login-code"]').should('have.value', '').type('123456{enter}');
			cy.wait('@verify')
				.its('request.body')
				.should('deep.equal', { mfa_token: 'challenge-fixture', code: '123456' });
			cy.location('pathname').should('eq', mustChange ? '/lq-ai/change-password' : '/lq-ai');
		});
	}

	it('shows sign-in when the server rejects the session', () => {
		visitHome(401);
		cy.location('pathname').should('eq', '/lq-ai/login');
		cy.get('[data-testid="lq-ai-login-email"]').should('be.visible');
		cy.get('[data-testid="lq-ai-dual-branding-footer"]').should('have.length', 1);
		cy.get('[data-testid="lq-shell-sidebar"]').should('not.exist');
		cy.get('@protectedProjects.all').should('have.length', 0);
	});
});
