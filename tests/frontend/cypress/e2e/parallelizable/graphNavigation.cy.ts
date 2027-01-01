import { VISIBILITY_ACTION } from '../../../../../src/utils/constants_shared';
import {
  closeBothDrawers,
  doWithTestController,
  enterDashboardEditMode,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

const shouldSelect = (nodeId: string) =>
  shouldWithTestController((controller) => {
    expect(controller.getSelectedNodes().map((node) => node.id)).to.deep.equal([
      nodeId,
    ]);
  });

const shouldBeOnScreen = (nodeId: string) =>
  shouldWithTestController((controller) => {
    const [x, y] = controller.getNodeCenterById(nodeId);
    expect(x).to.be.within(0, Cypress.config('viewportWidth'));
    expect(y).to.be.within(0, Cypress.config('viewportHeight'));
  });

const select = (nodeId: string) =>
  doWithTestController((controller) => controller.selectNodesById([nodeId]));

const shouldHaveAlpha = (nodeId: string, alpha: number) =>
  shouldWithTestController((controller) => {
    expect(controller.getNodeByID(nodeId).alpha).to.equal(alpha);
  });

// cy.realPress releases every key at the end, so Alt is held through CDP
const ALT = 1;
const SHIFT = 8;
const KEY_CODES: Record<string, number> = {
  Alt: 18,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
};
const dispatchKey = (
  type: 'keyDown' | 'keyUp',
  key: string,
  modifiers: number,
) =>
  cy.then(() =>
    Cypress.automation('remote:debugger:protocol', {
      command: 'Input.dispatchKeyEvent',
      params: {
        type,
        key,
        code: key === 'Alt' ? 'AltLeft' : key,
        windowsVirtualKeyCode: KEY_CODES[key],
        modifiers,
      },
    }),
  );
const holdAlt = () => dispatchKey('keyDown', 'Alt', ALT);
const releaseAlt = () => dispatchKey('keyUp', 'Alt', 0);
const pressWithAlt = (key: string) => {
  dispatchKey('keyDown', key, ALT);
  dispatchKey('keyUp', key, ALT);
};

// First and Second feed Middle (First into the top input, though it sits
// lower); Middle feeds Far and Farther; Loner sits below Middle without wires
describe('graph navigation', () => {
  before(() => {
    openNewGraph();
    closeBothDrawers();
    doWithTestController(async (controller) => {
      await controller.addNode('Constant', 'First', -400, 200);
      await controller.addNode('Constant', 'Second', -400, 0);
      await controller.addNode('Add', 'Middle', 0, 0);
      await controller.addNode('Add', 'Loner', 0, 400);
      await controller.addNode('Add', 'Far', 500, -150);
      await controller.addNode('Add', 'Farther', 500, 250);
      await controller.connectNodesByID('First', 'Middle', 'Out', 'Addend');
      await controller.connectNodesByID('Second', 'Middle', 'Out', 'Addend 2');
      // connected lower node first, so the order comes from position
      await controller.connectNodesByID(
        'Middle',
        'Farther',
        undefined,
        'Addend',
      );
      await controller.connectNodesByID('Middle', 'Far', undefined, 'Addend');
      controller.zoomToFitNodesById(['First', 'Middle', 'Loner']);
    });
    // key presses go to the app frame only once it has focus
    cy.get('#pixi-container').realClick({ x: 900, y: 600 });
  });

  it('moves to the nearest node on the canvas, connected or not', () => {
    select('Middle');
    cy.realPress('ArrowDown');
    shouldSelect('Loner');
    cy.realPress('ArrowUp');
    shouldSelect('Middle');
    cy.realPress('ArrowLeft');
    shouldSelect('Second');
  });

  it('starts at a node near the middle of the view when nothing is selected', () => {
    doWithTestController((controller) => controller.selectNodesById([]));
    cy.realPress('ArrowRight');
    shouldWithTestController((controller) => {
      expect(controller.getSelectedNodes()).to.have.length(1);
    });
  });

  it('enters a macro with Enter and leaves it with Shift+Enter', () => {
    doWithTestController(async (controller) => {
      const macro = await controller.addNode('Macro', 'TheMacro', 0, 1200);
      await controller.addNode('ExecuteMacro', 'MacroCall', -800, 1200);
      controller.setNodeInputValue('MacroCall', 'Macro', macro.name);
      controller.selectNodesById(['MacroCall']);
    });
    cy.realPress('Enter');
    shouldSelect('TheMacro');
    cy.realPress(['Shift', 'Enter']);
    shouldSelect('MacroCall');
  });

  it('moves between the nodes in a macro, past its frame', () => {
    doWithTestController(async (controller) => {
      await controller.addNode('Macro', 'Frame', 0, 3500);
      await controller.addNode('Constant', 'InsideLeft', 250, 3600);
      await controller.addNode('Constant', 'InsideRight', 600, 3600);
      await controller.addNode('Constant', 'Outside', 1400, 3600);
      controller.selectNodesById(['InsideLeft']);
    });
    cy.realPress('ArrowRight');
    shouldSelect('InsideRight');
    cy.realPress('ArrowLeft');
    shouldSelect('InsideLeft');
    select('Frame');
    cy.realPress('ArrowRight');
    shouldSelect('Outside');
    cy.realPress('ArrowLeft');
    shouldSelect('Frame');
  });

  describe('selecting a branch', () => {
    const shouldSelectAll = (nodeIds: string[]) =>
      shouldWithTestController((controller) => {
        expect(
          controller
            .getSelectedNodes()
            .map((node) => node.id)
            .sort(),
        ).to.deep.equal(nodeIds);
      });

    it('selects everything downstream with Alt+Shift+Arrow right', () => {
      select('Middle');
      cy.realPress(['Alt', 'Shift', 'ArrowRight']);
      shouldSelectAll(['Far', 'Farther', 'Middle']);
    });

    it('selects everything upstream with Alt+Shift+Arrow left', () => {
      select('Middle');
      cy.realPress(['Alt', 'Shift', 'ArrowLeft']);
      shouldSelectAll(['First', 'Middle', 'Second']);
    });

    it('ends the dimmed view of a held Alt', () => {
      select('Middle');
      holdAlt();
      shouldHaveAlpha('Loner', 0.2);
      dispatchKey('keyDown', 'ArrowRight', ALT | SHIFT);
      dispatchKey('keyUp', 'ArrowRight', ALT | SHIFT);
      shouldSelectAll(['Far', 'Farther', 'Middle']);
      shouldHaveAlpha('Loner', 1);
      releaseAlt();
    });
  });

  describe('holding Alt', () => {
    beforeEach(() => select('Middle'));

    it('dims all but the node and the nodes wired to it', () => {
      holdAlt();
      shouldHaveAlpha('Loner', 0.2);
      shouldHaveAlpha('First', 1);
      shouldHaveAlpha('Far', 1);
      shouldWithTestController((controller) => {
        expect(controller.getGraph().groupLayer.alpha).to.equal(0.2);
      });
      releaseAlt();
      shouldHaveAlpha('Loner', 1);
      shouldWithTestController((controller) => {
        expect(controller.getGraph().groupLayer.alpha).to.equal(1);
      });
    });

    it('does not dim for a short press or another shortcut', () => {
      // sampled every frame, as a flash would be over before a check
      const dimmed: boolean[] = [];
      let sampling = true;
      doWithTestController((controller) => {
        const sample = () => {
          dimmed.push(controller.getNodeByID('Loner').alpha < 1);
          if (sampling) {
            requestAnimationFrame(sample);
          }
        };
        sample();
      });
      cy.window().then((win) => {
        const press = (type: string, key: string) =>
          win.dispatchEvent(
            new win.KeyboardEvent(type, { key, altKey: true, bubbles: true }),
          );
        press('keydown', 'Alt');
        press('keyup', 'Alt');
        press('keydown', 'Alt');
        press('keydown', 'q');
      });
      cy.wait(400);
      cy.then(() => {
        sampling = false;
        expect(dimmed.length).to.be.greaterThan(3);
        expect(dimmed).not.to.include(true);
      });
      releaseAlt();
    });

    it('walks the sources and targets of that node', () => {
      holdAlt();
      pressWithAlt('ArrowRight');
      shouldSelect('Far');
      pressWithAlt('ArrowDown');
      shouldSelect('Farther');
      // wraps around both ways
      pressWithAlt('ArrowDown');
      shouldSelect('Far');
      pressWithAlt('ArrowUp');
      shouldSelect('Farther');
      pressWithAlt('ArrowLeft');
      shouldSelect('Middle');
      // sources in the order of the inputs
      pressWithAlt('ArrowLeft');
      shouldSelect('First');
      pressWithAlt('ArrowDown');
      shouldSelect('Second');
      pressWithAlt('ArrowRight');
      shouldSelect('Middle');
      pressWithAlt('ArrowRight');
      shouldSelect('Farther');
      releaseAlt();
      shouldHaveAlpha('Loner', 1);
      shouldSelect('Farther');
    });

    it('makes the node the origin when going past the outer column', () => {
      holdAlt();
      pressWithAlt('ArrowRight');
      shouldSelect('Far');
      // Far feeds nothing, so it becomes the origin and stays selected
      pressWithAlt('ArrowRight');
      shouldSelect('Far');
      shouldHaveAlpha('First', 0.2);
      shouldHaveAlpha('Middle', 1);
      pressWithAlt('ArrowLeft');
      shouldSelect('Middle');
      // Middle becomes the origin and the walk goes on to its first source
      pressWithAlt('ArrowLeft');
      shouldSelect('First');
      shouldHaveAlpha('First', 1);
      shouldHaveAlpha('Far', 1);
      releaseAlt();
      shouldSelect('First');
    });

    it('starts from the newly selected node the next time', () => {
      select('First');
      holdAlt();
      shouldHaveAlpha('Second', 0.2);
      pressWithAlt('ArrowRight');
      shouldSelect('Middle');
      releaseAlt();
    });
  });

  describe('wires', () => {
    // the First → Middle wire, near its source or near its target
    const wirePoint = (t: number) =>
      doWithTestController((controller) =>
        controller.getWirePoint('First', 'Out', t),
      );
    const wireThickness = () =>
      doWithTestController(
        (controller) =>
          controller.getSocketLinks('First', 'Out')[0].lineThickness,
      );

    before(() => {
      doWithTestController((controller) => {
        controller.selectNodesById([]);
        controller.zoomToFitNodesById(['First', 'Second', 'Middle']);
      });
      cy.wait(900);
    });

    // Pixi counts canvas clicks within 200ms as a double click, wherever
    // they land, and a double click opens the node search
    beforeEach(() => cy.wait(300));

    it('thickens a wire under the pointer', () => {
      wirePoint(0.3).then(([x, y]) => {
        cy.get('#pixi-container').realHover({ position: { x, y } });
      });
      wireThickness().should('equal', 5);
      cy.get('#pixi-container').realHover({ position: { x: 900, y: 40 } });
      wireThickness().should('equal', 2);
    });

    it('shows both ends and selects the target', () => {
      // close in on First, with Middle off screen
      doWithTestController((controller) => {
        const first = controller.getNodeByID('First');
        const viewport = controller.getGraph().viewport;
        viewport.setZoom(2);
        viewport.moveCenter(first.x + first.nodeWidth / 2, first.y + 50);
      });
      shouldWithTestController((controller) => {
        const [x] = controller.getNodeCenterById('Middle');
        expect(x).to.be.greaterThan(Cypress.config('viewportWidth'));
      });
      wirePoint(0.15).then(([x, y]) => {
        cy.get('#pixi-container').realClick({ x, y });
      });
      shouldSelect('Middle');
      shouldBeOnScreen('First');
      shouldBeOnScreen('Middle');
    });

    it('goes to the source when clicked in the third at the target', () => {
      wirePoint(0.8).then(([x, y]) => {
        cy.get('#pixi-container').realClick({ x, y });
      });
      shouldSelect('First');
    });

    it('selects the target from past the middle too', () => {
      select('First');
      wirePoint(0.6).then(([x, y]) => {
        cy.get('#pixi-container').realClick({ x, y });
      });
      shouldSelect('Middle');
    });

    it('still drags a selection from a wire', () => {
      select('Second');
      wirePoint(0.15).then(([x, y]) => {
        cy.get('#pixi-container')
          .realMouseDown({ x, y })
          .realMouseMove(x + 30, y + 30)
          .realMouseUp({ x: x + 30, y: y + 30 });
      });
      shouldWithTestController((controller) => {
        expect(
          controller.getSelectedNodes().map((node) => node.id),
        ).not.to.include('Middle');
      });
    });
  });

  describe('picker for a macro with several callers', () => {
    // a macro that was never entered, so Shift+Enter has no caller to return to
    before(() => {
      doWithTestController(async (controller) => {
        const macro = await controller.addNode('Macro', 'Shared', 0, 2200);
        for (const [id, y] of [
          ['Caller', 2200],
          ['OtherCaller', 2500],
        ] as const) {
          await controller.addNode('ExecuteMacro', id, -800, y);
          controller.setNodeInputValue(id, 'Macro', macro.name);
        }
      });
    });

    const openPicker = () => {
      doWithTestController((controller) => {
        controller.zoomToFitNodesById(['Shared', 'Caller', 'OtherCaller']);
        controller.selectNodesById(['Shared']);
      });
      cy.realPress(['Shift', 'Enter']);
      cy.get('[data-cy="graph-navigation-picker"]').within(() => {
        cy.get('[data-cy="navigation-target-Caller"]').should('be.visible');
        cy.get('[data-cy="navigation-target-OtherCaller"]').should(
          'be.visible',
        );
      });
    };

    it('picks a caller by number', () => {
      openPicker();
      cy.realPress('2');
      cy.get('[data-cy="graph-navigation-picker"]').should('not.exist');
      shouldSelect('OtherCaller');
    });

    it('closes on Escape without changing the selection', () => {
      openPicker();
      cy.realPress('Escape');
      cy.get('[data-cy="graph-navigation-picker"]').should('not.exist');
      shouldSelect('Shared');
    });

    it('closes on a canvas click and lets digits through again', () => {
      openPicker();
      cy.get('#pixi-container').realClick({ x: 900, y: 600 });
      cy.get('[data-cy="graph-navigation-picker"]').should('not.exist');
      cy.realPress('2');
      cy.get('[data-cy="dashboard"]').should('be.visible');
      cy.realPress('2');
      cy.get('[data-cy="dashboard"]').should('not.be.visible');
    });

    it('closes on any other key, which keeps its meaning', () => {
      openPicker();
      cy.realPress('m');
      cy.get('[data-cy="graph-navigation-picker"]').should('not.exist');
      cy.get('[data-cy="dashboard"]').should('be.visible');
      cy.realPress('m');
      cy.realPress('2');
      cy.get('[data-cy="dashboard"]').should('not.be.visible');
    });
  });

  // a group, as those run after the tests above; last, as this adds a UI page
  // and opens the inspector
  describe('next to the dashboard', () => {
    it('leaves the keys to the dashboard once it was clicked', () => {
      enterDashboardEditMode();
      select('Middle');
      cy.get('[data-cy="dashboard"]').realClick({ position: 'bottom' });
      select('Middle');
      cy.realPress('ArrowDown');
      cy.realPress(['Alt', 'Shift', 'ArrowRight']);
      // long enough for a move to have happened
      cy.wait(300);
      shouldSelect('Middle');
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
});
