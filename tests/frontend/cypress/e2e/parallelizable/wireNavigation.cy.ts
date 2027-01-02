import {
  closeBothDrawers,
  doWithTestController,
  dragFromAtoB,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

// long enough for the 750ms pan to have ended
const PAN_SETTLE_MS = 1000;

// Pixi hit tests against the last drawn frame, so nodes or a view changed by
// the test have to be drawn before the pointer is used
const waitForDrawnFrames = () =>
  cy.window().then(
    (win) =>
      new Cypress.Promise<void>((resolve) => {
        win.requestAnimationFrame(() =>
          win.requestAnimationFrame(() => resolve()),
        );
      }),
  );

const wirePoint = (sourceId: string, t: number) => {
  waitForDrawnFrames();
  return doWithTestController((controller) =>
    controller.getWirePoint(sourceId, 'Out', t),
  );
};

const clickWire = (t: number) =>
  wirePoint('Source', t).then(([x, y]) => {
    cy.get('#pixi-container').realClick({ x, y });
  });

const shouldSelect = (nodeIds: string[]) =>
  shouldWithTestController((controller) => {
    expect(controller.getSelectedNodes().map((node) => node.id)).to.deep.equal(
      nodeIds,
    );
  });

// left, top, right and bottom of a node on screen
const nodeEdges = (controller, nodeId: string) => {
  const node = controller.getNodeByID(nodeId);
  const viewport = controller.getGraph().viewport;
  const topLeft = viewport.toScreen(node.x, node.y);
  const bottomRight = viewport.toScreen(
    node.x + node.nodeWidth,
    node.y + node.nodeHeight,
  );
  return [topLeft.x, topLeft.y, bottomRight.x, bottomRight.y];
};

const isOnScreen = (controller, nodeId: string): boolean => {
  const [left, top, right, bottom] = nodeEdges(controller, nodeId);
  return (
    left >= 0 &&
    top >= 0 &&
    right <= Cypress.config('viewportWidth') &&
    bottom <= Cypress.config('viewportHeight')
  );
};

const getView = () =>
  doWithTestController((controller) => {
    const { x, y, scale } = controller.getGraph().viewport;
    return { x, y, zoom: scale.x };
  });

// puts the canvas origin at the top left of the window
const resetView = (zoom = 1) =>
  doWithTestController((controller) => {
    controller.stopViewportAnimations();
    const viewport = controller.getGraph().viewport;
    viewport.setZoom(zoom);
    viewport.moveCorner(0, 0);
    viewport.emit('moved', { viewport, type: 'pinch' });
  });

// Source and Other feed Target; Bystander has no wires
describe('wire navigation', () => {
  before(() => {
    openNewGraph();
    closeBothDrawers();
    doWithTestController(async (controller) => {
      await controller.addNode('Constant', 'Source');
      await controller.addNode('Constant', 'Other');
      await controller.addNode('Add', 'Target');
      await controller.addNode('Constant', 'Bystander');
      await controller.connectNodesByID('Source', 'Target', 'Out', 'Addend');
      await controller.connectNodesByID('Other', 'Target', 'Out', 'Addend 2');
    });
  });

  beforeEach(() => {
    doWithTestController((controller) => {
      // adding a node moves it clear of the others, so all are placed here
      controller.getNodeByID('Source').setPosition(150, 200);
      controller.getNodeByID('Other').setPosition(150, 420);
      const target = controller.getNodeByID('Target');
      target.resizeAndDraw(
        target.getDefaultNodeWidth(),
        target.getDefaultNodeHeight(),
      );
      target.setPosition(650, 280);
      controller.getNodeByID('Bystander').setPosition(480, 120);
      controller.selectNodesById([]);
    });
    resetView();
    // Pixi counts canvas clicks within 200ms as a double click, wherever
    // they land, and a double click opens the node search
    cy.wait(300);
  });

  it('highlights only the wire under the pointer and shows a pointer cursor', () => {
    const shouldHighlight = (sourceIds: string[]) =>
      shouldWithTestController((controller) => {
        const highlighted = ['Source', 'Other'].filter(
          (id) => controller.getSocketLinks(id, 'Out')[0].lineThickness > 2,
        );
        expect(highlighted).to.deep.equal(sourceIds);
      });
    const shouldHavePointerCursor = (expected: boolean) =>
      cy
        .get('#pixi-container canvas')
        .should(expected ? 'have.css' : 'not.have.css', 'cursor', 'pointer');

    wirePoint('Source', 0.3).then(([x, y]) => {
      cy.get('#pixi-container').realMouseMove(x, y);
    });
    shouldHighlight(['Source']);
    shouldHavePointerCursor(true);

    wirePoint('Other', 0.3).then(([x, y]) => {
      cy.get('#pixi-container').realMouseMove(x, y);
    });
    shouldHighlight(['Other']);
    shouldHavePointerCursor(true);

    cy.get('#pixi-container').realMouseMove(400, 560);
    shouldHighlight([]);
    shouldHavePointerCursor(false);
  });

  it('selects the source when clicked near the target', () => {
    clickWire(0.8);
    shouldSelect(['Source']);
  });

  it('selects the target when clicked elsewhere on the wire', () => {
    clickWire(0.2);
    shouldSelect(['Target']);
    doWithTestController((controller) => controller.selectNodesById([]));
    cy.wait(300);
    clickWire(0.55);
    shouldSelect(['Target']);
  });

  it('keeps the camera still when the destination is visible', () => {
    shouldWithTestController((controller) => {
      expect(isOnScreen(controller, 'Target')).to.equal(true);
    });
    getView().then((before) => {
      clickWire(0.3);
      shouldSelect(['Target']);
      cy.wait(PAN_SETTLE_MS);
      getView().should('deep.equal', before);
    });
  });

  it('pans to a destination out of view at the current zoom', () => {
    const ZOOM = 0.75;
    const shouldReveal = (nodeId: string) => {
      shouldSelect([nodeId]);
      cy.wait(PAN_SETTLE_MS);
      shouldWithTestController((controller) => {
        expect(isOnScreen(controller, nodeId)).to.equal(true);
        expect(controller.getGraph().viewport.scale.x).to.equal(ZOOM);
      });
    };
    const shouldBeOutOfView = (nodeId: string) =>
      shouldWithTestController((controller) => {
        expect(isOnScreen(controller, nodeId)).to.equal(false);
      });

    doWithTestController((controller) =>
      controller.getNodeByID('Target').setPosition(1900, 280),
    );
    resetView(ZOOM);
    shouldBeOutOfView('Target');
    clickWire(0.15);
    shouldReveal('Target');

    // and back along the same wire
    shouldBeOutOfView('Source');
    clickWire(0.85);
    shouldReveal('Source');
  });

  it('shows all of a destination that nearly fills the view', () => {
    doWithTestController((controller) => {
      const target = controller.getNodeByID('Target');
      // the toolbar on the left takes 48px, the sockets need some room too
      target.resizeAndDraw(Cypress.config('viewportWidth') - 100);
      target.setPosition(420, 280);
      expect(isOnScreen(controller, 'Target')).to.equal(false);
    });
    clickWire(0.3);
    shouldSelect(['Target']);
    cy.wait(PAN_SETTLE_MS);
    doWithTestController((controller) => {
      expect(isOnScreen(controller, 'Target')).to.equal(true);
    });
  });

  it('stops a running pan when the destination is visible', () => {
    // slow enough to click the wire while it moves
    doWithTestController((controller) => {
      const viewport = controller.getGraph().viewport;
      viewport.animate({
        position: { x: viewport.center.x + 150, y: viewport.center.y },
        time: 5000,
        ease: 'linear',
      });
    });
    clickWire(0.3);
    shouldSelect(['Target']);
    getView().then((atSelection) => {
      expect(atSelection.x).to.be.greaterThan(-150);
      cy.wait(500);
      getView().should('deep.equal', atSelection);
    });
  });

  it('draws a selection when dragging from a wire', () => {
    wirePoint('Source', 0.3).then(([x, y]) => {
      doWithTestController((controller) =>
        controller.getNodeCenterById('Bystander'),
      ).then(([endX, endY]) => dragFromAtoB(x, y, endX, endY));
    });
    shouldSelect(['Bystander']);
  });

  it('does not follow the wire when a drag ends where it started', () => {
    wirePoint('Source', 0.5).then(([x, y]) => {
      cy.get('#pixi-container')
        .realMouseMove(x, y)
        .realMouseDown({ x, y })
        .realMouseMove(x, y + 60)
        .realMouseMove(x, y)
        .realMouseUp({ x, y });
    });
    // long enough for the click to have been handled
    cy.wait(300);
    shouldSelect([]);
  });

  it('pans when dragging from a wire with the right button', () => {
    getView().then((before) => {
      wirePoint('Source', 0.3).then(([x, y]) =>
        dragFromAtoB(x, y, x + 120, y + 60, false, 'right'),
      );
      cy.wait(300);
      getView().then((after) => {
        expect(after.x - before.x).to.be.greaterThan(100);
        expect(after.y - before.y).to.be.greaterThan(40);
        expect(after.zoom).to.equal(before.zoom);
      });
    });
    shouldSelect([]);
  });

  it('moves selected nodes when dragging from a wire between them', () => {
    const positions = () =>
      doWithTestController((controller) =>
        ['Source', 'Target'].map((id) => {
          const { x, y } = controller.getNodeByID(id);
          return { x, y };
        }),
      );

    doWithTestController((controller) => {
      controller.selectNodesById(['Source', 'Target']);
    });
    positions().then((before) => {
      wirePoint('Source', 0.3).then(([x, y]) =>
        dragFromAtoB(x, y, x + 40, y + 50),
      );
      cy.wait(300);
      positions().then((after) => {
        after.forEach((position, i) => {
          expect(position.x - before[i].x).to.be.closeTo(40, 2);
          expect(position.y - before[i].y).to.be.closeTo(50, 2);
        });
      });
    });
    shouldSelect(['Source', 'Target']);
  });
});
