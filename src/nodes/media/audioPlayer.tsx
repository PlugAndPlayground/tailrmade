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
import { JSONType } from '../datatypes/jsonType';
import { NumberType } from '../datatypes/numberType';
import { TriggerType } from '../datatypes/triggerType';
import { LivePush, pushOutputs } from './livePush';
import { mediaDetails } from './mediaHelpers';
import { mediaBodyGrabThroughSx } from './mediaStatusOverlay';
import {
  AUDIO_FILE_EXTENSIONS,
  classifyAudioSource,
  formatDuration,
  resourceTitle,
  VIDEO_WITH_SOUND_EXTENSIONS,
} from './recordingHelpers';
import { StoredResourceWait } from './storedResource';

export const audioSourceName = 'Source';
const autoplayName = 'Autoplay';
const loopName = 'Loop';
const volumeName = 'Volume';
const playName = 'Play';
const stopName = 'Stop';
const positionOutputName = 'Position (s)';
const doneOutputName = 'Done';
const detailsOutputName = 'Details';

// how often the position reaches connected nodes while playing, smooth enough
// for a playhead or a line drawn along with the sound
const POSITION_OUTPUT_MS = 1000 / 30;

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

type AudioPlayerStatus =
  'idle' | 'loading' | 'playing' | 'paused' | 'blocked' | 'error';

const statusOf = (view: AudioPlayerView): AudioPlayerStatus => {
  if (view.error) return 'error';
  if (view.blocked) return 'blocked';
  if (view.loading) return 'loading';
  if (view.playing) return 'playing';
  return view.position > 0 && view.position < view.duration ? 'paused' : 'idle';
};

const describePlayer = (view: AudioPlayerView) =>
  mediaDetails(
    statusOf(view),
    view.error ?? (view.blocked ? 'Click anywhere to allow sound.' : undefined),
    {
      name: view.title ?? null,
      duration: Math.round(view.duration * 1000) / 1000,
    },
  );

const SILENT: AudioPlayerView = {
  playing: false,
  position: 0,
  duration: 0,
  loading: false,
  blocked: false,
};

export class AudioPlayer extends HybridNode2 {
  private audioElement?: HTMLAudioElement;
  private view = SILENT;
  private viewListeners = new Set<() => void>();
  private sourceValue: unknown = undefined;
  private objectURL?: string;
  // bumps per source, so a slow load does not replace a newer one
  private loadGeneration = 0;
  private stored = new StoredResourceWait();
  private positionPush = new LivePush(this, [positionOutputName]);
  private retryOnTap?: () => void;
  private positionTimer?: number;
  private stateTimer?: number;
  private publishedState = JSON.stringify(describePlayer(SILENT));
  private doneCount = 0;

  public getName(): string {
    return 'Audio player';
  }

  public getDescription(): string {
    return 'Plays a recording, an audio file or an audio address';
  }

  public getDocs(): string {
    return `Plays what is wired or typed into **Source**: the **Resource ID** of a recording from Record, a file stored in this browser (drop one onto the canvas), or the address of an audio file.

- **Play** and **Stop** are triggers. With **Autoplay** on, each new sound starts by itself.
- **Position (s)** follows the playback about 30 times a second, for a playhead or a line drawn along with the sound.
- **Done** counts up each time the sound finishes, so it can trigger the next step.
- **Details** has the status and a message to show, and the sound's name and duration in seconds. Its status is one of idle, loading, playing, paused, blocked or error.

Browsers block sound until the page has been clicked once. A sound that starts before that waits for the first click.

An address on another site has to be typed into this node, so the app review can list it. One that arrives while the app runs isn't loaded.`;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getRisks(): NodeRisk[] {
    const source = this.getStaticInputData(audioSourceName);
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
    return audioSourceName;
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(
        SOCKET_TYPE.IN,
        audioSourceName,
        new FileType([
          ...AUDIO_FILE_EXTENSIONS,
          ...VIDEO_WITH_SOUND_EXTENSIONS,
        ]),
        '',
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        autoplayName,
        new BooleanType(),
        false,
        false,
      ),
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
        positionOutputName,
        new NumberType(false, 0, 3600),
        0,
        false,
      ),
      // counts up each time playback finishes, so a trigger input fires
      new PPSocket(
        SOCKET_TYPE.OUT,
        doneOutputName,
        new NumberType(true, 0, 100),
        0,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        detailsOutputName,
        new JSONType(),
        describePlayer(SILENT),
        false,
      ),
    ];
  }

  public getMinNodeWidth(): number {
    return 200;
  }

  public getDefaultNodeWidth(): number {
    return 280;
  }

  // tall enough for every visible socket, so none hangs below the node
  public getDefaultNodeHeight(): number {
    return Math.max(this.getMinNodeHeight(), 80);
  }

  updateAndExecute = (resourceId: string): void => {
    this.setInputData(audioSourceName, resourceId);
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
    this.publishState();
  }

  // Status and Details follow the view. Loading a sound passes through a few
  // states at once, so only the one it settles on goes out.
  private publishState(): void {
    if (this.stateTimer !== undefined || this.destroyed) return;
    this.stateTimer = window.setTimeout(() => {
      this.stateTimer = undefined;
      if (this.destroyed) return;
      const details = describePlayer(this.view);
      const state = JSON.stringify(details);
      if (state === this.publishedState) return;
      this.publishedState = state;
      this.setOutputData(detailsOutputName, details);
      pushOutputs(this, [detailsOutputName]);
    });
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
      audio.addEventListener('timeupdate', () => {
        this.outputPosition();
        this.positionPush.push();
      });
      audio.addEventListener('ended', () => {
        if (this.fixingDuration) return;
        this.outputPosition();
        this.doneCount += 1;
        this.setOutputData(doneOutputName, this.doneCount);
        pushOutputs(this, [doneOutputName, positionOutputName]);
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
    this.updateView({ duration: this.audio.duration, loading: false });
    this.resolveReady?.();
    this.resolveReady = undefined;
  }

  private onPlayingChange(playing: boolean): void {
    this.updateView(playing ? { playing, blocked: false } : { playing });
    window.clearInterval(this.positionTimer);
    // the browser's own timeupdate comes only about four times a second
    if (playing) {
      this.positionTimer = window.setInterval(() => {
        if (!this.positionPush.hasListeners()) return;
        this.outputPosition();
        this.positionPush.push();
      }, POSITION_OUTPUT_MS);
    }
    this.outputPosition();
    pushOutputs(this, [positionOutputName]);
  }

  private outputPosition(): void {
    if (this.fixingDuration || this.destroyed) return;
    const position = this.audioElement?.currentTime ?? 0;
    this.updateView({ position });
    this.setOutputData(positionOutputName, Math.round(position * 1000) / 1000);
  }

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    await super.onExecute(input, output);
    const audio = this.audio;
    audio.loop = Boolean(input[loopName]);
    audio.volume = Math.min(1, Math.max(0, Number(input[volumeName] ?? 1)));

    if (input[audioSourceName] !== this.sourceValue) {
      this.sourceValue = input[audioSourceName];
      await this.loadSource(input[audioSourceName]);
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
        if (!this.getStaticInputData(audioSourceName).known) {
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
    this.outputPosition();
    pushOutputs(this, [positionOutputName]);
  };

  seek = (seconds: number): void => {
    if (!this.audioElement) return;
    this.audioElement.currentTime = seconds;
    this.outputPosition();
    this.positionPush.push();
  };

  onRemoved(): void {
    super.onRemoved();
    this.loadGeneration += 1;
    window.clearInterval(this.positionTimer);
    window.clearTimeout(this.stateTimer);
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
