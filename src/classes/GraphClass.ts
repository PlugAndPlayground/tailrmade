import * as PIXI from 'pixi.js';
import { Viewport } from 'pixi-viewport';
import { hri } from 'human-readable-ids';
import { v4 as uuid } from 'uuid';

import { NODE_SOURCE, NODE_WIDTH, SOCKET_TYPE } from '../utils/constants';
import { GRAPH_DATA_VERSION } from '../utils/graphMigrations';
import { serializeSocketData } from '../utils/serializeSocketData';
import { resetAppSessionStorage } from '../utils/appSessionStorage';
import SocketFocus from './SocketFocus';
import {
  CustomArgs,
  SerializedGraph,
  SerializedLink,
  SerializedNode,
  SerializedSelection,
  INodeSearch,
  DrawerSide,
  TNodeSource,
  AccessType,
  GraphLoadOptions,
  isSurfaceNode,
  DisplacedLink,
  InputOverride,
} from '../utils/interfaces';
import {
  calculateDistance,
  clearDocumentSelection,
  perform_action_connectNodeToSocket,
  swallowGhostMouseDown,
} from '../utils/utils';
import {
  isDoubleActivation,
  shouldDrawSelectionMarquee,
  TouchGesture,
} from '../utils/touchGestures';
import { isCanvasExploreOnly, isStackLayout } from '../utils/stackLayout';
import {
  goToOpenedApp,
  leaveEmptyUIView,
  setStackView,
} from '../utils/layoutModel';
import { BackendGateway } from '../services/BackendGateway';
import { CLOUD_MODE } from '../services/shared-types';
import { getLoadSeedNodes } from '../utils/updateBehaviour';
import {
  EMPTY_THEME_DOCUMENT,
  parseThemeDocument,
  serializeThemeDocument,
} from '../utils/theme/document';
import {
  clearRuntimeThemeLayer,
  getThemeDocument,
  setThemeDocument,
} from '../utils/theme/store';
import { frameGraphForStackLayout, getNodesBounds } from '../pixi/utils-pixi';
import PPNode from './NodeClass';
import PPSocket from './SocketClass';
import PPLink from './LinkClass';
import PPSelection, { Interaction } from './selection/SelectionClass';
import { getAllNodeTypes } from '../nodes/allNodes';
import type { Macro } from '../nodes/macro/macro';
import FlowLogic from './FlowLogic';
import InterfaceController, { ListenEvent } from '../InterfaceController';
import { DynamicImport } from '../utils/dynamicImport';
import {
  DASHBOARD_DEFAULT,
  MAX_LATEST_NODES_IN_SEARCH,
} from '../utils/constants';
import { VISIBILITY_ACTION } from '../utils/constants_shared';
import HybridNode2 from './HybridNode2';
import {
  ActionHandler,
  ActionSource,
  ACTIONS,
  AddNodeActionArgs,
  BakedAction,
  PNPAction,
  ResizeNodeActionArgs,
  SerializableAction,
  SerializableActionHandler,
} from './Action';
import { StoredGraph } from '../utils/indexedDB';
import { getGraphSource, GraphSource } from '../services/graphSource';
import PPStorage, { DEFAULT_ACCESS, DEFAULT_LOCATION } from '../PPStorage';
import GroupLayer from './groups/GroupLayer';
import { collectAppRisks, requiresAppRiskReview } from './NodeRisk';
import {
  cancelAppRiskReview,
  reviewAppRisks,
  reviewNodePaste,
} from '../components/AppRiskDialog';
import {
  appExecutionAllowed,
  appRisksAccepted,
  isNodeExecutionAllowed,
  pendingAppRun,
} from '../services/appExecution';
import { PNPWorker } from '../nodes/data/worker/PNPWorker';
import {
  getNodePasteSession,
  isLocalNodePaste,
  registerLocalSelection,
  resetNodePasteTrust,
} from '../services/nodePasteTrust';
import { getPreset, Preset, preparePreset } from '../presets/presets';
import {
  getAppFingerprint,
  getAppReviewContent,
  isAppApproved,
  rememberAppApproval,
} from '../services/appTrust';

// withtout this the compilation order breaks
const DUMMY_IMPORT = getNodesBounds;
const EMPTY_DEFAULT_MACRO_NAME = 'EmptyDefaultMacro';

const EMPTY_CANVAS_TEXT = `<span style="color:#0c1122;">Add data and logic</span>
  Double click canvas or drag files in
  Then connect the nodes

  <span style="color:#0c1122;">Create user interface</span>
  Press 2 to open the panel
  Then add widgets/nodes

  Right click for more options`;

// the canvas cannot be edited by hand in the stack layout, so point to AI,
// which is only offered once signed in
const EMPTY_CANVAS_TEXT_EXPLORE_ONLY = `<span style="color:#0c1122;">This app is empty</span>
  Open AI to build it`;
const EMPTY_CANVAS_TEXT_SIGNED_OUT = `<span style="color:#0c1122;">This app is empty</span>
  Sign in to build it with AI`;

type LongPressTarget = {
  global: PIXI.Point;
  target: PIXI.Container;
};

// a preset is added quietly, without spinners or moving the camera
const PRESET_CALLER = {
  source: 'human' as const,
  quiet: true,
  keepCamera: true,
};

export default class PPGraph {
  static currentGraph: PPGraph;
  app: PIXI.Application;
  viewport: Viewport;

  _showDebugInfo: boolean;
  _showExecutionVisualisation: boolean;
  // the UI page node shown on app load (set in the User Interface tab)
  defaultUISurfaceNodeId: string | undefined;
  selectedSocket: undefined | PPSocket;
  clickPoint: undefined | PIXI.Point;
  lastSelectedSocketWasOutput = false;
  overrideNodeCursorPosition: undefined | PIXI.Point = undefined;
  // hovering, magnetic snapping and everything that highlights a socket
  socketFocus: SocketFocus;
  pointerEvent: PIXI.FederatedPointerEvent | undefined = undefined; // lets try to get rid of this undefined
  dragSourcePoint: PIXI.Point | undefined;
  dragLastPoint: PIXI.Point;

  // the finger's stand-in for a right click and for a deliberate click
  private touchGesture: TouchGesture<LongPressTarget>;

  // For separate logic update loop
  private logicAnimationFrameId: number | null = null;
  private isLogicLoopRunning: boolean = false;

  backgroundTempContainer: PIXI.Container;
  backgroundCanvas: PIXI.Container;
  groupLayer: GroupLayer;
  connectionContainer: PIXI.Container;
  nodeContainer: PIXI.Container;
  nodes: { [key: string]: PPNode } = {};
  foregroundCanvas: PIXI.Container;

  overlayContainer: PIXI.Container;
  emptyCanvasText: PIXI.HTMLText;

  id: string;
  name: string;
  location: string;
  owner: string;
  date: Date;
  isRemote: boolean;
  access: AccessType = DEFAULT_ACCESS;

  tempConnection: PIXI.Graphics;
  selection: PPSelection;

  graphConfiguredAndReady: boolean = false;

  interactionEnabledHybridNode: HybridNode2 | undefined = undefined; // single hybrid node currently in interaction mode

  // lives forever
  constructor(app: PIXI.Application, viewport: Viewport) {
    resetAppSessionStorage();
    this.app = app;
    globalThis.__PPGRAPH__ = this;
    this.id = hri.random();
    this.name = this.id;
    this.location = DEFAULT_LOCATION;
    this.access = DEFAULT_ACCESS;
    this.viewport = viewport;
    console.log('Graph created');

    this._showDebugInfo = false;
    this._showExecutionVisualisation = true;
    this.selectedSocket = undefined;
    this.clickPoint = undefined;

    this.backgroundTempContainer = new PIXI.Container();
    this.backgroundTempContainer.name = 'backgroundTempContainer';
    this.backgroundCanvas = new PIXI.Container();
    this.backgroundCanvas.name = 'backgroundCanvas';
    this.groupLayer = new GroupLayer();
    this.connectionContainer = new PIXI.Container();
    this.connectionContainer.name = 'connectionContainer';
    this.nodeContainer = new PIXI.Container();
    this.nodeContainer.name = 'nodeContainer';
    this.foregroundCanvas = new PIXI.Container();
    this.foregroundCanvas.name = 'foregroundCanvas';

    // Add container on stage level so it does not move with viewport
    this.overlayContainer = new PIXI.Container();
    this.overlayContainer.name = 'OverlayContainer';
    this.app.stage.addChild(this.overlayContainer);
    this.socketFocus = new SocketFocus(
      this.overlayContainer,
      () => this.selectedSocket,
    );
    this.initEmptyCanvasIndicator();

    this.graphConfiguredAndReady = false;

    this.viewport.addChild(
      this.backgroundCanvas,
      this.groupLayer,
      this.backgroundTempContainer,
      this.connectionContainer,
      this.nodeContainer,
      this.foregroundCanvas,
    );

    this.tempConnection = new PIXI.Graphics();
    this.tempConnection.name = 'tempConnection';
    this.backgroundTempContainer.addChild(this.tempConnection);

    this.selection = new PPSelection(this.viewport);
    void this.selection.init();
    this.viewport.addChild(this.selection);

    document.body.style.cursor = 'default';

    // add event listeners
    // listen to window resize event and resize app
    const resize = () => {
      viewport.resize(window.innerWidth, window.innerHeight);
      app.renderer.resize(window.innerWidth, window.innerHeight);
      this.updateEmptyCanvasVisibility();
    };
    resize();
    window.addEventListener('resize', resize);

    // register pointer events
    this.viewport.addEventListener(
      'pointerdown',
      this.onPointerDown.bind(this),
    );

    this.viewport.addEventListener(
      'rightclick',
      this.onPointerRightClicked.bind(this),
    );
    this.viewport.addEventListener(
      'pointertap',
      this.onPointerClick.bind(this),
    );

    this.viewport.addEventListener('moved', () => {
      this.socketFocus.refresh();
      this.refreshZoomInvariantNodeVisuals();
    });
    this.viewport.addEventListener('pointermove', (event) =>
      this.onViewportMove(event),
    );

    // Touch has no second button, so a long press opens a context menu
    this.touchGesture = new TouchGesture<LongPressTarget>(
      ({ global, target }) => this.openLongPressContextMenu(global, target),
    );
    this.viewport.addEventListener(
      'pointerdown',
      (event: PIXI.FederatedPointerEvent) =>
        this.touchGesture.start(event, {
          global: event.global.clone(),
          target: event.target as PIXI.Container,
        }),
      { capture: true },
    );
    window.addEventListener('pointermove', (event: PointerEvent) =>
      this.touchGesture.move(event.clientX, event.clientY),
    );
    window.addEventListener('pointerup', () => this.touchGesture.settle());
    window.addEventListener('pointercancel', () => this.touchGesture.end());

    // NEVER CLEARED !
    InterfaceController.addListener(
      ListenEvent.GlobalPointerMove,
      this.onPointerMove.bind(this),
    );

    // when authentication changes some nodes need executing
    InterfaceController.addListener(ListenEvent.UserIsLoggedIn, async () => {
      this.updateEmptyCanvasVisibility();
      await this.notifyUserDataChanged(true);
    });

    // define callbacks
    PPGraph.currentGraph = this;

    // Start the logic update loop
    this.startLogicLoop();
  }

  public setBaselineMetadata(
    metadata: Partial<{
      id: string;
      name: string;
      location: string;
      access: AccessType;
      owner: string;
      date: Date;
      isRemote: boolean;
    }> = {},
  ): void {
    // Set with defaults, allowing overrides
    this.id = metadata.id ?? this.id;
    this.name = metadata.name ?? this.name;
    this.location = metadata.location ?? DEFAULT_LOCATION;
    this.access = metadata.access ?? DEFAULT_ACCESS;
    this.owner = metadata.owner ?? 'unknown';
    this.date = metadata.date ?? new Date();
    this.isRemote = metadata.isRemote ?? false;
  }

  async notifyUserDataChanged(alsoOnLoad: boolean): Promise<void> {
    const nodesToExecute = Object.values(this.nodes).filter(
      (node) =>
        node.isDependentOnUserData() &&
        (node.updateBehaviour.update ||
          (node.updateBehaviour.load && alsoOnLoad)),
    );
    console.log('executing user data change nodes', nodesToExecute);
    await FlowLogic.executeOptimizedChainBatch(nodesToExecute);
  }

  // SETUP
  onPointerRightClicked(event: PIXI.FederatedPointerEvent): void {
    console.log('GraphClass - onPointerRightClicked');
    event.stopPropagation();
    const target = event.target;
    if (
      // only trigger right click if viewport was not dragged
      this.dragSourcePoint === undefined ||
      (this.dragSourcePoint.x === this.viewport.x &&
        this.dragSourcePoint.y === this.viewport.y)
    ) {
      InterfaceController.onRightClick(event, target);
    }
  }

  private openLongPressContextMenu(
    global: PIXI.Point,
    target: PIXI.Container,
  ): void {
    if (isCanvasExploreOnly()) {
      return;
    }
    this.stopConnecting();
    this.selection.stopDragAction(undefined);
    InterfaceController.onRightClick(
      { global } as PIXI.FederatedPointerEvent,
      target,
    );
  }

  onPointerClick(event: PIXI.FederatedPointerEvent): void {
    console.log('onPointerClick', event.detail);

    // pointertap, unlike click, also fires for the right button
    if (event.button === 2) {
      return;
    }

    if (!isCanvasExploreOnly() && isDoubleActivation(event)) {
      event.stopPropagation();
      const target = event.target;
      if (target instanceof Viewport) {
        this.overrideNodeCursorPosition = this.viewport.toWorld(event.global);
        if (event.pointerType === 'touch') {
          swallowGhostMouseDown();
        }
        InterfaceController.openNodeSearch(new PIXI.Point(event.x, event.y));
      }
    }
    this.selection.setInteraction(Interaction.Passive);
  }

  async onPointerDown(event: PIXI.FederatedPointerEvent): Promise<void> {
    clearDocumentSelection();
    if (this.interactionEnabledHybridNode) {
      await this.interactionEnabledHybridNode.disableInteraction();
    }
    console.log('Graph: onPointerDown');
    this.viewport.plugins.resume('mouse-edges');
    this.pointerEvent = event;
    InterfaceController.notifyListeners(ListenEvent.ToggleTooltipInspector, {
      event,
      open: false,
    });

    if (shouldDrawSelectionMarquee(event) && !isCanvasExploreOnly()) {
      if (!this.socketFocus.hovered) {
        this.selection.drawSelectionStart(event, event.shiftKey);
      }

      // pause viewport drag
      //this.viewport.plugins.pause('drag');
    } else if (event.button === 2) {
      document.body.style.cursor = 'grabbing';
      this.dragSourcePoint = new PIXI.Point(this.viewport.x, this.viewport.y);
      InterfaceController.notifyListeners(ListenEvent.ViewportDragging, true);
    }
  }

  onPointerMove(event: PIXI.FederatedPointerEvent): void {
    this.pointerEvent = event;
  }

  onPointerUpAndUpOutside(event: PIXI.FederatedPointerEvent): void {
    console.log('Graph: onPointerUpAndUpOutside');
    this.viewport.plugins.pause('mouse-edges');
    document.body.style.cursor = 'default';

    if (!this.socketFocus.hovered && this.selectedSocket) {
      const snapTarget = this.socketFocus.focused;
      if (snapTarget) {
        // released within snap range of a compatible socket - connect to it
        void this.socketMouseUp(snapTarget, event);
      } else if (!this.overrideNodeCursorPosition) {
        this.overrideNodeCursorPosition = this.viewport.toWorld(event.global);
        if (this.lastSelectedSocketWasOutput || this.selectedSocket.isInput()) {
          InterfaceController.openNodeSearch(new PIXI.Point(event.x, event.y));
        } else {
          this.stopConnecting();
        }
      }
    }

    if (
      InterfaceController.isClickOutsideDashboard(event) &&
      !InterfaceController.isDashboardInEditMode
    ) {
      InterfaceController.unselectDashboardItems();
    }

    this.selection.drawSelectionFinish(event);

    if (
      this.touchGesture.end() === 'tap' &&
      event.target instanceof Viewport &&
      !this.selectedSocket
    ) {
      this.selection.deselectAllNodesAndResetSelection();
    }

    document.body.style.cursor = 'default';
    this.viewport.plugins.resume('drag');
    InterfaceController.notifyListeners(ListenEvent.ViewportDragging, false);
  }

  getSocketCenter(object: PPSocket): PIXI.Point {
    // Skip if socket is already destroyed
    if (!object || object.destroyed) {
      return new PIXI.Point(0, 0);
    }

    try {
      const bounds = object._SocketRef.getBounds();

      const centerX = bounds.x + bounds.width / 2;
      const centerY = bounds.y + bounds.height / 2;

      // Transform to world coordinates
      return this.viewport.toWorld(new PIXI.Point(centerX, centerY));
    } catch (e) {
      console.error('Failed to get bounds of socket:', object?.name);
      return new PIXI.Point(0, 0);
    }
  }

  onViewportMove(event: PIXI.FederatedPointerEvent): void {
    this.tempConnection.clear();
    if (!this.selectedSocket) {
      return;
    }

    // Check for disconnection (only for input sockets with existing links)
    if (
      this.selectedSocket.isInput() &&
      this.clickPoint &&
      this.selectedSocket.hasLink()
    ) {
      const threshold = calculateDistance(this.clickPoint, event.global);
      // only disconnect if the mouse movement was intentional/more than threshold
      if (threshold > 5) {
        const sourceSocket = this.selectedSocket.links[0].getSource();
        const toDisconnect = this.selectedSocket.links[0];
        this.selectedSocket = sourceSocket;

        void this.perform_action_Disconnect(toDisconnect);

        this.clickPoint = undefined;
        return;
      }
    }

    // Magnetic snapping: find the nearest compatible socket in screen space
    this.socketFocus.updateSnapTarget({
      pointer: event.global,
      nodes: this.nodes,
      scale: this.viewportScaleX,
      hasPinnedCursorPosition: this.overrideNodeCursorPosition !== undefined,
    });

    // Draw the connection line
    this.drawConnectionLine(event);
  }

  // Separate drawing logic to reduce complexity in the onViewportMove method
  private drawConnectionLine(event: PIXI.FederatedPointerEvent): void {
    const selectedSocket = this.selectedSocket;
    if (!selectedSocket) {
      return;
    }
    let socketCenter = this.getSocketCenter(selectedSocket);

    // Get target point based on context
    let targetPoint: PIXI.Point;
    // the socket the wire would land on, hovered directly or snapped to
    const focusedSocket = this.socketFocus.focused;
    if (focusedSocket) {
      targetPoint = this.getSocketCenter(focusedSocket);
    } else if (this.overrideNodeCursorPosition) {
      targetPoint = this.overrideNodeCursorPosition;
    } else {
      targetPoint = this.viewport.toWorld(event.global);
    }

    // swap points if grabbed an input socket
    if (selectedSocket.isInput()) {
      const temp = targetPoint;
      targetPoint = socketCenter;
      socketCenter = temp;
    }

    // Draw curve with fewer calculations
    const sourcePointX = socketCenter.x;
    const sourcePointY = socketCenter.y;
    const toX = targetPoint.x - sourcePointX;
    const toY = targetPoint.y - sourcePointY;

    // Simpler control point calculation
    const halfDistX = Math.abs(toX) / 2;

    this.tempConnection.bezierCurveTo(
      halfDistX,
      0, // first control point
      toX - halfDistX,
      toY, // second control point
      toX,
      toY, // destination point
    );

    const TEMP_CONNECTION_SCREEN_WIDTH = 4;
    const selectedDataType = selectedSocket.dataType;
    this.tempConnection.stroke({
      width: TEMP_CONNECTION_SCREEN_WIDTH / this.viewportScaleX,
      color: selectedDataType.getColor().hexNumber(),
      alpha: selectedDataType.getConnectionAlpha(),
    });

    // Position the curve at the source point
    this.tempConnection.x = sourcePointX;
    this.tempConnection.y = sourcePointY;
  }

  async socketPointerDown(
    socket: PPSocket,
    event: PIXI.FederatedPointerEvent,
  ): Promise<void> {
    if (socket.socketType === SOCKET_TYPE.GHOST) {
      this.selection.selectNodes([socket.getNode()]);
      return;
    }
    // we allow re-connection of outputs if ctrl is pressed
    if (event.ctrlKey && socket.isOutput() && socket.hasLink()) {
      const link = socket.links[0];
      const target = link.getTarget();
      await this.perform_action_Disconnect(link);
      this.lastSelectedSocketWasOutput = false;
      this.selectedSocket = target;
      document.body.style.cursor = 'grabbing';
    } else {
      this.selection.selectNodes([socket.getNode()]);
      this.lastSelectedSocketWasOutput = socket.isOutput();
      this.selectedSocket = socket;
      if (socket.isInput() && socket.hasLink()) {
        // store clickPoint for threshold check
        this.clickPoint = new PIXI.Point(event.global.x, event.global.y);
        this.onViewportMove(event);
      }
      document.body.style.cursor = 'grabbing';
    }
  }

  async socketMouseUp(
    socket: PPSocket,
    event: PIXI.FederatedPointerEvent,
  ): Promise<void> {
    const source = this.selectedSocket;
    document.body.style.cursor = 'default';
    let connected = false;
    if (source && socket !== this.selectedSocket) {
      if (source.isInput() && socket.isOutput()) {
        await this.perform_action_Connect(socket, source);
        connected = true;
      } else if (source.isOutput() && socket.isInput()) {
        connected = true;
        await this.perform_action_Connect(source, socket);
      } else if (socket.socketType === SOCKET_TYPE.GHOST) {
        connected = true;
        await perform_action_connectNodeToSocket(source, socket.getNode());
      }
    }
    this.stopConnecting();
    if (source && socket !== this.selectedSocket && !connected) {
      this.socketFocus.nameOverlay.showFor(socket, true);
      InterfaceController.notifyListeners(ListenEvent.ToggleTooltipInspector, {
        event,
      });
    }
  }

  // GETTERS & SETTERS

  set showDebugInfo(value: boolean) {
    const changed = this._showDebugInfo != value;
    this._showDebugInfo = value;
    if (changed) {
      Object.values(this.nodes).forEach((node) => node.drawNodeShape());
    }
  }

  get viewportScaleX(): number {
    return this.viewport.scale.x;
  }

  // The error outline, the status badge and group headers are sized in screen
  // pixels, so they have to be re-applied whenever the viewport scale changes.
  private lastZoomInvariantScale = 0;

  private refreshZoomInvariantNodeVisuals(): void {
    const scale = this.viewportScaleX;
    if (scale === this.lastZoomInvariantScale) {
      return;
    }
    this.lastZoomInvariantScale = scale;
    Object.values(this.nodes).forEach((node) =>
      node.refreshZoomInvariantVisuals(),
    );
    this.groupLayer.drawAll();
  }

  get showExecutionVisualisation(): boolean {
    return this._showExecutionVisualisation;
  }

  set showExecutionVisualisation(value: boolean) {
    this._showExecutionVisualisation = value;
  }

  // METHODS
  clearTempConnection(): void {
    this.tempConnection.clear();
    this.dragSourcePoint = undefined;
  }

  public getNodeById(id: string): PPNode {
    return this.nodes[id];
  }

  public getDefaultNewNodeLocation(): PIXI.Point {
    return new PIXI.Point(
      this.viewport.center.x - NODE_WIDTH / 2,
      this.viewport.center.y,
    );
  }

  createNode<T extends PPNode = PPNode>(
    type: string,
    customArgs?: CustomArgs,
  ): T {
    // console.log(this._registeredNodeTypes);
    const newArgs: any = {};
    const normalizedType = type.toLowerCase();
    const placeholderNode = 'placeholder';
    let nodeConstructor;
    let name;

    if (normalizedType === placeholderNode) {
      // placeholder nodes use the name field to indicate which node they are a placeholder for
      // check if the replaced node exists now
      const placeholderLookupName = customArgs?.name ?? type;
      name = placeholderLookupName.toLowerCase();
      nodeConstructor = getAllNodeTypes()[name]?.constructor;
      if (customArgs?.name !== undefined && nodeConstructor) {
        InterfaceController.showSnackBar(
          `A replacement for the placeholder node ${customArgs?.name} was found. It will be replaced with ${name}.`,
          {
            variant: 'success',
          },
        );
      } else {
        InterfaceController.showSnackBar(
          `No replacement for the placeholder node ${customArgs?.name} was found.`,
        );
      }
    } else {
      name = normalizedType;
      nodeConstructor = getAllNodeTypes()[normalizedType]?.constructor;
    }

    if (!nodeConstructor) {
      // if there is no node of this type, create a placeholder node instead
      // and "save" the original node type in the placeholders name
      const errorMessage = `Node of type ${type}(${customArgs?.name}) is missing. A placeholder node will be created instead`;
      console.warn(errorMessage);
      InterfaceController.showSnackBar(errorMessage, {
        variant: 'warning',
      });
      name = type;
      nodeConstructor = getAllNodeTypes()[placeholderNode]?.constructor;
      newArgs.name = type;
    }

    const defaultLocation = this.getDefaultNewNodeLocation();
    const node = new nodeConstructor(name, {
      ...customArgs,
      ...newArgs,
      nodePosX: customArgs?.nodePosX ?? defaultLocation.x,
      nodePosY: customArgs?.nodePosY ?? defaultLocation.y,
    }) as T;

    return node;
  }

  async addNode<T extends PPNode = PPNode>(
    node: T,
    source: TNodeSource,
  ): Promise<T> {
    // check for possible extra imports, make them accessible to the node (not the absolutely cleanest way to do this but OK I think)
    await Promise.all(
      node.getDynamicImports().map(async (currImport) => {
        await DynamicImport.dynamicImport(currImport);
      }),
    );

    // add the node to the canvas
    this.nodes[node.id] = node;
    this.nodeContainer.addChild(node);

    await node.onNodeAdded(source);

    if (isSurfaceNode(node)) {
      InterfaceController.notifyListeners(ListenEvent.SurfaceListChanged, {
        nodeId: node.id,
        action: 'added',
      });
    }

    this.updateEmptyCanvasVisibility();

    return node;
  }

  // does not add any links, youll have do do that yourself
  async addSerializedNode(
    serialized: SerializedNode,
    customArgs: CustomArgs = {},
    newNodeType?: string,
  ): Promise<PPNode> {
    const node = this.createNode(
      (newNodeType ?? serialized.type).toLowerCase(),
      customArgs,
    );

    await node.configure(serialized, newNodeType === undefined);
    await this.addNode(node, NODE_SOURCE.SERIALIZED);
    return node;
  }

  addSerializedLink(link: SerializedLink): void {
    const outputRef = this.getOutputSocket(
      link.sourceNodeId,
      link.sourceSocketName,
    );
    const inputRef = this.getInputSocket(
      link.targetNodeId,
      link.targetSocketName,
    );
    if (outputRef && inputRef) {
      this.connect(outputRef, inputRef, false);
    } else {
      this.notifyLinkCreationFailure(link, outputRef, inputRef);
    }
  }

  private notifyLinkCreationFailure(
    link: Pick<
      SerializedLink,
      'sourceNodeId' | 'sourceSocketName' | 'targetNodeId' | 'targetSocketName'
    >,
    sourceSocket?: PPSocket,
    targetSocket?: PPSocket,
  ): void {
    console.warn(
      `Link could not be created between ${link.sourceNodeId}/${
        link.sourceSocketName
      }${sourceSocket === undefined ? '-MISSING' : ''} and ${
        link.targetNodeId
      }/${link.targetSocketName}${targetSocket === undefined ? '-MISSING' : ''}`,
    );
    InterfaceController.showSnackBar(
      'Some links could not be created. Check console for more info',
      {
        variant: 'warning',
        preventDuplicate: true,
      },
    );
  }

  async addNewNode(
    type: string,
    customArgs: CustomArgs = {},
    source: TNodeSource = NODE_SOURCE.NEW,
  ): Promise<PPNode> {
    const node = this.createNode(type.toLowerCase(), customArgs);
    await this.addNode(node, source);
    return node;
  }

  // TODO SERIALIZED ACTION
  async perform_action_replaceNodeFromSerializedData(
    oldSerializedNode: SerializedNode,
    newSerializedNode: SerializedNode,
  ) {
    const referenceID = hri.random();
    const action = async () => {
      await PPGraph.currentGraph.replaceNode(
        oldSerializedNode,
        oldSerializedNode.id,
        referenceID,
        newSerializedNode.type,
        newSerializedNode,
      );
    };
    const undoAction = async () => {
      await PPGraph.currentGraph.replaceNode(
        newSerializedNode,
        referenceID,
        oldSerializedNode.id,
        oldSerializedNode.type,
        oldSerializedNode,
      );
    };
    await ActionHandler.performRawAction(
      new BakedAction(
        new SerializableAction(action, undoAction, 'Replace node'),
      ),
    );
  }

  replaceNode = async (
    oldSerializedNode: SerializedNode,
    oldId: string,
    newId: string,
    newType?: string,
    newSerializedNode?: SerializedNode,
  ): Promise<PPNode> => {
    const newNode = await this.addSerializedNode(
      newSerializedNode ?? oldSerializedNode,
      {
        overrideId: newId,
      },
      newType,
    );
    if (newType && newSerializedNode === undefined) {
      newNode.setNodeName(newType);
    }
    this.reconnectLinksToNewNode(this.nodes[oldId], newNode);
    await newNode.executeOptimizedChain();
    this.selection.selectNodes([newNode], false);
    this.selection.drawRectanglesFromSelection();
    this.groupLayer.onNodeReplaced(oldId, newId);
    await this.removeNode(this.nodes[oldId]);

    return newNode;
  };

  // returns the link that had to be dropped to free the input socket
  async linkConnect(
    sourceNodeID: string,
    outputSocketName: string,
    targetNodeID: string,
    inputSocketName: string,
    notify = false,
  ): Promise<DisplacedLink | undefined> {
    const displaced = this.getInputLinkSource(targetNodeID, inputSocketName);
    const sourceSocket =
      this.nodes[sourceNodeID].getOutputSocketByName(outputSocketName);
    const targetNode = this.nodes[targetNodeID];
    const targetSocket = this.resolveInputSocketForLink(
      targetNode,
      inputSocketName,
      sourceSocket,
    );
    await this.connect(sourceSocket, targetSocket, notify);
    return displaced;
  }

  // dynamically created sockets are removed on unplug, so the named socket
  // may be gone — let the node recreate it before falling back to the
  // AnyType auto-create
  resolveInputSocketForLink(
    targetNode: PPNode,
    inputSocketName: string,
    sourceSocket: PPSocket,
  ) {
    return (
      targetNode.getInputOrTriggerSocketByName(inputSocketName, false) ??
      targetNode.recreateDynamicSocket(sourceSocket, inputSocketName) ??
      targetNode.getInputOrTriggerSocketByName(inputSocketName)
    );
  }

  linkDisconnect(
    targetNodeID: string,
    inputSocketName: string,
    notify: boolean,
  ) {
    const socket = this.nodes[targetNodeID]?.getInputOrTriggerSocketByName(
      inputSocketName,
      false,
    );
    // the socket can legitimately be empty already - undoing a connect that
    // replaced nothing, or a link that went away with its node
    socket?.links[0]?.delete();
  }

  getInputLinkSource(
    targetNodeID: string,
    inputSocketName: string,
  ): DisplacedLink | undefined {
    const socket = this.nodes[targetNodeID]?.getInputOrTriggerSocketByName(
      inputSocketName,
      false,
    );
    const source = socket?.links[0]?.getSource();
    if (source === undefined) {
      return undefined;
    }
    return {
      sourceNodeID: source.getNode().id,
      sourceSocketName: source.name,
    };
  }

  async restoreInputLink(
    displaced: DisplacedLink | undefined,
    targetNodeID: string,
    inputSocketName: string,
  ): Promise<void> {
    if (
      displaced === undefined ||
      this.nodes[displaced.sourceNodeID] === undefined ||
      this.nodes[targetNodeID] === undefined
    ) {
      return;
    }
    await this.linkConnect(
      displaced.sourceNodeID,
      displaced.sourceSocketName,
      targetNodeID,
      inputSocketName,
      true,
    );
  }

  // gets connect and unconnect actions for specified hypothetic link, based on node ID and socket name in order to be generic actions not reference-based, this is fired specifically when user is connecting things
  actions_Connect(
    sourceSocketName: string,
    sourceNodeID: string,
    targetSocketName: string,
    targetNodeID: string,
  ): [() => Promise<DisplacedLink | undefined>, () => Promise<void>] {
    // depending on the types, we might want to create a conversion node inbetween

    const sendingSocket =
      this.nodes[sourceNodeID].getOutputSocketByName(sourceSocketName);
    const receivingSocket =
      this.nodes[targetNodeID].getInputOrTriggerSocketByName(targetSocketName);
    const compatibility = receivingSocket.dataType.getCompatability(
      sendingSocket.data,
      sendingSocket.dataType,
    );
    const conversionNodeID = uuid();

    // TODO SERIALIZED ACTION
    const action = async (): Promise<DisplacedLink | undefined> => {
      if (compatibility.conversionNode !== undefined) {
        // spawn a conversion node inbetween, connect both nodes to that one
        const x =
          (this.nodes[sourceNodeID].x +
            this.nodes[sourceNodeID].nodeWidth +
            this.nodes[targetNodeID].x) /
          2;
        const y = (this.nodes[sourceNodeID].y + this.nodes[targetNodeID].y) / 2;
        const conversionNode = await this.addNewNode(
          compatibility.conversionNode,
          {
            overrideId: conversionNodeID,
            nodePosX: x,
            nodePosY: y,
          },
          NODE_SOURCE.NEWCONNECTED,
        );
        await this.linkConnect(
          sourceNodeID,
          sourceSocketName,
          conversionNode.id,
          conversionNode.getSocketForNewConnection(
            this.nodes[sourceNodeID].getOutputSocketByName(sourceSocketName),
          )!.name,
          true,
        );
        return this.linkConnect(
          conversionNodeID,
          conversionNode.outputSocketArray[0].name,
          targetNodeID,
          targetSocketName,
          true,
        );
      } else {
        return this.linkConnect(
          sourceNodeID,
          sourceSocketName,
          targetNodeID,
          targetSocketName,
          true,
        );
      }
    };
    const undoAction = async () => {
      if (
        compatibility.conversionNode !== undefined &&
        this.nodes[conversionNodeID] !== undefined
      ) {
        this.removeNode(this.nodes[conversionNodeID]);
      } else {
        this.linkDisconnect(targetNodeID, targetSocketName, true);
      }
    };
    return [action, undoAction];
  }

  // TODO SERIALIZED ACTION
  async perform_action_Disconnect(link: PPLink) {
    const preSourceName = link.getSource().name;
    const preSourceNodeID = link.getSource().getNode().id;
    const preTargetName = link.getTarget().name;
    const preTargetNodeID = link.getTarget().getNode().id;

    const actions = this.actions_Connect(
      preSourceName,
      preSourceNodeID,
      preTargetName,
      preTargetNodeID,
    );
    await ActionHandler.performRawAction(
      new BakedAction(
        new SerializableAction(actions[1], actions[0], 'Disconnect nodes'),
      ),
    );
  }

  // TODO SERIALIZED ACTION
  async perform_action_Connect(output: PPSocket, input: PPSocket) {
    const sourceSocketName = output.name;
    const sourceSocketID = output.getNode().id;
    const targetSocketName = input.name;
    const targetSocketID = input.getNode().id;

    const [connectAction, disconnectAction] = this.actions_Connect(
      sourceSocketName,
      sourceSocketID,
      targetSocketName,
      targetSocketID,
    );

    // connectAction hands back the link it displaced, which becomes the undo
    // args - recaptured on every redo, so it is never a stale snapshot
    const undoAction = async (displaced: DisplacedLink | undefined) => {
      await disconnectAction();
      await this.restoreInputLink(displaced, targetSocketID, targetSocketName);
    };

    await ActionHandler.performRawAction(
      new BakedAction(
        new SerializableAction(
          connectAction,
          undoAction,
          'Connect nodes ' +
            output.getNode().name +
            ' and ' +
            input.getNode().name,
        ),
      ),
    );
  }

  connect(
    output: PPSocket,
    input: PPSocket,
    notify = true,
  ): PPLink | undefined {
    if (input.getNode() === output.getNode()) {
      InterfaceController.showSnackBar("Can't connect node to itself");
      return undefined;
    }

    for (let i = 0; i < input.links.length; i++) {
      const link = input.links[i];
      link.delete(true);
    }

    // force connected sockets to be visible
    input.setVisible(true);
    output.setVisible(true);

    //create link class
    const link: PPLink = new PPLink(output, input);

    //add link to output
    output.links.push(link);

    //add link to input
    input.links = [link];

    output.getNode().refreshSocketStatus();

    input.data = output.data;

    this.connectionContainer.addChild(link);
    output.redraw();

    // send notification pulse
    if (notify) {
      const sourceNode = link.getSource().getNode();
      const targetNode = link.getTarget().getNode();
      sourceNode.outputPlugged(link.getSource());
      targetNode.inputPlugged(link.getTarget());
      if (targetNode.updateBehaviour.update) {
        FlowLogic.addPendingExecution(targetNode.id);
      }
    }

    return link;
  }

  stopConnecting() {
    this.clearTempConnection();
    this.socketFocus.clearSnapTarget();
    this.overrideNodeCursorPosition = undefined;
    this.selectedSocket = undefined;
  }

  addOrReplaceNode = async (event, selected: INodeSearch) => {
    if (!selected) return;

    // a preset adds a group of nodes, so it never replaces the selected node
    const preset = getPreset(selected.key);
    if (preset) {
      await this.insertPreset(
        preset,
        this.overrideNodeCursorPosition ??
          this.viewport.toWorld(
            new PIXI.Point(window.innerWidth / 2, window.innerHeight / 2),
          ),
        PPGraph.currentGraph.selectedSocket,
      );
      InterfaceController.setNodeSearchActiveItem((oldArray: INodeSearch[]) =>
        [{ ...selected, group: 'Latest' }, ...oldArray].slice(
          0,
          MAX_LATEST_NODES_IN_SEARCH,
        ),
      );
      return;
    }

    const referenceID = hri.random();
    const addLink = PPGraph.currentGraph.selectedSocket;
    const setActiveItemArray = () =>
      InterfaceController.setNodeSearchActiveItem((oldArray: INodeSearch[]) => {
        selected.group = 'Latest';
        const newArray: INodeSearch[] = [selected, ...oldArray];
        if (newArray.length > MAX_LATEST_NODES_IN_SEARCH) {
          newArray.pop();
        }
        console.log(newArray.length, newArray);
        return newArray;
      });

    if (PPGraph.currentGraph.selection.selectedNodes.length === 1 && !addLink) {
      await this.perform_action_replaceSelectedNodeType(
        selected,
        referenceID,
        setActiveItemArray,
      );
    } else {
      await this.perform_action_addNewNodeFromNodeSearch(
        selected,
        referenceID,
        setActiveItemArray,
        addLink,
      );
    }
  };

  /**
   * Adds a preset by running its steps with the AI's tools, as one undo step,
   * and lets auto layout place its nodes from position. A wire dragged out of
   * a socket connects to the preset, and when it brings the data the preset's
   * sample is left out.
   */
  async insertPreset(
    preset: Preset,
    position: PIXI.PointData,
    fromSocket?: PPSocket,
  ): Promise<PPNode[]> {
    // the tools need the graph, so they load once it exists
    const { TailrmadeMCPServer } =
      await import('../services/TailrmadeMCPServer');
    const target = fromSocket?.isOutput() ? preset.input : preset.output;
    const { steps, ids } = preparePreset(preset, {
      newId: () => hri.random(),
      takenNames: Object.values(this.nodes).map((node) => node.nodeName),
      withoutSamples: Boolean(fromSocket?.isOutput() && preset.input),
    });
    // a page that was removed since no longer counts
    const isPage = (id?: string | null) => Boolean(id && this.nodes[id]);
    const hadPage = isPage(this.defaultUISurfaceNodeId);
    const wasShowingPage = isPage(InterfaceController.displayedSurfaceNodeId);

    const added = await ActionHandler.performAsOne(
      `Add ${preset.name}`,
      async () => {
        for (const step of steps) {
          const input =
            step.tool === 'add_node'
              ? { ...step.input, x: position.x, y: position.y }
              : step.input;
          const result = await TailrmadeMCPServer.getInstance().callTool(
            step.tool,
            input,
            PRESET_CALLER,
          );
          if (result.is_error) {
            throw new Error(
              `${preset.name}: ${step.tool} failed: ${result.content}`,
            );
          }
        }
        const nodes = Object.values(ids)
          .map((id) => this.nodes[id])
          .filter(Boolean);
        await this.layOutPreset(nodes, position);

        const node = target && this.nodes[ids[target.nodeId]];
        if (fromSocket && node) {
          if (fromSocket.isOutput()) {
            const input = node.getInputSocketByName(target.socket);
            if (input) await this.perform_action_Connect(fromSocket, input);
          } else {
            const output = node.getOutputSocketByName(target.socket);
            if (output) await this.perform_action_Connect(output, fromSocket);
          }
        }
        return nodes;
      },
    );

    // the first surface added would otherwise become the page, which may be
    // a template's body
    const page = preset.pageNodeId && this.nodes[ids[preset.pageNodeId]];
    if (page) {
      if (!hadPage) this.defaultUISurfaceNodeId = page.id;
      if (!wasShowingPage) InterfaceController.showSurface(page.id);
    }
    return added;
  }

  // auto layout from position, kept as actions so a redo puts it back
  private async layOutPreset(
    nodes: PPNode[],
    position: PIXI.PointData,
  ): Promise<void> {
    const before = nodes.map((node) => ({
      position: new PIXI.Point(node.x, node.y),
      width: node.nodeWidth,
      height: node.nodeHeight,
    }));
    await this.selection.autoAlignNodes(nodes);
    const left = Math.min(...nodes.map((node) => node.x));
    const top = Math.min(...nodes.map((node) => node.y));
    const after = nodes.map(
      (node) =>
        new PIXI.Point(
          Math.round(node.x - left + position.x),
          Math.round(node.y - top + position.y),
        ),
    );
    const nodeIDs = nodes.map((node) => node.id);
    await PNPAction(
      ACTIONS.MOVE_NODES,
      { Nodes: nodeIDs, Positions: after },
      { Nodes: nodeIDs, Positions: before.map((b) => b.position) },
    );
    // frames wrap what they hold
    for (const [index, node] of nodes.entries()) {
      if (
        node.nodeWidth !== before[index].width ||
        node.nodeHeight !== before[index].height
      ) {
        await PNPAction(
          ACTIONS.RESIZE_NODE,
          new ResizeNodeActionArgs(node.id, node.nodeWidth, node.nodeHeight),
          new ResizeNodeActionArgs(
            node.id,
            before[index].width,
            before[index].height,
          ),
        );
      }
    }
  }

  perform_action_replaceSelectedNodeType = async (
    selected: INodeSearch,
    referenceID: string,
    setActiveItemArray,
  ) => {
    // replace node if there is exactly one node selected
    const newNodeType = selected.title;
    const oldNode = PPGraph.currentGraph.selection.selectedNodes[0];
    const serializedNode = oldNode.serialize();

    const action = async () => {
      const newNode = await PPGraph.currentGraph.replaceNode(
        serializedNode,
        serializedNode.id,
        referenceID,
        newNodeType,
      );
      InterfaceController.notifyListeners(ListenEvent.SelectionChanged, [
        newNode,
      ]);
      setActiveItemArray();
      InterfaceController.setIsNodeSearchVisible(false);
    };
    const undoAction = async () => {
      const previousNode = await PPGraph.currentGraph.replaceNode(
        serializedNode,
        referenceID,
        serializedNode.id,
      );
      InterfaceController.notifyListeners(ListenEvent.SelectionChanged, [
        previousNode,
      ]);
    };
    // TODO SERIALIZED ACTION
    await ActionHandler.performRawAction(
      new BakedAction(
        new SerializableAction(action, undoAction, 'Replace node'),
      ),
    );
  };

  perform_action_addNewNodeFromNodeSearch = async (
    selected: INodeSearch,
    referenceID: string,
    setActiveItemArray,
    addLink: PPSocket | undefined,
  ) => {
    // add node
    let nodePos;
    if (this.overrideNodeCursorPosition) {
      nodePos = this.overrideNodeCursorPosition;
    } else {
      // place in center
      nodePos = this.viewport.toWorld(
        new PIXI.Point(window.innerWidth / 2, window.innerHeight / 2),
      );
    }

    const args: AddNodeActionArgs = {
      nodeName: selected.title,
      nodeID: referenceID,
      addLinkNodeID: addLink != undefined ? addLink.getNode().id : undefined,
      addLinkSocketName: addLink != undefined ? addLink.name : undefined,
      addLinkSocketType: addLink != undefined ? addLink.socketType : undefined,
      position: nodePos,
      isCustomFunction: selected.isNew === true,
    };
    await PNPAction(ACTIONS.ADD_NODE, args, args);
    this.selection.selectNodes([this.nodes[referenceID]]);
    setActiveItemArray();
  };

  async perform_action_addConnectedNode(
    socket: PPSocket,
    newNodeType: string,
    referenceID = hri.random(),
  ): Promise<void> {
    const node = socket.getNode();
    const args: AddNodeActionArgs = {
      nodeName: newNodeType,
      nodeID: referenceID,
      addLinkNodeID: node.id,
      addLinkSocketName: socket.name,
      addLinkSocketType: socket.socketType,
      position: new PIXI.Point(
        node.x + (socket.isInput() ? 0 : node.width + 40),
        node.y + socket.y,
      ),
    };
    await PNPAction(ACTIONS.ADD_NODE, args, args);
  }

  getLinks(): PPLink[] {
    return Object.values(this.nodes).flatMap((node) =>
      node.getAllInputSockets().flatMap((socket) => socket.links),
    );
  }

  checkOldSocketAndUpdateIt<T extends PPSocket>(
    oldSocket: T,
    newSocket: T,
    isInput: boolean,
  ): boolean {
    // check if this socket already has a connection
    Object.values(this.getLinks()).forEach((link) => {
      if (isInput ? link.target === oldSocket : link.source === oldSocket) {
        console.log('updating link:', isInput ? link.target : link.source);

        if (isInput) {
          link.updateTarget(newSocket);
          oldSocket.links = [];
          newSocket.links = [link];
          newSocket.data = link.source.data;
        } else {
          link.updateSource(newSocket);
          oldSocket.links = oldSocket.links.filter((item) => item !== link);
          newSocket.links.push(link);
        }
        return true;
      }
    });
    return false;
  }

  async fadeGraph(fadeIn: boolean) {
    const executionStartTime = Date.now();
    const FADE_TIME = 300;
    const INTERVAL = 16;
    while (true) {
      const time = Date.now() - executionStartTime;
      await new Promise((r) => setTimeout(r, INTERVAL));
      const ratioAlong = time / FADE_TIME;
      if (ratioAlong >= 1) {
        break;
      }
      const alphaToUse = fadeIn ? ratioAlong : 1 - ratioAlong;
      this.viewport.alpha = alphaToUse;
      Object.values(this.nodes).forEach((node) =>
        node.fadeAllNonPIXIParts(alphaToUse),
      );
    }
    this.viewport.alpha = fadeIn ? 1 : 0.01; // avoid going to absolute zero because it can confuse some node rendering behaviour
  }

  // teardown done before another app is loaded and not undoable
  async clear(): Promise<void> {
    resetAppSessionStorage();
    this.source = undefined;
    FlowLogic.clearPausedExecutions();
    PNPWorker.resetSession();
    resetNodePasteTrust();
    pendingAppRun.set(null);
    cancelAppRiskReview();
    appExecutionAllowed.set(false);
    this.graphConfiguredAndReady = false;
    InterfaceController.toggleDashboardInEditMode(VISIBILITY_ACTION.CLOSE);
    this.socketFocus.forgetAll();
    clearRuntimeThemeLayer();
    setThemeDocument(EMPTY_THEME_DOCUMENT);
    const fadeOut = Object.values(this.nodes).length;
    if (fadeOut) {
      await this.fadeGraph(false);
    }

    this.selection.deselectAllNodesAndResetSelection();
    this.stopConnecting();
    Object.values(this.nodes).forEach((node) => this.removeNode(node));
    ActionHandler.clear();

    InterfaceController.notifyListeners(ListenEvent.GraphConfigured, {
      id: this.id,
      name: this.name,
    });

    this.graphConfiguredAndReady = true;

    if (fadeOut) {
      this.viewport.alpha = 1;
    }

    this.updateEmptyCanvasVisibility();

    InterfaceController.spamToast('graph_cleared');
    if (!this.isConfiguring) {
      appRisksAccepted.set(true);
      appExecutionAllowed.set(true);
    }
  }

  async duplicateSelection(
    pastePos: PIXI.Point = new PIXI.Point(40, 40),
  ): Promise<PPNode[]> {
    const serializeSelection = this.serializeSelection(false);
    const pastedNodes = await this.perform_action_pasteNodes(
      serializeSelection,
      pastePos,
    );
    return pastedNodes;
  }

  async perform_action_pasteNodes(
    data: SerializedSelection,
    pastePos: PIXI.Point = new PIXI.Point(0, 0),
  ): Promise<PPNode[]> {
    const session = getNodePasteSession();
    const trusted = isLocalNodePaste(data);
    data = structuredClone(data);
    if (!trusted) {
      if (!(await reviewNodePaste(data.nodes.length))) return [];
      if (session !== getNodePasteSession()) return [];
    }
    const newNodes: PPNode[] = [];
    const mappingOfOldAndNewNodes: { [key: string]: PPNode } = {};

    // Preserve original IDs when possible
    const idMapping: { [key: string]: string } = {};
    data.nodes.forEach((node) => {
      idMapping[node.id] = this.nodes[node.id] ? hri.random() : node.id;
    });
    const pastedGroups = (data.groups ?? []).map((group) => ({
      ...group,
      id: this.groupLayer.getGroup(group.id) ? hri.random() : group.id,
      nodeIds: group.nodeIds.map((id) => idMapping[id]),
    }));

    const action = async () => {
      if (session !== getNodePasteSession()) return;
      const originalNodes: SerializedSelection = data;
      newNodes.length = 0;
      //create nodes
      try {
        await Promise.all(
          originalNodes.nodes.map(async (node, index) => {
            // add node and carry over its configuration
            const newNode = await this.addSerializedNode(node, {
              overrideId: idMapping[node.id],
            });

            // offset pasted node
            newNode.setPosition(pastePos.x + node.x, pastePos.y + node.y);

            mappingOfOldAndNewNodes[node.id] = newNode;
            newNodes.push(newNode);
          }),
        );

        for (let i = 0; i < originalNodes.links.length; i++) {
          const link = originalNodes.links[i];
          const newSource = mappingOfOldAndNewNodes[
            link.sourceNodeId
          ].getOutputSocketByName(link.sourceSocketName);
          const newTarget = mappingOfOldAndNewNodes[
            link.targetNodeId
          ].getInputOrTriggerSocketByName(link.targetSocketName);
          if (newSource && newTarget) {
            this.connect(newSource, newTarget, false);
          } else {
            this.notifyLinkCreationFailure(link, newSource, newTarget);
          }
        }
      } catch (error) {
        console.error(error);
      }
      pastedGroups.forEach((group) => this.groupLayer.addGroup(group));
      await FlowLogic.waitForPendingExecution();
      await Promise.all(newNodes.map(async (node) => node.pasted()));

      // select newNode
      this.selection.selectNodes(newNodes, false);

      // execute all seed nodes to make sure there are values everywhere
      await this.executeAllSeedNodes(newNodes);
    };

    const undoAction = async () => {
      this.selection.deselectAllNodesAndResetSelection();
      Object.values(idMapping).forEach(async (id) => {
        await PPGraph.currentGraph.removeNode(
          SerializableActionHandler.getSafeNode(id),
        );
      });
    };

    // TODO SERIALIZED ACTION
    await ActionHandler.performRawAction(
      new BakedAction(
        new SerializableAction(action, undoAction, 'Paste node(s)'),
      ),
    );

    return newNodes;
  }

  getCanAddInput(): boolean {
    return !this.selection.selectedNodes.find((node) => !node.getCanAddInput());
  }

  addTriggerInput(): void {
    this.selection.selectedNodes.forEach((node) => node.addDefaultTrigger());
  }

  getSerializedStoredGraph(): StoredGraph {
    return {
      id: this.id,
      location: this.location,
      name: this.name,
      access: this.access,
      graphData: this.serialize(),
      date: new Date(),
      owner: this.owner,
      isRemote: this.isRemote,
    };
  }

  serialize(): SerializedGraph {
    // get serialized nodes
    const nodesSerialized = Object.values(this.nodes).map((node) =>
      node.serialize(),
    );

    // get serialized links
    const linksSerialized = Object.values(this.getLinks())
      .map((link) => link.serialize())
      .filter((link) => link !== undefined);

    // Extract dashboard overlay state, ignoring left and right drawers
    const overlayState = InterfaceController.getOverlayState();
    const overlayForSerialization = {
      [DrawerSide.DASHBOARD]: overlayState.dashboard,
    };

    const data = {
      version: GRAPH_DATA_VERSION,
      graphSettings: {
        showExecutionVisualisation: this.showExecutionVisualisation,
        viewportCenterPosition: new PIXI.Point(
          Math.round(this.viewport.center.x),
          Math.round(this.viewport.center.y),
        ),
        viewportScale: this.viewportScaleX,
        defaultUISurfaceNodeId: this.defaultUISurfaceNodeId,
        // undefined for an untouched theme, so we do not write an empty object
        // into every graph that never opened the theming UI
        theme: serializeThemeDocument(getThemeDocument()),
      },
      overlay: overlayForSerialization,
      nodes: nodesSerialized,
      links: linksSerialized,
      groups: this.groupLayer.serialize(),
    };

    return data;
  }

  serializeNodes(
    nodes: PPNode[],
    includeOutputSocketData: boolean,
  ): SerializedSelection {
    const linksFullyContainedInSelection: PPLink[] = [];
    const linksPartiallyInSelection: PPLink[] = [];

    nodes.forEach((node) => {
      // get links which are completely contained in selection
      node.getAllInputSockets().forEach((socket) => {
        if (socket.hasLink()) {
          const connectedNode = socket.links[0].source.getNode() as PPNode;
          nodes.includes(connectedNode)
            ? linksFullyContainedInSelection.push(socket.links[0])
            : linksPartiallyInSelection.push(socket.links[0]);
        }
      });
    });

    // get serialized nodes
    const nodesSerialized = nodes.map((node) =>
      node.serialize(includeOutputSocketData),
    );

    // add deep copy of data from input sockets whos links are not included
    linksPartiallyInSelection.forEach((link) => {
      const socket = link.getTarget();
      const foundNode = nodesSerialized.find(
        (nodes) => nodes.id === socket.getNode()?.id,
      );
      const foundSocket = foundNode?.socketArray.find(
        (socketToOverwrite) => socketToOverwrite.name === socket.name,
      );

      if (!foundSocket) {
        console.warn('Socket not found in serialized nodes');
        return;
      }

      foundSocket.data = serializeSocketData(socket);
    });

    // get serialized links
    const linksSerialized = linksFullyContainedInSelection
      .map((link) => link.serialize())
      .filter((link) => link !== undefined);

    const data = {
      version: GRAPH_DATA_VERSION,
      nodes: nodesSerialized,
      links: linksSerialized,
      groups: this.groupLayer.serializeContainedIn(
        nodes.map((node) => node.id),
      ),
    };

    registerLocalSelection(data);
    return data;
  }

  serializeSelection(includeOutputSocketData: boolean): SerializedSelection {
    return this.serializeNodes(
      this.selection.selectedNodes,
      includeOutputSocketData,
    );
  }

  private isConfiguring = false;
  public source: GraphSource | undefined;

  async configure(
    storedGraph: StoredGraph,
    approvalGraphData: SerializedGraph = storedGraph.graphData,
    source = getGraphSource(storedGraph),
    options: GraphLoadOptions = {},
  ): Promise<boolean> {
    if (this.isConfiguring) return false;
    resetAppSessionStorage();
    FlowLogic.clearPausedExecutions();
    PNPWorker.resetSession();
    resetNodePasteTrust();
    this.isConfiguring = true;
    pendingAppRun.set(null);
    cancelAppRiskReview();
    appExecutionAllowed.set(false);
    appRisksAccepted.set(false);
    FlowLogic.pendingExecution.clear();
    let configured = false;
    try {
      configured = await this.configureGraph(
        storedGraph,
        approvalGraphData,
        source,
        options,
      );
      return configured;
    } finally {
      try {
        if (!configured) {
          appExecutionAllowed.set(false);
          await this.clear();
        }
      } finally {
        InterfaceController.hideSpinner('Configuring graph');
        if (!configured) {
          appRisksAccepted.set(Object.keys(this.nodes).length === 0);
          appExecutionAllowed.set(Object.keys(this.nodes).length === 0);
        }
        this.isConfiguring = false;
      }
    }
  }

  private async configureGraph(
    storedGraph: StoredGraph,
    approvalGraphData: SerializedGraph,
    source: GraphSource | undefined,
    options: GraphLoadOptions,
  ): Promise<boolean> {
    // Loading nodes can add defaults or generated values to their serialized data.
    const loadedGraphData = structuredClone(approvalGraphData);
    const CONFIGURE_GRAPH_SPINNER_MESSAGE = 'Configuring graph';
    InterfaceController.showSpinner(CONFIGURE_GRAPH_SPINNER_MESSAGE);

    console.time('graph_configure');
    PPStorage.getInstance().updateLocalURL(storedGraph, options.appView);
    this.setBaselineMetadata(storedGraph);
    this.selection.deselectAllNodesAndResetSelection();

    if (Object.keys(this.nodes).length > 0) {
      await this.clear();
    }
    this.graphConfiguredAndReady = false;

    this.source = source;

    const data = storedGraph.graphData;
    const newX = data.graphSettings.viewportCenterPosition.x ?? 0;
    const newY = data.graphSettings.viewportCenterPosition.y ?? 0;

    this.viewport.moveCenter(newX, newY);
    this.viewport.setZoom(data.graphSettings.viewportScale ?? 1, true);

    // Get dashboard state from storedGraph and combine with current left and right state
    const currentOverlayState = InterfaceController.getOverlayState();
    const storedDashboard = data.overlay?.[DrawerSide.DASHBOARD];
    const overlayWithCurrentDrawerState = {
      ...data.overlay,
      [DrawerSide.DASHBOARD]: {
        ...DASHBOARD_DEFAULT,
        ...storedDashboard,
        maximized: storedDashboard?.maximized ?? false,
        ...(options.appView && { fullscreen: true }),
      },
      [DrawerSide.LEFT]: currentOverlayState.leftSide,
      [DrawerSide.RIGHT]: currentOverlayState.rightSide,
    };

    InterfaceController.updateOverlayState(overlayWithCurrentDrawerState);
    if (
      isStackLayout() &&
      (storedDashboard?.visible ||
        overlayWithCurrentDrawerState[DrawerSide.DASHBOARD].fullscreen)
    ) {
      setStackView('ui');
    }

    // other settings
    this.showExecutionVisualisation =
      data.graphSettings.showExecutionVisualisation ?? true;
    this.defaultUISurfaceNodeId =
      data.graphSettings.defaultUISurfaceNodeId ?? undefined;

    // The theme comes off the document before any node runs, so the dashboard
    // paints themed on first frame. The runtime layer belongs to the session
    // that pushed it, not to the graph being loaded - drop it, or a theme
    // pushed by the previously open app would bleed into this one.
    clearRuntimeThemeLayer();
    setThemeDocument(parseThemeDocument(data.graphSettings.theme));

    // create nodes & links
    let lastSerializedNode: SerializedNode | undefined = undefined;
    try {
      for (let i = 0; i < data.nodes.length; i++) {
        lastSerializedNode = data.nodes[i];
        await this.addSerializedNode(data.nodes[i], {
          overrideId: data.nodes[i].id,
        });
      }
    } catch (error) {
      console.error('Error adding node: ' + lastSerializedNode?.name);
      console.error(error);
      return false;
    }
    try {
      for (let i = 0; i < data.links.length; i++) {
        await this.addSerializedLink(data.links[i]);
      }
    } catch (error) {
      console.error(error);
      return false;
    }
    this.groupLayer.configure(
      data.groups ?? [],
      new Set(Object.keys(this.nodes)),
    );

    // migrate all nodes that need to
    for (let i = 0; i < data.nodes.length; i++) {
      const serializedNode = data.nodes[i];
      const interpretedVersion =
        serializedNode.version === undefined ? 1 : serializedNode.version;
      const nodeInGraph = this.nodes[serializedNode.id];
      if (interpretedVersion !== nodeInGraph.getVersion()) {
        console.log(
          'Migrating: ' +
            serializedNode.name +
            ' from version ' +
            interpretedVersion +
            ' to ' +
            nodeInGraph.getVersion(),
        );
        await nodeInGraph.migrate(interpretedVersion);
      }
    }

    const appliedInputOverrides = this.applyInputOverrides(
      options.inputOverrides ?? [],
    );
    loadedGraphData.inputOverrides = appliedInputOverrides.values.length
      ? appliedInputOverrides.values
      : undefined;
    appExecutionAllowed.set(true);
    await this.executeAllSeedNodes(
      Object.values(this.nodes),
      appliedInputOverrides.targets.filter(
        (node) => node.updateBehaviour.update,
      ),
    );

    InterfaceController.hideSpinner();
    document.body.style.cursor = 'default';
    const initialReviewContent = getAppReviewContent(
      this.serialize(),
      collectAppRisks(Object.values(this.nodes)),
    );
    const pending = {
      name: storedGraph.name,
      run: async (): Promise<void> => {
        const risks = collectAppRisks(Object.values(this.nodes));
        const graph = this.serialize();
        const reviewedContent = getAppReviewContent(graph, risks);
        const fingerprint = await getAppFingerprint(
          reviewedContent === initialReviewContent ? loadedGraphData : graph,
          risks,
        );
        if (pendingAppRun.get() !== pending) return;
        const needsReview =
          !isAppApproved(fingerprint) && requiresAppRiskReview(risks);
        const approval = needsReview
          ? reviewAppRisks(this.name, risks)
          : Promise.resolve(true);
        const approved = await approval;
        // A different app may have been opened while its risks were reviewed.
        if (!approved || pendingAppRun.get() !== pending) return;
        // Recheck synchronously so edits during hashing or review cannot inherit approval.
        if (
          getAppReviewContent(
            this.serialize(),
            collectAppRisks(Object.values(this.nodes)),
          ) !== reviewedContent
        )
          return;
        if (requiresAppRiskReview(risks)) rememberAppApproval(fingerprint);
        pendingAppRun.set(null);
        // Risk inspection temporarily opens the graph. Start in the app's
        // saved dashboard mode once that review has been approved.
        if (needsReview) {
          InterfaceController.updateOverlayState({
            [DrawerSide.DASHBOARD]:
              overlayWithCurrentDrawerState[DrawerSide.DASHBOARD],
          });
        }
        const session = getNodePasteSession();
        // Loading mode includes both conditional branches in initial propagation
        // and prevents macro callbacks from queuing extra executions.
        this.graphConfiguredAndReady = false;
        appExecutionAllowed.set(true);
        appRisksAccepted.set(true);
        try {
          await FlowLogic.resumePausedExecutions();
          if (session !== getNodePasteSession()) return;
          if (needsReview && isStackLayout()) goToOpenedApp(this);
          InterfaceController.notifyListeners(ListenEvent.DashboardLoaded, {
            id: storedGraph.id,
            name: storedGraph.name,
          });
        } finally {
          if (session === getNodePasteSession()) {
            this.graphConfiguredAndReady = true;
          }
        }
      },
    };
    pendingAppRun.set(pending);

    this.graphConfiguredAndReady = true;

    if (isStackLayout()) {
      leaveEmptyUIView(this);
      frameGraphForStackLayout();
    }

    this.updateEmptyCanvasVisibility();

    console.timeEnd('graph_configure');
    InterfaceController.hideSpinner(CONFIGURE_GRAPH_SPINNER_MESSAGE);

    InterfaceController.notifyListeners(ListenEvent.GraphConfigured, {
      id: storedGraph.id,
      name: storedGraph.name,
    });

    InterfaceController.notifyListeners(ListenEvent.DashboardLoaded, {
      id: storedGraph.id,
      name: storedGraph.name,
    });

    // Open the review without making graph loading wait for a user decision.
    void pending.run().catch((error) => {
      InterfaceController.showSnackBar(`Starting app failed: ${error}`, {
        variant: 'error',
      });
    });

    return true;
  }

  // Input overrides are external values, not replacements for graph wiring. Apply
  // only the final value for each unconnected input and return exactly what
  // took effect so the approval can be tied to the same values.
  private applyInputOverrides(inputOverrides: InputOverride[]): {
    targets: PPNode[];
    values: InputOverride[];
  } {
    const targets = new Set<PPNode>();
    const values = new Map<string, InputOverride>();
    for (const value of inputOverrides) {
      values.set(JSON.stringify([value.node, value.socket]), value);
    }
    const applied: InputOverride[] = [];
    for (const { node: nodeId, socket: socketName, data } of values.values()) {
      const node = this.nodes[nodeId];
      const socket = node?.inputSocketArray.find(
        (input) => input.name === socketName,
      );
      if (!node || !socket) continue;
      if (socket.hasLink()) {
        console.warn(
          `Ignoring override for connected input: ${nodeId}/${socketName}`,
        );
        continue;
      }
      socket.data = data;
      targets.add(node);
      applied.push({
        node: nodeId,
        socket: socketName,
        data: socket.serialize().data,
      });
    }
    return { targets: [...targets], values: applied };
  }

  async executeAllSeedNodes(
    nodes: PPNode[],
    additionalSeeds: PPNode[] = [],
  ): Promise<void> {
    const firstIteration = [
      ...new Set([...getLoadSeedNodes(nodes), ...additionalSeeds]),
    ];
    await FlowLogic.executeOptimizedChainBatch(firstIteration);
  }

  getInputSocket(nodeID: string, socketName: string): PPSocket {
    const node = this.getNodeById(nodeID);
    return node.getInputOrTriggerSocketByName(socketName);
  }

  getOutputSocket(nodeID: string, socketName: string): PPSocket {
    const node = this.getNodeById(nodeID);
    return node.getOutputSocketByName(socketName);
  }

  async logicTick(currentTime: number, deltaTime: number): Promise<void> {
    for (const nodeId in this.nodes) {
      await this.nodes[nodeId].tick(currentTime, deltaTime);
    }
  }

  reconnectLinksToNewNode(oldNode: PPNode, newNode: PPNode): void {
    const checkAndUpdateSocketArray = (
      oldArray: PPSocket[],
      newArray: PPSocket[],
      isInput = true,
    ): void => {
      oldArray.forEach((socket) => {
        const replacementSocket = newArray.find(
          (candidate) => candidate.name === socket.name,
        );

        if (replacementSocket) {
          this.checkOldSocketAndUpdateIt(socket, replacementSocket, isInput);
        }
      });
    };

    //check arrays
    checkAndUpdateSocketArray(
      oldNode.nodeTriggerSocketArray,
      newNode.nodeTriggerSocketArray,
    );
    checkAndUpdateSocketArray(
      oldNode.inputSocketArray,
      newNode.inputSocketArray,
    );
    checkAndUpdateSocketArray(
      oldNode.outputSocketArray,
      newNode.outputSocketArray,
      false,
    );
  }

  removeNode(node: PPNode): void {
    this.selection.selectNodes(
      this.selection.selectedNodes.filter(
        (selected) => selected.id !== node.id,
      ),
      false,
    );
    // a wire being dragged out of this node has nowhere to land once the node
    // is gone - abandon the drag instead of holding on to a destroyed socket
    if (this.selectedSocket?.getNode() === node) {
      this.stopConnecting();
    }
    const removedSurfaceId = isSurfaceNode(node) ? node.id : undefined;
    delete this.nodes[node.id];
    node.destroy();
    this.groupLayer.onNodeRemoved(node.id);

    if (removedSurfaceId) {
      InterfaceController.notifyListeners(ListenEvent.SurfaceListChanged, {
        nodeId: removedSurfaceId,
        action: 'removed',
      });
    }

    this.updateEmptyCanvasVisibility();
  }

  // The user facing "Clear" - an edit to the app that is open
  async perform_action_ClearGraph(): Promise<void> {
    this.selection.selectAllNodes();
    await this.perform_action_DeleteSelectedNodes();
  }

  async perform_action_DeleteSelectedNodes(): Promise<void> {
    await this.perform_action_DeleteNodes(this.selection.selectedNodes);
  }

  async perform_action_DeleteNodes(
    nodes: PPNode[],
    source: ActionSource = 'human',
  ): Promise<void> {
    const nodesSerialized = nodes.map((node) => node.serialize());
    const linksSerialized = nodes
      .map((node) =>
        node
          .getAllSockets()
          .map((socket) => socket.links.map((link) => link.serialize())),
      )
      .flat()
      .flat()
      .filter((link) => link !== undefined);
    const groupsSerialized = this.groupLayer.serializeTouching(
      nodesSerialized.map((node) => node.id),
    );
    const deletedIds = new Set(nodesSerialized.map((node) => node.id));
    const action = async () => {
      // in one go rather than node by node, so selection listeners never see
      // a node that is about to go; selected nodes that are not deleted stay
      // selected
      this.selection.selectNodes(
        this.selection.selectedNodes.filter((node) => !deletedIds.has(node.id)),
      );
      for (let i = 0; i < nodesSerialized.length; i++) {
        await this.removeNode(this.nodes[nodesSerialized[i].id]);
      }
    };
    const undoAction = async () => {
      const addedNodes: PPNode[] = [];
      // sequential, so the restored selection order does not depend on how
      // deep each node type's async setup happens to be
      for (const node of nodesSerialized) {
        addedNodes.push(
          await PPGraph.currentGraph.addSerializedNode(node, {
            overrideId: node.id,
          }),
        );
      }

      linksSerialized.forEach((link) => {
        const sourceSocket = this.nodes[
          link.sourceNodeId
        ].getOutputSocketByName(link.sourceSocketName);
        const targetNode = this.nodes[link.targetNodeId];
        const targetSocket = this.resolveInputSocketForLink(
          targetNode,
          link.targetSocketName,
          sourceSocket,
        );
        if (sourceSocket && targetSocket) {
          this.connect(sourceSocket, targetSocket, false);
        } else {
          this.notifyLinkCreationFailure(link, sourceSocket, targetSocket);
        }
      });

      groupsSerialized.forEach((group) => this.groupLayer.restoreGroup(group));
      this.selection.selectNodes(addedNodes);
      await this.executeAllSeedNodes(addedNodes);
    };
    // TODO SERIALIZED ACTION
    await ActionHandler.performRawAction(
      new BakedAction(
        new SerializableAction(action, undoAction, 'Delete node(s)'),
        {},
        {},
        undefined,
        source,
      ),
    );
  }

  getMacroWithName(name: string): Macro {
    return this.macros.find((node) => node.name === name) as Macro;
  }

  async invokeMacro(name: string, args: any[]): Promise<any> {
    // in case the macro hasnt selected a macro yet return empty object
    if (name == EMPTY_DEFAULT_MACRO_NAME) {
      return {};
    }
    const macro = this.getMacroWithName(name);
    if (!macro) throw new Error(`Macro "${name}" not found`);
    if (!isNodeExecutionAllowed(macro)) return undefined;
    return macro.executeMacro(args);
  }

  static getCurrentGraph(): PPGraph {
    return PPGraph.currentGraph;
  }

  get macros(): Macro[] {
    return Object.values(this.nodes).filter(
      (node) => node.type?.toLowerCase() === 'macro',
    ) as Macro[];
  }

  // Start the separate logic update loop
  startLogicLoop(): void {
    if (this.isLogicLoopRunning) return;

    this.isLogicLoopRunning = true;
    let lastTime = Date.now();

    const updateLogic = () => {
      const currentTime = Date.now();
      const delta = currentTime - lastTime;
      lastTime = currentTime;

      // Run node updates that need to happen regardless of rendering
      void this.logicTick(currentTime, delta);

      if (this.isLogicLoopRunning) {
        this.logicAnimationFrameId = requestAnimationFrame(updateLogic);
      }
    };

    this.logicAnimationFrameId = requestAnimationFrame(updateLogic);
    console.log('Started logic update loop');
  }

  // Stop the logic update loop
  stopLogicLoop(): void {
    this.isLogicLoopRunning = false;

    if (this.logicAnimationFrameId !== null) {
      cancelAnimationFrame(this.logicAnimationFrameId);
      this.logicAnimationFrameId = null;
      console.log('Stopped logic update loop');
    }
  }

  destroy(): void {
    resetAppSessionStorage();
    this.stopLogicLoop();
  }

  initEmptyCanvasIndicator(): void {
    this.emptyCanvasText = new PIXI.HTMLText({
      style: {
        fontFamily: 'Arial',
        fontSize: 20,
        fill: '#888888',
        align: 'center',
        lineHeight: 28,
      },
    });
    this.emptyCanvasText.anchor.set(0.5, 0.5);
    this.emptyCanvasText.eventMode = 'none';

    // Add to overlay container
    this.overlayContainer.addChild(this.emptyCanvasText);

    this.updateEmptyCanvasVisibility();
  }

  updateEmptyCanvasVisibility(): void {
    // Show text only when there are no nodes
    const nodeCount = Object.keys(this.nodes).length;
    this.emptyCanvasText.visible = nodeCount === 0;

    // Center in screen
    if (this.emptyCanvasText.visible) {
      // chosen here rather than once at init, as resizing can cross into the
      // stack layout and signing in can happen after the graph loads
      if (!isCanvasExploreOnly()) {
        this.emptyCanvasText.text = EMPTY_CANVAS_TEXT;
      } else if (
        CLOUD_MODE &&
        BackendGateway.getInstance().getCurrentUser() === null
      ) {
        this.emptyCanvasText.text = EMPTY_CANVAS_TEXT_SIGNED_OUT;
      } else {
        this.emptyCanvasText.text = EMPTY_CANVAS_TEXT_EXPLORE_ONLY;
      }
      const centerX = window.innerWidth / 2;
      const centerY = window.innerHeight / 2;
      this.emptyCanvasText.position.set(centerX, centerY);
    }
  }
}
