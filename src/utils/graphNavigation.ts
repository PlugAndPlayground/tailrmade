import * as PIXI from 'pixi.js';
import PPGraph from '../classes/GraphClass';
import type PPNode from '../classes/NodeClass';
import InterfaceController from '../InterfaceController';
import {
  calculateOverlayOffsets,
  getNodesBounds,
  getVisibleCanvasBounds,
  smoothMoveViewport,
} from '../pixi/utils-pixi';

type ArrowDirection = 'left' | 'right' | 'up' | 'down';

const ARROW_DIRECTIONS: Record<string, ArrowDirection> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

// room left between a node that was off screen and the edge, in screen pixels
const PAN_MARGIN_PX = 40;

// how far to move a view from..to so it holds start..end; a node too large
// for the view shows its start
const panDistance = (
  start: number,
  end: number,
  from: number,
  to: number,
  margin: number,
): number => {
  if (start >= from && end <= to) {
    return 0;
  }
  const tooLarge = end - start > to - from - 2 * margin;
  return start < from || tooLarge ? start - margin - from : end + margin - to;
};

// pans at the current zoom, and only as far as the node is out of view
const panToNode = (node: PPNode): void => {
  const { viewport, viewportScaleX: scale } = PPGraph.currentGraph;
  // a pan still running from the previous key would carry on past this node
  viewport.plugins.remove('animate');
  const bounds = getNodesBounds([node]);
  const { left, right } = getVisibleCanvasBounds();
  const topLeft = viewport.toWorld(left, 0);
  const bottomRight = viewport.toWorld(right, viewport.screenHeight);
  const margin = PAN_MARGIN_PX / scale;
  const x = panDistance(
    bounds.left,
    bounds.right,
    topLeft.x,
    bottomRight.x,
    margin,
  );
  const y = panDistance(
    bounds.top,
    bounds.bottom,
    topLeft.y,
    bottomRight.y,
    margin,
  );
  if (x !== 0 || y !== 0) {
    const center = viewport.center;
    smoothMoveViewport(new PIXI.Point(center.x + x, center.y + y), undefined);
  }
};

const gapBetween = (
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
) => Math.max(0, bStart - aEnd, aStart - bEnd);

// macros and UI templates are drawn around the nodes they hold
const isFrameAround = (
  frame: PPNode,
  frameBounds: PIXI.Rectangle,
  bounds: PIXI.Rectangle,
): boolean =>
  frame.allowOverlap() &&
  frameBounds.contains(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );

// The nearest node in the arrow's direction, connected or not. Being out of
// line counts double, so the node in the same row or column wins. A frame and
// the nodes in it overlap, so neither counts as next to the other
const nearestInDirection = (
  node: PPNode,
  direction: ArrowDirection,
): PPNode | undefined => {
  const from = getNodesBounds([node]);
  const horizontal = direction === 'left' || direction === 'right';
  const sign = direction === 'right' || direction === 'down' ? 1 : -1;
  let best: PPNode | undefined;
  let bestScore = Infinity;
  Object.values(PPGraph.currentGraph.nodes).forEach((candidate) => {
    if (candidate === node) {
      return;
    }
    const to = getNodesBounds([candidate]);
    if (isFrameAround(candidate, to, from) || isFrameAround(node, from, to)) {
      return;
    }
    const along = horizontal
      ? to.x + to.width / 2 - (from.x + from.width / 2)
      : to.y + to.height / 2 - (from.y + from.height / 2);
    if (along * sign <= 0) {
      return;
    }
    const gap = horizontal
      ? gapBetween(from.x, from.right, to.x, to.right)
      : gapBetween(from.y, from.bottom, to.y, to.bottom);
    const offLine = horizontal
      ? gapBetween(from.y, from.bottom, to.y, to.bottom)
      : gapBetween(from.x, from.right, to.x, to.right);
    const score = gap + 2 * offLine + Math.abs(along) / 1000;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  });
  return best;
};

const nearestToViewCenter = (): PPNode | undefined => {
  const center = PPGraph.currentGraph.viewport.center;
  // the middle of the canvas the panels leave free
  const centerX = center.x + calculateOverlayOffsets();
  const distance = (node: PPNode) => {
    const bounds = getNodesBounds([node]);
    return Math.hypot(
      bounds.x + bounds.width / 2 - centerX,
      bounds.y + bounds.height / 2 - center.y,
    );
  };
  return Object.values(PPGraph.currentGraph.nodes).sort(
    (a, b) => distance(a) - distance(b),
  )[0];
};

let clickedCanvasLast = true;

// The UI editor binds the arrow keys to its selected widget too, so they go to
// whichever of the two was clicked last
export const initGraphNavigation = (): void => {
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (!(event.target instanceof Element)) {
        return;
      }
      if (event.target.closest('#pixi-container')) {
        clickedCanvasLast = true;
      } else if (
        event.target.closest(
          '[data-cy="dashboard-column"], [data-cy="layers-panel"]',
        )
      ) {
        clickedCanvasLast = false;
      }
    },
    true,
  );
};

// node content, the UI and controls like sliders use the arrow keys themselves
const ARROW_KEY_OWNERS =
  '[id^="Container-"], [data-cy="dashboard-column"], [contenteditable="true"], [role="dialog"], [role="slider"], [role="grid"], [role="listbox"], [role="menu"], [role="tablist"], [role="tree"], input[type="range"], input[type="radio"], select, audio, video';

// whether this is a plain arrow key press meant for the graph
export const isGraphNavigationKey = (event: KeyboardEvent): boolean =>
  event.code in ARROW_DIRECTIONS &&
  !(event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) &&
  !event.defaultPrevented &&
  !InterfaceController.isInAppView() &&
  // a hidden dashboard can't be the one meant, even if it was clicked last
  (clickedCanvasLast ||
    !InterfaceController.getOverlayState().dashboard.visible) &&
  !(event.target instanceof Element && event.target.closest(ARROW_KEY_OWNERS));

// selects the nearest node in the arrow's direction, or one near the middle of
// the view when nothing is selected
export const handleGraphNavigationKey = (event: KeyboardEvent): boolean => {
  const { selection } = PPGraph.currentGraph;
  if (!isGraphNavigationKey(event) || selection.selectedNodes.length > 1) {
    return false;
  }
  const [selected] = selection.selectedNodes;
  const next = selected
    ? nearestInDirection(selected, ARROW_DIRECTIONS[event.code])
    : nearestToViewCenter();
  if (next) {
    selection.selectNodes([next]);
    panToNode(next);
  }
  event.preventDefault();
  return true;
};
