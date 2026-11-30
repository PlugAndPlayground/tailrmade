/**
 * Browser-free helpers behind the Webcam and Microphone nodes, kept apart so
 * they can be tested without a camera, a microphone or an AudioContext.
 */

export type MediaDeviceKind = 'camera' | 'microphone';

/** The option that leaves the choice to the browser. */
export const DEFAULT_DEVICE_LABEL = 'Default';

/** What speech-to-text models such as Whisper expect. */
export const SPEECH_SAMPLE_RATE = 16000;

export const CAMERA_RESOLUTIONS = [
  { text: 'Low (640×480)', width: 640, height: 480 },
  { text: 'HD (1280×720)', width: 1280, height: 720 },
  { text: 'Full HD (1920×1080)', width: 1920, height: 1080 },
] as const;

export type CameraResolution = (typeof CAMERA_RESOLUTIONS)[number]['text'];

export interface DeviceInfo {
  deviceId: string;
  label: string;
}

/**
 * Labels are what a saved graph remembers: device ids are scoped to one
 * origin and one browser profile, while a label means the same camera on
 * another machine. Until access is granted the browser hides labels, so
 * unnamed devices get a stable stand-in.
 */
export const getDeviceOptions = (
  devices: DeviceInfo[],
  kind: MediaDeviceKind,
): string[] => {
  const fallbackName = kind === 'camera' ? 'Camera' : 'Microphone';
  return [
    DEFAULT_DEVICE_LABEL,
    ...devices
      // the browser's own "default" entry duplicates a real device
      .filter((device) => device.deviceId !== 'default')
      .map((device, index) => device.label || `${fallbackName} ${index + 1}`),
  ];
};

/** undefined lets the browser pick, which is also the answer for a device that is gone. */
export const findDeviceId = (
  devices: DeviceInfo[],
  label: string | undefined,
  kind: MediaDeviceKind,
): string | undefined => {
  if (!label || label === DEFAULT_DEVICE_LABEL) return undefined;
  const options = getDeviceOptions(devices, kind).slice(1);
  const index = options.indexOf(label);
  if (index === -1) return undefined;
  return devices.filter((device) => device.deviceId !== 'default')[index]
    .deviceId;
};

export const buildVideoConstraints = (
  deviceId: string | undefined,
  resolution: string,
): MediaTrackConstraints => {
  const size =
    CAMERA_RESOLUTIONS.find((option) => option.text === resolution) ??
    CAMERA_RESOLUTIONS[1];
  return {
    // ideal, not exact: a camera without the size still delivers its closest
    width: { ideal: size.width },
    height: { ideal: size.height },
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  };
};

export const buildAudioConstraints = (
  deviceId: string | undefined,
): MediaTrackConstraints => ({
  echoCancellation: true,
  noiseSuppression: true,
  ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
});

/** Explains getUserMedia failures in words a person can act on. */
export const describeMediaError = (
  error: unknown,
  kind: MediaDeviceKind,
): string => {
  const device = kind === 'camera' ? 'camera' : 'microphone';
  const name = (error as { name?: string })?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return `Access to the ${device} was blocked. Allow it in your browser's site settings, then turn the node off and on again.`;
    case 'NotFoundError':
    case 'OverconstrainedError':
      return `No ${device} was found. Connect one, or pick another in the node's settings.`;
    case 'NotReadableError':
    case 'AbortError':
      return `The ${device} is in use by another app or could not be started.`;
    default:
      return `The ${device} could not be started. ${
        (error as Error)?.message ?? String(error)
      }`.trim();
  }
};

/**
 * Chrome and Firefox record webm/opus, Safari only mp4/aac. Returns undefined
 * when nothing listed is supported, so MediaRecorder picks its own default.
 */
export const pickRecorderMimeType = (
  isTypeSupported: (mimeType: string) => boolean,
): string | undefined =>
  [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ].find((mimeType) => {
    try {
      return isTypeSupported(mimeType);
    } catch {
      return false;
    }
  });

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

export const downmixToMono = (channels: Float32Array[]): Float32Array => {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const length = Math.min(...channels.map((channel) => channel.length));
  const mono = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    mono[i] = sum / channels.length;
  }
  return mono;
};

/**
 * Linear interpolation. Only a fallback for browsers that decode at their own
 * rate: speech survives it, music would want a proper low-pass first.
 */
export const resampleLinear = (
  samples: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array => {
  if (fromRate === toRate || samples.length === 0) return samples;
  const length = Math.max(1, Math.round((samples.length * toRate) / fromRate));
  const result = new Float32Array(length);
  const step = fromRate / toRate;
  for (let i = 0; i < length; i += 1) {
    const position = i * step;
    const index = Math.floor(position);
    const next = Math.min(index + 1, samples.length - 1);
    const fraction = position - index;
    result[i] =
      samples[Math.min(index, samples.length - 1)] * (1 - fraction) +
      samples[next] * fraction;
  }
  return result;
};

export const formatDuration = (seconds: number): string => {
  if (!Number.isFinite(seconds)) return '0:00';
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

export const AUDIO_FILE_EXTENSIONS = [
  'aac',
  'flac',
  'm4a',
  'mp3',
  'oga',
  'opus',
  'wav',
];

export type AudioSource =
  | { kind: 'none' }
  // playable as it is: a recording, an object url, a same-site file
  | { kind: 'url'; url: string }
  // an http(s) address on another site
  | { kind: 'remote'; url: string }
  // a file stored in this browser, by its local resource id
  | { kind: 'resource'; id: string };

/** Tells apart the kinds of value an Audio player can be given. */
export const classifyAudioSource = (
  value: unknown,
  baseURL?: string,
): AudioSource => {
  if (typeof value !== 'string' || !value.trim()) return { kind: 'none' };
  const source = value.trim();
  if (/^(data|blob):/i.test(source)) return { kind: 'url', url: source };
  if (/^https?:\/\//i.test(source)) {
    try {
      const sameSite =
        baseURL !== undefined &&
        new URL(source).origin === new URL(baseURL).origin;
      return sameSite
        ? { kind: 'url', url: source }
        : { kind: 'remote', url: source };
    } catch {
      return { kind: 'remote', url: source };
    }
  }
  return { kind: 'resource', id: source };
};
