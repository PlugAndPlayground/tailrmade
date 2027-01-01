import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Box, Typography } from '@mui/material';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPSocket from '../../classes/SocketClass';
import type { StaticValue } from '../../classes/StaticValue';
import { UNKNOWN_STATIC_VALUE } from '../../classes/StaticValue';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import UpdateBehaviourClass from '../../classes/UpdateBehaviourClass';
import { CameraRisk, NodeRisk } from '../../classes/NodeRisk';
import { NodeExecutionError } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import {
  DEFAULT_IMAGE,
  NODE_TYPE_COLOR,
  SIMPLE_SIZE_OPTIONS,
  SOCKET_TYPE,
  TRIGGER_TYPE_OPTIONS,
} from '../../utils/constants';
import { BooleanType } from '../datatypes/booleanType';
import { DeferredPixiType } from '../datatypes/deferredPixiType';
import { DynamicEnumType } from '../datatypes/dynamicEnumType';
import { EnumType } from '../datatypes/enumType';
import { ImageResourceMapType } from '../datatypes/imageResourceMapType';
import { ImageType } from '../datatypes/imageType';
import { JSONType } from '../datatypes/jsonType';
import { MediaStreamType } from '../datatypes/mediaStreamType';
import { NumberType } from '../datatypes/numberType';
import { TriggerType } from '../datatypes/triggerType';
import { LivePush } from './livePush';
import { LiveVideoOutput, parkVideo } from './liveVideoOutput';
import { MediaInput, sharedMediaDevices } from './mediaDevices';
import {
  CAMERA_RESOLUTIONS,
  DEFAULT_CAMERA_RESOLUTION,
  DEFAULT_DEVICE_LABEL,
  buildVideoConstraints,
  getDeviceOptions,
  isProblem,
  mediaDetails,
  mediaDocs,
} from './mediaHelpers';
import {
  canTurnOn,
  mediaBodyGrabThroughSx,
  MediaStatusOverlay,
  turnOn,
} from './mediaStatusOverlay';
import { wantsLiveTexture, wantsMediaStream } from './mediaWiring';
import { captureScale, captureStill, staticStill } from './stillImage';

export const webcamActiveName = 'Active';
export const webcamCameraName = 'Camera';
export const webcamResolutionName = 'Resolution';
export const webcamMirrorName = 'Mirror';
export const webcamCaptureName = 'Capture';
export const webcamCaptureEveryName = 'Capture every (s)';
export const webcamCaptureSizeName = 'Capture size';

export const webcamStreamName = 'Stream';
export const webcamGraphicsName = 'Graphics';
export const webcamTextureName = 'Texture';
export const webcamImageName = 'Image';
export const webcamDetailsName = 'Details';

export interface CameraDetails {
  width: number;
  height: number;
  frameRate: number | null;
  name: string | null;
  facingMode: string | null;
  mirrored: boolean;
}

// What the camera delivers, read from the track rather than the request:
// browsers pick the nearest size and rate they can
function describeCamera(
  live: LiveCamera | undefined,
  mirrored: boolean,
): CameraDetails {
  const track = live?.stream.getVideoTracks()[0];
  const settings = track?.getSettings?.() ?? {};
  return {
    width: live?.video.videoWidth ?? 0,
    height: live?.video.videoHeight ?? 0,
    frameRate:
      typeof settings.frameRate === 'number'
        ? Math.round(settings.frameRate)
        : null,
    name: track?.label || null,
    facingMode: settings.facingMode ?? null,
    mirrored,
  };
}

/** What exists while the camera runs. */
interface LiveCamera {
  stream: MediaStream;
  video: HTMLVideoElement;
}

export class Webcam extends HybridNode2 {
  readonly media = new MediaInput('camera');
  private live?: LiveCamera;
  private unsubscribeMedia?: () => void;
  private unsubscribeDevices?: () => void;
  private captureTimer?: number;
  private captureEverySeconds = 0;
  private hiddenByTab = false;
  private picture = new LiveVideoOutput(this, {
    graphicsName: webcamGraphicsName,
    textureName: webcamTextureName,
    isMirrored: () => Boolean(this.getInputData(webcamMirrorName)),
    onSize: () => void this.executeOptimizedChain(),
  });
  private imagePush = new LivePush(this, [webcamImageName]);
  // the same placeholder as every image output until the first picture
  private lastImage: string = DEFAULT_IMAGE;

  /** For tests and the frame rate check: frames handed downstream so far. */
  get framesPushed(): number {
    return this.picture.framesPushed;
  }

  get framesSkipped(): number {
    return this.picture.framesSkipped;
  }

  public getName(): string {
    return 'Webcam';
  }

  public getDescription(): string {
    return 'Shows your camera live, for filters, snapshots and recordings';
  }

  public getDocs(): string {
    const shared = mediaDocs(
      'camera',
      'the live camera',
      ', so opening an app never turns your camera on by itself',
    );
    return `**Use it to** see your camera live. ${shared.intro}

${shared.stream}
- **Graphics** draws the live picture, for Combine objects and the other Draw nodes, on the canvas and on app pages.
- **Texture** is the live picture for **Draw shader**: wire it into the shader's Images input. It stays the same texture while the camera is off, black, so a shader keeps working.
- **Image** is a still picture, taken on **Capture** and every **Capture every (s)** seconds, if that isn't 0.
- **Details** says what the camera actually delivers: width, height, frame rate, camera name, facing mode (user or environment, on phones) and whether the picture is mirrored. Width and height are 0 while the camera is off. ${shared.status}

Nodes wired to Graphics and Texture update with every new camera frame. The camera stops when Active goes off, the node is removed, the app is closed or the tab is hidden.`;
  }

  // Shift+C and the node menu's combine wire its Graphics into Combine objects
  public reactsToCombineDrawKeyBinding(): boolean {
    return true;
  }

  // on the canvas its Turn on button takes a click and the rest drags the
  // node, like a widget: there is nothing in the body to edit
  public isWidget(): boolean {
    return true;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getRisks(): NodeRisk[] {
    return [new CameraRisk()];
  }

  public getStaticOutputData(name: string): StaticValue {
    return name === webcamImageName
      ? staticStill(this.getOutputData(webcamImageName))
      : UNKNOWN_STATIC_VALUE;
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.INPUT);
  }

  public getUpdateBehaviour(): UpdateBehaviourClass {
    return new UpdateBehaviourClass(true, true, false, 1000, this);
  }

  public getDefaultNodeWidth(): number {
    return 320;
  }

  public getDefaultNodeHeight(): number {
    return Math.max(this.getMinNodeHeight(), 240);
  }

  // A wire dropped on the node takes the live output that fits it, not the
  // still picture just because that one is visible.
  public getSocketForNewConnection(socket: PPSocket): PPSocket | undefined {
    if (wantsMediaStream(socket)) {
      return this.getOutputSocketByName(webcamStreamName);
    }
    return wantsLiveTexture(socket)
      ? this.getOutputSocketByName(webcamTextureName)
      : super.getSocketForNewConnection(socket);
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(SOCKET_TYPE.IN, webcamActiveName, new BooleanType(), false),
      new PPSocket(
        SOCKET_TYPE.IN,
        webcamCameraName,
        new DynamicEnumType(
          () =>
            getDeviceOptions(
              sharedMediaDevices.getDevices('camera'),
              'camera',
            ).map((text) => ({ text })),
          () => void this.executeOptimizedChain(),
        ),
        DEFAULT_DEVICE_LABEL,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        webcamResolutionName,
        new EnumType(CAMERA_RESOLUTIONS.map(({ text }) => ({ text }))),
        DEFAULT_CAMERA_RESOLUTION,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        webcamMirrorName,
        new BooleanType(),
        true,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        webcamCaptureName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'captureImage'),
        0,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        webcamCaptureEveryName,
        new NumberType(false, 0, 60),
        0,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        webcamCaptureSizeName,
        new EnumType(SIMPLE_SIZE_OPTIONS, undefined, true),
        SIMPLE_SIZE_OPTIONS[1].text,
        false,
      ),
      new PPSocket(SOCKET_TYPE.OUT, webcamStreamName, new MediaStreamType()),
      new PPSocket(
        SOCKET_TYPE.OUT,
        webcamGraphicsName,
        new DeferredPixiType(),
        undefined,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        webcamTextureName,
        new ImageResourceMapType(),
        undefined,
        false,
      ),
      new PPSocket(SOCKET_TYPE.OUT, webcamImageName, new ImageType()),
      new PPSocket(
        SOCKET_TYPE.OUT,
        webcamDetailsName,
        new JSONType(),
        mediaDetails('off', undefined, describeCamera(undefined, false)),
        false,
      ),
    ];
  }

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    this.listenOnce();
    const active = Boolean(input[webcamActiveName]) && !this.hiddenByTab;
    this.media.apply(
      active,
      buildVideoConstraints(
        sharedMediaDevices.getDevices('camera'),
        String(input[webcamCameraName] ?? DEFAULT_DEVICE_LABEL),
        String(input[webcamResolutionName] ?? DEFAULT_CAMERA_RESOLUTION),
      ),
    );
    this.syncLiveVideo();
    this.setCaptureEvery(Number(input[webcamCaptureEveryName]) || 0);

    const { status, message } = this.media.getSnapshot();
    if (isProblem(status)) {
      this.setStatus(new NodeExecutionError(message ?? status));
    }

    const live = this.live;
    output[webcamStreamName] = live?.stream;
    const shownStatus =
      status === 'on' && !live?.video.videoWidth ? 'asking' : status;
    output[webcamDetailsName] = mediaDetails(
      shownStatus,
      message,
      describeCamera(live, Boolean(input[webcamMirrorName])),
    );
    output[webcamImageName] = this.lastImage;
    this.picture.refresh();
    output[webcamTextureName] = { Image: this.picture.getTexture() };
    output[webcamGraphicsName] = this.picture.getGraphics();

    await super.onExecute(input, output);
  }

  private listenOnce(): void {
    if (this.unsubscribeMedia) return;
    // the camera comes up (or fails) after the prompt, outside any execution
    this.unsubscribeMedia = this.media.subscribe(() => {
      if (!this.destroyed) void this.executeOptimizedChain();
    });
    this.unsubscribeDevices = sharedMediaDevices.onDevicesChanged(() =>
      this.redraw(),
    );
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  private onVisibilityChange = (): void => {
    const hidden = document.visibilityState === 'hidden';
    if (hidden === this.hiddenByTab) return;
    this.hiddenByTab = hidden;
    // stop on hide, start again on show if Active is still on
    void this.executeOptimizedChain();
  };

  // --- the live video ----------------------------------------------------------

  private syncLiveVideo(): void {
    const stream = this.media.stream;
    if (this.live && this.live.stream === stream) return;
    this.tearDownLiveVideo();
    if (!stream) return;

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.dataset.cy = 'webcam-hidden-video';
    parkVideo(video);
    video.srcObject = stream;
    this.live = { stream, video };
    this.picture.attach(video);
    video.play().catch(() => {
      // autoplay of a muted inline video is allowed; a failure shows as no picture
    });
  }

  private tearDownLiveVideo(): void {
    const live = this.live;
    if (!live) return;
    this.live = undefined;
    this.picture.detach();
    live.video.srcObject = null;
    live.video.remove();
  }

  // --- still pictures --------------------------------------------------------

  captureImage = async (): Promise<void> => {
    const video = this.live?.video;
    if (!video?.videoWidth) return;
    this.lastImage = captureStill(
      video,
      captureScale(this.getInputData(webcamCaptureSizeName)),
      // the picture matches what the preview shows
      Boolean(this.getInputData(webcamMirrorName)),
    );
    this.setOutputData(webcamImageName, this.lastImage);
    this.imagePush.push();
  };

  private setCaptureEvery(seconds: number): void {
    const wanted = this.live ? Math.max(0, seconds) : 0;
    if (wanted === this.captureEverySeconds) return;
    this.captureEverySeconds = wanted;
    window.clearInterval(this.captureTimer);
    this.captureTimer = undefined;
    if (wanted > 0) {
      this.captureTimer = window.setInterval(() => {
        // a capture still being used downstream is not replaced yet
        if (!this.imagePush.busy) void this.captureImage();
      }, wanted * 1000);
    }
  }

  // --- lifecycle ---------------------------------------------------------------

  onRemoved(): void {
    super.onRemoved();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.clearInterval(this.captureTimer);
    this.unsubscribeMedia?.();
    this.unsubscribeDevices?.();
    this.tearDownLiveVideo();
    this.media.dispose();
    this.picture.dispose();
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<Webcam>,
  ): React.ReactElement {
    return <WebcamView {...props} />;
  }
}

const WebcamView: React.FC<HybridWidgetContentProps<Webcam>> = ({
  node,
  ...props
}) => {
  const { status, stream, message } = useSyncExternalStore(
    node.media.subscribe,
    node.media.getSnapshot,
  );
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== (stream ?? null)) video.srcObject = stream ?? null;
    if (stream) video.play().catch(() => {});
  }, [stream]);

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Box
        sx={{
          position: 'relative',
          width: '100%',
          height: '100%',
          bgcolor: '#000',
          overflow: 'hidden',
          ...mediaBodyGrabThroughSx(node, Boolean(props.inDashboard)),
        }}
      >
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          data-cy="webcam-preview"
          style={{
            display: stream ? 'block' : 'none',
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            transform: props[webcamMirrorName] ? 'scaleX(-1)' : undefined,
            pointerEvents: 'none',
          }}
        />
        <MediaStatusOverlay
          kind="camera"
          status={status}
          message={message}
          offText="Camera off"
          onTurnOn={
            canTurnOn(node, webcamActiveName)
              ? () => turnOn(node, webcamActiveName)
              : undefined
          }
          deviceLabel={stream?.getVideoTracks()[0]?.label}
        />
        {!stream && (
          <Typography
            variant="caption"
            sx={{ position: 'absolute', bottom: 4, left: 8, color: '#888' }}
          >
            {String(props[webcamResolutionName] ?? '')}
          </Typography>
        )}
      </Box>
    </ErrorBoundary>
  );
};
