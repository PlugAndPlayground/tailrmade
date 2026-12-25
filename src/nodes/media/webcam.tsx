import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import * as PIXI from 'pixi.js';
import { Box, Typography } from '@mui/material';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPGraph from '../../classes/GraphClass';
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
import {
  DeferredPixiType,
  DeferredPixiTypeInterface,
} from '../datatypes/deferredPixiType';
import { DynamicEnumType } from '../datatypes/dynamicEnumType';
import { EnumType } from '../datatypes/enumType';
import { ImageResourceMapType } from '../datatypes/imageResourceMapType';
import { ImageType } from '../datatypes/imageType';
import { JSONType } from '../datatypes/jsonType';
import { MediaStreamType } from '../datatypes/mediaStreamType';
import { NumberType } from '../datatypes/numberType';
import { StringType } from '../datatypes/stringType';
import { TriggerType } from '../datatypes/triggerType';
import { LivePush } from './livePush';
import { MediaInput, sharedMediaDevices } from './mediaDevices';
import {
  CAMERA_RESOLUTIONS,
  DEFAULT_CAMERA_RESOLUTION,
  DEFAULT_DEVICE_LABEL,
  buildVideoConstraints,
  getDeviceOptions,
} from './mediaHelpers';
import {
  canTurnOn,
  mediaBodyGrabThroughSx,
  MediaStatusOverlay,
  turnOn,
} from './mediaStatusOverlay';

export const webcamActiveName = 'Active';
export const webcamCameraName = 'Camera';
export const webcamResolutionName = 'Resolution';
export const webcamMirrorName = 'Mirror';
export const webcamCaptureName = 'Capture';
export const webcamCaptureEveryName = 'Capture every';
export const webcamCaptureSizeName = 'Capture size';

export const webcamStreamName = 'Stream';
export const webcamGraphicsName = 'Graphics';
export const webcamTextureName = 'Texture';
export const webcamImageName = 'Image';
export const webcamDetailsName = 'Details';
export const webcamStatusName = 'Status';

// a webcam photo is a photo: jpeg is a tenth of the png size at no visible cost
const SNAPSHOT_TYPE = 'image/jpeg';
const SNAPSHOT_QUALITY = 0.92;
// without requestVideoFrameCallback we can't see new frames, so cap the guess
const FALLBACK_FRAME_MS = 1000 / 30;

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/** What exists while the camera runs: one video element and its texture. */
export interface CameraDetails {
  width: number;
  height: number;
  frameRate: number | null;
  camera: string | null;
  facingMode: string | null;
  mirrored: boolean;
}

// What the camera delivers, read from the track rather than the request:
// browsers pick the nearest size and rate they can
function describeCamera(
  live: { stream: MediaStream; video: HTMLVideoElement } | undefined,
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
    camera: track?.label || null,
    facingMode: settings.facingMode ?? null,
    mirrored,
  };
}

interface LiveVideo {
  stream: MediaStream;
  video: FrameCallbackVideo;
  // internal: only ever drawn into the node's output texture
  texture: PIXI.Texture;
  sprite: PIXI.Sprite;
  frameHandle?: number;
  frameKind?: 'video' | 'animation';
  lastFallbackFrame: number;
}

export class Webcam extends HybridNode2 {
  readonly media = new MediaInput('camera');
  private live?: LiveVideo;
  private unsubscribeMedia?: () => void;
  private unsubscribeDevices?: () => void;
  private captureTimer?: number;
  private captureEverySeconds = 0;
  private hiddenByTab = false;
  private framePush = new LivePush(this, [
    webcamGraphicsName,
    webcamTextureName,
  ]);
  private imagePush = new LivePush(this, [webcamImageName]);
  // the same placeholder as every image output until the first picture
  private lastImage: string = DEFAULT_IMAGE;
  // What Texture and Graphics hand out. It lives as long as the node, so
  // nothing downstream ever holds a texture that was destroyed under it:
  // each camera frame is copied in (mirrored if asked), and it's black
  // while the camera is off.
  private outputTexture?: PIXI.RenderTexture;
  // Graphics is drawn by other renderers too (each Pixi widget on an app
  // page has its own WebGL context), which can't read a RenderTexture's
  // pixels: it gets a canvas copy instead, made only while it's wired
  private graphicsTexture?: PIXI.Texture<PIXI.CanvasSource>;

  /** For tests and the frame rate check: frames handed downstream so far. */
  get framesPushed(): number {
    return this.framePush.pushed;
  }

  get framesSkipped(): number {
    return this.framePush.skipped;
  }

  public getName(): string {
    return 'Webcam';
  }

  public getDescription(): string {
    return 'Shows your camera live, for filters, snapshots and recordings';
  }

  public getDocs(): string {
    return `Switch **Active** on, or click **Turn on camera** on the node, to start the camera. The browser asks for permission the first time; nothing is asked while Active is off, so opening an app never turns your camera on by itself.

- **Stream** is the live camera, for Record and other nodes that take a media stream. It isn't saved with the app.
- **Graphics** draws the live picture, for Combine objects and the other Draw nodes, on the canvas and on app pages.
- **Texture** is the live picture for **Draw shader**: wire it into the shader's Images input. It stays the same texture while the camera is off, black, so a shader keeps working.
- **Image** is a still picture, taken on **Capture** and every **Capture every** seconds.
- **Details** says what the camera actually delivers: width, height, frame rate, camera name, facing mode (user or environment, on phones) and whether the picture is mirrored. Width and height are 0 while the camera is off.
- **Status** is one of off, asking, on, denied, unsupported or error, so an app can show a fallback.

Nodes wired to Graphics and Texture update with every new camera frame. The camera stops when Active goes off, the node is removed, the app is closed or the tab is hidden.`;
  }

  // Shift+C and the node menu's combine wire its Graphics into Combine objects
  public reactsToCombineDrawKeyBinding(): boolean {
    return true;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getRisks(): NodeRisk[] {
    return [new CameraRisk()];
  }

  // Image is only ever a picture taken here, as a data: URL, or empty, so the
  // app review can tell an Image node wired to it loads nothing from the web.
  public getStaticOutputData(name: string): StaticValue {
    if (name !== webcamImageName) return UNKNOWN_STATIC_VALUE;
    const value = this.getOutputData(webcamImageName);
    return typeof value === 'string' &&
      (value === '' || value.startsWith('data:image/'))
      ? { known: true, value }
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
      new PPSocket(
        SOCKET_TYPE.OUT,
        webcamStreamName,
        new MediaStreamType(),
        undefined,
        false,
      ),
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
      ),
      new PPSocket(SOCKET_TYPE.OUT, webcamImageName, new ImageType()),
      new PPSocket(
        SOCKET_TYPE.OUT,
        webcamDetailsName,
        new JSONType(),
        describeCamera(undefined, false),
        false,
      ),
      new PPSocket(SOCKET_TYPE.OUT, webcamStatusName, new StringType(), 'off'),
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
    if (status === 'denied' || status === 'error') {
      this.setStatus(new NodeExecutionError(message ?? status));
    }

    const live = this.live;
    output[webcamStreamName] = live?.stream;
    output[webcamStatusName] =
      status === 'on' && !live?.video.videoWidth ? 'asking' : status;
    output[webcamDetailsName] = describeCamera(
      live,
      Boolean(input[webcamMirrorName]),
    );
    output[webcamImageName] = this.lastImage;
    const outputTexture = this.getOutputTexture();
    if (live?.video.videoWidth) {
      this.copyFrame(live, Boolean(input[webcamMirrorName]));
      this.copyGraphicsFrame(live, Boolean(input[webcamMirrorName]));
    } else {
      this.clearOutput();
    }
    output[webcamTextureName] = { Image: outputTexture };
    const graphics: DeferredPixiTypeInterface = {
      drawFunction: async (container, position) =>
        this.drawLive(container, position),
    };
    output[webcamGraphicsName] = graphics;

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

  // --- the live video and its texture ----------------------------------------

  private syncLiveVideo(): void {
    const stream = this.media.stream;
    if (this.live && this.live.stream === stream) return;
    this.tearDownLiveVideo();
    if (!stream) return;

    const video = document.createElement('video') as FrameCallbackVideo;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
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
    video.dataset.cy = 'webcam-hidden-video';
    document.body.appendChild(video);
    video.srcObject = stream;

    // our own source: Pixi's loader would call video.load() and its ticker
    // would update on its own; the frame loop below does both instead
    const source = new PIXI.VideoSource({
      resource: video,
      autoLoad: false,
      autoPlay: false,
    });
    source.autoUpdate = false;
    const texture = new PIXI.Texture({ source });
    const live: LiveVideo = {
      stream,
      video,
      texture,
      sprite: new PIXI.Sprite(texture),
      lastFallbackFrame: 0,
    };
    this.live = live;

    const onSize = (): void => {
      if (this.live !== live || !video.videoWidth) return;
      source.resize(video.videoWidth, video.videoHeight);
      void this.executeOptimizedChain();
    };
    video.addEventListener('loadedmetadata', onSize);
    video.addEventListener('resize', onSize);
    video.play().catch(() => {
      // autoplay of a muted inline video is allowed; a failure shows as no picture
    });
    this.scheduleFrame(live);
  }

  private tearDownLiveVideo(): void {
    const live = this.live;
    if (!live) return;
    this.live = undefined;
    this.cancelFrame(live);
    live.video.srcObject = null;
    live.video.remove();
    live.sprite.destroy();
    live.texture.destroy(true);
    this.clearOutput();
  }

  private scheduleFrame(live: LiveVideo): void {
    if (typeof live.video.requestVideoFrameCallback === 'function') {
      live.frameKind = 'video';
      live.frameHandle = live.video.requestVideoFrameCallback(() =>
        this.onFrame(live),
      );
    } else {
      live.frameKind = 'animation';
      live.frameHandle = requestAnimationFrame((now) => {
        if (now - live.lastFallbackFrame < FALLBACK_FRAME_MS - 2) {
          this.scheduleFrame(live);
          return;
        }
        live.lastFallbackFrame = now;
        this.onFrame(live);
      });
    }
  }

  private cancelFrame(live: LiveVideo): void {
    if (live.frameHandle === undefined) return;
    if (live.frameKind === 'video') {
      live.video.cancelVideoFrameCallback?.(live.frameHandle);
    } else {
      cancelAnimationFrame(live.frameHandle);
    }
    live.frameHandle = undefined;
  }

  /** Once per new camera frame (at most once per display frame). */
  private onFrame(live: LiveVideo): void {
    live.frameHandle = undefined;
    if (this.live !== live || this.destroyed) return;
    this.scheduleFrame(live);
    if (!live.video.videoWidth || !this.framePush.hasListeners()) return;
    if (this.framePush.busy) {
      // the chain is still on the last frame: skip this one, don't queue it
      this.framePush.skipped += 1;
      return;
    }
    live.texture.source.update();
    const mirror = Boolean(this.getInputData(webcamMirrorName));
    this.copyFrame(live, mirror);
    this.copyGraphicsFrame(live, mirror);
    this.framePush.push();
  }

  private getOutputTexture(): PIXI.RenderTexture {
    if (!this.outputTexture || this.outputTexture.destroyed) {
      this.outputTexture = PIXI.RenderTexture.create({ width: 2, height: 2 });
      this.clearOutput();
    }
    return this.outputTexture;
  }

  private copyFrame(live: LiveVideo, mirror: boolean): void {
    const target = this.getOutputTexture();
    const { videoWidth: width, videoHeight: height } = live.video;
    if (target.width !== width || target.height !== height) {
      target.resize(width, height);
    }
    live.sprite.scale.set(mirror ? -1 : 1, 1);
    live.sprite.x = mirror ? width : 0;
    PPGraph.currentGraph.app.renderer.render({
      container: live.sprite,
      target,
      clear: true,
    });
  }

  private clearOutput(): void {
    if (!this.outputTexture || this.outputTexture.destroyed) return;
    PPGraph.currentGraph.app.renderer.render({
      container: new PIXI.Container(),
      target: this.outputTexture,
      clear: true,
      clearColor: [0, 0, 0, 1],
    });
  }

  private getGraphicsTexture(): PIXI.Texture<PIXI.CanvasSource> {
    if (!this.graphicsTexture || this.graphicsTexture.destroyed) {
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 2;
      this.graphicsTexture = new PIXI.Texture({
        source: new PIXI.CanvasSource({ resource: canvas }),
      });
    }
    return this.graphicsTexture;
  }

  private copyGraphicsFrame(live: LiveVideo, mirror: boolean): void {
    if (!this.getOutputSocketByName(webcamGraphicsName)?.hasLink()) return;
    const texture = this.getGraphicsTexture();
    const source = texture.source;
    const { videoWidth: width, videoHeight: height } = live.video;
    if (source.width !== width || source.height !== height) {
      source.resize(width, height, 1);
    }
    const context = source.resource.getContext('2d');
    if (!context) return;
    context.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? width : 0, 0);
    context.drawImage(live.video, 0, 0, width, height);
    context.setTransform(1, 0, 0, 1, 0, 0);
    source.update();
  }

  private async drawLive(
    container: PIXI.Container,
    position?: PIXI.PointData,
  ): Promise<void> {
    const live = this.live;
    if (!live?.video.videoWidth) return;
    const texture = this.getGraphicsTexture();
    if (texture.source.width !== live.video.videoWidth) {
      // wired since the last frame: fill it now rather than draw it empty
      this.copyGraphicsFrame(
        live,
        Boolean(this.getInputData(webcamMirrorName)),
      );
    }
    const sprite = new PIXI.Sprite(texture);
    // where a parent such as Combine objects places it: its layout and padding
    sprite.position.set(position?.x ?? 0, position?.y ?? 0);
    container.addChild(sprite);
  }

  // --- still pictures --------------------------------------------------------

  captureImage = async (): Promise<void> => {
    const video = this.live?.video;
    if (!video?.videoWidth) return;
    const scale =
      (SIMPLE_SIZE_OPTIONS.find(
        (option) => option.text === this.getInputData(webcamCaptureSizeName),
      )?.value as number | undefined) ?? 0.5;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d')!;
    // the picture matches what the preview shows
    if (this.getInputData(webcamMirrorName)) {
      context.translate(canvas.width, 0);
      context.scale(-1, 1);
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    this.lastImage = canvas.toDataURL(SNAPSHOT_TYPE, SNAPSHOT_QUALITY);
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
    this.outputTexture?.destroy(true);
    this.outputTexture = undefined;
    this.graphicsTexture?.destroy(true);
    this.graphicsTexture = undefined;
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
          ...mediaBodyGrabThroughSx(Boolean(props.inDashboard)),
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
