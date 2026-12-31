// Puts a preset into a graph: runs its steps with the AI's tools as one undo
// step, then lays its nodes out. The graph only routes a preset picked in node
// search here; what a preset is lives in presets.ts.
import * as PIXI from 'pixi.js';
import { hri } from 'human-readable-ids';
import type PPGraph from '../classes/GraphClass';
import type PPNode from '../classes/NodeClass';
import type PPSocket from '../classes/SocketClass';
import {
  ActionHandler,
  ACTIONS,
  PNPAction,
  ResizeNodeActionArgs,
} from '../classes/Action';
import InterfaceController from '../InterfaceController';
import { Preset, preparePreset } from './presets';

// a preset is added quietly, without spinners or moving the camera
const PRESET_CALLER = {
  source: 'human' as const,
  quiet: true,
  keepCamera: true,
};

/**
 * Adds a preset by running its steps with the AI's tools, as one undo step,
 * and lets auto layout place its nodes from position. A wire dragged out of
 * a socket connects to the preset, and when it brings the data the preset's
 * sample is left out.
 */
export async function insertPreset(
  graph: PPGraph,
  preset: Preset,
  position: PIXI.PointData,
  fromSocket?: PPSocket,
): Promise<PPNode[]> {
  // the tools need the graph, so they load once it exists
  const { TailrmadeMCPServer } = await import('../services/TailrmadeMCPServer');
  const target = fromSocket?.isOutput() ? preset.input : preset.output;
  const { steps, ids } = preparePreset(preset, {
    newId: () => hri.random(),
    takenNames: Object.values(graph.nodes).map((node) => node.nodeName),
    withoutSamples: Boolean(fromSocket?.isOutput() && preset.input),
  });
  // a page that was removed since no longer counts
  const isPage = (id?: string | null) => Boolean(id && graph.nodes[id]);
  const hadPage = isPage(graph.defaultUISurfaceNodeId);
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
        .map((id) => graph.nodes[id])
        .filter(Boolean);
      await layOutPreset(graph, nodes, position);

      const node = target && graph.nodes[ids[target.nodeId]];
      if (fromSocket && node) {
        if (fromSocket.isOutput()) {
          const input = node.getInputSocketByName(target.socket);
          if (input) await graph.perform_action_Connect(fromSocket, input);
        } else {
          const output = node.getOutputSocketByName(target.socket);
          if (output) await graph.perform_action_Connect(output, fromSocket);
        }
      }
      return nodes;
    },
  );

  // the first surface added would otherwise become the page, which may be
  // a template's body
  const page = preset.pageNodeId && graph.nodes[ids[preset.pageNodeId]];
  if (page) {
    if (!hadPage) graph.defaultUISurfaceNodeId = page.id;
    if (!wasShowingPage) InterfaceController.showSurface(page.id);
  }
  return added;
}

// auto layout from position, kept as actions so a redo puts it back
async function layOutPreset(
  graph: PPGraph,
  nodes: PPNode[],
  position: PIXI.PointData,
): Promise<void> {
  const before = nodes.map((node) => ({
    position: new PIXI.Point(node.x, node.y),
    width: node.nodeWidth,
    height: node.nodeHeight,
  }));
  await graph.selection.autoAlignNodes(nodes);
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
