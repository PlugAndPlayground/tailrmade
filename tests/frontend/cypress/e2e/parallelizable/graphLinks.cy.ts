import { approveLoadedTestApp } from '../helpers';

describe('Graph Links', () => {
  it('open graph, old format', () => {
    const pnpBaseUrl = Cypress.expose('pnpBaseUrl') || 'http://127.0.0.1:8080';

    cy.readFile('tests/frontend/cypress/fixtures/button.ppgraph').then(
      (data) => {
        cy.intercept('GET', '/public/graph/test-owner/Test/TestPublic', {
          success: true,
          data,
        }).as('loadPublicGraph');

        cy.visit(
          `${pnpBaseUrl}/?loadGraph=test-owner;;TestPublic;;Test;;public`,
        );
        cy.wait('@loadPublicGraph');
      },
    );

    cy.get('[data-cy="button-Button"]', { timeout: 60000 }).should(
      'be.visible',
    );
    approveLoadedTestApp();
  });

  it('opens in app view with the appView parameter', () => {
    const pnpBaseUrl = Cypress.expose('pnpBaseUrl') || 'http://127.0.0.1:8080';

    cy.readFile('tests/frontend/cypress/fixtures/button.ppgraph').then(
      (data) => {
        cy.intercept('GET', '/public/graph/test-owner/Test/TestPublic', {
          success: true,
          data,
        }).as('loadPublicGraph');

        cy.visit(
          `${pnpBaseUrl}/?loadGraph=test-owner;;TestPublic;;Test;;public&appView`,
        );
        cy.wait('@loadPublicGraph');
      },
    );

    approveLoadedTestApp();
    cy.get('[data-cy="app-view-exit-button"]', { timeout: 60000 }).should(
      'be.visible',
    );
    // Kept for the graph it opened, so a reload stays in app view.
    cy.location('search').should('include', 'appView');
  });
});
