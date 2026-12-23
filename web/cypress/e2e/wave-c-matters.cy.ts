/**
 * Wave C — Matters surface smoke tests.
 *
 * Covers the five new surfaces that shipped in Wave C:
 *
 *   1. The sidebar's All matters row routes to /lq-ai/matters with no dialog; h1 renders
 *   2. The header's "New matter" button opens NewMatterModal; Cancel dismisses it
 *   3. Create matter → redirect to the matter page → title block and message box render
 *   4. Start a chat from the matter page's message box → the chat opens with the text,
 *      and the matter page lists it (P2.3: the matter page no longer embeds the chat)
 *   5. Privileged matter without tier floor shows validation error
 *
 * Run requires a live stack:
 *   docker compose up -d
 *   docker compose exec api python -m app.cli reset-admin-password
 *   (note the printed password; export LQAI_ADMIN_PASSWORD or update env)
 *   cd web && npx cypress run --spec 'cypress/e2e/wave-c-matters.cy.ts'
 */
describe('Wave C — Matters surfaces', () => {
  beforeEach(() => {
    cy.visit('/lq-ai/login');
    cy.get('input[type="email"]').type(Cypress.env('LQAI_ADMIN_EMAIL') || 'admin@lq.ai');
    cy.get('input[type="password"]').type(
      Cypress.env('LQAI_ADMIN_PASSWORD') || 'LQ-AI-smoke-test-Pw1!'
    );
    cy.intercept('POST', '**/api/v1/auth/login').as('login');
    cy.get('button[type="submit"]').click();
    cy.wait('@login', { timeout: 30000 }).its('response.statusCode').should('eq', 200);
    cy.url({ timeout: 15000 }).should('not.include', '/login');
  });

  // ── Test 1 ───────────────────────────────────────────────────────────────────
  // The left sidebar's All matters row routes to /lq-ai/matters and shows the
  // Matters page heading (the tab row's Matters tab before the sidebar cutover).
  it('All matters row routes to /lq-ai/matters with no dialog', () => {
    cy.get('[data-testid="lq-shell-sidebar"] a[data-nav-id="all-matters"]')
      .should('contain.text', 'All matters')
      .click();
    cy.url().should('include', '/lq-ai/matters');
    // No dialog should be present (an unshipped tab once opened one).
    cy.get('[role="dialog"]').should('not.exist');
    // Matters page h1 must be visible.
    cy.contains('h1', /matters/i).should('be.visible');
  });

  // ── Test 2 ───────────────────────────────────────────────────────────────────
  // The always-visible "New matter" button (page header) opens NewMatterModal; Cancel
  // dismisses the dialog. Tests modal open/close independent of existing-matters
  // state so the test is not polluted by prior runs.
  it('New matter button opens NewMatterModal; Cancel dismisses it', () => {
    cy.visit('/lq-ai/matters');
    // The header "New matter" button is always visible regardless of list state.
    cy.get('[data-testid="lq-ai-new-matter-btn"]').click();
    // NewMatterModal renders as role="dialog" with h2 "New matter".
    cy.get('[role="dialog"]').should('exist');
    cy.contains('h2', 'New matter').should('be.visible');
    // Cancel closes the modal.
    cy.contains('button', 'Cancel').click();
    cy.get('[role="dialog"]').should('not.exist');
  });

  // ── Test 3 ───────────────────────────────────────────────────────────────────
  // Create a matter → modal calls the API → redirects to the matter page at
  // /lq-ai/matters/{id} → the title block shows the matter name and the
  // message box that starts a chat in it is mounted.
  it('Create matter → redirects to the matter page; title and message box render', () => {
    cy.visit('/lq-ai/matters');
    cy.get('[data-testid="lq-ai-new-matter-btn"]').click();
    cy.get('[role="dialog"]').should('exist');

    const matterName = `Cypress Test Matter ${Date.now()}`;
    // The name input is the first text input inside the modal (id="nmm-name").
    cy.get('[role="dialog"]').find('input[type="text"]').first().clear().type(matterName);
    cy.intercept('POST', '**/api/v1/projects').as('createMatter');
    cy.contains('button', 'Create matter').click();
    cy.wait('@createMatter', { timeout: 60000 }).its('response.statusCode').should('eq', 201);

    // After creation, NewMatterModal calls goto(/lq-ai/matters/{id}).
    cy.url({ timeout: 15000 }).should('match', /\/lq-ai\/matters\/[a-f0-9-]+$/);

    // The title block renders the matter name; the header reads "All matters / <matter>".
    cy.get('[data-testid="matter-rail-metadata"]').contains(matterName).should('be.visible');
    cy.get('[data-testid="lq-page-header"] h1').should('contain.text', matterName);

    // The message box that starts a chat in the matter is mounted; no chat is.
    cy.get('[data-testid="matter-start"] [data-testid="lq-ai-composer-input"]').should('exist');
    cy.get('[data-testid="lq-ai-chat-shell"]').should('not.exist');
  });

  // ── Test 4 ───────────────────────────────────────────────────────────────────
  // On the matter page, the message box creates a chat in the matter
  // (POST /chats with the matter's id, as the rail's "+ New" did) and opens it
  // on the chat screen with the text in its message box, unsent. Back on the
  // matter page the chat is listed under Chats.
  it('Start a chat from the matter page → it opens with the text, and the matter lists it', () => {
    // Create a fresh matter so we start with zero chats.
    cy.visit('/lq-ai/matters');
    cy.get('[data-testid="lq-ai-new-matter-btn"]').click();
    const matterName = `Cypress Chat Test ${Date.now()}`;
    cy.get('[role="dialog"]').find('input[type="text"]').first().clear().type(matterName);
    cy.intercept('POST', '**/api/v1/projects').as('createMatter');
    cy.contains('button', 'Create matter').click();
    cy.wait('@createMatter', { timeout: 60000 }).its('response.statusCode').should('eq', 201);
    cy.url({ timeout: 15000 }).should('match', /\/lq-ai\/matters\/[a-f0-9-]+$/);

    cy.get('[data-testid="matter-chats-empty"]').should('contain.text', 'No chats yet.');
    cy.location('pathname').then((matterPath) => {
      cy.intercept('POST', '**/api/v1/chats').as('createChat');
      cy.get('[data-testid="matter-start"] [data-testid="lq-ai-composer-input"]').type(
        'What does clause 4 say?{enter}'
      );
      cy.wait('@createChat', { timeout: 60000 }).then((interception) => {
        expect(interception.response?.statusCode).to.eq(201);
        expect(interception.request.body.project_id).to.eq(matterPath.split('/').pop());
      });
      cy.location('search', { timeout: 15000 }).should('match', /^\?id=/);
      cy.get('[data-testid="lq-ai-composer-input"]').should('have.value', 'What does clause 4 say?');

      // The API assigns "New chat" to a chat with no messages yet.
      cy.visit(matterPath);
      cy.get('[data-testid="matter-chats"] a').should('have.length', 1).contains('New chat');
    });
  });

  // ── Test 5 ───────────────────────────────────────────────────────────────────
  // Attempting to create a privileged matter without selecting a tier floor
  // triggers client-side validation: the tier error message appears and the
  // modal is NOT dismissed (form is invalid so the API is never called).
  it('Privileged matter without tier floor shows validation error', () => {
    cy.visit('/lq-ai/matters');
    cy.get('[data-testid="lq-ai-new-matter-btn"]').click();
    cy.get('[role="dialog"]').should('exist');

    // Fill in a name so only the tier validation fires.
    cy.get('[role="dialog"]').find('input[type="text"]').first().clear().type('Privileged validation test');

    // Check the "Attorney-client privileged" checkbox (id="nmm-privileged").
    cy.get('#nmm-privileged').check();

    // Tier floor select should now be visible (conditionally rendered when privileged).
    cy.get('#nmm-tier').should('exist');

    // Submit without selecting a tier floor — tier floor select remains at "(none)".
    cy.contains('button', 'Create matter').click();

    // Validation error: "Privileged matters require a minimum tier floor"
    cy.contains(/privileged matters require a minimum tier floor/i).should('be.visible');

    // Dialog must still be open (form was rejected, no navigation occurred).
    cy.get('[role="dialog"]').should('exist');

    cy.contains('button', 'Cancel').click();
    cy.get('[role="dialog"]').should('not.exist');
  });
});
