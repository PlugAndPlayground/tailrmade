import {
  getLayerDropTarget,
  LayerDropInput,
  LayerTree,
} from '../../../src/components/dashboard/layerDrop';

// ROOT
//   A          (container)
//     w1
//     B        (container)
//       w2
//   w3
const CHILDREN: Record<string, string[]> = {
  ROOT: ['A', 'w3'],
  A: ['w1', 'B'],
  B: ['w2'],
  w1: [],
  w2: [],
  w3: [],
};
const tree: LayerTree = {
  children: (id) => CHILDREN[id],
  parent: (id) =>
    Object.keys(CHILDREN).find((key) => CHILDREN[key].includes(id)) ?? null,
};
const DEPTH: Record<string, number> = {
  ROOT: 0,
  A: 1,
  w1: 2,
  B: 2,
  w2: 3,
  w3: 1,
};
const CANVAS = new Set(['ROOT', 'A', 'B']);

// the pointer over the row's label, as when a row is grabbed
const overLabel = (id: string) => DEPTH[id] * 16 + 40;

const drop = (
  draggedId: string,
  targetId: string,
  ratio: number,
  rest: Partial<LayerDropInput> = {},
) =>
  getLayerDropTarget({
    tree,
    rootId: 'ROOT',
    draggedId,
    targetId,
    depth: DEPTH[targetId],
    isCanvas: CANVAS.has(targetId),
    expanded: true,
    ratio,
    pointerX: overLabel(targetId),
    ...rest,
  });

it('moves an item out of its container, above it', () => {
  // the containers above the widget are its own: they used to refuse it
  expect(drop('w2', 'A', 0.1)).toMatchObject({ parentId: 'ROOT', index: 0 });
  expect(drop('w2', 'B', 0.1)).toMatchObject({ parentId: 'A', index: 1 });
  expect(drop('w2', 'A', 0.5)).toMatchObject({ parentId: 'A', index: 2 });
});

it('puts an item dropped on Root first on the page', () => {
  expect(drop('w2', 'ROOT', 0.1)).toEqual({
    parentId: 'ROOT',
    index: 0,
    indicator: 'bottom',
    depth: 1,
  });
  expect(drop('w3', 'ROOT', 0.9)).toMatchObject({
    parentId: 'ROOT',
    index: 0,
  });
});

it('puts an item below an open container first inside it', () => {
  expect(drop('w3', 'A', 0.9)).toEqual({
    parentId: 'A',
    index: 0,
    indicator: 'bottom',
    depth: 2,
  });
  // a closed one keeps the item after it
  expect(drop('w3', 'A', 0.9, { expanded: false })).toMatchObject({
    parentId: 'ROOT',
    index: 1,
  });
});

it('picks the level below a last child by how far left the pointer is', () => {
  // w2 ends B, and B ends A: the line below w2 can belong to all three
  expect(drop('w1', 'w2', 0.9)).toMatchObject({
    parentId: 'B',
    index: 1,
    depth: 3,
  });
  expect(drop('w1', 'w2', 0.9, { pointerX: 2 * 16 + 4 })).toMatchObject({
    parentId: 'A',
    index: 2,
    depth: 2,
  });
  expect(drop('w1', 'w2', 0.9, { pointerX: 0 })).toMatchObject({
    parentId: 'ROOT',
    index: 1,
    depth: 1,
  });
  // w1 is not the last in A, so the line below it stays inside A
  expect(drop('w3', 'w1', 0.9, { pointerX: 0 })).toMatchObject({
    parentId: 'A',
    index: 1,
  });
});

it('never puts an item into itself or into its own contents', () => {
  expect(drop('A', 'A', 0.5)).toBeNull();
  expect(drop('A', 'B', 0.5)).toBeNull();
  expect(drop('A', 'w2', 0.1)).toBeNull();
  expect(drop('B', 'w1', 0.1)).toMatchObject({ parentId: 'A', index: 0 });
});
