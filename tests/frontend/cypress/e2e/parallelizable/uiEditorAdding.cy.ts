import {
  doWithTestController,
  enterDashboardEditMode,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';
import { VISIBILITY_ACTION } from '../../../../../src/utils/constants_shared';

const showToolbox = () => {
  cy.get('body').then(($body) => {
    if ($body.find('[data-cy="vertical-toolbox"]:visible').length === 0) {
      cy.get('[data-cy="toggle-toolbox-btn"]').click({ force: true });
    }
  });
  cy.get('[data-cy="vertical-toolbox"]').should('be.visible');
};

describe('adding to the user interface', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('closes the floating toolbox after an add, but keeps the sidebar', () => {
    // a narrow page: the toolbox floats over it
    cy.viewport(1000, 660);
    enterDashboardEditMode();
    showToolbox();
    cy.get('[data-cy="tool-text"]').click();
    cy.get('[data-cy="dashboard"] [data-cy="static-text"]').should(
      'have.length',
      1,
    );
    cy.get('[data-cy="vertical-toolbox"]').should('not.be.visible');

    // a wide page: the toolbox is a sidebar beside it and stays
    cy.viewport(1800, 900);
    showToolbox();
    cy.get('[data-cy="tool-text"]').click();
    cy.get('[data-cy="dashboard"] [data-cy="static-text"]').should(
      'have.length',
      2,
    );
    cy.get('[data-cy="vertical-toolbox"]').should('be.visible');
    cy.viewport(1000, 660);
  });

  it('adds every selected node, in order, from the node inspector', () => {
    doWithTestController(async (tc: any) => {
      for (const [id, y] of [
        ['first', 0],
        ['second', 200],
      ] as const) {
        await tc.addNode('WidgetTextField', id, 0, y);
      }
      // with no page yet: the first add creates it, the second must use it
      tc.selectNodesById(['first', 'second']);
      tc.toggleRightSideDrawer(VISIBILITY_ACTION.OPEN);
    });
    cy.get('[data-cy="graph-inspector-tab"]').click({ force: true });
    cy.get('[data-cy="inspector-add-to-dashboard-btn"]').click({
      force: true,
    });

    const widget = (id: string) =>
      `[data-cy="dashboard"] [data-cy="widget of NODE_${id}"]`;
    cy.get(widget('second')).should('be.visible');
    cy.get(widget('first')).then(($first) => {
      cy.get(widget('second')).should(($second) =>
        expect(
          $second[0].getBoundingClientRect().top,
          'second below first',
        ).to.be.greaterThan($first[0].getBoundingClientRect().top),
      );
    });
    shouldWithTestController((tc: any) => {
      const pages = tc.getNodes().filter((node: any) => node.isSurface());
      expect(pages, 'one page').to.have.length(1);
    });
  });
});
