import type TestController from '../../../../../src/TestController';
import { VISIBILITY_ACTION } from '../../../../../src/utils/constants_shared';
import {
  closeBothDrawers,
  doWithTestController,
  enterDashboardEditMode,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

const shouldSelect = (...nodeIds: string[]) =>
  shouldWithTestController((controller) => {
    expect(
      controller
        .getSelectedNodes()
        .map((node) => node.id)
        .sort(),
    ).to.deep.equal(nodeIds);
  });

const select = (...nodeIds: string[]) =>
  doWithTestController((controller) => controller.selectNodesById(nodeIds));

// long enough for a move to have happened
const shouldStaySelected = (...nodeIds: string[]) => {
  cy.wait(300);
  shouldSelect(...nodeIds);
};

const viewOf = (controller: TestController) => {
  const { viewport } = controller.getGraph();
  return [viewport.center.x, viewport.center.y, viewport.scale.x];
};

const clickCanvas = () =>
  cy.get('#pixi-container').realClick({ x: 900, y: 600 });

// the canvas left between the dashboard and the inspector
const clickCanvasBesidePanels = () =>
  cy.get('[data-cy="dashboard-column"]').then(($column) => {
    const { right } = $column[0].getBoundingClientRect();
    cy.get('#pixi-container').realClick({ x: right + 40, y: 600 });
  });

// First feeds Middle; Loner sits below Middle without wires
describe('graph navigation', () => {
  before(() => {
    openNewGraph();
    closeBothDrawers();
    doWithTestController(async (controller) => {
      await controller.addNode('Constant', 'First', -400, 0);
      await controller.addNode('Add', 'Middle', 0, 0);
      await controller.addNode('Add', 'Loner', 0, 400);
      await controller.addNode('Add', 'Distant', 3000, 0);
      await controller.connectNodesByID('First', 'Middle', 'Out', 'Addend');
      controller.zoomToFitNodesById(['First', 'Middle', 'Loner']);
    });
    // key presses go to the app frame only once it has focus
    clickCanvas();
  });

  it('moves to the nearest node, connected or not', () => {
    select('Middle');
    cy.realPress('ArrowDown');
    shouldSelect('Loner');
    cy.realPress('ArrowUp');
    shouldSelect('Middle');
    cy.realPress('ArrowLeft');
    shouldSelect('First');
    // nothing further that way
    cy.realPress('ArrowLeft');
    shouldStaySelected('First');
  });

  it('starts near the middle of the view when nothing is selected', () => {
    doWithTestController((controller) => {
      controller.centerNodeAtScreenPoint(
        'Loner',
        Cypress.config('viewportWidth') / 2,
        Cypress.config('viewportHeight') / 2,
      );
      controller.selectNodesById([]);
    });
    cy.realPress('ArrowRight');
    shouldSelect('Loner');
  });

  it('pans only when the node is out of view, without zooming', () => {
    let before: number[];
    doWithTestController((controller) => {
      controller.stopViewportAnimations();
      controller.zoomToFitNodesById(['First', 'Middle', 'Loner']);
      controller.selectNodesById(['Loner']);
    });
    doWithTestController((controller) => {
      before = viewOf(controller);
    });
    cy.realPress('ArrowUp');
    shouldStaySelected('Middle');
    shouldWithTestController((controller) =>
      expect(viewOf(controller)).to.deep.equal(before),
    );
    cy.realPress('ArrowRight');
    shouldSelect('Distant');
    shouldWithTestController((controller) => {
      const [x] = controller.getNodeCenterById('Distant');
      expect(x).to.be.within(0, Cypress.config('viewportWidth'));
      // came in at the edge rather than being centered
      expect(x).to.be.greaterThan(Cypress.config('viewportWidth') / 2);
      expect(viewOf(controller)[2]).to.equal(before[2]);
    });
    // back before the pan would have ended
    cy.realPress('ArrowLeft');
    cy.realPress('ArrowRight');
    cy.realPress('ArrowLeft');
    shouldSelect('Middle');
    cy.wait(1000);
    shouldWithTestController((controller) => {
      const [x] = controller.getNodeCenterById('Middle');
      expect(x).to.be.within(0, Cypress.config('viewportWidth'));
    });
  });

  it('leaves modified arrows, Enter and several selected nodes alone', () => {
    doWithTestController(async (controller) => {
      const macro = await controller.addNode('Macro', 'TheMacro', 0, 1200);
      await controller.addNode('ExecuteMacro', 'MacroCall', -800, 1200);
      controller.setNodeInputValue('MacroCall', 'Macro', macro.name);
    });
    select('Middle');
    cy.realPress(['Alt', 'ArrowDown']);
    cy.realPress(['Shift', 'ArrowDown']);
    cy.realPress(['Alt', 'Shift', 'ArrowLeft']);
    shouldStaySelected('Middle');
    select('MacroCall');
    cy.realPress('Enter');
    shouldStaySelected('MacroCall');
    select('TheMacro');
    cy.realPress(['Shift', 'Enter']);
    shouldStaySelected('TheMacro');
    select('First', 'Middle');
    cy.realPress('ArrowDown');
    shouldStaySelected('First', 'Middle');
  });

  it('moves between the nodes in a macro, past its frame', () => {
    doWithTestController(async (controller) => {
      await controller.addNode('Macro', 'Frame', 0, 3500);
      await controller.addNode('Constant', 'InsideLeft', 250, 3600);
      await controller.addNode('Constant', 'InsideRight', 600, 3600);
      await controller.addNode('Constant', 'Outside', 1400, 3600);
    });
    select('InsideLeft');
    cy.realPress('ArrowRight');
    shouldSelect('InsideRight');
    cy.realPress('ArrowRight');
    shouldSelect('Outside');
    cy.realPress('ArrowLeft');
    shouldSelect('Frame');
    cy.realPress('ArrowRight');
    shouldSelect('Outside');
    select('InsideRight');
    cy.realPress('ArrowLeft');
    shouldSelect('InsideLeft');
  });

  it('leaves the keys to text fields and sliders', () => {
    for (const type of ['text', 'range']) {
      select('Middle');
      cy.document().then((doc) => {
        const input = doc.createElement('input');
        input.type = type;
        input.dataset.cy = 'focused-control';
        doc.body.appendChild(input);
        input.focus();
      });
      cy.get('[data-cy="focused-control"]').should('have.focus');
      cy.realPress('ArrowDown');
      shouldStaySelected('Middle');
      cy.get('[data-cy="focused-control"]').then(($input) => $input.remove());
    }
  });

  // last, as this adds a UI page and opens the inspector
  it('goes to the canvas or the dashboard, whichever was clicked last', () => {
    enterDashboardEditMode();
    for (const panel of ['dashboard', 'layers-panel']) {
      clickCanvasBesidePanels();
      select('Middle');
      cy.realPress('ArrowDown');
      shouldSelect('Loner');
      cy.get(`[data-cy="${panel}"]`).realClick({ position: 'bottom' });
      select('Middle');
      cy.realPress('ArrowDown');
      shouldStaySelected('Middle');
    }
    // hidden, it no longer keeps them
    doWithTestController((controller) =>
      controller.toggleDashboard(VISIBILITY_ACTION.CLOSE),
    );
    cy.get('[data-cy="dashboard"]').should('not.be.visible');
    select('Middle');
    cy.realPress('ArrowDown');
    shouldSelect('Loner');
  });
});
