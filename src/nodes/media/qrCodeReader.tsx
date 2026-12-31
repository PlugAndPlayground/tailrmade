import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Box, Typography } from '@mui/material';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import FlowLogic from '../../classes/FlowLogic';
import type PPNode from '../../classes/NodeClass';
import PPSocket from '../../classes/SocketClass';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import {
  NodeRisk,
  UNLISTED_IMAGE_ADDRESS,
  getImageSourceRisks,
  isRemoteImageSource,
} from '../../classes/NodeRisk';
import { NodeExecutionError } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import { NODE_TYPE_COLOR, SOCKET_TYPE } from '../../utils/constants';
import { DynamicImport, NPM_CDN } from '../../utils/dynamicImport';
import { WorkerRpcClient } from '../data/worker/WorkerRpcClient';
import { EnumType } from '../datatypes/enumType';
import { ImageType } from '../datatypes/imageType';
import { JSONType } from '../datatypes/jsonType';
import { MediaStreamType, isMediaStream } from '../datatypes/mediaStreamType';
import { NumberType } from '../datatypes/numberType';
import { StringType } from '../datatypes/stringType';
import {
  CODE_KINDS,
  CodeTracker,
  DEFAULT_CODE_KIND,
  FoundCode,
  Point,
  fitWithin,
  formatsFor,
} from './codeReading';
import { LivePush } from './livePush';
import { mediaDetails } from './mediaHelpers';
import { ViewStore } from './viewStore';

const IMPORT_NAME = 'zxing-wasm@3.1.9/reader';

export const readerStreamName = 'Stream';
export const readerImageName = 'Image';
export const readerCodesName = 'Codes';
export const readerRateName = 'Scans per second';

export const readerTextName = 'Text';
export const readerFoundName = 'Found';
export const readerDetailsName = 'Details';

// thin barcode lines need the pixels, more than this only costs time
const LONGEST_FRAME_SIDE = 1280;
const LONGEST_IMAGE_SIDE = 2400;

type ReaderStatus = 'off' | 'loading' | 'scanning' | 'done' | 'error';

interface ReaderView {
  status: ReaderStatus;
  message?: string;
  stream?: MediaStream;
  image?: string;
  // of the scanned picture, the space the corners are in
  width: number;
  height: number;
  // is a code in view, and where, if the last scan saw it
  visible: boolean;
  corners?: Point[];
  text: string;
  format: string | null;
}

const OFF_VIEW: Omit<ReaderView, 'text' | 'format'> = {
  status: 'off',
  message: undefined,
  stream: undefined,
  image: undefined,
  width: 0,
  height: 0,
  visible: false,
  corners: undefined,
};

const describeView = (view: ReaderView) =>
  mediaDetails(view.status, view.message, {
    visible: view.visible,
    format: view.format,
    corners: view.corners ?? null,
    width: view.width,
    height: view.height,
  });

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const loadImage = (source: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    // without it the browser won't let the pixels of a remote image be read
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(
        new Error(
          'The image could not be loaded. Its site may not allow other sites to read it.',
        ),
      );
    image.src = source;
  });

export class QRCodeReader extends HybridNode2 {
  readonly view = new ViewStore<ReaderView>({
    ...OFF_VIEW,
    text: '',
    format: null,
  });
  private tracker = new CodeTracker();
  private foundCount = 0;
  private video?: HTMLVideoElement;
  private scanTimer?: number;
  private canvas?: HTMLCanvasElement;
  private scannedImage?: string;
  private reporting: Promise<void> = Promise.resolve();
  private publishedDetails = '';
  private detailsPush = new LivePush(this, [readerDetailsName]);
  private decoder = new WorkerRpcClient(
    () => new Worker(new URL('./code-reader-worker.ts', import.meta.url)),
    {
      name: 'Code reader',
      // the first scan also downloads the decoder, about 1 MB
      timeoutMs: 60000,
      timeoutMessage: 'Reading the picture took too long.',
    },
  );

  public getName(): string {
    return 'QR code and barcode reader';
  }

  public getDescription(): string {
    return 'Reads QR codes and barcodes from a live camera or an image';
  }

  public getDocs(): string {
    return `**Use it to** scan codes. Wire **Stream** from Webcam into **Stream** for live scanning, or a picture into **Image**. While a stream is live, Image is ignored.

- **Text** is what the last code says. It stays when the code leaves the picture.
- **Found** counts up with each new code, after the nodes wired to Text have run, so it can trigger the next step. Holding a code still counts once; showing it again after a second counts again.
- **Details** has a status (off, loading, scanning, done or error), a message, whether a code is **visible** right now, its format, its corners, and the width and height of the picture the corners are in.
- **Codes** limits the search to QR codes or to barcodes.
- **Scans per second** is the most it tries. It never starts a scan before the last one is done.

It reads QR, Micro QR, Data Matrix, Aztec, PDF417, EAN, UPC, Code 128, Code 39, Code 93, Codabar, ITF and DataBar. A UPC-A code is read as its EAN-13 number, with a 0 in front.

Pictures are read on this computer and never sent anywhere. It uses the [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) library.`;
  }

  // nothing in the body to edit, so it drags the node like a widget
  public isWidget(): boolean {
    return true;
  }

  public getTags(): string[] {
    return ['Media', 'Input'].concat(super.getTags());
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.INPUT);
  }

  public getDynamicImports(): string[] {
    return [IMPORT_NAME];
  }

  // An address that only arrives while the app runs is refused in loadPixels,
  // so there is nothing to list for it
  public getRisks(): NodeRisk[] {
    const image = this.getStaticInputData(readerImageName);
    return image.known ? getImageSourceRisks(image.value, false) : [];
  }

  public getDefaultNodeWidth(): number {
    return 320;
  }

  public getDefaultNodeHeight(): number {
    return Math.max(this.getMinNodeHeight(), 240);
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(SOCKET_TYPE.IN, readerStreamName, new MediaStreamType()),
      new PPSocket(SOCKET_TYPE.IN, readerImageName, new ImageType(), ''),
      new PPSocket(
        SOCKET_TYPE.IN,
        readerCodesName,
        new EnumType(CODE_KINDS.map(({ text }) => ({ text }))),
        DEFAULT_CODE_KIND,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        readerRateName,
        new NumberType(false, 0.5, 30),
        5,
        false,
      ),
      new PPSocket(SOCKET_TYPE.OUT, readerTextName, new StringType(), ''),
      // counts up, so that a trigger input wired to it fires
      new PPSocket(
        SOCKET_TYPE.OUT,
        readerFoundName,
        new NumberType(true, 0, 100),
        0,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        readerDetailsName,
        new JSONType(),
        describeView({ ...OFF_VIEW, text: '', format: null }),
        false,
      ),
    ];
  }

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    const stream = input[readerStreamName];
    const image = input[readerImageName];
    if (
      isMediaStream(stream) &&
      stream.active &&
      stream.getVideoTracks().length > 0
    ) {
      this.scannedImage = undefined;
      this.startScanning(stream);
    } else {
      this.stopScanning();
      if (typeof image === 'string' && image !== '') {
        await this.scanImage(image, input[readerCodesName]);
      } else {
        this.scannedImage = undefined;
        this.view.update(OFF_VIEW);
      }
    }

    const { state } = this.view;
    if (state.status === 'error') {
      this.setStatus(new NodeExecutionError(state.message));
    }
    const details = describeView(state);
    this.publishedDetails = JSON.stringify(details);
    output[readerTextName] = state.text;
    output[readerFoundName] = this.foundCount;
    output[readerDetailsName] = details;
    await super.onExecute(input, output);
  }

  // --- a single picture --------------------------------------------------------

  private async scanImage(source: string, codes: unknown): Promise<void> {
    const key = `${String(codes)}|${source}`;
    // the node also runs for other reasons, such as the camera going off
    if (key === this.scannedImage) return;
    this.scannedImage = key;
    this.tracker.reset();
    this.view.update({ ...OFF_VIEW, status: 'loading' });
    try {
      const picture = await this.loadPixels(source);
      const [code] = await this.decode(picture, codes);
      // a newer picture, or a stream, came in meanwhile
      if (this.destroyed || this.scannedImage !== key) return;
      this.view.update({
        status: 'done',
        message: code ? undefined : 'No code was found in the image',
        image: source,
        width: picture.width,
        height: picture.height,
        visible: Boolean(code),
        corners: code?.corners,
        ...(code ? { text: code.text, format: code.format } : {}),
      });
      if (code) {
        // once this execution has handed on the text
        window.setTimeout(() => this.countFound());
      }
    } catch (error) {
      if (this.destroyed || this.scannedImage !== key) return;
      // so that running the node again tries again
      this.scannedImage = undefined;
      this.view.update({
        ...OFF_VIEW,
        status: 'error',
        message: errorText(error),
      });
    }
  }

  private async loadPixels(source: string): Promise<ImageData> {
    if (
      isRemoteImageSource(source) &&
      !this.getStaticInputData(readerImageName).known
    ) {
      throw new Error(UNLISTED_IMAGE_ADDRESS);
    }
    const image = await loadImage(source);
    return this.grabPixels(
      image,
      image.naturalWidth,
      image.naturalHeight,
      LONGEST_IMAGE_SIDE,
    );
  }

  // --- a live stream -----------------------------------------------------------

  private startScanning(stream: MediaStream): void {
    if (this.video?.srcObject === stream) return;
    this.stopScanning();
    this.tracker.reset();

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    // Safari pauses media elements that aren't in the document
    Object.assign(video.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none',
    });
    video.dataset.cy = 'code-reader-hidden-video';
    document.body.appendChild(video);
    video.srcObject = stream;
    video.play().catch(() => {
      // autoplay of a muted inline video is allowed; a failure shows as no picture
    });
    this.video = video;
    this.view.update({ ...OFF_VIEW, status: 'loading', stream });
    void this.scanLoop(video);
  }

  private stopScanning(): void {
    window.clearTimeout(this.scanTimer);
    if (!this.video) return;
    this.video.srcObject = null;
    this.video.remove();
    this.video = undefined;
  }

  /** One scan, then the next: a slow scan delays the next, none pile up. */
  private async scanLoop(video: HTMLVideoElement): Promise<void> {
    const started = performance.now();
    const stream = video.srcObject as MediaStream;
    if (!stream.active) {
      // the source stopped without telling this node
      this.stopScanning();
      this.view.update(OFF_VIEW);
      this.publishDetails();
      return;
    }
    let failed = false;
    if (video.videoWidth) {
      try {
        const frame = this.grabPixels(
          video,
          video.videoWidth,
          video.videoHeight,
          LONGEST_FRAME_SIDE,
        );
        const codes = await this.decode(
          frame,
          this.getInputData(readerCodesName),
        );
        if (this.destroyed || this.video !== video) return;
        this.onScanned(codes, frame);
      } catch (error) {
        if (this.destroyed || this.video !== video) return;
        failed = true;
        this.view.update({
          status: 'error',
          message: errorText(error),
          visible: false,
          corners: undefined,
        });
        this.publishDetails();
      }
    }
    const rate = Math.max(0.5, Number(this.getInputData(readerRateName)) || 5);
    const wait = 1000 / rate - (performance.now() - started);
    this.scanTimer = window.setTimeout(
      () => void this.scanLoop(video),
      // the decoder may only be out of reach for now: try again, but slowly
      failed ? 5000 : Math.max(0, wait),
    );
  }

  private onScanned(codes: FoundCode[], frame: ImageData): void {
    const { visible, inView, isNew } = this.tracker.update(
      codes,
      performance.now(),
    );
    this.view.update({
      status: 'scanning',
      message: undefined,
      width: frame.width,
      height: frame.height,
      visible: inView,
      corners: visible?.corners,
      ...(isNew && visible
        ? { text: visible.text, format: visible.format }
        : {}),
    });
    if (isNew && visible) {
      const { text } = visible;
      // in order, and never dropped, however slow the nodes downstream are
      this.reporting = this.reporting
        .then(() => this.report(text))
        .catch((error) => console.warn('Reporting a code failed', error));
    }
    this.publishDetails();
  }

  private async report(text: string): Promise<void> {
    if (this.destroyed) return;
    this.setOutputData(readerTextName, text);
    const targets = new LivePush(this, [readerTextName]).getTargets();
    if (targets.length) {
      await FlowLogic.executeOptimizedChainBatch(
        targets as unknown as PPNode[],
        this.id,
      );
    }
    // last, so that whatever it triggers finds the text in place
    this.countFound();
  }

  private countFound(): void {
    if (this.destroyed) return;
    this.foundCount += 1;
    this.setOutputData(readerFoundName, this.foundCount);
    new LivePush(this, [readerFoundName]).push();
  }

  /** Corners move with every scan, so a busy chain skips some of these. */
  private publishDetails(): void {
    const details = describeView(this.view.state);
    const published = JSON.stringify(details);
    if (published === this.publishedDetails || this.detailsPush.busy) return;
    this.publishedDetails = published;
    this.setOutputData(readerDetailsName, details);
    this.detailsPush.push();
  }

  // --- pixels and decoder --------------------------------------------------------

  private grabPixels(
    source: CanvasImageSource,
    sourceWidth: number,
    sourceHeight: number,
    longest: number,
  ): ImageData {
    const { width, height } = fitWithin(sourceWidth, sourceHeight, longest);
    this.canvas ??= document.createElement('canvas');
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const context = this.canvas.getContext('2d', { willReadFrequently: true })!;
    // a code on a transparent background is meant to be seen on white
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(source, 0, 0, width, height);
    return context.getImageData(0, 0, width, height);
  }

  private async decode(
    picture: ImageData,
    codes: unknown,
  ): Promise<FoundCode[]> {
    // The worker can't use DynamicImport, but gets the same file from the
    // browser's cache once this has loaded it
    await DynamicImport.dynamicImport(IMPORT_NAME);
    return this.decoder.request<FoundCode[]>({
      url: NPM_CDN + IMPORT_NAME,
      image: picture,
      formats: formatsFor(codes),
    });
  }

  onRemoved(): void {
    super.onRemoved();
    this.stopScanning();
    this.decoder.dispose();
    this.view.dispose();
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<QRCodeReader>,
  ): React.ReactElement {
    return <QRCodeReaderView {...props} />;
  }
}

const statusText = ({ status, message }: ReaderView): string | undefined => {
  switch (status) {
    case 'off':
      return 'Wire in the Stream of a Webcam, or an Image';
    case 'loading':
      return 'Getting ready…';
    default:
      return message;
  }
};

const QRCodeReaderView: React.FC<HybridWidgetContentProps<QRCodeReader>> = ({
  node,
}) => {
  const view = useSyncExternalStore(node.view.subscribe, node.view.getState);
  const { stream, image, width, height, corners, text, status } = view;
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== (stream ?? null)) video.srcObject = stream ?? null;
    if (stream) video.play().catch(() => {});
  }, [stream]);

  const shown = statusText(view);
  const fill = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: 'contain',
  } as const;

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Box
        sx={{
          position: 'relative',
          width: '100%',
          height: '100%',
          bgcolor: '#000',
          overflow: 'hidden',
        }}
      >
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          data-cy="code-reader-preview"
          style={{ ...fill, display: stream ? 'block' : 'none' }}
        />
        {image && <img src={image} alt="" draggable={false} style={fill} />}
        {corners && width > 0 && (
          // the same fit as the picture under it, so the outline lines up
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="xMidYMid meet"
            data-cy="code-reader-outline"
            style={fill}
          >
            <polygon
              points={corners.map(({ x, y }) => `${x},${y}`).join(' ')}
              fill="rgba(0, 230, 118, 0.2)"
              stroke="#00e676"
              strokeWidth={3}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        {shown && (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              p: 2,
              bgcolor: image || stream ? 'rgba(0, 0, 0, 0.5)' : undefined,
            }}
          >
            <Typography
              variant="body2"
              data-cy="code-reader-status"
              sx={{
                textAlign: 'center',
                color: status === 'error' ? '#ff8a80' : '#ddd',
              }}
            >
              {shown}
            </Typography>
          </Box>
        )}
        {text && !shown && (
          <Typography
            variant="caption"
            noWrap
            data-cy="code-reader-text"
            sx={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              px: 1,
              py: 0.5,
              color: '#fff',
              bgcolor: 'rgba(0, 0, 0, 0.6)',
            }}
          >
            {text}
          </Typography>
        )}
      </Box>
    </ErrorBoundary>
  );
};
