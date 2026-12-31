import { PNPAction } from '../classes/Action';
import { ACTIONS } from '../classes/Action';
import { AddNodeActionArgs } from '../classes/Action';
import PPGraph from '../classes/GraphClass';
import PPLink from '../classes/LinkClass';
import PPNode from '../classes/NodeClass';
import InterfaceController from '../InterfaceController';
import { hri } from 'human-readable-ids';
import {
  ExecuteMacro,
  Macro,
  MACRO_PARAMETER_PREFIX_NAME,
  macroNameName,
  macroOutputName,
} from '../nodes/macro/macro';
import { perform_action_connectNodeToSocket } from '../utils/utils';
import {
  templateOutputPrefixName,
  templateParameterPrefixName,
  templateSocketName,
  templateUISocketName,
} from '../utils/constants_shared';
import { SOCKET_NAME_DASHBOARD_CONTENT } from '../utils/layoutableHelpers';
import { isSurfaceNode } from '../utils/interfaces';
import type { UITemplate } from '../nodes/layout/uiTemplateNode';
import { DeferredReactType } from '../nodes/datatypes/deferredHtmlType';
import type { PlaceTemplate } from '../nodes/layout/uiTemplate';
import { getNodesBounds } from '../pixi/utils-pixi';
import * as PIXI from 'pixi.js';
import { groupNodes, ungroupNodes } from '../classes/groups/groupActions';

export async function groupSelection(): Promise<void> {
  try {
    await groupNodes(PPGraph.currentGraph.selection.selectedNodes);
  } catch (error) {
    InterfaceController.showSnackBar((error as Error).message);
  }
}

export async function ungroupSelection(): Promise<void> {
  await ungroupNodes(PPGraph.currentGraph.selection.selectedNodes);
}

interface PreviousConnection {
  sourceNodeId: string;
  sourceSocketName: string;
  targetNodeId: string;
  targetSocketName: string;
}

function connectionIntoPreviousConnection(link: PPLink): PreviousConnection {
  return {
    sourceNodeId: link.getSource().getNode().id,
    sourceSocketName: link.getSource().name,
    targetNodeId: link.getTarget().getNode().id,
    targetSocketName: link.getTarget().name,
  };
}

// TODO properly actionize
export async function extractSelectionToMacro(selectedNodes: PPNode[]) {
  if (selectedNodes.length === 0) {
    InterfaceController.showSnackBar(
      'Cannot extract empty selection to macro! How did you even do this?',
    );
    return;
  }

  const nodeIDs = selectedNodes.map((node) => node.id);

  let connectionsHeadingIntoMacro = selectedNodes
    .map((node) => node.getAllInputSockets())
    .flat()
    .map((socket) => socket.links)
    .flat()
    .filter((link) => !nodeIDs.includes(link.getSource().getNode().id));

  const connectionsHeadingOutofMacro = selectedNodes
    .map((node) => node.outputSocketArray)
    .flat()
    .map((socket) => socket.links)
    .flat()
    .filter((link) => !nodeIDs.includes(link.getTarget().getNode().id));

  const previousInputs = connectionsHeadingIntoMacro.map(
    connectionIntoPreviousConnection,
  );
  const previousOutputs = connectionsHeadingOutofMacro.map(
    connectionIntoPreviousConnection,
  );

  if (previousOutputs.length > 1) {
    InterfaceController.showSnackBar(
      'Lazy developer alert, only one output socket allowed in automatically created macros for the moment, try simplifying the selection to only end up with one output',
    );
    return;
  }

  const firstNode = selectedNodes[0];

  const refID2 = hri.random();
  const args2: AddNodeActionArgs = new AddNodeActionArgs(
    'Macro',
    new PIXI.Point(firstNode.x, firstNode.y - 1000),
    refID2,
  );
  await PNPAction(ACTIONS.ADD_NODE, args2, args2);

  const macro = PPGraph.currentGraph.nodes[refID2] as Macro;

  const mapOfNodeSocketToParameterPosition: Map<string, number> = new Map();

  let currentIndex = 1;
  for (let i = 0; i < previousInputs.length; i++) {
    const previous = previousInputs[i];
    let indexToUse = currentIndex;
    const currentKey = previous.sourceNodeId + previous.sourceSocketName;
    if (mapOfNodeSocketToParameterPosition.has(currentKey)) {
      indexToUse = mapOfNodeSocketToParameterPosition.get(currentKey)!;
    } else {
      mapOfNodeSocketToParameterPosition.set(currentKey, currentIndex);
      indexToUse = currentIndex;
      currentIndex++;
    }

    const targetSocket = selectedNodes
      .find((node) => node.id === previous.targetNodeId)!
      .getInputSocketByName(previous.targetSocketName);
    await PPGraph.currentGraph.perform_action_Disconnect(targetSocket.links[0]);
    await PPGraph.currentGraph.perform_action_Connect(
      macro.getOutputSocketByName(
        MACRO_PARAMETER_PREFIX_NAME + ' ' + indexToUse.toString(),
      ),
      targetSocket,
    );
  }

  if (previousOutputs.length > 0) {
    const previous = previousOutputs[0];
    await perform_action_connectNodeToSocket(
      selectedNodes
        .find((node) => node.id === previous.sourceNodeId)!
        .getOutputSocketByName(previous.sourceSocketName),
      macro,
    );
  }
  const selectionBounds = getNodesBounds(selectedNodes);

  const selectionCenterX = selectionBounds.x + selectionBounds.width / 2;
  const selectionCenterY = selectionBounds.y + selectionBounds.height / 2;

  const name = macro.setNodeName('Extracted Macro');

  const refID = hri.random();
  const args: AddNodeActionArgs = new AddNodeActionArgs(
    'ExecuteMacro',
    new PIXI.Point(selectionCenterX, selectionCenterY),
    refID,
  );
  await PNPAction(ACTIONS.ADD_NODE, args, args);
  const executor = PPGraph.currentGraph.nodes[refID] as ExecuteMacro;

  executor.setInputData(macroNameName, name);
  executor.calledMacroUpdatedMeta();

  for (let i = 0; i < previousInputs.length; i++) {
    const prevNode = PPGraph.currentGraph.nodes[previousInputs[i].sourceNodeId];
    const previousSourceSocket = prevNode.getOutputSocketByName(
      previousInputs[i].sourceSocketName,
    );
    const indexToUse = mapOfNodeSocketToParameterPosition.get(
      previousInputs[i].sourceNodeId + previousInputs[i].sourceSocketName,
    )!;
    const executeMacroSocketName =
      MACRO_PARAMETER_PREFIX_NAME + ' ' + indexToUse.toString();

    const target = executor.getInputSocketByName(executeMacroSocketName);
    await PPGraph.currentGraph.perform_action_Connect(
      previousSourceSocket,
      target,
    );
  }

  // only one output possible for now TODO improve
  if (previousOutputs.length > 0) {
    const previousInputSocket = PPGraph.currentGraph.nodes[
      previousOutputs[0].targetNodeId
    ].getInputSocketByName(previousOutputs[0].targetSocketName);

    await PPGraph.currentGraph.perform_action_Disconnect(
      previousInputSocket.links[0],
    );
    await PPGraph.currentGraph.perform_action_Connect(
      executor.getOutputSocketByName(macroOutputName),
      previousInputSocket,
    );
  }
  executor.deOverlap();

  // Move selection up a bit from center
  await PPGraph.currentGraph.selection.moveSelection(
    0,
    -selectionBounds.height - 500,
  );

  await PPGraph.currentGraph.selection.autoAlignNodes(
    PPGraph.currentGraph.selection.selectedNodes.concat([macro]),
  );
}

// a link carrying UI onto a page, whatever the socket is called
const isUILink = (link: PPLink) =>
  link.getSource().dataType instanceof DeferredReactType;

/**
 * Wraps the selected widgets (and UI pages) into a new UI template and shows it
 * where they were through a "UI template instance". The macro counterpart is
 * extractSelectionToMacro:
 * - a single selected page that holds the rest becomes the template's body,
 *   otherwise a new page combines whatever isn't already on a selected page
 * - data coming in from outside the selection becomes a parameter
 * - data going out of the selection becomes an output
 * - the outside pages the selection was shown on show the instance instead
 */
// TODO properly actionize
export async function extractSelectionToUITemplate(selectedNodes: PPNode[]) {
  const nodeIDs = selectedNodes.map((node) => node.id);
  const isSelected = (node: PPNode) => nodeIDs.includes(node.id);

  // what is shown on a page, but not on one inside the selection
  const roots = selectedNodes.filter((node) => {
    const reactUI = node.isLayoutable()
      ? node.getOutputSocketByName(SOCKET_NAME_DASHBOARD_CONTENT)
      : undefined;
    return (
      reactUI !== undefined &&
      !reactUI.links.some((link) => isSelected(link.getTarget().getNode()))
    );
  });
  if (roots.length === 0) {
    InterfaceController.showSnackBar(
      'Select at least one widget or UI page to turn into a UI template',
    );
    return;
  }

  const outgoingLinks = selectedNodes
    .flatMap((node) => node.outputSocketArray)
    .flatMap((socket) => socket.links)
    .filter((link) => !isSelected(link.getTarget().getNode()));

  // shown on an outside page: the instance takes over these
  const previousUITargets = outgoingLinks
    .filter(isUILink)
    .map(connectionIntoPreviousConnection);
  const previousOutputs = outgoingLinks
    .filter((link) => !isUILink(link))
    .map(connectionIntoPreviousConnection);
  // a widget placed on a selected page from outside stays as it is
  const previousInputs = selectedNodes
    .flatMap((node) => node.getAllInputSockets())
    .flatMap((socket) => socket.links)
    .filter(
      (link) => !isSelected(link.getSource().getNode()) && !isUILink(link),
    )
    .map(connectionIntoPreviousConnection);

  const selectionBounds = getNodesBounds(selectedNodes);
  const selectionCenterX = selectionBounds.x + selectionBounds.width / 2;
  const selectionCenterY = selectionBounds.y + selectionBounds.height / 2;

  const templateID = hri.random();
  const templateArgs = new AddNodeActionArgs(
    'UITemplate',
    new PIXI.Point(selectionBounds.x, selectionBounds.y - 1000),
    templateID,
  );
  await PNPAction(ACTIONS.ADD_NODE, templateArgs, templateArgs);
  const template = PPGraph.currentGraph.nodes[templateID] as UITemplate;
  const name = template.setNodeName('Extracted template');

  // the body: the one selected page holding everything, or a new one
  let body: PPNode;
  let addedNodes: PPNode[] = [template];
  if (roots.length === 1 && isSurfaceNode(roots[0])) {
    body = roots[0];
  } else {
    const surfaceID = hri.random();
    const surfaceArgs = new AddNodeActionArgs(
      'UISurfaceNode',
      new PIXI.Point(
        selectionBounds.x + selectionBounds.width + 200,
        selectionBounds.y,
      ),
      surfaceID,
    );
    await PNPAction(ACTIONS.ADD_NODE, surfaceArgs, surfaceArgs);
    body = PPGraph.currentGraph.nodes[surfaceID];
    addedNodes = [template, body];
    roots.sort((nodeA, nodeB) => nodeA.y - nodeB.y);
    for (const node of roots) {
      await perform_action_connectNodeToSocket(
        node.getOutputSocketByName(SOCKET_NAME_DASHBOARD_CONTENT),
        body,
      );
    }
  }
  await PPGraph.currentGraph.perform_action_Connect(
    body.getOutputSocketByName(SOCKET_NAME_DASHBOARD_CONTENT),
    template.getInputSocketByName(templateUISocketName),
  );

  // one parameter per outside source, however many inputs it feeds
  const parameterIndexBySource = new Map<string, number>();
  for (const previous of previousInputs) {
    const key = previous.sourceNodeId + previous.sourceSocketName;
    if (!parameterIndexBySource.has(key)) {
      parameterIndexBySource.set(key, parameterIndexBySource.size + 1);
    }
    const targetSocket = PPGraph.currentGraph.nodes[
      previous.targetNodeId
    ].getInputOrTriggerSocketByName(previous.targetSocketName);
    // connecting replaces the outside link
    await PPGraph.currentGraph.perform_action_Connect(
      template.getOutputSocketByName(
        `${templateParameterPrefixName} ${parameterIndexBySource.get(key)}`,
      ),
      targetSocket,
    );
  }

  // one output per inside source, however many outside inputs it feeds
  const outputIndexBySource = new Map<string, number>();
  for (const previous of previousOutputs) {
    const key = previous.sourceNodeId + previous.sourceSocketName;
    if (!outputIndexBySource.has(key)) {
      outputIndexBySource.set(key, outputIndexBySource.size + 1);
      await PPGraph.currentGraph.perform_action_Connect(
        PPGraph.currentGraph.nodes[previous.sourceNodeId].getOutputSocketByName(
          previous.sourceSocketName,
        ),
        template.getInputSocketByName(
          `${templateOutputPrefixName} ${outputIndexBySource.size}`,
        ),
      );
    }
  }

  const placementID = hri.random();
  const placementArgs = new AddNodeActionArgs(
    'PlaceTemplate',
    new PIXI.Point(selectionCenterX, selectionCenterY),
    placementID,
  );
  await PNPAction(ACTIONS.ADD_NODE, placementArgs, placementArgs);
  const placement = PPGraph.currentGraph.nodes[placementID] as PlaceTemplate;
  placement.setInputData(templateSocketName, name);
  placement.updateTemplateSockets();

  for (const [key, index] of parameterIndexBySource) {
    const previous = previousInputs.find(
      (input) => input.sourceNodeId + input.sourceSocketName === key,
    )!;
    await PPGraph.currentGraph.perform_action_Connect(
      PPGraph.currentGraph.nodes[previous.sourceNodeId].getOutputSocketByName(
        previous.sourceSocketName,
      ),
      placement.getInputSocketByName(`${templateParameterPrefixName} ${index}`),
    );
  }

  for (const previous of previousOutputs) {
    const index = outputIndexBySource.get(
      previous.sourceNodeId + previous.sourceSocketName,
    );
    await PPGraph.currentGraph.perform_action_Connect(
      placement.getOutputSocketByName(`${templateOutputPrefixName} ${index}`),
      PPGraph.currentGraph.nodes[
        previous.targetNodeId
      ].getInputOrTriggerSocketByName(previous.targetSocketName),
    );
  }

  // The instance takes the first slot the selection had on each outside page,
  // so it keeps that slot's place in the layout; the other slots go.
  const takenOverPages = new Set<string>();
  for (const previous of previousUITargets) {
    const targetSocket = PPGraph.currentGraph.nodes[
      previous.targetNodeId
    ].getInputSocketByName(previous.targetSocketName);
    if (!targetSocket) {
      continue;
    }
    if (takenOverPages.has(previous.targetNodeId)) {
      if (targetSocket.links[0]) {
        await PPGraph.currentGraph.perform_action_Disconnect(
          targetSocket.links[0],
        );
      }
    } else {
      takenOverPages.add(previous.targetNodeId);
      await PPGraph.currentGraph.perform_action_Connect(
        placement.getOutputSocketByName(SOCKET_NAME_DASHBOARD_CONTENT),
        targetSocket,
      );
    }
  }

  placement.deOverlap();
  await placement.executeOptimizedChain();

  // move the selection up out of the way, as extracting a macro does
  await PPGraph.currentGraph.selection.moveSelection(
    0,
    -selectionBounds.height - 500,
  );
  await PPGraph.currentGraph.selection.autoAlignNodes(
    PPGraph.currentGraph.selection.selectedNodes.concat(addedNodes),
  );
}
