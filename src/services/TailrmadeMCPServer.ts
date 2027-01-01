import * as PIXI from 'pixi.js';
import {
  ACTIONS,
  ActionHandler,
  ActionSource,
  AddNodeActionArgs,
  ConnectSocketsActionArgs,
  PNPAction,
  SerializableAction,
  SerializableActionHandler,
  SetCommentActionArgs,
  SetSocketValueActionArgs,
  SetUISurfaceLayoutActionArgs,
  SetUpdateBehaviourActionArgs,
} from '../classes/Action';
import PPGraph from '../classes/GraphClass';
import PPNode from '../classes/NodeClass';
import PPSelection from '../classes/selection/SelectionClass';
import {
  Bounds,
  findFreeStart,
  pushDownUntilFree,
} from '../classes/selection/blockPlacement';
import {
  addNodesToGroup,
  createGroupData,
  groupNodes,
  removeNodesFromGroups,
  ungroupNodes,
  updateGroup,
} from '../classes/groups/groupActions';
import { GROUP_COLORS } from '../classes/groups/GroupClass';
import Socket from '../classes/SocketClass';
import { PNPStatus } from '../classes/ErrorClass';
import InterfaceController from '../InterfaceController';
import { getAllNodeTypes, getAINodesInDetail } from '../nodes/allNodes';
import {
  areNodesOnScreen,
  ensureVisible,
  zoomToFitNodes,
} from '../pixi/utils-pixi';
import { TRIGGER_TYPE_OPTIONS } from '../utils/constants';
import {
  dashboardLayoutInputName,
  surfaceElementLayoutSuffix,
  surfaceElementVisibleSuffix,
  surfaceJsonSocketName,
} from '../utils/constants_shared';
import {
  heightName,
  SOCKET_NAME_DASHBOARD_CONTENT,
  widthName,
} from '../utils/layoutableHelpers';
import {
  applySpecProperties,
  compileSurfaceSpec,
  ContainerSpecItem,
  decompileSurfaceTree,
  findLayoutItemId,
  getSpecItemKind,
  SPEC_PROPERTIES_BY_KIND,
} from '../nodes/layout/surfaceLayoutSpec';
import {
  getElementIdForNode,
  getElementSockets,
  getLinkedSourceNodeIds,
  isElementSocket,
  wouldCreateSurfaceEmbeddingLoop,
} from '../nodes/layout/surfaceSync';
import { getLayoutableElement } from '../utils/utils';
import { isLayoutableNode, SerializedGroup } from '../utils/interfaces';
import type { UISurfaceNode } from '../nodes/layout/uiSurface';
import { cloneAndTruncateContext } from './contextTruncation';
import { DeferredReactType } from '../nodes/datatypes/deferredHtmlType';
import {
  normalizeDimension,
  normalizeDimensionProps,
} from '../utils/cssDimensions';
import {
  AI_INSPECT_SOURCES,
  AIInspectSource,
  captureForAI,
  getDisplayedSurfaceNodeId,
} from './AIVisionService';
import {
  endFollowingRun,
  isFollowingAI,
  showAIWork,
  startFollowingRun,
} from './AIFollow';
import { getCachedUserPreferences } from '../components/userPreferencesStore';
import { TriggerType } from '../nodes/datatypes/triggerType';

export interface MCPToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface MCPToolResult {
  content: string;
  is_error?: boolean;
  /**
   * Data urls the caller must show the model alongside `content`. Only
   * inspect_ui sets this; see AIBackend for how they reach the conversation.
   */
  images?: string[];
}

/** Who a tool call acts for */
export interface ToolCaller {
  source: ActionSource;
  // skips the spinner and the edit effect, so a filmed replay stays clean
  quiet: boolean;
  // never moves the camera to show an edit
  keepCamera?: boolean;
}

const AI_CALLER: ToolCaller = { source: 'ai', quiet: false };

type MCPToolName =
  | 'inspect_graph'
  | 'inspect_nodes'
  | 'inspect_selected_nodes'
  | 'inspect_warnings_and_errors'
  | 'list_available_nodes'
  | 'describe_node'
  | 'add_node'
  | 'remove_node'
  | 'move_nodes'
  | 'inspect_history'
  | 'undo'
  | 'redo'
  | 'run_node'
  | 'connect_sockets'
  | 'disconnect_sockets'
  | 'set_socket_value'
  | 'set_node_comment'
  | 'set_update_behaviour'
  | 'add_trigger_input'
  | 'set_trigger_type'
  | 'set_node_name'
  | 'inspect_surface'
  | 'inspect_ui'
  | 'set_layout_value'
  | 'set_surface_layout'
  | 'set_default_surface'
  | 'finish_section'
  | 'group_nodes'
  | 'ungroup'
  | 'update_group'
  | 'add_to_group'
  | 'remove_from_group';

interface AddNodeInput {
  node_type: string;
  node_id: string;
  x?: number;
  y?: number;
}

interface RemoveNodeInput {
  node_id: string;
}

interface MoveNodesInput {
  nodes: { node_id: string; x: number; y: number }[];
}

interface GroupNodesInput {
  node_ids: string[];
  name: string;
  color?: string;
  group_id?: string;
}

interface UngroupInput {
  group_id: string;
}

interface UpdateGroupInput {
  group_id: string;
  name?: string;
  color?: string;
}

interface AddToGroupInput {
  group_id: string;
  node_ids: string[];
}

interface RemoveFromGroupInput {
  node_ids: string[];
}

interface RunNodeInput {
  node_id: string;
}

interface ConnectSocketsInput {
  from_node: string;
  from_socket: string;
  to_node: string;
  to_socket: string;
}

interface DisconnectSocketsInput {
  to_node: string;
  to_socket?: string;
  from_node?: string;
}

interface SetSocketValueInput {
  node_id: string;
  socket_name: string;
  value: unknown;
}

interface SetNodeCommentInput {
  node_id: string;
  comment: string;
}

interface AddTriggerInputInput {
  node_id: string;
  trigger_type?: string;
}

interface SetTriggerTypeInput {
  node_id: string;
  socket_name: string;
  trigger_type: string;
}

interface SetNodeNameInput {
  node_id: string;
  name: string;
}

interface SetUpdateBehaviourInput {
  node_id: string;
  load?: boolean;
  update?: boolean;
  interval?: boolean;
  interval_frequency?: number;
}

interface InspectNodesInput {
  node_ids: string[];
}

interface InspectWarningsAndErrorsInput {
  node_ids?: string[];
}

type SectionPlacement = 'right' | 'below';

interface FinishSectionInput {
  title: string;
  node_ids: string[];
  placement?: SectionPlacement;
  restructure?: boolean;
  color?: string;
}

interface SectionBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

type FinishSectionArgs = {
  Nodes: string[];
  Positions: PIXI.Point[];
  group?: SerializedGroup;
};

// Placing a section and framing it as a group is one undo step
const FINISH_SECTION_ACTION = 'FinishSectionAction';
SerializableActionHandler.getInstance().registerAction(
  FINISH_SECTION_ACTION,
  new SerializableAction(
    async (args: FinishSectionArgs) => {
      await ACTIONS.MoveNodes().action(args);
      if (args.group) {
        PPGraph.currentGraph.groupLayer.addGroup(args.group);
      }
    },
    async (args: FinishSectionArgs) => {
      if (args.group) {
        PPGraph.currentGraph.groupLayer.removeGroup(args.group.id);
      }
      await ACTIONS.MoveNodes().action(args);
    },
    'Finish section',
  ),
);

// each widget's node-preferred props (the same ones a sync-layer insert
// applies), which compileSurfaceSpec fills in and decompileSurfaceTree diffs
// against
const getWidgetPropsByNodeId = (
  nodeIds: Iterable<string>,
): Map<string, Record<string, unknown>> => {
  const result = new Map<string, Record<string, unknown>>();
  for (const nodeId of nodeIds) {
    const widgetNode = PPGraph.currentGraph.nodes[nodeId];
    if (widgetNode && isLayoutableNode(widgetNode)) {
      result.set(
        nodeId,
        widgetNode.getWidgetProps() as unknown as Record<string, unknown>,
      );
    }
  }
  return result;
};

const moveNodesBy = (nodes: PPNode[], dx: number, dy: number): void => {
  if (dx === 0 && dy === 0) {
    return;
  }
  nodes.forEach((node) => node.setPosition(node.x + dx, node.y + dy));
};

// Space between two sections laid out by finish_section, wider than the gap
// between layers inside one so the sections read as separate blocks.
const SECTION_GAP = 240;

// Minimum free space between a block the AI builds and the nodes already on
// the canvas. Leaves room for a group frame's header and padding.
const PLACEMENT_CLEARANCE = 80;

// Area that must be free at the viewport centre for a turn's first node to
// spawn there; otherwise the turn starts below the existing graph.
const NEW_BLOCK_FOOTPRINT = 600;

interface DescribeNodeInput {
  node_type: string;
}

interface InspectSurfaceInput {
  node_id: string;
}

interface InspectUIInput {
  source?: AIInspectSource;
}

interface SetLayoutValueInput {
  node_id: string;
  item: string;
  values: Record<string, unknown>;
}

interface SetSurfaceLayoutInput {
  node_id: string;
  layout: unknown;
}

interface SetDefaultSurfaceInput {
  node_id: string;
}

/**
 * A local MCP-style server for the browser graph runtime.
 *
 * The model talks to these tools one call at a time. Each call is executed
 * against the live graph and its result is returned to the agent before it
 * decides whether another action is needed.
 */
export class TailrmadeMCPServer {
  private static instance: TailrmadeMCPServer | undefined = undefined;

  static getInstance(): TailrmadeMCPServer {
    if (this.instance === undefined) {
      this.instance = new TailrmadeMCPServer();
    }
    return this.instance;
  }

  // Nodes created by add_node during the current agent turn. Scoped strictly
  // to this turn's own nodes so end-of-turn auto-alignment never moves a node
  // the user placed themselves.
  private turnCreatedNodeIds = new Set<string>();

  // set by callTool for the length of one call. Calls are expected one at a
  // time; an AI turn and a replay running at once would mix their sources
  private caller: ToolCaller = AI_CALLER;

  // Where the user was looking and what they had selected when they sent the
  // request. They may move on and select other nodes while the AI works, which
  // must change neither where it builds nor what it takes as selected.
  private turnViewLocation: PIXI.Point | null = null;
  private turnSelectedNodeIds: string[] | null = null;

  // The spot the turn's first add_node anchors to. Captured once (from
  // turnViewLocation) and reused for every subsequent add so deOverlap stacks
  // the turn's nodes into a consistent column
  private turnNodeAnchor: PIXI.Point | null = null;

  // Nodes finish_section already laid out this turn. They leave
  // turnCreatedNodeIds so the end-of-turn pass doesn't reshuffle them, but the
  // final zoom still frames them.
  private turnSectionNodeIds = new Set<string>();

  // Where the previous section landed, and the left edge and bottom of the
  // row it sits in, so the next section can go to its right or start a new
  // row below.
  private lastSectionBounds: SectionBounds | null = null;
  private sectionRowStartX = 0;
  private sectionRowBottom = 0;

  public beginAgentTurn(
    selectedNodeIds = PPGraph.currentGraph.selection.selectedNodes.map(
      (node) => node.id,
    ),
  ): void {
    this.turnViewLocation = PPGraph.currentGraph.getDefaultNewNodeLocation();
    this.turnSelectedNodeIds = selectedNodeIds;
    startFollowingRun(getCachedUserPreferences().aiFollow !== false);
    this.turnCreatedNodeIds.clear();
    this.turnNodeAnchor = null;
    this.turnSectionNodeIds.clear();
    this.lastSectionBounds = null;
  }

  public async finishAgentTurn(): Promise<void> {
    try {
      await this.layOutTurn();
    } finally {
      this.turnViewLocation = null;
      this.turnSelectedNodeIds = null;
      endFollowingRun();
    }
  }

  private async layOutTurn(): Promise<void> {
    const nodes = this.getExistingNodes(this.turnCreatedNodeIds);
    const sectionNodes = this.getExistingNodes(this.turnSectionNodeIds);
    this.turnCreatedNodeIds.clear();
    this.turnSectionNodeIds.clear();
    if (nodes.length >= 1 && this.lastSectionBounds) {
      // leftovers outside any section become one last block after them
      await this.layOutSection(nodes, 'right');
    } else if (nodes.length >= 2) {
      // A single node needs no pass: autoAlignNodes only lays out the nodes it
      // is given and re-anchors the result to their original top-left, so with
      // one node it's a geometric no-op (deOverlap at add time already placed
      // it). Skip the pointless move animation.
      const obstacles = this.getObstacleBounds(nodes);
      const start = findFreeStart(
        PPSelection.getNodesMinMax(nodes),
        obstacles,
        PLACEMENT_CLEARANCE,
        SECTION_GAP,
      );
      moveNodesBy(nodes, start.dx, start.dy);
      await PPGraph.currentGraph.selection.autoAlignNodes(nodes);
      this.keepClearOf(nodes, obstacles);
    }
    this.lastSectionBounds = null;
    const allNodes = sectionNodes.concat(nodes);
    if (allNodes.length >= 1) {
      await this.frame(allNodes);
    }
  }

  private getExistingNodes(nodeIds: Iterable<string>): PPNode[] {
    return Array.from(nodeIds)
      .map((id) => PPGraph.currentGraph.nodes[id])
      .filter((node): node is PPNode => node !== undefined);
  }

  // Bounds of every node a block must stay clear of: all nodes except the
  // block itself and this turn's not-yet-placed nodes, which move later.
  private getObstacleBounds(block: PPNode[]): Bounds[] {
    const excluded = new Set([
      ...block.map((node) => node.id),
      ...this.turnCreatedNodeIds,
    ]);
    return Object.values(PPGraph.currentGraph.nodes)
      .filter((node) => !excluded.has(node.id))
      .map((node) => PPSelection.getNodesMinMax([node]))
      .filter((bounds) => bounds.minX <= bounds.maxX);
  }

  // Last-resort check after a block is aligned: if it still touches another
  // node, push it down until it is clear.
  private keepClearOf(block: PPNode[], obstacles: Bounds[]): void {
    if (block.length === 0) {
      return;
    }
    const { dy } = pushDownUntilFree(
      PPSelection.getNodesMinMax(block),
      obstacles,
      PLACEMENT_CLEARANCE,
    );
    moveNodesBy(block, 0, dy);
  }

  // The turn's first node spawns where the user was looking when there is room
  // for a block there, otherwise below the existing graph, so new nodes never
  // fan out between the user's.
  private getFreeNodeAnchor(): PIXI.Point {
    const anchor =
      this.turnViewLocation ?? PPGraph.currentGraph.getDefaultNewNodeLocation();
    const { dx, dy } = findFreeStart(
      {
        minX: anchor.x,
        minY: anchor.y,
        maxX: anchor.x + NEW_BLOCK_FOOTPRINT,
        maxY: anchor.y + NEW_BLOCK_FOOTPRINT,
      },
      this.getObstacleBounds([]),
      PLACEMENT_CLEARANCE,
      SECTION_GAP,
    );
    return new PIXI.Point(anchor.x + dx, anchor.y + dy);
  }

  // Moves the block next to the previous section, auto-aligns it there and
  // records where it landed, as one undoable move. Post-pass nodes (macros)
  // are left to autoAlignNodes, which wraps them around their content
  // afterwards. A restructure starts right of the whole graph so its sections
  // never land on nodes still waiting to be sorted.
  private async layOutSection(
    nodes: PPNode[],
    placement: SectionPlacement,
    restructure = false,
    group?: SerializedGroup,
  ): Promise<SectionBounds> {
    // Moving a section also moves every member of a group it touches, so a
    // partial section cannot pull nodes out of an existing visual block.
    const movedNodes = PPSelection.getNodesWithGroupMembers(nodes);
    const movedContentNodes = movedNodes.filter(
      (node) => !node.isPostPassForAutoAlign(),
    );
    const placementNodes =
      movedContentNodes.length > 0 ? movedContentNodes : movedNodes;
    const previousPositions = movedNodes.map(
      (node) => new PIXI.Point(node.x, node.y),
    );
    const obstacles = this.getObstacleBounds(movedNodes);
    let previous = this.lastSectionBounds;
    if (!previous && restructure) {
      const graph = PPSelection.getNodesMinMax(
        Object.values(PPGraph.currentGraph.nodes),
      );
      previous = graph;
      this.sectionRowStartX = graph.maxX + SECTION_GAP;
      this.sectionRowBottom = graph.minY - SECTION_GAP;
    }
    if (previous && placementNodes.length > 0) {
      const { minX, minY } = PPSelection.getNodesMinMax(placementNodes);
      const targetX =
        placement === 'below'
          ? this.sectionRowStartX
          : previous.maxX + SECTION_GAP;
      const targetY =
        placement === 'below'
          ? this.sectionRowBottom + SECTION_GAP
          : previous.minY;
      moveNodesBy(movedNodes, targetX - minX, targetY - minY);
    } else if (placementNodes.length > 0) {
      // The turn's first section stays where its nodes spawned unless that
      // spot is taken, then it starts below the existing graph.
      const start = findFreeStart(
        PPSelection.getNodesMinMax(placementNodes),
        obstacles,
        PLACEMENT_CLEARANCE,
        SECTION_GAP,
      );
      moveNodesBy(movedNodes, start.dx, start.dy);
    }
    if (nodes.length >= 2) {
      await PPGraph.currentGraph.selection.autoAlignNodes(nodes);
    }
    // aligning can grow the block into a neighbour, e.g. a section placed to
    // the right of the previous one running into the user's nodes
    this.keepClearOf(movedNodes, obstacles);
    const nodeIds = movedNodes.map((node) => node.id);
    await PNPAction(
      FINISH_SECTION_ACTION,
      {
        Nodes: nodeIds,
        Positions: movedNodes.map((node) => new PIXI.Point(node.x, node.y)),
        group,
      },
      { Nodes: nodeIds, Positions: previousPositions, group },
      undefined,
      this.caller.source,
    );

    const bounds = PPSelection.getNodesMinMax(placementNodes);
    if (!this.lastSectionBounds || placement === 'below') {
      this.sectionRowStartX = bounds.minX;
      this.sectionRowBottom = bounds.maxY;
    } else {
      this.sectionRowBottom = Math.max(this.sectionRowBottom, bounds.maxY);
    }
    this.lastSectionBounds = bounds;
    // the next section's nodes spawn where that section will most likely go
    this.turnNodeAnchor = new PIXI.Point(
      bounds.maxX + SECTION_GAP,
      bounds.minY,
    );
    return bounds;
  }

  listTools(): MCPToolDefinition[] {
    const { highestNumber, nextId } = this.getAINodeIdSequence();
    return [
      {
        name: 'inspect_history',
        description:
          'Inspect the shared editor undo/redo history, including action names, human or AI source, and which actions are applied. Inspect before undoing or redoing to identify the affected action.',
        input_schema: { type: 'object', properties: {} },
      },
      {
        name: 'undo',
        description:
          'Undo the most recent applied editor history entry. This is one history step, not an entire AI request, and may undo a human edit. Returns the affected action and updated history. Node execution and external side effects are not reversible through editor history.',
        input_schema: { type: 'object', properties: {} },
      },
      {
        name: 'redo',
        description:
          'Redo the next undone editor history entry. New edits clear the redo history. Returns the affected action and updated history.',
        input_schema: { type: 'object', properties: {} },
      },
      {
        name: 'run_node',
        description:
          'Run a node by exact ID with its current inputs, then update downstream nodes according to their update settings, like the editor Run action. Returns the requested node with output values and status after execution. May trigger external side effects such as HTTP requests; execution is not undoable. Use inspect_warnings_and_errors to check downstream errors.',
        input_schema: {
          type: 'object',
          properties: { node_id: { type: 'string' } },
          required: ['node_id'],
        },
      },
      {
        name: 'inspect_graph',
        description:
          'Summarize the current graph, including node IDs, names, positions, and socket names.',
        input_schema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'inspect_nodes',
        description:
          'Inspect nodes by ID, including socket values and types, links, comments, warnings, and errors.',
        input_schema: {
          type: 'object',
          properties: {
            node_ids: {
              type: 'array',
              description: 'The IDs of the nodes to inspect, up to 30 nodes.',
              items: {
                type: 'string',
              },
              maxItems: 30,
            },
          },
          required: ['node_ids'],
        },
      },
      {
        name: 'inspect_selected_nodes',
        description:
          'Inspect the nodes the user had selected when they sent the request and the links between them, with large socket data truncated.',
        input_schema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'inspect_warnings_and_errors',
        description:
          'List node and socket warnings and errors in the whole graph, or only on the given nodes.',
        input_schema: {
          type: 'object',
          properties: {
            node_ids: {
              type: 'array',
              description:
                'Only report issues on these nodes, e.g. the section just built. Omit to check the whole graph.',
              items: {
                type: 'string',
              },
            },
          },
        },
      },
      {
        name: 'list_available_nodes',
        description:
          'Get detailed node metadata in bulk, optionally filtered by name. For one node type, use describe_node.',
        input_schema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Case-insensitive search text for node names.',
            },
            limit: {
              type: 'number',
              description: 'Maximum number of node descriptions to return.',
            },
          },
        },
      },
      {
        name: 'describe_node',
        description:
          "Get one node type's description, full docs, and socket types and defaults.",
        input_schema: {
          type: 'object',
          properties: {
            node_type: {
              type: 'string',
              description: 'Node key or display name (case-insensitive).',
            },
          },
          required: ['node_type'],
        },
      },
      {
        name: 'add_node',
        description: `Add one automatically placed node with a caller-chosen ID. The highest existing ai-node number in the app is ${highestNumber}; the next safe ID is ${nextId}. For multiple new nodes in this response, start with ${nextId} and increment the number for each node. Calls in one response run in order, so add the node first, then use the same node_id immediately in set_node_name, set_node_comment, set_socket_value, and connect_sockets calls without waiting for a tool result.`,
        input_schema: {
          type: 'object',
          properties: {
            node_type: {
              type: 'string',
              description: 'Node key or display name (case-insensitive).',
            },
            node_id: {
              type: 'string',
              description:
                'Unique ID chosen by the caller in the format ai-node-UNIQUENUMBER, for example ai-node-1.',
            },
            x: {
              type: 'number',
              description:
                'Canvas x of the top-left corner. Give x and y only to place the node exactly; it is then left out of automatic layout. Omit both to have it placed and aligned for you (preferred).',
            },
            y: {
              type: 'number',
              description: 'Canvas y of the top-left corner. See x.',
            },
          },
          required: ['node_type', 'node_id'],
        },
      },
      {
        name: 'move_nodes',
        description:
          'Move nodes to exact canvas positions (top-left corner), as one undoable step. Prefer finish_section to arrange what you build; use this for precise adjustments.',
        input_schema: {
          type: 'object',
          properties: {
            nodes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  node_id: { type: 'string' },
                  x: { type: 'number' },
                  y: { type: 'number' },
                },
                required: ['node_id', 'x', 'y'],
              },
            },
          },
          required: ['nodes'],
        },
      },
      {
        name: 'remove_node',
        description:
          'Delete one node by its exact ID and remove all its connections. Undo restores the node and its connections. Use inspect_graph or inspect_selected_nodes to find the ID. To only take a widget off a surface or unlink nodes while keeping them, use disconnect_sockets.',
        input_schema: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
          },
          required: ['node_id'],
        },
      },
      {
        name: 'connect_sockets',
        description: 'Connect an output socket to an input socket.',
        input_schema: {
          type: 'object',
          properties: {
            from_node: { type: 'string' },
            from_socket: { type: 'string' },
            to_node: { type: 'string' },
            to_socket: { type: 'string' },
          },
          required: ['from_node', 'from_socket', 'to_node', 'to_socket'],
        },
      },
      {
        name: 'disconnect_sockets',
        description:
          'Remove a link. Give to_socket to unlink one named input, or from_node to unlink everything one node feeds into another - which is how a widget is taken off a UI page (its element socket and the "<name> visible"/"<name> layout" companions go with it, and it leaves that surface\'s layout). The widget node itself stays in the graph, so connect it to another surface to move it there. Errors when no such link exists rather than reporting success.',
        input_schema: {
          type: 'object',
          properties: {
            to_node: {
              type: 'string',
              description: 'the node the link points at, e.g. the UI page',
            },
            to_socket: {
              type: 'string',
              description:
                'the input or trigger socket holding the link. Omit for a widget on a surface - element socket names are generated, so identify it with from_node instead.',
            },
            from_node: {
              type: 'string',
              description:
                'the node the link comes from. On its own it removes every link from that node into to_node; alongside to_socket it is checked against the link actually there.',
            },
          },
          required: ['to_node'],
        },
      },
      {
        name: 'set_socket_value',
        description: 'Set an editable input socket value.',
        input_schema: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
            socket_name: {
              type: 'string',
            },
            value: {},
          },
          required: ['node_id', 'socket_name', 'value'],
        },
      },
      {
        name: 'set_node_comment',
        description: 'Set a short explanatory comment on a node.',
        input_schema: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
            comment: { type: 'string' },
          },
          required: ['node_id', 'comment'],
        },
      },
      {
        name: 'set_update_behaviour',
        description: 'Change when a node runs.',
        input_schema: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
            load: {
              type: 'boolean',
              description: 'Run this node when the graph loads.',
            },
            update: {
              type: 'boolean',
              description: 'Run this node when an upstream input changes.',
            },
            interval: {
              type: 'boolean',
              description: 'Run this node repeatedly on an interval.',
            },
            interval_frequency: {
              type: 'number',
              description: 'Interval frequency in milliseconds.',
            },
          },
          required: ['node_id'],
        },
      },
      {
        name: 'add_trigger_input',
        description:
          'Add a Trigger input and return its socket name. A fired trigger runs the node regardless of its update behaviour.',
        input_schema: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
            trigger_type: {
              type: 'string',
              enum: TRIGGER_TYPE_OPTIONS.map((option) => option.text),
              description:
                'Fire when the value increases (positiveFlank, default), decreases (negativeFlank), changes (change), or arrives (always).',
            },
          },
          required: ['node_id'],
        },
      },
      {
        name: 'set_trigger_type',
        description:
          'Change when an existing trigger socket fires. See add_trigger_input for trigger types.',
        input_schema: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
            socket_name: {
              type: 'string',
              description: 'Name of the trigger socket, e.g. "Execute".',
            },
            trigger_type: {
              type: 'string',
              enum: TRIGGER_TYPE_OPTIONS.map((option) => option.text),
            },
          },
          required: ['node_id', 'socket_name', 'trigger_type'],
        },
      },
      {
        name: 'set_node_name',
        description: 'Rename a node.',
        input_schema: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
            name: { type: 'string' },
          },
          required: ['node_id', 'name'],
        },
      },
      {
        name: 'inspect_surface',
        description:
          "Inspect a UI page's simplified layout, widgets, route, and default status.",
        input_schema: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
          },
          required: ['node_id'],
        },
      },
      {
        name: 'inspect_ui',
        description:
          'Look at the app as it is actually rendered right now. Returns a screenshot paired with the structure behind it, so you can cross-reference what is drawn against what should exist: overflowing or clipped labels, widgets that landed in the wrong container, and empty states that the layout JSON alone cannot reveal. Use it to check your own work after changing a UI, and whenever the user describes something visual. Sources: "dashboard" (default) is the live user interface; "graph" is the node canvas and its wiring; "selection" is the nodes the user had selected when they sent the request. The user\'s screen outside the app is never captured.',
        input_schema: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              enum: [...AI_INSPECT_SOURCES],
              description: 'Defaults to "dashboard".',
            },
          },
        },
      },
      {
        name: 'set_layout_value',
        description: `Change individual layout properties of ONE item on a UI page, leaving the rest of the layout untouched. Prefer this over set_surface_layout for any focused change - resizing a widget, changing a container's direction or padding, restyling a text block - because it cannot disturb anything it does not name. Address the item by the "id" that inspect_surface reports for it (a widget can also be addressed by its source node id). Valid properties per item kind - container: ${SPEC_PROPERTIES_BY_KIND.container.join(', ')}; text: ${SPEC_PROPERTIES_BY_KIND.text.join(', ')}; widget: ${SPEC_PROPERTIES_BY_KIND.widget.join(', ')}. Sizes are css strings ("240px", "100%", "auto"), never bare numbers.`,
        input_schema: {
          type: 'object',
          properties: {
            node_id: {
              type: 'string',
              description: 'the UI page node',
            },
            item: {
              type: 'string',
              description:
                'the layout item id from inspect_surface, "ROOT" for the root container, or a widget\'s source node id',
            },
            values: {
              type: 'object',
              description:
                'the properties to change, e.g. {"height": "240px"}. Everything else keeps its current value.',
            },
          },
          required: ['node_id', 'item', 'values'],
        },
      },
      {
        name: 'set_surface_layout',
        description:
          'Replace a UI page\'s ENTIRE layout from a simplified declarative spec, for building or restructuring a surface. Omitted properties reset to defaults, so to change one property of one item use set_layout_value instead - it cannot disturb the rest of the layout. Item ids from inspect_surface are preserved when sent back. Referenced unconnected widgets are connected automatically. width and height are css strings - "240px", "100%" or "auto" - never bare numbers.',
        input_schema: {
          type: 'object',
          properties: {
            node_id: { type: 'string' },
            layout: {
              type: 'object',
              description:
                'The simplified surface layout spec. Root must be a container.',
            },
          },
          required: ['node_id', 'layout'],
        },
      },
      {
        name: 'set_default_surface',
        description:
          'Set the UI page shown on app load and initially in the editor.',
        input_schema: {
          type: 'object',
          properties: {
            node_id: {
              type: 'string',
            },
          },
          required: ['node_id'],
        },
      },
      {
        name: 'finish_section',
        description:
          'Mark nodes as one finished logical section of the app (e.g. "Fetch weather data", "City and date filter UI"): auto-aligns them as a block, places that block to the right of the previous section (or in a new row below), frames it as a group named after the title, and shows it to the user. Nodes already in a group are not regrouped. Only nodes added during this request and not already in a section are moved, unless restructure is set. Nodes added afterwards spawn next to the finished section.',
        input_schema: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description:
                'Short name of the section, shown to the user, as plain text (write & rather than &amp;).',
            },
            node_ids: {
              type: 'array',
              description: 'The nodes that make up this section.',
              items: {
                type: 'string',
              },
            },
            placement: {
              type: 'string',
              enum: ['right', 'below'],
              description:
                '"right" (default) continues the current row of sections; "below" starts a new row, e.g. for UI sections under the data sections.',
            },
            restructure: {
              type: 'boolean',
              description:
                'Also move nodes that existed before this request. Only when the user asked to structure or tidy their app.',
            },
            color: {
              type: 'string',
              description:
                'Optional hex colour of the group, e.g. one colour for all UI sections. Defaults cycle like group_nodes.',
            },
          },
          required: ['title', 'node_ids'],
        },
      },
      {
        name: 'group_nodes',
        description:
          'Draw a named, coloured frame around nodes that belong together, so people exploring the app can see its logical parts (e.g. "Fetch weather data", "Results UI"). The group moves as a unit. A node can be in only one group; ungroup first to regroup. Groups do not change behaviour.',
        input_schema: {
          type: 'object',
          properties: {
            node_ids: { type: 'array', items: { type: 'string' } },
            name: {
              type: 'string',
              description:
                'Short title shown in the group header, as plain text (write & rather than &amp;).',
            },
            color: {
              type: 'string',
              description: `Optional hex colour. Defaults cycle through ${GROUP_COLORS.join(', ')}.`,
            },
            group_id: {
              type: 'string',
              description:
                'Optional unique ID for the new group. Omit to get a generated one back.',
            },
          },
          required: ['node_ids', 'name'],
        },
      },
      {
        name: 'ungroup',
        description:
          'Remove a group frame. Its nodes stay where they are, unchanged.',
        input_schema: {
          type: 'object',
          properties: { group_id: { type: 'string' } },
          required: ['group_id'],
        },
      },
      {
        name: 'update_group',
        description: 'Rename a group or change its colour (hex).',
        input_schema: {
          type: 'object',
          properties: {
            group_id: { type: 'string' },
            name: { type: 'string' },
            color: { type: 'string' },
          },
          required: ['group_id'],
        },
      },
      {
        name: 'add_to_group',
        description:
          'Add nodes to an existing group. Nodes in another group must be removed from it first. Nodes are not moved; the frame grows to include them.',
        input_schema: {
          type: 'object',
          properties: {
            group_id: { type: 'string' },
            node_ids: { type: 'array', items: { type: 'string' } },
          },
          required: ['group_id', 'node_ids'],
        },
      },
      {
        name: 'remove_from_group',
        description:
          'Take nodes out of whatever group they are in, keeping the rest of the group. A group left empty is removed. Nodes are not moved.',
        input_schema: {
          type: 'object',
          properties: {
            node_ids: { type: 'array', items: { type: 'string' } },
          },
          required: ['node_ids'],
        },
      },
    ];
  }

  private getAINodeIdSequence(): {
    highestNumber: string;
    nextId: string;
  } {
    let highestNumber = 0n;
    for (const nodeId of Object.keys(PPGraph.currentGraph.nodes)) {
      const match = /^ai-node-(\d+)$/.exec(nodeId);
      if (!match) continue;
      const number = BigInt(match[1]);
      if (number > highestNumber) highestNumber = number;
    }
    return {
      highestNumber: highestNumber.toString(),
      nextId: `ai-node-${highestNumber + 1n}`,
    };
  }

  async callTool(
    name: string,
    input: Record<string, unknown>,
    caller: ToolCaller = AI_CALLER,
  ): Promise<MCPToolResult> {
    this.caller = caller;
    try {
      return await this.runTool(name, input);
    } finally {
      this.caller = AI_CALLER;
    }
  }

  private async runTool(
    name: string,
    input: Record<string, unknown>,
  ): Promise<MCPToolResult> {
    try {
      const toolName = name as MCPToolName;
      switch (toolName) {
        case 'inspect_history':
          return {
            content: JSON.stringify(ActionHandler.getHistorySnapshot()),
          };
        case 'undo':
        case 'redo':
          return await this.changeHistory(toolName);
        case 'run_node':
          return await this.runNode(input as unknown as RunNodeInput);
        case 'inspect_graph':
          return this.inspectGraph();
        case 'inspect_nodes':
          return this.inspectNodes(input as unknown as InspectNodesInput);
        case 'inspect_selected_nodes':
          return this.inspectSelectedNodes();
        case 'inspect_warnings_and_errors':
          return this.inspectWarningsAndErrors(
            input as unknown as InspectWarningsAndErrorsInput,
          );
        case 'list_available_nodes':
          return await this.listAvailableNodes(input);
        case 'describe_node':
          return this.describeNode(input as unknown as DescribeNodeInput);
        case 'add_node':
          return await this.addNode(input as unknown as AddNodeInput);
        case 'remove_node':
          return await this.removeNode(input as unknown as RemoveNodeInput);
        case 'move_nodes':
          return await this.moveNodes(input as unknown as MoveNodesInput);
        case 'connect_sockets':
          return await this.connectSockets(
            input as unknown as ConnectSocketsInput,
          );
        case 'disconnect_sockets':
          return await this.disconnectSockets(
            input as unknown as DisconnectSocketsInput,
          );
        case 'set_socket_value':
          return await this.setSocketValue(
            input as unknown as SetSocketValueInput,
          );
        case 'set_node_comment':
          return await this.setNodeComment(
            input as unknown as SetNodeCommentInput,
          );
        case 'set_update_behaviour':
          return await this.setUpdateBehaviour(
            input as unknown as SetUpdateBehaviourInput,
          );
        case 'add_trigger_input':
          return this.addTriggerInput(input as unknown as AddTriggerInputInput);
        case 'set_trigger_type':
          return this.setTriggerType(input as unknown as SetTriggerTypeInput);
        case 'set_node_name':
          return this.setNodeName(input as unknown as SetNodeNameInput);
        case 'inspect_surface':
          return this.inspectSurface(input as unknown as InspectSurfaceInput);
        case 'inspect_ui':
          return await this.inspectUI(input as unknown as InspectUIInput);
        case 'set_layout_value':
          return await this.setLayoutValue(
            input as unknown as SetLayoutValueInput,
          );
        case 'set_surface_layout':
          return await this.setSurfaceLayout(
            input as unknown as SetSurfaceLayoutInput,
          );
        case 'set_default_surface':
          return this.setDefaultSurface(
            input as unknown as SetDefaultSurfaceInput,
          );
        case 'finish_section':
          return await this.finishSection(
            input as unknown as FinishSectionInput,
          );
        case 'group_nodes':
          return await this.groupNodes(input as unknown as GroupNodesInput);
        case 'ungroup':
          return await this.ungroup(input as unknown as UngroupInput);
        case 'update_group':
          return await this.updateGroup(input as unknown as UpdateGroupInput);
        case 'add_to_group':
          return await this.addToGroup(input as unknown as AddToGroupInput);
        case 'remove_from_group':
          return await this.removeFromGroup(
            input as unknown as RemoveFromGroupInput,
          );
        default:
          return {
            content: `Unknown MCP tool: ${name}`,
            is_error: true,
          };
      }
    } catch (error) {
      return {
        content:
          error instanceof Error
            ? error.message
            : 'Unknown MCP tool execution error',
        is_error: true,
      };
    }
  }

  private inspectGraph(): MCPToolResult {
    const graph = PPGraph.currentGraph;
    const nodes = Object.values(graph.nodes).map((node) => ({
      id: node.id,
      name: node.getName(),
      // set when the user or AI renamed the node (see set_node_name)
      custom_name: node.nodeName === node.getName() ? undefined : node.nodeName,
      x: Math.round(node.x),
      y: Math.round(node.y),
      comment: node.comment || undefined,
      update_behaviour: this.updateBehaviourToSerializable(node),
      inputs: node.inputSocketArray.map((socket) => socket.name),
      triggers: node.nodeTriggerSocketArray.map((socket) => socket.name),
      outputs: node.outputSocketArray.map((socket) => socket.name),
    }));

    const groups = graph.groupLayer.groups.map((group) => ({
      id: group.id,
      name: group.name,
      color: group.color,
      node_ids: group.nodeIds,
    }));

    return {
      content: JSON.stringify({
        node_count: nodes.length,
        nodes,
        groups,
      }),
    };
  }

  private getMissingNodesError(nodeIds: string[]): MCPToolResult | undefined {
    const missingNodeIds = nodeIds.filter(
      (nodeId) => !PPGraph.currentGraph.nodes[nodeId],
    );
    if (missingNodeIds.length > 0) {
      return {
        content: `Nodes not found: ${missingNodeIds.join(', ')}`,
        is_error: true,
      };
    }
  }

  private async groupNodes(input: GroupNodesInput): Promise<MCPToolResult> {
    const nodeIds = Array.from(new Set(input.node_ids));
    const missingNodesError = this.getMissingNodesError(nodeIds);
    if (missingNodesError) {
      return missingNodesError;
    }
    const name = String(input.name ?? '').trim();
    if (!name) {
      return { content: 'name must not be empty', is_error: true };
    }
    if (
      input.group_id !== undefined &&
      PPGraph.currentGraph.groupLayer.getGroup(input.group_id)
    ) {
      return {
        content: `Group ID already exists: ${input.group_id}`,
        is_error: true,
      };
    }
    const groupId = await groupNodes(
      this.getExistingNodes(nodeIds),
      { name, color: input.color, id: input.group_id },
      this.caller.source,
    );
    return {
      content: JSON.stringify({ status: 'grouped', group_id: groupId }),
    };
  }

  private async ungroup(input: UngroupInput): Promise<MCPToolResult> {
    const group = PPGraph.currentGraph.groupLayer.getGroup(input.group_id);
    if (!group) {
      return { content: `Group not found: ${input.group_id}`, is_error: true };
    }
    await ungroupNodes(group.getMembers(), this.caller.source);
    return {
      content: JSON.stringify({
        status: 'ungrouped',
        group_id: input.group_id,
      }),
    };
  }

  private async updateGroup(input: UpdateGroupInput): Promise<MCPToolResult> {
    if (!PPGraph.currentGraph.groupLayer.getGroup(input.group_id)) {
      return { content: `Group not found: ${input.group_id}`, is_error: true };
    }
    const name = input.name?.trim();
    if (name === '') {
      return { content: 'name must not be empty', is_error: true };
    }
    await updateGroup(
      input.group_id,
      { name, color: input.color },
      this.caller.source,
    );
    return {
      content: JSON.stringify({
        status: 'group_updated',
        group_id: input.group_id,
      }),
    };
  }

  private async addToGroup(input: AddToGroupInput): Promise<MCPToolResult> {
    const group = PPGraph.currentGraph.groupLayer.getGroup(input.group_id);
    if (!group) {
      return { content: `Group not found: ${input.group_id}`, is_error: true };
    }
    const nodeIds = Array.from(new Set(input.node_ids)).filter(
      (nodeId) => !group.nodeIds.includes(nodeId),
    );
    const missingNodesError = this.getMissingNodesError(nodeIds);
    if (missingNodesError) {
      return missingNodesError;
    }
    await addNodesToGroup(
      group.id,
      this.getExistingNodes(nodeIds),
      this.caller.source,
    );
    return {
      content: JSON.stringify({
        status: 'added_to_group',
        group_id: group.id,
        node_ids: group.nodeIds,
      }),
    };
  }

  private async removeFromGroup(
    input: RemoveFromGroupInput,
  ): Promise<MCPToolResult> {
    const nodeIds = Array.from(new Set(input.node_ids));
    const missingNodesError = this.getMissingNodesError(nodeIds);
    if (missingNodesError) {
      return missingNodesError;
    }
    await removeNodesFromGroups(
      this.getExistingNodes(nodeIds),
      this.caller.source,
    );
    return {
      content: JSON.stringify({
        status: 'removed_from_group',
        node_ids: nodeIds,
      }),
    };
  }

  // what the user had selected when they sent the request
  private getTurnSelection(): PPNode[] {
    return this.turnSelectedNodeIds
      ? this.getExistingNodes(this.turnSelectedNodeIds)
      : PPGraph.currentGraph.selection.selectedNodes;
  }

  private inspectSelectedNodes(nodes = this.getTurnSelection()): MCPToolResult {
    const selection = PPGraph.currentGraph.serializeNodes(nodes, true);
    const truncatedSelection = cloneAndTruncateContext(selection);
    return {
      content: JSON.stringify(truncatedSelection),
    };
  }

  private inspectNodes(input: InspectNodesInput): MCPToolResult {
    if (!Array.isArray(input.node_ids) || input.node_ids.length === 0) {
      return {
        content: 'inspect_nodes requires at least one node_id',
        is_error: true,
      };
    }

    const nodeIds = Array.from(new Set(input.node_ids)).slice(0, 30);
    const nodes = nodeIds
      .map((nodeId) => PPGraph.currentGraph.nodes[nodeId])
      .filter((node): node is PPNode => Boolean(node))
      .map((node) => this.nodeToSerializable(node));
    const missingNodeIds = nodeIds.filter(
      (nodeId) => !PPGraph.currentGraph.nodes[nodeId],
    );

    return {
      content: JSON.stringify({
        requested_node_count: nodeIds.length,
        node_count: nodes.length,
        missing_node_ids: missingNodeIds,
        nodes,
      }),
    };
  }

  private nodeToSerializable(node: PPNode) {
    return {
      id: node.id,
      name: node.getName(),
      // set when the user or AI renamed the node (see set_node_name)
      custom_name: node.nodeName === node.getName() ? undefined : node.nodeName,
      type: node.type,
      x: Math.round(node.x),
      y: Math.round(node.y),
      width: Math.round(node.nodeWidth),
      height: Math.round(node.nodeHeight),
      comment: node.comment || undefined,
      update_behaviour: this.updateBehaviourToSerializable(node),
      status: {
        node: this.statusToSerializable(node.status.node),
        socket_summary: this.statusToSerializable(node.getSocketStatus()),
        custom: node.status.custom.map((status) =>
          this.statusToSerializable(status),
        ),
      },
      sockets: node.getAllSockets().map((socket) => ({
        name: socket.name,
        socket_type: socket.socketType,
        data_type: socket.dataType.getName(),
        visible: socket.visible,
        has_link: socket.hasLink(),
        status: this.statusToSerializable(socket.status),
        links: socket.links.map((link) => ({
          from_node: link.getSource().getNode().id,
          from_socket: link.getSource().name,
          to_node: link.getTarget().getNode().id,
          to_socket: link.getTarget().name,
        })),
        data: cloneAndTruncateContext(this.getSocketPreparedData(socket)),
      })),
    };
  }

  private updateBehaviourToSerializable(node: PPNode) {
    return {
      load: node.updateBehaviour.load,
      update: node.updateBehaviour.update,
      interval: node.updateBehaviour.interval,
      interval_frequency: node.updateBehaviour.intervalFrequency,
    };
  }

  private getSocketPreparedData(socket: Socket): unknown {
    try {
      return socket.dataType.prepareDataForSaving(socket.data);
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : String(error),
        raw_data: cloneAndTruncateContext(socket.data),
      };
    }
  }

  private inspectWarningsAndErrors(
    input: InspectWarningsAndErrorsInput = {},
  ): MCPToolResult {
    const nodeIds = Array.isArray(input.node_ids) ? input.node_ids : undefined;
    const nodes = nodeIds
      ? this.getExistingNodes(new Set(nodeIds))
      : Object.values(PPGraph.currentGraph.nodes);
    const issues = nodes.flatMap((node) => {
      const nodeIssues = [
        this.statusToIssue(node, 'node', node.status.node),
        this.statusToIssue(node, 'socket_summary', node.getSocketStatus()),
        ...node.status.custom.map((status) =>
          this.statusToIssue(node, 'custom', status),
        ),
      ].filter(Boolean);

      const socketIssues = node
        .getAllSockets()
        .map((socket) =>
          this.statusToIssue(node, 'socket', socket.status, socket.name),
        );

      return nodeIssues.concat(socketIssues).filter(Boolean);
    });

    return {
      content: JSON.stringify({
        has_issues: issues.length > 0,
        issue_count: issues.length,
        issues,
        missing_node_ids: nodeIds?.filter(
          (nodeId) => !PPGraph.currentGraph.nodes[nodeId],
        ),
      }),
    };
  }

  private async finishSection(
    input: FinishSectionInput,
  ): Promise<MCPToolResult> {
    if (typeof input.title !== 'string' || input.title.trim() === '') {
      throw new Error('finish_section requires a title');
    }
    if (!Array.isArray(input.node_ids) || input.node_ids.length === 0) {
      throw new Error('finish_section requires at least one node_id');
    }
    if (
      input.placement !== undefined &&
      input.placement !== 'right' &&
      input.placement !== 'below'
    ) {
      throw new Error('placement must be "right" or "below"');
    }

    const nodeIds = Array.from(new Set(input.node_ids));
    const missingNodeIds = nodeIds.filter(
      (nodeId) => !PPGraph.currentGraph.nodes[nodeId],
    );
    // Only this turn's not-yet-placed nodes may move, never an earlier
    // section's, and the user's own only on a restructure.
    const canMove = (nodeId: string) =>
      input.restructure === true
        ? !this.turnSectionNodeIds.has(nodeId)
        : this.turnCreatedNodeIds.has(nodeId);
    const skippedNodeIds = nodeIds.filter(
      (nodeId) => PPGraph.currentGraph.nodes[nodeId] && !canMove(nodeId),
    );
    const sectionNodeIds = nodeIds.filter(
      (nodeId) => PPGraph.currentGraph.nodes[nodeId] && canMove(nodeId),
    );
    const nodes = this.getExistingNodes(sectionNodeIds);
    if (nodes.length === 0) {
      return {
        content: JSON.stringify({
          error:
            'None of these nodes can be placed: finish_section only moves nodes not already in a section, and nodes from before this request only with restructure.',
          skipped_node_ids: skippedNodeIds,
          missing_node_ids: missingNodeIds,
        }),
        is_error: true,
      };
    }

    nodes.forEach((node) => {
      this.turnCreatedNodeIds.delete(node.id);
      this.turnSectionNodeIds.add(node.id);
    });
    // never break up an existing group, e.g. one the user made
    const isAlreadyGrouped = nodes.some((node) =>
      PPGraph.currentGraph.groupLayer.getGroupOfNode(node.id),
    );
    const group = isAlreadyGrouped
      ? undefined
      : createGroupData(nodes, {
          name: input.title.trim(),
          color: input.color,
        });
    await this.layOutSection(
      nodes,
      input.placement ?? 'right',
      input.restructure === true,
      group,
    );
    await this.frame(nodes);

    return {
      content: JSON.stringify({
        title: input.title,
        group_id: group?.id,
        not_grouped_reason: isAlreadyGrouped
          ? 'Some of these nodes are already in a group. Use add_to_group for the others, or remove_from_group and group_nodes to change it.'
          : undefined,
        placed_node_ids: nodes.map((node) => node.id),
        skipped_node_ids: skippedNodeIds,
        missing_node_ids: missingNodeIds,
        nodes_not_in_a_section: Array.from(this.turnCreatedNodeIds),
      }),
    };
  }

  private statusToIssue(
    node: PPNode,
    source: 'node' | 'socket_summary' | 'custom' | 'socket',
    status: PNPStatus,
    socket_name?: string,
  ) {
    if (!status.isProblem()) {
      return undefined;
    }

    return {
      node_id: node.id,
      node_name: node.getName(),
      source,
      socket_name,
      severity: status.getSeverityName(),
      status_name: status.getName(),
      message: status.message || '',
    };
  }

  private statusToSerializable(status: PNPStatus) {
    return {
      severity: status.getSeverityName(),
      status_name: status.getName(),
      description: status.getDescription(),
      message: status.message || '',
    };
  }

  private async listAvailableNodes(
    input: Record<string, unknown>,
  ): Promise<MCPToolResult> {
    const query =
      typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
    const limit =
      typeof input.limit === 'number' && input.limit > 0
        ? Math.min(Math.floor(input.limit), 80)
        : 40;
    const nodes = await getAINodesInDetail();
    const filteredNodes = query
      ? nodes.filter((node) =>
          JSON.stringify(node).toLowerCase().includes(query),
        )
      : nodes;

    return {
      content: JSON.stringify(filteredNodes.slice(0, limit)),
    };
  }

  // Resolve a caller-supplied node type to its canonical registry key. Accepts
  // either the key itself (e.g. "httpnode") or the display name (e.g. "HTTP"),
  // both case-insensitive - list_available_nodes exposes both and the AI often
  // reaches for the name. Returns undefined if neither matches; removed nodes
  // never match.
  private resolveNodeTypeKey(nodeType: string): string | undefined {
    const requested = nodeType.toLowerCase();
    const allTypes = Object.fromEntries(
      Object.entries(getAllNodeTypes()).filter(([, type]) => !type.deprecated),
    );
    if (allTypes[requested] !== undefined) {
      return requested;
    }
    return Object.keys(allTypes).find(
      (candidate) => allTypes[candidate].name.toLowerCase() === requested,
    );
  }

  private describeNode(input: DescribeNodeInput): MCPToolResult {
    if (!input.node_type) {
      return {
        content: 'describe_node requires node_type',
        is_error: true,
      };
    }

    const key = this.resolveNodeTypeKey(input.node_type);
    const entry = key ? getAllNodeTypes()[key] : undefined;
    if (!entry || !key) {
      return {
        content: `Unknown node type: ${input.node_type}. Use list_available_nodes to find the exact node type (pass its "key", e.g. "httpnode", or its display "name", e.g. "HTTP").`,
        is_error: true,
      };
    }

    const node: PPNode = new entry.constructor(key);
    // A template node built via `new entry.constructor(...)` is never passed
    // through onNodeAdded(), which is where updateBehaviour normally gets
    // assigned. Populate the default here so describe_node reports the same
    // update behaviour a freshly-added node would have.
    if (!node.updateBehaviour) {
      node.updateBehaviour = node.getUpdateBehaviour();
    }

    return {
      content: JSON.stringify({
        type: key,
        name: node.getName(),
        description: node.getDescription(),
        docs: node.getDocs(),
        tags: node.getTags(),
        update_behaviour: this.updateBehaviourToSerializable(node),
        sockets: node.getAllSockets().map((socket) => ({
          name: socket.name,
          socket_type: socket.socketType,
          data_type: socket.dataType.getName(),
          visible: socket.visible,
          default_data: cloneAndTruncateContext(
            this.getSocketPreparedData(socket),
          ),
        })),
      }),
    };
  }

  private async changeHistory(
    direction: 'undo' | 'redo',
  ): Promise<MCPToolResult> {
    const history = ActionHandler.getHistorySnapshot();
    if (direction === 'undo' ? !history.canUndo : !history.canRedo) {
      return { content: `Nothing to ${direction}.`, is_error: true };
    }
    const action =
      history.entries[
        direction === 'undo' ? history.appliedCount - 1 : history.appliedCount
      ];
    // restoring nodes selects them, which would replace the user's selection
    const { selection } = PPGraph.currentGraph;
    const selectedNodeIds = selection.selectedNodes.map((node) => node.id);
    await ActionHandler[direction]();
    selection.selectNodes(this.getExistingNodes(selectedNodeIds));
    return {
      content: JSON.stringify({
        status: direction === 'undo' ? 'undone' : 'redone',
        action,
        history: ActionHandler.getHistorySnapshot(),
      }),
    };
  }

  private requireNode(nodeId: string, toolName: MCPToolName): PPNode {
    if (typeof nodeId !== 'string' || !nodeId.trim()) {
      throw new Error(`${toolName} requires node_id`);
    }
    const graph = PPGraph.currentGraph;
    const node = Object.hasOwn(graph.nodes, nodeId)
      ? graph.nodes[nodeId]
      : undefined;
    if (!node) {
      throw new Error(`Node not found: ${nodeId}`);
    }
    return node;
  }

  private async runNode(input: RunNodeInput): Promise<MCPToolResult> {
    const node = this.requireNode(input.node_id, 'run_node');
    if (node.isExecuting) {
      throw new Error(`Node is already running: ${input.node_id}`);
    }
    await node.executeOptimizedChain();
    const hasErrors = node
      .getWarningsAndErrors()
      .some((status) => status.isError());
    return {
      content: JSON.stringify({
        status: hasErrors ? 'error' : 'executed',
        node: this.nodeToSerializable(node),
      }),
      ...(hasErrors ? { is_error: true } : {}),
    };
  }

  private async removeNode(input: RemoveNodeInput): Promise<MCPToolResult> {
    const node = this.requireNode(input.node_id, 'remove_node');
    const graph = PPGraph.currentGraph;
    await graph.perform_action_DeleteNodes([node], this.caller.source);
    this.turnCreatedNodeIds.delete(input.node_id);
    return {
      content: JSON.stringify({ node_id: input.node_id, status: 'removed' }),
    };
  }

  private async moveNodes(input: MoveNodesInput): Promise<MCPToolResult> {
    if (!Array.isArray(input.nodes) || input.nodes.length === 0) {
      return { content: 'nodes must not be empty', is_error: true };
    }
    const nodes = input.nodes.map((move) =>
      this.requireNode(move.node_id, 'move_nodes'),
    );
    const nodeIds = nodes.map((node) => node.id);
    await PNPAction(
      ACTIONS.MOVE_NODES,
      {
        Nodes: nodeIds,
        Positions: input.nodes.map((move) => new PIXI.Point(move.x, move.y)),
      },
      {
        Nodes: nodeIds,
        Positions: nodes.map((node) => new PIXI.Point(node.x, node.y)),
      },
      undefined,
      this.caller.source,
    );
    nodes.forEach((node) => this.spawnEditEffect(node));
    await this.reveal(nodes);
    return {
      content: JSON.stringify({ moved: nodeIds, status: 'moved' }),
    };
  }

  private async addNode(input: AddNodeInput): Promise<MCPToolResult> {
    if (!input.node_type) {
      throw new Error('add_node requires node_type');
    }
    if (!input.node_id) {
      throw new Error('add_node requires node_id');
    }
    // the format keeps the AI's ids apart; a replay brings back recorded ids
    if (this.caller.source === 'ai' && !/^ai-node-\d+$/.test(input.node_id)) {
      return {
        content:
          'Invalid node_id. Use the format ai-node-UNIQUENUMBER, for example ai-node-1.',
        is_error: true,
      };
    }
    if (PPGraph.currentGraph.nodes[input.node_id]) {
      return {
        content: `Node ID already exists: ${input.node_id}. Retry with a different unique node_id.`,
        is_error: true,
      };
    }

    // Resolve display name -> key up front so an unknown or misspelled type
    // comes back as a visible tool error; createNode alone would silently
    // build a placeholder node instead of the real one.
    const nodeTypeKey = this.resolveNodeTypeKey(input.node_type);
    if (!nodeTypeKey) {
      return {
        content: `Unknown node type: ${input.node_type}. Use list_available_nodes to find the exact node type (pass its "key", e.g. "httpnode", or its display "name", e.g. "HTTP").`,
        is_error: true,
      };
    }

    const nodeId = input.node_id;
    const placedExactly =
      typeof input.x === 'number' && typeof input.y === 'number';
    // Anchor every node in the turn to the same point (captured on the first
    // add) and let deOverlap fan them out; clone so the node can't mutate the
    // shared anchor. autoAlignNodes lays out the final positions end-of-turn.
    let position: PIXI.Point;
    if (placedExactly) {
      position = new PIXI.Point(input.x, input.y);
    } else {
      this.turnNodeAnchor ??= this.getFreeNodeAnchor();
      position = this.turnNodeAnchor.clone();
    }
    const args = new AddNodeActionArgs(nodeTypeKey, position, nodeId);
    args.addedByAI = this.caller === AI_CALLER;

    const spinnerLabel = `AI adding node: ${nodeTypeKey}`;
    this.showProgress(spinnerLabel);
    try {
      await PNPAction(
        ACTIONS.ADD_NODE,
        args,
        args,
        undefined,
        this.caller.source,
      );
    } finally {
      this.hideProgress(spinnerLabel);
    }

    const addedNode = PPGraph.currentGraph.nodes[nodeId];
    if (addedNode && !placedExactly) {
      this.turnCreatedNodeIds.add(addedNode.id);
      // de-overlap immediately so intermediate states (before end-of-turn
      // auto-alignment) don't stack nodes on top of each other either
      addedNode.deOverlap();
    }
    if (addedNode) {
      this.spawnEditEffect(addedNode);
      await this.reveal([addedNode]);
    }

    return {
      content: JSON.stringify({
        node_id: nodeId,
        node_type: nodeTypeKey,
        status: addedNode ? 'added' : 'add_requested',
      }),
    };
  }

  private async connectSockets(
    input: ConnectSocketsInput,
  ): Promise<MCPToolResult> {
    // Surface element sockets are dynamic: every widget connection must mint a
    // fresh, uniquely-named socket. If the caller's to_socket name reaches
    // resolveInputSocketForLink, two same-named widgets (e.g. two "Text Field"
    // nodes) resolve to the SAME surface socket and the second connection
    // evicts the first, since an input socket holds a single link. Mirror the
    // native drag path (UISurfaceNode.getSocketForNewConnection): when the
    // target is a surface and the source is a ReactUI output, allocate the
    // element socket ourselves. This is the single owner of that rule, shared
    // by connect_sockets and set_surface_layout's auto-connect.
    const surfaceWidget = this.resolveSurfaceWidgetTarget(input);
    if (surfaceWidget.kind === 'error') {
      return surfaceWidget.result;
    }
    if (surfaceWidget.kind === 'already_connected') {
      return {
        content: JSON.stringify({
          status: 'already_connected',
          from: { node_id: input.from_node, socket: input.from_socket },
          to: { node_id: input.to_node },
        }),
      };
    }
    const toSocketName =
      surfaceWidget.kind === 'new'
        ? surfaceWidget.elementSocketName
        : input.to_socket;
    // A widget can only drive a surface through its ReactUI output, so when the
    // caller aimed at a different output the resolver redirects us to ReactUI.
    const fromSocketName =
      surfaceWidget.kind === 'new'
        ? surfaceWidget.fromSocketName
        : input.from_socket;

    const args = new ConnectSocketsActionArgs(
      input.from_node,
      fromSocketName,
      input.to_node,
      toSocketName,
    );

    const spinnerLabel = 'AI connecting sockets';
    this.showProgress(spinnerLabel);
    try {
      await PNPAction(
        ACTIONS.CONNECT_SOCKETS,
        args,
        args,
        undefined,
        this.caller.source,
      );
    } finally {
      this.hideProgress(spinnerLabel);
    }

    const affectedNodes = [input.from_node, input.to_node]
      .map((id) => PPGraph.currentGraph.nodes[id])
      .filter((node): node is PPNode => Boolean(node));
    affectedNodes.forEach((node) => this.spawnEditEffect(node));
    if (affectedNodes.length > 0) {
      await this.reveal(affectedNodes);
    }

    return {
      content: JSON.stringify({
        status: 'connected',
        from: {
          node_id: input.from_node,
          socket: fromSocketName,
        },
        to: {
          node_id: input.to_node,
          socket: toSocketName,
        },
      }),
    };
  }

  private async disconnectSockets(
    input: DisconnectSocketsInput,
  ): Promise<MCPToolResult> {
    const targetNode = PPGraph.currentGraph.nodes[input.to_node];
    if (!targetNode) {
      return { content: `Node not found: ${input.to_node}`, is_error: true };
    }
    if (!input.to_socket && !input.from_node) {
      return {
        content:
          'disconnect_sockets needs to_socket (the input holding the link) or from_node (the node feeding it).',
        is_error: true,
      };
    }
    if (input.from_node && !PPGraph.currentGraph.nodes[input.from_node]) {
      return { content: `Node not found: ${input.from_node}`, is_error: true };
    }

    const linkedSockets = targetNode
      .getAllInputSockets()
      .filter((socket) => socket.links.length > 0);

    let sockets = linkedSockets;
    if (input.to_socket) {
      sockets = sockets.filter((socket) => socket.name === input.to_socket);
      if (sockets.length === 0) {
        return {
          content: `No link into "${input.to_socket}" on ${input.to_node}.${this.describeIncomingLinks(linkedSockets)}`,
          is_error: true,
        };
      }
    }
    if (input.from_node) {
      sockets = sockets.filter(
        (socket) =>
          socket.links[0].getSource().getNode().id === input.from_node,
      );
      if (sockets.length === 0) {
        return {
          content: `No link from ${input.from_node} into ${input.to_node}${input.to_socket ? ` "${input.to_socket}"` : ''}.${this.describeIncomingLinks(linkedSockets)}`,
          is_error: true,
        };
      }
    }

    const disconnected: Array<{
      from: { node_id: string; socket: string };
      to: { node_id: string; socket: string };
    }> = [];
    const spinnerLabel = 'AI disconnecting sockets';
    this.showProgress(spinnerLabel);
    try {
      for (const socket of sockets) {
        const source = socket.links[0].getSource();
        // ConnectSocketsActionArgs both ways round: the undo of a disconnect
        // is the connect that puts this exact link back
        const args = new ConnectSocketsActionArgs(
          source.getNode().id,
          source.name,
          input.to_node,
          socket.name,
        );
        await PNPAction(
          ACTIONS.DISCONNECT_SOCKETS,
          args,
          args,
          undefined,
          this.caller.source,
        );
        disconnected.push({
          from: { node_id: source.getNode().id, socket: source.name },
          to: { node_id: input.to_node, socket: socket.name },
        });
      }
    } finally {
      this.hideProgress(spinnerLabel);
    }

    const affectedNodes = [input.to_node, input.from_node]
      .map((id) => (id ? PPGraph.currentGraph.nodes[id] : undefined))
      .filter((node): node is PPNode => Boolean(node));
    affectedNodes.forEach((node) => this.spawnEditEffect(node));
    if (affectedNodes.length > 0) {
      await this.reveal(affectedNodes);
    }

    return {
      content: JSON.stringify({
        status: 'disconnected',
        links: disconnected,
      }),
    };
  }

  // what IS wired into the node, so a missed link can be corrected in one step
  private describeIncomingLinks(sockets: Socket[]): string {
    if (sockets.length === 0) {
      return ' Nothing is connected to it.';
    }
    const described = sockets.map(
      (socket) =>
        `"${socket.name}" <- ${socket.links[0].getSource().getNode().id}`,
    );
    return ` Connected inputs: ${described.join(', ')}.`;
  }

  // Decides how a connect_sockets call that targets a UI page should be
  // handled. Non-surface connections return { kind: 'not_surface_widget' } and
  // pass through unchanged. A widget -> surface connection gets a fresh,
  // uniquely-named element socket (mirroring the native drag path); a widget
  // can only drive a surface through its ReactUI output, so if the caller aimed
  // at a different output we transparently redirect to ReactUI (fromSocketName)
  // rather than reject - the intent is unambiguous. It is rejected only if the
  // source has no ReactUI output at all or it would embed a surface into
  // itself, and reported as already connected if that widget is already on the
  // surface (so we don't add a duplicate socket for the same source node).
  private resolveSurfaceWidgetTarget(
    input: ConnectSocketsInput,
  ):
    | { kind: 'not_surface_widget' }
    | { kind: 'error'; result: MCPToolResult }
    | { kind: 'already_connected' }
    | { kind: 'new'; fromSocketName: string; elementSocketName: string } {
    const targetNode = PPGraph.currentGraph.nodes[input.to_node];
    const sourceNode = PPGraph.currentGraph.nodes[input.from_node];
    if (!targetNode?.isSurface() || !sourceNode) {
      return { kind: 'not_surface_widget' };
    }
    // A surface node still exposes real, declared input sockets: a Modal's
    // "Open Dialog"/"Close Dialog" triggers, its "Open" boolean, "Title", etc.
    // When the caller explicitly names one of those, honor it as a normal
    // socket-to-socket link instead of hijacking the connection into widget
    // placement (which discards to_socket and drops the source onto the surface
    // as content). Widget placement is only the right reading when to_socket is
    // an arbitrary widget label that doesn't resolve to an existing input.
    // getInputSocketByName misses TRIGGER sockets, so search all input sockets;
    // element sockets and the structural craft-tree/layout sockets are owned by
    // the widget path / set_surface_layout and are never wired directly here.
    const namedTarget = targetNode
      .getAllInputSockets()
      .find((socket) => socket.name === input.to_socket);
    if (
      namedTarget &&
      !isElementSocket(namedTarget) &&
      namedTarget.name !== surfaceJsonSocketName &&
      namedTarget.name !== dashboardLayoutInputName
    ) {
      return { kind: 'not_surface_widget' };
    }
    // A surface can only be driven by a node's ReactUI output. Use the caller's
    // socket if it already is one; otherwise fall back to the node's ReactUI
    // output (the AI often grabs a value output like a Button's "Out"). Only
    // error when the node has no ReactUI output to place on the surface at all.
    const requestedSocket = sourceNode.getOutputSocketByName(input.from_socket);
    const reactUISocket = sourceNode.getOutputSocketByName(
      SOCKET_NAME_DASHBOARD_CONTENT,
    );
    const widgetSocket =
      requestedSocket?.dataType instanceof DeferredReactType
        ? requestedSocket
        : reactUISocket?.dataType instanceof DeferredReactType
          ? reactUISocket
          : undefined;
    if (!widgetSocket) {
      return {
        kind: 'error',
        result: {
          content: `${sourceNode.getName()} has no "${SOCKET_NAME_DASHBOARD_CONTENT}" output, so it cannot be placed on a surface.`,
          is_error: true,
        },
      };
    }
    const surface = targetNode as unknown as UISurfaceNode;
    if (wouldCreateSurfaceEmbeddingLoop(sourceNode, targetNode)) {
      return {
        kind: 'error',
        result: {
          content: `Connecting ${input.from_node} to surface ${input.to_node} would embed a UI page into itself or into one it already contains`,
          is_error: true,
        },
      };
    }
    if (getLinkedSourceNodeIds(surface).has(sourceNode.id)) {
      return { kind: 'already_connected' };
    }
    return {
      kind: 'new',
      fromSocketName: widgetSocket.name,
      elementSocketName: surface.getNewSocketName(sourceNode.getName()),
    };
  }

  private async setSocketValue(
    input: SetSocketValueInput,
  ): Promise<MCPToolResult> {
    const targetNode = PPGraph.currentGraph.nodes[input.node_id];

    // A surface's layout has a dedicated, validated tool pair; a raw write to
    // its craft-tree socket bypasses spec validation and widget auto-connect.
    // A replay writes back a tree recorded from the editor, so it may.
    if (
      this.caller.source === 'ai' &&
      targetNode?.isSurface() &&
      input.socket_name === surfaceJsonSocketName
    ) {
      return {
        content: `"${surfaceJsonSocketName}" cannot be written directly. Use inspect_surface to read this surface's layout and set_surface_layout to change it.`,
        is_error: true,
      };
    }

    const socket = targetNode?.getInputSocketByName(input.socket_name);

    const { value, warnings: dimensionWarnings } = this.normalizeDimensionValue(
      input.value,
      input.socket_name,
    );
    input = { ...input, value };

    // setting the same value again would only create a no-op undo entry
    if (socket && JSON.stringify(socket.data) === JSON.stringify(input.value)) {
      return {
        content: JSON.stringify({
          status: 'value_unchanged',
          node_id: input.node_id,
          socket_name: input.socket_name,
        }),
      };
    }

    const args: SetSocketValueActionArgs = {
      nodeID: input.node_id,
      socketName: input.socket_name,
      socketType: 'in',
      newValue: input.value,
    };
    const undoArgs: SetSocketValueActionArgs = {
      nodeID: input.node_id,
      socketName: input.socket_name,
      socketType: 'in',
      newValue: socket ? structuredClone(socket.data) : undefined,
    };

    const spinnerLabel = `AI setting ${input.socket_name}`;
    this.showProgress(spinnerLabel);
    try {
      await PNPAction(
        ACTIONS.SET_SOCKET_VALUE,
        args,
        undoArgs,
        undefined,
        this.caller.source,
      );
    } finally {
      this.hideProgress(spinnerLabel);
    }

    const node = PPGraph.currentGraph.nodes[input.node_id];
    if (node) {
      this.spawnEditEffect(node);
      await this.reveal([node]);
    }

    return {
      content: JSON.stringify({
        status: 'value_set',
        node_id: input.node_id,
        socket_name: input.socket_name,
        ...(dimensionWarnings.length ? { warnings: dimensionWarnings } : {}),
      }),
    };
  }

  // Repairs css dimensions on their way into a socket and notifies caller.
  private normalizeDimensionValue(
    value: unknown,
    socketName: string,
  ): { value: unknown; warnings: string[] } {
    const warnings: string[] = [];

    // a layout node's own Width/Height string socket
    if (socketName === widthName || socketName === heightName) {
      const normalized = normalizeDimension(value, socketName);
      if (normalized.warning) {
        warnings.push(normalized.warning);
      }
      return { value: normalized.value ?? 'auto', warnings };
    }

    // a widget layout object, such as a surface's "<name> layout" override
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { value, warnings };
    }
    return {
      value: normalizeDimensionProps(
        value as Record<string, unknown>,
        socketName,
        warnings,
      ),
      warnings,
    };
  }

  private async setNodeComment(
    input: SetNodeCommentInput,
  ): Promise<MCPToolResult> {
    const node = PPGraph.currentGraph.nodes[input.node_id];
    const oldComment = node?.comment || '';
    const args = new SetCommentActionArgs(input.node_id, input.comment || '');
    const undoArgs = new SetCommentActionArgs(input.node_id, oldComment);

    const spinnerLabel = 'AI setting node comment';
    this.showProgress(spinnerLabel);
    try {
      await PNPAction(
        ACTIONS.SET_COMMENT,
        args,
        undoArgs,
        undefined,
        this.caller.source,
      );
    } finally {
      this.hideProgress(spinnerLabel);
    }

    if (node) {
      this.spawnEditEffect(node);
    }

    return {
      content: JSON.stringify({
        status: 'comment_set',
        node_id: input.node_id,
      }),
    };
  }

  private async setUpdateBehaviour(
    input: SetUpdateBehaviourInput,
  ): Promise<MCPToolResult> {
    const node = PPGraph.currentGraph.nodes[input.node_id];
    if (!node) {
      return {
        content: `Node not found: ${input.node_id}`,
        is_error: true,
      };
    }

    const oldBehaviour = node.updateBehaviour;
    const intervalFrequency =
      input.interval_frequency === undefined
        ? oldBehaviour.intervalFrequency
        : Number(input.interval_frequency);
    if (
      !Number.isFinite(intervalFrequency) ||
      intervalFrequency <= 0 ||
      !Number.isInteger(intervalFrequency)
    ) {
      return {
        content:
          'interval_frequency must be a positive integer in milliseconds',
        is_error: true,
      };
    }

    const args = new SetUpdateBehaviourActionArgs(
      input.node_id,
      input.load ?? oldBehaviour.load,
      input.update ?? oldBehaviour.update,
      input.interval ?? oldBehaviour.interval,
      intervalFrequency,
    );
    const undoArgs = new SetUpdateBehaviourActionArgs(
      input.node_id,
      oldBehaviour.load,
      oldBehaviour.update,
      oldBehaviour.interval,
      oldBehaviour.intervalFrequency,
    );

    const spinnerLabel = 'AI setting update behaviour';
    this.showProgress(spinnerLabel);
    try {
      await PNPAction(
        ACTIONS.SET_UPDATE_BEHAVIOUR,
        args,
        undoArgs,
        undefined,
        this.caller.source,
      );
    } finally {
      this.hideProgress(spinnerLabel);
    }

    this.spawnEditEffect(node);

    return {
      content: JSON.stringify({
        status: 'update_behaviour_set',
        node_id: input.node_id,
        update_behaviour: this.updateBehaviourToSerializable(node),
      }),
    };
  }

  // Returns an error result to hand back to the model when trigger_type is
  // not one of TRIGGER_TYPE_OPTIONS, undefined when it is valid.
  private triggerTypeError(triggerType: string): MCPToolResult | undefined {
    const validTypes = TRIGGER_TYPE_OPTIONS.map((option) => option.text);
    if (!validTypes.includes(triggerType)) {
      return {
        content: `Invalid trigger_type "${triggerType}". Valid types: ${validTypes.join(', ')}`,
        is_error: true,
      };
    }
    return undefined;
  }

  private addTriggerInput(input: AddTriggerInputInput): MCPToolResult {
    const node = PPGraph.currentGraph.nodes[input.node_id];
    if (!node) {
      return {
        content: `Node not found: ${input.node_id}`,
        is_error: true,
      };
    }
    if (input.trigger_type !== undefined) {
      const error = this.triggerTypeError(input.trigger_type);
      if (error) {
        return error;
      }
    }

    // same code path as the user's right-click "Add Trigger Input" (which
    // does not create an undo action either)
    node.addDefaultTrigger();
    const socket =
      node.nodeTriggerSocketArray[node.nodeTriggerSocketArray.length - 1];
    if (input.trigger_type !== undefined) {
      (socket.dataType as TriggerType).triggerType = input.trigger_type;
    }

    this.spawnEditEffect(node);

    return {
      content: JSON.stringify({
        status: 'trigger_input_added',
        node_id: input.node_id,
        socket_name: socket.name,
        trigger_type: (socket.dataType as TriggerType).triggerType,
        hint: `Connect a widget output (e.g. a Button's "Out") to "${socket.name}" with connect_sockets to execute ${node.getName()} when it fires.`,
      }),
    };
  }

  private setTriggerType(input: SetTriggerTypeInput): MCPToolResult {
    const node = PPGraph.currentGraph.nodes[input.node_id];
    if (!node) {
      return {
        content: `Node not found: ${input.node_id}`,
        is_error: true,
      };
    }
    const socket = node.getNodeTriggerSocketByName(input.socket_name);
    if (!socket || !(socket.dataType instanceof TriggerType)) {
      const triggerNames = node.nodeTriggerSocketArray.map(
        (triggerSocket) => triggerSocket.name,
      );
      return {
        content: `${node.getName()} has no trigger socket "${input.socket_name}". Trigger sockets: ${
          triggerNames.length ? triggerNames.join(', ') : '(none)'
        }`,
        is_error: true,
      };
    }
    const error = this.triggerTypeError(input.trigger_type);
    if (error) {
      return error;
    }

    // same in-place mutation as the socket inspector's TriggerWidget
    socket.dataType.triggerType = input.trigger_type;

    this.spawnEditEffect(node);

    return {
      content: JSON.stringify({
        status: 'trigger_type_set',
        node_id: input.node_id,
        socket_name: socket.name,
        trigger_type: input.trigger_type,
      }),
    };
  }

  private setNodeName(input: SetNodeNameInput): MCPToolResult {
    const node = PPGraph.currentGraph.nodes[input.node_id];
    if (!node) {
      return {
        content: `Node not found: ${input.node_id}`,
        is_error: true,
      };
    }
    // same trim/reject-empty semantics as the surface list's rename input
    // (SurfaceListPanel.commitName)
    const nextName = String(input.name ?? '').trim();
    if (!nextName) {
      return {
        content: 'name must not be empty',
        is_error: true,
      };
    }

    node.setNodeName(nextName);

    this.spawnEditEffect(node);

    return {
      content: JSON.stringify({
        status: 'node_renamed',
        node_id: input.node_id,
        name: nextName,
      }),
    };
  }

  /** A capture the user attaches themselves, so of what is selected now. */
  public inspectUIForUser(source: AIInspectSource): Promise<MCPToolResult> {
    return this.inspectUI(
      { source },
      PPGraph.currentGraph.selection.selectedNodes,
    );
  }

  private async inspectUI(
    input: InspectUIInput,
    selectedNodes = this.getTurnSelection(),
  ): Promise<MCPToolResult> {
    const source: AIInspectSource = input.source ?? 'dashboard';
    if (!AI_INSPECT_SOURCES.includes(source)) {
      return {
        content: `inspect_ui source must be one of ${AI_INSPECT_SOURCES.join(', ')}`,
        is_error: true,
      };
    }

    const structure = this.getUIStructure(source, selectedNodes);
    let image: string | undefined;
    let captureNote: string;
    try {
      const captured = await captureForAI(source, selectedNodes);
      image = captured.dataURL;
      captureNote = `The attached image is the ${captured.note}.`;
      if (!isFollowingAI()) {
        captureNote +=
          ' The user is looking around on their own, so it shows their view and may not include what you just changed. Rely on the inspection tools for anything missing from it.';
      }
    } catch (error) {
      captureNote =
        'No image could be taken: ' +
        (error instanceof Error ? error.message : String(error)) +
        ' The structure below is still current.';
    }

    return {
      content: JSON.stringify({
        source,
        image: captureNote,
        structure_of: structure.describes,
        structure: structure.content,
      }),
      ...(image ? { images: [image] } : {}),
    };
  }

  /** What the image is a picture of, in the serialisation the edit tools take. */
  private getUIStructure(
    source: AIInspectSource,
    selectedNodes: PPNode[],
  ): {
    describes: string;
    content: unknown;
  } {
    if (source === 'dashboard') {
      const nodeId = getDisplayedSurfaceNodeId();
      if (!nodeId) {
        return {
          describes: 'no surface',
          content: 'No UI page is being displayed.',
        };
      }
      return {
        describes: `the layout of UI page ${nodeId}, as set_surface_layout takes it`,
        content: this.parseToolContent(
          this.inspectSurface({ node_id: nodeId }),
        ),
      };
    }

    if (source === 'selection') {
      // an empty selection serializes to an empty subgraph, which reads like a
      // broken tool rather than like an empty canvas selection - say so
      if (selectedNodes.length === 0) {
        return {
          describes: 'no selection',
          content:
            'No nodes are selected. Use source "graph" to see the whole canvas.',
        };
      }
      return {
        describes: 'the serialized subgraph of the selected nodes',
        content: this.parseToolContent(
          this.inspectSelectedNodes(selectedNodes),
        ),
      };
    }
    return {
      describes: 'every node in the graph',
      content: this.parseToolContent(this.inspectGraph()),
    };
  }

  /**
   * Inlines an inspection tool's json so the pair arrives as one object rather
   * than as json escaped inside json.
   */
  private parseToolContent(result: MCPToolResult): unknown {
    try {
      return JSON.parse(result.content);
    } catch {
      return result.content;
    }
  }

  private inspectSurface(input: InspectSurfaceInput): MCPToolResult {
    const node = PPGraph.currentGraph.nodes[input.node_id];
    if (!node) {
      return {
        content: `Node not found: ${input.node_id}`,
        is_error: true,
      };
    }
    if (!node.isSurface()) {
      return {
        content: `Node ${input.node_id} is not a UI page node`,
        is_error: true,
      };
    }

    const surface = node as unknown as UISurfaceNode;

    const connectedWidgets = getElementSockets(surface).flatMap((socket) => {
      return socket.links.map((link) => {
        const sourceNode = link.getSource().getNode();
        return {
          node_id: sourceNode.id,
          node_name: sourceNode.getName(),
          node_type: sourceNode.type,
          element_socket: socket.name,
          visible_socket: socket.name + surfaceElementVisibleSuffix,
          layout_socket: socket.name + surfaceElementLayoutSuffix,
        };
      });
    });

    const { root, unknownItems } = decompileSurfaceTree(
      surface.getSurfaceTree(),
      getWidgetPropsByNodeId(getLinkedSourceNodeIds(surface)),
    );

    const otherSurfaces = Object.values(PPGraph.currentGraph.nodes)
      .filter((candidate) => candidate.isSurface() && candidate.id !== node.id)
      .map((candidate) => ({
        node_id: candidate.id,
        // the name navigateToSurface matches (exact, case-sensitive)
        name: (candidate as unknown as UISurfaceNode).getDashboardName(),
        is_default:
          PPGraph.currentGraph.defaultUISurfaceNodeId === candidate.id,
      }));

    return {
      content: JSON.stringify({
        node_id: node.id,
        // the name navigateToSurface matches (exact, case-sensitive)
        name: surface.getDashboardName(),
        route: surface.getRouteSlug(),
        radio_group: surface.getRadioGroup(),
        is_default: PPGraph.currentGraph.defaultUISurfaceNodeId === node.id,
        is_layout_locked: surface.isLayoutLocked(),
        connected_widgets: connectedWidgets,
        layout: root,
        unknown_layout_items: unknownItems,
        other_surfaces: otherSurfaces,
      }),
    };
  }

  /**
   * Refuses an edit to a layout the graph owns. A linked "Layout JSON" input
   * rewrites the surface on every execution, so a write that got through here
   * would report success and then be silently overwritten.
   */
  private layoutLockedError(
    surface: UISurfaceNode,
    nodeId: string,
    toolName: MCPToolName,
  ): MCPToolResult | undefined {
    if (!surface.isLayoutLocked()) {
      return undefined;
    }
    return {
      content: `Surface ${nodeId} is layout-locked: its "Layout JSON" input socket has a link, so the graph owns this layout. Disconnect that link before using ${toolName}.`,
      is_error: true,
    };
  }

  private async applySurfaceLayout(
    nodeId: string,
    newTreeJSON: string,
    previousTreeJSON: string,
    spinnerLabel: string,
  ): Promise<void> {
    const args = new SetUISurfaceLayoutActionArgs(nodeId, newTreeJSON);
    const undoArgs = new SetUISurfaceLayoutActionArgs(nodeId, previousTreeJSON);

    this.showProgress(spinnerLabel);
    try {
      await PNPAction(
        ACTIONS.SET_UI_SURFACE_LAYOUT,
        args,
        undoArgs,
        undefined,
        this.caller.source,
      );
    } finally {
      this.hideProgress(spinnerLabel);
    }
  }

  // Patches one item's layout properties in place.
  private async setLayoutValue(
    input: SetLayoutValueInput,
  ): Promise<MCPToolResult> {
    const node = PPGraph.currentGraph.nodes[input.node_id];
    if (!node) {
      return { content: `Node not found: ${input.node_id}`, is_error: true };
    }
    if (!node.isSurface()) {
      return {
        content: `Node ${input.node_id} is not a UI page node`,
        is_error: true,
      };
    }
    if (
      typeof input.values !== 'object' ||
      input.values === null ||
      Array.isArray(input.values)
    ) {
      return {
        content:
          'set_layout_value needs a "values" object, e.g. {"height": "240px"}',
        is_error: true,
      };
    }

    const surface = node as unknown as UISurfaceNode;
    const locked = this.layoutLockedError(
      surface,
      input.node_id,
      'set_layout_value',
    );
    if (locked) {
      return locked;
    }
    const tree = surface.getSurfaceTree();
    const itemId = findLayoutItemId(tree, input.item);
    if (itemId === undefined) {
      return {
        content: `No layout item "${input.item}" on surface ${input.node_id}. Use inspect_surface to read the current item ids.`,
        is_error: true,
      };
    }

    const item = tree[itemId];
    const kind = getSpecItemKind(item?.type?.resolvedName);
    if (kind === undefined) {
      return {
        content: `Layout item "${input.item}" is of an unrecognised kind and cannot be patched here. Use set_surface_layout.`,
        is_error: true,
      };
    }

    const patch = applySpecProperties(item.props ?? {}, input.values, kind);
    if (patch.applied.length === 0) {
      return {
        content: `Nothing was changed. ${patch.warnings.join(' ')}`,
        is_error: true,
      };
    }

    const previousTreeJSON = JSON.stringify(tree);
    const newTree = { ...tree, [itemId]: { ...item, props: patch.props } };
    const newTreeJSON = JSON.stringify(newTree);

    await this.applySurfaceLayout(
      input.node_id,
      newTreeJSON,
      previousTreeJSON,
      'AI setting layout value',
    );

    return {
      content: JSON.stringify({
        status: 'layout_value_set',
        node_id: input.node_id,
        item: itemId,
        item_kind: kind,
        applied: patch.applied,
        ...(patch.warnings.length ? { warnings: patch.warnings } : {}),
      }),
    };
  }

  private async setSurfaceLayout(
    input: SetSurfaceLayoutInput,
  ): Promise<MCPToolResult> {
    const node = PPGraph.currentGraph.nodes[input.node_id];
    if (!node) {
      return {
        content: `Node not found: ${input.node_id}`,
        is_error: true,
      };
    }
    if (!node.isSurface()) {
      return {
        content: `Node ${input.node_id} is not a UI page node`,
        is_error: true,
      };
    }

    const surface = node as unknown as UISurfaceNode;

    const locked = this.layoutLockedError(
      surface,
      input.node_id,
      'set_surface_layout',
    );
    if (locked) {
      return locked;
    }

    const spec = input.layout as ContainerSpecItem;
    const specWidgetIds = new Set<string>();
    const collectWidgetIds = (item: unknown) => {
      if (!item || typeof item !== 'object') {
        return;
      }
      const record = item as Record<string, unknown>;
      if (typeof record.widget === 'string') {
        specWidgetIds.add(record.widget);
      }
      if (Array.isArray(record.children)) {
        record.children.forEach(collectWidgetIds);
      }
    };
    collectWidgetIds(spec);

    // Reject unresolvable widget ids up front, BEFORE any connection side
    // effects. The dashboard resolves a widget item through
    // getLayoutableElement(NODE_<id>) at render time and silently shows a
    // placeholder when that fails (the node does not exist, or the node is
    // not layoutable) - malformed input must be loud for the LLM instead of
    // producing a degraded surface.
    const unresolvableWidgetIds = Array.from(specWidgetIds).filter(
      (widgetNodeId) =>
        !PPGraph.currentGraph.nodes[widgetNodeId] ||
        !getLayoutableElement(getElementIdForNode(widgetNodeId)),
    );
    if (unresolvableWidgetIds.length > 0) {
      return {
        content:
          `set_surface_layout: widget id(s) do not resolve to a layoutable graph node: ` +
          `${unresolvableWidgetIds.join(', ')}. Each "widget" value must be the id of an ` +
          `existing node with a ReactUI output. The layout was NOT applied.`,
        is_error: true,
      };
    }

    const alreadyLinkedIds = getLinkedSourceNodeIds(surface);
    const newlyConnected: string[] = [];

    for (const widgetNodeId of specWidgetIds) {
      if (alreadyLinkedIds.has(widgetNodeId)) {
        continue;
      }
      const sourceNode = PPGraph.currentGraph.nodes[widgetNodeId];
      if (!sourceNode) {
        return {
          content: `Node not found: ${widgetNodeId}`,
          is_error: true,
        };
      }
      const reactUISocket = sourceNode.getOutputSocketByName(
        SOCKET_NAME_DASHBOARD_CONTENT,
      );
      if (!reactUISocket) {
        return {
          content: `node ${widgetNodeId} has no UI output — it cannot be placed on a surface`,
          is_error: true,
        };
      }
      if (wouldCreateSurfaceEmbeddingLoop(sourceNode, node)) {
        return {
          content: `Connecting ${widgetNodeId} to surface ${input.node_id} would embed a UI page into itself or into one it already contains`,
          is_error: true,
        };
      }

      // connectSockets is surface-aware: it allocates a fresh, uniquely-named
      // element socket for each widget (see resolveSurfaceWidgetTarget), so two
      // same-typed widgets no longer collide on one socket. The to_socket we
      // pass here is only a hint and is superseded by that logic.
      const connectResult = await this.connectSockets({
        from_node: widgetNodeId,
        from_socket: SOCKET_NAME_DASHBOARD_CONTENT,
        to_node: input.node_id,
        to_socket: sourceNode.getName(),
      });
      if (connectResult.is_error) {
        return connectResult;
      }
      newlyConnected.push(widgetNodeId);
    }

    const previousTreeJSON = JSON.stringify(surface.getSurfaceTree());
    const currentConnectedIds = getLinkedSourceNodeIds(surface);

    // recomputed fresh on every call - see compileSurfaceSpec for the
    // declarative contract
    const widgetPropsByNodeId = getWidgetPropsByNodeId(currentConnectedIds);

    let compiled: { tree: unknown; warnings: string[] };
    try {
      compiled = compileSurfaceSpec(
        spec,
        currentConnectedIds,
        widgetPropsByNodeId,
      );
    } catch (error) {
      return {
        content:
          error instanceof Error
            ? error.message
            : 'Unknown error compiling the layout spec',
        is_error: true,
      };
    }

    const newTreeJSON = JSON.stringify(compiled.tree);

    await this.applySurfaceLayout(
      input.node_id,
      newTreeJSON,
      previousTreeJSON,
      'AI setting surface layout',
    );

    this.spawnEditEffect(node);
    await this.reveal([node]);

    const { root } = decompileSurfaceTree(
      surface.getSurfaceTree(),
      getWidgetPropsByNodeId(getLinkedSourceNodeIds(surface)),
    );

    return {
      content: JSON.stringify({
        status: 'layout_set',
        node_id: input.node_id,
        connected: newlyConnected,
        warnings: compiled.warnings,
        layout: root,
      }),
    };
  }

  // matches the UI's own star-toggle behaviour in SurfaceListPanel, which
  // also mutates this directly rather than going through the undo system
  private setDefaultSurface(input: SetDefaultSurfaceInput): MCPToolResult {
    const node = PPGraph.currentGraph.nodes[input.node_id] as
      (PPNode & { isSurface?: () => boolean }) | undefined;
    if (!node) {
      return {
        content: `Node not found: ${input.node_id}`,
        is_error: true,
      };
    }
    if (!node.isSurface?.()) {
      return {
        content: `Node ${input.node_id} is not a UI page node`,
        is_error: true,
      };
    }

    PPGraph.currentGraph.defaultUISurfaceNodeId = input.node_id;
    ActionHandler.setUnsavedChange(true);

    return {
      content: JSON.stringify({
        status: 'default_surface_set',
        node_id: input.node_id,
      }),
    };
  }

  private showProgress(label: string): void {
    if (!this.caller.quiet) {
      InterfaceController.showSpinner(label);
    }
  }

  private hideProgress(label: string): void {
    if (!this.caller.quiet) {
      InterfaceController.hideSpinner(label);
    }
  }

  // a replay keeps the camera still while what it edits is already in view,
  // otherwise every step restarts the camera animation
  private async reveal(nodes: PPNode[]): Promise<void> {
    if (this.caller.keepCamera) return;
    if (this.caller.quiet && areNodesOnScreen(nodes)) return;
    await this.moveCamera(nodes, ensureVisible);
  }

  private async frame(nodes: PPNode[]): Promise<void> {
    await this.moveCamera(nodes, zoomToFitNodes);
  }

  // only the AI's own edits are optional to follow, a replay directs the camera
  private async moveCamera(
    nodes: PPNode[],
    move: (nodes: PPNode[]) => void | Promise<void>,
  ): Promise<void> {
    if (this.caller !== AI_CALLER) {
      await move(nodes);
      return;
    }
    const nodeIds = nodes.map((node) => node.id);
    await showAIWork('canvas', async () => {
      // nodes can be gone by the time the user follows again
      const existing = this.getExistingNodes(nodeIds);
      if (existing.length > 0) await move(existing);
    });
  }

  private spawnEditEffect(node: PPNode): void {
    const graph = PPGraph.currentGraph;
    if (this.caller.quiet || !graph?.app || !graph.viewport || node.destroyed)
      return;

    const cx = node.x + node.nodeWidth / 2;
    const cy = node.y + node.nodeHeight / 2;

    const container = new PIXI.Container();
    container.x = cx;
    container.y = cy;
    graph.foregroundCanvas.addChild(container);

    const halo = new PIXI.Graphics();
    const cog = new PIXI.Graphics();
    container.addChild(halo);
    container.addChild(cog);

    const cogRadius = 26;
    const cogTeeth = 12;
    const cogInnerRadius = cogRadius * 0.76;
    const cogOuterRadius = cogRadius * 1.08;
    const toothWidth = (Math.PI * 2) / cogTeeth / 2;
    const holeRadius = cogRadius * 0.33;
    const yellow = 0xf4c430;
    const centerYellow = 0xffdf68;

    cog.beginFill(yellow, 1);
    for (let i = 0; i < cogTeeth; i++) {
      const toothCenter = (Math.PI * 2 * i) / cogTeeth - Math.PI / 2;
      const toothStart = toothCenter - toothWidth / 2;
      const toothEnd = toothCenter + toothWidth / 2;
      const nextToothStart =
        toothCenter + (Math.PI * 2) / cogTeeth - toothWidth / 2;
      const points = [
        [
          Math.cos(toothStart) * cogInnerRadius,
          Math.sin(toothStart) * cogInnerRadius,
        ],
        [
          Math.cos(toothStart) * cogOuterRadius,
          Math.sin(toothStart) * cogOuterRadius,
        ],
        [
          Math.cos(toothEnd) * cogOuterRadius,
          Math.sin(toothEnd) * cogOuterRadius,
        ],
        [
          Math.cos(toothEnd) * cogInnerRadius,
          Math.sin(toothEnd) * cogInnerRadius,
        ],
        [
          Math.cos(nextToothStart) * cogInnerRadius,
          Math.sin(nextToothStart) * cogInnerRadius,
        ],
      ];
      points.forEach(([x, y], pointIndex) => {
        if (i === 0 && pointIndex === 0) {
          cog.moveTo(x, y);
        } else {
          cog.lineTo(x, y);
        }
      });
    }
    cog.closePath();
    cog.endFill();

    cog.beginFill(centerYellow, 1);
    cog.drawCircle(0, 0, holeRadius);
    cog.endFill();

    cog.lineStyle(3, 0xd09400, 0.75);
    cog.drawCircle(0, 0, cogRadius * 0.6);

    const shadow = new PIXI.Graphics();
    shadow.beginFill(0x000000, 0.22);
    shadow.drawCircle(3, 4, cogRadius * 1.12);
    shadow.endFill();
    container.addChildAt(shadow, 0);

    let age = 0;
    const maxAge = 160;
    const fadeInFrames = 20;
    const fadeOutFrames = 48;

    const onTick = () => {
      age++;
      const fadeIn = Math.min(age / fadeInFrames, 1);
      const fadeOut = Math.min((maxAge - age) / fadeOutFrames, 1);
      const alpha = Math.max(0, Math.min(fadeIn, fadeOut));
      const pulse = 0.98 + Math.sin(age * 0.08) * 0.025;

      container.alpha = alpha;
      cog.rotation += 0.024;
      cog.scale.set(pulse);
      shadow.scale.set(pulse);
      shadow.alpha = 0.65 * alpha;

      halo.clear();
      halo.lineStyle(3, yellow, 0.22 * alpha);
      halo.drawCircle(0, 0, cogRadius * (1.55 + Math.sin(age * 0.06) * 0.08));
      halo.lineStyle(1, 0xffffff, 0.18 * alpha);
      halo.drawCircle(0, 0, cogRadius * 1.18);

      if (age >= maxAge) {
        graph.app.ticker.remove(onTick);
        container.destroy({ children: true });
      }
    };

    graph.app.ticker.add(onTick);
  }
}
