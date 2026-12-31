import {
  clickNode,
  doWithTestController,
  dragFromAtoB,
  openNewGraph,
} from '../helpers';

// The user can work next to the AI: once they move the canvas the AI leaves
// their view, selection and keyboard focus alone.
describe('Working next to the AI', () => {
  beforeEach(() => {
    openNewGraph();
  });

  const getCenter = (tc) => {
    const { x, y } = tc.getGraph().viewport.center;
    expect(x, 'view centre').to.be.a('number').and.not.be.NaN;
    return { x, y };
  };

  const addConstant = async (tc, id: string, x: number) => {
    const result = await tc.callMCPTool('add_node', {
      node_type: 'Constant',
      node_id: id,
      x,
      y: 0,
    });
    expect(result.is_error, result.content).to.not.eq(true);
  };

  it('stops moving the view once the user scrolls, until they follow again', () => {
    let center: { x: number; y: number };
    doWithTestController(async (tc) => {
      await tc.addNode('Add', 'mine', 0, 0);
      tc.beginAIAgentTurn();
      tc.showSpinner('AI agent working');
    });
    cy.get('[data-cy="ai-follow-toggle"]').should('have.text', 'Following');
    cy.get('canvas').first().trigger('wheel', 500, 400, {
      eventConstructor: 'WheelEvent',
      deltaX: 0,
      deltaY: 60,
      force: true,
    });
    cy.get('[data-cy="ai-follow-toggle"]').should('have.text', 'Follow');
    // lets the smooth scroll come to rest
    cy.wait(500);
    doWithTestController(async (tc) => {
      center = getCenter(tc);
      await addConstant(tc, 'ai-node-1', 9000);
    });
    cy.wait(1000);
    doWithTestController((tc) => {
      expect(getCenter(tc)).to.deep.eq(center);
    });
    cy.get('[data-cy="ai-follow-toggle"]').click();
    cy.wait(1000);
    doWithTestController(async (tc) => {
      expect(getCenter(tc).x).to.be.greaterThan(5000);
      await tc.finishAIAgentTurn();
    });
    cy.get('[data-cy="ai-follow-toggle"]').should('not.exist');
  });

  it('keeps following when a node is clicked, but not when it is dragged', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Add', 'mine', 0, 0);
      tc.centerNodeAtScreenPoint('mine', 500, 350);
      tc.beginAIAgentTurn();
      tc.showSpinner('AI agent working');
    });
    clickNode('mine');
    doWithTestController((tc) => {
      expect(tc.getSelectedNodes().map((node) => node.id)).to.deep.eq(['mine']);
    });
    cy.get('[data-cy="ai-follow-toggle"]').should('have.text', 'Following');
    doWithTestController((tc) => tc.getNodeCenterById('mine')).then(([x, y]) =>
      dragFromAtoB(x, y, x + 120, y + 60),
    );
    cy.get('[data-cy="ai-follow-toggle"]').should('have.text', 'Follow');
    doWithTestController((tc) => tc.finishAIAgentTurn());
  });

  it('keeps the selection of the user and the AI apart', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Add', 'mine', 0, 0);
      await tc.addNode('Add', 'other', 0, 400);
      tc.selectNodesById(['mine']);
      tc.beginAIAgentTurn();
      tc.selectNodesById(['other']);

      const inspected = await tc.callMCPTool('inspect_selected_nodes', {});
      expect(
        JSON.parse(inspected.content).nodes.map((node) => node.id),
      ).to.deep.eq(['mine']);

      await tc.callMCPTool('remove_node', { node_id: 'mine' });
      await tc.callMCPTool('undo', {});
      expect(tc.getNodeByID('mine')).to.exist;
      expect(tc.getSelectedNodes().map((node) => node.id)).to.deep.eq([
        'other',
      ]);
      await tc.finishAIAgentTurn();
    });
  });

  it('does not open the editor of a node the AI adds', () => {
    doWithTestController(async (tc) => {
      await addConstant(tc, 'ai-node-1', 0);
      expect(tc.getNodeByID('ai-node-1').isInteractionEnabled()).to.eq(false);
    });
  });
});
