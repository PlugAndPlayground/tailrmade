import { VISIBILITY_ACTION } from '../../../../../src/utils/constants_shared';
import {
  controlOrMetaKey,
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

const VALUE = 'Initial Value';
const SELECTED = 'Selected Options';
const IS_EVEN_ROW =
  '(a) => {\n\treturn Number(String(a).split("-")[1]) % 2 === 0;\n}';

async function addTemplate(tc: any, id: string) {
  await tc.addNode('UITemplate', id, -1500, -400);
  await tc.addNode('UISurfaceNode', `${id}-sf`, 400, 0);
  await tc.connectNodesByID(`${id}-sf`, id, 'ReactUI', 'UI');
  return tc.getNodeByID(id);
}

async function addWidget(
  tc: any,
  template: string,
  id: string,
  type = 'WidgetTextField',
) {
  await tc.addNode(type, id, -200, 0);
  await tc.connectNodesByID(id, `${template}-sf`, 'ReactUI');
  return tc.getNodeByID(id);
}

async function addRepeat(tc: any, template: any, id: string, items: unknown) {
  await tc.addNode('RepeatTemplate', id, 800, 0);
  const repeat = tc.getNodeByID(id);
  repeat.setInputData('Template', template.nodeName);
  repeat.updateTemplateSockets();
  if (repeat.getInputSocketByName('Parameter 1')) {
    repeat.setInputData('Parameter 1', 'entry');
  }
  repeat.setInputData('Items', items);
  await repeat.executeOptimizedChain();
  return repeat;
}

async function addPlace(tc: any, template: any, id: string) {
  await tc.addNode('PlaceTemplate', id, 800, 400);
  const place = tc.getNodeByID(id);
  place.setInputData('Template', template.nodeName);
  place.updateTemplateSockets();
  await place.executeOptimizedChain();
  return place;
}

const rowValues = (repeat: any, nodeId: string, socket = VALUE) =>
  repeat.rows.map((row: any) => row.capture.snapshots[nodeId]?.[socket]);

const rowInstance = (repeat: any, nodeId: string, index: number) => ({
  ownerId: repeat.id,
  rowKey: repeat.rows[index].key,
  snapshot: repeat.rows[index].capture.snapshots[nodeId],
});

// a hung pass would otherwise only show up as Cypress's generic timeout
const settlesWithin = (promise: Promise<unknown>, ms = 5000) =>
  Promise.race([
    promise.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), ms)),
  ]);

describe('template placements', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('runs a placement nested in a template, per row of the outer one', () => {
    doWithTestController(async (tc: any) => {
      const inner = await addTemplate(tc, 'inner');
      await addWidget(tc, 'inner', 'inner-w');
      await tc.connectNodesByID('inner', 'inner-w', 'Parameter 1', VALUE);

      const outer = await addTemplate(tc, 'outer');
      const place = await addPlace(tc, inner, 'nested');
      await tc.connectNodesByID(
        'outer',
        'nested',
        'Parameter 1',
        'Parameter 1',
      );
      await tc.connectNodesByID('nested', 'outer-sf', 'ReactUI');

      const repeat = await addRepeat(tc, outer, 'outer-rep', ['x', 'y']);
      expect(await settlesWithin(repeat.executeOptimizedChain())).to.equal(
        true,
      );
      expect(
        repeat.rows.map(
          (row: any) =>
            row.capture.snapshots.nested.__templatePlacedState.snapshots[
              'inner-w'
            ][VALUE],
        ),
      ).to.deep.equal(['x', 'y']);

      // and the queues are not left blocked for anything run afterwards
      expect(await settlesWithin(place.executeOptimizedChain())).to.equal(true);
    });
  });

  // a Repeat of "t" nested in "outer", whose rows feed it their own items
  async function addNestedRepeat(tc: any, widgetType = 'WidgetTextField') {
    const inner = await addTemplate(tc, 't');
    const widget = await addWidget(tc, 't', 't-w', widgetType);
    await tc.connectNodesByID(
      't',
      't-w',
      'Parameter 1',
      widgetType === 'WidgetButton' ? 'On value' : VALUE,
    );
    const outer = await addTemplate(tc, 'outer');
    await addRepeat(tc, inner, 'nested', []);
    await tc.connectNodesByID('outer', 'nested', 'Parameter 1', 'Items');
    await tc.connectNodesByID('nested', 'outer-sf', 'ReactUI');
    const repeat = await addRepeat(tc, outer, 'outer-rep', [
      ['a', 'b'],
      ['c', 'd'],
    ]);
    const nestedValues = () =>
      repeat.rows.map((row: any) =>
        row.capture.snapshots.nested.__templatePlacedState.map(
          (inner: any) => inner.capture.snapshots['t-w'][VALUE],
        ),
      );
    const inOuterRow = (outerIndex: number, innerKey: string) => ({
      ownerId: 'nested',
      rowKey: innerKey,
      parent: { ownerId: 'outer-rep', rowKey: repeat.rows[outerIndex].key },
      snapshot: repeat.rows[
        outerIndex
      ].capture.snapshots.nested.__templatePlacedState.find(
        (inner: any) => inner.key === innerKey,
      ).capture.snapshots['t-w'],
    });
    return { widget, nestedValues, inOuterRow };
  }

  it('keeps an edit in a nested placement to the outer row it was made in', () => {
    doWithTestController(async (tc: any) => {
      const { widget, nestedValues, inOuterRow } = await addNestedRepeat(tc);
      expect(nestedValues()).to.deep.equal([
        ['a', 'b'],
        ['c', 'd'],
      ]);

      await widget.handleOnChange('B!', inOuterRow(0, '1'));
      expect(nestedValues()).to.deep.equal([
        ['a', 'B!'],
        ['c', 'd'],
      ]);
      // the shared inner placement keeps none of it
      expect(tc.getNodeByID('nested').getInputData('Edits')).to.deep.equal({});

      await widget.handleOnChange('C!', inOuterRow(1, '0'));
      expect(nestedValues()).to.deep.equal([
        ['a', 'B!'],
        ['C!', 'd'],
      ]);

      await tc.undo();
      expect(nestedValues()).to.deep.equal([
        ['a', 'B!'],
        ['c', 'd'],
      ]);
      await tc.undo();
      expect(nestedValues()).to.deep.equal([
        ['a', 'b'],
        ['c', 'd'],
      ]);
    });
  });

  it('fires a button in a nested placement with its outer row in place', () => {
    doWithTestController(async (tc: any) => {
      const { widget, inOuterRow } = await addNestedRepeat(tc, 'WidgetButton');
      const fired: unknown[] = [];
      const parameter = tc
        .getNodeByID('t')
        .getOutputSocketByName('Parameter 1');
      const fire = widget.getOutputSocketByName('Out');
      const setDataAndWait = fire.setDataAndWait.bind(fire);
      fire.setDataAndWait = (value: unknown) => {
        // what the press reaches sees its inner row, inside its outer row
        fired.push([value, parameter.data]);
        return setDataAndWait(value);
      };
      // not the outer row that ran last, whose values the shared nodes still hold
      await widget.handleOnClick(inOuterRow(0, '0'));
      expect(fired).to.deep.equal([
        ['a', 'a'],
        [0, 'a'],
      ]);
    });
  });

  it('reports a template that places itself instead of hanging', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      const inside = await addPlace(tc, template, 'inside');
      await tc.connectNodesByID('t', 'inside', 'Parameter 2', 'Parameter 1');

      const outside = await addPlace(tc, template, 'outside');
      expect(await settlesWithin(outside.executeOptimizedChain())).to.equal(
        true,
      );
      expect(outside.status.node.getName()).to.contain('Error');
      expect(inside).to.exist;
    });
  });

  it('types a conditional the same whichever order it was built in', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      await addWidget(tc, 't', 't-w');
      await tc.addNode('CustomFunction', 'test', -500, 600);
      const test = tc.getNodeByID('test');
      test.setInputData('Main Thread', true);
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      await tc.connectNodesByID('t', 'test', 'Parameter 1', 'a');
      // the code arrives after the wiring, so the output has its default type
      test.setInputData('Code', IS_EVEN_ROW);
      await test.executeOptimizedChain();
      await tc.connectNodesByID(
        'test',
        't-sf',
        undefined,
        'Text Field visible',
      );

      const repeat = await addRepeat(tc, template, 'rep', [
        'row-0',
        'row-1',
        'row-2',
        'row-3',
      ]);
      expect(
        repeat.rows.map((row: any) => {
          const items: any[] = Object.values(row.capture.trees['t-sf']);
          return items.find((item) => item.props?.id === 'NODE_t-w').hidden;
        }),
      ).to.deep.equal([false, true, false, true]);
    });
  });

  it('keeps an edit in the placement and row it was made in', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t-w', 't', 'Out', 'Output 1');
      widget.setInputData(VALUE, 'AUTHORED');
      await widget.executeOptimizedChain();

      const repeat = await addRepeat(tc, template, 'rep', ['a', 'b']);
      const placeA = await addPlace(tc, template, 'place-a');
      const placeB = await addPlace(tc, template, 'place-b');

      await tc.applyWidgetEdit(widget, VALUE, 'EDITED', {
        ownerId: 'rep',
        rowKey: '1',
      });
      expect(rowValues(repeat, 't-w')).to.deep.equal(['AUTHORED', 'EDITED']);
      // no parameter reaches this widget, and its output still has to follow
      expect(repeat.getOutputData('Output')).to.deep.equal([
        'AUTHORED',
        'EDITED',
      ]);

      await tc.applyWidgetEdit(widget, VALUE, 'A-ONLY', { ownerId: 'place-a' });
      await placeB.executeOptimizedChain();
      expect(placeA.capture.snapshots['t-w'][VALUE]).to.equal('A-ONLY');
      expect(placeB.capture.snapshots['t-w'][VALUE]).to.equal('AUTHORED');
      expect(placeB.capture.outputs['Output 1']).to.equal('AUTHORED');

      // the shared node stays the author's, and a later change reaches everyone
      expect(widget.getInputData(VALUE)).to.equal('AUTHORED');
      widget.setInputData(VALUE, 'AUTHOR-CHANGED');
      await repeat.executeOptimizedChain();
      expect(rowValues(repeat, 't-w')).to.deep.equal([
        'AUTHOR-CHANGED',
        'EDITED',
      ]);
    });
  });

  it('drops every row edit when Clear edits fires', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', ['a', 'b']);
      await tc.applyWidgetEdit(widget, VALUE, 'B!', {
        ownerId: 'rep',
        rowKey: '1',
      });
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a', 'B!']);

      // a trigger ignores the first value it ever gets
      const clear = repeat.getNodeTriggerSocketByName('Clear edits');
      await clear.setDataAndWait(0);
      await clear.setDataAndWait(1);
      expect(repeat.getInputData('Edits')).to.deep.equal({});
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a', 'b']);
    });
  });

  it('re-evaluates only the edited row', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', ['a', 'b', 'c']);

      const [first, , third] = repeat.rows;
      await tc.applyWidgetEdit(widget, VALUE, 'B!', {
        ownerId: 'rep',
        rowKey: '1',
      });
      expect(repeat.rows[0].capture).to.equal(first.capture);
      expect(repeat.rows[2].capture).to.equal(third.capture);
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a', 'B!', 'c']);
    });
  });

  it('lets the latest edit of a parameter with several targets win', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const first = await addWidget(tc, 't', 'w0');
      const second = await addWidget(tc, 't', 'w1');
      await tc.connectNodesByID('t', 'w0', 'Parameter 1', VALUE);
      await tc.connectNodesByID('t', 'w1', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', ['a', 'b']);

      const row = { ownerId: 'rep', rowKey: '0' };
      await tc.applyWidgetEdit(first, VALUE, 'first-edit', row);
      await tc.applyWidgetEdit(second, VALUE, 'second-edit', row);
      expect(rowValues(repeat, 'w0')).to.deep.equal(['second-edit', 'b']);
      expect(rowValues(repeat, 'w1')).to.deep.equal(['second-edit', 'b']);
    });
  });

  it('puts a row back to following its data when an edit is undone', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', ['a', 'b']);
      const setItems = async (items: string[]) => {
        repeat.setInputData('Items', items);
        await repeat.executeOptimizedChain();
      };

      await widget.handleOnChange('edited', rowInstance(repeat, 't-w', 1));
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a', 'edited']);

      await tc.undo();
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a', 'b']);
      await setItems(['a', 'changed']);
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a', 'changed']);

      await tc.redo();
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a', 'edited']);
      await setItems(['a', 'ignored']);
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a', 'edited']);

      await tc.undo();
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a', 'ignored']);
    });
  });

  it('puts a placement back to following its author when undone', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      widget.setInputData(VALUE, 'AUTHORED');
      await widget.executeOptimizedChain();
      const place = await addPlace(tc, template, 'place');

      await widget.handleOnChange('edited', { ownerId: 'place' });
      expect(place.capture.snapshots['t-w'][VALUE]).to.equal('edited');

      await tc.undo();
      expect(place.capture.snapshots['t-w'][VALUE]).to.equal('AUTHORED');
      widget.setInputData(VALUE, 'CHANGED');
      await place.executeOptimizedChain();
      expect(place.capture.snapshots['t-w'][VALUE]).to.equal('CHANGED');
    });
  });

  it('brings back the edit a newer one replaced when undone', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const first = await addWidget(tc, 't', 'w0');
      const second = await addWidget(tc, 't', 'w1');
      await tc.connectNodesByID('t', 'w0', 'Parameter 1', VALUE);
      await tc.connectNodesByID('t', 'w1', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', ['a', 'b']);

      await first.handleOnChange('first', rowInstance(repeat, 'w0', 0));
      await second.handleOnChange('second', rowInstance(repeat, 'w1', 0));
      expect(rowValues(repeat, 'w0')).to.deep.equal(['second', 'b']);

      await tc.undo();
      expect(rowValues(repeat, 'w0')).to.deep.equal(['first', 'b']);
      await tc.undo();
      expect(rowValues(repeat, 'w0')).to.deep.equal(['a', 'b']);
    });
  });

  it('still undoes a widget outside any template', () => {
    doWithTestController(async (tc: any) => {
      await tc.addNode('WidgetTextField', 'plain', 0, 0);
      const widget = tc.getNodeByID('plain');
      widget.setInputData(VALUE, 'before');
      await widget.handleOnChange('after');
      expect(widget.getInputData(VALUE)).to.equal('after');
      expect(widget.getOutputData('Out')).to.equal('after');

      await tc.undo();
      expect(widget.getInputData(VALUE)).to.equal('before');
      expect(widget.getOutputData('Out')).to.equal('before');
    });
  });

  it('keeps one row of a slider from moving the next row to its limit', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const slider = await addWidget(tc, 't', 't-s', 'WidgetSlider');
      slider.setInputData('Min', 0);
      slider.setInputData(VALUE, 10);
      // the slider sits on its limit before any row runs
      template.setOutputData('Parameter 1', 10);
      await tc.connectNodesByID('t', 't-s', 'Parameter 1', 'Max');
      expect(slider.getInputData(VALUE)).to.equal(10);
      const repeat = await addRepeat(tc, template, 'rep', [10, 20, 30]);

      // a slider follows a moved limit it was sitting on, but the limit that
      // moved here is another row's
      expect(rowValues(repeat, 't-s')).to.deep.equal([10, 10, 10]);
      expect(slider.getInputData(VALUE)).to.equal(10);
    });
  });

  it('applies the settings of the row being edited', () => {
    doWithTestController(async (tc: any) => {
      const slider = await addTemplate(tc, 'num');
      const number = await addWidget(tc, 'num', 'num-w', 'WidgetSlider');
      await tc.connectNodesByID('num', 'num-w', 'Parameter 1', 'Decimals');
      const decimals = await addRepeat(tc, slider, 'num-rep', [3, 0]);
      await number.handleValueChange(1.2345, rowInstance(decimals, 'num-w', 0));
      expect(rowValues(decimals, 'num-w')[0]).to.equal(1.235);

      const fallback = await addTemplate(tc, 'fall');
      const dropdown = await addWidget(tc, 'fall', 'fall-w', 'WidgetDropdown');
      await tc.connectNodesByID(
        'fall',
        'fall-w',
        'Parameter 1',
        'Fallback Option',
      );
      const fallbacks = await addRepeat(tc, fallback, 'fall-rep', ['f0', 'f1']);
      await dropdown.handleOnChange(
        { target: { value: 'not-an-option' } },
        rowInstance(fallbacks, 'fall-w', 0),
      );
      expect(rowValues(fallbacks, 'fall-w', 'Selected Option')[0]).to.equal(
        'f0',
      );

      const free = await addTemplate(tc, 'free');
      const autocomplete = await addWidget(
        tc,
        'free',
        'free-w',
        'WidgetAutocomplete',
      );
      await tc.connectNodesByID(
        'free',
        'free-w',
        'Parameter 1',
        'Allow custom values',
      );
      const frees = await addRepeat(tc, free, 'free-rep', [true, false]);
      await autocomplete.handleOnChange(
        'custom',
        rowInstance(frees, 'free-w', 0),
      );
      expect(rowValues(frees, 'free-w', 'Selected Option')[0]).to.equal(
        'custom',
      );
    });
  });

  it('never gives two rows the same key', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', [
        { id: 'x' },
        { id: 'x#1' },
        { id: 'x' },
      ]);
      repeat.setInputData('Key field', 'id');
      await repeat.executeOptimizedChain();
      expect(repeat.rows.map((row: any) => row.key)).to.deep.equal([
        'x',
        'x#1',
        'x#2',
      ]);
    });
  });

  it('reads what a row shows, not what the shared node holds', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', ['first', 'last']);

      expect(widget.getInputData(VALUE)).to.equal('last');
      expect(
        tc.readWidgetValue(widget, VALUE, {
          ownerId: 'rep',
          rowKey: '0',
          snapshot: repeat.rows[0].capture.snapshots['t-w'],
        }),
      ).to.equal('first');
    });
  });

  it('fires a button with its own row in the shared nodes', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const button = await addWidget(tc, 't', 't-b', 'WidgetButton');
      await tc.connectNodesByID('t', 't-b', 'Parameter 1', 'On value');
      const repeat = await addRepeat(tc, template, 'rep', ['a', 'b']);

      const fired: unknown[] = [];
      const fire = button.getOutputSocketByName('Out');
      const setDataAndWait = fire.setDataAndWait.bind(fire);
      fire.setDataAndWait = (value: unknown) => {
        fired.push(value);
        return setDataAndWait(value);
      };
      await button.handleOnClick({
        ownerId: 'rep',
        rowKey: '0',
        snapshot: repeat.rows[0].capture.snapshots['t-b'],
      });
      expect(fired).to.deep.equal(['a', 0]);
      expect(button.getInputData('On value')).to.equal('a');
    });
  });

  it('lets a row button change the items of its own repeat', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const button = await addWidget(tc, 't', 't-b', 'WidgetButton');
      // session storage outlives the test, so a retry gets its own location
      const location = `templatePlacements-${Cypress._.uniqueId()}`;
      await tc.addNode('StorageWrite', 'write', -200, 300);
      const write = tc.getNodeByID('write');
      write.setInputData('Storage type', 'Session');
      write.setInputData('Location', location);
      write.setInputData('Key', 'picked');
      await tc.connectNodesByID('t', 'write', 'Parameter 1', 'Value');
      await tc.connectNodesByID('t-b', 'write', 'Out', 'Execute');
      await tc.addNode('StorageRead', 'read', 400, 300);
      const read = tc.getNodeByID('read');
      read.setInputData('Storage type', 'Session');
      read.setInputData('Location', location);
      read.setInputData('Key', 'picked');
      read.setInputData('Fallback value', ['a', 'b']);
      const repeat = await addRepeat(tc, template, 'rep', []);
      await tc.connectNodesByID('read', 'rep', 'Value', 'Items');
      await read.executeOptimizedChain();
      expect(repeat.rows.map((row: any) => row.entry)).to.deep.equal([
        'a',
        'b',
      ]);

      // the press writes state the repeat reads, from inside row b's pass
      const pressed = button.handleOnClick({ ownerId: 'rep', rowKey: '1' });
      expect(await settlesWithin(pressed)).to.equal(true);
    });
    shouldWithTestController((tc: any) => {
      expect(
        tc.getNodeByID('rep').rows.map((row: any) => row.entry),
      ).to.deep.equal(['b']);
    });
  });

  it('routes a checkbox and validates a selection against the row', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const box = await addWidget(tc, 't', 't-c', 'WidgetCheckbox');
      const dropdown = await addWidget(tc, 't', 't-d', 'WidgetDropdown');
      await tc.connectNodesByID('t', 't-d', 'Parameter 1', 'Options');
      const repeat = await addRepeat(tc, template, 'rep', [
        ['a', 'b'],
        ['c', 'd'],
      ]);
      const authored = box.getInputData(SELECTED);

      await box.handleCheckboxChange(
        { target: { value: box.getInputData('Options')[0] } },
        true,
        { ownerId: 'rep', rowKey: '0' },
      );
      expect(box.getInputData(SELECTED)).to.deep.equal(authored);
      expect(repeat.rows[0].capture.snapshots['t-c'][SELECTED]).to.have.length(
        authored.length + 1,
      );

      // 'a' is an option of row 0, while the shared node holds row 1's options
      await dropdown.handleOnChange(
        { target: { value: 'a' } },
        {
          ownerId: 'rep',
          rowKey: '0',
          snapshot: repeat.rows[0].capture.snapshots['t-d'],
        },
      );
      expect(rowValues(repeat, 't-d', 'Selected Option')[0]).to.equal('a');
    });
  });

  it('only stops what a pass runs from adapting, and releases it again', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      await tc.addNode('CustomFunction', 'feeder', -800, 0);
      await tc.connectNodesByID('feeder', 't-w', undefined, 'Label');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      await addRepeat(tc, template, 'rep', ['a']);

      expect(tc.isSharedNode(widget)).to.equal(true);
      expect(tc.isSharedNode(tc.getNodeByID('feeder'))).to.equal(false);

      await tc.getGraph().linkDisconnect('t-w', VALUE, false);
      expect(tc.isSharedNode(widget)).to.equal(false);
    });
  });

  it('empties a connected output the template no longer declares', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      widget.setInputData(VALUE, 'AUTHORED');
      await widget.executeOptimizedChain();
      await tc.connectNodesByID('t-w', 't', 'Out', 'Output 1');
      const place = await addPlace(tc, template, 'place');
      await tc.addNode('WidgetTextField', 'down', 1600, 400);
      await tc.connectNodesByID('place', 'down', 'Output 1', VALUE);
      await place.executeOptimizedChain();
      expect(tc.getNodeByID('down').getInputData(VALUE)).to.equal('AUTHORED');

      await tc.getGraph().linkDisconnect('t', 'Output 1', true);
      await place.executeOptimizedChain();
      // the socket stays for its link, as a parameter input does
      expect(place.getOutputSocketByName('Output 1').hasLink()).to.equal(true);
      expect(place.getOutputData('Output 1')).to.equal(undefined);
      expect(tc.getNodeByID('down').getInputData(VALUE)).to.not.equal(
        'AUTHORED',
      );
    });
  });

  it('refuses a placement that would embed its own template', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const place = await addPlace(tc, template, 'place');
      const added = await tc.connectNodesByID('place', 't-sf', 'ReactUI');
      expect(added).to.not.equal(true);
      expect(place.getOutputSocketByName('ReactUI').hasLink()).to.equal(false);
    });
  });

  it('binds entries and lays rows out as asked', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', [
        { key: 'field-key', id: 'same' },
        { key: 'other', id: 'same' },
      ]);

      // an explicit "from" means the entry's field, even one called key
      repeat.setInputData('Parameter 1', 'key');
      // repeated key values must not collide
      repeat.setInputData('Key field', 'id');
      await repeat.executeOptimizedChain();
      expect(rowValues(repeat, 't-w')).to.deep.equal(['field-key', 'other']);
      expect(repeat.rows.map((row: any) => row.key)).to.deep.equal([
        'same',
        'same#1',
      ]);
      await tc.applyWidgetEdit(widget, VALUE, 'edited', {
        ownerId: 'rep',
        rowKey: 'same#1',
      });
      expect(rowValues(repeat, 't-w')).to.deep.equal(['field-key', 'edited']);
    });
  });

  it('offers what an entry can fill a parameter with', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', [
        { Name: 'upper', name: 'lower' },
        { name: 'second', extra: 1 },
      ]);
      const from = () => repeat.getInputSocketByName('Parameter 1');
      const options = () =>
        from()
          .dataType.getOptions()
          .map((option: any) => option.text);
      const pick = async (value: string) => {
        repeat.setInputData('Parameter 1', value);
        await repeat.executeOptimizedChain();
        return rowValues(repeat, 't-w');
      };

      // fields of every entry, not just the first
      expect(options()).to.deep.equal([
        '',
        '-- Entire Object --',
        '-- Index --',
        'Name',
        'name',
        'extra',
      ]);
      expect(await pick('name')).to.deep.equal(['lower', 'second']);
      expect(await pick('-- Index --')).to.deep.equal(['0', '1']);

      repeat.setInputData('Items', { a: 'x', b: 'y' });
      expect(await pick('-- Index --')).to.deep.equal(['a', 'b']);
      expect(await pick('-- Entire Object --')).to.deep.equal(['x', 'y']);

      repeat.setInputData('Expand nested', true);
      expect(options()).to.deep.equal([
        '',
        '-- Entire Object --',
        '-- Index --',
        'path',
        'depth',
        'group',
      ]);
    });
  });

  it('migrates a text input to the dropdown and keeps its value', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      await addRepeat(tc, template, 'rep', ['a']);
      const stored = tc.getGraph().getSerializedStoredGraph();
      const saved = stored.graphData.nodes.find((n: any) => n.id === 'rep');
      delete saved.version;
      const savedFrom = saved.socketArray.find(
        (socket: any) => socket.name === 'Parameter 1',
      );
      savedFrom.name = 'Parameter 1 from';
      savedFrom.dataType = JSON.stringify({ class: 'StringType' });
      savedFrom.data = 'entry';
      await tc.getGraph().configure(stored);

      const repeat = tc.getNodeByID('rep');
      expect(repeat.getInputSocketByName('Parameter 1 from')).to.equal(
        undefined,
      );
      const from = repeat.getInputSocketByName('Parameter 1');
      expect(from.dataType.getName()).to.equal('Dynamic Enum');
      expect(from.data).to.equal('entry');
      await repeat.executeOptimizedChain();
      expect(rowValues(repeat, 't-w')).to.deep.equal(['a']);
    });
  });

  it('expands nested JSON into rows and rebuilds it from their outputs', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      await tc.connectNodesByID('t-w', 't', 'Out', 'Output 1');
      const depth = await addWidget(tc, 't', 't-d', 'WidgetNumberField');
      await tc.connectNodesByID('t', 't-d', 'Parameter 2', VALUE);
      const settings = { name: 'app', theme: { accent: 'red' }, tags: ['a'] };
      const repeat = await addRepeat(tc, template, 'rep', settings);
      repeat.setInputData('Parameter 2', 'depth');
      repeat.setInputData('Expand nested', true);
      await repeat.executeOptimizedChain();

      expect(repeat.rows.map((row: any) => row.key)).to.deep.equal([
        '["name"]',
        '["theme"]',
        '["theme","accent"]',
        '["tags"]',
        '["tags",0]',
      ]);
      expect(rowValues(repeat, 't-d')).to.deep.equal([0, 0, 1, 0, 1]);
      expect(repeat.getOutputData('Output')).to.deep.equal(settings);

      await tc.applyWidgetEdit(widget, VALUE, 'blue', {
        ownerId: 'rep',
        rowKey: '["theme","accent"]',
      });
      expect(repeat.getOutputData('Output')).to.deep.equal({
        ...settings,
        theme: { accent: 'blue' },
      });
    });
  });

  it('builds a settings form from Type of and Select by key alone', () => {
    doWithTestController(async (tc: any) => {
      const template = await addTemplate(tc, 't');
      const text = await addWidget(tc, 't', 't-text');
      const number = await addWidget(tc, 't', 't-num', 'WidgetNumberField');
      const flag = await addWidget(tc, 't', 't-flag', 'WidgetSwitch');
      await tc.addNode('TypeOf', 't-type', -600, 600);
      await tc.addNode('SelectByKey', 't-pick', -300, 600);
      for (const target of ['t-text', 't-num', 't-flag']) {
        await tc.connectNodesByID('t', target, 'Parameter 1', VALUE);
      }
      await tc.connectNodesByID('t', 't-type', 'Parameter 1', 'Value');
      await tc.connectNodesByID('t', 't-pick', 'Parameter 1', 'Default');
      await tc.connectNodesByID('t-type', 't-pick', 'Type', 'Key');
      await tc.connectNodesByID('t-text', 't-pick', 'Out', 'String');
      await tc.connectNodesByID('t-num', 't-pick', 'Out', 'Number');
      await tc.connectNodesByID('t-flag', 't-pick', 'Out', 'Boolean');
      await tc.connectNodesByID('t-pick', 't', 'Output', 'Output 1');

      const settings = {
        name: 'app',
        port: 80,
        debug: false,
        // the last row to run is text, which the Number Field can't read
        db: { pool: 4, host: 'local' },
      };
      const repeat = await addRepeat(tc, template, 'rep', settings);
      repeat.setInputData('Expand nested', true);
      await repeat.executeOptimizedChain();
      expect(repeat.getOutputData('Output')).to.deep.equal(settings);
      // every widget runs for every row, so the Number Field also got text and
      // objects; a warning about one row's value must not stick to the node
      for (const widget of [text, number, flag]) {
        expect(widget.getInputSocketByName(VALUE).status.isProblem()).to.equal(
          false,
        );
      }

      const row = (path: unknown[]) => ({
        ownerId: 'rep',
        rowKey: JSON.stringify(path),
      });
      await tc.applyWidgetEdit(number, VALUE, 8080, row(['port']));
      await tc.applyWidgetEdit(flag, VALUE, true, row(['debug']));
      await tc.applyWidgetEdit(text, VALUE, 'remote', row(['db', 'host']));
      await tc.applyWidgetEdit(number, VALUE, 8, row(['db', 'pool']));
      expect(repeat.getOutputData('Output')).to.deep.equal({
        name: 'app',
        port: 8080,
        debug: true,
        db: { host: 'remote', pool: 8 },
      });

      // one Type of node answers every check a form needs
      const typeOf = tc.getNodeByID('t-type');
      typeOf.setInputData('Value', null);
      await typeOf.executeOptimizedChain();
      expect(typeOf.getOutputData('Is empty')).to.equal(true);
      expect(typeOf.getOutputData('Is Number')).to.equal(false);

      // a new case gets an input, a dropped unconnected one goes
      const pick = tc.getNodeByID('t-pick');
      pick.setInputData('Cases', 'String, Number, Boolean, JSON');
      await pick.executeOptimizedChain();
      expect(pick.getInputSocketByName('JSON')).to.exist;
      pick.setInputData('Cases', 'String, Number, Boolean');
      await pick.executeOptimizedChain();
      expect(pick.getInputSocketByName('JSON')).to.not.exist;
    });
  });

  it('folds a group away in the dashboard and keeps its values', () => {
    const settings = { name: 'app', db: { host: 'local', user: 'me' } };
    doWithTestController(async (tc: any) => {
      await tc.addNode('UISurfaceNode', 'page', 2400, 0);
      const template = await addTemplate(tc, 't');
      await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      const repeat = await addRepeat(tc, template, 'rep', settings);
      repeat.setInputData('Expand nested', true);
      await repeat.executeOptimizedChain();
      await tc.connectNodesByID('rep', 'page', 'ReactUI');
      await tc.waitForPendingExecution();
      tc.toggleDashboard(VISIBILITY_ACTION.OPEN);
    });

    const list = '[data-cy="dashboard"] [data-cy="repeat-template of rep"]';
    const fold = `${list} [data-cy='fold ["db"]']`;
    // name, the db heading, host and user
    cy.get(`${list} input`).should('have.length', 4);
    cy.get(fold).should('have.attr', 'aria-expanded', 'true').click();
    cy.get(`${list} input`).should('have.length', 2);
    cy.get(fold).should('have.attr', 'aria-expanded', 'false');
    shouldWithTestController((tc: any) => {
      const repeat = tc.getNodeByID('rep');
      expect(repeat.getInputData('Collapsed')).to.deep.equal([['db']]);
      // folding hides rows, it does not drop their values
      expect(repeat.getOutputData('Output')).to.deep.equal(settings);
    });
    cy.get(fold).click();
    cy.get(`${list} input`).eq(2).should('have.value', 'local');

    // the whole heading row folds, but a control inside it keeps its click
    const groupRow = `${list} [data-cy='group row ["db"]']`;
    cy.get(groupRow).find('input').click();
    cy.get(`${list} input`).should('have.length', 4);
    cy.get(groupRow).then(($row) => $row[0].click());
    cy.get(`${list} input`).should('have.length', 2);
    cy.get(groupRow).then(($row) => $row[0].click());
    cy.get(`${list} input`).should('have.length', 4);
  });

  it('types into one row of a dashboard, and into a nested placement', () => {
    doWithTestController(async (tc: any) => {
      await tc.addNode('UISurfaceNode', 'page', 2400, 0);
      const template = await addTemplate(tc, 't');
      await addWidget(tc, 't', 't-w');
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      await addRepeat(tc, template, 'rep', ['first', 'second']);
      await tc.connectNodesByID('rep', 'page', 'ReactUI');

      const outer = await addTemplate(tc, 'outer');
      await addPlace(tc, template, 'nested');
      await tc.connectNodesByID(
        'outer',
        'nested',
        'Parameter 1',
        'Parameter 1',
      );
      await tc.connectNodesByID('nested', 'outer-sf', 'ReactUI');
      await addRepeat(tc, outer, 'outer-rep', ['x', 'y']);
      await tc.connectNodesByID('outer-rep', 'page', 'ReactUI');
      await tc.waitForPendingExecution();
      tc.toggleDashboard(VISIBILITY_ACTION.OPEN);
    });

    const rows =
      '[data-cy="dashboard"] [data-cy="repeat-template of rep"] input';
    const nested =
      '[data-cy="dashboard"] [data-cy="repeat-template of outer-rep"] input';
    cy.get(rows).eq(0).should('have.value', 'first');
    cy.get(rows).eq(1).should('have.value', 'second').type('!');
    cy.get(rows).eq(1).should('have.value', 'second!').and('be.focused');
    cy.get(rows).eq(0).should('have.value', 'first');

    cy.get(nested).eq(0).should('have.value', 'x');
    cy.get(nested).eq(1).should('have.value', 'y');

    shouldWithTestController((tc: any) => {
      const snapshots = tc
        .getNodeByID('rep')
        .rows.map((row: any) => row.capture.snapshots['t-w'][VALUE]);
      expect(snapshots).to.deep.equal(['first', 'second!']);
    });
  });

  it('keeps the file info of a file dropped into a placement', () => {
    doWithTestController(async (tc: any) => {
      await tc.addNode('UISurfaceNode', 'page', 2400, 0);
      const template = await addTemplate(tc, 't');
      await tc.addNode('FileDropzone', 't-dz', -200, 0);
      await tc.connectNodesByID('t-dz', 't-sf', 'ReactUI');
      await tc.connectNodesByID('t-dz', 't', 'FileInfo', 'Output 1');
      await addPlace(tc, template, 'place');
      await tc.connectNodesByID('place', 'page', 'ReactUI');
      await tc.waitForPendingExecution();
      tc.toggleDashboard(VISIBILITY_ACTION.OPEN);
    });

    cy.get('[data-cy="dashboard"] input[type=file]').selectFile(
      { contents: Cypress.Buffer.from('hello'), fileName: 'hello.txt' },
      { force: true },
    );

    shouldWithTestController((tc: any) => {
      const place = tc.getNodeByID('place');
      expect(place.capture.outputs['Output 1']).to.have.length(1);
      expect(place.getOutputData('Output 1')[0].name).to.equal('hello.txt');
      // and the shared node keeps none of it
      expect(tc.getNodeByID('t-dz').getOutputData('FileInfo')).to.deep.equal(
        [],
      );
    });
  });

  it('undoes typing in one row of a text editor', () => {
    doWithTestController(async (tc: any) => {
      await tc.addNode('UISurfaceNode', 'page', 2400, 0);
      const template = await addTemplate(tc, 't');
      await addWidget(tc, 't', 't-e', 'TextEditor2');
      await tc.connectNodesByID('t', 't-e', 'Parameter 1', 'Markdown');
      await addRepeat(tc, template, 'rep', ['first', 'second']);
      await tc.connectNodesByID('rep', 'page', 'ReactUI');
      await tc.waitForPendingExecution();
      tc.toggleDashboard(VISIBILITY_ACTION.OPEN);
    });

    const editors =
      '[data-cy="dashboard"] [data-cy="repeat-template of rep"] .editor-input';
    const markdownsAre = (expected: string[]) =>
      shouldWithTestController((tc: any) => {
        expect(
          tc
            .getNodeByID('rep')
            .rows.map((row: any) => row.capture.snapshots['t-e'].Markdown),
        ).to.deep.equal(expected);
      });
    cy.get(editors).eq(1).should('contain.text', 'second').type('{end}!');
    markdownsAre(['first', 'second!']);
    cy.get(editors).eq(1).type(`${controlOrMetaKey()}z`);
    markdownsAre(['first', 'second']);
    cy.get(editors).eq(1).should('have.text', 'second');
    cy.get(editors).eq(0).should('have.text', 'first');
  });

  it('can be built with the AI tools, as the node docs describe', () => {
    doWithTestController(async (tc: any) => {
      const call = async (name: string, input: Record<string, unknown>) => {
        const result = await tc.callAITool(name, input);
        expect(result.is_error, `${name}: ${result.content}`).to.not.equal(
          true,
        );
        return result;
      };
      const add = (node_type: string, node_id: string) =>
        call('add_node', { node_type, node_id });
      const connect = (
        from_node: string,
        from_socket: string,
        to_node: string,
        to_socket?: string,
      ) =>
        call('connect_sockets', { from_node, from_socket, to_node, to_socket });

      await add('UI template', 'ai-node-1');
      await add('UI page', 'ai-node-2');
      await add('WidgetTextField', 'ai-node-3');
      await call('set_node_name', { node_id: 'ai-node-1', name: 'Card' });
      await connect('ai-node-3', 'ReactUI', 'ai-node-2');
      await connect('ai-node-2', 'ReactUI', 'ai-node-1', 'UI');
      await connect('ai-node-1', 'Parameter 1', 'ai-node-3', VALUE);

      await add('UI template instance', 'ai-node-4');
      await call('set_socket_value', {
        node_id: 'ai-node-4',
        socket_name: 'Template',
        value: 'Card',
      });
      await call('set_socket_value', {
        node_id: 'ai-node-4',
        socket_name: 'Parameter 1',
        value: 'placed',
      });
      expect(
        tc.getNodeByID('ai-node-4').capture.snapshots['ai-node-3'][VALUE],
      ).to.equal('placed');

      await add('UI template list', 'ai-node-5');
      await call('set_socket_value', {
        node_id: 'ai-node-5',
        socket_name: 'Template',
        value: 'Card',
      });
      await call('set_socket_value', {
        node_id: 'ai-node-5',
        socket_name: 'Parameter 1',
        value: 'name',
      });
      await call('set_socket_value', {
        node_id: 'ai-node-5',
        socket_name: 'Items',
        value: [{ name: 'a' }, { name: 'b' }],
      });
      expect(rowValues(tc.getNodeByID('ai-node-5'), 'ai-node-3')).to.deep.equal(
        ['a', 'b'],
      );

      await add('UI page', 'ai-node-6');
      await connect('ai-node-5', 'ReactUI', 'ai-node-6');
      const refused = await tc.callAITool('connect_sockets', {
        from_node: 'ai-node-5',
        from_socket: 'ReactUI',
        to_node: 'ai-node-2',
      });
      expect(refused.is_error).to.equal(true);

      const docs = await call('describe_node', { node_type: 'UI template' });
      expect(docs.content).to.contain('Build order');
    });
  });

  it('does not re-render every row per row when the template yields', () => {
    cy.window().then({ timeout: 60000 }, async (win: any) => {
      const tc = win.testController;
      const template = await addTemplate(tc, 't');
      const widget = await addWidget(tc, 't', 't-w');
      // in a worker by default, so every row hands control back to the browser
      await tc.addNode('CustomFunction', 'test', -500, 600);
      const test = tc.getNodeByID('test');
      test.setInputData('Code', IS_EVEN_ROW);
      await test.executeOptimizedChain();
      await tc.connectNodesByID('t', 't-w', 'Parameter 1', VALUE);
      await tc.connectNodesByID('t', 'test', 'Parameter 1', 'a');
      await tc.connectNodesByID(
        'test',
        't-sf',
        undefined,
        'Text Field visible',
      );
      const rows = 30;
      const repeat = await addRepeat(
        tc,
        template,
        'rep',
        Array.from({ length: rows }, (_, i) => `row-${i}`),
      );
      const idle = () =>
        new Promise((resolve) =>
          win.requestAnimationFrame(() =>
            win.requestIdleCallback(resolve, { timeout: 3000 }),
          ),
        );
      await idle();

      const render = widget.getWidgetContent;
      let renders = 0;
      widget.getWidgetContent = function counted(props: unknown) {
        renders++;
        return render.call(this, props);
      };
      await repeat.executeOptimizedChain();
      await idle();
      // visible rows only, and a mounted row must not render once per row
      expect(renders).to.be.greaterThan(0);
      expect(renders).to.be.lessThan(rows * 3);
    });
  });
});
