import { doWithTestController, openNewGraph } from '../helpers';
import { VISIBILITY_ACTION } from '../../../../../src/utils/constants_shared';

describe('Custom AI node', () => {
  it('uses the model typed after selecting Custom', () => {
    const nodeId = 'custom-ai';
    const model = 'local/smollm2:135m';
    const mockText = 'Hello from the custom endpoint';
    const live = Cypress.expose('liveCustomAi') === true;
    cy.intercept('POST', '**/ai/request', (request) => {
      if (live) {
        request.continue();
      } else {
        request.reply({
          choices: [{ message: { role: 'assistant', content: mockText } }],
        });
      }
    }).as('customCompletion');

    openNewGraph();
    doWithTestController(async (controller) => {
      await controller.addNode('AINode', nodeId);
      controller.setNodeInputValue(nodeId, 'Data', 'Say hello.');
      controller.setNodeInputValue(nodeId, 'Options', { max_tokens: 24 });
      controller.selectNodesById([nodeId]);
      controller.toggleRightSideDrawer(VISIBILITY_ACTION.OPEN);
    });

    cy.get('[id="inspector-socket-Dynamic Enum"]')
      .eq(0)
      .find('[role="combobox"]')
      .click();
    cy.contains('[role="option"]', /^Custom$/).click();
    cy.get('[id="inspector-socket-Dynamic Enum"]')
      .eq(1)
      .find('textarea:visible')
      .should('have.value', '')
      .type(model);

    doWithTestController(async (controller) => {
      expect(controller.getNodeInputValue(nodeId, 'Model')).to.equal(model);
      const result = await controller.callAITool('run_node', {
        node_id: nodeId,
      });
      expect(result.is_error, result.content).to.not.equal(true);
      const text = controller.getNodeOutputValue(nodeId, 'Response');
      expect(text).to.be.a('string').and.not.be.empty;
      if (!live) expect(text).to.equal(mockText);
    });

    cy.wait('@customCompletion')
      .its('request.body')
      .should('deep.equal', {
        provider: 'custom',
        body: {
          model,
          messages: [
            { role: 'user', content: [{ type: 'text', text: 'Say hello.' }] },
          ],
          max_tokens: 24,
        },
      });
  });
});
