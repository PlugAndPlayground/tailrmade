import {
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

const defaultStyle = 'https://tiles.openfreemap.org/styles/bright';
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
    await tc.addNode('GeoMap', 'map');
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

function setInputs(values: Record<string, unknown>) {
  return doWithTestController(async (tc) => {
    const node = tc.getNodeByID('map');
    for (const [name, value] of Object.entries(values)) {
      node.setInputData(name, value);
    }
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

// MapLibre switches to the globe in the first frame it draws after the input
// change. Until then a click still lands on the flat map.
function waitForGlobe() {
  cy.get(`${dashboard} [data-testid="map-node"]`).should(
    'have.css',
    'background-color',
    'rgb(27, 36, 64)',
  );
  cy.window().then(
    (win) =>
      new Cypress.Promise<void>((resolve) => {
        win.requestAnimationFrame(() => {
          win.requestAnimationFrame(() => resolve());
        });
      }),
  );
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

  it('shows a globe and ignores clicks beside it', () => {
    addMap();
    expectReady();
    setInputs({
      Projection: 'Globe',
      Center: { x: 0, y: 0 },
      Zoom: 0,
      'Day and night': true,
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeByID('map').getOutputData('View').zoom).to.be.lessThan(
        0.5,
      );
    });
    waitForGlobe();
    const canvas = `${dashboard} [data-testid="map-node"] canvas`;
    cy.get(canvas).first().click(3, 3, { force: true });
    // MapLibre holds a click back until it knows it is not a double click.
    cy.wait(500);
    doWithTestController((tc) => {
      expect(
        tc.getNodeByID('map').getOutputData('Clicked point'),
      ).to.not.have.property('lat');
    });
    cy.get(canvas).first().click('center', { force: true });
    shouldWithTestController((tc) => {
      const point = tc.getNodeByID('map').getOutputData('Clicked point');
      expect(point.lat).to.be.closeTo(0, 10);
      expect(point.lng).to.be.closeTo(0, 10);
    });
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
