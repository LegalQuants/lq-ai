/**
 * Wave A chrome smoke test.
 *
 * Exercises the visual foundation end-to-end: log in, see the left
 * sidebar's navigation (ADR 0045 §6; it replaced the top bar and tab row in
 * the sidebar cutover), see that the top bar's self-hosted pill and command-K
 * hint are gone, open Customise and move between its tabs. Check the
 * empty Matters link and the routing details of a known chat reply.
 *
 * Run requires a live stack:
 *   docker compose up -d
 *   docker compose exec api python -m app.cli reset-admin-password
 *   (note the printed password; export LQAI_ADMIN_PASSWORD or update env)
 *   cd web && npx cypress run --spec 'cypress/e2e/wave-a-chrome.cy.ts'
 */
describe('Wave A — LQ.AI chrome', () => {
  beforeEach(() => {
    cy.visit('/lq-ai/login');
    cy.get('input[type="email"]').type(Cypress.env('LQAI_ADMIN_EMAIL') || 'admin@lq.ai');
    cy.get('input[type="password"]').type(Cypress.env('LQAI_ADMIN_PASSWORD') || 'LQ-AI-smoke-test-Pw1!', { log: false });
    cy.get('button[type="submit"]').click();
    cy.location('pathname', { timeout: 15000 }).should('eq', '/lq-ai');
  });

  const nav = '[data-testid="lq-shell-sidebar"] nav[aria-label="Primary"]';

  it('renders the sidebar with role-aware visibility', () => {
    cy.get(nav).within(() => {
      for (const id of ['new', 'home', 'tabular', 'customise', 'all-matters', 'all-chats'])
        cy.get(`[data-nav-id="${id}"]`).should('be.visible');
      // Customise is one row (C21); its areas are the Customise page's tabs, not sidebar rows.
      for (const id of ['skills', 'knowledge', 'playbooks', 'saved-prompts'])
        cy.get(`[data-nav-id="${id}"]`).should('not.exist');
      for (const id of ['learn', 'trust', 'account']) cy.get(`[data-nav-id="${id}"]`).should('be.visible');
      cy.get('[data-nav-id="admin"]').should('be.visible'); // visible because we logged in as admin
      cy.get('[data-nav-id="labs"]').should('not.exist'); // Automations is off for a fresh admin
    });
  });

  it('has no top bar, tab row or self-hosted pill', () => {
    cy.get('[data-testid="lq-shell-sidebar"]').should('be.visible');
    cy.get('.lq-topbar').should('not.exist');
    cy.get('.lq-tabbar').should('not.exist');
    cy.get('[role="tablist"]').should('not.exist');
    // The top bar's self-hosted pill is gone; Home's trust panel keeps its own, in the page.
    cy.get('[data-testid="lq-shell-sidebar"]').should('not.contain.text', 'self-hosted');
    cy.get('.lq-chrome').should('not.exist');
    cy.contains('⌘K').should('not.exist');
  });

  it('opens Customise on Skills and moves between its tabs (P2.4a)', () => {
    const tabs = 'nav[aria-label="Customise sections"]';
    cy.get(`${nav} a[data-nav-id="customise"]`).click();
    cy.url().should('include', '/lq-ai/skills');
    cy.get(`${nav} a[data-nav-id="customise"]`).should('have.attr', 'aria-current', 'page');
    cy.get('[data-testid="lq-page-header"] h1').should('have.text', 'Customise');
    cy.get(`${tabs} a[data-customise-tab="skills"]`).should('have.attr', 'aria-current', 'page');
    cy.get(`${tabs} a[data-customise-tab="knowledge"]`).click();
    cy.url().should('include', '/lq-ai/knowledge');
    cy.get(`${tabs} a[data-customise-tab="knowledge"]`).should('have.attr', 'aria-current', 'page');
    cy.get(`${nav} a[data-nav-id="customise"]`).should('have.attr', 'aria-current', 'page');
  });

  it('underlines the New matter link in the empty sidebar message', () => {
    cy.intercept('GET', '**/api/v1/projects*', { body: [] });
    cy.visit('/lq-ai');
    cy.get('[data-testid="lq-shell-matters-empty"] a')
      .should('be.visible')
      .and('have.css', 'text-decoration-line', 'underline');
  });

  it('shows the last reply’s provider and tier without claiming audit health', () => {
    // On a phone the desktop Model and data panel cannot hide the footer.
    cy.viewport(390, 844);
    const chat = { id: 'chrome', title: 'Routing example', project_id: null, archived_at: null };
    cy.intercept('GET', '**/api/v1/chats/chrome', { body: chat });
    cy.intercept('GET', '**/api/v1/chats/chrome/messages/answer/citations', { body: [] });
    cy.intercept('GET', '**/api/v1/chats/chrome/messages/answer/sources', { body: [] });
    cy.intercept('GET', '**/api/v1/chats/chrome/messages*', {
      body: {
        items: [{
          id: 'answer', chat_id: chat.id, role: 'assistant', content: 'Example',
          routed_provider: 'example-provider', routed_inference_tier: 2, created_at: '2026-01-01'
        }],
        next_cursor: null
      }
    });
    cy.intercept('GET', '**/api/v1/chats/chrome/ledger*', {
      body: { chat_id: chat.id, entries: [], gates: [] }
    });
    cy.intercept('GET', '**/api/v1/chats/chrome/run-profiles*', {
      body: { chat_id: chat.id, project_id: null, profiles: [], active_run: null }
    });
    cy.visit('/lq-ai/chats?id=chrome');
    cy.get('footer[aria-label="Chat status"]')
      .should('be.visible')
      .and('contain.text', 'example-provider · 2')
      .and('not.contain.text', 'audit on');
  });
});
