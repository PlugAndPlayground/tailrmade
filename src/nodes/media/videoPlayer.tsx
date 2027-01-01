import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Box, CircularProgress, ThemeProvider } from '@mui/material';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPGraph from '../../classes/GraphClass';
import PPSocket from '../../classes/SocketClass';
import type { StaticValue } from '../../classes/StaticValue';
import { UNKNOWN_STATIC_VALUE } from '../../classes/StaticValue';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import { NodeExecutionError, PNPSuccess } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import {
  customTheme,
  DEFAULT_IMAGE,
  NODE_TYPE_COLOR,
  SIMPLE_SIZE_OPTIONS,
  SOCKET_TYPE,
  TRIGGER_TYPE_OPTIONS,
} from '../../utils/constants';
import { getCanvasWidgetPointerEvents } from '../../utils/nodeInteractivity';
import { BooleanType } from '../datatypes/booleanType';
import { DeferredPixiType } from '../datatypes/deferredPixiType';
import { EnumType } from '../datatypes/enumType';
import { FileType } from '../datatypes/fileType';
import { ImageResourceMapType } from '../datatypes/imageResourceMapType';
import { ImageType } from '../datatypes/imageType';
import { JSONType } from '../datatypes/jsonType';
import { MediaSourceType } from '../datatypes/mediaSourceType';
import { isMediaStream } from '../datatypes/mediaStreamType';
import { NumberType } from '../datatypes/numberType';
import { TriggerType } from '../datatypes/triggerType';
import { DetailsOutput } from './detailsOutput';
import { pushOutputs } from './livePush';
import { LiveVideoOutput, parkVideo } from './liveVideoOutput';
import {
  mediaDetails,
  playerMessage,
  PlayerState,
  playerStatus,
} from './mediaHelpers';
import { wantsLiveTexture, wantsMediaFile } from './mediaWiring';
import { resourceTitle, VIDEO_FILE_EXTENSIONS } from './recordingHelpers';
import { captureScale, captureStill, staticStill } from './stillImage';
import { scaledSize } from './stillImageFormat';
import { StoredResourceWait } from './storedResource';
import { TapToPlay } from './tapToPlay';
import { VideoViews } from './videoViews';
import { ViewStore } from './viewStore';

export const videoSourceName = 'Source';
export const videoPlayName = 'Play/Pause';
export const videoLoopName = 'Loop';
export const videoSpeedName = 'Speed';
export const videoMuteName = 'Mute';
export const videoVolumeName = 'Volume';
export const videoSecondsName = 'Position (s)';
export const videoPercentName = 'Position (%)';
export const videoCaptureSizeName = 'Capture size';
export const videoCaptureName = 'Capture';

export const videoGraphicsName = 'Graphics';
export const videoTextureName = 'Texture';
export const videoImageName = 'Image';
export const videoResourceName = 'Resource ID';
export const videoDoneName = 'Done';
export const videoDetailsName = 'Details';

interface VideoPlayerView extends PlayerState {
  title?: string;
  width: number;
  height: number;
}

const NO_VIDEO: VideoPlayerView = {
  playing: false,
  position: 0,
  duration: 0,
  loading: false,
  blocked: false,
  width: 0,
  height: 0,
};

const describeVideo = (view: VideoPlayerView, captureSize: unknown) => {
  const capture = scaledSize(
    view.width,
    view.height,
    captureScale(captureSize),
  );
  return mediaDetails(playerStatus(view), playerMessage(view), {
    name: view.title ?? null,
    duration: Math.round(view.duration * 1000) / 1000,
    width: view.width,
    height: view.height,
    captureWidth: view.width ? capture.width : 0,
    captureHeight: view.height ? capture.height : 0,
  });
};

const isNumber = (value: unknown): boolean =>
  value !== null &&
  value !== undefined &&
  value !== '' &&
  Number.isFinite(Number(value));

export class Video extends HybridNode2 {
  // read by the widget with useSyncExternalStore
  readonly view = new ViewStore<VideoPlayerView>(NO_VIDEO);
  private element?: HTMLVideoElement;
  private views?: VideoViews;
  private picture = new LiveVideoOutput(this, {
    graphicsName: videoGraphicsName,
    textureName: videoTextureName,
    onSize: () => this.onSize(),
    onFrame: () => this.views?.updateCopies(),
  });
  private details = new DetailsOutput(this, videoDetailsName, () =>
    describeVideo(this.view.state, this.getInputData(videoCaptureSizeName)),
  );
  private stored = new StoredResourceWait();
  private tap = new TapToPlay();
  private source: unknown = '';
  private objectURL?: string;
  // bumps per source, so a slow load does not replace a newer one
  private loadGeneration = 0;
  // The inputs last applied. The player has its own controls, so an input
  // only counts when it changes, not each time the node runs.
  private applied: Record<string, unknown> = {};
  // a position set before the file was there
  private pendingSeek?: (duration: number) => number;
  // the same placeholder as every image output until the first picture
  private lastImage: string = DEFAULT_IMAGE;
  private doneCount = 0;

  /** For tests and the frame rate check: frames handed downstream so far. */
  get framesPushed(): number {
    return this.picture.framesPushed;
  }

  public getName(): string {
    return 'Video player';
  }

  public getDescription(): string {
    return 'Plays a video file, a recording or a live camera, for filters and snapshots';
  }

  public getDocs(): string {
    return `**Use it to** watch a video or a live camera. It plays what is wired or picked in **Source**: a file stored in this browser (drop one onto the canvas), the **Resource ID** of a recording from Record, or the live **Stream** of a Webcam.

- **Graphics** draws the playing picture, for Combine objects and the other Draw nodes, on the canvas and on app pages.
- **Texture** is the playing picture for **Draw shader**: wire it into the shader's Images input. It stays the same texture while there is no video, black, so a shader keeps working.
- **Image** is a still picture of the current frame, taken on **Capture**. To take many out of a file, use **Video frames**.
- **Resource ID** is the file it plays, for Video frames, Audio samples or another player. It's empty while a live camera plays: record that with **Record** first.
- **Done** counts up each time the video reaches its end, so it can trigger the next step. With **Loop** on it never does.
- **Details** has the status and a message to show, the video's name, duration in seconds, width and height, and the size of a captured picture (captureWidth and captureHeight). Its status is one of idle, loading, playing, paused, blocked or error.

Nodes wired to Graphics and Texture update with every new frame while the video plays.

Browsers block sound until the page has been clicked once. A video that starts with **Mute** off before that waits for the first click. Which formats play depends on the browser.`;
  }

  // Shift+C and the node menu's combine wire its Graphics into Combine objects
  public reactsToCombineDrawKeyBinding(): boolean {
    return true;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public hasExample(): boolean {
    return true;
  }

  public getStaticOutputData(name: string): StaticValue {
    return name === videoImageName
      ? staticStill(this.getOutputData(videoImageName))
      : UNKNOWN_STATIC_VALUE;
  }

  getShowLabels(): boolean {
    return false;
  }

  getPreferredInputSocketName(): string {
    return videoSourceName;
  }

  getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.OUTPUT);
  }

  public getVersion(): number {
    return 2;
  }

  public async migrate(previousVersion: number): Promise<void> {
    if (previousVersion >= 2) return;
    // the names Webcam and Audio player use for the same things
    await this.renameInputSocketPreservingData(
      'Local resource ID',
      videoSourceName,
    );
    await this.renameInputSocketPreservingData(
      'Capture Size',
      videoCaptureSizeName,
    );
    // it was an input that took a trigger, now it's a trigger
    const oldCapture = this.getInputSocketByName('Get current frame');
    const trigger = oldCapture?.links[0]?.getSource();
    if (oldCapture) this.removeSocket(oldCapture);
    if (trigger) {
      await PPGraph.currentGraph.linkConnect(
        trigger.getNode().id,
        trigger.name,
        this.id,
        videoCaptureName,
      );
    }
    const oldImage = this.getOutputSocketByName('Frame');
    if (oldImage) {
      await this.replaceSocketWithOtherSocket(
        oldImage,
        this.getOutputSocketByName(videoImageName),
      );
    }
    // taking many frames is what Video frames is for
    ['Seconds/Percent', 'Frame array', 'Get frames']
      .map((name) => this.getInputSocketByName(name))
      .concat(this.getOutputSocketByName('FrameArray'))
      .forEach((socket) => socket && this.removeSocket(socket));
  }

  // A wire dropped on the node takes the output that fits it, not the still
  // picture just because that one is visible.
  public getSocketForNewConnection(socket: PPSocket): PPSocket | undefined {
    if (wantsMediaFile(socket)) {
      return this.getOutputSocketByName(videoResourceName);
    }
    return wantsLiveTexture(socket)
      ? this.getOutputSocketByName(videoTextureName)
      : super.getSocketForNewConnection(socket);
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(
        SOCKET_TYPE.IN,
        videoSourceName,
        new MediaSourceType(VIDEO_FILE_EXTENSIONS),
        '',
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        videoPlayName,
        new BooleanType(),
        true,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        videoLoopName,
        new BooleanType(),
        true,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        videoSpeedName,
        new NumberType(false, 0, 10),
        1.0,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        videoMuteName,
        new BooleanType(),
        true,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        videoVolumeName,
        new NumberType(false, 0, 1),
        1.0,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        videoSecondsName,
        new NumberType(),
        undefined,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        videoPercentName,
        new NumberType(false, 0, 100),
        undefined,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        videoCaptureName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'captureImage'),
        0,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        videoCaptureSizeName,
        new EnumType(SIMPLE_SIZE_OPTIONS, undefined, true),
        SIMPLE_SIZE_OPTIONS[1].text,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        videoGraphicsName,
        new DeferredPixiType(),
        undefined,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        videoTextureName,
        new ImageResourceMapType(),
        undefined,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        videoImageName,
        new ImageType(),
        DEFAULT_IMAGE,
      ),
      // passes on the file it plays, for the nodes that take a file apart
      new PPSocket(
        SOCKET_TYPE.OUT,
        videoResourceName,
        new FileType(),
        '',
        false,
      ),
      // counts up each time playback finishes, so a trigger input fires
      new PPSocket(
        SOCKET_TYPE.OUT,
        videoDoneName,
        new NumberType(true),
        0,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        videoDetailsName,
        new JSONType(),
        describeVideo(NO_VIDEO, undefined),
        false,
      ),
    ];
  }

  public getDefaultNodeWidth(): number {
    return 400;
  }

  public getDefaultNodeHeight(): number {
    return Math.max(this.getMinNodeHeight(), 200);
  }

  updateAndExecute = (resourceId: string): void => {
    this.setInputData(videoSourceName, resourceId);
    void this.executeOptimizedChain();
  };

  // The element lives on the node, not in the widget: the widget can be drawn
  // twice or not at all, and the video must play exactly once.
  private get video(): HTMLVideoElement {
    if (!this.element) {
      const video = document.createElement('video');
      video.playsInline = true;
      video.preload = 'auto';
      video.dataset.cy = 'video-player';
      video.addEventListener('play', () => this.onPlayingChange(true));
      video.addEventListener('pause', () => this.onPlayingChange(false));
      video.addEventListener('timeupdate', () =>
        this.view.update({ position: video.currentTime }),
      );
      video.addEventListener('durationchange', () => this.readDuration());
      // also for a source with sound only, which never gets a size
      video.addEventListener('loadedmetadata', () =>
        this.updateView({ loading: false }),
      );
      video.addEventListener('ended', () => {
        this.doneCount += 1;
        this.setOutputData(videoDoneName, this.doneCount);
        pushOutputs(this, [videoDoneName]);
      });
      video.addEventListener('error', () => {
        if (!video.getAttribute('src')) return;
        this.updateView({ playing: false });
        this.showProblem(
          'This video could not be played. This browser may not support its format.',
        );
      });
      this.element = video;
      parkVideo(video);
      this.views = new VideoViews(video, () => parkVideo(video));
      this.picture.attach(video);
    }
    return this.element;
  }

  /** Shows the video in an element of the widget, until the result is called. */
  showIn(
    element: HTMLElement,
    inDashboard: boolean,
    isInteractive: boolean,
  ): () => void {
    // the getter makes the views along with the element
    return this.video && this.views
      ? this.views.add({ element, inDashboard, isInteractive })
      : () => {};
  }

  setControls(shown: boolean): void {
    this.video.controls = shown;
  }

  private updateView(change: Partial<VideoPlayerView>): void {
    this.view.update(change);
    this.details.publish();
  }

  private readDuration(): void {
    // a live stream has no end
    const { duration } = this.video;
    this.updateView({ duration: Number.isFinite(duration) ? duration : 0 });
    if (this.pendingSeek && Number.isFinite(duration)) {
      const getTime = this.pendingSeek;
      this.pendingSeek = undefined;
      this.seek(getTime);
    }
  }

  private onSize(): void {
    const { videoWidth: width, videoHeight: height } = this.video;
    this.updateView({ width, height });
    void this.executeOptimizedChain();
  }

  private onPlayingChange(playing: boolean): void {
    this.updateView(playing ? { playing, blocked: false } : { playing });
  }

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    const wanted = input[videoSourceName];
    // a camera that was switched off leaves its ended stream on the socket
    const source = isMediaStream(wanted) && !wanted.active ? '' : wanted;
    const isNewSource = source !== this.source;
    if (isNewSource) {
      this.source = source;
      await this.loadSource(source);
      if (this.destroyed) return;
    }
    this.applyInputs(input, isNewSource);
    if (this.view.state.error) {
      this.setStatus(new NodeExecutionError(this.view.state.error));
    }

    this.picture.refresh();
    output[videoGraphicsName] = this.picture.getGraphics();
    output[videoTextureName] = { Image: this.picture.getTexture() };
    output[videoImageName] = this.lastImage;
    output[videoResourceName] = typeof source === 'string' ? source.trim() : '';
    output[videoDoneName] = this.doneCount;
    output[videoDetailsName] = describeVideo(
      this.view.state,
      input[videoCaptureSizeName],
    );
    await super.onExecute(input, output);
  }

  private applyInputs(
    input: Record<string, unknown>,
    isNewSource: boolean,
  ): void {
    const { video } = this;
    const hasChanged = (name: string): boolean =>
      input[name] !== this.applied[name];

    if (hasChanged(videoLoopName)) video.loop = Boolean(input[videoLoopName]);
    if (hasChanged(videoMuteName)) video.muted = Boolean(input[videoMuteName]);
    if (hasChanged(videoVolumeName)) {
      video.volume = Math.min(
        1,
        Math.max(0, Number(input[videoVolumeName] ?? 1)),
      );
    }
    if (hasChanged(videoSpeedName) || isNewSource) {
      const speed = Number(input[videoSpeedName] ?? 1);
      // loading a video sets its speed back to the default one
      try {
        video.defaultPlaybackRate = speed;
        video.playbackRate = speed;
      } catch {
        // browsers refuse some speeds, such as very slow ones: it stays as is
      }
    }
    if (hasChanged(videoSecondsName) && isNumber(input[videoSecondsName])) {
      this.seek(() => Number(input[videoSecondsName]));
    }
    if (hasChanged(videoPercentName) && isNumber(input[videoPercentName])) {
      this.seek(
        (duration) => (Number(input[videoPercentName]) / 100) * duration,
      );
    }
    const play = Boolean(input[videoPlayName]);
    if (hasChanged(videoPlayName) || isNewSource) {
      if (play) void this.play();
      else this.pause();
    }
    this.applied = { ...input };
  }

  private seek(getTime: (duration: number) => number): void {
    const { video } = this;
    // no length, no position: it waits for the file, and a live stream has none
    if (!Number.isFinite(video.duration) || !video.duration) {
      if (getTime(1) > 0) this.pendingSeek = getTime;
      return;
    }
    video.currentTime = Math.min(
      video.duration,
      Math.max(0, getTime(video.duration)),
    );
  }

  private async loadSource(source: unknown): Promise<void> {
    const generation = ++this.loadGeneration;
    this.stored.cancel();
    this.tap.cancel();
    this.pendingSeek = undefined;
    const { video } = this;
    video.pause();
    this.updateView({ ...NO_VIDEO, error: undefined, title: undefined });
    this.setStatus(new PNPSuccess());

    if (isMediaStream(source)) {
      this.releaseFile();
      this.updateView({
        loading: true,
        title: source.getVideoTracks()[0]?.label || undefined,
      });
      video.srcObject = source;
      return;
    }

    const resourceId = typeof source === 'string' ? source.trim() : '';
    if (!resourceId) {
      this.releaseFile();
      video.load();
      return;
    }
    const title = resourceTitle(resourceId);
    this.updateView({ loading: true, title });
    const blob = await this.stored.load(resourceId);
    if (generation !== this.loadGeneration) return;
    this.releaseFile();
    if (!blob) {
      video.load();
      this.showProblem(`${title} isn't stored in this browser.`);
      // loads as soon as it is
      this.stored.waitFor(resourceId, () => {
        this.source = undefined;
        void this.executeOptimizedChain();
      });
      return;
    }
    this.objectURL = URL.createObjectURL(blob);
    video.src = this.objectURL;
    video.load();
  }

  /** Lets go of the last source, whichever kind it was. */
  private releaseFile(): void {
    this.video.srcObject = null;
    this.video.removeAttribute('src');
    if (this.objectURL) URL.revokeObjectURL(this.objectURL);
    this.objectURL = undefined;
  }

  private showProblem(message: string): void {
    this.updateView({ error: message, loading: false });
    this.setStatus(new NodeExecutionError(message));
  }

  play = async (): Promise<void> => {
    const { video } = this;
    if (!video.getAttribute('src') && !video.srcObject) return;
    const generation = this.loadGeneration;
    try {
      await video.play();
    } catch (error) {
      if (generation !== this.loadGeneration) return;
      if ((error as Error).name === 'NotAllowedError') {
        this.updateView({ blocked: true });
        this.tap.wait(() => {
          if (this.view.state.blocked) void this.play();
        });
      }
      // a file that can't be played has its own error event
    }
  };

  pause = (): void => {
    this.tap.cancel();
    this.video.pause();
    this.updateView({ blocked: false });
  };

  captureImage = async (): Promise<void> => {
    const video = this.element;
    if (
      !video?.videoWidth ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      return;
    }
    this.lastImage = captureStill(
      video,
      captureScale(this.getInputData(videoCaptureSizeName)),
    );
    this.setOutputData(videoImageName, this.lastImage);
    pushOutputs(this, [videoImageName]);
  };

  onRemoved(): void {
    super.onRemoved();
    this.loadGeneration += 1;
    this.stored.cancel();
    this.tap.cancel();
    this.details.dispose();
    this.picture.dispose();
    this.views?.dispose();
    if (this.element) {
      this.element.pause();
      this.releaseFile();
      this.element.load();
      this.element.remove();
      this.element = undefined;
    }
    this.view.dispose();
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<Video>,
  ): React.ReactElement {
    return <VideoPlayerBody {...props} />;
  }
}

const VideoPlayerBody: React.FC<HybridWidgetContentProps<Video>> = ({
  node,
  disabled,
  ...props
}) => {
  const { loading, blocked, error, title } = useSyncExternalStore(
    node.view.subscribe,
    node.view.getState,
  );
  const bodyRef = useRef<HTMLDivElement>(null);
  const inDashboard = Boolean(props.inDashboard);
  const isInteractive = !inDashboard && Boolean(props.isInteractionEnabled);

  useEffect(
    () =>
      bodyRef.current && !node.destroyed
        ? node.showIn(bodyRef.current, inDashboard, isInteractive)
        : undefined,
    [node, inDashboard, isInteractive],
  );

  useEffect(() => {
    if (!node.destroyed) node.setControls(!disabled);
  }, [node, disabled]);

  // on the canvas the node is as tall as the picture is at its width
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || inDashboard) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize[0].blockSize;
      if (!node.destroyed && height > 0) {
        node.resizeAndDraw(node.nodeWidth, height);
      }
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [node, inDashboard]);

  const notice = error ?? (blocked ? 'Click to allow sound' : undefined);

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <ThemeProvider theme={customTheme}>
        <Box sx={{ position: 'relative', bgcolor: 'background.default' }}>
          <div
            ref={bodyRef}
            style={{
              pointerEvents: getCanvasWidgetPointerEvents({
                ...props,
                inDashboard,
                disabled,
                node,
              }),
            }}
          />
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              p: 2,
              textAlign: 'center',
              pointerEvents: 'none',
            }}
          >
            {notice ? (
              <Box
                data-cy="video-player-notice"
                sx={{ color: error ? 'error.main' : 'warning.main' }}
              >
                {notice}
              </Box>
            ) : (
              loading && title && <CircularProgress />
            )}
          </Box>
        </Box>
      </ThemeProvider>
    </ErrorBoundary>
  );
};
