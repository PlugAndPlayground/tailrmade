/**
 * Which frames to take from a video. Browser-free, so it can be tested on its
 * own and used by the worker and the seek fallback alike.
 */

export const FRAME_MODES = {
  count: 'Count',
  interval: 'Every N s',
  times: 'At times',
  every: 'Every frame',
} as const;

export type FrameMode = (typeof FRAME_MODES)[keyof typeof FRAME_MODES];

export interface FrameRequest {
  mode: FrameMode;
  count: number;
  /** Seconds between two frames, for Every N s. */
  interval: number;
  /** Seconds, for At times. */
  times: number[];
  start: number;
  /** 0 is the end of the video. */
  end: number;
  /** For the modes that don't say how many frames they give. 0 is no limit. */
  maxFrames: number;
  /** Of the original size, 0–1. */
  scale: number;
}

const MIN_INTERVAL = 0.001;

const atLeastZero = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

/** Takes the times as they come from an array socket, texts included. */
export const parseTimes = (value: unknown): number[] =>
  (Array.isArray(value) ? value : [value])
    .filter((time) => time !== null && time !== undefined && time !== '')
    .map(Number)
    .filter(Number.isFinite)
    .map((time) => Math.max(0, time));

/** What is wrong with a request, in words for the person who made it. */
export const findRequestProblem = (
  request: FrameRequest,
): string | undefined => {
  if (request.mode === FRAME_MODES.times) {
    return request.times.length ? undefined : 'Times (s) has no times in it.';
  }
  return request.end > 0 && request.end <= request.start
    ? 'End (s) must be after Start (s).'
    : undefined;
};

export const frameRange = (
  request: FrameRequest,
  duration: number,
): { start: number; end: number } => {
  const start = Math.min(atLeastZero(request.start), duration);
  const end = atLeastZero(request.end);
  return { start, end: end > 0 ? Math.min(end, duration) : duration };
};

/**
 * The times to take a frame at, in seconds, and whether Max frames cut them
 * short. Every frame has no times of its own: only the file knows them.
 */
export const planFrameTimes = (
  request: FrameRequest,
  duration: number,
): { times: number[]; limited: boolean } => {
  if (request.mode === FRAME_MODES.times) {
    return { times: request.times, limited: false };
  }
  const { start, end } = frameRange(request, duration);
  if (request.mode === FRAME_MODES.count) {
    const count = Math.max(1, Math.round(atLeastZero(request.count)));
    // from the first frame to the last, both included
    return {
      times: Array.from({ length: count }, (_, index) =>
        count === 1 ? start : start + ((end - start) * index) / (count - 1),
      ),
      limited: false,
    };
  }
  const interval = Math.max(MIN_INTERVAL, atLeastZero(request.interval));
  // a hair less, so that 10 s in steps of 0.1 isn't 101 through rounding
  const wanted = Math.max(1, Math.ceil((end - start) / interval - 1e-6));
  const count =
    request.maxFrames > 0 ? Math.min(wanted, request.maxFrames) : wanted;
  return {
    // multiplied, not added up, so the times don't drift
    times: Array.from(
      { length: count },
      (_, index) => start + index * interval,
    ),
    limited: count < wanted,
  };
};

const CODEC_NAMES: Record<string, string> = {
  avc: 'H.264',
  hevc: 'H.265 (HEVC)',
  vp8: 'VP8',
  vp9: 'VP9',
  av1: 'AV1',
  prores: 'ProRes',
};

/** "hevc" → "H.265 (HEVC)"; an unknown codec is shown as it is. */
export const codecName = (codec: string | null | undefined): string | null =>
  codec ? (CODEC_NAMES[codec] ?? codec) : null;
