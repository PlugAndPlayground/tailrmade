import { createVideoFramesWorker } from './createVideoFramesWorker';
import { seekVideoFrames } from './seekVideoFrames';
import type {
  VideoFacts,
  VideoFramesJob,
  VideoFramesMessage,
} from './video-frames-worker';
import type { FrameRequest } from './videoFramesPlan';

/** How the frames were taken: decoded exactly, or by seeking a player. */
export type FrameMethod = 'decode' | 'seek';

export interface VideoFramesHandlers {
  /** Before the first frame. Called again if it starts over by seeking. */
  onFacts(facts: VideoFacts, method: FrameMethod): void;
  onFrame(image: string, time: number, progress: number): void;
}

/** The file holds a video this browser has no decoder for. */
export class UnsupportedVideoError extends Error {}

type WorkerResult =
  | { ok: true; limited: boolean }
  | { ok: false; reason: string; codec: string | null };

const canDecodeVideo = (): boolean =>
  typeof Worker !== 'undefined' &&
  typeof VideoDecoder !== 'undefined' &&
  typeof OffscreenCanvas !== 'undefined';

const decodeInWorker = (
  job: VideoFramesJob,
  handlers: VideoFramesHandlers,
  signal: AbortSignal,
): Promise<WorkerResult> =>
  new Promise((resolve, reject) => {
    const worker = createVideoFramesWorker();
    const finish = (settle: () => void): void => {
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
      settle();
    };
    const onAbort = (): void => finish(() => reject(signal.reason));
    signal.addEventListener('abort', onAbort);
    worker.onmessage = ({ data }: MessageEvent<VideoFramesMessage>) => {
      if (signal.aborted) return;
      switch (data.type) {
        case 'facts':
          handlers.onFacts(data.facts, 'decode');
          return;
        case 'frame':
          handlers.onFrame(data.image, data.time, data.progress);
          return;
        case 'done':
          finish(() => resolve({ ok: true, limited: data.limited }));
          return;
        case 'failed':
          finish(() =>
            resolve({ ok: false, reason: data.reason, codec: data.codec }),
          );
      }
    };
    worker.onerror = (event) => {
      // dealt with here, also when it was stopped while still loading
      event.preventDefault();
      finish(() =>
        resolve({
          ok: false,
          reason: event.message || 'The worker could not start.',
          codec: null,
        }),
      );
    };
    worker.postMessage(job);
  });

/**
 * Takes frames from a video file: decoded in a worker where the browser can,
 * otherwise by seeking a hidden player. Rejects with the signal's reason when
 * it's cancelled.
 */
export const extractVideoFrames = async (
  blob: Blob,
  request: FrameRequest,
  handlers: VideoFramesHandlers,
  signal: AbortSignal,
): Promise<{ limited: boolean }> => {
  signal.throwIfAborted();
  const decoded: WorkerResult = canDecodeVideo()
    ? await decodeInWorker({ blob, request }, handlers, signal)
    : { ok: false, reason: 'This browser has no video decoder.', codec: null };
  if (decoded.ok) return { limited: decoded.limited };

  console.info('Video frames: seeking instead of decoding.', decoded.reason);
  try {
    return await seekVideoFrames(
      blob,
      request,
      handlers,
      signal,
      decoded.codec,
    );
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    console.warn('Video frames: seeking failed too.', error);
    if (decoded.codec) {
      throw new UnsupportedVideoError(
        `This browser can't decode ${decoded.codec} video.`,
        { cause: error },
      );
    }
    throw new Error(
      "No picture could be read from this file. It may not be a video, or this browser can't open its format.",
      { cause: error },
    );
  }
};
