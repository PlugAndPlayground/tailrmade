// Presets: a ready-made group of nodes that node search adds in one go,
// spread out so every node can be changed. Kept free of graph code so it can be
// tested on its own; GraphClass.insertPreset puts one into the graph.
//
// A preset's data is a node selection as the app copies it, its ids renamed to
// short ones that are never part of each other. settingsForm.json comes from
// the "Settings form" draft app in tailrmade-library: to change it, edit the
// nodes in the app, copy them and replace the file, keeping those ids. The
// card presets are built by tests/frontend/cypress/e2e/parallelizable/
// buildPresets.cy.ts, which says how to run it. The jest test checks the ids,
// links, layout and graph version of every preset.
import type { SerializedSelection } from '../utils/interfaces';
import { templateSocketName } from '../utils/constants_shared';
import settingsFormData from './settingsForm.json';
import appCardData from './appCard.json';
import statCardData from './statCard.json';

export interface PresetSocketRef {
  nodeId: string;
  socket: string;
}

export interface Preset {
  // what node search lists it under, kept apart from node type keys
  key: string;
  name: string;
  description: string;
  // the first one is its group in node search
  tags: string[];
  data: SerializedSelection;
  // where a wire dragged out of an output lands, and where one dragged out of
  // an input comes from
  input?: PresetSocketRef;
  output?: PresetSocketRef;
  // sample nodes left out when a wire brings the data instead
  sampleNodeIds?: string[];
  // a page showing what the preset makes; it becomes the app's page when the
  // graph has none yet, so a preset template's body never does
  pageNodeId?: string;
  // nodes referenced by name rather than by id, as a UI template is: each gets
  // a name no node in the graph has yet, and every "Template" input holding
  // its name follows
  namedNodeIds?: string[];
}

export const PRESET_KEY_PREFIX = 'preset:';

export const PRESETS: Preset[] = [
  {
    key: `${PRESET_KEY_PREFIX}settingsform`,
    name: 'Settings form',
    description:
      'A form for any JSON: a field per value that suits its type, headings for nested groups, and the edited JSON out',
    tags: ['Preset', 'Layout', 'Template', 'Form', 'Settings', 'Properties'],
    data: settingsFormData as unknown as SerializedSelection,
    input: { nodeId: 'sf-list', socket: 'Items' },
    output: { nodeId: 'sf-list', socket: 'Output' },
    sampleNodeIds: ['sf-sample'],
    pageNodeId: 'sf-page',
    namedNodeIds: ['sf-template'],
  },
  {
    key: `${PRESET_KEY_PREFIX}appcard`,
    name: 'App card',
    description:
      'A grid of cards with a picture, a title and a description, one per item, for showcasing apps or anything else',
    tags: ['Preset', 'Layout', 'Template', 'Card', 'Gallery', 'Image'],
    data: appCardData as unknown as SerializedSelection,
    input: { nodeId: 'ac-list', socket: 'Items' },
    sampleNodeIds: ['ac-sample'],
    pageNodeId: 'ac-page',
    namedNodeIds: ['ac-template'],
  },
  {
    key: `${PRESET_KEY_PREFIX}statcard`,
    name: 'Stat card',
    description:
      'A row of dashboard cards with a large number, a label, a caption and an optional progress bar, one per item',
    tags: ['Preset', 'Layout', 'Template', 'Card', 'Dashboard', 'Stats'],
    data: statCardData as unknown as SerializedSelection,
    input: { nodeId: 'st-list', socket: 'Items' },
    sampleNodeIds: ['st-sample'],
    pageNodeId: 'st-page',
    namedNodeIds: ['st-template'],
  },
];

export function getPreset(key: string | undefined): Preset | undefined {
  return key === undefined
    ? undefined
    : PRESETS.find((preset) => preset.key === key);
}

const uniqueName = (wanted: string, taken: Set<string>): string => {
  let name = wanted;
  for (let n = 2; taken.has(name); n++) {
    name = `${wanted} ${n}`;
  }
  return name;
};

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface PreparedPreset {
  data: SerializedSelection;
  // preset node id -> id in the graph
  ids: Record<string, string>;
}

/**
 * The preset's nodes, ready to paste: every id is new, so surface layouts and
 * groups keep pointing at the right nodes however often it is added, and each
 * named node gets a name of its own.
 */
export function preparePreset(
  preset: Preset,
  {
    newId,
    takenNames,
    withoutSamples = false,
  }: {
    newId: () => string;
    takenNames: Iterable<string>;
    withoutSamples?: boolean;
  },
): PreparedPreset {
  const skipped = new Set(withoutSamples ? (preset.sampleNodeIds ?? []) : []);
  const source: SerializedSelection = {
    version: preset.data.version,
    nodes: preset.data.nodes.filter((node) => !skipped.has(node.id)),
    links: preset.data.links.filter(
      (link) =>
        !skipped.has(link.sourceNodeId) && !skipped.has(link.targetNodeId),
    ),
    groups: (preset.data.groups ?? []).map((group) => ({
      ...group,
      nodeIds: group.nodeIds.filter((id) => !skipped.has(id)),
    })),
  };

  const ids: Record<string, string> = {};
  [
    ...source.nodes.map((node) => node.id),
    ...(source.groups ?? []).map((group) => group.id),
  ].forEach((id) => (ids[id] = newId()));

  // Ids also sit inside socket values (a surface's layout refers to its
  // widgets as NODE_<id> and SOCKET_<id>::...), so replace them in the text.
  // Longest first, and only where no id character follows, so one id never
  // rewrites part of another.
  let text = JSON.stringify(source);
  Object.keys(ids)
    .sort((a, b) => b.length - a.length)
    .forEach((id) => {
      text = text.replace(
        new RegExp(`${escapeRegExp(id)}(?![\\w-])`, 'g'),
        ids[id],
      );
    });
  const data: SerializedSelection = JSON.parse(text);

  const taken = new Set(takenNames);
  (preset.namedNodeIds ?? []).forEach((presetId) => {
    const node = data.nodes.find((candidate) => candidate.id === ids[presetId]);
    if (!node?.name) {
      return;
    }
    const oldName = node.name;
    const name = uniqueName(oldName, taken);
    taken.add(name);
    node.name = name;
    // placements refer to a template by its name
    data.nodes.forEach((other) =>
      other.socketArray.forEach((socket) => {
        if (
          socket.socketType !== 'out' &&
          socket.name === templateSocketName &&
          socket.data === oldName
        ) {
          socket.data = name;
        }
      }),
    );
  });
  return { data, ids };
}

/** Tags of every preset, so node search can filter on them. */
export const getPresetTagNames = (): string[] => [
  ...new Set(PRESETS.flatMap((preset) => preset.tags)),
];
