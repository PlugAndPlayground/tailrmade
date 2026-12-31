import React, { useSyncExternalStore } from 'react';
import { Box, Typography } from '@mui/material';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPSocket from '../../classes/SocketClass';
import { StaticValue, UNKNOWN_STATIC_VALUE } from '../../classes/StaticValue';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import { NodeExecutionError } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import { NODE_TYPE_COLOR, SOCKET_TYPE } from '../../utils/constants';
import { DynamicImport } from '../../utils/dynamicImport';
import { ColorType } from '../datatypes/colorType';
import { EnumType } from '../datatypes/enumType';
import { ImageType } from '../datatypes/imageType';
import { JSONType } from '../datatypes/jsonType';
import { NumberType } from '../datatypes/numberType';
import { StringType } from '../datatypes/stringType';
import { SvgImageType } from '../datatypes/svgImageType';
import { mediaDetails } from './mediaHelpers';
import { ViewStore } from './viewStore';

const IMPORT_NAME = 'qrcode@1.5.4';

export const qrTextName = 'Text';
export const qrErrorCorrectionName = 'Error correction';
export const qrSizeName = 'Size (px)';
export const qrMarginName = 'Margin';
export const qrDarkName = 'Dark color';
export const qrLightName = 'Light color';

export const qrImageName = 'Image';
export const qrSvgName = 'SVG';
export const qrDetailsName = 'Details';

const ERROR_CORRECTION = [
  { text: 'Low (7%)', level: 'L' },
  { text: 'Medium (15%)', level: 'M' },
  { text: 'Quartile (25%)', level: 'Q' },
  { text: 'High (30%)', level: 'H' },
] as const;

interface QRCodeView {
  image: string;
  message: string;
}

const EMPTY_MESSAGE = 'Add a text to get its QR code';

const describeError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  return /too big/i.test(message)
    ? 'The text is too long for a QR code. Shorten it, or lower Error correction.'
    : `The QR code could not be made. ${message}`;
};

export class QRCodeGenerator extends HybridNode2 {
  readonly view = new ViewStore<QRCodeView>({
    image: '',
    message: EMPTY_MESSAGE,
  });

  public getName(): string {
    return 'QR code generator';
  }

  public getDescription(): string {
    return 'Turns a text or link into a QR code image';
  }

  public getDocs(): string {
    return `**Use it to** make a QR code from a link or any other text.

- **Image** is the code as a PNG, for an Image node or a download. **SVG** is the same code as a vector, for print.
- **Error correction** is how much of the code can be dirty or covered and still be read. More of it makes the code denser.
- **Margin** is the empty border, counted in the code's own squares. Readers expect 4.
- Keep **Dark color** clearly darker than **Light color**: many readers can't read a light code on a dark background.
- **Details** has a status (empty, ready or error), a message, the size in pixels and the number of squares per side.

It uses the [qrcode](https://github.com/soldair/node-qrcode) library.`;
  }

  // nothing in the body to edit, so it drags the node like a widget
  public isWidget(): boolean {
    return true;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.TRANSFORM);
  }

  public getDynamicImports(): string[] {
    return [IMPORT_NAME];
  }

  // Image is only ever made here, so an Image node wired to it loads nothing
  // from the web
  public getStaticOutputData(name: string): StaticValue {
    if (name !== qrImageName) return UNKNOWN_STATIC_VALUE;
    const value = this.getOutputData(qrImageName);
    return typeof value === 'string' &&
      (value === '' || value.startsWith('data:image/'))
      ? { known: true, value }
      : UNKNOWN_STATIC_VALUE;
  }

  public getDefaultNodeWidth(): number {
    return 240;
  }

  public getDefaultNodeHeight(): number {
    return Math.max(this.getMinNodeHeight(), 240);
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(SOCKET_TYPE.IN, qrTextName, new StringType(), 'Hello'),
      new PPSocket(
        SOCKET_TYPE.IN,
        qrErrorCorrectionName,
        new EnumType(ERROR_CORRECTION.map(({ text }) => ({ text }))),
        ERROR_CORRECTION[1].text,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        qrSizeName,
        new NumberType(true, 64, 2048),
        512,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        qrMarginName,
        new NumberType(true, 0, 10),
        4,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        qrDarkName,
        new ColorType(),
        TRgba.fromString('#000000'),
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        qrLightName,
        new ColorType(),
        TRgba.fromString('#FFFFFF'),
        false,
      ),
      new PPSocket(SOCKET_TYPE.OUT, qrImageName, new ImageType(), ''),
      new PPSocket(SOCKET_TYPE.OUT, qrSvgName, new SvgImageType(), '', false),
      new PPSocket(
        SOCKET_TYPE.OUT,
        qrDetailsName,
        new JSONType(),
        mediaDetails('empty', EMPTY_MESSAGE, { size: 0, modules: 0 }),
        false,
      ),
    ];
  }

  protected async onExecute(
    input: Record<string, any>,
    output: Record<string, unknown>,
  ): Promise<void> {
    const show = (
      status: 'empty' | 'ready' | 'error',
      message?: string,
      image = '',
      svg = '',
      facts = { size: 0, modules: 0 },
    ): void => {
      output[qrImageName] = image;
      output[qrSvgName] = svg;
      output[qrDetailsName] = mediaDetails(status, message, facts);
      this.view.update({ image, message: message ?? '' });
    };

    const text = String(input[qrTextName] ?? '');
    if (text === '') {
      show('empty', EMPTY_MESSAGE);
    } else {
      try {
        const QRCode = await DynamicImport.dynamicImport(IMPORT_NAME);
        const errorCorrectionLevel = (
          ERROR_CORRECTION.find(
            (option) => option.text === input[qrErrorCorrectionName],
          ) ?? ERROR_CORRECTION[1]
        ).level;
        const margin = Math.max(0, Math.round(Number(input[qrMarginName])));
        const modules: number = QRCode.create(text, { errorCorrectionLevel })
          .modules.size;
        // at least one pixel per square: below that the library picks its own
        const size = Math.max(
          Math.round(Number(input[qrSizeName])) || 0,
          modules + margin * 2,
        );
        const options = {
          errorCorrectionLevel,
          margin,
          width: size,
          color: {
            dark: input[qrDarkName].hexa(),
            light: input[qrLightName].hexa(),
          },
        };
        const [image, svg] = await Promise.all([
          QRCode.toDataURL(text, options),
          QRCode.toString(text, { ...options, type: 'svg' }),
        ]);
        show('ready', undefined, image, svg, { size, modules });
      } catch (error) {
        const message = describeError(error);
        show('error', message);
        this.setStatus(new NodeExecutionError(message));
      }
    }
    await super.onExecute(input, output);
  }

  onRemoved(): void {
    super.onRemoved();
    this.view.dispose();
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<QRCodeGenerator>,
  ): React.ReactElement {
    return <QRCodeGeneratorView {...props} />;
  }
}

const QRCodeGeneratorView: React.FC<
  HybridWidgetContentProps<QRCodeGenerator>
> = ({ node }) => {
  const { image, message } = useSyncExternalStore(
    node.view.subscribe,
    node.view.getState,
  );
  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Box
        sx={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: image ? 'transparent' : '#222',
        }}
      >
        {image ? (
          <img
            src={image}
            alt="QR code"
            data-cy="qr-code-image"
            draggable={false}
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          />
        ) : (
          <Typography
            variant="body2"
            data-cy="qr-code-message"
            sx={{ p: 2, textAlign: 'center', color: '#bbb' }}
          >
            {message}
          </Typography>
        )}
      </Box>
    </ErrorBoundary>
  );
};
