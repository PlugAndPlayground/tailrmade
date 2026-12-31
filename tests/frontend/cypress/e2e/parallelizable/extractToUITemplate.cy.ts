import {
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

const VALUE = 'Initial Value';

const linkedSourceIds = (node: any, socketName: string) =>
  node
    .getInputSocketByName(socketName)
    .links.map((link: any) => link.getSource().getNode().id);

const reactUITargetIds = (node: any) =>
  node
    .getOutputSocketByName('ReactUI')
    .links.map((link: any) => link.getTarget().getNode().id);

describe('extract to UI template', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('wraps the selected widgets into a template and places it instead', () => {
    doWithTestController(async (tc: any) => {
      await tc.addNode('UISurfaceNode', 'page', 1500, 0);
      await tc.addNode('WidgetTextField', 'w1', 0, 0);
      await tc.addNode('WidgetTextField', 'w2', 0, 400);
      await tc.connectNodesByID('w1', 'page', 'ReactUI');
      await tc.connectNodesByID('w2', 'page', 'ReactUI');

      // data coming in from outside, and going out to outside
      await tc.addNode('Constant', 'in', -800, 0);
      tc.getNodeByID('in').setInputData('In', 'hello');
      await tc.executeNodeByID('in');
      await tc.connectNodesByID('in', 'w1', 'Out', VALUE);
      await tc.addNode('Constant', 'out', 800, 800);
      await tc.connectNodesByID('w2', 'out', 'Out', 'In');

      tc.selectNodesById(['w1', 'w2']);
    });

    cy.get('body').type('{shift}T');

    shouldWithTestController((tc: any) => {
      const graphNodes: any[] = tc.getNodes();
      const template = graphNodes.find((node) => node.type === 'uitemplate');
      const placement = graphNodes.find(
        (node) => node.type === 'placetemplate',
      );
      expect(template, 'template').to.exist;
      expect(placement, 'placement').to.exist;

      // the widgets are on a new page that is the template's body
      const body = template.getBodySurface();
      expect(body).to.exist;
      expect(body.id).not.to.equal('page');
      expect(reactUITargetIds(tc.getNodeByID('w1'))).to.deep.equal([body.id]);
      expect(reactUITargetIds(tc.getNodeByID('w2'))).to.deep.equal([body.id]);

      // incoming data became a parameter, outgoing data an output
      expect(linkedSourceIds(tc.getNodeByID('w1'), VALUE)).to.deep.equal([
        template.id,
      ]);
      expect(linkedSourceIds(template, 'Output 1')).to.deep.equal(['w2']);

      // the placement shows the template where the widgets were
      expect(placement.getInputData('Template')).to.equal(template.nodeName);
      expect(linkedSourceIds(placement, 'Parameter 1')).to.deep.equal(['in']);
      expect(linkedSourceIds(tc.getNodeByID('out'), 'In')).to.deep.equal([
        placement.id,
      ]);
      expect(reactUITargetIds(placement)).to.deep.equal(['page']);
      expect(placement.capture.snapshots.w1?.[VALUE]).to.equal('hello');
    });
  });
});
