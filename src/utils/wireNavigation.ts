import * as PIXI from 'pixi.js';
import type { Viewport } from 'pixi-viewport';
import PPGraph from '../classes/GraphClass';
import type PPGroup from '../classes/groups/GroupClass';
import type PPLink from '../classes/LinkClass';
import InterfaceController from '../InterfaceController';
import { panToReveal } from '../pixi/utils-pixi';
import { LONG_PRESS_MS, TOUCH_DRAG_SLOP_PX } from './touchGestures';

// how close to a wire counts as on it, in screen pixels
const HIT_DISTANCE_PX = 6;
const CLICK_SLOP_PX = 4;
const CURVE_SAMPLES = 24;
// past this point along the wire a click is near the target
const NEAR_TARGET = 2 / 3;

type WireHit = {
  link: PPLink;
  distance: number;
  // 0 at the source, 1 at the target
  t: number;
};

export const bezierAt = (curve: PIXI.Point[], t: number): PIXI.Point => {
  const u = 1 - t;
  const weights = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return new PIXI.Point(
    curve.reduce((sum, point, i) => sum + weights[i] * point.x, 0),
    curve.reduce((sum, point, i) => sum + weights[i] * point.y, 0),
  );
};

// distance to the segment ab, and how far along it the closest point lies
const toSegment = (p: PIXI.Point, a: PIXI.Point, b: PIXI.Point) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const along =
    lengthSquared === 0
      ? 0
      : Math.min(
          1,
          Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared),
        );
  return {
    distance: Math.hypot(p.x - (a.x + along * dx), p.y - (a.y + along * dy)),
    along,
  };
};

const hitLink = (
  link: PPLink,
  point: PIXI.Point,
  tolerance: number,
): WireHit | undefined => {
  // the drawn bounds are cached, so most wires are ruled out without the curve
  const drawn = link._connectionRef;
  const box = drawn.bounds;
  const x = point.x - drawn.x;
  const y = point.y - drawn.y;
  if (
    x < box.minX - tolerance ||
    x > box.maxX + tolerance ||
    y < box.minY - tolerance ||
    y > box.maxY + tolerance
  ) {
    return undefined;
  }
  const curve = link.getCurve();
  let best: WireHit | undefined;
  let previous = curve[0];
  for (let i = 1; i <= CURVE_SAMPLES; i++) {
    const next = bezierAt(curve, i / CURVE_SAMPLES);
    const { distance, along } = toSegment(point, previous, next);
    if (distance <= tolerance && (!best || distance < best.distance)) {
      best = { link, distance, t: (i - 1 + along) / CURVE_SAMPLES };
    }
    previous = next;
  }
  return best;
};

const getGroupUnder = (
  event: PIXI.FederatedPointerEvent,
): PPGroup | undefined =>
  PPGraph.currentGraph.groupLayer.groups.find(
    (group) => group === event.target,
  );

// Wires lie under the nodes, so they are reachable on the empty canvas and on
// group borders. A group's header keeps its own clicks
const isWireReachable = (event: PIXI.FederatedPointerEvent): boolean => {
  const graph = PPGraph.currentGraph;
  if (graph.selectedSocket || InterfaceController.isInAppView()) {
    return false;
  }
  const group = getGroupUnder(event);
  if (group) {
    const point = graph.viewport.toWorld(event.global);
    return !group.isOnHeader(point.x, point.y);
  }
  return event.target === graph.viewport;
};

// the wire a click at this event would go to, the nearest one if several are
// close
const findWire = (event: PIXI.FederatedPointerEvent): WireHit | undefined => {
  if (!isWireReachable(event)) {
    return undefined;
  }
  const graph = PPGraph.currentGraph;
  const point = graph.viewport.toWorld(event.global);
  const tolerance = HIT_DISTANCE_PX / graph.viewportScaleX;
  let best: WireHit | undefined;
  for (const link of graph.connectionContainer.children as PPLink[]) {
    const hit = link.visible ? hitLink(link, point, tolerance) : undefined;
    if (hit && (!best || hit.distance < best.distance)) {
      best = hit;
    }
  }
  return best;
};

const hasModifier = (event: PIXI.FederatedPointerEvent): boolean =>
  event.shiftKey || event.altKey || event.metaKey || event.ctrlKey;

// a wire leaves the canvas when it is disconnected or its graph is closed
const isOnCanvas = (link: PPLink): boolean => !link.destroyed && !!link.parent;

const followWire = ({ link, t }: WireHit): void => {
  const end = t > NEAR_TARGET ? link.getSource() : link.getTarget();
  const node = end.getNode();
  PPGraph.currentGraph.selection.selectNodes([node]);
  panToReveal(node);
};

// Clicking a wire selects the node at its target, or the one at its source
// when clicked near the target. Dragging from a wire still pans or selects as
// on the empty canvas
export const initWireNavigation = (viewport: Viewport): void => {
  let hovered: PPLink | undefined;
  let canHover = false;
  let press:
    | { hit: WireHit; global: PIXI.Point; slop: number; time: number }
    | undefined;

  const setHovered = (link: PPLink | undefined) => {
    if (link === hovered) {
      return;
    }
    if (hovered && isOnCanvas(hovered)) {
      hovered.setWireHovered(false);
    }
    link?.setWireHovered(true);
    hovered = link;
  };

  // Pixi repeats the last move on the document while the pointer rests, which
  // updates the hover when the view moves. Those events carry no buttons or
  // modifiers, so these are kept from the last real one. Real moves also
  // arrive while the pointer is over a panel that covers the canvas
  const readPointer = (event: PIXI.FederatedPointerEvent) => {
    const origin = event.nativeEvent.target;
    if (origin !== document) {
      canHover =
        origin === PPGraph.currentGraph.app.canvas &&
        event.pointerType !== 'touch' &&
        event.buttons === 0 &&
        !hasModifier(event);
    }
  };

  // The press, its moves and the tap are read on the way down (capture), as
  // groups stop them from reaching the canvas
  viewport.addEventListener(
    'pointerdown',
    (event) => {
      readPointer(event);
      const hit =
        event.button === 0 && event.isPrimary && !hasModifier(event)
          ? findWire(event)
          : undefined;
      press = hit && {
        hit,
        global: event.global.clone(),
        slop:
          event.pointerType === 'touch' ? TOUCH_DRAG_SLOP_PX : CLICK_SLOP_PX,
        time: performance.now(),
      };
    },
    { capture: true },
  );

  viewport.addEventListener(
    'pointermove',
    (event) => {
      readPointer(event);
      // a drag stays a drag, also when it ends where it started
      if (
        press &&
        Math.hypot(
          event.global.x - press.global.x,
          event.global.y - press.global.y,
        ) > press.slop
      ) {
        press = undefined;
      }
    },
    { capture: true },
  );

  viewport.addEventListener('pointerup', readPointer, { capture: true });

  viewport.addEventListener(
    'pointertap',
    (event) => {
      const tapped = press;
      press = undefined;
      // a long touch has opened the context menu instead
      const isLongPress =
        event.pointerType === 'touch' &&
        tapped !== undefined &&
        performance.now() - tapped.time >= LONG_PRESS_MS;
      if (
        tapped &&
        event.button === 0 &&
        event.detail <= 1 &&
        !isLongPress &&
        isOnCanvas(tapped.hit.link)
      ) {
        followWire(tapped.hit);
      }
    },
    { capture: true },
  );

  // on the way up, after a group has set its own cursor
  viewport.addEventListener('pointermove', (event) => {
    const hit = canHover ? findWire(event) : undefined;
    setHovered(hit?.link);
    viewport.cursor = hit ? 'pointer' : undefined;
    const group = hit && getGroupUnder(event);
    if (group) {
      group.cursor = 'pointer';
    }
  });

  viewport.addEventListener('pointerleave', () => {
    canHover = false;
    setHovered(undefined);
  });
};
