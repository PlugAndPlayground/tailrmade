import React from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  FormControl,
  Stack,
  Switch,
  Typography,
} from '@mui/material';
import {
  WidgetHybridBase,
  WidgetSelectionBase,
  WidgetPaper,
  colorOptions,
  getColorSocket,
  getLabelSocket,
  getWidgetFontSize,
  labelName,
  outName,
  clampSelectedIndex,
  outIndexName,
  initialValueName,
  variantName,
  sizeName,
  useWidgetSize,
  useSizeTokens,
  getMuiSize,
  getSizeSocket,
  getWidgetControlProps,
  offValueName,
  onValueName,
  colorName,
  defaultOptions,
  getLabelPosition,
  getLabelPositionSocket,
  useWidgetLabelIds,
  WidgetLabelFrame,
} from './abstract';
import { ownsNode, readWidgetValue, runInWidgetView } from './widgetEdits';
import { useResolvedButtonVariant, useThemeTokens } from '../../utils/theme';
import { HybridWidgetContentProps } from '../../classes/HybridNode2';
import Socket from '../../classes/SocketClass';
import { AnyType } from '../datatypes/anyType';
import { ArrayType } from '../datatypes/arrayType';
import { NumberType } from '../datatypes/numberType';
import { StringType } from '../datatypes/stringType';
import { EnumType, EnumStructure } from '../datatypes/enumType';
import { BooleanType } from '../datatypes/booleanType';
import { BackPropagation } from '../../interfaces';
import type { TemplateInstanceHandle } from '../../components/dashboard/templateInstance';
import { DEFAULT_UPDATE_FREQUENCY, SOCKET_TYPE } from '../../utils/constants';
import {
  ActionHandler,
  BakedAction,
  SerializableAction,
  SerializableActionHandler,
} from '../../classes/Action';
import UpdateBehaviourClass from '../../classes/UpdateBehaviourClass';
import PPGraph from '../../classes/GraphClass';
import InterfaceController from '../../InterfaceController';
import { buildShareContent, shareContent } from '../../utils/share';

const disabledName = 'Disabled';

const variantOptions: EnumStructure = [
  // 'Inherit' first and default, so a button follows the preset's button
  // variant unless the creator deliberately pins one
  {
    text: 'Inherit',
  },
  {
    text: 'contained',
  },
  {
    text: 'outlined',
  },
  {
    text: 'text',
  },
];

export class WidgetButton extends WidgetHybridBase {
  isCurrentlyForceDisabled = false;
  public getName(): string {
    return 'Button';
  }

  public getDescription(): string {
    return 'Adds a button to trigger values';
  }

  public getTags(): string[] {
    return ['Trigger'].concat(super.getTags());
  }

  public getVersion(): number {
    return 3;
  }

  public async migrate(previousVersion: number): Promise<void> {
    await super.migrate(previousVersion);
    if (previousVersion < 2) {
      this.updateBehaviour = new UpdateBehaviourClass(
        false,
        true,
        false,
        DEFAULT_UPDATE_FREQUENCY,
        this,
      );
      await this.updateBehaviour.onNodeAdded();
    }
    if (previousVersion < 3) {
      // 'On'/'Off' -> 'On value'/'Off value'
      await this.renameInputSocketPreservingData('On', onValueName);
      await this.renameInputSocketPreservingData('Off', offValueName);
    }
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(SOCKET_TYPE.IN, offValueName, new AnyType(), 0, false),
      new Socket(SOCKET_TYPE.IN, onValueName, new AnyType(), 1, false),
      getLabelSocket('Button'),
      getLabelPositionSocket(),
      new Socket(
        SOCKET_TYPE.IN,
        variantName,
        new EnumType(variantOptions, undefined, true),
        variantOptions[0].text,
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        colorName,
        new EnumType(colorOptions, undefined, true),
        colorOptions[0].text,
        false,
      ),
      new Socket(SOCKET_TYPE.IN, disabledName, new BooleanType(), false, false),
      getSizeSocket(),
      new Socket(SOCKET_TYPE.OUT, outName, new AnyType()),
    ];
  }

  public getDefaultNodeWidth(): number {
    return 200;
  }

  public getDefaultNodeHeight(): number {
    return 104;
  }

  protected getBackPropagationTargets(): BackPropagation {
    return {
      SocketToGetValue: this.getInputSocketByName(onValueName),
      SocketToTakeName: this.getInputSocketByName(labelName),
    };
  }

  protected async onExecute(
    inputObject: any,
    outputObject: any,
  ): Promise<void> {
    await super.onExecute(inputObject, outputObject);
    // No default execution behavior needed - button is event driven
  }

  handleOnClick = async (instance?: TemplateInstanceHandle) => {
    if (
      this.isCurrentlyForceDisabled ||
      !PPGraph.currentGraph?.graphConfiguredAndReady
    ) {
      return;
    }
    this.isCurrentlyForceDisabled = true;
    const id = this.id;
    const inputData = readWidgetValue(this, onValueName, instance);
    const inputDataOff = readWidgetValue(this, offValueName, instance);
    if (!ownsNode(instance)) {
      // the press fires while the view's values are in the node, so what it
      // triggers sees them; the shared node's sockets are not the view's to
      // disable, and a press is not a value worth undoing
      const fire = async (value: unknown) => {
        await this.getOutputSocketByName(outName).setDataAndWait(value);
        await this.executeOptimizedChain();
      };
      try {
        await runInWidgetView(instance, async () => {
          await fire(inputData);
          await fire(inputDataOff);
        });
      } finally {
        this.isCurrentlyForceDisabled = false;
      }
      return;
    }
    const disabledBefore = this.getInputData(disabledName) ? true : false;

    const applyFunction = async (value) => {
      const safeNode = SerializableActionHandler.getSafeNode(id);
      await safeNode.getOutputSocketByName(outName).setDataAndWait(value);
      await safeNode.executeOptimizedChain();
    };

    const buttonAction = async (isDown) => {
      await ActionHandler.performRawAction(
        new BakedAction(
          new SerializableAction(
            applyFunction,
            applyFunction,
            isDown ? 'Button Press' : 'Button Release',
          ),
          isDown ? inputData : inputDataOff,
          isDown ? inputDataOff : inputData,
        ),
      );
    };

    this.setInputData(disabledName, true);
    this.forceRerender();
    try {
      await buttonAction(true);
      await buttonAction(false);
    } finally {
      this.isCurrentlyForceDisabled = false;
      this.setInputData(disabledName, disabledBefore);
      this.forceRerender(false);
    }
  };

  getWidgetContent(props: HybridWidgetContentProps): React.ReactElement {
    const node = props.node as WidgetHybridBase;
    const isDisabled = props.disabled || props[disabledName];
    const variant = useResolvedButtonVariant(props[variantName]);
    const size = useWidgetSize(props[sizeName]);
    const tokens = useSizeTokens(size);
    const position = getLabelPosition(props);
    const { labelId } = useWidgetLabelIds();

    return (
      <WidgetPaper node={node} inDashboard={props.inDashboard}>
        <WidgetLabelFrame
          position={position}
          // the Label is the text on the button, so in a form the button
          // has no label of its own: Left keeps the label column empty and
          // the button starts where the other controls do
          label=""
          labelId={labelId}
          tokens={tokens}
          rowHeight={tokens.controlHeight}
        >
          <Button
            {...getWidgetControlProps(isDisabled)}
            data-cy={'button-' + props[labelName]}
            variant={variant}
            color={props[colorName]}
            size={getMuiSize(size)}
            disabled={isDisabled}
            disableRipple
            sx={{
              margin: 'auto',
              minHeight: props.inDashboard
                ? `${tokens.controlHeight}px`
                : undefined,
              lineHeight: props.inDashboard
                ? `${36 * tokens.scale}px`
                : `${(node.nodeHeight / 5) * tokens.scale}px`,
              width: '100%',
              height: '100%',
              pointerEvents: isDisabled ? 'none' : undefined,
              // in the dashboard minHeight (controlHeight) owns the height, so
              // any fixed padding here can only overshoot it - at XS the 24px
              // this used to add made the control 42px instead of its 36px token
              py: props.inDashboard ? 0 : 1.5,
              '&.Mui-disabled': {
                opacity: 0.6,
                color: 'text.secondary',
                backgroundColor:
                  variant === 'contained'
                    ? 'action.disabledBackground'
                    : 'transparent',
                border: variant === 'outlined' ? '1px solid' : 'none',
                borderColor:
                  variant === 'outlined' ? 'action.disabled' : undefined,
              },
            }}
            onClick={() =>
              (node as WidgetButton).handleOnClick(props.templateInstance)
            }
          >
            <Typography
              sx={{
                fontSize: props.inDashboard
                  ? `${tokens.fontSize}px`
                  : `${(node.nodeHeight / 6) * tokens.scale}px`,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: '100%',
                textTransform: 'none',
              }}
            >
              {props[labelName]}
            </Typography>
          </Button>
        </WidgetLabelFrame>
      </WidgetPaper>
    );
  }
}

const shareTitleName = 'Title';
const shareTextName = 'Text';
const shareURLName = 'URL';
const shareFilesName = 'Files';
const shareFileNameName = 'File name';
const shareResultName = 'Result';

// Button's look and sizing, with a click that shares instead of sending values
export class WidgetShareButton extends WidgetButton {
  public getName(): string {
    return 'Share Button';
  }

  public getDescription(): string {
    return "Opens the device's share sheet for text, a link or files";
  }

  public getDocs(): string {
    return `A button that shares "Title", "Text", "URL" and "Files" through the
device's share sheet. Where there is none, it copies the text and link, or
downloads the files.

"URL" must be an HTTP or HTTPS address; others are left out. Feed it the URL
Parameter node's "App link", optionally with your own #part, to share this app.
"Files" takes a data URL or a list of them, such as an Image output; they are
named after "File name".

"Result" is shared, copied, downloaded or cancelled once the user is done,
and runs the nodes after it. The click itself never waits for the graph, so
browsers allow the share sheet to open. Sharing needs no risk review: the
user picks where the content goes.`;
  }

  public getTags(): string[] {
    return ['Share'].concat(super.getTags());
  }

  public getVersion(): number {
    return 1;
  }

  protected getDefaultIO(): Socket[] {
    const button = super.getDefaultIO();
    const kept = button.filter(
      (socket) =>
        socket.isInput() &&
        socket.name !== onValueName &&
        socket.name !== offValueName,
    );
    kept.find((socket) => socket.name === labelName)!.data = 'Share';
    return [
      new Socket(SOCKET_TYPE.IN, shareTextName, new StringType(), ''),
      new Socket(SOCKET_TYPE.IN, shareURLName, new StringType(), ''),
      new Socket(SOCKET_TYPE.IN, shareFilesName, new AnyType(), ''),
      new Socket(SOCKET_TYPE.IN, shareTitleName, new StringType(), '', false),
      new Socket(
        SOCKET_TYPE.IN,
        shareFileNameName,
        new StringType(),
        'shared',
        false,
      ),
      ...kept,
      new Socket(SOCKET_TYPE.OUT, shareResultName, new StringType()),
    ];
  }

  protected getBackPropagationTargets(): BackPropagation {
    return {
      SocketToGetValue: this.getInputSocketByName(shareTextName),
      SocketToTakeName: this.getInputSocketByName(labelName),
    };
  }

  // Nothing may await before shareContent: the browser only opens the share
  // sheet during the click's user activation.
  handleOnClick = async () => {
    if (
      this.isCurrentlyForceDisabled ||
      !PPGraph.currentGraph?.graphConfiguredAndReady
    ) {
      return;
    }
    const content = buildShareContent({
      title: this.getInputData(shareTitleName),
      text: this.getInputData(shareTextName),
      url: this.getInputData(shareURLName),
      files: this.getInputData(shareFilesName),
      fileName: this.getInputData(shareFileNameName),
    });
    if (!content) {
      InterfaceController.showSnackBar(
        this.getInputSocketByName(shareURLName).hasLink()
          ? 'Nothing to share yet: the link is empty. Is the app public?'
          : 'Nothing to share yet.',
        { variant: 'warning' },
      );
      return;
    }
    this.isCurrentlyForceDisabled = true;
    const id = this.id;
    try {
      const result = await shareContent(content);
      if (result === 'copied') InterfaceController.showSnackBar('Copied');
      const safeNode = SerializableActionHandler.getSafeNode(id);
      await safeNode
        .getOutputSocketByName(shareResultName)
        .setDataAndWait(result);
      await safeNode.executeOptimizedChain();
    } finally {
      this.isCurrentlyForceDisabled = false;
    }
  };
}

const buttonGroupOptionsName = 'Button Options';
const selectedButtonIndex = 'Selected Button';
const isToggleGroupName = 'Toggle Mode';
const orientationName = 'Vertical';

const buttonGroupButtonSx = {
  textTransform: 'none',
  overflow: 'hidden',
  px: 0.5,
} as const;

const ButtonGroupLabel = ({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement => (
  <Box
    component="span"
    sx={{
      display: 'block',
      minWidth: 0,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    }}
  >
    {children}
  </Box>
);

export class WidgetButtonGroup extends WidgetSelectionBase {
  public getName(): string {
    return 'Button Group';
  }

  public getDescription(): string {
    return 'Adds a group of buttons that can also function as toggle buttons';
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(
        SOCKET_TYPE.IN,
        buttonGroupOptionsName,
        new ArrayType(),
        defaultOptions,
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        isToggleGroupName,
        new BooleanType(),
        true,
        false,
      ),
      Socket.getOptionalVisibilitySocket(
        SOCKET_TYPE.IN,
        selectedButtonIndex,
        new NumberType(true, 0, 10),
        0,
        () => this.getInputData(isToggleGroupName),
      ),
      Socket.getOptionalVisibilitySocket(
        SOCKET_TYPE.IN,
        variantName,
        new EnumType(variantOptions, undefined, true),
        variantOptions[0].text,
        () => !this.getInputData(isToggleGroupName),
      ),
      // empty by default: a group had no label before, and saved apps keep
      // showing none
      getLabelSocket(''),
      getLabelPositionSocket(),
      new Socket(
        SOCKET_TYPE.IN,
        colorName,
        new EnumType(colorOptions, undefined, true),
        colorOptions[0].text,
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        orientationName,
        new BooleanType(),
        false,
        false,
      ),
      getSizeSocket(),
      new Socket(SOCKET_TYPE.OUT, outName, new StringType(), undefined, false),
      new Socket(SOCKET_TYPE.OUT, outIndexName, new NumberType()),
    ];
  }

  public getDefaultNodeWidth(): number {
    return 340;
  }

  public getDefaultNodeHeight(): number {
    return 90;
  }

  getPreferredOutputSocketName(): string {
    return outName;
  }

  protected getOptionsSocketName(): string {
    return buttonGroupOptionsName;
  }

  protected getSelectedIndexSocketName(): string {
    return selectedButtonIndex;
  }

  handleButtonClick = async (index, instance?: TemplateInstanceHandle) => {
    // If we're in regular button mode (not toggle), or we're in exclusive toggle mode
    // simply set the selected index to the clicked button
    // If we're in non-exclusive toggle mode, we'd need state to track multiple selections
    // but since we're limited to a single output, we'll still use the last clicked
    await this.commitSelectedIndex(index, instance, 'Select Button');
  };

  getWidgetContent(props: HybridWidgetContentProps): React.ReactElement {
    const node = props.node as WidgetHybridBase;
    const options = props[buttonGroupOptionsName] || [];
    const selectedIndex = clampSelectedIndex(
      options,
      props[selectedButtonIndex],
    );

    // Get configuration props
    const isToggleMode = props[isToggleGroupName];
    const variant = useResolvedButtonVariant(props[variantName]);
    const groupRadius = useThemeTokens().radius;
    const color = props[colorName];
    const isVertical = props[orientationName];

    // Calculate dynamic font sizes based on node dimensions
    const size = useWidgetSize(props[sizeName]);
    const tokens = useSizeTokens(size);
    const fontSize = getWidgetFontSize(
      tokens,
      props.inDashboard,
      node.nodeHeight,
      12,
    );
    // a group had no label of its own look to keep, so on a page Default
    // shows one above it
    const label = props[labelName] ?? '';
    const chosenPosition = getLabelPosition(props);
    const position =
      chosenPosition === 'Default' && props.inDashboard && label !== ''
        ? 'Above'
        : chosenPosition;
    const { labelId } = useWidgetLabelIds();
    const groupLabelProps =
      position === 'Default' ? {} : { 'aria-labelledby': labelId };

    return (
      <WidgetPaper node={node} inDashboard={props.inDashboard}>
        <WidgetLabelFrame
          position={position}
          label={label}
          labelId={labelId}
          tokens={tokens}
          rowHeight={tokens.controlHeight}
        >
          <Box
            sx={{
              width: '100%',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                width: '100%',
                flex: 1,
              }}
            >
              {isToggleMode ? (
                // Toggle Button Group
                <Box
                  {...(position !== 'Default' && { role: 'group' })}
                  {...groupLabelProps}
                  sx={{
                    width: '100%',
                    display: 'flex',
                    flexDirection: isVertical ? 'column' : 'row',
                    justifyContent: 'safe center',
                    pointerEvents: props.disabled ? 'none' : undefined,
                  }}
                >
                  {options.map((option, index) => {
                    const isFirst = index === 0;
                    const isLast = index === options.length - 1;

                    return (
                      <Button
                        {...getWidgetControlProps(props.disabled)}
                        key={index}
                        title={String(option)}
                        variant={
                          selectedIndex === index ? 'contained' : 'outlined'
                        }
                        color={color}
                        size={getMuiSize(size)}
                        onClick={() =>
                          void (node as WidgetButtonGroup).handleButtonClick(
                            index,
                            props.templateInstance,
                          )
                        }
                        disabled={props.disabled}
                        sx={{
                          fontSize: fontSize,
                          minHeight: props.inDashboard
                            ? `${tokens.controlHeight}px`
                            : undefined,
                          flex: isVertical ? '0 0 auto' : '1 1 0',
                          minWidth: isVertical ? '90%' : 0,
                          ...(selectedIndex === index && {
                            boxShadow: 2,
                          }),
                          py: props.inDashboard ? 0 : 1.5,
                          ...buttonGroupButtonSx,
                          borderRadius: 0,
                          ...(isVertical
                            ? {
                                ...(isFirst && {
                                  borderTopLeftRadius: groupRadius,
                                  borderTopRightRadius: groupRadius,
                                }),
                                ...(isLast && {
                                  borderBottomLeftRadius: groupRadius,
                                  borderBottomRightRadius: groupRadius,
                                }),
                              }
                            : {
                                ...(isFirst && {
                                  borderTopLeftRadius: groupRadius,
                                  borderBottomLeftRadius: groupRadius,
                                }),
                                ...(isLast && {
                                  borderTopRightRadius: groupRadius,
                                  borderBottomRightRadius: groupRadius,
                                }),
                              }),
                          m: 0,
                          ...(isFirst
                            ? {}
                            : isVertical
                              ? { mt: '-1px' }
                              : { ml: '-1px' }),
                          ...(selectedIndex === index && {
                            position: 'relative',
                            zIndex: 1,
                          }),
                          '&.Mui-disabled': {
                            opacity: 0.7,
                            color: 'text.secondary',
                            backgroundColor:
                              variant === 'contained'
                                ? 'action.disabledBackground'
                                : 'transparent',
                            border:
                              variant === 'outlined' ? '1px solid' : 'none',
                            borderColor:
                              variant === 'outlined'
                                ? 'action.disabled'
                                : undefined,
                          },
                        }}
                      >
                        <ButtonGroupLabel>{option}</ButtonGroupLabel>
                      </Button>
                    );
                  })}
                </Box>
              ) : (
                // Regular Button Group
                <ButtonGroup
                  {...groupLabelProps}
                  variant={variant}
                  color={color}
                  size={getMuiSize(size)}
                  orientation={isVertical ? 'vertical' : 'horizontal'}
                  sx={{
                    justifyContent: 'center',
                    pointerEvents: props.disabled ? 'none' : undefined,
                    width: '100%',
                    '& .MuiButtonGroup-grouped': {
                      flex: '1 1 0',
                      minWidth: 0,
                    },
                  }}
                  disabled={props.disabled}
                >
                  {options.map((option, index) => (
                    <Button
                      {...getWidgetControlProps(props.disabled)}
                      key={index}
                      title={String(option)}
                      onClick={() =>
                        void (node as WidgetButtonGroup).handleButtonClick(
                          index,
                          props.templateInstance,
                        )
                      }
                      sx={{
                        fontSize: fontSize,
                        minHeight: props.inDashboard
                          ? `${tokens.controlHeight}px`
                          : undefined,
                        py: props.inDashboard ? 0 : 1.5,
                        ...buttonGroupButtonSx,
                      }}
                    >
                      <ButtonGroupLabel>{option}</ButtonGroupLabel>
                    </Button>
                  ))}
                </ButtonGroup>
              )}
            </Box>
          </Box>
        </WidgetLabelFrame>
      </WidgetPaper>
    );
  }
}

const switchDefaultData = false;
const switchDefaultName = 'Switch';

const controlName = 'Control';
const controlOptions: EnumStructure = [
  { text: 'Switch' },
  { text: 'Checkbox' },
];

const MUI_SWITCH_HEIGHT = 38;
// MUI's checkbox draws its icon inside this much padding
const CHECKBOX_PADDING = 9;

export class WidgetSwitch extends WidgetHybridBase {
  public getName(): string {
    return 'Switch';
  }

  public getDescription(): string {
    return 'Adds a switch or checkbox to toggle between values';
  }

  public getDocs(): string {
    return `One on/off value. "Control" shows it as a switch or as a checkbox; either
way "Out" is "On value" when it is on and "Off value" when it is off. For a
group of options to tick, use the Checkbox node.`;
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(
        SOCKET_TYPE.IN,
        initialValueName,
        new BooleanType(),
        switchDefaultData,
        false,
      ),
      new Socket(SOCKET_TYPE.IN, offValueName, new BooleanType(), false, false),
      new Socket(SOCKET_TYPE.IN, onValueName, new BooleanType(), true, false),
      new Socket(
        SOCKET_TYPE.IN,
        controlName,
        new EnumType(controlOptions, undefined, true),
        controlOptions[0].text,
        false,
      ),
      getLabelSocket(switchDefaultName),
      getLabelPositionSocket(),
      getColorSocket(),
      getSizeSocket(),
      new Socket(SOCKET_TYPE.OUT, outName, new BooleanType()),
    ];
  }

  public getVersion(): number {
    return 3;
  }

  public async migrate(previousVersion: number): Promise<void> {
    if (previousVersion < 2 && this.getInputSocketByName('Initial Selection')) {
      await this.replaceSocketWithOtherSocket(
        this.getInputSocketByName('Initial Selection'),
        this.getInputSocketByName(initialValueName),
      );
      // sockets got renamed
    }
    if (previousVersion < 3) {
      // 'On'/'Off' -> 'On value'/'Off value'
      await this.renameInputSocketPreservingData('On', onValueName);
      await this.renameInputSocketPreservingData('Off', offValueName);
    }
  }

  public getDefaultNodeWidth(): number {
    return 200;
  }

  public getDefaultNodeHeight(): number {
    return 104;
  }

  protected getBackPropagationTargets(): BackPropagation {
    return {
      SocketToGetValue: this.getInputSocketByName(initialValueName),
      SocketToTakeName: this.getInputSocketByName(labelName),
    };
  }

  protected async onExecute(
    inputObject: any,
    outputObject: any,
  ): Promise<void> {
    await super.onExecute(inputObject, outputObject);
    const onValue = inputObject[onValueName];
    const offValue = inputObject[offValueName];
    const newValue = inputObject[initialValueName] ? onValue : offValue;
    this.setInputData(initialValueName, newValue);
    this.setOutputData(outName, newValue);
  }

  handleOnChange = (value, instance?: TemplateInstanceHandle) => {
    void this.commitWidgetEdit(
      initialValueName,
      value,
      instance,
      'Toggle Switch',
      (newValue, node) => ({
        [outName]: node.getInputData(newValue ? onValueName : offValueName),
      }),
    );
  };

  getWidgetContent(props: HybridWidgetContentProps): React.ReactElement {
    const node = props.node as WidgetHybridBase;
    const size = useWidgetSize(props[sizeName]);
    const tokens = useSizeTokens(size);
    const position = getLabelPosition(props);
    const framed = position !== 'Default';
    const isCheckbox = props[controlName] === 'Checkbox';
    const { labelId, controlId } = useWidgetLabelIds();

    const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
      const checked = event.target.checked;
      (node as WidgetSwitch).handleOnChange(checked, props.templateInstance);
    };

    const pointerEvents = props.disabled ? ('none' as const) : undefined;
    const controlProps = {
      ...getWidgetControlProps(props.disabled),
      disabled: props.disabled,
      checked: props[initialValueName],
      color: props[colorName],
      onChange: handleChange,
      // on a page the control starts at the left edge, like a text field
      ...(props.inDashboard && { edge: 'start' as const }),
      ...((framed || isCheckbox) && { id: controlId }),
    };
    const canvasScale = {
      transform: `scale(${(node.nodeHeight / 60) * tokens.scale})`,
      pointerEvents,
    };
    const control = isCheckbox ? (
      <Checkbox
        {...controlProps}
        sx={
          props.inDashboard
            ? {
                '& .MuiSvgIcon-root': { fontSize: `${tokens.iconSize}px` },
                pointerEvents,
              }
            : canvasScale
        }
      />
    ) : (
      <Switch
        {...controlProps}
        size="medium"
        sx={
          props.inDashboard
            ? {
                zoom: tokens.controlHeight / MUI_SWITCH_HEIGHT,
                pointerEvents,
              }
            : canvasScale
        }
      />
    );

    if (framed) {
      return (
        <WidgetPaper node={node} inDashboard={props.inDashboard}>
          <WidgetLabelFrame
            position={position}
            label={props[labelName]}
            labelId={labelId}
            htmlFor={controlId}
            tokens={tokens}
            rowHeight={
              isCheckbox
                ? tokens.iconSize + 2 * CHECKBOX_PADDING
                : tokens.controlHeight
            }
          >
            <Box sx={{ display: 'flex' }}>{control}</Box>
          </WidgetLabelFrame>
        </WidgetPaper>
      );
    }

    return (
      <WidgetPaper node={node} inDashboard={props.inDashboard}>
        <FormControl
          component="fieldset"
          sx={{
            // centred on the canvas, at the left edge on a page
            margin: props.inDashboard ? 0 : 'auto',
            minHeight: props.inDashboard
              ? `${tokens.controlHeight}px`
              : undefined,
            justifyContent: 'center',
          }}
        >
          <Stack
            direction="row"
            spacing={1}
            // spaces with gap: Stack's spacing margins would reset the
            // control's edge margin that puts it at the left edge
            useFlexGap
            sx={{
              alignItems: 'center',
              minWidth: 'min-content',
              flexWrap: 'wrap',
              justifyContent: props.inDashboard ? 'flex-start' : 'center',
            }}
          >
            {control}
            <Typography
              {...(isCheckbox && { component: 'label', htmlFor: controlId })}
              sx={{
                mt: props.inDashboard ? '0' : `${node.nodeHeight / 24}px`,
                fontSize: props.inDashboard
                  ? `${tokens.fontSize}px`
                  : `${(node.nodeHeight / 6) * tokens.scale}px`,
              }}
            >
              {props[labelName]}
            </Typography>
          </Stack>
        </FormControl>
      </WidgetPaper>
    );
  }
}
