import { OptionsObject, SnackbarKey, SnackbarMessage } from 'notistack';

import * as PIXI from 'pixi.js';
import { v4 as uuid } from 'uuid';
import {
  combineSelectedDrawNodes,
  combineSelectedLayoutablesIntoSurface,
  combineToArray,
  isEventComingFromWithinTextInput,
  isMac,
  getDashboardHorizontalBounds,
} from './utils/utils';
import PPGraph from './classes/GraphClass';
import type { Tooltipable } from './components/Tooltip';
import PPStorage from './PPStorage';
import { zoomInOutViewport, zoomToFitNodes } from './pixi/utils-pixi';
import { getDefaultDrawerState } from './utils/sessionStorageHandler';
import {
  IGraphSearch,
  INodeSearch,
  IOverlay,
  isSurfaceNode,
} from './utils/interfaces';
import {
  VISIBILITY_ACTION,
  TVisibilityAction,
  surfaceElementVisibleSuffix,
} from './utils/constants_shared';
import { ActionHandler } from './classes/Action';
import {
  ALIGNOPTIONS,
  DASHBOARD_DEFAULT,
  LeftDrawerView,
  RightDrawerView,
} from './utils/constants';
import { findEmbeddingsOf } from './nodes/layout/surfaceSync';
import {
  extractSelectionToMacro,
  extractSelectionToUITemplate,
  groupSelection,
  ungroupSelection,
} from './actions/graphActions';
import { removeNodesFromGroups } from './classes/groups/groupActions';
import type { UISurfaceNode } from './nodes/layout/uiSurface';
import {
  focusGraphCanvas,
  getInputOwner,
  isEditorTextInput,
} from './utils/keyboardRouting';

export enum ListenEvent {
  SelectionChanged, // data = PPNode[]
  SelectionDraggingOrDrawing, // data = Boolean
  ViewportDragging, // data = Boolean
  ViewportZoom, // data = Boolean
  ViewportMoveEnded, // data = Boolean
  GlobalPointerMove, // data = event: PIXI.FederatedPointerEvent
  GlobalPointerUp, // data = event: PIXI.FederatedPointerEvent
  GraphChanged, // data = IGraphSearch
  DashboardLoaded,
  AddToDashboard, // data = Layoutable, or several to add in order
  RemoveFromDashboard, // data = string (itemId)
  GraphConfigured, // data = {id,name}
  ToggleTooltipInspector, // data = {event: PIXI.FederatedPointerEvent | KeyboardEvent, open?: boolean} => void: called when tooltip inspector is toggled
  EscapeKeyUsed,
  GroupColorPickerRequested, // data = { groupId: string; x: number; y: number }, the color icon's top right in screen pixels
  UnsavedChanges, // data = Boolean
  ResourceUpdated, // data = {id}
  OverlayStateChanged, // data = IOverlay
  CompanionConnected,
  newAIMessageArrived,
  DashboardContainerChanged, // data = {id, input}
  DashboardItemAdded,
  UserIsLoggedIn,
  UserPreferencesUpdated, // data = UserPreferences
  UserHasProAccessChanged,
  GraphListUpdated,
  ActionHistoryChanged, // data = ActionHistorySnapshot
  SurfaceListChanged, // data = { nodeId: string; action: 'added' | 'removed' } - a UI page node was added to or removed from the graph
  SurfaceLayoutChanged, // data = { nodeId: string } - a UI page node's layout tree (Layout JSON socket) changed
  DisplayedSurfaceChanged, // data = { nodeId: string } - the UI page shown in the dashboard changed
  SurfaceRuntimeChanged, // data = { nodeId: string } - a surface's runtime override sockets (visible/layout) changed
  ModalOpenChanged, // data = { nodeId: string } - a UI modal node's open/closed state changed
  NodeStatusChanged, // data = { nodeId: string } - a node's error/warning/custom status changed
  NodeDetailPopoverRequested, // data = { nodeId: string; kind: 'status' | 'comment'; x: number; y: number } | null - open the pinned detail popover, or null to close it
  SubtitleChanged, // data = Caption[] - every caption shown over the canvas
}

type InterfaceEventListener = (data: any, event: ListenEvent) => void;
type ListenEventNotification = {
  event: ListenEvent;
  data?: any;
};

const getDefaultOverlayState = (): IOverlay => ({
  ...getDefaultDrawerState(),
  dashboard: { ...DASHBOARD_DEFAULT },
});

export default class InterfaceController {
  static _showUnsavedChangesWarning = true;

  static listeners: Partial<
    Record<ListenEvent, Record<string, InterfaceEventListener>>
  > = {};

  // we use this listener structure here as there can be multiple listeners, not needed for everything (sometimes there is just one listener)
  private static addListenerForEvents(
    events: ListenEvent[],
    func: InterfaceEventListener,
  ) {
    const newID = uuid();
    for (const listenEvent of events) {
      if (this.listeners[listenEvent] === undefined) {
        this.listeners[listenEvent] = {};
      }
      this.listeners[listenEvent][newID] = func;
    }
    return newID;
  }
  static addListener(event: ListenEvent, func: InterfaceEventListener) {
    return this.addListenerForEvents([event], func);
  }
  static addListeners(events: ListenEvent[], func: InterfaceEventListener) {
    return this.addListenerForEvents(events, func);
  }
  static removeListener(id: string) {
    for (const eventListeners of Object.values(this.listeners)) {
      if (eventListeners && eventListeners[id]) {
        delete eventListeners[id];
      }
    }
  }
  static removeListeners(ids: string[]) {
    ids.forEach((id) => this.removeListener(id));
  }
  private static notifyListenerNotifications(
    notifications: ListenEventNotification[],
  ) {
    const notifiedListeners = new Set<string>();
    for (const notification of notifications) {
      const specificListeners = this.listeners[notification.event];
      if (specificListeners) {
        for (const [key, listener] of Object.entries(specificListeners)) {
          if (!notifiedListeners.has(key)) {
            notifiedListeners.add(key);
            listener(notification.data, notification.event);
          }
        }
      }
    }
  }
  static notifyListeners(event: ListenEvent, data?: any) {
    this.notifyListenerNotifications([{ event, data }]);
  }
  static notifyListenersBatch(notifications: ListenEventNotification[]) {
    this.notifyListenerNotifications(notifications);
  }

  static spamToast(message: string): void {
    if (InterfaceController.toastEverything) {
      InterfaceController.showSnackBar(message, { autoHideDuration: 500 });
    }
  }
  // these are single target, move them up to be multi listener if multiple places needs to use them
  static showSnackBar: (
    message: SnackbarMessage,
    options?: OptionsObject,
  ) => void = () => {};
  static hideSnackBar = (key?: SnackbarKey) => {};

  static onRightClick: (
    event: PIXI.FederatedPointerEvent,
    target: PIXI.Container,
  ) => void = () => {}; // called when the graph is right clicked
  static isDashboardInEditMode = false;
  static unselectDashboardItems: () => void = () => {};
  static selectDashboardItemByElementId: (elementId: string) => void = () => {};
  static onMadeChangeToGraphList: () => void = () => {};
  static getDashboardState: () => any = () => null;

  // these were previously only in app.tsx and are still being set from there, but they can be accessed from anywhere
  static openNodeSearch: (position?: PIXI.Point) => void = () => {};
  static toggleShowEdit: (open?: boolean) => void = () => {};
  static toggleLeftSideDrawer: (
    action: TVisibilityAction,
    content?: LeftDrawerView,
  ) => void = () => {};
  static toggleShowDashboard: (action: TVisibilityAction) => void = () => {};
  static toggleDashboardInEditMode: (action: TVisibilityAction) => void =
    () => {};
  static toggleAppView: (action: TVisibilityAction) => void = () => {};
  static isInAppView(): boolean {
    return this.getOverlayState().dashboard.fullscreen;
  }
  static toggleRightSideDrawer: (
    action: TVisibilityAction,
    view?: RightDrawerView,
  ) => void = () => {};
  // Sets the active right drawer tab without changing the drawer's visibility.
  static openDashboardInEditMode: () => void = () => {};
  static setRightDrawerView: (view: RightDrawerView) => void = () => {};

  // Open the right drawer on the given tab, or close it if that tab is already
  // showing - same "switch or close" behaviour as the left drawer's content buttons.
  static selectRightDrawerView(view: RightDrawerView): void {
    this.toggleRightSideDrawer(VISIBILITY_ACTION.TOGGLE, view);
  }
  static toggleShowDebugInfo: (open?: boolean) => void = () => {};
  static getOverlayState: () => IOverlay = getDefaultOverlayState;
  static updateOverlayState: (overlayState: Partial<IOverlay>) => void =
    () => {};

  // The UI page node currently displayed/edited in the dashboard
  static displayedSurfaceNodeId: string | null = null;

  /**
   * Show a specific UI page node in the dashboard (view and edit mode).
   * source: 'select' resets the breadcrumb, 'dive' pushes onto it,
   * 'crumb' navigates back up
   */
  static showSurface(
    nodeId: string,
    source: 'select' | 'dive' | 'crumb' = 'select',
  ): void {
    if (this.displayedSurfaceNodeId === nodeId) {
      return;
    }
    const node = PPGraph.currentGraph.getNodeById(nodeId);
    if (!node?.isSurface()) {
      throw new Error(
        `showSurface: node "${nodeId}" is not a surface (or does not exist)`,
      );
    }
    this.displayedSurfaceNodeId = nodeId;
    this.notifyListeners(ListenEvent.DisplayedSurfaceChanged, {
      nodeId,
      source,
    });
  }

  /**
   * Called when the currently displayed surface node is removed: switches to
   * another available surface, or clears the displayed surface if none remain.
   */
  static showAnotherSurfaceOrClear(removedNodeId: string): void {
    this.displayedSurfaceNodeId = null;
    const nextSurface = Object.values(PPGraph.currentGraph.nodes)
      .filter(isSurfaceNode)
      .find((node) => node.id !== removedNodeId);
    if (nextSurface) {
      this.showSurface(nextSurface.id);
    } else {
      this.notifyListeners(ListenEvent.DisplayedSurfaceChanged, {
        nodeId: null,
        source: 'select',
      });
    }
  }

  /**
   * Find a UI page node by its route slug (the user-controlled URL fragment).
   */
  static getSurfaceByRouteSlug(routeSlug: string): UISurfaceNode | undefined {
    const normalized = String(routeSlug ?? '').trim();
    if (!normalized) {
      return undefined;
    }
    return Object.values(PPGraph.currentGraph.nodes)
      .filter(isSurfaceNode)
      .find((node) => node.getRouteSlug() === normalized);
  }

  /**
   * Makes the given (embedded) surface node visible: shows it at every place
   * it is embedded, and - if it belongs to a non-empty "Radio Group" - hides
   * every other surface sharing that group at every place THEY are embedded,
   * regardless of whether they share a parent with the target (replacing the
   * old DashboardPageNode "one page per group visible at a time" behaviour,
   * decoupled from tree structure). Surfaces with no Radio Group are simply
   * shown, nothing else is hidden. Returns false when the node isn't embedded
   * anywhere, so the caller can fall back to switching the top-level
   * displayed surface instead.
   */
  static showEmbeddedSurface(targetNodeId: string): boolean {
    const allSurfaces = Object.values(PPGraph.currentGraph.nodes).filter(
      isSurfaceNode,
    );
    const targetEmbeddings = findEmbeddingsOf(allSurfaces, targetNodeId);
    if (targetEmbeddings.length === 0) {
      return false;
    }

    const setEmbeddingsVisible = (
      embeddings: { surface: any; socket: any }[],
      visible: boolean,
    ) => {
      embeddings.forEach(({ surface, socket }) => {
        const visibleSocket = surface.getInputSocketByName(
          socket.name + surfaceElementVisibleSuffix,
        );
        if (visibleSocket) {
          visibleSocket.data = visible;
        }
        surface.forceRerender(false);
        this.notifyListeners(ListenEvent.SurfaceRuntimeChanged, {
          nodeId: surface.id,
        });
      });
    };

    setEmbeddingsVisible(targetEmbeddings, true);

    const targetSurface: any = allSurfaces.find(
      (node: any) => node.id === targetNodeId,
    );
    const radioGroup = targetSurface?.getRadioGroup?.() ?? '';
    if (radioGroup) {
      allSurfaces
        .filter(
          (node: any) =>
            node.id !== targetNodeId && node.getRadioGroup?.() === radioGroup,
        )
        .forEach((sibling: any) => {
          setEmbeddingsVisible(
            findEmbeddingsOf(allSurfaces as any, sibling.id),
            false,
          );
        });
    }

    return true;
  }

  /**
   * Navigate by a single identifier: try a UI page route slug first, then
   * fall back to a surface name.
   */
  static navigateToSurface(identifier: string): 'surface' | 'not-found' {
    const normalized = String(identifier ?? '').trim();
    if (!normalized) {
      return 'not-found';
    }

    const target =
      this.getSurfaceByRouteSlug(normalized) ??
      Object.values(PPGraph.currentGraph.nodes)
        .filter(isSurfaceNode)
        .find((node) => node.getDashboardName() === normalized);
    if (target) {
      // an embedded surface acts as a "page" (show it, hide its siblings);
      // a standalone/top-level surface is simply made the displayed one
      if (!this.showEmbeddedSurface(target.id)) {
        this.showSurface(target.id);
      }
      return 'surface';
    }

    return 'not-found';
  }
  static setIsGraphSearchOpen: (open: boolean) => void = () => {};
  static setIsNodeSearchVisible: (open: boolean) => void = () => {};
  static setIsGraphContextMenuOpen: (open: boolean) => void = () => {};
  static setIsNodeContextMenuOpen: (open: boolean) => void = () => {};
  static setIsSocketContextMenuOpen: (open: boolean) => void = () => {};
  static closeTooltipIfShowing: (object: Tooltipable) => void = () => {};

  static setGraphToBeModified: (graph: IGraphSearch) => void = () => {};
  static setShowGraphEdit: (show: boolean) => void = () => {};
  static setShowGraphDelete: (show: boolean) => void = () => {};
  static setBackgroundColor: (number) => void = () => {};
  static setNodeSearchActiveItem: (
    updateFunction: (oldArray: INodeSearch[]) => INodeSearch[],
  ) => void = () => {};

  static isClickOutsideDashboard(event: PIXI.FederatedPointerEvent): boolean {
    const overlayState = InterfaceController.getOverlayState();

    if (overlayState.dashboard.visible) {
      const { left: dashboardLeft, right: dashboardRight } =
        getDashboardHorizontalBounds(overlayState);

      // Check if click is within dashboard bounds
      if (event.global.x >= dashboardLeft && event.global.x <= dashboardRight) {
        return false; // Click is inside dashboard
      }
    }
    return true;
  }

  static isTypingInConsole = false;
  static consoleBeingTyped = '';
  static toastEverything = false;

  static get showUnsavedChangesWarning() {
    return this._showUnsavedChangesWarning;
  }
  static set showUnsavedChangesWarning(value) {
    this._showUnsavedChangesWarning = value;
  }

  static keysDown = async (e: KeyboardEvent): Promise<void> => {
    const owner = getInputOwner(e, this.isInAppView());
    if (e.defaultPrevented || e.isComposing) return;
    const modKey = isMac() ? e.metaKey : e.ctrlKey;
    // Save is a host command in either view. Mark it handled before awaiting
    // storage so neither another editor listener nor the app receives it.
    if (modKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      await PPStorage.getInstance().saveGraphAction(e.shiftKey);
      return;
    }
    if (owner === 'app') {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!e.repeat) {
          if (this.isInAppView()) {
            this.toggleAppView(VISIBILITY_ACTION.CLOSE);
          }
          focusGraphCanvas();
        }
      }
      return;
    }
    // Controls and dialogs get first refusal, including Escape.
    if (owner !== 'editor') {
      // Canvas text/code editors use this signal to finish editing. An app's
      // text field or a dialog must not also dismiss the surrounding view.
      if (e.key === 'Escape' && isEditorTextInput(e, this.isInAppView())) {
        this.notifyListeners(ListenEvent.EscapeKeyUsed, e);
      }
      return;
    }
    if (!isEventComingFromWithinTextInput(e)) {
      if (modKey) {
        // e.code, as Option turns e.key into another character on a Mac
        if (e.altKey && e.code === 'KeyG') {
          void removeNodesFromGroups(
            PPGraph.currentGraph.selection.selectedNodes,
          );
          e.preventDefault();
        } else if (!e.shiftKey) {
          switch (e.key.toLowerCase()) {
            case 'a':
              PPGraph.currentGraph.selection.selectAllNodes();
              e.preventDefault();
              break;
            case 'f':
              this.openNodeSearch();
              e.preventDefault();
              break;
            case 'd':
              void PPGraph.currentGraph.duplicateSelection();
              e.preventDefault();
              break;
            case 'o':
              this.toggleLeftSideDrawer(
                VISIBILITY_ACTION.OPEN,
                LeftDrawerView.GRAPHS,
              );
              e.preventDefault();
              break;
            case 'e':
              this.toggleShowEdit();
              e.preventDefault();
              break;
            case 'y':
              void ActionHandler.redo();
              e.preventDefault();
              break;
            case 'z':
              void ActionHandler.undo();
              e.preventDefault();
              break;
            case 'k':
              void PPStorage.getInstance().copyCurrentGraphURLToClipboard();
              e.preventDefault();
              break;
            case '=':
              zoomInOutViewport(true);
              e.preventDefault();
              break;
            case '-':
              zoomInOutViewport(false);
              e.preventDefault();
              break;
            case 'g':
              void groupSelection();
              e.preventDefault();
              break;
          }
        } else if (e.shiftKey) {
          switch (e.key.toLowerCase()) {
            case 'a':
              PPGraph.currentGraph.selection.deselectAllNodes();
              e.preventDefault();
              break;
            case 'g':
              void ungroupSelection();
              e.preventDefault();
              break;
            case 'o':
              this.onOpenFileBrowser();
              e.preventDefault();
              break;
            case 'y':
              this.toggleShowDebugInfo();
              break;
            case 'x':
              PPGraph.currentGraph.showExecutionVisualisation =
                !PPGraph.currentGraph.showExecutionVisualisation;
              break;
            case 'z':
              void ActionHandler.redo();
              break;
          }
        }
      } else if (e.shiftKey) {
        switch (e.code) {
          case 'Digit0':
            PPGraph.currentGraph.viewport.setZoom(1, true);
            break;
          case 'Digit1':
            zoomToFitNodes();
            break;
          case 'Digit2':
            zoomToFitNodes(PPGraph.currentGraph.selection.selectedNodes);
            break;
          case 'KeyA':
            void combineToArray();
            break;
          case 'KeyC':
            void combineSelectedDrawNodes();
            break;
          case 'KeyU':
            void combineSelectedLayoutablesIntoSurface();
            break;
          case 'KeyT': {
            const selectedNodes = PPGraph.currentGraph.selection.selectedNodes;
            if (selectedNodes.length > 0) {
              void extractSelectionToUITemplate(selectedNodes);
            }
            break;
          }
          case 'KeyM': {
            const selectedNodes = PPGraph.currentGraph.selection.selectedNodes;
            if (selectedNodes.length > 0) {
              void extractSelectionToMacro(selectedNodes);
            }
            break;
          }
        }
      } else if (e.altKey) {
        switch (e.code) {
          case 'KeyA':
            console.log('alt a');
            e.preventDefault();
            break;
        }
      } else if (e.key == '§') {
        if (this.isTypingInConsole) {
          ConsoleController.executeCommand(this.consoleBeingTyped);
          console.log('Executing console command: ' + this.consoleBeingTyped);
          this.consoleBeingTyped = '';
        } else {
          console.log('Starting typing into console');
        }
        this.isTypingInConsole = !this.isTypingInConsole;
      } else if (this.isTypingInConsole) {
        this.consoleBeingTyped += e.key;
      } else {
        const overlayState = this.getOverlayState();
        switch (e.code) {
          case 'KeyA': {
            const selection = PPGraph.currentGraph.selection;
            if (selection.selectedNodes.length > 0) {
              e.preventDefault();
              void selection.perform_action_alignNodes(ALIGNOPTIONS.ALIGN_AUTO);
            }
            break;
          }
          case 'Digit1':
            e.preventDefault();
            this.toggleLeftSideDrawer(
              VISIBILITY_ACTION.TOGGLE,
              LeftDrawerView.GRAPHS,
            );
            break;
          case 'Digit2':
            e.preventDefault();
            if (overlayState.dashboard.visible) {
              this.toggleDashboardInEditMode(VISIBILITY_ACTION.CLOSE);
            }
            this.toggleShowDashboard(VISIBILITY_ACTION.TOGGLE);
            break;
          case 'Digit3':
            e.preventDefault();
            this.selectRightDrawerView(RightDrawerView.GRAPH);
            break;
          case 'Digit4':
            e.preventDefault();
            this.selectRightDrawerView(RightDrawerView.INTERFACE);
            break;
          case 'Digit5':
            e.preventDefault();
            this.selectRightDrawerView(RightDrawerView.APP);
            break;
          case 'KeyM':
            e.preventDefault();
            {
              const goingMaximized = !overlayState.dashboard.maximized;
              this.updateOverlayState({
                dashboard: {
                  ...overlayState.dashboard,
                  visible: goingMaximized
                    ? true
                    : overlayState.dashboard.visible,
                  maximized: goingMaximized,
                },
              });
            }
            break;
          case 'KeyE':
            e.preventDefault();
            if (overlayState.dashboard.visible) {
              this.toggleDashboardInEditMode(VISIBILITY_ACTION.TOGGLE);
            }
            break;
          case 'KeyT':
            e.preventDefault();
            if (!e.repeat) this.toggleAppView(VISIBILITY_ACTION.OPEN);
            break;
        }
      }
    }
    if (e.key === 'Escape') {
      this.notifyListeners(ListenEvent.EscapeKeyUsed, e);
      this.setIsGraphSearchOpen(false);
      this.setIsNodeSearchVisible(false);
      this.setIsGraphContextMenuOpen(false);
      this.setIsNodeContextMenuOpen(false);
      this.setIsSocketContextMenuOpen(false);
      PPGraph.currentGraph.selection.deselectAllNodes();
      this.notifyListeners(ListenEvent.ToggleTooltipInspector, {
        event: e,
        open: false,
      });
    }
  };
  static onOpenFileBrowser: (fileHandler?: (data: any) => void) => void =
    () => {};

  // Spinner methods
  static showSpinner: (message: string) => void = () => {};
  static hideSpinner: (message?: string) => void = () => {};
}

class ConsoleController {
  static executeCommand(command: string): void {
    switch (command.toLowerCase()) {
      case 'clear': {
        void PPGraph.currentGraph.perform_action_ClearGraph();
        break;
      }
      case 'resetbgcolor': {
      }
    }
  }
}
