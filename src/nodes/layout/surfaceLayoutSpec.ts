// Simplified layout spec for UI pages, and the compiler/decompiler between
// it and the raw craft tree (SerializedCraftTree). This is the only shape the
// AI agent ever sees or writes - it never reads or writes the craft tree
// directly (see MCP tools inspect_surface / set_surface_layout).
//
// Keep this module free of React and node-class imports (like surfaceTree.ts)
// so it stays importable from a node/jest environment.
import { UNSET_VALUE } from '../../utils/constants';
import {
  containerName,
  DynamicWidgetName,
  RootName,
} from '../../utils/constants_shared';
import { normalizeDimensionProps } from '../../utils/cssDimensions';
import { INHERIT_COLOR, TRANSPARENT_COLOR } from '../../utils/themeColors';
import {
  CONTAINER_EMPHASES,
  CONTAINER_TONES,
  ContainerEmphasis,
  ContainerTone,
  DEFAULT_CONTAINER_TONE,
  DEFAULT_CONTAINER_EMPHASIS,
} from '../../utils/theme/emphasis';
import {
  dynamicWidgetDefaultProps,
  rootProps,
  SerializedCraftItem,
  SerializedCraftTree,
} from '../../utils/surfaceTree';
import {
  normalizeTextProps,
  STATIC_TEXT_DEFAULT_WIDTH,
  staticTextWidth,
  TEXT_ALIGNMENTS,
  TEXT_TONES,
  TEXT_VARIANTS,
  TextAlignment,
  textDefaultProps,
  TextTone,
  TextVariant,
} from '../../text/model';

// must match Container.craft.props (getDefaultWidgetLayoutValue() in
// widgetLayoutType.tsx) - kept as a plain data literal here rather than
// importing that module, which pulls in React (WidgetLayoutWidget).
// Exceptions: mobileBehavior and background deliberately diverge, see the
// inline comments.

// mirrors surfaceSync.ts's getElementIdForNode/NODE_ELEMENT_PREFIX - not
// imported from there directly because surfaceSync.ts's own imports (Socket/
// PPNode types etc) transitively pull in node-class modules that break a
// React-free, node/jest-importable module like this one
const NODE_ELEMENT_PREFIX = 'NODE_';

function getElementIdForNode(nodeId: string): string {
  return `${NODE_ELEMENT_PREFIX}${nodeId}`;
}

// Copy the given keys from `source` into a fresh object, skipping any whose
// value is undefined - used to build prop overrides from optional spec fields.
function pickDefined<T extends object, K extends keyof T>(
  source: T,
  keys: readonly K[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  keys.forEach((key) => {
    if (source[key] !== undefined) {
      result[key as string] = source[key];
    }
  });
  return result;
}

const containerDefaultPropsForSpec = {
  flexDirection: 'column',
  alignItems: 'flex-start',
  justifyContent: 'flex-start',
  width: '100%',
  height: 'auto',
  padding: [0, 0, 0, 0],
  minWidth: '80px',
  minHeight: UNSET_VALUE,
  maxWidth: UNSET_VALUE,
  maxHeight: UNSET_VALUE,
  gap: 0,
  background: TRANSPARENT_COLOR,
  color: INHERIT_COLOR,
  mobileBehavior: 'column',
  emphasis: DEFAULT_CONTAINER_EMPHASIS,
  tone: DEFAULT_CONTAINER_TONE,
  customStyles: {},
};

// ---------------------------------------------------------------------------
// Spec types
// ---------------------------------------------------------------------------

export type SurfaceLayoutColor = { r: number; g: number; b: number; a: number };
export interface SpecItemIdentity {
  id?: string;
}

export interface ContainerSpecItem extends SpecItemIdentity {
  direction: 'row' | 'column';
  children: SurfaceLayoutSpecItem[];
  gap?: number;
  // shorthand: a single number applies to all four sides, matching the
  // stored tree's [top, right, bottom, left] array
  padding?: number | [number, number, number, number];
  background?: SurfaceLayoutColor;
  width?: string;
  height?: string;
  align?: string;
  justify?: string;
  // what a 'row' container does on a narrow dashboard (< 600px):
  // 'column' (default) stacks the children vertically, 'wrap' lets them
  // wrap, 'row' keeps them side by side. No effect on 'column' containers.
  mobileBehavior?: 'row' | 'column' | 'wrap';
  // px width of the label column of every widget inside whose Label position
  // is Left (default 160), so a form's controls start at one edge
  labelWidth?: number;
  // how much the container stands out: 'subtle' tints it with the theme's
  // text color, 'strong' makes it a card. Follows light/dark on its own.
  emphasis?: ContainerEmphasis;
  tone?: ContainerTone;
  // advanced passthrough merged last into the compiled item's props - rarely
  // needed, only for props not otherwise exposed by this spec
  props?: Record<string, unknown>;
}

export interface TextSpecItem extends SpecItemIdentity {
  // Markdown - the item's content prop as it is
  text: string;
  variant?: TextVariant;
  tone?: TextTone;
  alignment?: TextAlignment;
  // '100%' (fill, the default) or 'auto' (hug)
  width?: string;
  props?: Record<string, unknown>;
}

export interface WidgetSpecItem extends SpecItemIdentity {
  // the source node id (a node with a ReactUI output) placed on the surface
  widget: string;
  showLabel?: boolean;
  collapsible?: boolean;
  collapsedByDefault?: boolean;
  width?: string;
  height?: string;
  props?: Record<string, unknown>;
}

export type SurfaceLayoutSpecItem =
  ContainerSpecItem | TextSpecItem | WidgetSpecItem;

export interface CompileSurfaceSpecResult {
  tree: SerializedCraftTree;
  warnings: string[];
}

export interface DecompileSurfaceTreeResult {
  root: ContainerSpecItem;
  unknownItems: string[];
}

// ---------------------------------------------------------------------------
// Item-kind guards
// ---------------------------------------------------------------------------

export function isContainerSpecItem(
  item: SurfaceLayoutSpecItem,
): item is ContainerSpecItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    'children' in item &&
    Array.isArray((item as ContainerSpecItem).children)
  );
}

export function isTextSpecItem(
  item: SurfaceLayoutSpecItem,
): item is TextSpecItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    typeof (item as TextSpecItem).text === 'string'
  );
}

export function isWidgetSpecItem(
  item: SurfaceLayoutSpecItem,
): item is WidgetSpecItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    typeof (item as WidgetSpecItem).widget === 'string'
  );
}

// ---------------------------------------------------------------------------
// Random id generation (matches craft's own nanoid(10) id shape closely
// enough for tree-key purposes: a 10-char alphanumeric string)
// ---------------------------------------------------------------------------

const ID_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function generateItemId(): string {
  let id = '';
  for (let i = 0; i < 10; i++) {
    id += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
  }
  return id;
}

// ---------------------------------------------------------------------------
// Padding helper
// ---------------------------------------------------------------------------

function normalizePadding(
  padding: unknown,
): [number, number, number, number] | undefined {
  if (typeof padding === 'number' && Number.isFinite(padding)) {
    return [padding, padding, padding, padding];
  }
  if (
    Array.isArray(padding) &&
    padding.length === 4 &&
    padding.every(
      (value) => typeof value === 'number' && Number.isFinite(value),
    )
  ) {
    return padding as [number, number, number, number];
  }
  return undefined;
}

const SPEC_PROPERTY_TO_CRAFT_PROP: Record<string, string> = {
  direction: 'flexDirection',
  gap: 'gap',
  padding: 'padding',
  background: 'background',
  width: 'width',
  height: 'height',
  minWidth: 'minWidth',
  minHeight: 'minHeight',
  maxHeight: 'maxHeight',
  align: 'alignItems',
  justify: 'justifyContent',
  mobileBehavior: 'mobileBehavior',
  labelWidth: 'labelWidth',
  emphasis: 'emphasis',
  tone: 'tone',
  showLabel: 'showLabel',
  collapsible: 'collapsible',
  collapsedByDefault: 'collapsedByDefault',
};

export const SPEC_PROPERTIES_BY_KIND: Record<
  'container' | 'text' | 'widget',
  string[]
> = {
  container: [
    'direction',
    'gap',
    'padding',
    'background',
    'width',
    'height',
    'minWidth',
    'minHeight',
    'maxHeight',
    'align',
    'justify',
    'mobileBehavior',
    'labelWidth',
    'emphasis',
    'tone',
  ],
  text: ['text', 'variant', 'tone', 'alignment', 'width'],
  widget: [
    'width',
    'height',
    'minWidth',
    'minHeight',
    'maxHeight',
    'showLabel',
    'collapsible',
    'collapsedByDefault',
  ],
};

const isLabelWidth = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const LABEL_WIDTH_WARNING = '"labelWidth" must be a positive number of px';

const CONTAINER_ENUMS: Record<string, readonly string[]> = {
  emphasis: CONTAINER_EMPHASES,
  tone: CONTAINER_TONES,
};

const TEXT_ENUMS: Record<string, readonly string[]> = {
  variant: TEXT_VARIANTS,
  tone: TEXT_TONES,
  alignment: TEXT_ALIGNMENTS,
};

// the craft props a text spec's fields stand for; invalid values are skipped
// with a warning rather than stored
function textSpecProps(
  spec: Record<string, unknown>,
  warnings: string[],
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  if (typeof spec.text === 'string') {
    props.content = spec.text;
  }
  // validated with the other dimensions by normalizeDimensionProps
  if (spec.width !== undefined) {
    props.width = spec.width;
  }
  Object.entries(TEXT_ENUMS).forEach(([key, allowed]) => {
    const value = spec[key];
    if (value === undefined) {
      return;
    }
    if (typeof value === 'string' && allowed.includes(value)) {
      props[key] = value;
    } else {
      warnings.push(
        `text: "${key}" must be one of ${allowed.join(', ')}, so ${JSON.stringify(value)} was ignored.`,
      );
    }
  });
  return props;
}

export interface ApplySpecPropertiesResult {
  props: Record<string, unknown>;
  applied: string[];
  warnings: string[];
}

/**
 * Patches spec properties onto one item's craft props, leaving everything else
 * untouched.
 */
export function applySpecProperties(
  props: Record<string, unknown>,
  values: Record<string, unknown>,
  kind: 'container' | 'text' | 'widget',
): ApplySpecPropertiesResult {
  const allowed = SPEC_PROPERTIES_BY_KIND[kind];
  const patched = { ...props };
  const applied: string[] = [];
  const warnings: string[] = [];

  for (const [name, value] of Object.entries(values)) {
    if (!allowed.includes(name)) {
      warnings.push(
        `"${name}" is not a property of a ${kind}. Valid properties: ${allowed.join(', ')}.`,
      );
      continue;
    }
    if (kind === 'text') {
      const textProps = textSpecProps({ [name]: value }, warnings);
      if (Object.keys(textProps).length > 0) {
        Object.assign(patched, textProps);
        applied.push(name);
      }
      continue;
    }
    const allowedValues =
      kind === 'container' ? CONTAINER_ENUMS[name] : undefined;
    if (allowedValues && !allowedValues.includes(value as string)) {
      warnings.push(`"${name}" must be ${allowedValues.join(' | ')}.`);
      continue;
    }
    if (name === 'labelWidth') {
      // null clears it, so the widgets fall back to their default
      if (value === null) {
        delete patched.labelWidth;
      } else if (isLabelWidth(value)) {
        patched.labelWidth = value;
      } else {
        warnings.push(`${LABEL_WIDTH_WARNING}, or null to clear it.`);
        continue;
      }
      applied.push(name);
      continue;
    }
    if (name === 'padding') {
      const normalized = normalizePadding(value);
      if (normalized === undefined) {
        warnings.push('"padding" must be a number or four numbers.');
        continue;
      }
      patched.padding = normalized;
      applied.push(name);
      continue;
    }
    patched[SPEC_PROPERTY_TO_CRAFT_PROP[name]] = value;
    applied.push(name);
  }

  return {
    props: normalizeDimensionProps(patched, kind, warnings, props),
    applied,
    warnings,
  };
}

/**
 * Finds the tree item an id refers to.
 *
 * A widget can also be named by the node feeding it, since that is the handle
 * the spec uses everywhere else and the one a caller is most likely to already
 * have from inspect_graph.
 */
export function findLayoutItemId(
  tree: SerializedCraftTree,
  item: string,
): string | undefined {
  if (tree[item]) {
    return item;
  }
  const elementId = getElementIdForNode(item);
  return Object.keys(tree).find((id) => tree[id]?.props?.id === elementId);
}

/** The item kind, as the spec vocabulary names it, or undefined if unknown. */
export function getSpecItemKind(
  resolvedName: string | undefined,
): 'container' | 'text' | 'widget' | undefined {
  if (resolvedName === containerName) return 'container';
  if (resolvedName === 'Text') return 'text';
  if (resolvedName === DynamicWidgetName) return 'widget';
  return undefined;
}

// ---------------------------------------------------------------------------
// compileSurfaceSpec
// ---------------------------------------------------------------------------

export function compileSurfaceSpec(
  spec: ContainerSpecItem,
  connectedWidgetNodeIds: Set<string>,
  // node-preferred widget props (each node's getWidgetProps(), supplied by
  // the caller because this module must stay node-class free) - the same
  // props the sync layer applies when it inserts a widget, so a widget added
  // via set_surface_layout looks identical to one added from the node header.
  // These are recomputed from the node on EVERY compile: the spec is fully
  // declarative, an omitted prop always means the (node's) default and never
  // a stale value from a previous call. Anything the user tweaked beyond that
  // must come back in explicitly through the spec, which decompileSurfaceTree
  // emits faithfully (see the props passthrough there).
  widgetPropsByNodeId?: Map<string, Record<string, unknown>>,
): CompileSurfaceSpecResult {
  if (!isContainerSpecItem(spec)) {
    throw new Error(
      'compileSurfaceSpec: the root of a surface layout spec must be a container ({direction, children})',
    );
  }

  const warnings: string[] = [];
  const tree: SerializedCraftTree = {};
  const seenWidgetIds = new Set<string>();
  const usedItemIds = new Set<string>([RootName]);

  // Keeps the id the caller sent so item identity survives a round trip.
  function resolveItemId(item: SpecItemIdentity, label: string): string {
    const wanted = item.id;
    if (typeof wanted === 'string' && wanted !== '') {
      if (!usedItemIds.has(wanted)) {
        usedItemIds.add(wanted);
        return wanted;
      }
      warnings.push(
        `${label}: id "${wanted}" is used more than once in this spec; a fresh id was generated for the later one.`,
      );
    }
    let generated = generateItemId();
    while (usedItemIds.has(generated)) {
      generated = generateItemId();
    }
    usedItemIds.add(generated);
    return generated;
  }

  function buildContainerItem(
    item: ContainerSpecItem,
    parent: string | undefined,
    defaults: Record<string, unknown>,
  ): { id: string; craftItem: SerializedCraftItem } {
    const id =
      parent === undefined ? RootName : resolveItemId(item, 'container');
    const isRoot = id === RootName;

    const overrides: Record<string, unknown> = {};
    if (item.direction !== undefined) {
      // ROOT is the page shell (centered, max-width, vertically scrolling) and
      // the renderer always lays it out as a column - a row override here would
      // be silently ignored. Force column and tell the caller to nest a row
      // container instead of letting them chase a no-op.
      if (isRoot && item.direction !== 'column') {
        warnings.push(
          `the root container is always a vertical stack; "direction":"${item.direction}" was ignored. Wrap side-by-side content in a nested {"direction":"row", children:[...]} container.`,
        );
      } else {
        overrides.flexDirection = item.direction;
      }
    }
    if (item.gap !== undefined) {
      overrides.gap = item.gap;
    }
    if (item.padding !== undefined) {
      const padding = normalizePadding(item.padding);
      if (padding === undefined) {
        // dropping it silently leaves the caller waiting for a change that
        // never renders - same message set_layout_value gives
        warnings.push(
          `container "${id}": "padding" must be a number or four numbers, so ${JSON.stringify(item.padding)} was ignored.`,
        );
      } else {
        overrides.padding = padding;
      }
    }
    if (item.background !== undefined) {
      overrides.background = item.background;
    }
    if (item.width !== undefined) {
      overrides.width = item.width;
    }
    if (item.height !== undefined) {
      overrides.height = item.height;
    }
    if (item.align !== undefined) {
      overrides.alignItems = item.align;
    }
    if (item.justify !== undefined) {
      overrides.justifyContent = item.justify;
    }
    if (item.mobileBehavior !== undefined) {
      overrides.mobileBehavior = item.mobileBehavior;
    }
    if (item.labelWidth !== undefined) {
      if (isLabelWidth(item.labelWidth)) {
        overrides.labelWidth = item.labelWidth;
      } else {
        warnings.push(
          `container "${id}": ${LABEL_WIDTH_WARNING}, so ${JSON.stringify(item.labelWidth)} was ignored.`,
        );
      }
    }
    Object.entries(CONTAINER_ENUMS).forEach(([key, allowed]) => {
      const value: unknown = item[key as keyof ContainerSpecItem];
      if (value === undefined) {
        return;
      }
      if (typeof value === 'string' && allowed.includes(value)) {
        overrides[key] = value;
      } else {
        warnings.push(
          `container "${id}": "${key}" must be ${allowed.join(' | ')}, so ${JSON.stringify(value)} was ignored.`,
        );
      }
    });

    const props = normalizeDimensionProps(
      { ...defaults, ...overrides, ...(item.props ?? {}) },
      `container${isRoot ? ' (root)' : ''}`,
      warnings,
      defaults,
    );

    const craftItem: SerializedCraftItem =
      id === RootName
        ? {
            type: { resolvedName: containerName },
            displayName: containerName,
            isCanvas: true,
            props,
            custom: {},
            hidden: false,
            nodes: [],
            linkedNodes: {},
          }
        : {
            type: { resolvedName: containerName },
            displayName: containerName,
            isCanvas: true,
            props,
            custom: {},
            hidden: false,
            parent,
            nodes: [],
            linkedNodes: {},
          };

    tree[id] = craftItem;

    item.children.forEach((child) => {
      const childId = buildAnyItem(child, id);
      craftItem.nodes.push(childId);
    });

    return { id, craftItem };
  }

  function buildTextItem(item: TextSpecItem, parent: string): string {
    const specProps = textSpecProps({ ...item }, warnings);
    const label = `text ${JSON.stringify(item.text.slice(0, 24))}`;
    const id = resolveItemId(item, label);

    const props = normalizeDimensionProps(
      {
        ...textDefaultProps,
        ...specProps,
        ...(item.props ?? {}),
      },
      label,
      warnings,
      textDefaultProps,
    );

    tree[id] = {
      type: { resolvedName: 'Text' },
      displayName: 'Text',
      isCanvas: false,
      props,
      custom: {},
      hidden: false,
      parent,
      nodes: [],
      linkedNodes: {},
    };
    return id;
  }

  function buildWidgetItem(item: WidgetSpecItem, parent: string): string {
    if (seenWidgetIds.has(item.widget)) {
      throw new Error(
        `compileSurfaceSpec: widget "${item.widget}" appears more than once in the layout spec`,
      );
    }
    if (!connectedWidgetNodeIds.has(item.widget)) {
      throw new Error(
        `compileSurfaceSpec: widget "${item.widget}" is not connected to this surface. Valid widget ids: ${
          connectedWidgetNodeIds.size > 0
            ? Array.from(connectedWidgetNodeIds).join(', ')
            : '(none connected)'
        }`,
      );
    }
    seenWidgetIds.add(item.widget);

    const overrides = pickDefined(item, [
      'showLabel',
      'collapsible',
      'collapsedByDefault',
      'width',
      'height',
    ]);

    const elementId = getElementIdForNode(item.widget);

    // always built fresh (declarative): shared defaults, then the node's own
    // preferred widget props (matching a sync-layer insert), then the spec's
    // explicit overrides.
    const id = resolveItemId(item, `widget "${item.widget}"`);
    const craftItem: SerializedCraftItem = {
      type: { resolvedName: DynamicWidgetName },
      displayName: DynamicWidgetName,
      isCanvas: false,
      props: normalizeDimensionProps(
        {
          ...dynamicWidgetDefaultProps,
          ...(widgetPropsByNodeId?.get(item.widget) ?? {}),
          id: elementId,
          index: 0,
          ...overrides,
          ...(item.props ?? {}),
        },
        `widget "${item.widget}"`,
        warnings,
        dynamicWidgetDefaultProps,
      ),
      custom: {},
      hidden: false,
      parent,
      nodes: [],
      linkedNodes: {},
    };

    tree[id] = craftItem;
    return id;
  }

  function buildAnyItem(item: SurfaceLayoutSpecItem, parent: string): string {
    if (isContainerSpecItem(item)) {
      return buildContainerItem(item, parent, containerDefaultPropsForSpec).id;
    }
    if (isWidgetSpecItem(item)) {
      return buildWidgetItem(item, parent);
    }
    if (isTextSpecItem(item)) {
      return buildTextItem(item, parent);
    }
    throw new Error(
      `compileSurfaceSpec: unrecognised layout spec item: ${JSON.stringify(item)}`,
    );
  }

  buildContainerItem(spec, undefined, rootProps);

  // any connected widget id missing from the spec is appended to ROOT's
  // children rather than treated as an error (the sync layer would re-add it
  // anyway on the next inputPlugged/onExecute cycle)
  connectedWidgetNodeIds.forEach((nodeId) => {
    if (seenWidgetIds.has(nodeId)) {
      return;
    }
    const appendedId = buildWidgetItem({ widget: nodeId }, RootName);
    tree[RootName].nodes.push(appendedId);
    warnings.push(
      `widget ${nodeId} was connected but missing from the layout; appended at the end (the sync layer would re-add it anyway - include it explicitly or disconnect it)`,
    );
  });

  return { tree, warnings };
}

// ---------------------------------------------------------------------------
// decompileSurfaceTree
// ---------------------------------------------------------------------------

function diffProps(
  props: Record<string, unknown>,
  defaults: Record<string, unknown>,
  keys: string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  keys.forEach((key) => {
    const value = props[key];
    const defaultValue = defaults[key];
    if (JSON.stringify(value) !== JSON.stringify(defaultValue)) {
      result[key] = value;
    }
  });
  return result;
}

// Emits every remaining explicit, non-default prop into the spec item's
// `props` passthrough (which compile merges last), so props the spec has no
// first-class field for - e.g. minWidth tweaked in the dashboard editor's
// WidthHeightControl - survive the AI's inspect -> modify -> set loop. Since
// compileSurfaceSpec is fully declarative (no persistence from the previous
// tree), this read-side faithfulness is what preserves user tweaks.
function collectExtraProps(
  props: Record<string, unknown>,
  defaults: Record<string, unknown>,
  handledKeys: string[],
  internalKeys: string[] = [],
): Record<string, unknown> | undefined {
  const skip = new Set([...handledKeys, ...internalKeys]);
  const extras: Record<string, unknown> = {};
  Object.keys(props).forEach((key) => {
    if (skip.has(key)) {
      return;
    }
    if (JSON.stringify(props[key]) !== JSON.stringify(defaults[key])) {
      extras[key] = props[key];
    }
  });
  return Object.keys(extras).length > 0 ? extras : undefined;
}

export function decompileSurfaceTree(
  tree: SerializedCraftTree,
  // the same node-preferred widget props compileSurfaceSpec applies: a
  // widget prop is only omitted when it matches what compile would put back,
  // otherwise e.g. a width equal to the shared default but not to the node's
  // own default would change on the next inspect -> set round trip
  widgetPropsByNodeId?: Map<string, Record<string, unknown>>,
): DecompileSurfaceTreeResult {
  const unknownItems: string[] = [];

  function decompileContainer(
    id: string,
    defaults: Record<string, unknown>,
  ): ContainerSpecItem {
    const item = tree[id];
    const props = item.props ?? {};
    const diffed = diffProps(props, defaults, [
      'gap',
      'padding',
      'background',
      'width',
      'height',
      'alignItems',
      'justifyContent',
      'mobileBehavior',
      'labelWidth',
      'emphasis',
      'tone',
    ]);

    const result: ContainerSpecItem = {
      id,
      direction: (props.flexDirection as 'row' | 'column') ?? 'column',
      children: (item.nodes ?? []).map((childId) => decompileAny(childId)),
    };
    if (diffed.gap !== undefined) result.gap = diffed.gap as number;
    if (diffed.padding !== undefined) {
      result.padding = diffed.padding as [number, number, number, number];
    }
    if (diffed.background !== undefined) {
      result.background = diffed.background as SurfaceLayoutColor;
    }
    if (diffed.width !== undefined) result.width = diffed.width as string;
    if (diffed.height !== undefined) result.height = diffed.height as string;
    if (diffed.alignItems !== undefined) {
      result.align = diffed.alignItems as string;
    }
    if (diffed.justifyContent !== undefined) {
      result.justify = diffed.justifyContent as string;
    }
    if (diffed.mobileBehavior !== undefined) {
      result.mobileBehavior = diffed.mobileBehavior as
        'row' | 'column' | 'wrap';
    }
    if (diffed.labelWidth !== undefined) {
      result.labelWidth = diffed.labelWidth as number;
    }
    if (diffed.emphasis !== undefined) {
      result.emphasis = diffed.emphasis as ContainerEmphasis;
    }
    if (diffed.tone !== undefined) {
      result.tone = diffed.tone as ContainerTone;
    }
    const extras = collectExtraProps(props, defaults, [
      'flexDirection', // handled as `direction`
      'gap',
      'padding',
      'background',
      'width',
      'height',
      'alignItems',
      'justifyContent',
      'mobileBehavior',
      'labelWidth',
      'emphasis',
      'tone',
    ]);
    if (extras) result.props = extras;
    // Legacy roots omit pageMargins, which renders as off. Compiling a new
    // root defaults it to on, so preserve the legacy meaning explicitly.
    if (id === RootName && props.pageMargins === undefined) {
      result.props = { ...result.props, pageMargins: false };
    }
    return result;
  }

  function decompileText(id: string): TextSpecItem {
    const props = tree[id].props ?? {};
    const textProps = normalizeTextProps(props);

    const result: TextSpecItem = { id, text: textProps.content };
    if (textProps.variant !== textDefaultProps.variant) {
      result.variant = textProps.variant;
    }
    if (textProps.tone !== textDefaultProps.tone) {
      result.tone = textProps.tone;
    }
    if (textProps.alignment !== textDefaultProps.alignment) {
      result.alignment = textProps.alignment;
    }
    const width = staticTextWidth(props);
    if (width !== STATIC_TEXT_DEFAULT_WIDTH) {
      result.width = width;
    }
    const extras = collectExtraProps(props, textDefaultProps, [
      'content',
      'variant',
      'tone',
      'alignment',
      'width',
    ]);
    if (extras) result.props = extras;
    return result;
  }

  function decompileWidget(id: string): WidgetSpecItem {
    const item = tree[id];
    const props = item.props ?? {};
    const elementId = String(props.id ?? '');
    const nodeId = elementId.startsWith(NODE_ELEMENT_PREFIX)
      ? elementId.slice(NODE_ELEMENT_PREFIX.length)
      : elementId;

    const defaults = {
      ...dynamicWidgetDefaultProps,
      ...(widgetPropsByNodeId?.get(nodeId) ?? {}),
    };
    const diffed = diffProps(props, defaults, [
      'showLabel',
      'collapsible',
      'collapsedByDefault',
      'width',
      'height',
    ]);

    const result: WidgetSpecItem = { id, widget: nodeId };
    if (diffed.showLabel !== undefined) {
      result.showLabel = diffed.showLabel as boolean;
    }
    if (diffed.collapsible !== undefined) {
      result.collapsible = diffed.collapsible as boolean;
    }
    if (diffed.collapsedByDefault !== undefined) {
      result.collapsedByDefault = diffed.collapsedByDefault as boolean;
    }
    if (diffed.width !== undefined) result.width = diffed.width as string;
    if (diffed.height !== undefined) result.height = diffed.height as string;
    const extras = collectExtraProps(
      props,
      defaults,
      ['showLabel', 'collapsible', 'collapsedByDefault', 'width', 'height'],
      // internal, recomputed on every compile - never round-tripped
      // randomMainColor is retired, but trees saved before that still carry
      // it - it stays listed so it keeps being ignored rather than surfacing
      // as an extra prop on every decompiled widget.
      ['id', 'index', 'randomMainColor'],
    );
    if (extras) result.props = extras;
    return result;
  }

  function decompileAny(id: string): SurfaceLayoutSpecItem {
    const item = tree[id];
    const resolvedName = item?.type?.resolvedName;
    if (resolvedName === containerName) {
      return decompileContainer(id, containerDefaultPropsForSpec);
    }
    if (resolvedName === 'Text') {
      return decompileText(id);
    }
    if (resolvedName === DynamicWidgetName) {
      return decompileWidget(id);
    }
    unknownItems.push(id);
    return { props: item?.props ?? {} } as unknown as SurfaceLayoutSpecItem;
  }

  const root = decompileContainer(RootName, rootProps);
  return { root, unknownItems };
}
