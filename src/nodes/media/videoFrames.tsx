import React, { useSyncExternalStore } from 'react';
import { Box, Button, LinearProgress, Typography } from '@mui/material';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPSocket from '../../classes/SocketClass';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import { NodeExecutionError } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import {
  NODE_TYPE_COLOR,
  SIMPLE_SIZE_OPTIONS,
  SOCKET_TYPE,
  TRIGGER_TYPE_OPTIONS,
} from '../../utils/constants';
import { getWidgetControlProps } from '../../utils/nodeInteractivity';
import { ArrayType } from '../datatypes/arrayType';
import { EnumType } from '../datatypes/enumType';
import { FileType } from '../datatypes/fileType';
import { JSONType } from '../datatypes/jsonType';
import { NumberType } from '../datatypes/numberType';
import { TriggerType } from '../datatypes/triggerType';
import {
  extractVideoFrames,
  FrameMethod,
  UnsupportedVideoError,
} from './extractVideoFrames';
import { LivePush, pushOutputs } from './livePush';
import { isProblem, mediaDetails } from './mediaHelpers';
import { mediaBodyGrabThroughSx } from './mediaStatusOverlay';
import { resourceTitle, VIDEO_FILE_EXTENSIONS } from './recordingHelpers';
import { captureScale } from './stillImage';
import { StoredResourceWait } from './storedResource';
import {
  findRequestProblem,
  FRAME_MODES,
  FrameMode,
  FrameRequest,
  parseTimes,
} from './videoFramesPlan';
import type { VideoFacts } from './video-frames-worker';
import { ViewStore } from './viewStore';

export const framesResourceName = 'Resource ID';
export const framesModeName = 'Mode';
export const framesCountName = 'Count';
export const framesIntervalName = 'Every (s)';
export const framesTimesName = 'Times (s)';
export const framesStartName = 'Start (s)';
export const framesEndName = 'End (s)';
export const framesMaxName = 'Max frames';
export const framesSizeName = 'Capture size';
export const framesExtractName = 'Extract';
export const framesCancelName = 'Cancel';

export const framesImagesName = 'Images';
export const framesProgressName = 'Progress';
export const framesDoneName = 'Done';
export const framesDetailsName = 'Details';

const DEFAULT_MAX_FRAMES = 500;
// how often new frames reach the connected nodes, which may draw all of them
const OUTPUT_MS = 250;

type FramesStatus = 'idle' | 'extracting' | 'ready' | 'unsupported' | 'error';

interface FramesView {
  status: FramesStatus;
  message?: string;
  name?: string;
  facts?: VideoFacts;
  method?: FrameMethod;
  frames: number;
  progress: number;
}

const NOTHING: FramesView = { status: 'idle', frames: 0, progress: 0 };

const round = (seconds: number): number => Math.round(seconds * 1000) / 1000;

const describeFrames = (view: FramesView, times: number[]) =>
  mediaDetails(view.status, view.message, {
    name: view.name ?? null,
    duration: round(view.facts?.duration ?? 0),
    width: view.facts?.width ?? 0,
    height: view.facts?.height ?? 0,
    captureWidth: view.facts?.captureWidth ?? 0,
    captureHeight: view.facts?.captureHeight ?? 0,
    codec: view.facts?.codec ?? null,
    method: view.method ?? null,
    frames: view.frames,
    times: times.map(round),
  });

const SEEK_NOTE =
  "This browser can't decode the video directly, so the frames are taken by seeking, close to each time.";

export class VideoFrames extends HybridNode2 {
  readonly view = new ViewStore<FramesView>(NOTHING);
  private images: string[] = [];
  private times: number[] = [];
  private stored = new StoredResourceWait();
  private run?: AbortController;
  // what the current frames came from: another file clears them
  private framesOf = '';
  private outputTimer?: number;
  private framesPush = new LivePush(this, [
    framesImagesName,
    framesProgressName,
    framesDetailsName,
  ]);
  private doneCount = 0;

  public getName(): string {
    return 'Video frames';
  }

  public getDescription(): string {
    return 'Takes still pictures out of a video file: a number of them, one every few seconds, at given times or every frame';
  }

  public getDocs(): string {
    return `**Use it to** take a video apart into many pictures. It reads a video stored in this browser: a file you dropped in, or a recording from **Record**. Wiring a live **Stream** in puts a Record node in between, as it reads files only. For a single picture, use **Capture** on Webcam or Video player instead.

Set what to take, then trigger **Extract** or use the button on the node.

- **Mode** is one of Count (that many frames, spread evenly from the first to the last), Every N s, At times (a list of seconds) or Every frame. All but At times keep to **Start (s)** and **End (s)**, where an End of 0 is the end of the video.
- **Images** is the list of pictures, as JPEG data addresses for Draw image and other image nodes. It grows while the frames come in.
- **Progress** goes from 0 to 1.
- **Done** counts up after the last frame is in and the nodes wired to the other outputs have run, so it can trigger the next step.
- **Details** has the status and a message to show, the video's name, duration in seconds, width, height and codec, the size of the pictures (captureWidth and captureHeight), how many frames there are and the time of each. Its status is one of idle, extracting, ready, unsupported or error.

Every N s and Every frame stop at **Max frames** (0 for no limit). Each picture stays in memory, so choose a small **Capture size** for many of them. A new Extract replaces the running one, **Cancel** stops it and keeps the frames so far, and another file clears them.

The frames are decoded in the background, exactly at the time asked for. Where the browser has no decoder for the video, they are taken by seeking a hidden player instead: slower, and only close to each time. Details then says method "seek" instead of "decode".`;
  }

  // on the canvas its Extract button takes the pointer and the rest drags the
  // node, like a widget: there is nothing in the body to edit
  public isWidget(): boolean {
    return true;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.TRANSFORM);
  }

  getPreferredInputSocketName(): string {
    return framesResourceName;
  }

  public getDefaultNodeWidth(): number {
    return 240;
  }

  public getDefaultNodeHeight(): number {
    return Math.max(this.getMinNodeHeight(), 120);
  }

  protected getDefaultIO(): PPSocket[] {
    const isMode = (...modes: FrameMode[]) =>
      modes.includes(this.getInputData(framesModeName));
    return [
      new PPSocket(
        SOCKET_TYPE.IN,
        framesResourceName,
        new FileType(VIDEO_FILE_EXTENSIONS),
        '',
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        framesModeName,
        new EnumType(Object.values(FRAME_MODES).map((text) => ({ text }))),
        FRAME_MODES.count,
        false,
      ),
      PPSocket.getOptionalVisibilitySocket(
        SOCKET_TYPE.IN,
        framesCountName,
        new NumberType(true, 1, 200),
        10,
        () => isMode(FRAME_MODES.count),
      ),
      PPSocket.getOptionalVisibilitySocket(
        SOCKET_TYPE.IN,
        framesIntervalName,
        new NumberType(false, 0.1, 60),
        1,
        () => isMode(FRAME_MODES.interval),
      ),
      PPSocket.getOptionalVisibilitySocket(
        SOCKET_TYPE.IN,
        framesTimesName,
        new ArrayType(),
        [0],
        () => isMode(FRAME_MODES.times),
      ),
      PPSocket.getOptionalVisibilitySocket(
        SOCKET_TYPE.IN,
        framesStartName,
        new NumberType(false, 0, 3600),
        0,
        () => !isMode(FRAME_MODES.times),
      ),
      PPSocket.getOptionalVisibilitySocket(
        SOCKET_TYPE.IN,
        framesEndName,
        new NumberType(false, 0, 3600),
        0,
        () => !isMode(FRAME_MODES.times),
      ),
      PPSocket.getOptionalVisibilitySocket(
        SOCKET_TYPE.IN,
        framesMaxName,
        new NumberType(true, 0, 5000),
        DEFAULT_MAX_FRAMES,
        () => isMode(FRAME_MODES.interval, FRAME_MODES.every),
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        framesSizeName,
        new EnumType(SIMPLE_SIZE_OPTIONS, undefined, true),
        SIMPLE_SIZE_OPTIONS[1].text,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        framesExtractName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'extract'),
        0,
      ),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        framesCancelName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'cancel'),
        0,
        false,
      ),
      new PPSocket(SOCKET_TYPE.OUT, framesImagesName, new ArrayType(), []),
      new PPSocket(
        SOCKET_TYPE.OUT,
        framesProgressName,
        new NumberType(false, 0, 1),
        0,
        false,
      ),
      // counts up, so that a trigger input wired to it fires
      new PPSocket(
        SOCKET_TYPE.OUT,
        framesDoneName,
        new NumberType(true),
        0,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        framesDetailsName,
        new JSONType(),
        describeFrames(NOTHING, []),
        false,
      ),
    ];
  }

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    const resourceId = this.getResourceId();
    if (resourceId !== this.framesOf) {
      // pictures of another video would only mislead
      this.framesOf = resourceId;
      this.stopRun();
      this.reset({
        ...NOTHING,
        name: resourceId ? resourceTitle(resourceId) : undefined,
      });
    }
    const { status, message, progress } = this.view.state;
    if (isProblem(status)) {
      this.setStatus(new NodeExecutionError(message ?? status));
    }
    output[framesImagesName] = this.images.slice();
    output[framesProgressName] = progress;
    output[framesDoneName] = this.doneCount;
    output[framesDetailsName] = describeFrames(this.view.state, this.times);
    await super.onExecute(input, output);
  }

  private getResourceId(): string {
    return String(this.getInputData(framesResourceName) ?? '').trim();
  }

  private getRequest(): FrameRequest {
    const number = (name: string): number =>
      Number(this.getInputData(name)) || 0;
    return {
      mode: this.getInputData(framesModeName),
      count: number(framesCountName),
      interval: number(framesIntervalName),
      times: parseTimes(this.getInputData(framesTimesName)),
      start: number(framesStartName),
      end: number(framesEndName),
      maxFrames: number(framesMaxName),
      scale: captureScale(this.getInputData(framesSizeName)),
    };
  }

  private reset(view: FramesView): void {
    this.images = [];
    this.times = [];
    this.view.update({
      message: undefined,
      facts: undefined,
      method: undefined,
      ...view,
    });
  }

  /** The Extract trigger and button. Replaces a run that is still going. */
  extract = async (): Promise<void> => {
    if (this.destroyed) return;
    this.stopRun();
    const resourceId = this.getResourceId();
    const request = this.getRequest();
    this.framesOf = resourceId;
    const name = resourceId ? resourceTitle(resourceId) : undefined;
    const problem = resourceId
      ? findRequestProblem(request)
      : 'Pick a video, or wire one in first.';
    if (problem) {
      this.reset({ ...NOTHING, status: 'error', message: problem, name });
      await this.executeOptimizedChain();
      return;
    }

    const run = new AbortController();
    this.run = run;
    this.reset({ ...NOTHING, status: 'extracting', name });
    await this.executeOptimizedChain();
    try {
      const blob = await this.stored.load(resourceId);
      if (!blob) throw new Error(`${name} isn't stored in this browser.`);
      const { limited } = await extractVideoFrames(
        blob,
        request,
        {
          onFacts: (facts, method) => {
            if (this.run !== run) return;
            // also when it starts over by seeking
            this.reset({ ...NOTHING, status: 'extracting', name });
            this.view.update({ facts, method });
          },
          onFrame: (image, time, progress) => {
            if (this.run !== run) return;
            this.images.push(image);
            this.times.push(time);
            this.view.update({ frames: this.images.length, progress });
            this.outputSoon();
          },
        },
        run.signal,
      );
      if (this.run !== run) return;
      const notes = [
        limited &&
          `Stopped at Max frames (${request.maxFrames}). Raise it, or choose a shorter range.`,
        this.view.state.method === 'seek' && SEEK_NOTE,
      ].filter(Boolean);
      await this.finish({
        status: 'ready',
        progress: 1,
        message: notes.length ? notes.join(' ') : undefined,
      });
      // last, so that whatever it triggers finds the frames in place
      if (this.destroyed || this.run) return;
      this.doneCount += 1;
      this.setOutputData(framesDoneName, this.doneCount);
      pushOutputs(this, [framesDoneName]);
    } catch (error) {
      // cancelled, replaced or removed: whoever did that has taken over
      if (this.run !== run) return;
      await this.finish({
        status:
          error instanceof UnsupportedVideoError ? 'unsupported' : 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  /** The Cancel trigger and button. The frames so far stay. */
  cancel = async (): Promise<void> => {
    if (!this.run) return;
    this.stopRun();
    await this.finish({ status: 'idle' });
  };

  private stopRun(): void {
    const run = this.run;
    this.run = undefined;
    window.clearTimeout(this.outputTimer);
    this.outputTimer = undefined;
    run?.abort();
  }

  private async finish(change: Partial<FramesView>): Promise<void> {
    this.stopRun();
    this.view.update(change);
    if (!this.destroyed) await this.executeOptimizedChain();
  }

  // Frames can come in faster than the graph can draw them, and each output
  // holds all of them so far, so they go out a few times a second.
  private outputSoon(): void {
    if (this.outputTimer !== undefined) return;
    this.outputTimer = window.setTimeout(() => {
      this.outputTimer = undefined;
      if (this.destroyed || !this.run) return;
      this.setOutputData(framesImagesName, this.images.slice());
      this.setOutputData(framesProgressName, this.view.state.progress);
      this.setOutputData(
        framesDetailsName,
        describeFrames(this.view.state, this.times),
      );
      this.framesPush.push();
    }, OUTPUT_MS);
  }

  onRemoved(): void {
    super.onRemoved();
    this.stopRun();
    this.stored.cancel();
    this.view.dispose();
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<VideoFrames>,
  ): React.ReactElement {
    return <VideoFramesBody {...props} />;
  }
}

const VideoFramesBody: React.FC<HybridWidgetContentProps<VideoFrames>> = ({
  node,
  inDashboard,
}) => {
  const { status, message, name, frames, progress } = useSyncExternalStore(
    node.view.subscribe,
    node.view.getState,
  );
  const extracting = status === 'extracting';
  const problem = isProblem(status);
  const counted = `${frames} frame${frames === 1 ? '' : 's'}`;
  const caption =
    message ??
    (extracting || frames
      ? [counted, name].filter(Boolean).join(' · ')
      : (name ?? 'No video yet'));

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Box
        sx={{
          width: '100%',
          height: '100%',
          bgcolor: '#111',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 1,
          p: 1,
          boxSizing: 'border-box',
          ...mediaBodyGrabThroughSx(node, Boolean(inDashboard)),
        }}
      >
        <Button
          variant="contained"
          size="small"
          color={extracting ? 'error' : 'primary'}
          data-cy="video-frames-toggle"
          {...getWidgetControlProps()}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            void (extracting ? node.cancel() : node.extract());
          }}
        >
          {extracting ? 'Cancel' : 'Extract frames'}
        </Button>
        {extracting && (
          <LinearProgress
            aria-label="Progress"
            variant={frames ? 'determinate' : 'indeterminate'}
            value={progress * 100}
            sx={{ width: '80%' }}
          />
        )}
        <Typography
          variant="caption"
          data-cy="video-frames-caption"
          title={caption}
          noWrap={!message}
          sx={{
            maxWidth: '100%',
            textAlign: 'center',
            color: problem ? '#ff8a80' : '#bbb',
          }}
        >
          {caption}
        </Typography>
      </Box>
    </ErrorBoundary>
  );
};
