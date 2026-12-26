/// <reference types="cypress" />

/**
 * All chats on a phone shows each chat's matter on a second line under its title, so two
 * chats with the same title can be told apart without scrolling sideways (Joel's review of
 * #870). The desktop table keeps its Matter column. Fully mocked: no backend.
 */
import { rejectUnexpectedApiRequests } from '../support/mocked-api';

const user = { id: 'owner', display_name: 'Reviewer', role: 'admin', must_change_password: false };

const orchid = {
	id: 'orchid',
	name: 'Orchid lease review',
	owner_id: user.id,
	privileged: false,
	archived_at: null,
	updated_at: '2026-01-12T08:00:00Z'
};
const harbour = {
	id: 'harbour',
	name: 'North Harbour disclosure timetable and supporting documents for the board',
	owner_id: user.id,
	privileged: true,
	minimum_inference_tier: 1,
	archived_at: null,
	updated_at: '2026-01-12T08:00:00Z'
};

const willow = {
	...orchid,
	id: 'willow',
	name: 'Willow estate',
	archived_at: '2026-01-12T08:00:00Z'
};

const chats = [
	{
		id: 'chat-orchid',
		title: 'New chat',
		project_id: 'orchid',
		archived_at: null,
		updated_at: '2026-01-12T09:00:00Z'
	},
	{
		id: 'chat-harbour',
		title: 'New chat',
		project_id: 'harbour',
		archived_at: null,
		updated_at: '2026-01-12T08:30:00Z'
	},
	{
		id: 'chat-willow',
		title: 'Estate',
		project_id: willow.id,
		archived_at: null,
		updated_at: '2026-01-11T08:30:00Z'
	},
	{
		id: 'chat-none',
		title: 'Notice review',
		project_id: null,
		archived_at: null,
		updated_at: '2026-01-11T08:00:00Z'
	},
	// A matter the caller cannot see: the list must say so and nothing more.
	{
		id: 'chat-gone',
		title: 'Board minutes',
		project_id: 'not-yours',
		archived_at: null,
		updated_at: '2020-09-28T12:00:00Z'
	}
];

const table = '[data-testid="lq-ai-chats-table"]';
const row = '[data-testid="lq-ai-chat-row"]';
const phoneMatter = '[data-testid="lq-ai-chat-phone-matter"]';

function visit(width: number, height: number, theme: 'light' | 'dark' = 'light') {
	rejectUnexpectedApiRequests();
	cy.intercept('GET', '**/api/config', {
		body: { name: 'LQ.AI', features: { enable_websocket: false } }
	});
	cy.intercept('GET', '**/api/version', { body: { version: 'test' } });
	cy.intercept('GET', '**/api/v1/users/me', { body: user });
	cy.intercept('GET', '**/api/v1/users/me/preferences', { body: { autonomous_enabled: false } });
	cy.intercept('GET', '**/api/v1/projects*', (req) => {
		req.reply(req.query.archived === 'true' ? [willow] : [orchid, harbour]);
	});
	cy.intercept('GET', '**/api/v1/chats*', { body: { items: chats, next_cursor: null } });
	cy.viewport(width, height);
	cy.visit('/lq-ai/chats', {
		onBeforeLoad(win) {
			win.localStorage.setItem(
				'lq_ai_auth',
				JSON.stringify({ user, access_token: 'fixture', expires_at: Date.now() + 3600000 })
			);
			win.localStorage.setItem('lq-ai.theme', theme);
		}
	});
	cy.get(table).should('be.visible');
	cy.get(row).should('have.length', chats.length);
}

function rowFor(id: string) {
	return cy.get(`${row}[data-chat-id="${id}"]`);
}

/** The chat screen the row opens: enough of its reads to land and show the chat. */
function mockChatScreen(chat: (typeof chats)[number]) {
	cy.intercept('GET', `**/api/v1/chats/${chat.id}`, { body: chat });
	cy.intercept('GET', `**/api/v1/chats/${chat.id}/messages*`, {
		body: { items: [], next_cursor: null }
	});
	cy.intercept('GET', `**/api/v1/chats/${chat.id}/ledger*`, {
		body: { chat_id: chat.id, entries: [], gates: [] }
	});
	cy.intercept('GET', `**/api/v1/chats/${chat.id}/run-profiles*`, {
		body: { chat_id: chat.id, project_id: chat.project_id, profiles: [], active_run: null }
	});
	if (chat.project_id === 'orchid')
		cy.intercept('GET', '**/api/v1/projects/orchid', { body: orchid });
	if (chat.project_id === 'harbour')
		cy.intercept('GET', '**/api/v1/projects/harbour', { body: harbour });
	cy.intercept('GET', '**/api/v1/saved-prompts*', { body: [] });
	cy.intercept('GET', '**/api/v1/models*', { body: { data: [] } });
	cy.intercept('GET', '**/api/v1/skills*', { body: [] });
	cy.intercept('GET', '**/api/v1/skills/autocomplete*', { body: [] });
}

/** The element's text, whitespace collapsed, is exactly `text`. */
function textIs(text: string) {
	return ($el: JQuery<HTMLElement>) => {
		expect($el.text().replace(/\s+/g, ' ').trim()).to.equal(text);
	};
}

function expectInside(width: number, height: number) {
	return ($el: JQuery<HTMLElement>) => {
		const rect = $el[0].getBoundingClientRect();
		expect(rect.left, 'left edge').to.be.at.least(0);
		expect(rect.right, 'right edge').to.be.at.most(width);
		expect(rect.bottom, 'bottom edge').to.be.at.most(height);
	};
}

function expectFullDateInCell() {
	// An older chat includes the year. The full date must fit in its own cell.
	rowFor('chat-gone')
		.find('td time')
		.should('be.visible')
		.and(($time) => {
			expect($time.text()).to.match(/^\d{2} Sept? 2020$/);
			const date = $time[0].getBoundingClientRect();
			const cell = $time.closest('td')[0].getBoundingClientRect();
			expect(date.left, 'date starts inside Updated').to.be.at.least(cell.left - 1);
			expect(date.right, 'date ends inside Updated').to.be.at.most(cell.right + 1);
			expect(date.top, 'date top').to.be.at.least(cell.top - 1);
			expect(date.bottom, 'date bottom').to.be.at.most(cell.bottom + 1);
		});
}

describe('All chats on a phone', () => {
	for (const [width, height] of [
		[320, 640],
		[390, 844]
	] as const) {
		describe(`at ${width} px`, () => {
			it('fits the screen and shows each chat’s matter under its title', () => {
				visit(width, height);
				// Nothing to scroll sideways: not the table's frame, not the page.
				cy.get('.lq-table-frame').should(($frame) => {
					expect($frame[0].scrollWidth).to.be.at.most($frame[0].clientWidth + 1);
				});
				cy.document().should((doc) => {
					expect(doc.documentElement.scrollWidth).to.be.at.most(width);
				});
				// The Matter column gives way to the second line.
				cy.contains(`${table} thead th`, 'Matter').should('not.be.visible');

				rowFor('chat-orchid')
					.find(phoneMatter)
					.should('be.visible')
					.and(textIs('Orchid lease review'));
				// A long matter name wraps in full, with the privileged pill, inside the screen.
				rowFor('chat-harbour')
					.find(phoneMatter)
					.should('be.visible')
					.and('contain.text', 'Privileged')
					.and(expectInside(width, Infinity))
					.find('.lq-chats-matter-name')
					.should('be.visible')
					.and(($name) => {
						// An ellipsis still leaves the full name in the DOM.
						const name = $name[0];
						expect(name.textContent).to.equal(harbour.name);
						expect(name.scrollWidth, 'name wraps').to.be.at.most(name.clientWidth + 1);
						expect(name.scrollHeight, 'all lines fit').to.be.at.most(name.clientHeight + 1);
					});
				rowFor('chat-none').find(phoneMatter).should(textIs('No matter'));
				// A matter the caller cannot see is named only as unavailable.
				rowFor('chat-gone').find(phoneMatter).should(textIs('Matter not available'));
				cy.get(phoneMatter).each(($line) => expectInside(width, Infinity)($line));

				// Read out once: the matter is in the row's header cell, and the hidden column
				// cell is not exposed.
				rowFor('chat-orchid').find('th[scope="row"]').should('contain.text', 'Orchid lease review');
				rowFor('chat-orchid').find('td.lq-chats-matter-col').should('not.be.visible');

				// The last row is reachable on screen.
				cy.get(row).last().scrollIntoView();
				cy.get(row).last().should(expectInside(width, height));
				expectFullDateInCell();
			});

			it('opens the right “New chat” when picked by its matter', () => {
				visit(width, height);
				for (const chat of [chats[1], chats[0]]) {
					const matter = chat.project_id === 'orchid' ? orchid.name : harbour.name;
					mockChatScreen(chat);
					cy.contains(phoneMatter, matter)
						.closest(row)
						.find('a')
						.should('have.text', 'New chat')
						.click();
					cy.location('search').should('eq', `?id=${chat.id}`);
					cy.go('back');
					cy.get(table).should('be.visible');
				}
			});
		});
	}

	it('draws the second line in each theme at 320 px', () => {
		const colours: string[] = [];
		for (const theme of ['light', 'dark'] as const) {
			visit(320, 640, theme);
			cy.get('html').should('have.attr', 'data-lq-theme', theme);
			rowFor('chat-orchid')
				.find(`${phoneMatter} .lq-chats-matter-name`)
				.should('be.visible')
				.then(($name) => {
					colours.push(getComputedStyle($name[0]).color);
				});
			rowFor('chat-gone').scrollIntoView();
			rowFor('chat-gone')
				.find(phoneMatter)
				.should('be.visible')
				.and(textIs('Matter not available'))
				.and(($line) => {
					// The full text can be in the DOM but clipped by the row header.
					const line = $line[0];
					expect(line.scrollWidth, 'unavailable label fits').to.be.at.most(line.clientWidth + 1);
					expect(line.scrollHeight, 'all lines fit').to.be.at.most(line.clientHeight + 1);
				});
		}
		// The line takes the theme's own text colour, not one fixed for light.
		cy.wrap(colours).should(($c) => expect($c[0]).not.to.equal($c[1]));
	});
});

describe('All chats on a desktop', () => {
	it('keeps the matter name and status out of the wrapper tooltip read by Orca', () => {
		visit(1440, 900);
		const label = 'td.lq-chats-matter-col .lq-chats-matter';
		rowFor('chat-harbour').find(label).should('have.attr', 'title', 'Tier 1 only');
		rowFor('chat-harbour').find(label).should('contain.text', 'Privileged');
		rowFor('chat-willow').find(label).should('not.have.attr', 'title');
		rowFor('chat-willow').find(label).should('contain.text', '(archived)');
		for (const matter of [harbour, willow]) {
			rowFor(`chat-${matter.id}`)
				.find(`${label} .lq-chats-matter-name`)
				.should('have.text', matter.name)
				.and('have.attr', 'title', matter.name);
		}
	});

	it('keeps the Matter column and shows no second line', () => {
		visit(1440, 900);
		cy.contains(`${table} thead th`, 'Matter').should('be.visible');
		rowFor('chat-orchid')
			.find('td.lq-chats-matter-col')
			.should('be.visible')
			.and('contain.text', 'Orchid lease review');
		rowFor('chat-gone')
			.find('td.lq-chats-matter-col')
			.should('contain.text', 'Matter not available');
		cy.get(phoneMatter).should('not.be.visible');
		expectFullDateInCell();
	});
});
