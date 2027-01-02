import {
  getPreset,
  getPresetNodeIds,
  PRESETS,
} from '../../../../../src/presets/presets';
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
const nodeCount = (key: string) =>
  getPresetNodeIds(getPreset(key)!.steps).length;

const nodesNamed = (tc: any, name: string) =>
  tc.getNodes().filter((node: any) => node.nodeName === name);
const insert = async (tc: any, x = 0, fromSocket?: any) => {
  const added = await tc.insertPreset(preset.key, { x, y: 0 }, fromSocket);
  await tc.waitForPendingExecution();
  return added;
};
const insertPreset = async (tc: any, key: string) => {
  const added = await tc.insertPreset(key);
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
      expect(added).to.have.length(nodeCount(preset.key));
      expect(tc.getNodes()).to.have.length(nodeCount(preset.key));
      // loose nodes, free to go in a group of the app's own
      expect(tc.getGroups()).to.have.length(0);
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
      const where = (ids: string[]) =>
        ids.map((id) => {
          const node = tc.getNodeByID(id);
          return [id, node.x, node.y, node.nodeWidth, node.nodeHeight];
        });
      const placed = where(second);
      await tc.undo();
      expect(tc.getNodes().map((node: any) => node.id)).to.have.members(first);

      // and one redo brings it back as it was, laid out the same
      await tc.redo();
      await tc.waitForPendingExecution();
      expect(where(second)).to.deep.equal(placed);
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
        // the page shows the list, and so do its node and the page's on the
        // canvas: count in one of them
        .first()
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
        .first()
        .find('[data-cy="progress-bar"]')
        .should('have.length', 2),
    );
  });

  it('shows a picture per image, whole, from a wire that brings a list', () => {
    // wide and tall, one more than a list shows by default
    const pictures = Array.from({ length: 51 }, (_, i) => {
      const [width, height] = i % 2 ? [40, 80] : [80, 40];
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="hsl(${i * 7},80%,50%)"/></svg>`;
      return `data:image/svg+xml;base64,${btoa(svg)}`;
    });
    let listId = '';
    doWithTestController(async (tc: any) => {
      const samples = await insertPreset(tc, 'preset:imagegallery');
      samples.forEach((node: any) =>
        expect(tc.doesNodeHaveError(node.id), node.nodeName).to.equal(false),
      );
      expect(findIn(samples, 'Image gallery').rows).to.have.length(6);
      expect(tc.getGraph().defaultUISurfaceNodeId).to.equal(
        findIn(samples, 'Gallery page').id,
      );
      await tc.undo();
      expect(tc.getNodes()).to.have.length(0);

      const source = await tc.addNode('Constant', 'source', -600, 0);
      source.setInputData('In', pictures);
      await source.executeOptimizedChain();
      const added = await tc.insertPreset(
        'preset:imagegallery',
        { x: 0, y: 0 },
        source.getOutputSocketByName('Out'),
      );
      await tc.waitForPendingExecution();
      expect(findIn(added, 'Pictures')).to.equal(undefined);
      listId = findIn(added, 'Image gallery').id;
      tc.toggleDashboard('OPEN');
    });
    cy.then(() =>
      cy
        .get(`[data-cy="dashboard"] [data-cy="repeat-template of ${listId}"]`)
        .first()
        .find('img')
        .should(($images) => {
          expect($images.toArray().map((img: any) => img.src)).to.deep.equal(
            pictures,
          );
          // not cropped to one shape
          [...$images].slice(0, 2).forEach((img: any) => {
            expect(img.clientWidth).to.be.greaterThan(0);
            expect(img.clientWidth / img.clientHeight).to.be.closeTo(
              img.naturalWidth / img.naturalHeight,
              0.05,
            );
          });
        }),
    );
    doWithTestController((tc: any) => tc.toggleDashboard('CLOSE'));
  });

  PRESETS.forEach(({ key, name }) => {
    it(`lays out ${name} so every wire runs left to right`, () => {
      doWithTestController(async (tc: any) => {
        const added = await insertPreset(tc, key);
        // a frame hands its parameters out of its left block and takes its
        // results in its right block, as macroFrame.ts draws
        const LEFT_BLOCK = 120;
        const RIGHT_BLOCK = 60;
        const isFrame = (node: any) => node.type === 'uitemplate';
        const right = (node: any) => node.x + node.nodeWidth;
        const bottom = (node: any) => node.y + node.nodeHeight;
        const contains = (frame: any, node: any) =>
          isFrame(frame) &&
          node.x >= frame.x + LEFT_BLOCK &&
          right(node) <= right(frame) - RIGHT_BLOCK &&
          node.y >= frame.y &&
          bottom(node) <= bottom(frame);
        added.forEach((target: any) =>
          target.getAllInputSockets().forEach((socket: any) =>
            socket.links.forEach((link: any) => {
              const source = link.getSource().getNode();
              const wire = `${source.nodeName} -> ${target.nodeName}`;
              const forward = isFrame(source)
                ? contains(source, target)
                : isFrame(target)
                  ? contains(target, source)
                  : right(source) < target.x;
              expect(forward, wire).to.equal(true);
            }),
          ),
        );
        // a template's frame is on top, what places it below
        added
          .filter(isFrame)
          .forEach((frame: any) =>
            added
              .filter(
                (node: any) =>
                  node !== frame && !added.some((f: any) => contains(f, node)),
              )
              .forEach((node: any) =>
                expect(
                  frame.y < node.y,
                  `${frame.nodeName} above ${node.nodeName}`,
                ).to.equal(true),
              ),
          );
        // nodes only overlap a frame they sit in
        added.forEach((a: any, i: number) =>
          added.slice(i + 1).forEach((b: any) => {
            if (contains(a, b) || contains(b, a)) return;
            const overlap =
              a.x < right(b) &&
              b.x < right(a) &&
              a.y < bottom(b) &&
              b.y < bottom(a);
            expect(overlap, `${a.nodeName} / ${b.nodeName}`).to.equal(false);
          }),
        );
      });
    });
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
