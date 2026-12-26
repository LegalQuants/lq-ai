/// <reference types="cypress" />
import { rejectUnexpectedApiRequests } from '../support/mocked-api';

// Office requires a same-origin HTTPS dialog. HTTP previews must fail closed.
describe('Word uses the main LQ.AI login', () => {
	const state = 's'.repeat(43);
	const code = 'c'.repeat(43);
	const login = { access_token: 'app-only', refresh_token: 'app-refresh', expires_in: 900,
		user: { id: 'alice', email: 'alice@example.com', must_change_password: false } };

	beforeEach(() => {
		rejectUnexpectedApiRequests();
		cy.intercept('https://appsforoffice.microsoft.com/lib/1/hosted/office.js', {
			statusCode: 200, headers: { 'content-type': 'text/javascript' }, body: '/* mock */'
		});
		cy.intercept('GET', '**/api/config', { body: { name: 'LQ.AI', features: { enable_websocket: false } } });
		cy.intercept('GET', '**/api/version', { body: { version: 'test' } });
		cy.intercept('POST', '**/api/v1/auth/login', { body: login });
		cy.intercept('POST', '**/api/v1/word-addin/auth/authorize', (req) => {
			expect(req.headers.authorization).to.equal('Bearer app-only');
			expect(req.body).to.include({ state, account: 'alice', code_challenge_method: 'S256' });
			req.reply({ body: { state, code } });
		});
	});

	it('requires the parent handshake before showing a credential field', () => {
		cy.visit('/lq-ai/login?word=1');
		cy.get('input[type=password]').should('not.exist');
	});

	it('sends only the code and state after explicit consent on HTTPS', () => {
		cy.visit('/lq-ai/login?word=1', {
			onBeforeLoad(win) {
				const origin = win.location.origin;
				const messageParent = cy.stub().as('parent');
				Object.assign(win, { Office: {
					onReady: async () => ({}),
					EventType: { DialogParentMessageReceived: 'parent' },
					context: { ui: {
						messageParent,
						addHandlerAsync(_event: string, receive: (event: object) => void, ready: (event: object) => void) {
							ready({ status: 'succeeded' });
							receive({ origin, message: JSON.stringify({ type:'word', state, code_challenge:'v'.repeat(43),
								code_challenge_method:'S256', callback:origin+'/lq-ai/login', api:'/api/v1' }) });
						}
					} }
				} });
			}
		});
		cy.location('protocol').then((protocol) => {
			if (protocol !== 'https:') {
				cy.contains('This sign-in has ended');
				cy.get('@parent').should('not.have.been.called');
				return;
			}
			cy.get('[data-testid=lq-ai-login-email]').type(login.user.email);
			cy.get('[data-testid=lq-ai-login-password]').type('fixture-only', { log: false });
			cy.get('[data-testid=lq-ai-login-submit]').click();
			cy.contains(login.user.email);
			cy.get('@parent').should('have.been.calledOnce');
			cy.contains('button','Continue to Word').click();
			cy.location('origin').then((origin) => {
				cy.get('@parent').should('have.been.calledWithExactly',
					JSON.stringify({ type:'authorized', state, code }), { targetOrigin:origin });
			});
			cy.window().then((win) => expect(win.localStorage.getItem('lq_ai_auth')).to.be.null);
		});
	});
});
