import React from 'react';
import { Box, LinearProgress, Typography } from '@mui/material';
import {
  WidgetHybridBase,
  WidgetPaper,
  getSizeSocket,
  sizeName,
  useWidgetSize,
  useSizeTokens,
  getLabelPosition,
  getLabelPositionSocket,
  useWidgetLabelIds,
  WidgetLabelFrame,
  INPUT_LINE_HEIGHT_EM,
} from './abstract';
import Socket from '../../classes/SocketClass';
import { BooleanType } from '../datatypes/booleanType';
import { ColorType } from '../datatypes/colorType';
import { EnumType } from '../datatypes/enumType';
import { NumberType } from '../datatypes/numberType';
import { StringType } from '../datatypes/stringType';
import { SOCKET_TYPE } from '../../utils/constants';
import { TRgba } from '../../utils/color';
import { WidgetContentProps } from '../../utils/interfaces';
import { BackPropagation } from '../../interfaces';
import { progressPercent, progressText } from './progressPercent';

// Socket names
const diodeInputName = 'Diode Input';
const diodeColorName = 'Diode Color';
const labelName = 'Label';
// how far the glow of a lit diode reaches past it is 1.5 times this
const GLOW_STRENGTH = 5;

export class WidgetDiode extends WidgetHybridBase {
  public getName(): string {
    return 'Diode';
  }

  public getDescription(): string {
    return 'A colored diode that can be on or off';
  }

  public getVersion(): number {
    return 2;
  }

  public async migrate(previousVersion: number): Promise<void> {
    await super.migrate(previousVersion);
    if (previousVersion < 2) {
      this.resizeAndDraw(160, 160);
    }
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(SOCKET_TYPE.IN, diodeInputName, new BooleanType(), true),
      new Socket(
        SOCKET_TYPE.IN,
        diodeColorName,
        new ColorType(),
        TRgba.white(),
        false,
      ),
      new Socket(SOCKET_TYPE.IN, labelName, new StringType(), 'Diode', false),
      getLabelPositionSocket(),
      getSizeSocket(),
    ];
  }

  public getDefaultNodeWidth(): number {
    return 160;
  }

  public getDefaultNodeHeight(): number {
    return 160;
  }

  protected getBackPropagationTargets(): BackPropagation {
    return {
      SocketToGetValue: this.getInputSocketByName(diodeInputName),
      SocketToTakeName: this.getInputSocketByName(labelName),
    };
  }

  protected async onExecute(
    inputObject: any,
    outputObject: any,
  ): Promise<void> {
    await super.onExecute(inputObject, outputObject);
    // No specific execution logic needed, just display
  }

  getWidgetContent(props: WidgetContentProps): React.ReactElement {
    const node = props.node;
    const isOn = props[diodeInputName];
    const diodeColor = TRgba.fromObject(props[diodeColorName]);

    // `size` further down is a pixel diameter, not a density step - keep the
    // two apart
    const widgetSize = useWidgetSize(props[sizeName]);
    const tokens = useSizeTokens(widgetSize);
    const size =
      Math.min(
        props.inDashboard ? 40 : node.nodeWidth * 0.5,
        props.inDashboard ? 40 : node.nodeHeight * 0.5,
      ) * tokens.scale;
    const position = getLabelPosition(props);
    const framed = position !== 'Default';
    const { labelId } = useWidgetLabelIds();
    // a page clips what a widget draws outside its box, so the light keeps
    // room for its glow
    const glowRoom = props.inDashboard ? Math.ceil(GLOW_STRENGTH * 1.5) : 0;

    // Create darker version of the color for off state or border
    const darkerColor = diodeColor.multiply(0.3);
    darkerColor.a = diodeColor.a * 0.4;

    const light = (
      <Box
        data-cy="diode-light"
        role="img"
        aria-label={isOn ? 'on' : 'off'}
        {...(framed && props[labelName] && { 'aria-describedby': labelId })}
        sx={{
          flexShrink: 0,
          width: size,
          height: size,
          margin: `${glowRoom}px`,
          borderRadius: '50%',
          // Replace the backgroundColor with gradient backgrounds
          background: isOn
            ? `radial-gradient(circle at 35% 35%, 
          ${diodeColor.lighten(0.5).hexa()}, 
          ${diodeColor.hexa()} 45%, 
          ${diodeColor.darken(0.2).hexa()} 80%)`
            : `radial-gradient(circle at 35% 35%, 
          ${darkerColor.lighten(0.3).hexa()}, 
          ${darkerColor.hexa()} 45%, 
          ${darkerColor.darken(0.1).hexa()} 80%)`,
          border: `${size * 0.05}px solid ${darkerColor.hexa()}`,
          boxShadow: isOn
            ? `0 0 ${GLOW_STRENGTH}px ${GLOW_STRENGTH / 2}px ${diodeColor.hexa()},
         inset 0 0 ${size * 0.1}px rgba(0,0,0,0.3)` // Inner shadow for depth
            : `inset 0 0 ${size * 0.1}px rgba(0,0,0,0.3)`, // Inner shadow for depth
          transition: isOn ? 'none' : 'box-shadow 0.3s ease',
        }}
      />
    );

    return (
      <WidgetPaper
        node={node as WidgetDiode}
        inDashboard={props.inDashboard}
        hasBackground={false}
      >
        {framed ? (
          // in a form the light sits at the start of the control column,
          // its glow's room inside it, and the label is the frame's
          <WidgetLabelFrame
            position={position}
            label={props[labelName]}
            labelId={labelId}
            tokens={tokens}
            rowHeight={size + 2 * glowRoom}
          >
            <Box sx={{ display: 'flex' }}>{light}</Box>
          </WidgetLabelFrame>
        ) : (
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              height: '100%',
            }}
          >
            {light}
            {props[labelName] && (
              <Typography
                variant="subtitle2"
                sx={{
                  fontSize: props.inDashboard
                    ? `${tokens.fontSize}px`
                    : `${(node.nodeHeight / 10) * tokens.scale}px`,
                  // the glow's room already sits under the light
                  mt: props.inDashboard ? 0 : 1,
                  textAlign: 'center',
                }}
              >
                {props[labelName]}
              </Typography>
            )}
          </Box>
        )}
      </WidgetPaper>
    );
  }
}

// Socket names
const progressValueName = 'Value';
const progressMaxName = 'Max';
const progressValueTextName = 'Value text';
const progressToneName = 'Tone';
// theme palette roles, so the bar follows light and dark
const PROGRESS_TONES = [
  'primary',
  'secondary',
  'success',
  'info',
  'warning',
  'error',
] as const;
type ProgressTone = (typeof PROGRESS_TONES)[number];

export class WidgetProgressBar extends WidgetHybridBase {
  public getName(): string {
    return 'Progress bar';
  }

  public getDescription(): string {
    return 'A bar that shows how far a value is towards its maximum';
  }

  public getDocs(): string {
    return `Fills to "${progressValueName}" out of "${progressMaxName}" (100 by default, so
a percentage needs no maximum). Values outside 0 and "${progressMaxName}" show
an empty or a full bar. "${progressValueTextName}" is the text beside the bar:
{{value}} and {{max}} stand for the two numbers, as in "{{value}}%" or
"{{value}} / {{max}} GB". Leave it empty to show the bar alone.
"${progressToneName}" picks its theme color.`;
  }

  public getTags(): string[] {
    return ['Indicator'].concat(super.getTags());
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(
        SOCKET_TYPE.IN,
        progressValueName,
        new NumberType(false, 0, 100),
        50,
        true,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        progressMaxName,
        new NumberType(false, 1, 1000),
        100,
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        labelName,
        new StringType(),
        'Progress',
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        progressValueTextName,
        new StringType(),
        '{{value}}%',
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        progressToneName,
        new EnumType(PROGRESS_TONES.map((tone) => ({ text: tone }))),
        'primary',
        false,
      ),
      getLabelPositionSocket(),
      getSizeSocket(),
    ];
  }

  public getDefaultNodeWidth(): number {
    return 240;
  }

  public getDefaultNodeHeight(): number {
    return 104;
  }

  protected getBackPropagationTargets(): BackPropagation {
    return {
      SocketToGetValue: this.getInputSocketByName(progressValueName),
      SocketToTakeName: this.getInputSocketByName(labelName),
    };
  }

  getWidgetContent(props: WidgetContentProps): React.ReactElement {
    const node = props.node;
    const percent = progressPercent(
      props[progressValueName],
      props[progressMaxName],
    );
    const tone: ProgressTone = PROGRESS_TONES.includes(props[progressToneName])
      ? props[progressToneName]
      : 'primary';
    const widgetSize = useWidgetSize(props[sizeName]);
    const tokens = useSizeTokens(widgetSize);
    const fontSize = props.inDashboard
      ? tokens.helperFontSize
      : (node.nodeHeight / 8) * tokens.scale;
    const position = getLabelPosition(props);
    const framed = position !== 'Default';
    const { labelId } = useWidgetLabelIds();
    const label = props[labelName];
    const valueText = progressText(
      props[progressValueTextName],
      props[progressValueName],
      props[progressMaxName],
    );
    // one line of text tall, so a Left label centres on the bar beside it
    const rowHeight = Math.round(tokens.fontSize * INPUT_LINE_HEIGHT_EM);

    const bar = (
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          width: '100%',
          minHeight: framed ? rowHeight : undefined,
        }}
      >
        <LinearProgress
          data-cy="progress-bar"
          variant="determinate"
          value={percent}
          color={tone}
          aria-label={framed || !label ? undefined : String(label)}
          {...(framed && label && { 'aria-labelledby': labelId })}
          sx={{
            flex: 1,
            height: Math.max(4, Math.round(tokens.controlHeight / 6)),
            borderRadius: 999,
          }}
        />
        {valueText !== '' && (
          <Typography
            component="span"
            color="text.secondary"
            sx={{
              fontSize: `${fontSize}px`,
              lineHeight: INPUT_LINE_HEIGHT_EM,
              whiteSpace: 'nowrap',
            }}
          >
            {valueText}
          </Typography>
        )}
      </Box>
    );

    return (
      <WidgetPaper
        node={node as WidgetProgressBar}
        inDashboard={props.inDashboard}
        hasBackground={false}
      >
        {framed ? (
          <WidgetLabelFrame
            position={position}
            label={label}
            labelId={labelId}
            tokens={tokens}
            rowHeight={rowHeight}
          >
            {bar}
          </WidgetLabelFrame>
        ) : (
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              gap: 0.5,
              width: '100%',
              height: '100%',
              px: props.inDashboard ? 0 : 2,
            }}
          >
            {label && (
              <Typography
                color="text.secondary"
                sx={{ fontSize: `${fontSize}px` }}
              >
                {label}
              </Typography>
            )}
            {bar}
          </Box>
        )}
      </WidgetPaper>
    );
  }
}
