import {
  MediaRecording,
  RecordingResult,
} from '../../../src/nodes/media/mediaRecording';
import {
  baseMimeType,
  clampSampleRate,
  classifyAudioSource,
  downmixToMono,
  formatDuration,
  formatFallbackMessage,
  pickRecordingFormat,
  recordingFileName,
  resourceTitle,
  waveformOf,
} from '../../../src/nodes/media/recordingHelpers';
import { patchWebmHeader } from '../../../src/nodes/media/webmDuration';
import { ExternalAudioRisk } from '../../../src/classes/NodeRisk';

describe('recording format', () => {
  const chrome = (type: string) => /webm|mp4/.test(type);

  it('records MP4 with codecs other apps can open', () => {
    expect(pickRecordingFormat(true, false, chrome)).toBe(
      'video/mp4;codecs=avc1,mp4a.40.2',
    );
    expect(pickRecordingFormat(false, false, chrome)).toBe(
      'audio/mp4;codecs=mp4a.40.2',
    );
    const plainOnly = (type: string) => !type.includes('codecs');
    // Safari's plain MP4 holds them too, elsewhere it may be VP9 and Opus
    expect(pickRecordingFormat(true, true, plainOnly)).toBe('video/mp4');
    expect(pickRecordingFormat(true, false, plainOnly)).toBe('video/webm');
  });

  it('falls back to the other container, then to the browser', () => {
    expect(
      pickRecordingFormat(true, false, (type) => type.endsWith('mp4')),
    ).toBe('video/mp4');
    expect(pickRecordingFormat(true, false, () => false)).toBeUndefined();
    expect(
      pickRecordingFormat(true, false, () => {
        throw new Error('no');
      }),
    ).toBeUndefined();
  });

  it('records the wanted format, with codecs other apps can open for MP4', () => {
    expect(pickRecordingFormat(true, false, chrome, 'MP4')).toBe(
      'video/mp4;codecs=avc1,mp4a.40.2',
    );
    expect(pickRecordingFormat(false, false, chrome, 'MP4')).toBe(
      'audio/mp4;codecs=mp4a.40.2',
    );
    expect(pickRecordingFormat(true, true, chrome, 'WebM')).toBe('video/webm');
    const plainOnly = (type: string) => !type.includes('codecs');
    expect(pickRecordingFormat(true, false, plainOnly, 'MP4')).toBe(
      'video/mp4',
    );
  });

  it('uses the other format when the wanted one is missing, and says so', () => {
    const webmOnly = (type: string) => type.endsWith('webm');
    expect(pickRecordingFormat(true, false, webmOnly, 'MP4')).toBe(
      'video/webm',
    );
    expect(formatFallbackMessage('MP4', 'video/webm')).toBe(
      "This browser can't record MP4, so it records WebM instead.",
    );
    expect(
      formatFallbackMessage('MP4', 'video/mp4;codecs=avc1'),
    ).toBeUndefined();
    expect(formatFallbackMessage('Automatic', 'video/webm')).toBeUndefined();
  });

  it('drops the codecs', () => {
    expect(baseMimeType('video/webm;codecs=vp8,opus')).toBe('video/webm');
  });

  it('names files after the name and time, with a fitting extension', () => {
    const date = new Date(2026, 11, 5, 9, 3, 7);
    expect(recordingFileName('Memo', 'audio/mp4', date)).toBe(
      'Memo 2026-12-05 09.03.07.m4a',
    );
    expect(recordingFileName(' ', 'video/webm', date)).toBe(
      'Recording 2026-12-05 09.03.07.webm',
    );
    expect(recordingFileName('a/b:c', 'video/mp4', date)).toBe(
      'a-b-c 2026-12-05 09.03.07.mp4',
    );
  });
});

describe('audio helpers', () => {
  it('averages channels into one', () => {
    const mono = downmixToMono([
      new Float32Array([1, 0, -1]),
      new Float32Array([0, 0.5, -1]),
    ]);
    expect(Array.from(mono)).toEqual([0.5, 0.25, -1]);
    expect(downmixToMono([])).toHaveLength(0);
  });

  it('keeps the loudest point of each part, whatever the channel', () => {
    const left = new Float32Array(640);
    const right = new Float32Array(640);
    left[5] = -0.5;
    left[6] = 0.2;
    right[639] = 1.2;
    const bars = waveformOf([left, right]);
    expect(bars).toHaveLength(64);
    expect(bars[0]).toBe(0.5);
    expect(bars[1]).toBe(0);
    expect(bars[63]).toBe(1);
    // shorter than the number of parts, and nothing at all
    expect(Math.max(...waveformOf([new Float32Array([0.5])]))).toBe(0.5);
    expect(waveformOf([])).toEqual([]);
  });

  it('keeps the sample rate to what browsers accept', () => {
    expect(clampSampleRate(44100)).toBe(44100);
    expect(clampSampleRate(1)).toBe(8000);
    expect(clampSampleRate(1e6)).toBe(96000);
    expect(clampSampleRate('')).toBe(16000);
    expect(clampSampleRate(undefined)).toBe(16000);
  });

  it('formats durations', () => {
    expect(formatDuration(65.9)).toBe('1:05');
    expect(formatDuration(Infinity)).toBe('0:00');
  });

  it('reads a file name from a resource id and takes anything else as it is', () => {
    expect(resourceTitle('clip 2026-12-05.webm-1234')).toBe(
      'clip 2026-12-05.webm',
    );
    expect(resourceTitle('hello')).toBe('hello');
  });
});

describe('classifyAudioSource', () => {
  const sameOrigin = (url: string) => url.startsWith('https://tailrmade.test/');
  const kindOf = (value: unknown) =>
    classifyAudioSource(value, sameOrigin).kind;

  it('tells stored files, playable urls and other sites apart', () => {
    expect(kindOf('')).toBe('none');
    expect(kindOf(undefined)).toBe('none');
    expect(kindOf('memo.webm-12')).toBe('resource');
    expect(kindOf('data:audio/wav;base64,AAAA')).toBe('url');
    expect(kindOf('https://tailrmade.test/a.mp3')).toBe('url');
    expect(kindOf('https://example.com/a.mp3')).toBe('remote');
    expect(kindOf('//example.com/a.mp3')).toBe('remote');
  });

  it('names the other site in the app review', () => {
    const risk = new ExternalAudioRisk('https://example.com/a.mp3');
    expect(risk.kind).toBe('external-audio');
    expect(risk.target).toContain('example.com');
  });
});

// --- WebM header ---------------------------------------------------------------

const UNKNOWN_SIZE = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const EBML = [0x1a, 0x45, 0xdf, 0xa3, 0x80];
const SEGMENT = [0x18, 0x53, 0x80, 0x67];
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75, ...UNKNOWN_SIZE, 1, 2, 3];
const TIMECODE_SCALE = [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]; // 1 ms
const info = (...children: number[]) => [
  0x15,
  0x49,
  0xa9,
  0x66,
  0x80 | children.length,
  ...children,
];

const findDuration = (bytes: Uint8Array): number => {
  const at = bytes.findIndex(
    (byte, i) =>
      byte === 0x44 && bytes[i + 1] === 0x89 && bytes[i + 2] === 0x88,
  );
  return new DataView(bytes.buffer, bytes.byteOffset + at + 3).getFloat64(0);
};

describe('patchWebmHeader', () => {
  it('adds the duration to a live recording and keeps the rest', () => {
    const head = new Uint8Array([
      ...EBML,
      ...SEGMENT,
      ...UNKNOWN_SIZE,
      ...info(...TIMECODE_SCALE),
      ...CLUSTER,
    ]);
    const patched = patchWebmHeader(head, 2500)!;
    expect(findDuration(patched)).toBe(2500);
    // Info: 7 more bytes for its size, 11 for the duration
    expect(patched.length).toBe(head.length + 18);
    expect(Array.from(patched.slice(-CLUSTER.length))).toEqual(CLUSTER);
    // Info's size covers exactly what is in it, and doing it twice is a no-op
    expect(patchWebmHeader(patched, 9999)).toBeUndefined();
  });

  it('fills in a duration of zero in place, in the ticks of the file', () => {
    const tenMicroseconds = [0x2a, 0xd7, 0xb1, 0x82, 0x27, 0x10];
    const zero = [0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0];
    const head = new Uint8Array([
      ...EBML,
      ...SEGMENT,
      ...UNKNOWN_SIZE,
      ...info(...tenMicroseconds, ...zero),
      ...CLUSTER,
    ]);
    const patched = patchWebmHeader(head, 1000)!;
    expect(patched.length).toBe(head.length);
    expect(findDuration(patched)).toBe(100_000);
  });

  it('grows a Segment of known size and blanks positions that moved', () => {
    const seekHead = [0x11, 0x4d, 0x9b, 0x74, 0x86, 1, 2, 3, 4, 5, 6];
    const body = [...seekHead, ...info(...TIMECODE_SCALE)];
    const head = new Uint8Array([
      ...EBML,
      ...SEGMENT,
      0x80 | body.length,
      ...body,
    ]);
    const patched = patchWebmHeader(head, 1000)!;
    const sizeAt = EBML.length + SEGMENT.length;
    expect(patched[sizeAt]).toBe(0x01);
    expect(patched[sizeAt + 7]).toBe(body.length + 18);
    expect(patched[sizeAt + 8]).toBe(0xec);
    expect(patched[sizeAt + 8 + 8]).toBe(seekHead.length - 9);
  });

  it('leaves anything that is not WebM alone', () => {
    expect(patchWebmHeader(new Uint8Array(0), 1000)).toBeUndefined();
    expect(patchWebmHeader(new Uint8Array(64), 1000)).toBeUndefined();
    expect(
      patchWebmHeader(new TextEncoder().encode('....ftypisom'), 1000),
    ).toBeUndefined();
    expect(
      patchWebmHeader(new Uint8Array([...EBML, ...SEGMENT]), 1000),
    ).toBeUndefined();
  });
});

// --- MediaRecording ------------------------------------------------------------

class FakeRecorder extends EventTarget {
  static last: FakeRecorder;
  state = 'inactive';
  mimeType: string;
  data = 'sound';
  constructor(
    readonly stream: unknown,
    options?: { mimeType: string },
  ) {
    super();
    this.mimeType = options?.mimeType ?? '';
    FakeRecorder.last = this;
  }
  start = () => {
    this.state = 'recording';
    this.dispatchEvent(new Event('start'));
  };
  stop = jest.fn(() => this.end());
  end() {
    if (this.state === 'inactive') throw new Error('InvalidStateError');
    this.state = 'inactive';
    if (this.data) {
      this.dispatchEvent(
        Object.assign(new Event('dataavailable'), {
          data: new Blob([this.data]),
        }),
      );
    }
    this.dispatchEvent(new Event('stop'));
  }
}

const track = () =>
  ({ readyState: 'live' }) as unknown as MediaStreamTrack & {
    readyState: string;
  };

describe('MediaRecording', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    (globalThis as any).MediaRecorder = FakeRecorder;
    (globalThis as any).MediaStream = class {
      constructor(readonly tracks: unknown[]) {}
    };
  });
  afterEach(() => {
    jest.useRealTimers();
    delete (globalThis as any).MediaRecorder;
    delete (globalThis as any).MediaStream;
  });

  const start = (tracks = [track()], maxDurationMs = 0, onTick = jest.fn()) =>
    new MediaRecording({
      tracks,
      mimeType: 'audio/mp4;codecs=mp4a',
      maxDurationMs,
      onTick,
    });

  it('gives the blob, its format and its length once stopped', async () => {
    const onTick = jest.fn();
    const recording = start([track()], 0, onTick);
    jest.advanceTimersByTime(1500);
    expect(onTick).toHaveBeenCalled();
    recording.stop();
    recording.stop();
    const result: RecordingResult = await recording.finished;
    expect(result.format).toBe('audio/mp4');
    expect(result.blob.type).toBe('audio/mp4');
    expect(result.blob.size).toBe(5);
    expect(result.durationMs).toBe(1500);
    expect(FakeRecorder.last.stop).toHaveBeenCalledTimes(1);
  });

  it('stops at the maximum duration', async () => {
    const recording = start([track()], 2000);
    jest.advanceTimersByTime(5000);
    expect((await recording.finished).durationMs).toBe(2000);
  });

  it('stops when one of its sources goes off, keeping the take', async () => {
    const camera = track();
    const recording = start([camera, track()]);
    jest.advanceTimersByTime(1000);
    camera.readyState = 'ended';
    jest.advanceTimersByTime(200);
    expect((await recording.finished).blob.size).toBe(5);
  });

  it('finishes when the recorder stops by itself', async () => {
    const recording = start();
    jest.advanceTimersByTime(1000);
    FakeRecorder.last.end();
    expect((await recording.finished).durationMs).toBe(1000);
    expect(FakeRecorder.last.stop).not.toHaveBeenCalled();
  });

  it('keeps what it had on an encoder error, and fails with nothing', async () => {
    const recording = start();
    FakeRecorder.last.dispatchEvent(new Event('error'));
    expect((await recording.finished).blob.size).toBe(5);

    const empty = start();
    FakeRecorder.last.data = '';
    empty.stop();
    await expect(empty.finished).rejects.toThrow('Nothing was recorded');
  });
});
