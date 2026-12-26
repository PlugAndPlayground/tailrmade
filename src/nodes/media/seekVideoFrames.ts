import { parkVideo } from './liveVideoOutput';
import { captureStill } from './stillImage';
import { scaledSize } from './stillImageFormat';
import {
  FRAME_MODES,
  FrameRequest,
  frameRange,
  planFrameTimes,
} from './videoFramesPlan';
import type { VideoFramesHandlers } from './extractVideoFrames';

// a player doesn't tell how many frames a second a file has
const ASSUMED_FRAME_RATE = 30;
const WAIT_MS = 15000;
// the very end is past the last frame, which some browsers show as nothing
const END_MARGIN = 0.01;

const waitFor = (
  video: HTMLVideoElement,
  events: string[],
  signal: AbortSignal,
  start: () => void,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const done = (error?: unknown): void => {
      window.clearTimeout(timer);
      events.forEach((name) => video.removeEventListener(name, onEvent));
      video.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve();
    };
    const onEvent = (): void => done();
    const onError = (): void =>
      done(new Error(video.error?.message || 'The video could not be played.'));
    const onAbort = (): void => done(signal.reason);
    const timer = window.setTimeout(
      () => done(new Error('The video took too long to answer.')),
      WAIT_MS,
    );
    events.forEach((name) => video.addEventListener(name, onEvent));
    video.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort);
    start();
  });

/**
 * Takes frames by jumping a hidden player to each time and drawing what it
 * shows. Slower than decoding, runs on the page itself and lands near a time
 * rather than on an exact frame, but works wherever the video plays.
 */
export const seekVideoFrames = async (
  blob: Blob,
  request: FrameRequest,
  handlers: VideoFramesHandlers,
  signal: AbortSignal,
  codec: string | null,
): Promise<{ limited: boolean }> => {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  parkVideo(video);
  try {
    await waitFor(video, ['loadeddata'], signal, () => {
      video.src = url;
      video.load();
    });
    if (!Number.isFinite(video.duration)) {
      // some recordings don't carry their length: looking for the end finds it
      await waitFor(video, ['seeked'], signal, () => {
        video.currentTime = Number.MAX_SAFE_INTEGER;
      });
    }
    const { duration, videoWidth: width, videoHeight: height } = video;
    if (!width || !Number.isFinite(duration)) {
      throw new Error('The file has no picture.');
    }
    const capture = scaledSize(width, height, request.scale);
    handlers.onFacts(
      {
        duration,
        width,
        height,
        captureWidth: capture.width,
        captureHeight: capture.height,
        codec,
      },
      'seek',
    );
    const { start } = frameRange(request, duration);
    const { times, limited } = planFrameTimes(
      request.mode === FRAME_MODES.every
        ? {
            ...request,
            mode: FRAME_MODES.interval,
            start,
            interval: 1 / ASSUMED_FRAME_RATE,
          }
        : request,
      duration,
    );
    for (let index = 0; index < times.length; index += 1) {
      const time = Math.min(times[index], Math.max(0, duration - END_MARGIN));
      await waitFor(video, ['seeked'], signal, () => {
        video.currentTime = time;
      });
      handlers.onFrame(
        captureStill(video, request.scale),
        time,
        (index + 1) / times.length,
      );
    }
    return { limited };
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  }
};
