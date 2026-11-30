import { getPreset } from '../../../../../src/presets/presets';
import {
  clearGraph,
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

const VALUE = 'Initial Value';
const SAMPLE = {
  name: 'My app',
  port: 8080,
  debug: false,
  database: { host: 'localhost', 'pool size': 4, 'use ssl': true },
};
const preset = getPreset('preset:settingsform')!;

const nodesNamed = (tc: any, name: string) =>
  tc.getNodes().filter((node: any) => node.nodeName === name);
const insert = async (tc: any, x = 0, fromSocket?: any) => {
  const added = await tc
    .getGraph()
    .insertPreset(preset, { x, y: 0 }, fromSocket);
  await tc.waitForPendingExecution();
  return added;
};
const insertPreset = async (tc: any, key: string) => {
  const added = await tc
    .getGraph()
    .insertPreset(getPreset(key)!, { x: 0, y: 0 });
  await tc.waitForPendingExecution();
  return added;
};
const findIn = (nodes: any[], name: string) =>
  nodes.find((node: any) => node.nodeName === name);
// a list fills a moment after the paste, once its template has run
const shouldShowSample = (getList: (tc: any) => any) =>
  shouldWithTestController((tc: any) => {
    expect(getList(tc).getOutputData('Output')).to.deep.equal(SAMPLE);
  });
const row = (list: any, path: unknown[]) => ({
  ownerId: list.id,
  rowKey: JSON.stringify(path),
});

describe('presets', () => {
  before(() => {
    openNewGraph();
  });

  beforeEach(() => {
    clearGraph();
  });

  it('spreads the settings form into nodes that make a working form', () => {
    let ids: string[] = [];
    doWithTestController(async (tc: any) => {
      const added = await insert(tc);
      ids = added.map((node: any) => node.id);
      expect(added).to.have.length(preset.data.nodes.length);
      expect(tc.getNodes()).to.have.length(preset.data.nodes.length);
      // one group around them, as the preset has
      expect(tc.getGroups().map((group: any) => group.name)).to.deep.equal([
        'Settings form',
      ]);
      expect(findIn(added, 'Settings form').getInputData('Template')).to.equal(
        'Settings field',
      );
      // a graph without a page gets the preset's, never the template's body
      expect(tc.getGraph().defaultUISurfaceNodeId).to.equal(
        findIn(added, 'Settings page').id,
      );
    });
    shouldShowSample((tc) => nodesNamed(tc, 'Settings form')[0]);

    doWithTestController(async (tc: any) => {
      const added = ids.map((id) => tc.getNodeByID(id));
      const list = findIn(added, 'Settings form');
      expect(list.rows.map((r: any) => r.key)).to.include(
        '["database","pool size"]',
      );
      added.forEach((node: any) =>
        expect(tc.doesNodeHaveError(node.id), node.nodeName).to.equal(false),
      );

      // every kind of value is editable and lands where it came from
      await tc.applyWidgetEdit(
        findIn(added, 'Number value'),
        VALUE,
        8,
        row(list, ['database', 'pool size']),
      );
      await tc.applyWidgetEdit(
        findIn(added, 'On/off value'),
        VALUE,
        true,
        row(list, ['debug']),
      );
      await tc.applyWidgetEdit(
        findIn(added, 'Text value'),
        VALUE,
        'db.local',
        row(list, ['database', 'host']),
      );
      expect(list.getOutputData('Output')).to.deep.equal({
        ...SAMPLE,
        debug: true,
        database: { ...SAMPLE.database, host: 'db.local', 'pool size': 8 },
      });
    });
  });

  it('adds a second copy with a template of its own, undone in one step', () => {
    let first: string[] = [];
    let second: string[] = [];
    doWithTestController(async (tc: any) => {
      first = (await insert(tc)).map((node: any) => node.id);
      second = (await insert(tc, 3000)).map((node: any) => node.id);
      expect(nodesNamed(tc, 'Settings field')).to.have.length(1);
      expect(nodesNamed(tc, 'Settings field 2')).to.have.length(1);
    });
    const listOf = (tc: any, ids: string[]) =>
      findIn(
        ids.map((id) => tc.getNodeByID(id)),
        'Settings form',
      );
    shouldShowSample((tc) => listOf(tc, first));
    shouldShowSample((tc) => listOf(tc, second));

    doWithTestController(async (tc: any) => {
      const lists = [listOf(tc, first), listOf(tc, second)];
      expect(lists.map((list) => list.getInputData('Template'))).to.deep.equal([
        'Settings field',
        'Settings field 2',
      ]);
      // the copies share nothing: an edit in one leaves the other alone
      await tc.applyWidgetEdit(
        findIn(
          first.map((id) => tc.getNodeByID(id)),
          'Text value',
        ),
        VALUE,
        'Other app',
        row(lists[0], ['name']),
      );
      expect(lists[0].getOutputData('Output').name).to.equal('Other app');
      expect(lists[1].getOutputData('Output').name).to.equal('My app');

      // one undo takes the whole second copy away, and only that
      await tc.undo();
      expect(tc.getNodes().map((node: any) => node.id)).to.have.members(first);
    });
  });

  it('shows a card per app, each with its picture', () => {
    let listId = '';
    doWithTestController(async (tc: any) => {
      const added = await insertPreset(tc, 'preset:appcard');
      listId = findIn(added, 'App cards').id;
      added.forEach((node: any) =>
        expect(tc.doesNodeHaveError(node.id), node.nodeName).to.equal(false),
      );
      expect(tc.getGraph().defaultUISurfaceNodeId).to.equal(
        findIn(added, 'App gallery').id,
      );
    });
    cy.then(() =>
      cy
        .get(`[data-cy="repeat-template of ${listId}"]`)
        .should('contain.text', 'Mood journal')
        .and('contain.text', 'Secret Santa')
        .find('img')
        .should('have.length', 3),
    );
  });

  it('shows a stat card per value, with a bar only where there is progress', () => {
    let listId = '';
    doWithTestController(async (tc: any) => {
      const added = await insertPreset(tc, 'preset:statcard');
      listId = findIn(added, 'Stat cards').id;
      added.forEach((node: any) =>
        expect(tc.doesNodeHaveError(node.id), node.nodeName).to.equal(false),
      );
    });
    cy.then(() =>
      cy
        .get(`[data-cy="repeat-template of ${listId}"]`)
        .should('contain.text', '99.98%')
        .and('contain.text', 'of 50 GB')
        .find('[data-cy="progress-bar"]')
        .should('have.length', 2),
    );
  });

  it('takes its data from a wire dragged out of an output', () => {
    doWithTestController(async (tc: any) => {
      const source = await tc.addNode('Constant', 'source', -600, 0);
      source.setInputData('In', { title: 'Hello' });
      await source.executeOptimizedChain();
      const added = await insert(tc, 0, source.getOutputSocketByName('Out'));

      // the sample is left out, so nothing else feeds the list
      expect(findIn(added, 'Settings JSON')).to.equal(undefined);
      const list = findIn(added, 'Settings form');
      expect(tc.getInputLinkSourceNodeID(list.id, 'Items')).to.equal('source');
    });
    shouldWithTestController((tc: any) => {
      const list = nodesNamed(tc, 'Settings form')[0];
      expect(list.getOutputData('Output')).to.deep.equal({ title: 'Hello' });
    });
  });
});
