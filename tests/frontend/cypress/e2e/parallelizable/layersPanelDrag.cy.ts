import {
  doWithTestController,
  enterDashboardEditMode,
  openNewGraph,
  setSurfaceLayout,
} from '../helpers';
import { VISIBILITY_ACTION } from '../../../../../src/utils/constants_shared';

// rows are indented 16px a level, after 4px of padding
const depthOf = ($row: JQuery<HTMLElement>) =>
  (parseFloat($row.css('padding-left')) - 4) / 16;

const row = (label: string) =>
  cy
    .get('[data-cy="layers-panel"] [data-cy^="layer-row-"]')
    .filter((_, el) => el.textContent?.trim() === label)
    .first();

// the labels of the panel's rows, top to bottom, with their level
const outline = () =>
  cy
    .get('[data-cy="layers-panel"] [data-cy^="layer-row-"]')
    .then(($rows) =>
      $rows
        .toArray()
        .map((el) => `${depthOf(Cypress.$(el))} ${el.textContent?.trim()}`),
    );

// drags one row onto another, the pointer at a fraction of the target's
// height and a distance from its left edge
const drag = (from: string, to: string, ratio: number, x?: number) => {
  cy.window().then((win) => {
    const dataTransfer = new win.DataTransfer();
    row(from).trigger('dragstart', { dataTransfer });
    row(to).then(($target) => {
      const rect = $target[0].getBoundingClientRect();
      const position = {
        dataTransfer,
        clientX: rect.left + (x ?? rect.width / 2),
        clientY: rect.top + rect.height * ratio,
      };
      cy.wrap($target).trigger('dragover', position);
      cy.wrap($target).trigger('drop', position);
    });
    row(from).trigger('dragend', { dataTransfer });
  });
};

describe('dragging in the layers panel', () => {
  beforeEach(() => {
    openNewGraph();
    doWithTestController(async (tc: any) => {
      for (const id of ['first', 'second']) {
        await tc.addNode('WidgetTextField', id, 0, 0);
        tc.getNodeByID(id).setNodeName(id);
      }
    });
    setSurfaceLayout('page', [
      {
        direction: 'column',
        children: [{ widget: 'first' }, { widget: 'second' }],
      },
    ]);
    enterDashboardEditMode();
    doWithTestController((tc: any) => {
      tc.toggleRightSideDrawer(VISIBILITY_ACTION.OPEN);
    });
    cy.get('[data-cy="interface-settings-tab"]').click({ force: true });
    outline().should('deep.equal', [
      '0 Root',
      '1 Container',
      '2 first',
      '2 second',
    ]);
  });

  it('moves a widget out of its container, above it', () => {
    drag('second', 'Container', 0.1);
    outline().should('deep.equal', [
      '0 Root',
      '1 second',
      '1 Container',
      '2 first',
    ]);
  });

  it('puts a widget dropped on Root first on the page', () => {
    drag('second', 'Root', 0.5);
    outline().should('deep.equal', [
      '0 Root',
      '1 second',
      '1 Container',
      '2 first',
    ]);
  });

  it('moves the last widget out below its container by dragging left', () => {
    // over the label it stays in the container; left of its indent it leaves
    drag('first', 'second', 0.9, 0);
    outline().should('deep.equal', [
      '0 Root',
      '1 Container',
      '2 second',
      '1 first',
    ]);
  });
});
