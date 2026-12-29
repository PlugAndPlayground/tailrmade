jest.mock('../../../src/classes/HybridNode2', () => ({
  __esModule: true,
  default: class {},
}));
jest.mock('../../../src/classes/SocketClass', () => ({}));
jest.mock('../../../src/classes/ErrorClass', () => ({}));
jest.mock('../../../src/classes/GraphClass', () => ({
  __esModule: true,
  default: { currentGraph: { nodes: {} } },
}));
jest.mock('../../../src/InterfaceController', () => ({
  __esModule: true,
  default: {},
}));
jest.mock('../../../src/utils/constants', () => ({}));
jest.mock('../../../src/nodes/map/loadMapLibre', () => ({}));
jest.mock('../../../src/nodes/datatypes/booleanType', () => ({}));
jest.mock('../../../src/nodes/datatypes/colorType', () => ({}));
jest.mock('../../../src/nodes/datatypes/dynamicEnumType', () => ({}));
jest.mock('../../../src/nodes/datatypes/enumType', () => ({}));
jest.mock('../../../src/nodes/datatypes/jsonType', () => ({}));
jest.mock('../../../src/nodes/datatypes/numberType', () => ({}));
jest.mock('../../../src/nodes/datatypes/stringType', () => ({}));
jest.mock('../../../src/nodes/datatypes/triggerType', () => ({}));
jest.mock('../../../src/nodes/datatypes/twoDVectorType', () => ({}));

import { GeoMap } from '../../../src/nodes/map/map';
import FlowLogic from '../../../src/classes/FlowLogic';
import PPGraph from '../../../src/classes/GraphClass';
import {
  appExecutionAllowed,
  appRisksAccepted,
} from '../../../src/services/appExecution';
import { resetNodePasteTrust } from '../../../src/services/nodePasteTrust';

it('runs a shared downstream node once with both branches updated and leaves unrelated outputs alone', async () => {
  appExecutionAllowed.set(true);
  appRisksAccepted.set(true);
  resetNodePasteTrust();
  PPGraph.currentGraph.nodes = {};
  const values = { a: 0, b: 0 };
  const observations = [];
  function node(id, run = async () => {}) {
    const n = {
      id,
      inputSocketArray: [],
      outputSocketArray: [],
      dependents: {},
      updateBehaviour: { update: true },
      getRisks: () => [],
      executionOrder: () => 0,
      shouldPropagateExecutionThrough: () => true,
      getDirectDependents: () => n.dependents,
      execute: jest.fn(run),
      executeOptimizedChain: () =>
        FlowLogic.executeOptimizedChainBatch([n] as any),
    };
    PPGraph.currentGraph.nodes[id] = n as any;
    return n;
  }
  function connect(parent, child) {
    const input = {
      name: parent.id,
      getNode: () => child,
      hasLink: () => true,
      links: [{ getSource: () => ({ getNode: () => parent }) }],
    };
    child.inputSocketArray.push(input);
    parent.outputSocketArray.push({ getSocketDependents: () => [input] });
    parent.dependents[child.id] = child;
  }
  const a = node('a', async () => {
    values.a = 10;
  });
  const b = node('b', async () => {
    await Promise.resolve();
    values.b = 20;
  });
  const join = node('join', async () => {
    observations.push({ ...values });
  });
  const unrelated = node('unrelated');
  const paused = node('paused');
  paused.updateBehaviour.update = false;
  connect(a, join);
  connect(b, join);
  const map = Object.create(GeoMap.prototype) as GeoMap;
  map.setOutputData = jest.fn();
  map.getOutputSocketByName = jest.fn((name) => ({
    links: (name === 'View' ? [a, b, paused] : [unrelated]).map((n) => ({
      getTarget: () => ({ getNode: () => n }),
    })),
  })) as any;
  await map.sendOutputs({ View: { zoom: 8 } });
  expect(observations).toEqual([{ a: 10, b: 20 }]);
  expect(join.execute).toHaveBeenCalledTimes(1);
  expect(unrelated.execute).not.toHaveBeenCalled();
  expect(paused.execute).not.toHaveBeenCalled();
});
