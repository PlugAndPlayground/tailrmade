import {
  CAMERA_RESOLUTIONS,
  DEFAULT_DEVICE_LABEL,
  buildAudioConstraints,
  buildVideoConstraints,
  classifyAudioSource,
  computeRms,
  describeMediaError,
  downmixToMono,
  findDeviceId,
  formatDuration,
  getDeviceOptions,
  pickRecorderMimeType,
  resampleLinear,
  rmsToLevel,
} from '../../../src/utils/mediaInput';
import { MediaInputController } from '../../../src/nodes/media/mediaInputController';
import {
  CONSEQUENCE,
  CameraRisk,
  ExternalAudioRisk,
  MicrophoneRisk,
  collectAppRisks,
  requiresAppRiskReview,
} from '../../../src/classes/NodeRisk';

const devices = [
  { deviceId: 'default', label: 'Default - FaceTime HD Camera' },
  { deviceId: 'a', label: 'FaceTime HD Camera' },
  { deviceId: 'b', label: 'USB Camera' },
];

describe('device options', () => {
  it('lists Default first and skips the browser default duplicate', () => {
    expect(getDeviceOptions(devices, 'camera')).toEqual([
      DEFAULT_DEVICE_LABEL,
      'FaceTime HD Camera',
      'USB Camera',
    ]);
  });

  it('names devices whose labels are hidden before access is granted', () => {
    const hidden = [
      { deviceId: 'x', label: '' },
      { deviceId: 'y', label: '' },
    ];
    expect(getDeviceOptions(hidden, 'microphone')).toEqual([
      DEFAULT_DEVICE_LABEL,
      'Microphone 1',
      'Microphone 2',
    ]);
  });

  it('finds a device by its saved label, falling back to the browser choice', () => {
    expect(findDeviceId(devices, 'USB Camera', 'camera')).toBe('b');
    expect(findDeviceId(devices, DEFAULT_DEVICE_LABEL, 'camera')).toBe(
      undefined,
    );
    expect(findDeviceId(devices, 'Unplugged Camera', 'camera')).toBe(undefined);
    expect(findDeviceId(devices, undefined, 'camera')).toBe(undefined);
  });
});

describe('constraints', () => {
  it('asks for the resolution as ideal and pins a chosen device', () => {
    expect(buildVideoConstraints('b', CAMERA_RESOLUTIONS[2].text)).toEqual({
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      deviceId: { exact: 'b' },
    });
  });

  it('defaults to HD for an unknown resolution and leaves the device open', () => {
    expect(buildVideoConstraints(undefined, 'nonsense')).toEqual({
      width: { ideal: 1280 },
      height: { ideal: 720 },
    });
    expect(buildAudioConstraints(undefined)).not.toHaveProperty('deviceId');
  });
});

describe('describeMediaError', () => {
  it.each([
    ['NotAllowedError', 'blocked'],
    ['NotFoundError', 'No camera was found'],
    ['NotReadableError', 'in use by another app'],
  ])('explains %s', (name, expected) => {
    expect(describeMediaError({ name }, 'camera')).toContain(expected);
  });

  it('keeps the message of an unknown error', () => {
    expect(describeMediaError(new Error('boom'), 'microphone')).toBe(
      'The microphone could not be started. boom',
    );
  });
});

describe('pickRecorderMimeType', () => {
  it('prefers webm/opus', () => {
    expect(pickRecorderMimeType(() => true)).toBe('audio/webm;codecs=opus');
  });

  it('falls back to mp4 for Safari', () => {
    expect(pickRecorderMimeType((type) => type === 'audio/mp4')).toBe(
      'audio/mp4',
    );
  });

  it('leaves the choice to the browser when nothing matches or it throws', () => {
    expect(pickRecorderMimeType(() => false)).toBeUndefined();
    expect(
      pickRecorderMimeType(() => {
        throw new Error('unsupported');
      }),
    ).toBeUndefined();
  });
});

describe('audio maths', () => {
  it('measures RMS', () => {
    expect(computeRms([])).toBe(0);
    expect(computeRms([0.5, -0.5, 0.5, -0.5])).toBeCloseTo(0.5);
  });

  it('maps loudness onto a decibel meter', () => {
    expect(rmsToLevel(0)).toBe(0);
    expect(rmsToLevel(0.001)).toBeCloseTo(0); // -60 dBFS
    expect(rmsToLevel(0.0316)).toBeCloseTo(0.5, 2); // -30 dBFS
    expect(rmsToLevel(1)).toBe(1);
    expect(rmsToLevel(4)).toBe(1);
  });

  it('downmixes channels by averaging', () => {
    const left = Float32Array.from([1, 0, 0.5]);
    const right = Float32Array.from([0, 1, 0.5]);
    expect(Array.from(downmixToMono([left, right]))).toEqual([0.5, 0.5, 0.5]);
    expect(downmixToMono([left])).toBe(left);
    expect(downmixToMono([])).toHaveLength(0);
  });

  it('resamples to the target rate', () => {
    const second = new Float32Array(48000).fill(0.25);
    const resampled = resampleLinear(second, 48000, 16000);
    expect(resampled).toHaveLength(16000);
    expect(resampled[8000]).toBeCloseTo(0.25);
    expect(resampleLinear(second, 16000, 16000)).toBe(second);
  });

  it('interpolates between samples', () => {
    const ramp = Float32Array.from([0, 1]);
    expect(Array.from(resampleLinear(ramp, 1, 2))).toEqual([0, 0.5, 1, 1]);
  });

  it('formats durations as minutes and seconds', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65.7)).toBe('1:05');
  });
});

// a stream whose tracks remember being stopped and can be ended from outside
const fakeStream = (label = 'track') => {
  const track = Object.assign(new EventTarget(), {
    label,
    stopped: false,
    stop() {
      this.stopped = true;
    },
  });
  return {
    track,
    stream: {
      getTracks: () => [track],
      getVideoTracks: () => [track],
      getAudioTracks: () => [track],
    } as unknown as MediaStream,
  };
};

const fakeMediaDevices = () => {
  const pending: Array<{
    constraints: MediaStreamConstraints;
    resolve: (stream: MediaStream) => void;
    reject: (error: unknown) => void;
  }> = [];
  const events = new EventTarget();
  const mediaDevices = {
    getUserMedia: jest.fn(
      (constraints: MediaStreamConstraints) =>
        new Promise<MediaStream>((resolve, reject) =>
          pending.push({ constraints, resolve, reject }),
        ),
    ),
    enumerateDevices: jest.fn(async () =>
      devices.map((device) => ({
        ...device,
        kind: 'videoinput',
        groupId: '',
        toJSON: () => ({}),
      })),
    ),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  return { mediaDevices, pending, events };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const makeController = () => {
  const fake = fakeMediaDevices();
  const controller = new MediaInputController(
    'camera',
    (deviceId, resolution) => ({
      video: buildVideoConstraints(deviceId, resolution),
    }),
    () => fake.mediaDevices as unknown as MediaDevices,
  );
  return { controller, ...fake };
};

describe('MediaInputController', () => {
  it('starts without blocking and goes live once access is granted', async () => {
    const { controller, pending } = makeController();
    const changes: string[] = [];
    controller.subscribe(() => changes.push(controller.status));

    controller.apply(true, DEFAULT_DEVICE_LABEL, CAMERA_RESOLUTIONS[1].text);
    expect(controller.status).toBe('starting');
    await flush();

    const { stream } = fakeStream();
    pending[0].resolve(stream);
    await flush();

    expect(controller.status).toBe('live');
    expect(controller.stream).toBe(stream);
    expect(changes).toEqual(['starting', 'live']);
    expect(controller.getDeviceOptions().map((option) => option.text)).toEqual([
      DEFAULT_DEVICE_LABEL,
      'FaceTime HD Camera',
      'USB Camera',
    ]);
  });

  it('does not restart for unchanged settings', async () => {
    const { controller, mediaDevices } = makeController();
    controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    await flush();
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('opens the saved device by label', async () => {
    const { controller, pending } = makeController();
    controller.apply(true, 'USB Camera', 'HD');
    await flush();
    expect(pending[0].constraints.video).toMatchObject({
      deviceId: { exact: 'b' },
    });
  });

  it('restarts on new settings and stops a stream that arrives too late', async () => {
    const { controller, pending } = makeController();
    controller.apply(true, DEFAULT_DEVICE_LABEL, CAMERA_RESOLUTIONS[0].text);
    await flush();
    controller.apply(true, DEFAULT_DEVICE_LABEL, CAMERA_RESOLUTIONS[2].text);
    await flush();
    expect(pending).toHaveLength(2);

    const late = fakeStream();
    const current = fakeStream();
    pending[1].resolve(current.stream);
    pending[0].resolve(late.stream);
    await flush();

    expect(controller.stream).toBe(current.stream);
    expect(late.track.stopped).toBe(true);
    expect(current.track.stopped).toBe(false);
  });

  it('stops the tracks when turned off', async () => {
    const { controller, pending } = makeController();
    controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    await flush();
    const { stream, track } = fakeStream();
    pending[0].resolve(stream);
    await flush();

    controller.apply(false, DEFAULT_DEVICE_LABEL, 'HD');
    expect(controller.status).toBe('off');
    expect(controller.stream).toBeUndefined();
    expect(track.stopped).toBe(true);
  });

  it('reports a denied permission once and retries only after a change', async () => {
    const { controller, pending, mediaDevices } = makeController();
    controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    await flush();
    pending[0].reject({ name: 'NotAllowedError' });
    await flush();

    expect(controller.status).toBe('error');
    expect(controller.error).toContain('blocked');

    controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    await flush();
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);

    // turning it off and on again asks once more
    controller.apply(false, DEFAULT_DEVICE_LABEL, 'HD');
    controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    await flush();
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('turns an unplugged device into an error that a restart clears', async () => {
    const { controller, pending, mediaDevices } = makeController();
    controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    await flush();
    const { stream, track } = fakeStream();
    pending[0].resolve(stream);
    await flush();

    track.dispatchEvent(new Event('ended'));
    expect(controller.status).toBe('error');
    expect(controller.error).toContain('stopped');

    controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    await flush();
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('resolves whenLive once the stream is up and rejects on failure', async () => {
    const live = makeController();
    live.controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    const waiting = live.controller.whenLive();
    await flush();
    const { stream } = fakeStream();
    live.pending[0].resolve(stream);
    await expect(waiting).resolves.toBe(stream);

    const denied = makeController();
    denied.controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    const failing = denied.controller.whenLive();
    await flush();
    denied.pending[0].reject({ name: 'NotFoundError' });
    await expect(failing).rejects.toThrow('No camera was found');
  });

  it('explains a browser without media devices', async () => {
    const controller = new MediaInputController(
      'microphone',
      () => ({ audio: true }),
      () => undefined,
    );
    controller.apply(true, DEFAULT_DEVICE_LABEL);
    await flush();
    expect(controller.status).toBe('error');
    expect(controller.error).toContain('secure (https)');
  });

  it('refreshes devices when one is plugged in and stops listening on dispose', async () => {
    const { controller, pending, events, mediaDevices } = makeController();
    controller.apply(true, DEFAULT_DEVICE_LABEL, 'HD');
    await flush();
    pending[0].resolve(fakeStream().stream);
    await flush();
    const callsBefore = mediaDevices.enumerateDevices.mock.calls.length;

    events.dispatchEvent(new Event('devicechange'));
    await flush();
    expect(mediaDevices.enumerateDevices.mock.calls.length).toBe(
      callsBefore + 1,
    );

    controller.dispose();
    events.dispatchEvent(new Event('devicechange'));
    await flush();
    expect(mediaDevices.enumerateDevices.mock.calls.length).toBe(
      callsBefore + 1,
    );
  });
});

describe('camera and microphone risks', () => {
  it('need review, since the browser grants them to every app', () => {
    const risks = collectAppRisks([
      { id: 'cam', nodeName: 'Webcam', getRisks: () => [new CameraRisk()] },
      {
        id: 'mic',
        nodeName: 'Microphone',
        getRisks: () => [new MicrophoneRisk()],
      },
      {
        id: 'mic2',
        nodeName: 'Microphone',
        getRisks: () => [new MicrophoneRisk()],
      },
    ]);
    expect(risks.map(({ risk }) => risk.kind)).toEqual([
      'camera',
      'microphone',
    ]);
    expect(risks[1].nodes).toHaveLength(2);
    expect(risks[0].risk.consequences).toEqual([CONSEQUENCE.recordsYou]);
    expect(requiresAppRiskReview(risks)).toBe(true);
  });

  it('lists an audio address from another site without blocking the app', () => {
    const risk = new ExternalAudioRisk(
      'https://sounds.example.com/a.mp3?token=secret',
    );
    expect(risk.target).toBe('https://sounds.example.com/a.mp3?token=…');
    expect(risk.severity).toBe('info');
    expect(requiresAppRiskReview([{ risk, nodes: [] }])).toBe(false);
  });
});

describe('classifyAudioSource', () => {
  const base = 'https://app.tailrmade.com/editor';

  it('plays recordings and object urls as they are', () => {
    expect(classifyAudioSource('data:audio/webm;base64,AAAA', base)).toEqual({
      kind: 'url',
      url: 'data:audio/webm;base64,AAAA',
    });
    expect(classifyAudioSource('blob:https://x/1', base).kind).toBe('url');
  });

  it('tells same-site files from other sites', () => {
    expect(
      classifyAudioSource('https://app.tailrmade.com/sounds/a.mp3', base),
    ).toEqual({ kind: 'url', url: 'https://app.tailrmade.com/sounds/a.mp3' });
    expect(classifyAudioSource('https://cdn.example.com/a.mp3', base)).toEqual({
      kind: 'remote',
      url: 'https://cdn.example.com/a.mp3',
    });
  });

  it('treats anything else as a stored file and nothing as nothing', () => {
    expect(classifyAudioSource('song.mp3-12345', base)).toEqual({
      kind: 'resource',
      id: 'song.mp3-12345',
    });
    expect(classifyAudioSource('   ', base)).toEqual({ kind: 'none' });
    expect(classifyAudioSource(undefined, base)).toEqual({ kind: 'none' });
    expect(classifyAudioSource(42, base)).toEqual({ kind: 'none' });
  });

  it('formats an unknown duration as zero', () => {
    expect(formatDuration(Infinity)).toBe('0:00');
    expect(formatDuration(NaN)).toBe('0:00');
  });
});
