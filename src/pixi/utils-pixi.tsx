import * as PIXI from 'pixi.js';
import { TRgba } from '../utils/color';
import { Viewport } from 'pixi-viewport';
import PPGraph from '../classes/GraphClass';
import PPNode from '../classes/NodeClass';
import PPStorage, { checkForUnsavedChanges } from '../PPStorage';
import InterfaceController, { ListenEvent } from '../InterfaceController';
import {
  CANVAS_BACKGROUND_ALPHA,
  CANVAS_BACKGROUND_TEXTURE,
  COMMENT_TEXTSTYLE,
  MAIN_COLOR,
} from '../utils/constants';
import {
  cutOrCopyClipboard,
  getCurrentCursorPosition,
  getDashboardHorizontalBounds,
  getURLParameters,
  loadGraph,
  pasteClipboard,
  roundNumber,
} from '../utils/utils';
import { InputParser } from '../utils/inputParser';
import { initWireNavigation } from '../utils/wireNavigation';
import { isStackLayout } from '../utils/stackLayout';
import { SerializedNode } from '../utils/interfaces';
import { VISIBILITY_ACTION } from '../utils/constants_shared';
import {
  ActionHandler,
  BakedAction,
  SerializableAction,
} from '../classes/Action';

export const getObjectsInsideBounds = (
  nodes: PPNode[],
  selectionRect: PIXI.Rectangle,
): PPNode[] => {
  return nodes.filter((node) =>
    doRectsIntersect(selectionRect, node.getSelectionBounds()),
  );
};

export const doRectsIntersect = (
  firstRect: PIXI.Rectangle,
  nodeRects: PIXI.Rectangle[],
): boolean => {
  const overlapAxis = (member: string, size: string) => {
    return (
      nodeRects.find(
        (nodeRect) =>
          Math.max(firstRect[member], nodeRect[member]) <
          Math.min(
            firstRect[member] + firstRect[size],
            nodeRect[member] + nodeRect[size],
          ),
      ) !== undefined
    );
  };
  const overlap = overlapAxis('x', 'width') && overlapAxis('y', 'height');
  return overlap;
};

export function drawDottedLine(
  graphics: PIXI.Graphics,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  interval: number,
) {
  const deltaX: number = endX - startX;
  const deltaY: number = endY - startY;
  const totalDist = Math.sqrt(Math.pow(deltaX, 2) + Math.pow(deltaY, 2));
  const segments = totalDist / interval;
  const segmentLengthX = deltaX / segments;
  const segmentLengthY = deltaY / segments;
  for (let i = 0; i < segments - 1; i += 2) {
    graphics.moveTo(startX + i * segmentLengthX, startY + i * segmentLengthY);
    graphics.lineTo(
      startX + (i + 1) * segmentLengthX,
      startY + (i + 1) * segmentLengthY,
    );
  }
}

export const getNodesUpperLeftCorner = (
  nodes: PPNode[] | SerializedNode[],
): PIXI.Point => {
  const x = nodes.reduce(
    (prevX, newNode) => Math.min(prevX, newNode.x),
    Infinity,
  );
  const y = nodes.reduce(
    (prevX, newNode) => Math.min(prevX, newNode.y),
    Infinity,
  );
  return new PIXI.Point(x, y);
};

export const getNodesBounds = (nodes: PPNode[]): PIXI.Rectangle => {
  let bounds = new PIXI.Rectangle();
  nodes.forEach((node: PIXI.Container, index: number) => {
    const tempRect = node.getLocalBounds().rectangle;
    // move rect to get bounds local to nodeContainer
    tempRect.x += node.position.x;
    tempRect.y += node.position.y;
    if (index === 0) {
      bounds = tempRect;
    }
    bounds.enlarge(tempRect);
  });
  return bounds;
};

// The pixi canvas fills the window behind the docked panels; this is the
// strip of it left visible between the dashboard and the inspector
const getVisibleCanvasBounds = (): { left: number; right: number } => {
  if (isStackLayout()) {
    return { left: 0, right: window.innerWidth };
  }
  const overlayState = InterfaceController.getOverlayState();
  const inspectorWidth = overlayState.rightSide.visible
    ? overlayState.rightSide.width
    : 0;
  return {
    left: getDashboardHorizontalBounds(overlayState).right,
    right: window.innerWidth - inspectorWidth,
  };
};

// World distance between the window's centre and the visible strip's centre
export const calculateOverlayOffsets = (
  scale = PPGraph.currentGraph.viewportScaleX,
): number => {
  const { left, right } = getVisibleCanvasBounds();
  return ((left + right) / 2 - window.innerWidth / 2) / scale;
};

// viewport.findFit, but against the visible strip instead of the window
const findVisibleFit = (bounds: PIXI.Rectangle): number => {
  const { left, right } = getVisibleCanvasBounds();
  return Math.min(
    (right - left) / bounds.width,
    PPGraph.currentGraph.viewport.screenHeight / bounds.height,
  );
};

export const zoomToFitNodes = (
  nodes?: PPNode[],
  initZoomOutFactor?: number,
): void => {
  const currentGraph = PPGraph.currentGraph;
  let boundsToZoomTo: PIXI.Rectangle;
  let zoomOutFactor: number;

  if (nodes === undefined || nodes.length < 1) {
    boundsToZoomTo = currentGraph.nodeContainer.getLocalBounds().rectangle; // get bounds of the whole nodeContainer
    zoomOutFactor = -0.2;
  } else {
    boundsToZoomTo = getNodesBounds(nodes);
    zoomOutFactor = -0.3;
  }

  currentGraph.viewport.setZoom(
    findVisibleFit(boundsToZoomTo) * (1 + (initZoomOutFactor || zoomOutFactor)),
  );
  // offset at the scale clamp-zoom actually left us with
  currentGraph.viewport.moveCenter(
    boundsToZoomTo.x + boundsToZoomTo.width / 2 - calculateOverlayOffsets(),
    boundsToZoomTo.y + boundsToZoomTo.height / 2,
  );

  currentGraph.selection.drawRectanglesFromSelection();
  emitMoved();
};

// Custom zoom for mobile layout so the user gets an easy overview
const STACK_MIN_ZOOM = 0.15;
const STACK_MAX_ZOOM = 1;
const STACK_FIT_PADDING = 0.2;

// The centre of a width x height window placed to hold as many node centres
// as possible
const getBusiestCenter = (
  nodes: PPNode[],
  width: number,
  height: number,
): PIXI.Point => {
  const centers = nodes.map(
    (node) =>
      new PIXI.Point(
        node.x + node.nodeWidth / 2,
        node.y + node.nodeHeight / 2,
      ),
  );
  let busiest: PIXI.Point[] = [];
  centers.forEach((candidate) => {
    const inWindow = centers.filter(
      (center) =>
        Math.abs(center.x - candidate.x) <= width / 2 &&
        Math.abs(center.y - candidate.y) <= height / 2,
    );
    if (inWindow.length > busiest.length) {
      busiest = inWindow;
    }
  });
  // centring on the spread of what was found keeps all of it in view
  const xs = busiest.map((center) => center.x);
  const ys = busiest.map((center) => center.y);
  return new PIXI.Point(
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  );
};

export const frameGraphForStackLayout = (): void => {
  const currentGraph = PPGraph.currentGraph;
  const nodes = Object.values(currentGraph.nodes);
  const bounds = currentGraph.nodeContainer.getLocalBounds().rectangle;
  // an empty graph has nothing to frame - leave the saved view alone
  if (!nodes.length || !bounds.width || !bounds.height) {
    return;
  }

  // fit() only sets the scale here; the centre is decided below
  currentGraph.viewport.fit(false, bounds.width, bounds.height);
  const fitScale = currentGraph.viewportScaleX * (1 - STACK_FIT_PADDING);
  const scale = Math.min(STACK_MAX_ZOOM, Math.max(STACK_MIN_ZOOM, fitScale));
  currentGraph.viewport.setZoom(scale, true);

  if (fitScale >= STACK_MIN_ZOOM) {
    currentGraph.viewport.moveCenter(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
  } else {
    currentGraph.viewport.moveCenter(
      getBusiestCenter(
        nodes,
        currentGraph.viewport.worldScreenWidth * (1 - STACK_FIT_PADDING),
        currentGraph.viewport.worldScreenHeight * (1 - STACK_FIT_PADDING),
      ),
    );
  }

  currentGraph.selection.drawRectanglesFromSelection();
  emitMoved();
};

export function smoothMoveViewport(
  point: PIXI.Point,
  scale: number | undefined,
) {
  PPGraph.currentGraph.viewport.animate({
    position: point,
    scale: scale,
    ease: 'easeOutExpo',
    time: 750,
  });
  emitMoved();
}

export function zoomInOutViewport(zoomIn) {
  PPGraph.currentGraph.viewport.zoomPercent(zoomIn ? 0.2 : -0.2, true);
  emitMoved();
}

export function emitMoved() {
  PPGraph.currentGraph.viewport.emit('moved', {
    viewport: PPGraph.currentGraph.viewport,
    type: 'pinch',
  });
}

// whether the nodes are wholly inside the part of the canvas no panel covers
export const areNodesOnScreen = (nodes: PPNode[]): boolean => {
  const viewport = PPGraph.currentGraph.viewport;
  const { left, right } = getVisibleCanvasBounds();
  const topLeft = viewport.toWorld(left, 0);
  const bottomRight = viewport.toWorld(right, viewport.screenHeight);
  const bounds = getNodesBounds(nodes);
  return (
    bounds.left >= topLeft.x &&
    bounds.top >= topLeft.y &&
    bounds.right <= bottomRight.x &&
    bounds.bottom <= bottomRight.y
  );
};

const REVEAL_MARGIN_PX = 80;

// How far to shift a span on screen to bring it into the view. A span larger
// than the view only has to fill it
const getRevealShift = (
  start: number,
  size: number,
  viewStart: number,
  viewEnd: number,
): number => {
  const clampStart = (margin: number) => {
    const first = viewStart + margin;
    const last = viewEnd - margin - size;
    return Math.min(
      Math.max(start, Math.min(first, last)),
      Math.max(first, last),
    );
  };
  // a span that nearly fills the view leaves less room around it
  const room = Math.max(0, (viewEnd - viewStart - size) / 2);
  return clampStart(0) === start
    ? 0
    : clampStart(Math.min(REVEAL_MARGIN_PX, room)) - start;
};

// Pans just far enough to show the node, at the current zoom. The view stays
// put when the node is already in it
export const panToReveal = (node: PPNode): void => {
  const viewport = PPGraph.currentGraph.viewport;
  // a pan still running from before would carry on past this node
  viewport.plugins.remove('animate');
  const scale = PPGraph.currentGraph.viewportScaleX;
  const { left, right } = getVisibleCanvasBounds();
  const bounds = getNodesBounds([node]);
  const topLeft = viewport.toScreen(bounds.x, bounds.y);
  const shiftX = getRevealShift(topLeft.x, bounds.width * scale, left, right);
  const shiftY = getRevealShift(
    topLeft.y,
    bounds.height * scale,
    0,
    viewport.screenHeight,
  );
  if (shiftX !== 0 || shiftY !== 0) {
    smoothMoveViewport(
      new PIXI.Point(
        viewport.center.x - shiftX / scale,
        viewport.center.y - shiftY / scale,
      ),
      undefined,
    );
  }
};

export const ensureVisible = async (
  nodes: PPNode[],
  undoable = false,
): Promise<void> => {
  const currentGraph = PPGraph.currentGraph;
  // Callers often defer this a frame. A node deleted in between has no
  // children left to measure, so there is nothing to move to.
  if (nodes.length > 0) {
    nodes = nodes.filter((node) => !node.destroyed);
    if (nodes.length < 1) return;
  }

  const action = async () => {
    let boundsToZoomTo: PIXI.Rectangle;

    if (nodes.length < 1) {
      boundsToZoomTo = currentGraph.nodeContainer.getLocalBounds().rectangle;
    } else {
      boundsToZoomTo = getNodesBounds(nodes);
    }

    const fitScale = findVisibleFit(boundsToZoomTo);
    const scale = fitScale < 1 ? fitScale / 2 : undefined;

    // the offset belongs to the scale we animate to, not the current one
    const combinedOffset = calculateOverlayOffsets(scale);

    const position = new PIXI.Point(
      boundsToZoomTo.x + boundsToZoomTo.width / 2 - combinedOffset,
      boundsToZoomTo.y + boundsToZoomTo.height / 2,
    );
    smoothMoveViewport(position, scale);
  };

  if (undoable) {
    const positionPre = getCurrentCursorPosition();
    const scalePre = currentGraph.viewportScaleX;
    const undoAction = async () => smoothMoveViewport(positionPre, scalePre);
    await ActionHandler.performRawAction(
      new BakedAction(
        new SerializableAction(action, undoAction, 'Move Viewport'),
      ),
    );
  } else {
    await action();
  }
};

export const removeAndDestroyChild = (that, newContainer): void => {
  that.removeChild(newContainer);
  newContainer?.destroy({});
};

export const setDebugText = (
  viewport: React.MutableRefObject<Viewport>,
  mousePosition: { x: number; y: number },
  pixiDebugRef: PIXI.Text,
) => {
  const { jsHeapSizeLimit, totalJSHeapSize, usedJSHeapSize } = (
    window.performance as any
  ).memory;
  const mouseWorld = viewport.current.toWorld(mousePosition);
  const mouseX = Math.round(mousePosition.x);
  const mouseY = Math.round(mousePosition.y);
  const mouseWorldX = Math.round(mouseWorld.x);
  const mouseWorldY = Math.round(mouseWorld.y);
  const viewportScreenX = Math.round(viewport.current.x);
  const viewportScreenY = Math.round(viewport.current.y);
  const viewportScale = roundNumber(viewport.current.scale.x);
  const average =
    lastDeltas.reduce((delta, total) => delta + total, 0) / lastDeltas.length;
  const fps = (1 / average) * 1000;
  pixiDebugRef.text = `Mouse position: ${mousePosition.x}, ${mousePosition.y}
Mouse position world: ${mouseWorldX}, ${mouseWorldY}
Viewport position (scale): ${viewportScreenX}, ${Math.round(
    viewportScreenY,
  )} (${viewportScale})
Memory (heap, total, used in MB): ${(jsHeapSizeLimit / 1048576).toFixed(2)}, ${(totalJSHeapSize / 1048576).toFixed(2)}, ${(usedJSHeapSize / 1048576).toFixed(2)}
Frame rate: ${fps}`;
};

let lastDeltas: number[] = [];
// set mouse position and update debug text
export const setMousePosition = (mouseMoveEvent, mousePosition) => {
  mousePosition.x = mouseMoveEvent?.pageX ?? 0;
  mousePosition.y = mouseMoveEvent?.pageY ?? 0;
};

export const createPixiApp = (
  pixiContext: React.MutableRefObject<HTMLDivElement>,
  pixiApp: React.MutableRefObject<PIXI.Application<PIXI.Renderer>>,
  viewport: React.MutableRefObject<Viewport>,
  overlayCommentContainer: React.MutableRefObject<
    PIXI.Container<PIXI.ContainerChild>
  >,
  mousePosition: any,
  lastTimeTicked: number,
) => {
  console.log('CREATING PIXI');
  pixiApp.current = new PIXI.Application();

  const mainColorLightHex = new PIXI.Color(
    TRgba.fromString(MAIN_COLOR).mix(TRgba.white(), 0.9).hex(),
  ).toNumber();

  void (async () => {
    await pixiApp.current.init({
      backgroundColor: mainColorLightHex,
      backgroundAlpha: 1,
      width: window.innerWidth,
      height: window.innerHeight,
      antialias: false,
      autoDensity: true,
      resolution: 2,
      //preference: 'webgpu',
    });

    pixiApp.current.stage.eventMode = 'static';
    pixiApp.current.stage.cursor = 'pointer';
    globalThis.__PIXI_APP__ = pixiApp.current;

    // disable default context menu for pixi only
    pixiApp.current.canvas.addEventListener(
      'contextmenu',
      (e: Event) => {
        e.preventDefault();
      },
      { passive: false },
    );

    // disable wheel to prevent scrolling the parent when embedded in iframe
    pixiApp.current.canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        return false;
      },
      { passive: false },
    );

    // create viewport
    viewport.current = new Viewport({
      screenWidth: window.innerWidth,
      screenHeight: window.innerHeight,
      worldWidth: window.innerWidth,
      worldHeight: window.innerHeight,
      events: pixiApp.current.renderer.events,
    });
    viewport.current.label = 'pixiViewport';

    globalThis.__VIEWPORT__ = viewport.current;

    // add the viewport to the stage
    pixiApp.current.stage.addChild(viewport.current);

    // add global listen events to zoom
    viewport.current.addEventListener('zoomed', () =>
      InterfaceController.notifyListeners(ListenEvent.ViewportZoom, true),
    );
    viewport.current.addEventListener('zoomed-end', () =>
      InterfaceController.notifyListeners(ListenEvent.ViewportZoom, false),
    );

    const pointerUpEvent = (event: PIXI.FederatedPointerEvent) => {
      InterfaceController.notifyListeners(ListenEvent.GlobalPointerUp, event);
      PPGraph.currentGraph.onPointerUpAndUpOutside(event);
    };
    viewport.current.addEventListener('pointerupoutside', pointerUpEvent);
    viewport.current.addEventListener('pointerup', pointerUpEvent);

    const disarmMouseEdges = () =>
      PPGraph.currentGraph?.viewport?.plugins?.pause('mouse-edges');
    window.addEventListener('pointerup', disarmMouseEdges, true);
    window.addEventListener('pointercancel', disarmMouseEdges, true);

    // configure viewport
    viewport.current
      .drag({
        clampWheel: false,
        mouseButtons: 'middle-right',
      })
      .pinch()
      .wheel({ smooth: 3, trackpadPinch: true, wheelZoom: false })
      .decelerate({
        friction: 0.8,
      })
      .clampZoom({
        minScale: 0.05,
        maxScale: 4,
      })
      .mouseEdges({
        distance: 24,
        speed: 10,
        allowButtons: true,
      });

    viewport.current.plugins.pause('mouse-edges');

    // add overlayCommentContainer to the stage
    overlayCommentContainer.current = new PIXI.Container();
    overlayCommentContainer.current.name = 'OverlayContainer';
    overlayCommentContainer.current.visible = false;

    pixiApp.current.stage.addChild(overlayCommentContainer.current);

    const pixiDebugRef = new PIXI.Text({
      text: '',
      style: COMMENT_TEXTSTYLE,
    });
    pixiDebugRef.resolution = 1;
    pixiDebugRef.x = 80;
    pixiDebugRef.y = 80;
    overlayCommentContainer.current.addChild(pixiDebugRef);

    // add pixiApp to canvas
    pixiContext.current.appendChild(pixiApp.current.canvas as any);

    // add background tiles
    await PIXI.Assets.load(CANVAS_BACKGROUND_TEXTURE);
    const texture = PIXI.Texture.from(CANVAS_BACKGROUND_TEXTURE);
    const background = new PIXI.TilingSprite({
      texture,
      width: pixiApp.current.screen.width,
      height: pixiApp.current.screen.height,
    });
    background.tileScale.x = 0.5;
    background.tileScale.y = 0.5;
    viewport.current.addChild(background);
    viewport.current.addEventListener('moved', (event) => {
      background.tilePosition.y = -viewport.current.top;
      background.tilePosition.x = -viewport.current.left;
      background.y = viewport.current.top;
      background.x = viewport.current.left;

      background.width = innerWidth / viewport.current.scale.x;
      background.height = innerHeight / viewport.current.scale.y;

      setMousePosition(event, mousePosition);
    });
    viewport.current.addEventListener('moved-end', () => {
      InterfaceController.notifyListeners(ListenEvent.ViewportMoveEnded, true);
    });

    background.alpha = CANVAS_BACKGROUND_ALPHA;

    // add graph to pixiApp
    viewport.current.label = 'Viewport';
    PPGraph.currentGraph = new PPGraph(pixiApp.current, viewport.current);

    pixiApp.current.ticker.add(async () => {
      const currentTime: number = new Date().getTime();
      const delta = currentTime - lastTimeTicked;
      lastTimeTicked = currentTime;
      if (overlayCommentContainer.current.visible) {
        lastDeltas.push(delta);
        if (lastDeltas.length > 100) {
          lastDeltas = lastDeltas.slice(1);
        }
        lastTimeTicked = currentTime;

        setDebugText(viewport, mousePosition, pixiDebugRef);
      }
    });

    // addEventListeners

    // disable browser window zoom on trackpad pinch
    document.addEventListener(
      'wheel',
      (event) => {
        const { ctrlKey } = event;
        if (ctrlKey) {
          event.preventDefault();
          return;
        }
      },
      { passive: false },
    );

    document.addEventListener('cut', cutOrCopyClipboard);
    document.addEventListener('copy', cutOrCopyClipboard);
    document.addEventListener('paste', pasteClipboard);

    window.addEventListener(
      'pointermove',
      (event: PIXI.FederatedPointerEvent) => {
        InterfaceController.notifyListeners(
          ListenEvent.GlobalPointerMove,
          event,
        );
        setMousePosition(event, mousePosition);
      },
    );

    window.addEventListener('popstate', () => {
      if (!checkForUnsavedChanges()) {
        window.history.pushState(null, '', window.location.href);
        return;
      }

      void loadGraph(getURLParameters());
    });

    initWireNavigation(viewport.current);

    // register key events
    window.addEventListener('keydown', InterfaceController.keysDown);

    window.addEventListener('keydown', (e: KeyboardEvent) =>
      InputParser.parseKeyDown(e, PPGraph.currentGraph),
    );

    window.addEventListener('keyup', (e: KeyboardEvent) => {
      InputParser.parseKeyUp(e);
    });

    // very hacky, but if we finish loading the graph while the window is hidden the nodes wont have information, so refresh when we tab in, this is only a problem for hybrid nodes
    window.addEventListener('visibilitychange', () => {
      setTimeout(() => {
        const isVisible = document.visibilityState === 'visible';
        if (isVisible && PPGraph.currentGraph) {
          Object.values(PPGraph.currentGraph.nodes).forEach((node) =>
            node.onViewportMoveHandler(),
          );
        }
      }, 100);
    });

    window.dispatchEvent(new Event('pointermove')); // to initialise event values

    // load tailrmade settings
    PPStorage.getInstance().applyGestureMode(viewport.current);
    InterfaceController.toggleShowDashboard(VISIBILITY_ACTION.CLOSE);

    void loadGraph(getURLParameters());

    console.log('PPGraph.currentGraph:', PPGraph.currentGraph);

    console.timeEnd('main_app_mount');
    InterfaceController.spamToast('startup_complete');
  })();
  return lastTimeTicked;
};
