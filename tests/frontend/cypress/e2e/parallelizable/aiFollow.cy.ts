import {
  clickNode,
  doWithTestController,
  dragFromAtoB,
  openNewGraph,
} from '../helpers';
import { LeftDrawerView } from '../../../../../src/utils/constants';
import { VISIBILITY_ACTION } from '../../../../../src/utils/constants_shared';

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

  it('stops a camera move that is under way when Follow is switched off', () => {
    let center: { x: number; y: number };
    const clickToggle = (tc) =>
      tc
        .getGraph()
        .app.canvas.ownerDocument.querySelector('[data-cy="ai-follow-toggle"]')
        .click();
    doWithTestController((tc) => {
      tc.beginAIAgentTurn();
      tc.showSpinner('AI agent working');
    });
    cy.get('[data-cy="ai-follow-toggle"]').should('have.text', 'Following');
    doWithTestController(async (tc) => {
      await addConstant(tc, 'ai-node-1', 9000);
      // clicked in the page, as a Cypress click could come after the animation
      expect(tc.getGraph().viewport.plugins.get('animate')).to.exist;
      clickToggle(tc);
      center = getCenter(tc);
      expect(center.x).to.be.lessThan(8000);
    });
    cy.wait(1000);
    doWithTestController(async (tc) => {
      expect(getCenter(tc)).to.deep.eq(center);
      // remembered for the next run
      await tc.finishAIAgentTurn();
      tc.beginAIAgentTurn();
    });
    cy.get('[data-cy="ai-follow-toggle"]').should('have.text', 'Follow');
    cy.get('[data-cy="ai-follow-toggle"]').click();
    cy.get('[data-cy="ai-follow-toggle"]').should('have.text', 'Following');
    doWithTestController((tc) => tc.finishAIAgentTurn());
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

  it('leaves the focus in another field when a request completes', () => {
    const replies: (() => void)[] = [];
    // not for the request that names the conversation afterwards
    let holdReply = true;
    cy.intercept('POST', '**/ai/request', async (request) => {
      if (holdReply) {
        await new Promise<void>((resolve) => replies.push(resolve));
      }
      request.reply({
        content: [{ type: 'text', text: 'All done' }],
        stop_reason: 'end_turn',
      });
    });
    const searchField = 'input[placeholder="Search conversations"]:visible';
    doWithTestController((tc) => {
      tc.toggleLeftSideDrawer(VISIBILITY_ACTION.OPEN, LeftDrawerView.AI);
    });

    cy.get('[data-cy="AI Message Text Field"] textarea:visible')
      .should('be.enabled')
      .type('Say hello{enter}');
    cy.wrap(replies).should('have.length.at.least', 1);
    cy.get(searchField).click();
    cy.then(() => {
      holdReply = false;
      replies.forEach((reply) => reply());
    });
    cy.contains('All done').should('exist');
    cy.get('[data-cy="AI Message Stop"]').should('not.exist');
    // time for a late focus call to do its harm
    cy.wait(300);
    cy.get(searchField).should('be.focused');
  });

  it('does not open the editor of a node the AI adds', () => {
    doWithTestController(async (tc) => {
      await addConstant(tc, 'ai-node-1', 0);
      expect(tc.getNodeByID('ai-node-1').isInteractionEnabled()).to.eq(false);
    });
  });
});
