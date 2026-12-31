import { approveLoadedTestApp, saveGraph } from '../helpers';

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

  it('keeps the rewritten address of a public link working', () => {
    const pnpBaseUrl = Cypress.expose('pnpBaseUrl') || 'http://127.0.0.1:8080';

    // The fixture's own metadata says private, owner unknown and another
    // name: the address must follow the link, not the file.
    cy.readFile('tests/frontend/cypress/fixtures/button.ppgraph').then(
      (data) => {
        cy.intercept('GET', '/public/graph/test-owner/Test/TestPublic', {
          success: true,
          data,
        }).as('loadPublicGraph');

        cy.visit(
          `${pnpBaseUrl}/?loadGraph=test-owner;;TestPublic;;Test;;public#keep=me`,
        );
        cy.wait('@loadPublicGraph');
      },
    );
    approveLoadedTestApp();

    cy.location('search').should('include', 'loadRemoteGraph');
    cy.location().then((location) => {
      const params = new URLSearchParams(location.search);
      expect(params.has('loadGraph')).to.equal(false);
      expect(JSON.parse(params.get('loadRemoteGraph') ?? '{}')).to.include({
        owner: 'test-owner',
        name: 'TestPublic',
        location: 'Test',
        access: 'public',
        isRemote: true,
      });
      expect(location.hash).to.equal('#keep=me');
    });
    // Opening the copied address fetches the same public app again. A reload,
    // since visiting the same address with a #part only moves to the fragment.
    cy.reload();
    cy.wait('@loadPublicGraph');
    approveLoadedTestApp();
    cy.get('[data-cy="button-Button"]', { timeout: 60000 }).should(
      'be.visible',
    );
  });

  it("saves someone else's public app as your own private copy", () => {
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
    approveLoadedTestApp();
    cy.location('search').should('include', 'loadRemoteGraph');

    saveGraph();

    // Signed out, so the copy stays in this browser, not in test-owner's cloud.
    cy.location('search').should('include', 'loadLocalGraph');
    cy.location('search').should('not.include', 'loadRemoteGraph');
    cy.window().then((win) => {
      const request = win.indexedDB.open('GraphDatabase');
      return new Cypress.Promise((resolve) => {
        request.onsuccess = () => {
          const db = request.result;
          const get = db
            .transaction('graphs_data')
            .objectStore('graphs_data')
            .get('Test/TestPublic');
          get.onsuccess = () => resolve(get.result);
        };
      }).then((saved: any) => {
        expect(saved).to.include({
          name: 'TestPublic',
          owner: 'unknown',
          access: 'private',
          isRemote: false,
        });
      });
    });
  });
});
