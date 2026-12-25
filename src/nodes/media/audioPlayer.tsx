import React, { useSyncExternalStore } from 'react';
import { Box, IconButton, Slider, Typography } from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPSocket from '../../classes/SocketClass';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import {
  ExternalAudioRisk,
  isSameOrigin,
  NodeRisk,
} from '../../classes/NodeRisk';
import { NodeExecutionError, PNPSuccess } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import {
  NODE_TYPE_COLOR,
  SOCKET_TYPE,
  TRIGGER_TYPE_OPTIONS,
} from '../../utils/constants';
import {
  getWidgetControlProps,
  getWidgetDragControlProps,
} from '../../utils/nodeInteractivity';
import { BooleanType } from '../datatypes/booleanType';
import { FileType } from '../datatypes/fileType';
import { NumberType } from '../datatypes/numberType';
import { TriggerType } from '../datatypes/triggerType';
import { LivePush, pushOutputs } from './livePush';
import { mediaBodyGrabThroughSx } from './mediaStatusOverlay';
import {
  AUDIO_FILE_EXTENSIONS,
  classifyAudioSource,
  formatDuration,
  resourceTitle,
  VIDEO_WITH_SOUND_EXTENSIONS,
} from './recordingHelpers';
import { StoredResourceWait } from './storedResource';

export const audioInputName = 'Audio';
const autoplayName = 'Autoplay';
const loopName = 'Loop';
const volumeName = 'Volume';
const playName = 'Play';
const stopName = 'Stop';
const playingOutputName = 'Playing';
const positionOutputName = 'Position (s)';
const durationOutputName = 'Duration (s)';
const endedOutputName = 'Ended';

// how often the position reaches connected nodes while playing
const POSITION_OUTPUT_INTERVAL_MS = 250;

export const UNLISTED_AUDIO_ADDRESS =
  'An audio address from another site only plays when it is set on this node directly, so the app review can list it.';

interface AudioPlayerView {
  playing: boolean;
  position: number;
  duration: number;
  loading: boolean;
  // autoplay rules hold sound back until the page is clicked once
  blocked: boolean;
  error?: string;
  title?: string;
}

export class AudioPlayer extends HybridNode2 {
  private audioElement?: HTMLAudioElement;
  private view: AudioPlayerView = {
    playing: false,
    position: 0,
    duration: 0,
    loading: false,
    blocked: false,
  };
  private viewListeners = new Set<() => void>();
  private sourceValue: unknown = undefined;
  private objectURL?: string;
  // bumps per source, so a slow load does not replace a newer one
  private loadGeneration = 0;
  private stored = new StoredResourceWait();
  private positionPush = new LivePush(this, [positionOutputName]);
  private retryOnTap?: () => void;
  private lastPositionOutput = 0;
  private endedCount = 0;

  public getName(): string {
    return 'Audio player';
  }

  public getDescription(): string {
    return 'Plays a recording, an audio file or an audio address';
  }

  public getDocs(): string {
    return `Plays what is wired or typed into **Audio**: the **Resource ID** of a recording from Record, a file stored in this browser (drop one onto the canvas), or the address of an audio file.

- **Play** and **Stop** are triggers. With **Autoplay** on, each new sound starts by itself.
- **Playing**, **Position (s)** and **Duration (s)** follow the playback; Position updates about four times a second.
- **Ended** counts up each time the sound finishes, so it can trigger the next step.

Browsers block sound until the page has been clicked once. A sound that starts before that waits for the first click.

An address on another site has to be typed into this node, so the app review can list it. One that arrives while the app runs isn't loaded.`;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getRisks(): NodeRisk[] {
    const source = this.getStaticInputData(audioInputName);
    if (!source.known) return [];
    const classified = classifyAudioSource(source.value, isSameOrigin);
    return classified.kind === 'remote'
      ? [new ExternalAudioRisk(classified.url)]
      : [];
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.OUTPUT);
  }

  getShowLabels(): boolean {
    return false;
  }

  getPreferredInputSocketName(): string {
    return audioInputName;
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(
        SOCKET_TYPE.IN,
        audioInputName,
        new FileType([
          ...AUDIO_FILE_EXTENSIONS,
          ...VIDEO_WITH_SOUND_EXTENSIONS,
        ]),
        '',
      ),
      new PPSocket(SOCKET_TYPE.IN, autoplayName, new BooleanType(), false),
      new PPSocket(SOCKET_TYPE.IN, loopName, new BooleanType(), false, false),
      new PPSocket(
        SOCKET_TYPE.IN,
        volumeName,
        new NumberType(false, 0, 1),
        1,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        playName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'play'),
        undefined,
      ),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        stopName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'stop'),
        undefined,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        playingOutputName,
        new BooleanType(),
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        positionOutputName,
        new NumberType(false, 0, 3600),
        0,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        durationOutputName,
        new NumberType(false, 0, 3600),
        0,
      ),
      // counts up each time playback finishes, so a trigger input fires
      new PPSocket(
        SOCKET_TYPE.OUT,
        endedOutputName,
        new NumberType(true, 0, 100),
        0,
      ),
    ];
  }

  public getMinNodeWidth(): number {
    return 200;
  }

  public getMinNodeHeight(): number {
    return 64;
  }

  public getDefaultNodeWidth(): number {
    return 280;
  }

  public getDefaultNodeHeight(): number {
    return 80;
  }

  updateAndExecute = (resourceId: string): void => {
    this.setInputData(audioInputName, resourceId);
    void this.executeOptimizedChain();
  };

  // view state, read by the widget with useSyncExternalStore

  subscribeView = (listener: () => void): (() => void) => {
    this.viewListeners.add(listener);
    return () => this.viewListeners.delete(listener);
  };

  getView = (): AudioPlayerView => this.view;

  private updateView(change: Partial<AudioPlayerView>): void {
    this.view = { ...this.view, ...change };
    this.viewListeners.forEach((listener) => listener());
  }

  // the element lives on the node, not in the widget: the widget can be
  // drawn twice or not at all, and the sound must play exactly once
  private get audio(): HTMLAudioElement {
    if (!this.audioElement) {
      const audio = new Audio();
      audio.preload = 'auto';
      audio.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(audio.duration)) {
          this.onReady();
        } else {
          // MediaRecorder webm carries no duration, so Chrome reports
          // Infinity until it has seen the end. Seeking past it makes the
          // browser work the real duration out.
          this.fixingDuration = true;
          audio.currentTime = Number.MAX_SAFE_INTEGER;
        }
      });
      audio.addEventListener('durationchange', () => {
        if (this.fixingDuration && Number.isFinite(audio.duration)) {
          this.fixingDuration = false;
          audio.currentTime = 0;
          this.onReady();
        }
      });
      audio.addEventListener('play', () => this.onPlayingChange(true));
      audio.addEventListener('pause', () => this.onPlayingChange(false));
      audio.addEventListener('timeupdate', () => this.onTimeUpdate());
      audio.addEventListener('ended', () => {
        if (this.fixingDuration) return;
        this.endedCount += 1;
        this.setOutputData(endedOutputName, this.endedCount);
        this.onTimeUpdate(true);
        pushOutputs(this, [endedOutputName, positionOutputName]);
      });
      audio.addEventListener('error', () => {
        if (!audio.getAttribute('src')) return;
        this.updateView({ playing: false });
        this.showProblem('This audio could not be played.');
        this.resolveReady?.();
      });
      this.audioElement = audio;
    }
    return this.audioElement;
  }

  private fixingDuration = false;
  private ready: Promise<void> = Promise.resolve();
  private resolveReady?: () => void;

  private resetReady(): void {
    this.fixingDuration = false;
    this.resolveReady?.();
    this.ready = new Promise((resolve) => (this.resolveReady = resolve));
  }

  private onReady(): void {
    const duration = this.audio.duration;
    this.updateView({ duration, loading: false });
    this.setOutputData(durationOutputName, Math.round(duration * 100) / 100);
    this.resolveReady?.();
    this.resolveReady = undefined;
    pushOutputs(this, [durationOutputName, positionOutputName]);
  }

  private onPlayingChange(playing: boolean): void {
    if (playing) this.updateView({ blocked: false });
    this.updateView({ playing });
    this.setOutputData(playingOutputName, playing);
    this.onTimeUpdate(true);
    pushOutputs(this, [playingOutputName, positionOutputName]);
  }

  // `force` for jumps (stop, seek, end), which must reach the output even
  // right after a throttled update
  private onTimeUpdate = (force = false): void => {
    if (this.fixingDuration) return;
    const position = this.audioElement?.currentTime ?? 0;
    this.updateView({ position });
    const now = Date.now();
    if (!force && now - this.lastPositionOutput < POSITION_OUTPUT_INTERVAL_MS) {
      return;
    }
    this.lastPositionOutput = now;
    this.setOutputData(positionOutputName, Math.round(position * 100) / 100);
    // a forced one goes out with the change that caused it
    if (!force) this.positionPush.push();
  };

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    await super.onExecute(input, output);
    const audio = this.audio;
    audio.loop = Boolean(input[loopName]);
    audio.volume = Math.min(1, Math.max(0, Number(input[volumeName] ?? 1)));

    if (input[audioInputName] !== this.sourceValue) {
      this.sourceValue = input[audioInputName];
      await this.loadSource(input[audioInputName]);
      // not awaited: the nodes downstream needn't wait for the sound to load
      if (input[autoplayName]) void this.play();
    } else if (this.view.error) {
      this.setStatus(new NodeExecutionError(this.view.error));
    }
  }

  private async loadSource(value: unknown): Promise<void> {
    const generation = ++this.loadGeneration;
    this.stored.cancel();
    const audio = this.audio;
    audio.pause();
    this.updateView({ error: undefined, position: 0, duration: 0 });

    const source = classifyAudioSource(value, isSameOrigin);
    const setSource = (url: string | undefined, title?: string): void => {
      if (generation !== this.loadGeneration) return;
      if (this.objectURL && this.objectURL !== url) {
        URL.revokeObjectURL(this.objectURL);
        this.objectURL = undefined;
      }
      if (url) {
        this.resetReady();
        audio.src = url;
        audio.load();
      } else {
        audio.removeAttribute('src');
        audio.load();
      }
      this.updateView({ title, loading: Boolean(url) });
      this.setOutputData(durationOutputName, 0);
      this.setOutputData(positionOutputName, 0);
      this.setStatus(new PNPSuccess());
    };

    switch (source.kind) {
      case 'none':
        setSource(undefined);
        return;
      case 'url':
        setSource(
          source.url,
          /^(data|blob):/i.test(source.url)
            ? undefined
            : source.url.split(/[?#]/)[0].split('/').pop(),
        );
        return;
      case 'remote':
        // only an address the review could list may load; one arriving while
        // the app runs could carry app data to any site
        if (!this.getStaticInputData(audioInputName).known) {
          setSource(undefined);
          this.showProblem(UNLISTED_AUDIO_ADDRESS);
          return;
        }
        setSource(source.url, source.url.split(/[?#]/)[0].split('/').pop());
        return;
      case 'resource': {
        const title = resourceTitle(source.id);
        this.updateView({ loading: true, title });
        const blob = await this.stored.load(source.id);
        if (generation !== this.loadGeneration) return;
        if (!blob) {
          setSource(undefined, title);
          this.showProblem(`${title} isn't stored in this browser.`);
          // loads as soon as it is
          this.stored.waitFor(source.id, () => {
            this.sourceValue = undefined;
            void this.executeOptimizedChain();
          });
          return;
        }
        const url = URL.createObjectURL(blob);
        setSource(url, title);
        this.objectURL = url;
        return;
      }
    }
  }

  private showProblem(message: string): void {
    this.updateView({ error: message, loading: false });
    this.setStatus(new NodeExecutionError(message));
  }

  // controls, also called by the Play and Stop triggers

  play = async (): Promise<void> => {
    const audio = this.audio;
    if (!audio.getAttribute('src')) return;
    const generation = this.loadGeneration;
    // playing while the duration is being worked out would start at the end
    await Promise.race([
      this.ready,
      new Promise((resolve) => window.setTimeout(resolve, 3000)),
    ]);
    // another sound was loaded, or the node removed, while this one waited
    if (generation !== this.loadGeneration || this.view.error) return;
    if (audio.ended) audio.currentTime = 0;
    try {
      await audio.play();
    } catch (error) {
      if ((error as Error).name === 'NotAllowedError') {
        // retried from the click on the node, or any click on the page
        this.updateView({ blocked: true });
        this.cancelRetry();
        this.retryOnTap = () => {
          this.cancelRetry();
          if (this.view.blocked) void this.play();
        };
        document.addEventListener('click', this.retryOnTap, true);
      } else if ((error as Error).name !== 'AbortError') {
        console.error(error);
      }
    }
  };

  private cancelRetry(): void {
    if (!this.retryOnTap) return;
    document.removeEventListener('click', this.retryOnTap, true);
    this.retryOnTap = undefined;
  }

  pause = (): void => {
    this.audioElement?.pause();
  };

  stop = (): void => {
    if (!this.audioElement) return;
    this.audioElement.pause();
    this.audioElement.currentTime = 0;
    this.cancelRetry();
    this.updateView({ blocked: false });
    this.onTimeUpdate(true);
    pushOutputs(this, [positionOutputName]);
  };

  seek = (seconds: number): void => {
    if (!this.audioElement) return;
    this.audioElement.currentTime = seconds;
    this.onTimeUpdate(true);
    this.positionPush.push();
  };

  onRemoved(): void {
    super.onRemoved();
    this.loadGeneration += 1;
    this.stored.cancel();
    this.cancelRetry();
    this.resolveReady?.();
    if (this.audioElement) {
      this.audioElement.pause();
      this.audioElement.removeAttribute('src');
      this.audioElement.load();
      this.audioElement = undefined;
    }
    if (this.objectURL) URL.revokeObjectURL(this.objectURL);
    this.viewListeners.clear();
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<AudioPlayer>,
  ): React.ReactElement {
    return <AudioPlayerWidget {...props} />;
  }
}

const AudioPlayerWidget: React.FC<HybridWidgetContentProps<AudioPlayer>> = ({
  node,
  inDashboard,
}) => {
  const { playing, position, duration, loading, blocked, error, title } =
    useSyncExternalStore(node.subscribeView, node.getView);
  const hasDuration = Number.isFinite(duration) && duration > 0;

  const caption = error
    ? error
    : blocked
      ? 'Click to allow sound'
      : loading
        ? 'Loading…'
        : `${formatDuration(position)} / ${formatDuration(duration)}${
            title ? ` · ${title}` : ''
          }`;

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          width: '100%',
          height: '100%',
          px: 1,
          bgcolor: 'background.default',
          boxSizing: 'border-box',
          ...mediaBodyGrabThroughSx(Boolean(inDashboard)),
        }}
      >
        <IconButton
          aria-label={playing ? 'Pause' : 'Play'}
          color="primary"
          data-cy="audio-player-toggle"
          {...getWidgetControlProps()}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            if (playing) node.pause();
            else void node.play();
          }}
        >
          {playing ? <PauseIcon /> : <PlayArrowIcon />}
        </IconButton>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Slider
            size="small"
            aria-label="Position"
            min={0}
            max={hasDuration ? duration : 1}
            step={0.01}
            value={hasDuration ? Math.min(position, duration) : 0}
            disabled={!hasDuration}
            onChange={(_, value) => node.seek(value as number)}
            {...getWidgetDragControlProps(!hasDuration)}
            onPointerDown={(event) => event.stopPropagation()}
            sx={{ py: 1 }}
          />
          <Typography
            variant="caption"
            noWrap
            title={caption}
            sx={{
              display: 'block',
              mt: -0.5,
              color: error
                ? 'error.main'
                : blocked
                  ? 'warning.main'
                  : 'text.secondary',
            }}
          >
            {caption}
          </Typography>
        </Box>
      </Box>
    </ErrorBoundary>
  );
};
