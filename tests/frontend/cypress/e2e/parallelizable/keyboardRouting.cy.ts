import {
  addToDashboard,
  clearGraph,
  closeBothDrawers,
  doWithTestController,
  exitDashboardEditMode,
  openNewGraph,
  saveGraph,
  shouldWithTestController,
} from '../helpers';
import { VISIBILITY_ACTION } from '../../../../../src/utils/constants_shared';

const preview = '[data-cy="dashboard"]';
const canvas = 'canvas[data-keyboard-scope="editor"]';
const exit = '[data-cy="app-view-exit-button"]';

const expectKey = (key: string) =>
  shouldWithTestController((controller) => {
    expect(controller.getNodeOutputValue('keyboard', 'key')).to.eq(key);
  });

const expectVictim = () =>
  shouldWithTestController((controller) => {
    expect(controller.getNodes().map((node) => node.id)).to.include('victim');
  });

const enterApp = () => {
  cy.get(canvas).focus().type('t');
  cy.get(exit).should('be.visible');
  cy.get(preview).should('be.focused');
};

describe('Keyboard ownership', () => {
  before(() => openNewGraph());

  beforeEach(() => {
    cy.viewport(1600, 900);
    clearGraph();
    closeBothDrawers();
    doWithTestController(async (controller) => {
      await controller.addNode('Keyboard', 'keyboard');
      await controller.addNode('Constant', 'victim');
      controller.setNodeInputValue('keyboard', 'keep last', true);
      const keyboard = controller.getNodeByID('keyboard');
      keyboard.setOutputData('key', '');
      cy.spy(keyboard, 'executeChildren').as('appKey');
      controller.selectNodesById(['victim']);
    });
    cy.get(canvas).focus();
  });

  it('keeps editor typing and node deletion out of the app', () => {
    cy.get(canvas).type('q{backspace}');
    shouldWithTestController((controller) => {
      expect(controller.getNodes().map((node) => node.id)).not.to.include(
        'victim',
      );
    });
    cy.get('@appKey').should('not.have.been.called');
  });

  it('consumes T on entry and Escape on exit, while app letters and Backspace stay in the app', () => {
    enterApp();
    // Holding the entry shortcut must not leak its auto-repeat into the app.
    cy.get(preview).trigger('keydown', {
      key: 't',
      code: 'KeyT',
      repeat: true,
    });
    cy.get('@appKey').should('not.have.been.called');
    cy.get(preview).type('tem1{backspace}');
    expectKey('Backspace');
    cy.get('@appKey').should('have.callCount', 5);
    expectVictim();
    cy.get(exit).should('be.visible');
    cy.realPress('Escape');
    cy.get(exit).should('not.exist');
    cy.get(canvas).should('be.focused');
    cy.get('@appKey').should('have.callCount', 5);
  });

  it('saves without sending S to the app', () => {
    enterApp();
    cy.get(preview).type('q');
    saveGraph();
    expectKey('q');
    cy.get('@appKey').should('have.been.calledOnce');
  });

  it('keeps Tab navigation and handled events out of the app', () => {
    enterApp();
    cy.get(canvas).should('have.attr', 'tabindex', '-1');
    cy.get(preview).then(($preview) => {
      $preview[0].addEventListener(
        'keydown',
        (event) => event.preventDefault(),
        { once: true },
      );
    });
    cy.get(preview).type('q');
    cy.realPress('Tab');
    cy.get('@appKey').should('not.have.been.called');
    cy.focused().should('not.match', canvas);
    cy.get(exit).focus();
    cy.realPress('Enter');
    cy.get(exit).should('not.exist');
    cy.get(canvas).should('be.focused').and('have.attr', 'tabindex', '0');
  });

  it('gives a clicked or keyboard-focused live preview exclusive control', () => {
    doWithTestController((controller) =>
      controller.toggleDashboard(VISIBILITY_ACTION.OPEN),
    );
    cy.get(preview).click('center').should('be.focused').type('q{backspace}');
    expectKey('Backspace');
    expectVictim();
    cy.realPress('Escape');
    cy.get(canvas).should('be.focused').type('w');
    expectKey('Backspace');
    cy.get(preview).focus();
    cy.realPress('r');
    expectKey('r');
    cy.get(canvas).click('bottomRight').should('be.focused').type('q');
    expectKey('r');
  });

  for (const appView of [false, true]) {
    it(`protects the graph clipboard in ${appView ? 'App view' : 'a focused preview'}`, () => {
      if (appView) enterApp();
      else {
        doWithTestController((controller) =>
          controller.toggleDashboard(VISIBILITY_ACTION.OPEN),
        );
        cy.get(preview)
          .should('have.attr', 'data-keyboard-scope', 'app')
          .focus()
          .should('be.focused');
      }
      doWithTestController((controller) => {
        cy.spy(controller.getGraph(), 'perform_action_DeleteSelectedNodes').as(
          'deleteNodes',
        );
        cy.spy(controller.getGraph(), 'serializeSelection').as('copyNodes');
        cy.spy(controller.getGraph(), 'addNewNode').as('pasteNode');
      });
      cy.get(preview).then(($preview) => {
        const win = $preview[0].ownerDocument.defaultView;
        for (const type of ['cut', 'copy', 'paste']) {
          const data = new win.DataTransfer();
          data.setData('text/plain', 'Clipboard text');
          const event = new win.ClipboardEvent(type, {
            bubbles: true,
            cancelable: true,
            clipboardData: data,
          });
          $preview[0].dispatchEvent(event);
          expect(event.defaultPrevented, `${type} belongs to the app`).to.eq(
            false,
          );
        }
      });
      expectVictim();
      cy.get('@deleteNodes').should('not.have.been.called');
      cy.get('@copyNodes').should('not.have.been.called');
      cy.get('@pasteNode').should('not.have.been.called');
    });
  }

  it('leaves text editing, native button activation, and dialogs to their controls', () => {
    enterApp();
    doWithTestController((controller) =>
      controller.setNodeInputValue('keyboard', 'keep last', false),
    );
    // Real DOM controls exercise bubbling through the same live preview as widgets.
    cy.get(preview).then(($preview) => {
      const doc = $preview[0].ownerDocument;
      const controls = doc.createElement('div');
      controls.dataset.cy = 'keyboard-test-controls';
      controls.innerHTML =
        '<input aria-label="Test input"><div contenteditable="true" aria-label="Rich input"><span>text</span></div><button>Test button</button><div role="dialog" tabindex="0">Test dialog</div>';
      controls
        .querySelector('button')
        .addEventListener('click', cy.stub().as('buttonClick'));
      $preview[0].append(controls);
    });
    cy.get('[aria-label="Test input"]').type('abc{backspace}{esc}');
    cy.get('[aria-label="Rich input"]').type('abc{backspace}{esc}');
    cy.contains('button', 'Test button').focus();
    cy.realPress('Enter');
    cy.get('@buttonClick').should('have.been.calledOnce');
    cy.get('[data-cy="keyboard-test-controls"] [role="dialog"]').focus();
    cy.realPress('Escape');
    cy.get(exit).should('be.visible');
    cy.get('@appKey').should('not.have.been.called');
    cy.get('[data-cy="keyboard-test-controls"]').invoke('remove');
    cy.get(preview).focus();
    cy.realPress('Escape');
    cy.get(exit).should('not.exist');
  });

  it('releases an accepted key on window blur without accepting unrelated keyups', () => {
    enterApp();
    doWithTestController((controller) =>
      controller.setNodeInputValue('keyboard', 'keep last', false),
    );
    cy.get(preview).trigger('keydown', { key: 'q', code: 'KeyQ' });
    expectKey('q');
    cy.window().trigger('blur');
    expectKey('');
    cy.get(preview).trigger('keyup', { key: 'q', code: 'KeyQ' });
    cy.get('@appKey').should('have.callCount', 2);
  });

  it('keeps input in the preview when HTML replaces a focused game button', () => {
    doWithTestController(async (controller) => {
      await controller.addNode('HtmlRenderer', 'html');
      controller.setNodeInputValue('html', 'Html', '<button>Game key</button>');
      await controller.getNodeByID('html').executeOptimizedChain();
    });
    addToDashboard('html');
    exitDashboardEditMode();
    cy.get(preview).contains('button', 'Game key').click().should('be.focused');
    doWithTestController(async (controller) => {
      controller.setNodeInputValue(
        'html',
        'Html',
        '<button>Updated game key</button>',
      );
      await controller.getNodeByID('html').executeOptimizedChain();
    });
    cy.get(preview).contains('button', 'Updated game key').should('be.visible');
    cy.get(preview).should('be.focused');
    cy.realPress('q');
    expectKey('q');
    expectVictim();
  });
});
