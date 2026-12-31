import * as React from 'react';
import { useWidgetHugsWidth } from '../../utils/widgetWidthContext';
import { Box, Paper, Stack } from '@mui/material';
import {
  ActionHandler,
  BakedAction,
  SerializableAction,
  SerializableActionHandler,
} from '../../classes/Action';
import HybridNode2 from '../../classes/HybridNode2';
import { undoWidgetWrite, writeWidgetInputs } from './widgetEdits';
import type PPNode from '../../classes/NodeClass';
import Socket from '../../classes/SocketClass';
import type {
  TemplateInstanceHandle,
  TemplateNodeValues,
} from '../../components/dashboard/templateInstance';
import {
  NODE_TYPE_COLOR,
  SOCKET_TYPE,
  UNSET_VALUE,
} from '../../utils/constants';
import { TRgba } from '../../utils/color';
import { WidgetProps } from '../../utils/interfaces';
import { BackPropagation } from '../../interfaces';
import { EnumStructure, EnumType } from '../datatypes/enumType';
import { StringType } from '../datatypes/stringType';
import {
  Density,
  useResolvedDensity,
  useResolvedInputVariant,
  useThemeTokens,
} from '../../utils/theme';
import { getCanvasGrabThroughSx } from '../../utils/nodeInteractivity';
import {
  FORM_LABEL_WIDTH,
  FORM_LABEL_WIDTH_VAR,
} from '../../utils/theme/cssVariables';

export {
  getWidgetControlProps,
  getWidgetDragControlProps,
} from '../../utils/nodeInteractivity';

// declared next door so the code editors can share it, re-exported here beside
// getColorSocket and getSizeSocket where a widget author looks for its options
export {
  commitModeName,
  commitDelayName,
  COMMIT_WHILE_TYPING,
  COMMIT_RATE_LIMITED,
  COMMIT_ON_ENTER_OR_BLUR,
  COMMIT_ON_BLUR,
  COMMIT_AFTER_PAUSE,
  COMMIT_WHILE_DRAGGING,
  COMMIT_ON_RELEASE,
  typingCommitOptions,
  searchCommitOptions,
  editorCommitOptions,
  draggingCommitOptions,
  defaultCommitDelay,
  commitsImmediately,
  usesCommitDelay,
  getCommitModeSocket,
  getCommitDelaySocket,
  useCommitMode,
  type CommitModeOptions,
  type CommitModeHandle,
} from '../commitMode';

export const defaultProps: WidgetProps = {
  background: { r: 9, g: 13, b: 26, a: 0 },
  width: '100%',
  height: 'auto',
  minWidth: '48px',
  minHeight: UNSET_VALUE,
};

export const initialValueName = 'Initial Value';
export const labelName = 'Label';
export const offValueName = 'Off value';
export const onValueName = 'On value';
export const optionsName = 'Options';
export const selectedOptionName = 'Selected Option';
export const variantName = 'Variant';
export const colorName = 'Color';
export const sizeName = 'Size';

export const outName = 'Out';
export const outIndexName = 'Index';
export const fallbackValueName = 'Fallback Option';

export const defaultOptions = ['Option 1', 'Option 2', 'Option 3'];

export function stringifyIfNeeded(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  try {
    return JSON.stringify(value);
  } catch (e) {
    return String(value);
  }
}

export const colorOptions: EnumStructure = [
  {
    text: 'primary',
  },
  {
    text: 'secondary',
  },
  {
    text: 'success',
  },
  {
    text: 'error',
  },
  {
    text: 'info',
  },
  {
    text: 'warning',
  },
];

// the same five steps the theme calls density - one source of truth, so a
// widget's Size and the theme's density can never drift apart
export type WidgetSize = Density;
export type WidgetSizeSetting = WidgetSize | 'Inherit';
export const sizeOptions: EnumStructure = [
  { text: 'Inherit' },
  { text: 'XS' },
  { text: 'S' },
  { text: 'M' },
  { text: 'L' },
  { text: 'XL' },
];

export const defaultSize: WidgetSize = 'M';
export const defaultSizeSetting: WidgetSizeSetting = 'Inherit';

export type SizeTokens = {
  // MUI only knows 'small' and 'medium', so XS/S and M/L share a MUI size and
  // everything that tells them apart comes from the tokens below
  muiSize: 'small' | 'medium';
  // multiplier on the M baseline, for the places where a widget derives its own
  // font size from the node height (canvas mode) instead of using a fixed one
  scale: number;
  fontSize: number;
  helperFontSize: number;
  iconSize: number;
  // target height of the interactive control
  controlHeight: number;
  tabHeight: number;
  // only set where the MUI default for muiSize does not already produce
  // controlHeight - see getSizeSx
  inputPadding?: { top: number; bottom: number };
};

const sizeTokens: Record<WidgetSize, SizeTokens> = {
  XS: {
    muiSize: 'small',
    scale: 0.75,
    fontSize: 12,
    helperFontSize: 10,
    iconSize: 16,
    controlHeight: 28,
    tabHeight: 28,
    inputPadding: { top: 12, bottom: 4 },
  },
  S: {
    muiSize: 'small',
    scale: 0.875,
    fontSize: 14,
    helperFontSize: 11,
    iconSize: 20,
    controlHeight: 40,
    tabHeight: 36,
    inputPadding: { top: 17, bottom: 3 },
  },
  M: {
    muiSize: 'medium',
    scale: 1,
    fontSize: 16,
    helperFontSize: 13,
    iconSize: 24,
    controlHeight: 56,
    tabHeight: 48,
  },
  L: {
    muiSize: 'medium',
    scale: 1.1875,
    fontSize: 19,
    helperFontSize: 15,
    iconSize: 30,
    controlHeight: 68,
    tabHeight: 58,
    inputPadding: { top: 30, bottom: 10 },
  },
  XL: {
    muiSize: 'medium',
    scale: 1.4375,
    fontSize: 23,
    helperFontSize: 18,
    iconSize: 36,
    controlHeight: 80,
    tabHeight: 70,
    inputPadding: { top: 35, bottom: 12 },
  },
};

/**
 * Resolves a widget's Size socket to a concrete step.
 *
 * 'Inherit' - the default - follows the density of whichever theme the widget
 * is under, which is how the app theme reaches controls at all. A widget that
 * names an explicit size opts out. Call this once at the top of a widget and
 * pass the result to the getSize* helpers below, which all expect a size that
 * has already been resolved.
 */
export const useWidgetSize = (setting: unknown): WidgetSize =>
  useResolvedDensity(setting);

/** The theme's type scalar, for the pure getSize* helpers above. */
export const useFontScalar = (): number => useThemeTokens().fontSizeScalar;

export const useSizeTokens = (size: unknown): SizeTokens =>
  getSizeTokens(size, useFontScalar());

export const useSizeSx = (size: unknown) => getSizeSx(size, useFontScalar());

/**
 * Size tokens for a step, with the theme's type scalar applied.
 *
 * Density picks the STEP (how big a control is); fontSizeScalar scales the
 * type system on top of it. Only the text sizes move - control height, icon
 * size and padding are geometry of the control, not of the type scale, and
 * scaling them here would make fontSizeScalar a second density knob.
 */
export const getSizeTokens = (size: unknown, fontScalar = 1): SizeTokens => {
  const base = sizeTokens[size as WidgetSize] ?? sizeTokens[defaultSize];
  if (fontScalar === 1) {
    return base;
  }
  return {
    ...base,
    fontSize: Math.round(base.fontSize * fontScalar),
    helperFontSize: Math.round(base.helperFontSize * fontScalar),
  };
};

export const getMuiSize = (size: unknown): 'small' | 'medium' =>
  getSizeTokens(size).muiSize;

// text never gets smaller than this, however small the node is drawn
const MIN_CANVAS_FONT_SIZE = 10;

/**
 * Font size for widgets whose text follows the node height on the canvas: the
 * size step decides it in the dashboard, the node height decides it on the
 * canvas (scaled by the step, floored at MIN_CANVAS_FONT_SIZE).
 */
export const getWidgetFontSize = (
  tokens: SizeTokens,
  inDashboard: boolean,
  nodeHeight: number,
  divisor = 10,
): string =>
  inDashboard
    ? `${tokens.fontSize}px`
    : `${Math.max(MIN_CANVAS_FONT_SIZE, nodeHeight / divisor) * tokens.scale}px`;

// Autocomplete component needs special handling
export const INPUT_LINE_HEIGHT_EM = 1.4375;
const AUTOCOMPLETE_INPUT_PADDING_Y = { small: 2.5, medium: 7 };
const AUTOCOMPLETE_ROOT_PADDING_BOTTOM = { small: 1, medium: 0 };
const getAutocompleteRootPaddingTop = (t: SizeTokens): number =>
  Math.max(
    Math.round(
      t.controlHeight -
        t.fontSize * INPUT_LINE_HEIGHT_EM -
        AUTOCOMPLETE_INPUT_PADDING_Y[t.muiSize] * 2 -
        AUTOCOMPLETE_ROOT_PADDING_BOTTOM[t.muiSize],
    ),
    0,
  );

/**
 * Shared sx for the MUI input-like widgets, so the XS/S/M/L/XL scale stays
 * consistent across all of them. Meant to be spread onto the outermost MUI
 * element of a widget (TextField, FormControl, Autocomplete, ...).
 */
export const getSizeSx = (size: unknown, fontScalar = 1) => {
  const t = getSizeTokens(size, fontScalar);
  return {
    fontSize: `${t.fontSize}px`,
    '& .MuiInputBase-root': {
      fontSize: `${t.fontSize}px`,
      minHeight: `${t.controlHeight}px`,
    },
    '& .MuiInputBase-input': {
      fontSize: `${t.fontSize}px`,
    },
    '& .MuiInputLabel-root': {
      fontSize: `${t.fontSize}px`,
    },
    '& .MuiFormHelperText-root': {
      fontSize: `${t.helperFontSize}px`,
    },
    '& .MuiSvgIcon-root': {
      fontSize: `${t.iconSize}px`,
    },
    '& .MuiChip-root': {
      height: `${Math.round(t.controlHeight * 0.43)}px`,
      fontSize: `${t.helperFontSize}px`,
    },
    ...(t.inputPadding && {
      '& .MuiFilledInput-input:not(.MuiAutocomplete-input)': {
        paddingTop: `${t.inputPadding.top}px`,
        paddingBottom: `${t.inputPadding.bottom}px`,
      },
    }),
    '& .MuiAutocomplete-root .MuiFilledInput-root': {
      paddingTop: `${getAutocompleteRootPaddingTop(t)}px`,
    },
  };
};

/**
 * The palette role a control paints itself with. Every option is a MUI palette
 * role name, so the theme reaches these for free - no widget resolves a color
 * of its own.
 *
 * 'primary' is the default and is also MUI's own default for Slider, Checkbox,
 * Radio, Switch, Tabs and input focus, so adding this socket to a widget that
 * did not have one changes nothing until a creator picks something else.
 */
export const getColorSocket = (): Socket =>
  new Socket(
    SOCKET_TYPE.IN,
    colorName,
    new EnumType(colorOptions, undefined, true),
    colorOptions[0].text,
    false,
  );

export const getLabelSocket = (defaultLabel: string): Socket =>
  new Socket(SOCKET_TYPE.IN, labelName, new StringType(), defaultLabel, false);

export const getSizeSocket = (): Socket =>
  new Socket(
    SOCKET_TYPE.IN,
    sizeName,
    new EnumType(sizeOptions, undefined, true),
    defaultSizeSetting,
    false,
  );

export const labelPositionName = 'Label position';
export type LabelPosition = 'Default' | 'Above' | 'Left';
export const labelPositionOptions: EnumStructure = [
  { text: 'Default' },
  { text: 'Above' },
  { text: 'Left' },
];

/**
 * Where a widget's label sits on a page. 'Default' is the widget's own look
 * (a floating label, a group title, text beside a switch), so apps saved
 * before the setting existed do not change. 'Above' and 'Left' put a plain
 * label outside the control, the same way on every widget, so the widgets of a
 * form line up. Place it right after the widget's Label socket.
 */
export const getLabelPositionSocket = (): Socket =>
  new Socket(
    SOCKET_TYPE.IN,
    labelPositionName,
    new EnumType(labelPositionOptions, undefined, true),
    labelPositionOptions[0].text,
    false,
  );

/** The label position a widget renders with: the canvas always keeps its own look. */
export const getLabelPosition = (props: {
  inDashboard?: boolean;
  [labelPositionName]?: unknown;
}): LabelPosition => {
  const position = props[labelPositionName];
  return props.inDashboard && (position === 'Above' || position === 'Left')
    ? position
    : 'Default';
};

// FORM_LABEL_WIDTH is the Left label column when no container sets a Label
// width: one width for every widget, so the controls of a form start at the
// same edge row after row; long labels wrap inside it
export { FORM_LABEL_WIDTH };
// the narrowest a control gets beside a Left label: a widget without room
// for the label column, the gap and this puts its label above instead
export const FORM_CONTROL_MIN_WIDTH = 200;
const FORM_LABEL_GAP = 16;
const FORM_LABEL_ROW_GAP = 4;
const leftLabelWidth = `var(${FORM_LABEL_WIDTH_VAR}, ${FORM_LABEL_WIDTH}px)`;
// the widget width a Left label needs to stay beside its control. It follows
// the label width, which a container query cannot do
const leftLabelFits = `(${leftLabelWidth} + ${FORM_LABEL_GAP + FORM_CONTROL_MIN_WIDTH}px)`;
// In a label's sx, a percentage is the frame's width. These are 0 or less
// where the label fits beside the control and positive where it does not,
// scaled so clamp() turns them into an on/off switch at that width.
const whenStacked = `calc((${leftLabelFits} - 100%) * 999)`;
const whenBeside = `calc((100% - ${leftLabelFits}) * 999)`;

// the class of every Above and Left label, for styling them all at once
export const WIDGET_LABEL_CLASS = 'tm-widget-label';

/** Unique per rendering, so the rows of a template list never share an id. */
export const useWidgetLabelIds = () => {
  const id = React.useId();
  return { labelId: `${id}-label`, controlId: `${id}-control` };
};

/**
 * What every field widget (text, number, dropdown, autocomplete) works out
 * before it renders: its size, the theme's input variant, and where its
 * label sits on a page.
 */
export const useFieldWidget = (props: {
  inDashboard?: boolean;
  [key: string]: unknown;
}) => {
  const size = useWidgetSize(props[sizeName]);
  const position = getLabelPosition(props);
  return {
    size,
    sizeSx: useSizeSx(size),
    tokens: useSizeTokens(size),
    fontScalar: useFontScalar(),
    inputVariant: useResolvedInputVariant(),
    position,
    framed: position !== 'Default',
    ...useWidgetLabelIds(),
  };
};

/**
 * Sx for an input whose label sits outside it: without a floating label the
 * filled input centres its text instead of leaving room above it. Spread it
 * after getSizeSx, whose padding it replaces.
 */
export const getHiddenLabelSx = (tokens: SizeTokens) => {
  const padding = Math.max(
    0,
    Math.floor(
      (tokens.controlHeight -
        Math.round(tokens.fontSize * INPUT_LINE_HEIGHT_EM)) /
        2,
    ),
  );
  return {
    '& .MuiFilledInput-input:not(.MuiAutocomplete-input)': {
      paddingTop: `${padding}px`,
      paddingBottom: `${padding}px`,
    },
    '& .MuiFilledInput-input.MuiInputBase-inputMultiline': {
      paddingTop: 0,
      paddingBottom: 0,
    },
    '& .MuiAutocomplete-root .MuiFilledInput-root': {
      paddingTop: 0,
      paddingBottom: 0,
    },
    '& .MuiAutocomplete-root .MuiFilledInput-root .MuiAutocomplete-input': {
      paddingTop: `${padding}px`,
      paddingBottom: `${padding}px`,
    },
  };
};

interface WidgetLabelFrameProps {
  position: LabelPosition;
  label: unknown;
  labelId: string;
  // the input the label focuses when clicked, where the control has one
  htmlFor?: string;
  tokens: SizeTokens;
  // height of the control's first row: a Left label centres on it, so it
  // lines up with a single-line control and with the first option of a group
  rowHeight: number;
  children: React.ReactNode;
}

/**
 * The one place a widget's Above or Left label is drawn. Default renders the
 * control alone, exactly as the widget built it.
 */
export const WidgetLabelFrame = ({
  position,
  label,
  labelId,
  htmlFor,
  tokens,
  rowHeight,
  children,
}: WidgetLabelFrameProps): React.ReactElement => {
  const hugsWidth = useWidgetHugsWidth();
  if (position === 'Default') {
    return <>{children}</>;
  }
  const text = label === undefined || label === null ? '' : String(label);
  const labelSx = {
    minWidth: 0,
    color: 'text.secondary',
    fontSize: `${tokens.fontSize}px`,
    lineHeight: INPUT_LINE_HEIGHT_EM,
    overflowWrap: 'anywhere',
  } as const;
  const labelElement = (sx: Record<string, unknown>) => (
    <Box
      component={htmlFor ? 'label' : 'span'}
      id={labelId}
      htmlFor={htmlFor}
      data-cy="widget-label"
      // a stable name for an app's own CSS, such as a container's custom
      // styles: "& .tm-widget-label": { "textTransform": "uppercase" }
      className={WIDGET_LABEL_CLASS}
      sx={{ ...labelSx, ...sx }}
    >
      {text}
    </Box>
  );
  const control = (sx: Record<string, unknown>) => (
    <Box data-cy="widget-control" sx={{ minWidth: 0, ...sx }}>
      {children}
    </Box>
  );

  if (position === 'Above') {
    return (
      <Box
        data-cy="widget-label-frame"
        data-label-position={position}
        sx={{
          display: 'grid',
          width: '100%',
          minWidth: 0,
          gridTemplateColumns: 'minmax(0, 1fr)',
          rowGap: `${FORM_LABEL_ROW_GAP}px`,
          alignItems: 'start',
        }}
      >
        {text !== '' && labelElement({})}
        {control({})}
      </Box>
    );
  }

  const lineHeight = tokens.fontSize * INPUT_LINE_HEIGHT_EM;
  // centres a one-line label on the control's first row
  const besidePadding = Math.max(0, (rowHeight - lineHeight) / 2);

  // Left on a widget that hugs its content: the widget is as wide as the
  // label column, the gap and the control, so the label always sits beside
  // the control. The stacking switch below measures the widget's width,
  // which here comes from the content itself, so it always stacked.
  if (hugsWidth) {
    return (
      <Box
        data-cy="widget-label-frame"
        data-label-position={position}
        sx={{
          display: 'flex',
          alignItems: 'flex-start',
          width: '100%',
          minWidth: 0,
          columnGap: `${FORM_LABEL_GAP}px`,
        }}
      >
        {labelElement({
          display: 'block',
          flex: '0 0 auto',
          boxSizing: 'border-box',
          width: leftLabelWidth,
          paddingTop: `${besidePadding}px`,
          paddingBottom: `${besidePadding}px`,
        })}
        {control({ flex: '1 1 auto' })}
      </Box>
    );
  }

  // Left: the label column and the control share a line while the control
  // keeps FORM_CONTROL_MIN_WIDTH; below that the label takes the whole line
  // and the control wraps under it, as with Above
  const padding = `clamp(0px, ${whenBeside}, ${besidePadding}px)`;
  return (
    <Box
      data-cy="widget-label-frame"
      data-label-position={position}
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        width: '100%',
        minWidth: 0,
        columnGap: `${FORM_LABEL_GAP}px`,
      }}
    >
      {labelElement({
        display: 'block',
        flex: '0 0 auto',
        boxSizing: 'border-box',
        width: `max(${leftLabelWidth}, ${whenStacked})`,
        maxWidth: '100%',
        paddingTop: padding,
        paddingBottom: padding,
        // the gap to the control, only when it sits below; an empty label
        // keeps the column but takes no room above the control
        marginBottom:
          text === ''
            ? 0
            : `clamp(0px, ${whenStacked}, ${FORM_LABEL_ROW_GAP}px)`,
      })}
      {control({ flex: '1 1 0px' })}
    </Box>
  );
};

export const CANVAS_MARGIN = 4;

export abstract class WidgetHybridBase extends HybridNode2 {
  public getTags(): string[] {
    return ['Widget'].concat(super.getTags());
  }

  /**
   * Applies a change the viewer made, undoably. In a placement, undo restores
   * the row's previous edits, see TemplatePlacementNode.restoreRowEdits.
   */
  protected async commitWidgetEdit<T>(
    socketName: string,
    value: T,
    instance: TemplateInstanceHandle | undefined,
    actionName: string,
    getOutputs: (value: T, node: PPNode) => Record<string, unknown> = (
      data,
    ) => ({ [outName]: data }),
  ): Promise<void> {
    const id = this.id;
    const getNode = () =>
      SerializableActionHandler.getSafeNode(id) as WidgetHybridBase;
    const apply = async (data: T) => {
      const node = getNode();
      return writeWidgetInputs(node, { [socketName]: data }, instance, {
        outputs: getOutputs(data, node),
      });
    };
    const undo = (previous: T | TemplateNodeValues) =>
      undoWidgetWrite(instance, previous, (value) => apply(value as T));
    await ActionHandler.performRawAction(
      new BakedAction(
        new SerializableAction(apply, undo, actionName),
        value,
        this.getInputData(socketName),
      ),
    );
  }

  // widgets size their content off the node, so a resize has to re-render
  onNodeResize = (newWidth: number, newHeight: number) => {
    this.forceRerender();
  };

  getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.WIDGET);
  }

  getOpacity(): number {
    return 0.01;
  }

  getRoundedCorners(): boolean {
    return false;
  }

  getWidgetProps(): WidgetProps {
    // heightMode is the legacy field; migrateLegacyWidgetProps turns it into height
    return { ...defaultProps, heightMode: 'hug' } as WidgetProps;
  }

  /**
   * Widget nodes are always interactive in canvas mode.
   * @returns true
   */
  public isWidget(): boolean {
    return true;
  }
}

export const clampSelectedIndex = (options: unknown[], index: number): number =>
  Math.max(0, Math.min(options.length - 1, index));

export abstract class WidgetSelectionBase extends WidgetHybridBase {
  protected abstract getOptionsSocketName(): string;
  protected abstract getSelectedIndexSocketName(): string;

  protected getBackPropagationTargets(): BackPropagation {
    return {
      SocketToGetValue: this.getInputSocketByName(
        this.getSelectedIndexSocketName(),
      ),
      SocketToGetOptions: this.getInputSocketByName(
        this.getOptionsSocketName(),
      ),
      SocketToTakeName: this.getInputSocketByName(labelName),
    };
  }

  protected async onExecute(
    inputObject: any,
    outputObject: any,
  ): Promise<void> {
    await super.onExecute(inputObject, outputObject);

    const options = inputObject[this.getOptionsSocketName()];
    const selectedIndex = clampSelectedIndex(
      options,
      inputObject[this.getSelectedIndexSocketName()],
    );

    this.setOutputData(outName, options[selectedIndex]);
    this.setOutputData(outIndexName, selectedIndex);
  }

  protected async commitSelectedIndex(
    index: number,
    instance: TemplateInstanceHandle | undefined,
    actionName: string,
  ): Promise<void> {
    const optionsSocketName = this.getOptionsSocketName();
    await this.commitWidgetEdit(
      this.getSelectedIndexSocketName(),
      index,
      instance,
      actionName,
      (newIndex, node) => ({
        [outName]: node.getInputData(optionsSocketName)[newIndex],
        [outIndexName]: newIndex,
      }),
    );
  }
}

interface WidgetPaperProps {
  node: WidgetHybridBase;
  inDashboard?: boolean;
  hasBackground?: boolean;
  children: React.ReactNode;
}

export const WidgetPaper = React.forwardRef<HTMLDivElement, WidgetPaperProps>(
  ({ node, inDashboard = false, hasBackground = true, children }, ref) => {
    return (
      <Paper
        ref={ref}
        elevation={0}
        component={Stack}
        direction="column"
        sx={{
          justifyContent: 'center',
          bgcolor:
            inDashboard || !hasBackground
              ? 'transparent'
              : 'background.default',
          fontSize: '16px',
          border: 0,
          width: inDashboard
            ? 'auto'
            : `${(node as any).getHybridNodeWidth()}px`,
          height: inDashboard
            ? '100%'
            : `${(node as any).getHybridNodeHeight()}px`,
          padding: inDashboard ? 0 : `${4 * CANVAS_MARGIN}px`,
          ...(inDashboard || node.isCanvasInteractionBlocked()
            ? {}
            : getCanvasGrabThroughSx()),
        }}
      >
        {children}
      </Paper>
    );
  },
);
