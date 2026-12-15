import {
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

const defaultStyle = 'https://tiles.openfreemap.org/styles/liberty';
const goodStyle = 'https://map.test/valid.json';
const badStyle = 'https://map.test/broken.json';
// No external tile/font requests: these tests exercise the map lifecycle.
const style = {
  version: 8,
  sources: {},
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': '#eeeeee' },
    },
  ],
};
const dashboard = '[data-cy="dashboard"]';

function addMap() {
  return doWithTestController(async (tc) => {
    await tc.addNode('MapNode', 'map');
    await tc.addNode('UISurfaceNode', 'map-surface');
    await tc.connectNodesByID('map', 'map-surface', 'ReactUI');
    await tc.executeNodeByID('map');
    await tc.waitForPendingExecution();
    tc.getNodeByID('map-surface').onEnterKeyPressed();
  });
}

function changeStyle(url: string) {
  return doWithTestController(async (tc) => {
    const node = tc.getNodeByID('map');
    node.getInputSocketByName('Style URL').data = url;
    await node.executeOptimizedChain();
  });
}

function expectReady() {
  cy.get(`${dashboard} [data-testid="map-node"] canvas`, {
    timeout: 30000,
  }).should('exist');
  cy.get(`${dashboard} [role="status"]`).should('not.exist');
  shouldWithTestController((tc) => {
    const view = tc.getNodeByID('map').getOutputData('View');
    expect(view.zoom).to.be.a('number');
    expect(view.bounds.west).to.be.lessThan(view.bounds.east);
  }, 30000);
}

function clickMap() {
  cy.get(`${dashboard} [data-testid="map-node"] canvas`)
    .first()
    .click(40, 40, { force: true });
  shouldWithTestController((tc) => {
    const point = tc.getNodeByID('map').getOutputData('Clicked point');
    expect(point.lat).to.be.a('number');
    expect(point.lng).to.be.a('number');
  });
}

describe('Map node', () => {
  beforeEach(() => {
    cy.intercept(defaultStyle, { body: style });
    cy.intercept(goodStyle, { body: style });
    cy.intercept(badStyle, { statusCode: 404, body: 'Not found' });
    openNewGraph();
  });

  it('loads the map on a UI page and reports its view and clicks', () => {
    addMap();
    expectReady();
    cy.get(`${dashboard} .maplibregl-ctrl-attrib`).should('exist');
    clickMap();
  });

  it('recovers when the first style fails and its URL is corrected', () => {
    cy.intercept(defaultStyle, { statusCode: 404, body: 'Not found' });
    addMap();
    cy.get(`${dashboard} [role="status"]`).should(
      'contain.text',
      'Map style could not load',
    );
    changeStyle(goodStyle);
    expectReady();
    clickMap();
  });

  it('clears the error overlay after a replacement style recovers', () => {
    addMap();
    expectReady();
    changeStyle(badStyle);
    cy.get(`${dashboard} [role="status"]`).should(
      'contain.text',
      'Map style could not load',
    );
    changeStyle(goodStyle);
    expectReady();
    clickMap();
  });
});
