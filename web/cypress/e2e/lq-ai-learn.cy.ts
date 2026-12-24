/// <reference types="cypress" />
import { rejectUnexpectedApiRequests } from '../support/mocked-api';

const nav = '[data-testid="lq-on-this-page"]';
const links = nav + ' a';
const user = {
	id: 'learn-reader',
	email: 'learn@example.invalid',
	role: 'user',
	is_admin: false,
	must_change_password: false
};

function visitPage(path: string) {
	rejectUnexpectedApiRequests();
	cy.intercept('GET', '**/api/config', {
		body: { name: 'LQ.AI', features: { enable_websocket: false } }
	});
	cy.intercept('GET', '**/api/version', { body: { version: 'test' } });
	cy.intercept('GET', '**/api/v1/users/me', { body: user });
	cy.intercept('GET', '**/api/v1/users/me/preferences', { body: { autonomous_enabled: false } });
	cy.intercept('GET', '**/api/v1/chats*', { body: { items: [], next_cursor: null } });
	cy.intercept('GET', '**/api/v1/projects*', { body: [] });
	if (path === '/lq-ai/trust') {
		cy.intercept('GET', '**/api/v1/models', { body: { data: [] } });
		cy.intercept('GET', '**/api/v1/admin/usage*', { body: { rows: [] } });
	}
	cy.visit(path, {
		onBeforeLoad(win) {
			win.localStorage.setItem('lq-ai.shell', 'sidebar');
			win.localStorage.setItem(
				'lq_ai_auth',
				JSON.stringify({ access_token: 'learn-fixture', expires_at: Date.now() + 3600000, user })
			);
		}
	});
}

function visitHow(hash = '') {
	visitPage('/lq-ai/learn/how' + hash);
	cy.get(nav).should('have.attr', 'data-form', 'open');
}

function inList(link: JQuery<HTMLElement>) {
	const box = link.closest('nav').parent()[0].getBoundingClientRect();
	const rect = link[0].getBoundingClientRect();
	expect(rect.top).to.be.at.least(box.top - 1);
	expect(rect.bottom).to.be.at.most(box.bottom + 1);
}

describe('Learn article navigation', () => {
	it('keeps keyboard focus visible while reading and resumes tracking on blur', () => {
		cy.viewport(1440, 500);
		visitHow();
		cy.get(links).first().focus();
		cy.get('#lq-main').scrollTo('bottom', { duration: 0 });
		cy.get(links).last().should('have.attr', 'aria-current', 'location');
		cy.get(links).first().should('have.focus').and(inList);
		cy.get(links).first().blur();
		cy.get(links).last().should(inList);
	});

	it('preserves focus through both layouts and leaves a focused heading alone', () => {
		cy.viewport(1280, 800);
		visitHow('#learn-lifecycle');
		cy.get(links + '[href="#learn-lifecycle"]').should('have.attr', 'aria-current', 'location');
		cy.get(links).first().focus();
		cy.viewport(1279, 800);
		cy.get(nav + ' summary').should('have.focus');
		cy.viewport(1280, 800);
		cy.focused().should('match', links);
		cy.viewport(1279, 800);
		cy.get(nav + ' summary')
			.should('have.focus')
			.click();
		cy.get(links).eq(2).focus();
		cy.viewport(1280, 800);
		cy.get(nav).should('have.attr', 'data-form', 'open');
		cy.get(links).eq(2).should('have.focus');
		cy.get(links).eq(2).click();
		cy.location('hash').should('eq', '#learn-tier');
		cy.get('#learn-tier').should('have.focus');
		cy.viewport(1279, 800);
		cy.get(nav).should('have.attr', 'data-form', 'collapsed');
		cy.get('#learn-tier').should('have.focus');
	});

	for (const name of ['request-lifecycle', 'governed-tool-flow', 'matter-session-flow']) {
		it('scrolls only inside ' + name + ' on load and step changes', () => {
			cy.viewport(1440, 800);
			visitHow();
			const selector = 'iframe[src="/learn/playgrounds/' + name + '.html"]';
			let offset: number;
			cy.get<HTMLIFrameElement>(selector).then(([frame]) => {
				const main = frame.closest('#lq-main')!;
				// Reload off centre, even if native lazy loading already fetched the page.
				frame.loading = 'eager';
				main.scrollTop +=
					frame.getBoundingClientRect().top - main.getBoundingClientRect().top - 230;
				offset = main.scrollTop;
				return new Cypress.Promise<void>((resolve) => {
					frame.addEventListener('load', () => resolve(), { once: true });
					frame.contentWindow!.location.replace(frame.src + '?scroll-test');
				});
			});
			cy.get('#lq-main').should(([main]) => {
				expect(main.scrollTop).to.equal(offset);
			});
			cy.get<HTMLIFrameElement>(selector).then(([frame]) => {
				const doc = frame.contentDocument!;
				expect(doc.URL).to.include('?scroll-test');
				expect(doc.querySelector('#timeline .state-active, #timeline .is-active')).to.exist;
				const next = doc.querySelector<HTMLButtonElement>('#btn-next')!;
				for (let i = 0; i < 30 && !next.disabled; i++) next.click();
				expect(next.disabled).to.equal(true);
			});
			cy.get<HTMLIFrameElement>(selector).should(([frame]) => {
				const doc = frame.contentDocument!;
				const card = doc.querySelector('#timeline .state-active, #timeline .is-active')!;
				const box = card.closest('.timeline-wrap')!;
				expect(box.scrollTop).to.be.greaterThan(0);
				const rect = card.getBoundingClientRect();
				const view = box.getBoundingClientRect();
				expect(rect.top).to.be.at.least(view.top - 1);
				expect(rect.bottom).to.be.at.most(view.bottom + 1);
				expect(frame.closest('#lq-main')!.scrollTop).to.equal(offset);
			});
		});
	}
});

it('links the Trust caveats to the corresponding artefacts', () => {
	cy.viewport(1440, 900);
	visitPage('/lq-ai/trust');
	const card = '[data-testid="trust-artifacts-card"]';
	cy.get(card + ' h3').should('have.text', 'Trust artefacts');
	cy.get(card + ' a').should('have.length', 4);
	cy.get(card + ' a[aria-describedby]')
		.should('have.length', 2)
		.each(($link) => {
			const id = $link.attr('aria-describedby');
			cy.get(card + ' li#' + id)
				.should('be.visible')
				.and('contain.text', $link.text().split(' (opens')[0].trim());
		});
});
