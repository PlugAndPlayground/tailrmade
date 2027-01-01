import { baseMimeType } from './recordingHelpers';
import { fixWebmDuration } from './webmDuration';

export interface RecordingResult {
  blob: Blob;
  durationMs: number;
  /** Without codecs, such as "video/webm". */
  format: string;
}

export interface MediaRecordingOptions {
  tracks: MediaStreamTrack[];
  mimeType?: string;
  /** 0 records until stopped. */
  maxDurationMs: number;
  onTick?: (elapsedMs: number) => void;
}

const TICK_MS = 200;
// hand the data over every second, so an encoder error loses at most that much
const CHUNK_MS = 1000;

/**
 * One take, from start to the finished blob. It ends on stop(), at the
 * maximum duration, or when one of its tracks ends: a camera or microphone
 * that goes off can't come back into the same recording, and carrying on
 * would leave a frozen picture or silence. What was recorded is always kept.
 */
export class MediaRecording {
  readonly finished: Promise<RecordingResult>;
  private readonly recorder: MediaRecorder;
  private readonly chunks: Blob[] = [];
  private startedAt = performance.now();
  private stoppedAt?: number;
  private readonly ticker: ReturnType<typeof setInterval>;
  private limit?: ReturnType<typeof setTimeout>;

  /** Throws if the browser can't record these tracks. */
  constructor(private readonly options: MediaRecordingOptions) {
    // our own stream around the tracks: they stay the source's to stop
    this.recorder = new MediaRecorder(
      new MediaStream(options.tracks),
      options.mimeType ? { mimeType: options.mimeType } : undefined,
    );
    let failure: unknown;
    this.finished = new Promise<void>((resolve) => {
      this.recorder.addEventListener('stop', () => resolve(), { once: true });
      this.recorder.addEventListener('error', (event) => {
        failure = (event as Event & { error?: unknown }).error;
        this.stop();
      });
    }).then(() => this.finish(failure));

    this.recorder.addEventListener('dataavailable', (event) => {
      if (event.data?.size) this.chunks.push(event.data);
    });
    this.recorder.addEventListener(
      'start',
      () => {
        this.startedAt = performance.now();
        this.startLimit();
      },
      { once: true },
    );
    this.recorder.start(CHUNK_MS);
    this.ticker = setInterval(this.tick, TICK_MS);
  }

  get elapsedMs(): number {
    return (this.stoppedAt ?? performance.now()) - this.startedAt;
  }

  /** The tracks' owner stopping them fires no event, so this is asked instead. */
  stopIfSourceEnded(): void {
    if (this.options.tracks.some((track) => track.readyState === 'ended')) {
      this.stop();
    }
  }

  stop(): void {
    if (this.stoppedAt !== undefined) return;
    this.stoppedAt = performance.now();
    clearInterval(this.ticker);
    clearTimeout(this.limit);
    // already inactive when every track ended; its stop event is on its way
    if (this.recorder.state !== 'inactive') this.recorder.stop();
  }

  private startLimit(): void {
    const { maxDurationMs } = this.options;
    if (this.stoppedAt === undefined && maxDurationMs > 0) {
      this.limit = setTimeout(() => this.stop(), maxDurationMs);
    }
  }

  private tick = (): void => {
    this.stopIfSourceEnded();
    if (this.stoppedAt === undefined) this.options.onTick?.(this.elapsedMs);
  };

  private async finish(failure: unknown): Promise<RecordingResult> {
    this.stop();
    const durationMs = this.elapsedMs;
    const format = baseMimeType(
      this.recorder.mimeType ||
        this.options.mimeType ||
        this.chunks[0]?.type ||
        'video/webm',
    );
    const blob = new Blob(this.chunks, { type: format });
    if (!blob.size) {
      throw failure instanceof Error
        ? failure
        : new Error('Nothing was recorded. Record for a little longer.');
    }
    return {
      blob: format.endsWith('/webm')
        ? await fixWebmDuration(blob, durationMs)
        : blob,
      durationMs,
      format,
    };
  }
}
