/// <reference types="cypress" />

// P2.3: All chats is a list page at /lq-ai/chats; the chat screen's list column is gone.
const list = '[data-testid="lq-ai-all-chats"]';
const globalLink = 'a[data-nav-id="all-chats"]';
const project = { id: 'matter-1', name: 'Review matter', updated_at: '2026-01-01' };

/**
 * Scrolls to the oldest chat, as a reader would, and checks it is on screen. It is the last row,
 * and on a phone each row also has its matter on a second line, so it starts below the fold.
 */
function showOldestChat() {
	cy.get(list).contains('a', 'Older conversation').scrollIntoView();
	return cy.get(list).contains('a', 'Older conversation').should('be.visible');
}

function visitFixture(
	route = '/lq-ai/chats?id=existing',
	beforeVisit = () => {},
	sticky: string[] = [],
	account = { id: 'user', email: 'user@example.test' }
) {
	const user = {
		...account,
		name: 'Test',
		role: 'member',
		must_change_password: false
	};
	const chat = (id: string) => ({
		id,
		title: id,
		owner_id: user.id,
		project_id: id === 'existing' ? project.id : null,
		sticky_skills: id === 'existing' ? sticky : [],
		created_at: '2026-01-01',
		updated_at: '2026-01-01'
	});
	const chats = [
		chat('existing'),
		...Array.from({ length: 8 }, (_, i) => chat(`recent-${i}`)),
		{ ...chat('Older conversation'), updated_at: '2025-01-01' }
	];
	const page = (items: unknown[]) => ({ items, next_cursor: null });

	// Match API requests without intercepting Vite modules under src/lib/lq-ai/api/.
	cy.intercept({ pathname: '/api/**' }, (req) => {
		const path = new URL(req.url).pathname.replace(/\/$/, '');
		if (req.method === 'POST' && path === '/api/v1/chats') {
			expect(req.body.project_id).to.equal(null);
			const created = chat('fresh');
			chats.unshift(created);
			req.alias = 'createChat';
			return req.reply(201, created);
		}
		if (req.method === 'GET') {
			if (path === '/api/config')
				return req.reply({ name: 'LQ.AI', features: { enable_websocket: false } });
			if (['/api/v1/users/me', '/api/v1/auths'].includes(path)) return req.reply(user);
			if (path === '/api/v1/users/me/preferences') return req.reply({ autonomous_enabled: false });
			if (path === '/api/v1/chats') {
				const scope = new URL(req.url).searchParams.get('project_id');
				return req.reply(page(scope ? chats.filter((c) => c.project_id === scope) : chats));
			}
			if (path === '/api/v1/projects') return req.reply([project]);
			if (path === '/api/v1/projects/matter-1') return req.reply(project);
			// The chat screen reads the chat it opens by id (GET /chats/{id}); it no longer waits
			// for the whole list to find it there.
			const byId = /^\/api\/v1\/chats\/([^/]+)$/.exec(path);
			if (byId) {
				const found = chats.find((c) => c.id === decodeURIComponent(byId[1]));
				return found ? req.reply(found) : req.reply(404, { detail: 'Chat not found' });
			}
			if (path === '/api/v1/playbooks') return req.reply([]);
			if (path === '/api/v1/skills') return req.reply([]);
			if (path === '/api/v1/chats/existing/messages')
				return req.reply(
					page([
						{
							id: 'old-message',
							chat_id: 'existing',
							role: 'user',
							content: 'Old conversation',
							created_at: '2026-01-01'
						}
					])
				);
			// Every other listed chat is empty. A 404 here would close the chat the test just opened.
			const messagesOf = /^\/api\/v1\/chats\/([^/]+)\/messages$/.exec(path);
			if (messagesOf && chats.some((c) => c.id === decodeURIComponent(messagesOf[1])))
				return req.reply(page([]));
			if (path === '/api/v1/models') return req.reply({ data: [] });
			if (path === '/api/v1/admin/bootstrap-status')
				return req.reply({ default_password_active: false });
			if (
				[
					'/api/v1/user-skills',
					'/api/v1/saved-prompts',
					'/api/v1/teams',
					'/api/v1/knowledge-bases'
				].includes(path)
			)
				return req.reply([]);
		}
		return req.reply(404, {});
	});
	beforeVisit();
	cy.visit(route, {
		onBeforeLoad(win) {
			win.localStorage.setItem('token', 'test-token');
			win.localStorage.setItem('locale', 'en-US');
			win.localStorage.setItem(
				'lq_ai_auth',
				JSON.stringify({ access_token: 'test-token', expires_at: Date.now() + 3600000, user })
			);
		}
	});
}

it('prevents Clear filters from racing a pending matter request', () => {
	cy.viewport(1440, 900);
	let release!: () => void;
	const pending = new Cypress.Promise<void>((resolve) => { release = resolve; });
	visitFixture('/lq-ai/chats', () => {
		cy.intercept({ method: 'GET', pathname: '/api/v1/chats', query: { project_id: project.id } },
			(req) => pending.then(() => req.reply({ items: [{ id: 'one', title: 'First', project_id: project.id }], next_cursor: null })));
	});
	cy.get(list).contains('a', 'Older conversation').should('be.visible');
	cy.get('[data-testid="lq-ai-chats-search"]').type('unmatched');
	cy.get('[data-testid="lq-ai-chats-filter-matter"]').click();
	cy.get('[role="option"]').contains(project.name).click();
	cy.contains('button', 'Clear filters').should('be.disabled');
	cy.then(() => release());
	cy.contains('button', 'Clear filters').should('be.enabled').click();
	cy.get(list).contains('a', 'Older conversation').should('be.visible');
	cy.get('[data-testid="lq-ai-new-chat-btn"]').should('be.enabled').and('have.text', 'New chat');
});

it('clears the description and tier when removing privilege', () => {
	cy.viewport(1440, 900);
	visitFixture('/lq-ai/matters/matter-1', () => {
		cy.intercept('GET', '**/api/v1/projects/matter-1', {
			...project, description: 'Prior description', privileged: true, minimum_inference_tier: 2
		});
		cy.intercept('PATCH', '**/api/v1/projects/matter-1', (req) => {
			expect(req.body).to.deep.include({ description: null, minimum_inference_tier: null, privileged: false });
			req.reply({ ...project, ...req.body });
		}).as('saveMatter');
	});
	cy.get('[data-testid="matter-edit-details"]').click();
	cy.get('#mrm-description').clear();
	cy.get('#mrm-privileged').uncheck();
	cy.get('.mrm-form button[type=submit]').click();
	cy.wait('@saveMatter');
	cy.get('[data-testid="matter-edit-details"]').click();
	cy.get('#mrm-description').should('have.value', '');
	cy.get('#mrm-privileged').should('not.be.checked');
});

for (const direct of [true, false]) {
	it(`waits for the selected matter before posting a chat (direct link: ${direct})`, () => {
		cy.viewport(1440, 900);
		let release!: () => void;
		const pending = new Cypress.Promise<void>((resolve) => { release = resolve; });
		const target = { ...project, id: 'matter-2', name: 'Second matter' };
		const button = '[data-testid="lq-ai-new-chat-btn"]';
		visitFixture('/lq-ai/chats?project_id=' + (direct ? target.id : project.id), () => {
			cy.intercept({ method: 'GET', pathname: '/api/v1/projects' }, [project, target]);
			cy.intercept({ method: 'GET', pathname: '/api/v1/chats', query: { project_id: target.id } },
				(req) => pending.then(() => req.reply({ items: [], next_cursor: null })));
			cy.intercept('POST', '**/api/v1/chats', (req) => {
				expect(req.body.project_id).to.equal(target.id);
				req.reply(201, { id: 'second', title: 'New chat', project_id: target.id });
			}).as('targetChat');
		});
		if (!direct) {
			cy.get(button).should('be.enabled').and('contain.text', 'New chat in this matter');
			cy.get('[data-testid="lq-ai-chats-filter-matter"]').click();
			cy.get('[role="option"]').contains(target.name).click();
		}
		cy.get(button).should('be.disabled');
		cy.then(() => release());
		cy.get(button).should('be.enabled').and('contain.text', 'New chat in this matter').click();
		cy.wait('@targetChat');
	});
}

it('keeps the matter input usable on small phones', () => {
	cy.viewport(320, 844);
	visitFixture('/lq-ai/matters/matter-1');
	for (const width of [320, 360, 375, 390]) {
		cy.viewport(width, 844);
		cy.get('[data-testid="matter-start"] textarea').should(($box) => {
			const rect = $box[0].getBoundingClientRect();
			expect(rect.width).to.be.at.least(240);
			expect(rect.right).to.be.at.most(width);
		});
	}
});

for (const width of [390, 1440]) {
	it(`starts a fresh chat and opens All chats at ${width}px`, () => {
		cy.viewport(width, 844);
		const narrow = width === 390;
		function openShell() {
			if (narrow) cy.get('[data-testid="lq-shell-sidebar-open"]').click();
		}
		visitFixture();
		cy.contains('Old conversation').should('be.visible');
		cy.get('[data-testid="lq-ai-composer-input"]').type('Unsent draft');
		cy.get('[data-testid="lq-chat-list-toggle"]').should('not.exist');
		openShell();
		cy.get('[data-nav-id="new"]').click();
		cy.wait('@createChat');
		cy.location('search').should('eq', '?id=fresh');
		cy.get('[data-testid="lq-page-header"] h1').should('contain.text', 'fresh');
		cy.get('[data-testid="lq-ai-composer-input"]').should('have.value', '');
		cy.contains('Old conversation').should('not.exist');

		openShell();
		cy.get('[data-testid="lq-shell-sidebar"]').should('not.contain.text', 'Older conversation');
		cy.get(globalLink).click();
		cy.location('pathname').should('eq', '/lq-ai/chats');
		cy.get('[data-testid="lq-page-header"] h1').should('contain.text', 'All chats');
		showOldestChat();
		cy.get('@createChat.all').should('have.length', 1);
		cy.get(list).contains('a', 'Older conversation').click();
		cy.get('[data-testid="lq-page-header"] h1').should('contain.text', 'Older conversation');

		// A new tab follows the native link without an in-page click.
		cy.visit('/lq-ai/chats?view=all');
		showOldestChat();
	});
}

it('opens exactly one unscoped chat with an unsent, single-use Home draft', () => {
	const text = 'Review the attached NDA & flag risks';
	const input = '[data-testid="lq-ai-composer-input"]';
	const posts: string[] = [];
	visitFixture('/lq-ai', () => {
		cy.intercept('POST', '**/api/v1/**', (req) => {
			// Open WebUI renews its session and synchronizes the time zone on each page load.
			const path = new URL(req.url).pathname;
			if (!path.startsWith('/api/v1/auths/')) posts.push(path);
		});
	});
	cy.get('[data-testid="lq-home-start"] ' + input).type(text);
	cy.get('[data-testid="lq-home-start"] [data-testid="lq-ai-send-btn"]').click();
	cy.wait('@createChat').its('request.body.project_id').should('be.null');
	cy.location('search').should('eq', '?id=fresh');
	cy.get('[data-testid="lq-page-header"] h1').should('contain.text', 'fresh');
	cy.get(input).should('have.value', text);
	cy.reload();
	cy.get('[data-testid="lq-page-header"] h1').should('contain.text', 'fresh');
	cy.get(input).should('have.value', '');
	cy.then(() => expect(posts).to.deep.equal(['/api/v1/chats']));
});

it('remembers dismissal for only this account and returns focus to the Home input', () => {
	const card = '[data-testid="lq-home-checklist"]';
	visitFixture('/lq-ai');
	cy.get('[data-testid="lq-home-checklist-hide"]').click();
	cy.get(card).should('not.exist');
	cy.get('[data-testid="lq-home-start"] textarea').should('be.focused');
	cy.reload();
	cy.get('[data-testid="lq-home-chats"] a.chat-row').should('exist');
	cy.get(card).should('not.exist');
	visitFixture('/lq-ai', () => {}, [], { id: 'second', email: 'second@example.test' });
	cy.get(card).should('exist');
});

it('keeps a long greeting and the Home input within the phone column', () => {
	const email = 'long'.repeat(24) + '@example.test';
	cy.viewport(320, 844);
	visitFixture('/lq-ai', () => {}, [], { id: 'user', email });
	cy.get('.lq-home-welcome h1').should('contain.text', email);
	for (const width of [320, 360, 375, 390]) {
		cy.viewport(width, 844);
		cy.get('#lq-main').should(($main) => {
			const main = $main[0];
			const box = main.querySelector('[data-testid="lq-home-start"] textarea')!;
			const rect = box.getBoundingClientRect();
			expect(main.scrollWidth).to.be.at.most(main.clientWidth + 1);
			expect(rect.width).to.be.at.least(240);
			expect(rect.left).to.be.at.least(main.getBoundingClientRect().left);
			expect(rect.right).to.be.at.most(width);
		});
	}
});

it('opens All chats through the Home card on a compact screen', () => {
	cy.viewport(390, 844);
	visitFixture('/lq-ai');
	cy.intercept('GET', '**/api/v1/skills', { statusCode: 503, body: {} });
	cy.get('[data-testid="lq-home-all-chats"]').should('have.text', 'All chats').click();
	showOldestChat();
});

it('distinguishes a pending list, a failed list and a successful empty list', () => {
	cy.viewport(1440, 900);
	visitFixture('/lq-ai/playbooks');
	cy.get('[data-testid="lq-playbooks-empty"]').should('be.visible');
	let release: () => void;
	const pending = new Cypress.Promise<void>((resolve) => {
		release = resolve;
	});
	cy.intercept({ pathname: '/api/v1/chats', query: { limit: '100' }, times: 1 }, (req) =>
		pending.then(() => req.reply(503, {}))
	);
	cy.get(globalLink).click();
	cy.get(list).contains('Loading chats').should('be.visible');
	cy.get(list).should('not.contain.text', 'No chats yet');
	cy.then(() => release());
	cy.get(list).find('[role="alert"]').should('contain.text', "Couldn't load chats");
	cy.get(list).should('not.contain.text', 'No chats yet');
	cy.intercept(
		{ pathname: '/api/v1/chats', query: { limit: '100' } },
		{ items: [], next_cursor: null }
	);
	cy.get('[data-testid="lq-ai-chats-retry"]').click();
	cy.get('[data-testid="lq-ai-chats-empty"]').should('contain.text', 'No chats yet');
});

it('filters to a matter and back to every chat', () => {
	cy.viewport(1440, 900);
	visitFixture('/lq-ai/chats?view=all');
	cy.get(list).contains('a', 'Older conversation').should('be.visible');
	cy.get('[data-testid="lq-ai-chats-filter-matter"]').click();
	cy.get('[role="option"]').contains(project.name).click();
	cy.get(list).contains('a', 'existing').should('be.visible');
	cy.get(list).should('not.contain.text', 'Older conversation');
	cy.get('[data-testid="lq-ai-new-chat-btn"]').should('contain.text', 'New chat in this matter');
	cy.get('[data-testid="lq-ai-chats-filter-matter"]').click();
	cy.get('[role="option"]').contains(/^All$/).click();
	cy.get(list).contains('a', 'Older conversation').should('be.visible');
	cy.get('[data-testid="lq-ai-new-chat-btn"]').should('have.text', 'New chat');
});

for (const route of ['/lq-ai/chats?project_id=matter-1', '/lq-ai/matters/matter-1']) {
	it(`lists only this matter's chats on ${route} and every chat on All chats`, () => {
		cy.viewport(390, 844);
		visitFixture(route);
		const where = route.startsWith('/lq-ai/matters') ? '[data-testid="matter-chats"]' : list;
		cy.get(where).contains('a', 'existing').should('be.visible');
		cy.get(where).should('not.contain.text', 'Older conversation');
		cy.get('[data-testid="lq-shell-sidebar-open"]').click();
		cy.get(globalLink).click();
		showOldestChat().click();
		cy.get('[data-testid="lq-page-header"] h1').should('contain.text', 'Older conversation');
	});
}

it('ignores a pending matter list after All chats has loaded', () => {
	cy.viewport(1440, 900);
	let release: () => void;
	const pending = new Cypress.Promise<void>((resolve) => {
		release = resolve;
	});
	visitFixture('/lq-ai/chats?project_id=matter-1', () => {
		cy.intercept({ pathname: '/api/v1/chats', query: { project_id: project.id } }, (req) =>
			pending.then(() => req.reply({ items: [], next_cursor: null }))
		).as('oldList');
	});
	cy.get(list).contains('Loading chats').should('be.visible');
	cy.get(globalLink).click();
	cy.get(list).contains('a', 'Older conversation').should('be.visible');
	cy.then(() => release());
	cy.wait('@oldList');
	cy.get(list).contains('a', 'Older conversation').click();
	cy.get('[data-testid="lq-page-header"] h1').should('contain.text', 'Older conversation');
});

it('opens the conversation named by each Home recent chat link', () => {
	cy.viewport(390, 844);
	visitFixture('/lq-ai');
	for (const id of ['existing', 'recent-2']) {
		cy.get('[data-testid="lq-ai-recent-activity"]').contains('a.chat-row', id).click();
		cy.location('search').should('eq', '?id=' + id);
		cy.get('[data-testid="lq-page-header"] h1').should('contain.text', id);
		cy.go('back');
	}
});

it('opens the skill list and saved prompts from the message box + button, in one capped region above it', () => {
	cy.viewport(1040, 1300);
	visitFixture();
	cy.contains('Old conversation').should('be.visible');
	cy.get('[data-testid="lq-shell-sidebar-open"]').click();
	cy.get('[data-nav-id="new"]').click();
	cy.wait('@createChat');
	cy.location('search').should('eq', '?id=fresh');
	for (const [width, height] of [
		[1040, 1300],
		[390, 844],
		[1440, 900]
	]) {
		cy.viewport(width, height);
		// P2.1a (C12): no Skills or Saved prompts panel stands above the box until + opens it.
		cy.get('[data-testid="lq-ai-composer"]').within(() => {
			cy.get('[data-testid="lq-ai-skill-picker"]').should('not.exist');
			cy.get('[data-testid="lq-ai-saved-prompts"]').should('not.exist');
		});
		cy.get('[data-testid="lq-ai-composer-add"]').click();
		cy.get('[data-testid="lq-ai-composer-add-skills"]').click();
		// Focus goes to what + opened.
		cy.get('[data-testid="lq-ai-skill-picker-search"]').should('be.focused');
		cy.get('[data-testid="lq-ai-composer-add"]').click();
		cy.get('[data-testid="lq-ai-composer-add-prompts"]').click();
		cy.get('[data-testid="lq-ai-saved-prompts-new"]').should('be.focused');
		// One picker at a time: opening the prompts closed the skill list.
		cy.get('[data-testid="lq-ai-skill-picker"]').should('not.exist');
		cy.get('[data-testid="lq-ai-composer"]').should(($composer) => {
			const box = (id: string) =>
				$composer.find(`[data-testid="lq-ai-${id}"]`)[0].getBoundingClientRect();
			const extras = box('composer-extras'),
				messageBox = box('message-box');
			expect(messageBox.top - extras.bottom).to.equal(8);
			// The region is capped, so the box and Send stay in view.
			expect(extras.height).to.be.at.most(Math.min(0.4 * height, 384) + 1);
			const model = box('model-picker-toggle');
			const send = box('send-btn');
			for (const control of [model, send]) {
				expect(control.width).to.be.greaterThan(0);
				expect(control.height).to.be.greaterThan(0);
				expect(control.left).to.be.at.least(0);
				expect(control.right).to.be.at.most(width);
				expect(control.bottom).to.be.at.most(height);
			}
			expect(model.top + model.height / 2).to.be.closeTo(send.top + send.height / 2, 1);
		});
		cy.get('[data-testid="lq-ai-saved-prompts-toggle"]').click();
		cy.get('[data-testid="lq-ai-composer-input"]').should('be.focused');
		cy.get('[data-testid="lq-ai-saved-prompts"]').should('not.exist');
		// Escape closes the open picker; the draft and the caret in it are kept.
		cy.get('[data-testid="lq-ai-composer-input"]').type('ac{leftArrow}');
		cy.get('[data-testid="lq-ai-composer-add"]').click();
		cy.get('[data-testid="lq-ai-composer-add-skills"]').click();
		cy.get('[data-testid="lq-ai-skill-picker-search"]').should('be.focused').type('{esc}');
		cy.get('[data-testid="lq-ai-skill-picker"]').should('not.exist');
		cy.get('[data-testid="lq-ai-composer-input"]')
			.should('be.focused')
			.and('have.value', 'ac')
			.and('have.prop', 'selectionStart', 1);
		cy.get('[data-testid="lq-ai-composer-input"]').clear();
	}
});

it('shows persisted skills on reopening and removes them when switched off', () => {
	cy.viewport(1440, 900);
	visitFixture(undefined, undefined, ['nda-review']);
	const skills = '[data-testid="lq-chat-details-skills"]';
	cy.get(skills).should('contain.text', 'nda-review').and('not.contain.text', 'No skills on');
	cy.get('[data-testid="lq-ai-sticky-toggle"]').should('have.attr', 'aria-checked', 'true');
	cy.get('[data-testid="lq-ai-sticky-toggle"]').click();
	cy.get(skills).should('not.contain.text', 'nda-review').and('contain.text', 'No skills on');
});

it('restores routing disclosure when Model and data scrolls away or receipts open', () => {
	cy.viewport(1440, 800);
	visitFixture(undefined, () => {
		cy.intercept('GET', '**/api/v1/models', {
			data: [{
				id: 'smart', object: 'model', owned_by: 'lq-ai', lq_ai_kind: 'alias',
				lq_ai_resolves_to: 'local/selected', routed_inference_tier: 1
			}]
		});
		cy.intercept('GET', '**/chats/existing/messages?*', {
			items: [{
				id: 'answer', chat_id: 'existing', role: 'assistant', content: 'Example',
				routed_provider: 'previous-provider', routed_inference_tier: 2, created_at: '2026-01-01'
			}],
			next_cursor: null
		});
	}, Array.from({ length: 45 }, (_, i) => 'a-long-skill-name-' + i));

	const target = '[data-testid="lq-ai-model-picker-resolution"]';
	const footer = '[data-testid="lq-ai-chat-status-slot"]';
	const sidebar = '.lq-right-sidebar-body';
	const details = '[data-testid="lq-chat-details-model"]';
	function expectFallback() {
		cy.get(target).should('be.visible').and('contain.text', 'local/selected');
		cy.get(footer).should('be.visible').and('contain.text', 'previous-provider');
	}
	function showDetails() {
		cy.get(sidebar).scrollTo('bottom');
		cy.get(details).should('be.visible').and('contain.text', 'previous-provider');
		cy.get(target).should('not.exist');
		cy.get(footer).should('not.be.visible');
	}
	cy.get(details).should('exist');
	expectFallback();
	showDetails();
	cy.get(sidebar).scrollTo('top');
	expectFallback();
	showDetails();
	cy.get('[data-testid="lq-ai-receipts-toggle"]').click();
	expectFallback();
});

it('keeps a direct model tier and the entire dropdown in view on a phone', () => {
	const id = 'provider/very-long-model-identifier-with-version-and-region';
	cy.viewport(375, 812);
	visitFixture(undefined, () => {
		cy.intercept('GET', '**/api/v1/models', {
			data: [{ id, object: 'model', owned_by: 'provider', lq_ai_kind: 'provider_native', routed_inference_tier: 2 }]
		});
	});
	for (const width of [375, 320]) {
		cy.viewport(width, 812);
		const toggle = '[data-testid="lq-ai-model-picker-toggle"]';
		cy.get(toggle).should('have.attr', 'title', id);
		cy.get(toggle).should(($button) => {
			const button = $button[0].getBoundingClientRect();
			const tier = $button.find('[data-testid="lq-ai-model-picker-tier"]')[0];
			expect(tier.textContent?.trim()).to.equal('Tier 2');
			expect(tier.getBoundingClientRect().right).to.be.at.most(button.right);
		});
		cy.get(toggle).click();
		cy.get('[data-testid="lq-ai-model-picker-dropdown"]').should(($menu) => {
			const rect = $menu[0].getBoundingClientRect();
			const bounds = $menu.closest('.chat-conversation')[0].getBoundingClientRect();
			expect(rect.left).to.be.at.least(Math.max(0, bounds.left));
			expect(rect.right).to.be.at.most(Math.min(width, bounds.right));
		});
		cy.get(toggle).click();
	}
});

it('keeps a pending saved prompt locked across close and reopen', () => {
	let release: () => void;
	const waiting = new Promise<void>((resolve) => (release = resolve));
	let requests = 0;
	visitFixture(undefined, () => {
		cy.intercept('POST', '**/api/v1/saved-prompts', async (req) => {
			requests++;
			await waiting;
			req.reply(201, { ...req.body, id: 'saved' });
		}).as('savePrompt');
	});
	function openPrompts() {
		cy.get('[data-testid="lq-ai-composer-add"]').click();
		cy.get('[data-testid="lq-ai-composer-add-prompts"]').click();
	}
	openPrompts();
	cy.get('[data-testid="lq-ai-saved-prompts-new"]').click();
	cy.get('[data-testid="lq-ai-saved-prompt-name"]').type('Summary');
	cy.get('[data-testid="lq-ai-saved-prompt-text"]').type('Summarize this');
	const save = '[data-testid="lq-ai-saved-prompt-save"]';
	cy.get(save).click();
	cy.get(save).should('be.disabled');
	cy.get('[data-testid="lq-ai-saved-prompts-toggle"]').click();
	cy.get(save).should('not.be.visible');
	openPrompts();
	cy.get(save).should('be.visible').and('be.disabled');
	cy.then(() => release());
	cy.wait('@savePrompt');
	cy.get('[data-testid="lq-ai-saved-prompt-editor"]').should('not.exist');
	cy.then(() => expect(requests).to.equal(1));
});

it('centers a shared reading column and keeps each message aligned within it', () => {
	cy.viewport(1040, 1300);
	const messages = [
		{ id: 'question', role: 'user', content: 'When is the notice due?' },
		{ id: 'answer', role: 'assistant', content: 'Within thirty days.' },
		{
			id: 'refused',
			role: 'assistant',
			kind: 'refusal',
			content: '',
			requested_tier: 'T3',
			enforced_tier: 'T2'
		}
	];
	visitFixture('/lq-ai/chats?id=existing', () => {
		cy.intercept('GET', '**/chats/existing/messages?*', {
			items: messages.map((m) => ({ ...m, chat_id: 'existing', created_at: '2026-01-01' })),
			next_cursor: null
		});
	});
	cy.get('[data-testid="refusal-bubble"]').should('exist');
	for (const width of [1040, 390, 1440]) {
		cy.viewport(width, 900);
		cy.get('[data-testid="lq-ai-message-list"]').should(($list) => {
			const viewport = $list[0];
			const padding = getComputedStyle(viewport);
			const left =
				viewport.getBoundingClientRect().left +
				viewport.clientLeft +
				parseFloat(padding.paddingLeft);
			const available =
				viewport.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight);
			const measure = Math.min(
				available,
				48 * parseFloat(getComputedStyle(viewport.ownerDocument.documentElement).fontSize)
			);
			const column = viewport.firstElementChild!.getBoundingClientRect();
			expect(column.width).to.be.closeTo(measure, 1);
			expect(column.left - left).to.be.closeTo((available - measure) / 2, 1);
			for (const msg of messages) {
				const row = $list.find(`[data-testid="lq-ai-message-${msg.id}"]`)[0];
				const bubble = row.firstElementChild!.getBoundingClientRect();
				if (msg.role === 'user') expect(bubble.right).to.be.closeTo(column.right, 1);
				else expect(bubble.left).to.be.closeTo(column.left, 1);
			}
		});
	}
});

function luminance(color: string): number {
	const rgb = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
	expect(rgb, 'opaque colour').to.exist;
	const [r, g, b] = rgb!.slice(1).map((channel) => {
		const c = Number(channel) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first: string, second: string): number {
	const a = luminance(first);
	const b = luminance(second);
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

for (const theme of ['light', 'dark']) {
	it(`distinguishes a Markdown blockquote in an assistant reply in ${theme}`, () => {
		const quote = 'Bring the updated notes to the meeting';
		visitFixture('/lq-ai/chats?id=existing', () => {
			cy.intercept('GET', '**/api/v1/users/me/preferences', {
				appearance_theme: theme,
				autonomous_enabled: false
			});
			cy.intercept('GET', '**/chats/existing/messages?*', {
				items: [
					{
						id: 'answer',
						chat_id: 'existing',
						role: 'assistant',
						created_at: '2026-01-01',
						content: `The handover includes this instruction:\n\n> ${quote}\n\nKeep a copy for the file.`
					}
				],
				next_cursor: null
			});
		});
		cy.get('html').should('have.attr', 'data-lq-theme', theme);
		cy.get('[data-testid="lq-ai-message-answer"] blockquote')
			.should('be.visible')
			.and('contain.text', quote)
			.and(($quote) => {
				const style = getComputedStyle($quote[0]);
				expect(parseFloat(style.borderInlineStartWidth), 'quote rule width').to.be.at.least(3);
				expect(
					contrast(style.borderInlineStartColor, style.backgroundColor),
					'rule contrast'
				).to.be.at.least(3);
				const text = getComputedStyle($quote.find('p')[0]).color;
				expect(contrast(text, style.backgroundColor), 'quote text contrast').to.be.at.least(4.5);
			});
	});

	it(`shows the Keep skills on thumb in both states in ${theme}`, () => {
		visitFixture('/lq-ai/chats?id=existing', () => {
			cy.intercept('GET', '**/api/v1/users/me/preferences', {
				appearance_theme: theme,
				autonomous_enabled: false
			});
		});
		cy.get('html').should('have.attr', 'data-lq-theme', theme);
		// Wait for the active chat before deciding whether its sidebar needs opening.
		cy.contains('Old conversation').should('be.visible');
		const sidebarButton = '[data-testid="lq-page-header-sidebar-toggle"]';
		cy.get(sidebarButton).should('have.attr', 'aria-expanded').then((expanded) => {
			if (expanded !== 'true') cy.get(sidebarButton).click();
		});
		cy.get('[data-testid="lq-right-sidebar"]').should('be.visible');
		const toggle = '[data-testid="lq-right-sidebar"] [data-testid="lq-ai-sticky-toggle"]';
		for (const checked of [false, true]) {
			if (checked) cy.get(toggle).click();
			cy.get(toggle).should(($toggle) => {
				expect($toggle.attr('aria-checked')).to.equal(String(checked));
				const track = getComputedStyle($toggle[0]).backgroundColor;
				const thumb = getComputedStyle($toggle.find('.lq-switch-thumb')[0]).backgroundColor;
				expect(contrast(track, thumb), 'thumb against track').to.be.at.least(3);
			});
		}
	});
}
