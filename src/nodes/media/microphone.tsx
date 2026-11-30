import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Box, Button, Typography } from '@mui/material';
import FiberManualRecordIcon from '@mui/icons-material/FiberManualRecord';
import StopIcon from '@mui/icons-material/Stop';
import { ErrorBoundary } from 'react-error-boundary';
import ErrorFallback from '../../components/ErrorFallback';
import PPSocket from '../../classes/SocketClass';
import HybridNode2, {
  HybridWidgetContentProps,
} from '../../classes/HybridNode2';
import { MicrophoneRisk, NodeRisk } from '../../classes/NodeRisk';
import {
  NodeExecutionError,
  NodeExecutionWarning,
  PNPSuccess,
} from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import {
  NODE_TYPE_COLOR,
  SOCKET_TYPE,
  TRIGGER_TYPE_OPTIONS,
} from '../../utils/constants';
import { getCanvasWidgetPointerEvents } from '../../utils/nodeInteractivity';
import {
  DEFAULT_DEVICE_LABEL,
  SPEECH_SAMPLE_RATE,
  buildAudioConstraints,
  computeRms,
  downmixToMono,
  formatDuration,
  pickRecorderMimeType,
  resampleLinear,
  rmsToLevel,
} from '../../utils/mediaInput';
import { AnyType } from '../datatypes/anyType';
import { BooleanType } from '../datatypes/booleanType';
import { DynamicEnumType } from '../datatypes/dynamicEnumType';
import { JSONType } from '../datatypes/jsonType';
import { NumberType } from '../datatypes/numberType';
import { StringType } from '../datatypes/stringType';
import { TriggerType } from '../datatypes/triggerType';
import { MediaInputController } from './mediaInputController';

const activeName = 'Active';
const microphoneName = 'Microphone';
const startName = 'Start recording';
const stopName = 'Stop recording';
const maxDurationName = 'Max duration (s)';
const recordingOutputName = 'Recording';
const samplesOutputName = 'Samples (16 kHz)';
const levelOutputName = 'Level';
const detailsOutputName = 'Details';

const METER_INTERVAL_MS = 50;
// how often the level reaches the graph; the meter itself draws faster
const LEVEL_OUTPUT_EVERY = 2;
// per tick, so a peak takes about a second to fall away
const LEVEL_RELEASE = 0.05;

interface MicrophoneView {
  level: number;
  recordingSince?: number;
}

const blobToDataURL = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Mono 16 kHz, as speech-to-text models like Whisper take it. */
const decodeToSpeechSamples = async (blob: Blob): Promise<Float32Array> => {
  const data = await blob.arrayBuffer();
  let context: BaseAudioContext;
  try {
    // decoding into a 16 kHz context lets the browser resample properly
    context = new OfflineAudioContext(1, 1, SPEECH_SAMPLE_RATE);
  } catch {
    context = new AudioContext();
  }
  try {
    const audio = await context.decodeAudioData(data);
    const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
      audio.getChannelData(i),
    );
    return resampleLinear(
      downmixToMono(channels),
      audio.sampleRate,
      SPEECH_SAMPLE_RATE,
    );
  } finally {
    if (context instanceof AudioContext) void context.close();
  }
};

export class Microphone extends HybridNode2 {
  private mediaController?: MediaInputController;
  private view: MicrophoneView = { level: 0 };
  private viewListeners = new Set<() => void>();

  private meterContext?: AudioContext;
  private meterTimer?: number;
  private meterStream?: MediaStream;
  private meterTicks = 0;
  private levelChildrenRunning = false;

  private recorder?: MediaRecorder;
  // true from asking for a recording until it is saved; keeps the mic open
  private recordingWanted = false;
  private maxDurationTimer?: number;
  private removed = false;

  get media(): MediaInputController {
    this.mediaController ??= new MediaInputController(
      'microphone',
      (deviceId) => ({ audio: buildAudioConstraints(deviceId), video: false }),
    );
    return this.mediaController;
  }

  public getName(): string {
    return 'Microphone';
  }

  public getDescription(): string {
    return 'Record from your microphone and measure how loud it is. Recordings come out as audio and as samples ready for speech-to-text.';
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

  getShowLabels(): boolean {
    return false;
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(SOCKET_TYPE.IN, activeName, new BooleanType(), true),
      new PPSocket(
        SOCKET_TYPE.IN,
        microphoneName,
        new DynamicEnumType(
          () => this.media.getDeviceOptions(),
          () => void this.executeOptimizedChain(),
        ),
        DEFAULT_DEVICE_LABEL,
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        startName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'startRecording'),
        undefined,
      ),
      new PPSocket(
        SOCKET_TYPE.TRIGGER,
        stopName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'stopRecording'),
        undefined,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        maxDurationName,
        new NumberType(true, 1, 600),
        60,
        false,
      ),
      new PPSocket(SOCKET_TYPE.OUT, recordingOutputName, new StringType()),
      new PPSocket(
        SOCKET_TYPE.OUT,
        samplesOutputName,
        new AnyType(),
        undefined,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        levelOutputName,
        new NumberType(false, 0, 1),
        0,
      ),
      new PPSocket(SOCKET_TYPE.OUT, detailsOutputName, new JSONType()),
    ];
  }

  public getMinNodeWidth(): number {
    return 160;
  }

  public getMinNodeHeight(): number {
    return 64;
  }

  public getDefaultNodeWidth(): number {
    return 240;
  }

  public getDefaultNodeHeight(): number {
    return 80;
  }

  // view state, read by the widget with useSyncExternalStore

  subscribeView = (listener: () => void): (() => void) => {
    this.viewListeners.add(listener);
    return () => this.viewListeners.delete(listener);
  };

  getView = (): MicrophoneView => this.view;

  private updateView(change: Partial<MicrophoneView>): void {
    this.view = { ...this.view, ...change };
    this.viewListeners.forEach((listener) => listener());
  }

  // execution

  private unsubscribeMedia?: () => void;

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    await super.onExecute(input, output);
    this.unsubscribeMedia ??= this.media.subscribe(this.onMediaChange);
    this.applyMedia(input);
    this.showMediaStatus();
  }

  private applyMedia(
    input: Record<string, unknown> = {
      [activeName]: this.getInputData(activeName),
      [microphoneName]: this.getInputData(microphoneName),
    },
  ): void {
    this.media.apply(
      Boolean(input[activeName]) || this.recordingWanted,
      input[microphoneName] as string,
    );
  }

  private showMediaStatus(): void {
    if (this.media.status === 'error') {
      this.setStatus(new NodeExecutionError(this.media.error ?? ''));
    }
  }

  private onMediaChange = (): void => {
    const stream = this.media.status === 'live' ? this.media.stream : undefined;
    if (stream !== this.meterStream) {
      this.stopMeter();
      if (stream) this.startMeter(stream);
    }
    this.showMediaStatus();
  };

  // level meter

  private startMeter(stream: MediaStream): void {
    this.meterStream = stream;
    const context = new AudioContext();
    this.meterContext = context;
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    context.createMediaStreamSource(stream).connect(analyser);
    // without a click on the page yet, autoplay rules hold the context back
    if (context.state === 'suspended') {
      void context.resume();
      document.addEventListener('pointerdown', () => void context.resume(), {
        once: true,
      });
    }

    const samples = new Float32Array(analyser.fftSize);
    this.meterTimer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const level = Math.max(
        rmsToLevel(computeRms(samples)),
        this.view.level - LEVEL_RELEASE,
      );
      this.updateView({ level });
      this.meterTicks += 1;
      if (this.meterTicks % LEVEL_OUTPUT_EVERY === 0) this.outputLevel(level);
    }, METER_INTERVAL_MS);
  }

  private stopMeter(): void {
    window.clearInterval(this.meterTimer);
    this.meterTimer = undefined;
    void this.meterContext?.close();
    this.meterContext = undefined;
    this.meterStream = undefined;
    if (this.view.level !== 0) {
      this.updateView({ level: 0 });
      this.outputLevel(0);
    }
  }

  private outputLevel(level: number): void {
    const rounded = Math.round(level * 1000) / 1000;
    if (this.getOutputData(levelOutputName) === rounded) return;
    this.setOutputData(levelOutputName, rounded);
    // only push through the graph when something listens, and never pile up
    if (
      this.levelChildrenRunning ||
      !this.getOutputSocketByName(levelOutputName)?.hasLink()
    ) {
      return;
    }
    this.levelChildrenRunning = true;
    void this.executeChildren().finally(() => {
      this.levelChildrenRunning = false;
    });
  }

  // recording

  startRecording = async (): Promise<void> => {
    if (this.recordingWanted) return;
    if (typeof MediaRecorder === 'undefined') {
      this.setStatus(
        new NodeExecutionError('This browser cannot record audio.'),
      );
      return;
    }
    this.recordingWanted = true;
    this.applyMedia();

    let stream: MediaStream;
    try {
      stream = await this.media.whenLive();
    } catch (error) {
      this.recordingWanted = false;
      this.setStatus(new NodeExecutionError((error as Error).message));
      return;
    }
    if (!this.recordingWanted || this.removed) return;

    const mimeType = pickRecorderMimeType((type) =>
      MediaRecorder.isTypeSupported(type),
    );
    const recorder = new MediaRecorder(
      stream,
      mimeType ? { mimeType } : undefined,
    );
    const chunks: Blob[] = [];
    const startedAt = performance.now();
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    // also fires when the microphone goes away mid-recording
    recorder.onstop = () =>
      void this.finishRecording(
        chunks,
        recorder.mimeType || mimeType,
        startedAt,
      );
    recorder.start();
    this.recorder = recorder;

    const maxSeconds = Number(this.getInputData(maxDurationName)) || 60;
    this.maxDurationTimer = window.setTimeout(
      () => void this.stopRecording(),
      maxSeconds * 1000,
    );
    this.updateView({ recordingSince: Date.now() });
    this.setStatus(new PNPSuccess());
  };

  stopRecording = async (): Promise<void> => {
    if (this.recorder?.state === 'recording') {
      this.recorder.stop();
    } else if (this.recordingWanted && !this.recorder) {
      // stopped before the microphone came up
      this.recordingWanted = false;
      this.applyMedia();
    }
  };

  private async finishRecording(
    chunks: Blob[],
    mimeType: string | undefined,
    startedAt: number,
  ): Promise<void> {
    window.clearTimeout(this.maxDurationTimer);
    this.recorder = undefined;
    this.recordingWanted = false;
    this.updateView({ recordingSince: undefined });
    if (this.removed) return;
    this.applyMedia();

    if (chunks.length === 0) {
      this.setStatus(new NodeExecutionError('Nothing was recorded.'));
      return;
    }

    const blob = new Blob(chunks, { type: mimeType ?? chunks[0].type });
    const dataURL = await blobToDataURL(blob);
    let samples: Float32Array | undefined;
    try {
      samples = await decodeToSpeechSamples(blob);
    } catch (error) {
      console.warn('Could not decode the recording to samples', error);
    }
    if (this.removed) return;

    this.setOutputData(recordingOutputName, dataURL);
    this.setOutputData(samplesOutputName, samples);
    this.setOutputData(detailsOutputName, {
      duration: samples
        ? samples.length / SPEECH_SAMPLE_RATE
        : (performance.now() - startedAt) / 1000,
      mimeType: blob.type,
      size: blob.size,
      sampleRate: SPEECH_SAMPLE_RATE,
      sampleCount: samples?.length ?? 0,
      microphone: this.media.stream?.getAudioTracks()[0]?.label,
      timestamp: new Date().toISOString(),
    });
    this.setStatus(
      samples
        ? new PNPSuccess()
        : new NodeExecutionWarning(
            'The recording could not be turned into samples, only the audio is available.',
          ),
    );
    await this.executeChildren();
  }

  onRemoved(): void {
    super.onRemoved();
    this.removed = true;
    window.clearTimeout(this.maxDurationTimer);
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.stopMeter();
    this.unsubscribeMedia?.();
    this.mediaController?.dispose();
    this.viewListeners.clear();
  }

  public getWidgetContent(
    props: HybridWidgetContentProps<Microphone>,
  ): React.ReactElement {
    return <MicrophoneWidget {...props} />;
  }
}

const useNow = (running: boolean): number => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
};

const MicrophoneWidget: React.FC<HybridWidgetContentProps<Microphone>> = ({
  node,
  disabled,
  ...props
}) => {
  const { status, error } = useSyncExternalStore(
    node.media.subscribe,
    node.media.getSnapshot,
  );
  const { level, recordingSince } = useSyncExternalStore(
    node.subscribeView,
    node.getView,
  );
  const recording = recordingSince !== undefined;
  const now = useNow(recording);

  const label = recording
    ? `Recording ${formatDuration((now - recordingSince) / 1000)}`
    : status === 'live'
      ? 'Listening'
      : status === 'starting'
        ? 'Starting microphone…'
        : status === 'error'
          ? error
          : 'Microphone is off';

  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          width: '100%',
          height: '100%',
          px: 1.5,
          bgcolor: 'background.default',
          boxSizing: 'border-box',
        }}
      >
        <Button
          variant={recording ? 'contained' : 'outlined'}
          color="error"
          size="small"
          aria-label={recording ? 'Stop recording' : 'Start recording'}
          onClick={() =>
            void (recording ? node.stopRecording() : node.startRecording())
          }
          sx={{
            minWidth: 40,
            px: 1,
            pointerEvents: getCanvasWidgetPointerEvents({
              ...props,
              disabled,
              node,
            }),
          }}
        >
          {recording ? <StopIcon /> : <FiberManualRecordIcon />}
        </Button>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box
            role="meter"
            aria-label="Microphone level"
            aria-valuemin={0}
            aria-valuemax={1}
            aria-valuenow={level}
            sx={{
              height: 8,
              borderRadius: 4,
              bgcolor: 'action.hover',
              overflow: 'hidden',
            }}
          >
            <Box
              sx={{
                height: '100%',
                width: `${Math.round(level * 100)}%`,
                bgcolor: level > 0.9 ? 'error.main' : 'success.main',
                transition: 'width 50ms linear',
              }}
            />
          </Box>
          <Typography
            variant="caption"
            noWrap
            title={label}
            sx={{
              display: 'block',
              mt: 0.5,
              color: status === 'error' ? 'error.main' : 'text.secondary',
            }}
          >
            {label}
          </Typography>
        </Box>
      </Box>
    </ErrorBoundary>
  );
};
