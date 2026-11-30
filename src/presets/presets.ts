// Presets: a ready-made group of nodes that node search adds in one go,
// spread out so every node can be changed. Kept free of graph code so it can be
// tested on its own; GraphClass.insertPreset puts one into the graph.
//
// A preset is the steps that build it, as the AI tools take them: add these
// nodes, set these values, connect these sockets, lay out these pages. Only
// what differs from a node just added is set, so a preset follows a changed
// default, and pages are laid out in set_surface_layout's short format. The
// nodes are placed by auto layout when the preset is added. Steps run in
// order, which matters in a few places:
// - a widget is connected to its page before its "<name> visible" input is
//   wired or the page's layout names it
// - a template's parameters are wired in order, as each appears once the one
//   before it is used
// - a list's "Template" is set after its template's parameters are wired, and
//   its "<parameter> from" inputs after that, as setting it creates them
// To change a preset, edit its steps. They are a Replay node's script without
// the delays, so pasting the "steps" list into a Replay node's Script plays
// them back to watch, and its Record writes new steps in the same form.
// The jest test checks that every step refers to nodes the preset adds.
import { templateSocketName } from '../utils/constants_shared';
import settingsFormData from './settingsForm.json';
import appCardData from './appCard.json';
import statCardData from './statCard.json';

/** One AI tool call, with nodes named by their preset id. */
export interface PresetStep {
  tool: string;
  input: Record<string, unknown>;
}

export interface PresetData {
  // of the step format
  version: number;
  steps: PresetStep[];
}

export const PRESET_DATA_VERSION = 1;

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
  data: PresetData;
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
    data: settingsFormData,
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
    data: appCardData,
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
    data: statCardData,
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

// the inputs of a step that name a node, at any depth: a page layout names its
// widgets as "widget"
const NODE_ID_KEYS = ['node_id', 'from_node', 'to_node', 'widget'];

/** Every node id a step refers to. */
export const getStepNodeIds = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(getStepNodeIds);
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) =>
      NODE_ID_KEYS.includes(key) && typeof item === 'string'
        ? [item]
        : key === 'node_ids' && Array.isArray(item)
          ? item.filter((id): id is string => typeof id === 'string')
          : getStepNodeIds(item),
    );
  }
  return [];
};

const withNodeIds = (value: unknown, ids: Record<string, string>): unknown => {
  if (Array.isArray(value)) return value.map((item) => withNodeIds(item, ids));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        NODE_ID_KEYS.includes(key) && typeof item === 'string'
          ? (ids[item] ?? item)
          : key === 'node_ids' && Array.isArray(item)
            ? item.map((id) => ids[id] ?? id)
            : withNodeIds(item, ids),
      ]),
    );
  }
  return value;
};

/** The ids of the nodes a preset adds, in the order it adds them. */
export const getPresetNodeIds = (steps: PresetStep[]): string[] =>
  steps
    .filter((step) => step.tool === 'add_node')
    .map((step) => String(step.input.node_id));

export interface PreparedPreset {
  steps: PresetStep[];
  // preset node id -> id in the graph
  ids: Record<string, string>;
}

/**
 * The preset's steps, ready to run: every node gets a new id, so the preset
 * can be added however often, and each named node gets a name of its own.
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
  const kept = preset.data.steps.filter((step) =>
    getStepNodeIds(step.input).every((id) => !skipped.has(id)),
  );

  const ids: Record<string, string> = {};
  getPresetNodeIds(kept).forEach((id) => (ids[id] = newId()));

  // placements refer to a template by its name
  const names: Record<string, string> = {};
  const taken = new Set(takenNames);
  const named = new Set(preset.namedNodeIds ?? []);
  kept.forEach((step) => {
    if (
      step.tool === 'set_node_name' &&
      named.has(String(step.input.node_id))
    ) {
      const name = uniqueName(String(step.input.name), taken);
      taken.add(name);
      names[String(step.input.name)] = name;
    }
  });

  const steps = kept.map((step) => {
    const input = withNodeIds(step.input, ids) as Record<string, unknown>;
    if (
      step.tool === 'set_node_name' &&
      named.has(String(step.input.node_id))
    ) {
      input.name = names[String(step.input.name)];
    }
    if (
      step.tool === 'set_socket_value' &&
      input.socket_name === templateSocketName &&
      typeof input.value === 'string' &&
      names[input.value] !== undefined
    ) {
      input.value = names[input.value];
    }
    return { tool: step.tool, input };
  });
  return { steps, ids };
}

/** Tags of every preset, so node search can filter on them. */
export const getPresetTagNames = (): string[] => [
  ...new Set(PRESETS.flatMap((preset) => preset.tags)),
];
