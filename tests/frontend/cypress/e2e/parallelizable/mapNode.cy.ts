import {
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

describe('Map node', () => {
  beforeEach(() => {
    openNewGraph();
    doWithTestController(async (tc) => {
      await tc.addNode('MapNode', 'map');
      await tc.addNode('UISurfaceNode', 'map-surface');
      await tc.connectNodesByID('map', 'map-surface', 'ReactUI');
      await tc.executeNodeByID('map');
      await tc.waitForPendingExecution();
      tc.getNodeByID('map-surface').onEnterKeyPressed();
    });
  });

  it('loads the map on a UI page and reports its view and clicks', () => {
    cy.get('[data-cy="dashboard"] [data-testid="map-node"] canvas', {
      timeout: 30000,
    }).should('exist');
    // Attribution must stay on.
    cy.get('[data-cy="dashboard"] .maplibregl-ctrl-attrib').should('exist');
    // View is set once the style has loaded.
    shouldWithTestController((tc) => {
      const view = tc.getNodeByID('map').getOutputData('View');
      expect(view.zoom).to.be.a('number');
      expect(view.bounds.west).to.be.lessThan(view.bounds.east);
    }, 30000);
    cy.get('[data-cy="dashboard"] [data-testid="map-node"] canvas')
      .first()
      .click(40, 40, { force: true });
    shouldWithTestController((tc) => {
      const point = tc.getNodeByID('map').getOutputData('Clicked point');
      expect(point.lat).to.be.a('number');
      expect(point.lng).to.be.a('number');
    });
  });
});
