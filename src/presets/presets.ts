// Presets: a ready-made group of nodes that node search adds in one go,
// spread out so every node can be changed. Kept free of graph code so it can be
// tested on its own; insertPreset.ts puts one into the graph.
//
// Each preset is one self-contained JSON file (see PresetFile): what it is
// called, how it connects, and the steps that build it as the AI tools take
// them: add these nodes, set these values, connect these sockets, lay out
// these pages. Only what differs from a node just added is set, so a preset follows a changed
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
// Auto layout stacks the parts of a preset that are not wired to each other
// in the order their first node is added, so add the part to show on top
// first, such as a template's nodes before its list.
// The jest test checks that every step refers to nodes the preset adds.
import { templateSocketName } from '../utils/constants_shared';
import settingsFormData from './settingsForm.json';
import appCardData from './appCard.json';
import statCardData from './statCard.json';
import atprotoRecordsData from './atprotoRecords.json';
import liveWordsData from './liveWords.json';

/** One AI tool call, with nodes named by their preset id. */
export interface PresetStep {
  tool: string;
  input: Record<string, unknown>;
}

export const PRESET_DATA_VERSION = 1;

export interface PresetSocketRef {
  nodeId: string;
  socket: string;
}

/** A preset file: everything a preset is, so one can come from anywhere. */
export interface PresetFile {
  // of this format
  version: number;
  // unique among presets; node search lists it as "preset:<id>"
  id: string;
  name: string;
  description: string;
  // the first one is its group in node search
  tags: string[];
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
  steps: PresetStep[];
}

export interface Preset extends PresetFile {
  // what node search lists it under, kept apart from node type keys
  key: string;
}

export const PRESET_KEY_PREFIX = 'preset:';

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';
const isSocketRef = (value: unknown): boolean =>
  value === undefined ||
  (typeof value === 'object' &&
    value !== null &&
    isText((value as PresetSocketRef).nodeId) &&
    isText((value as PresetSocketRef).socket));
const isTextList = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && value.every(isText));

/**
 * A preset from its file, or an error naming what is wrong with it. Steps are
 * only checked for their shape: whether they work shows when they run.
 */
export function parsePreset(file: unknown): Preset {
  const data = (file ?? {}) as Partial<PresetFile>;
  const problem = (what: string) =>
    new Error(`Preset ${data.id ?? '(no id)'}: ${what}`);
  if (data.version !== PRESET_DATA_VERSION) {
    throw problem(`version ${data.version} is not ${PRESET_DATA_VERSION}`);
  }
  if (!isText(data.id) || !isText(data.name) || !isText(data.description)) {
    throw problem('needs an id, a name and a description');
  }
  if (!Array.isArray(data.tags) || data.tags.length === 0) {
    throw problem('needs tags');
  }
  if (!isTextList(data.tags)) throw problem('tags must be text');
  if (!isSocketRef(data.input) || !isSocketRef(data.output)) {
    throw problem('input and output need a nodeId and a socket');
  }
  if (!isTextList(data.sampleNodeIds) || !isTextList(data.namedNodeIds)) {
    throw problem('sampleNodeIds and namedNodeIds must be lists of ids');
  }
  if (data.pageNodeId !== undefined && !isText(data.pageNodeId)) {
    throw problem('pageNodeId must be an id');
  }
  if (
    !Array.isArray(data.steps) ||
    !data.steps.every(
      (step) =>
        isText(step?.tool) &&
        typeof step.input === 'object' &&
        step.input !== null,
    )
  ) {
    throw problem('every step needs a tool and an input');
  }
  return { ...(data as PresetFile), key: `${PRESET_KEY_PREFIX}${data.id}` };
}

export const PRESETS: Preset[] = [
  settingsFormData,
  appCardData,
  statCardData,
  atprotoRecordsData,
  liveWordsData,
].map(parsePreset);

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
  const kept = preset.steps.filter((step) =>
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
