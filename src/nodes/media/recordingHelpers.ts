/**
 * Browser-free helpers behind the Record, Audio samples and Audio player nodes,
 * kept apart so they can be tested without a MediaRecorder or an AudioContext.
 */

/** What speech-to-text models such as Whisper expect. */
export const SPEECH_SAMPLE_RATE = 16000;
// every browser's AudioContext takes this range
const MIN_SAMPLE_RATE = 8000;
const MAX_SAMPLE_RATE = 96000;

export const clampSampleRate = (rate: unknown): number => {
  const wanted = Math.round(Number(rate));
  if (!(wanted > 0)) return SPEECH_SAMPLE_RATE;
  return Math.min(MAX_SAMPLE_RATE, Math.max(MIN_SAMPLE_RATE, wanted));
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

export const WAVEFORM_BARS = 64;

/** The loudest point of each of 64 equal parts, 0 to 1, over all channels. */
export const waveformOf = (channels: Float32Array[]): number[] => {
  if (!channels.length) return [];
  const { length } = channels[0];
  return Array.from({ length: WAVEFORM_BARS }, (_, bar) => {
    const end = Math.floor(((bar + 1) * length) / WAVEFORM_BARS);
    let peak = 0;
    for (const channel of channels) {
      for (
        let i = Math.floor((bar * length) / WAVEFORM_BARS);
        i < end;
        i += 1
      ) {
        const size = Math.abs(channel[i]);
        if (size > peak) peak = size;
      }
    }
    // decoders overshoot a little
    return Math.min(1, peak);
  });
};

// --- recording format ----------------------------------------------------------

export const RECORDING_FORMATS = ['Automatic', 'MP4', 'WebM'] as const;
export type RecordingFormat = (typeof RECORDING_FORMATS)[number];

// Asked for plain MP4, Chrome may put VP9 and Opus inside, which not every app
// can open. H.264 and AAC play nearly everywhere.
const MP4_CODECS = {
  video: 'video/mp4;codecs=avc1,mp4a.40.2',
  audio: 'audio/mp4;codecs=mp4a.40.2',
};

/**
 * The first format the browser can record, the wanted one if possible.
 * Automatic is MP4 where it can hold H.264 and AAC, as in Chrome, or in Safari,
 * whose plain MP4 does; otherwise WebM, as in Firefox. undefined leaves the
 * choice to MediaRecorder.
 */
export const pickRecordingFormat = (
  hasVideo: boolean,
  isSafari: boolean,
  isTypeSupported: (mimeType: string) => boolean,
  wanted: RecordingFormat = 'Automatic',
): string | undefined => {
  const kind = hasVideo ? 'video' : 'audio';
  const mp4First = wanted === 'Automatic' ? isSafari : wanted === 'MP4';
  const mimeTypes = mp4First
    ? [`${kind}/mp4`, `${kind}/webm`]
    : [`${kind}/webm`, `${kind}/mp4`];
  if (wanted !== 'WebM') mimeTypes.unshift(MP4_CODECS[kind]);
  return mimeTypes.find((mimeType) => {
    try {
      return isTypeSupported(mimeType);
    } catch {
      return false;
    }
  });
};

/** Says so when a recording isn't in the wanted format. */
export const formatFallbackMessage = (
  wanted: RecordingFormat,
  mimeType: string | undefined,
): string | undefined => {
  if (wanted === 'Automatic' || !mimeType) return undefined;
  const container = baseMimeType(mimeType).split('/')[1];
  if (container === wanted.toLowerCase()) return undefined;
  const actual =
    RECORDING_FORMATS.find((format) => format.toLowerCase() === container) ??
    container;
  return `This browser can't record ${wanted}, so it records ${actual} instead.`;
};

/** "video/webm;codecs=vp8,opus" → "video/webm". */
export const baseMimeType = (mimeType: string): string =>
  mimeType.split(';')[0].trim().toLowerCase();

const EXTENSIONS: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'video/mp4': 'mp4',
  'video/x-matroska': 'mkv',
};

const twoDigits = (value: number): string => String(value).padStart(2, '0');

/** A file name that tells takes apart: "Recording 2026-12-25 14.03.22.webm". */
export const recordingFileName = (
  name: unknown,
  format: string,
  date: Date,
): string => {
  const safeName =
    String(name ?? '')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .trim() || 'Recording';
  const day = [
    date.getFullYear(),
    twoDigits(date.getMonth() + 1),
    twoDigits(date.getDate()),
  ].join('-');
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(twoDigits)
    .join('.');
  return `${safeName} ${day} ${time}.${EXTENSIONS[format] ?? 'webm'}`;
};

export const formatDuration = (seconds: number): string => {
  if (!Number.isFinite(seconds)) return '0:00';
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${twoDigits(whole % 60)}`;
};

// --- stored files and audio sources ----------------------------------------------

/** Resource IDs are "<file name>-<size>"; anything else is shown as it is. */
export const resourceTitle = (resourceId: string): string =>
  resourceId.match(/(.+)-\d+$/)?.[1] ?? resourceId;

export const AUDIO_FILE_EXTENSIONS = [
  'aac',
  'flac',
  'm4a',
  'mp3',
  'oga',
  'opus',
  'wav',
];

/** Files that open as video when dropped, but hold sound too. */
export const VIDEO_WITH_SOUND_EXTENSIONS = [
  'm4v',
  'mkv',
  'mov',
  'mp4',
  'ogg',
  'webm',
];

/** What Video player and Video frames offer in their file list. */
export const VIDEO_FILE_EXTENSIONS = [
  '3gp',
  'avi',
  'flv',
  'mov',
  'mkv',
  'm4v',
  'mp4',
  'ogg',
  'qt',
  'swf',
  'webm',
  'wmv',
];

export type AudioSource =
  | { kind: 'none' }
  // playable as it is: a data or object url, a file on Tailrmade's own site
  | { kind: 'url'; url: string }
  // an http(s) address on another site
  | { kind: 'remote'; url: string }
  // a file stored in this browser, by its local resource id
  | { kind: 'resource'; id: string };

/** Tells apart the kinds of value an Audio player can be given. */
export const classifyAudioSource = (
  value: unknown,
  isSameOrigin: (url: string) => boolean,
): AudioSource => {
  if (typeof value !== 'string' || !value.trim()) return { kind: 'none' };
  const source = value.trim();
  if (/^(data|blob):/i.test(source)) return { kind: 'url', url: source };
  if (/^(https?:)?\/\//i.test(source)) {
    return isSameOrigin(source)
      ? { kind: 'url', url: source }
      : { kind: 'remote', url: source };
  }
  return { kind: 'resource', id: source };
};
