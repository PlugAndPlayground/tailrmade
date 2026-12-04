import {
  doWithTestController,
  openNewGraph,
  setSurfaceLayout,
} from '../helpers';

const ITEMS = ['a', 'b', 'c', 'd'];
const PHONE = { width: 412, height: 900 };
// the page opens beside the canvas at 35% of the window
const WIDE = { width: 1800, height: 900 };

type ListSetup = {
  direction: 'row' | 'column';
  columns: number;
  minColumnWidth: number;
};

const showList = ({ direction, columns, minColumnWidth }: ListSetup) => {
  doWithTestController(async (tc: any) => {
    // the first surface is the one the dashboard shows, so the page comes
    // before the template's own surface
    await tc.addNode('UISurfaceNode', 'page', 500, 0);
    await tc.addNode('UITemplate', 'tile', -1500, -400);
    await tc.addNode('UISurfaceNode', 'tile-sf', 400, 0);
    await tc.connectNodesByID('tile-sf', 'tile', 'ReactUI', 'UI');
    await tc.addNode('WidgetTextField', 'tile-w', -200, 0);
    await tc.connectNodesByID('tile-w', 'tile-sf', 'ReactUI');
    await tc.connectNodesByID('tile', 'tile-w', 'Parameter 1', 'Initial Value');
    await tc.addNode('RepeatTemplate', 'list', 800, 0);
    const list = tc.getNodeByID('list');
    list.setInputData('Template', tc.getNodeByID('tile').nodeName);
    list.updateTemplateSockets();
    list.setInputData('Parameter 1 from', 'entry');
    list.setInputData('Direction', direction);
    list.setInputData('Columns', columns);
    list.setInputData('Min column width', minColumnWidth);
    list.setInputData('Items', ITEMS);
    await list.executeOptimizedChain();
    await tc.waitForPendingExecution();
  });
  setSurfaceLayout('page', [{ widget: 'list' }]);
};

// how many entries share each line of the list, top to bottom
const expectLines = (perLine: number[]) =>
  cy
    .get('[data-cy="dashboard"] [data-cy="repeat-template of list"]')
    .should(($grid) => {
      const tops = Array.from($grid[0].children).map((entry) =>
        Math.round(entry.getBoundingClientRect().top),
      );
      expect(tops, 'entries').to.have.length(ITEMS.length);
      const lines = [...new Set(tops)].map(
        (top) => tops.filter((t) => t === top).length,
      );
      expect(lines, 'entries per line').to.deep.eq(perLine);
    });

describe('Repeat template min column width', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('keeps a row side by side without one, however narrow', () => {
    cy.viewport(PHONE.width, PHONE.height);
    showList({ direction: 'row', columns: 1, minColumnWidth: 0 });
    expectLines([4]);
  });

  it('wraps a row onto one column on a phone', () => {
    cy.viewport(PHONE.width, PHONE.height);
    showList({ direction: 'row', columns: 1, minColumnWidth: 200 });
    expectLines([1, 1, 1, 1]);
  });

  it('keeps a row side by side where every entry fits', () => {
    cy.viewport(WIDE.width, WIDE.height);
    showList({ direction: 'row', columns: 1, minColumnWidth: 100 });
    expectLines([4]);
    // the entries share the row equally, as without a min column width
    cy.get('[data-cy="dashboard"] [data-cy="repeat-template of list"]').should(
      ($grid) => {
        const widths = Array.from($grid[0].children).map(
          (entry) => entry.getBoundingClientRect().width,
        );
        widths.forEach((width) => expect(width).to.be.closeTo(widths[0], 1));
      },
    );
  });

  it('wraps a grid onto one column on a phone', () => {
    cy.viewport(PHONE.width, PHONE.height);
    showList({ direction: 'column', columns: 3, minColumnWidth: 200 });
    expectLines([1, 1, 1, 1]);
  });

  it('keeps a grid at its columns without one', () => {
    cy.viewport(PHONE.width, PHONE.height);
    showList({ direction: 'column', columns: 3, minColumnWidth: 0 });
    expectLines([3, 1]);
  });
});
