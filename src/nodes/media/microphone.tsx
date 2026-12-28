import React, { useSyncExternalStore } from 'react';
import { Box, Typography } from '@mui/material';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPSocket from '../../classes/SocketClass';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import UpdateBehaviourClass from '../../classes/UpdateBehaviourClass';
import { MicrophoneRisk, NodeRisk } from '../../classes/NodeRisk';
import { NodeExecutionError } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import { NODE_TYPE_COLOR, SOCKET_TYPE } from '../../utils/constants';
import { ArrayType } from '../datatypes/arrayType';
import { BooleanType } from '../datatypes/booleanType';
import { DynamicEnumType } from '../datatypes/dynamicEnumType';
import { JSONType } from '../datatypes/jsonType';
import { MediaStreamType } from '../datatypes/mediaStreamType';
import { NumberType } from '../datatypes/numberType';
import { LivePush } from './livePush';
import { MediaInput, sharedMediaDevices } from './mediaDevices';
import {
  DEFAULT_DEVICE_LABEL,
  SPECTRUM_BINS,
  buildAudioConstraints,
  computeRms,
  getDeviceOptions,
  groupSpectrum,
  isProblem,
  mediaDetails,
  mediaDocs,
  quantize,
  rmsToLevel,
  smoothLevel,
} from './mediaHelpers';
import {
  canTurnOn,
  mediaBodyGrabThroughSx,
  MediaStatusOverlay,
  turnOn,
} from './mediaStatusOverlay';
import { wantsMediaStream } from './mediaWiring';

export const microphoneActiveName = 'Active';
export const microphoneDeviceName = 'Microphone';
export const microphoneEchoName = 'Echo cancellation';
export const microphoneNoiseName = 'Noise suppression';

export const microphoneStreamName = 'Stream';
export const microphoneLevelName = 'Level';
export const microphoneSpectrumName = 'Spectrum';
export const microphoneDetailsName = 'Details';

const UPDATE_MS = 1000 / 30;

/** The audio graph that exists while the microphone is on. */
interface LiveAudio {
  stream: MediaStream;
  context: AudioContext;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  timeData: Float32Array<ArrayBuffer>;
  frequencyData: Uint8Array<ArrayBuffer>;
  timer: number;
  lastTick: number;
}

// what the microphone delivers, read from the track rather than the request
const describeMicrophone = (stream: MediaStream | undefined) => {
  const track = stream?.getAudioTracks()[0];
  const settings = track?.getSettings?.() ?? {};
  return {
    name: track?.label || null,
    sampleRate: settings.sampleRate ?? null,
    channels: settings.channelCount ?? null,
    echoCancellation: settings.echoCancellation ?? null,
    noiseSuppression: settings.noiseSuppression ?? null,
  };
};

export class Microphone extends HybridNode2 {
  readonly media = new MediaInput('microphone');
  private live?: LiveAudio;
  private unsubscribeMedia?: () => void;
  private unsubscribeDevices?: () => void;
  private push = new LivePush(this, [
    microphoneLevelName,
    microphoneSpectrumName,
  ]);
  private level = 0;
  private pushedLevel = 0;
  private spectrum: number[] = new Array(SPECTRUM_BINS).fill(0);
  private levelListeners = new Set<() => void>();

  subscribeLevel = (listener: () => void): (() => void) => {
    this.levelListeners.add(listener);
    return () => this.levelListeners.delete(listener);
  };

  getLevel = (): number => this.level;

  public getName(): string {
    return 'Microphone';
  }

  public getDescription(): string {
    return 'Listens to your microphone live, for meters, visualisers and recordings';
  }

  public getDocs(): string {
    const shared = mediaDocs('microphone', 'the live sound');
    return `**Use it to** hear your microphone live. ${shared.intro}

${shared.stream}
- **Level** is the loudness from 0 to 1, about 30 times a second: rises at once, falls back over about 0.3 s. Good for meters or a "clap to start" threshold.
- **Spectrum** is ${SPECTRUM_BINS} values from 0 to 1, low to high pitch, for visualisers. It's only measured while something is wired to it.
- **Details** says what the microphone actually delivers: its name, sample rate, channels and which clean-up is on. ${shared.status}

Turn **Echo cancellation** and **Noise suppression** off for music: they're made for speech. To keep what was said, wire Stream into Record.`;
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
    return [new MicrophoneRisk()];
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.INPUT);
  }

  public getUpdateBehaviour(): UpdateBehaviourClass {
    return new UpdateBehaviourClass(true, true, false, 1000, this);
  }

  public getDefaultNodeWidth(): number {
    return 240;
  }

  public getDefaultNodeHeight(): number {
    return Math.max(this.getMinNodeHeight(), 120);
  }

  // a wire from Record or a player, dropped on the node
  public getSocketForNewConnection(socket: PPSocket): PPSocket | undefined {
    return wantsMediaStream(socket)
      ? this.getOutputSocketByName(microphoneStreamName)
      : super.getSocketForNewConnection(socket);
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(
        SOCKET_TYPE.IN,
        microphoneActiveName,
        new BooleanType(),
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        microphoneDeviceName,
        new DynamicEnumType(
          () =>
            getDeviceOptions(
              sharedMediaDevices.getDevices('microphone'),
              'microphone',
            ).map((text) => ({ text })),
          () => void this.executeOptimizedChain(),
        ),
        DEFAULT_DEVICE_LABEL,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        microphoneEchoName,
        new BooleanType(),
        true,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        microphoneNoiseName,
        new BooleanType(),
        true,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        microphoneStreamName,
        new MediaStreamType(),
        undefined,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        microphoneLevelName,
        new NumberType(false, 0, 1),
        0,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        microphoneSpectrumName,
        new ArrayType(),
        [],
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        microphoneDetailsName,
        new JSONType(),
        mediaDetails('off', undefined, describeMicrophone(undefined)),
        false,
      ),
    ];
  }

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    this.listenOnce();
    this.media.apply(
      Boolean(input[microphoneActiveName]),
      buildAudioConstraints(
        sharedMediaDevices.getDevices('microphone'),
        String(input[microphoneDeviceName] ?? DEFAULT_DEVICE_LABEL),
        input[microphoneEchoName] !== false,
        input[microphoneNoiseName] !== false,
      ),
    );
    this.syncLiveAudio();

    const { status, message } = this.media.getSnapshot();
    if (isProblem(status)) {
      this.setStatus(new NodeExecutionError(message ?? status));
    }
    output[microphoneStreamName] = this.live?.stream;
    output[microphoneDetailsName] = mediaDetails(
      status,
      message,
      describeMicrophone(this.live?.stream),
    );
    output[microphoneLevelName] = this.live ? this.pushedLevel : 0;
    output[microphoneSpectrumName] = this.live ? this.spectrum : [];

    await super.onExecute(input, output);
  }

  private listenOnce(): void {
    if (this.unsubscribeMedia) return;
    this.unsubscribeMedia = this.media.subscribe(() => {
      if (!this.destroyed) void this.executeOptimizedChain();
    });
    this.unsubscribeDevices = sharedMediaDevices.onDevicesChanged(() =>
      this.redraw(),
    );
  }

  // --- the live audio graph -------------------------------------------------

  private syncLiveAudio(): void {
    const stream = this.media.stream;
    if (this.live && this.live.stream === stream) return;
    this.tearDownLiveAudio();
    if (!stream) return;

    const AudioContextClass =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    // Safari starts a context made outside a tap suspended
    if (context.state === 'suspended') {
      void context.resume().catch(() => {});
      const resumeOnTap = (): void => {
        void context.resume().catch(() => {});
      };
      window.addEventListener('pointerdown', resumeOnTap, { once: true });
    }
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);

    const live: LiveAudio = {
      stream,
      context,
      source,
      analyser,
      timeData: new Float32Array(analyser.fftSize),
      frequencyData: new Uint8Array(analyser.frequencyBinCount),
      timer: 0,
      lastTick: performance.now(),
    };
    live.timer = window.setInterval(() => this.onTick(live), UPDATE_MS);
    this.live = live;
  }

  private tearDownLiveAudio(): void {
    const live = this.live;
    if (!live) return;
    this.live = undefined;
    window.clearInterval(live.timer);
    live.source.disconnect();
    void live.context.close().catch(() => {});
    this.level = 0;
    this.pushedLevel = 0;
    this.spectrum = new Array(SPECTRUM_BINS).fill(0);
    this.levelListeners.forEach((listener) => listener());
  }

  private onTick(live: LiveAudio): void {
    if (this.live !== live || this.destroyed) return;
    const now = performance.now();
    const elapsed = now - live.lastTick;
    live.lastTick = now;

    live.analyser.getFloatTimeDomainData(live.timeData);
    const target = rmsToLevel(computeRms(live.timeData));
    this.level = smoothLevel(this.level, target, elapsed);
    this.levelListeners.forEach((listener) => listener());

    const level = quantize(this.level);
    const spectrumWired = Boolean(
      this.getOutputSocketByName(microphoneSpectrumName)?.hasLink(),
    );
    let spectrumChanged = false;
    if (spectrumWired) {
      live.analyser.getByteFrequencyData(live.frequencyData);
      const next = groupSpectrum(live.frequencyData).map((value) =>
        quantize(value, 100),
      );
      spectrumChanged = next.some((value, i) => value !== this.spectrum[i]);
      if (spectrumChanged) this.spectrum = next;
    }
    if (level === this.pushedLevel && !spectrumChanged) return;
    if (this.push.busy || !this.push.hasListeners()) return;

    this.pushedLevel = level;
    this.setOutputData(microphoneLevelName, level);
    if (spectrumWired) {
      this.setOutputData(microphoneSpectrumName, this.spectrum);
    }
    this.push.push();
  }

  onRemoved(): void {
    super.onRemoved();
    this.unsubscribeMedia?.();
    this.unsubscribeDevices?.();
    this.tearDownLiveAudio();
    this.media.dispose();
    this.levelListeners.clear();
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<Microphone>,
  ): React.ReactElement {
    return <MicrophoneView {...props} />;
  }
}

const MicrophoneView: React.FC<HybridWidgetContentProps<Microphone>> = ({
  node,
  inDashboard,
}) => {
  const { status, stream, message } = useSyncExternalStore(
    node.media.subscribe,
    node.media.getSnapshot,
  );
  const level = useSyncExternalStore(node.subscribeLevel, node.getLevel);
  const deviceLabel = stream?.getAudioTracks()[0]?.label;

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Box
        sx={{
          position: 'relative',
          width: '100%',
          height: '100%',
          bgcolor: '#111',
          overflow: 'hidden',
          ...mediaBodyGrabThroughSx(node, Boolean(inDashboard)),
        }}
      >
        {stream && (
          <Box
            sx={{
              position: 'absolute',
              left: 8,
              right: 8,
              bottom: 8,
              top: 28,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-end',
              gap: 0.5,
            }}
          >
            <Box
              sx={{
                height: 12,
                borderRadius: 1,
                bgcolor: '#333',
                overflow: 'hidden',
              }}
            >
              <Box
                data-cy="microphone-meter"
                data-level={level.toFixed(3)}
                sx={{
                  height: '100%',
                  width: `${Math.round(level * 100)}%`,
                  bgcolor: level > 0.9 ? '#ff3b30' : '#4cd964',
                }}
              />
            </Box>
            <Typography variant="caption" noWrap sx={{ color: '#999' }}>
              {deviceLabel ?? 'Microphone'}
            </Typography>
          </Box>
        )}
        <MediaStatusOverlay
          kind="microphone"
          status={status}
          message={message}
          offText="Microphone off"
          onTurnOn={
            canTurnOn(node, microphoneActiveName)
              ? () => turnOn(node, microphoneActiveName)
              : undefined
          }
          deviceLabel={deviceLabel}
        />
      </Box>
    </ErrorBoundary>
  );
};
