// Where an item dragged in the layers panel lands, worked out from the row
// under the pointer. Kept apart from the panel so it can be tested without
// the editor.

// the indent of one level in the layers panel, and the padding before it
export const LAYER_INDENT = 16;
export const LAYER_INDENT_OFFSET = 4;

export interface LayerTree {
  parent: (id: string) => string | null;
  children: (id: string) => string[];
}

export interface LayerDropTarget {
  parentId: string;
  index: number;
  // where the panel draws the drop line: above or below the row, or a frame
  // around it for "inside"
  indicator: 'top' | 'bottom' | 'inside';
  // the level the line is indented to, so it shows where the item lands
  depth: number;
}

export interface LayerDropInput {
  tree: LayerTree;
  rootId: string;
  draggedId: string;
  targetId: string;
  // the target row's level: Root is 0, its children 1
  depth: number;
  isCanvas: boolean;
  expanded: boolean;
  // pointer position in the row: 0 at the top, 1 at the bottom
  ratio: number;
  // pointer distance from the row's left edge, in px
  pointerX: number;
}

/** True when `ancestorId` is `id` itself or contains it. */
const isWithin = (tree: LayerTree, id: string, ancestorId: string) => {
  for (
    let current: string | null = id;
    current;
    current = tree.parent(current)
  ) {
    if (current === ancestorId) {
      return true;
    }
  }
  return false;
};

export const getLayerDropTarget = ({
  tree,
  rootId,
  draggedId,
  targetId,
  depth,
  isCanvas,
  expanded,
  ratio,
  pointerX,
}: LayerDropInput): LayerDropTarget | null => {
  // an item cannot go into itself or into anything inside it
  if (isWithin(tree, targetId, draggedId)) {
    return null;
  }

  // Root is the header above everything: dropping on it puts the item first
  if (targetId === rootId) {
    return { parentId: rootId, index: 0, indicator: 'bottom', depth: 1 };
  }

  const parentId = tree.parent(targetId);
  if (!parentId) {
    return null;
  }
  const index = tree.children(parentId).indexOf(targetId);
  const before: LayerDropTarget = {
    parentId,
    index,
    indicator: 'top',
    depth,
  };

  if (isCanvas) {
    if (ratio < 0.25) {
      return before;
    }
    const children = tree.children(targetId);
    if (ratio <= 0.75) {
      return {
        parentId: targetId,
        index: children.length,
        indicator: 'inside',
        depth,
      };
    }
    // the line below an open container sits above its first child, so that
    // is where the item goes
    if (expanded && children.length > 0) {
      return {
        parentId: targetId,
        index: 0,
        indicator: 'bottom',
        depth: depth + 1,
      };
    }
  } else if (ratio < 0.5) {
    return before;
  }

  // Below the row. Below the last item of a container the line can also
  // belong to the levels above it, as many as end at this row: moving the
  // pointer left by one indent picks the next level up.
  const levels: LayerDropTarget[] = [
    { parentId, index: index + 1, indicator: 'bottom', depth },
  ];
  let current = targetId;
  let currentParent = parentId;
  let currentDepth = depth;
  while (currentParent !== rootId) {
    const siblings = tree.children(currentParent);
    if (siblings[siblings.length - 1] !== current) {
      break;
    }
    const grandparent = tree.parent(currentParent);
    if (!grandparent) {
      break;
    }
    current = currentParent;
    currentParent = grandparent;
    currentDepth -= 1;
    levels.push({
      parentId: currentParent,
      index: tree.children(currentParent).indexOf(current) + 1,
      indicator: 'bottom',
      depth: currentDepth,
    });
  }
  const wantedDepth = Math.floor(
    (pointerX - LAYER_INDENT_OFFSET) / LAYER_INDENT,
  );
  return (
    levels.find((level) => level.depth <= wantedDepth) ??
    levels[levels.length - 1]
  );
};
