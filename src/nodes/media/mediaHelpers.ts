/**
 * Browser-free helpers behind the Webcam and Microphone nodes, kept apart so
 * they can be tested without a camera, a microphone or an AudioContext.
 */

export type MediaKind = 'camera' | 'microphone';

/**
 * The parts of the Webcam and Microphone docs that say the same thing: how
 * the device starts, the Stream output and the status in Details.
 */
export const mediaDocs = (
  kind: MediaKind,
  streamIs: string,
  afterOff = '',
): { intro: string; stream: string; status: string } => ({
  intro: `Switch **Active** on, or click **Turn on ${kind}** on the node, to start the ${kind}. The browser asks for permission the first time; nothing is asked while Active is off${afterOff}.`,
  stream: `- **Stream** is ${streamIs}, for **Record** and Video player. Wired into a node that needs a file, it gets a Record node in between. It isn't saved with the app.`,
  status:
    'It also has a status (off, asking, on, denied, unsupported or error) and a message to show, so an app can offer a fallback.',
});

export type MediaStatus =
  'off' | 'asking' | 'on' | 'denied' | 'unsupported' | 'error';

/** Every media node uses the same words for not working. */
export const isProblem = (status: string): boolean =>
  status === 'denied' || status === 'unsupported' || status === 'error';

/**
 * What every media node's Details output starts with, followed by its own
 * facts: a one-word status for the app to act on, and the explanation a
 * person can read, or null.
 */
export const mediaDetails = <T extends object>(
  status: string,
  message: string | undefined,
  facts: T,
): { status: string; message: string | null } & T => ({
  status,
  message: message ?? null,
  ...facts,
});

/** What Audio player and Video player know about their playback. */
export interface PlayerState {
  playing: boolean;
  position: number;
  duration: number;
  loading: boolean;
  // autoplay rules hold sound back until the page is clicked once
  blocked: boolean;
  error?: string;
}

export type PlayerStatus =
  'idle' | 'loading' | 'playing' | 'paused' | 'blocked' | 'error';

export const playerStatus = (state: PlayerState): PlayerStatus => {
  if (state.error) return 'error';
  if (state.blocked) return 'blocked';
  if (state.loading) return 'loading';
  if (state.playing) return 'playing';
  return state.position > 0 && state.position < state.duration
    ? 'paused'
    : 'idle';
};

export const playerMessage = (state: PlayerState): string | undefined =>
  state.error ?? (state.blocked ? 'Click anywhere to allow sound.' : undefined);

/** The option that leaves the choice to the browser. */
export const DEFAULT_DEVICE_LABEL = 'Default';
/** Phones: pick the camera by the way it faces instead of by name. */
export const FRONT_CAMERA_LABEL = 'Front';
export const BACK_CAMERA_LABEL = 'Back';

export const CAMERA_RESOLUTIONS = [
  { text: '480p', width: 640, height: 480 },
  { text: '720p', width: 1280, height: 720 },
  { text: '1080p', width: 1920, height: 1080 },
] as const;

export const DEFAULT_CAMERA_RESOLUTION = CAMERA_RESOLUTIONS[1].text;

export interface DeviceInfo {
  deviceId: string;
  label: string;
}

const fallbackName = (kind: MediaKind): string =>
  kind === 'camera' ? 'Camera' : 'Microphone';

// the browser's own "default" and "communications" entries repeat a real device
const realDevices = (devices: DeviceInfo[]): DeviceInfo[] =>
  devices.filter(
    (device) =>
      device.deviceId !== 'default' && device.deviceId !== 'communications',
  );

/**
 * Labels are what a saved graph remembers: device ids are scoped to one
 * origin and one browser profile, while a label means the same camera on
 * another machine. Until access is granted the browser hides labels, so
 * unnamed devices get a stable stand-in.
 */
export const getDeviceOptions = (
  devices: DeviceInfo[],
  kind: MediaKind,
): string[] => [
  DEFAULT_DEVICE_LABEL,
  ...(kind === 'camera' ? [FRONT_CAMERA_LABEL, BACK_CAMERA_LABEL] : []),
  ...realDevices(devices).map(
    (device, index) => device.label || `${fallbackName(kind)} ${index + 1}`,
  ),
];

/** undefined lets the browser pick, which is also the answer for a device that is gone. */
export const findDeviceId = (
  devices: DeviceInfo[],
  label: string | undefined,
  kind: MediaKind,
): string | undefined => {
  if (!label) return undefined;
  const real = realDevices(devices);
  const index = real.findIndex(
    (device, i) => (device.label || `${fallbackName(kind)} ${i + 1}`) === label,
  );
  return index === -1 ? undefined : real[index].deviceId;
};

export const buildVideoConstraints = (
  devices: DeviceInfo[],
  cameraLabel: string,
  resolution: string,
): MediaTrackConstraints => {
  const size =
    CAMERA_RESOLUTIONS.find((option) => option.text === resolution) ??
    CAMERA_RESOLUTIONS[1];
  const constraints: MediaTrackConstraints = {
    // ideal, not exact: a camera without the size still delivers its closest
    width: { ideal: size.width },
    height: { ideal: size.height },
  };
  if (cameraLabel === FRONT_CAMERA_LABEL) {
    constraints.facingMode = { ideal: 'user' };
  } else if (cameraLabel === BACK_CAMERA_LABEL) {
    constraints.facingMode = { ideal: 'environment' };
  } else {
    const deviceId = findDeviceId(devices, cameraLabel, 'camera');
    if (deviceId) constraints.deviceId = { exact: deviceId };
  }
  return constraints;
};

export const buildAudioConstraints = (
  devices: DeviceInfo[],
  microphoneLabel: string,
  echoCancellation: boolean,
  noiseSuppression: boolean,
): MediaTrackConstraints => {
  const deviceId = findDeviceId(devices, microphoneLabel, 'microphone');
  return {
    echoCancellation,
    noiseSuppression,
    // music wants the raw signal, speech the cleaned-up one
    autoGainControl: echoCancellation || noiseSuppression,
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  };
};

/** Explains getUserMedia failures in words a person can act on. */
export const describeMediaError = (
  error: unknown,
  kind: MediaKind,
): { status: MediaStatus; message: string } => {
  const name = (error as { name?: string })?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return {
        status: 'denied',
        message: `Access to the ${kind} was blocked. Allow it in your browser's site settings, then switch Active off and on again.`,
      };
    case 'NotFoundError':
    case 'OverconstrainedError':
      return {
        status: 'error',
        message: `No ${kind} was found. Connect one, or pick another in the node's settings.`,
      };
    case 'NotReadableError':
    case 'AbortError':
      return {
        status: 'error',
        message: `The ${kind} is in use by another app or could not be started.`,
      };
    default:
      return {
        status: 'error',
        message: `The ${kind} could not be started. ${
          (error as Error)?.message ?? String(error)
        }`.trim(),
      };
  }
};

export const unsupportedMessage = (kind: MediaKind): string =>
  `This browser can't use a ${kind} here. It needs a secure (https) page.`;

// --- audio level --------------------------------------------------------------

export const computeRms = (samples: ArrayLike<number>): number => {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
};

const LEVEL_FLOOR_DB = -60;

/**
 * Maps loudness onto 0–1 the way a meter reads, in decibels, so quiet speech
 * still moves it. -60 dBFS and below is 0, full scale is 1.
 */
export const rmsToLevel = (rms: number): number => {
  if (!(rms > 0)) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, 1 - db / LEVEL_FLOOR_DB));
};

export const LEVEL_ATTACK_MS = 10;
export const LEVEL_RELEASE_MS = 300;

/**
 * A meter's ballistics: rises almost at once, falls back over about
 * `releaseMs` (the time to cover ~63% of the way down).
 */
export const smoothLevel = (
  previous: number,
  target: number,
  elapsedMs: number,
  attackMs = LEVEL_ATTACK_MS,
  releaseMs = LEVEL_RELEASE_MS,
): number => {
  const timeConstant = target > previous ? attackMs : releaseMs;
  if (timeConstant <= 0 || elapsedMs <= 0) {
    return elapsedMs <= 0 ? previous : target;
  }
  const factor = 1 - Math.exp(-elapsedMs / timeConstant);
  return previous + (target - previous) * factor;
};

export const SPECTRUM_BINS = 64;

/**
 * Groups an AnalyserNode's byte spectrum (0–255 per FFT bin) into `bins`
 * values of 0–1, on a logarithmic frequency scale so the low end, where
 * most of speech and music lives, isn't squeezed into the first bar.
 */
export const groupSpectrum = (
  data: ArrayLike<number>,
  bins = SPECTRUM_BINS,
): number[] => {
  const result = new Array<number>(bins).fill(0);
  const size = data.length;
  if (size === 0 || bins <= 0) return result;
  let start = 0;
  for (let bin = 0; bin < bins; bin += 1) {
    // bin edges grow exponentially from 1 to size
    const end = Math.max(
      start + 1,
      Math.min(size, Math.round(Math.pow(size, (bin + 1) / bins))),
    );
    let sum = 0;
    for (let i = start; i < end && i < size; i += 1) sum += data[i];
    const count = Math.min(end, size) - start;
    result[bin] = count > 0 ? sum / count / 255 : 0;
    start = Math.min(end, size - 1);
  }
  return result;
};

/** Rounds so that values which only jitter in the noise don't re-run the graph. */
export const quantize = (value: number, steps = 1000): number =>
  Math.round(value * steps) / steps;
