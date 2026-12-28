import {
  MediaDeviceController,
  MediaDevicesLike,
  MediaInput,
} from '../../../src/nodes/media/mediaDevices';
import {
  BACK_CAMERA_LABEL,
  DEFAULT_DEVICE_LABEL,
  FRONT_CAMERA_LABEL,
  LEVEL_RELEASE_MS,
  buildAudioConstraints,
  buildVideoConstraints,
  computeRms,
  describeMediaError,
  findDeviceId,
  getDeviceOptions,
  groupSpectrum,
  rmsToLevel,
  smoothLevel,
} from '../../../src/nodes/media/mediaHelpers';
import { LivePush } from '../../../src/nodes/media/livePush';
import { AbstractType } from '../../../src/nodes/datatypes/abstractType';
import { MediaSourceType } from '../../../src/nodes/datatypes/mediaSourceType';
import { MediaStreamType } from '../../../src/nodes/datatypes/mediaStreamType';
import {
  CONSEQUENCE,
  CameraRisk,
  MicrophoneRisk,
} from '../../../src/classes/NodeRisk';

// a file input's widget loads the whole app
jest.mock('../../../src/widgets', () => ({ FileBrowserWidget: () => null }));

// --- fakes -------------------------------------------------------------------

class FakeTrack {
  stopped = false;
  stop = jest.fn(() => {
    this.stopped = true;
  });
  addEventListener = jest.fn();
}

class FakeMediaStream {
  active = true;
  tracks = [new FakeTrack()];
  getTracks = () => this.tracks;
}

beforeAll(() => {
  (globalThis as any).MediaStream = FakeMediaStream;
});

afterAll(() => {
  delete (globalThis as any).MediaStream;
});

interface Deferred {
  resolve: (stream: FakeMediaStream) => void;
  reject: (error: unknown) => void;
}

const fakeMediaDevices = () => {
  const pending: Deferred[] = [];
  const mediaDevices: MediaDevicesLike = {
    getUserMedia: jest.fn(
      () =>
        new Promise<MediaStream>((resolve, reject) => {
          pending.push({
            resolve: (stream) => resolve(stream as unknown as MediaStream),
            reject,
          });
        }),
    ),
    enumerateDevices: jest.fn(async () => [
      {
        deviceId: 'cam-a',
        kind: 'videoinput',
        label: 'FaceTime HD Camera',
      } as MediaDeviceInfo,
      {
        deviceId: 'mic-a',
        kind: 'audioinput',
        label: 'MacBook Microphone',
      } as MediaDeviceInfo,
    ]),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  };
  return { mediaDevices, pending };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// --- controller ----------------------------------------------------------------

describe('MediaDeviceController', () => {
  it('shares one stream between nodes asking for the same device', async () => {
    const { mediaDevices, pending } = fakeMediaDevices();
    const controller = new MediaDeviceController(() => mediaDevices);
    const constraints = { width: { ideal: 1280 } };

    const first = controller.acquire('camera', constraints);
    const second = controller.acquire('camera', constraints);
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect(first.snapshot.status).toBe('asking');

    const stream = new FakeMediaStream();
    pending[0].resolve(stream);
    await flush();
    expect(first.snapshot.status).toBe('on');
    expect(second.snapshot.stream).toBe(stream);

    first.release();
    expect(stream.tracks[0].stopped).toBe(false);
    expect(controller.openStreamCount).toBe(1);

    second.release();
    expect(stream.tracks[0].stopped).toBe(true);
    expect(controller.openStreamCount).toBe(0);
  });

  it('asks again for different settings', () => {
    const { mediaDevices } = fakeMediaDevices();
    const controller = new MediaDeviceController(() => mediaDevices);
    controller.acquire('camera', { width: { ideal: 640 } });
    controller.acquire('camera', { width: { ideal: 1280 } });
    controller.acquire('microphone', { width: { ideal: 640 } });
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(3);
  });

  it('stops a stream whose prompt resolves after the node let go', async () => {
    const { mediaDevices, pending } = fakeMediaDevices();
    const controller = new MediaDeviceController(() => mediaDevices);
    const lease = controller.acquire('camera', {});
    const listener = jest.fn();
    lease.subscribe(listener);
    lease.release();

    const late = new FakeMediaStream();
    pending[0].resolve(late);
    await flush();
    expect(late.tracks[0].stopped).toBe(true);
    expect(lease.snapshot.status).toBe('off');
    expect(listener).not.toHaveBeenCalled();
    expect(controller.openStreamCount).toBe(0);
  });

  it('does not hand a late stream to a newer request for the same device', async () => {
    const { mediaDevices, pending } = fakeMediaDevices();
    const controller = new MediaDeviceController(() => mediaDevices);
    controller.acquire('camera', {}).release();
    const newer = controller.acquire('camera', {});

    const late = new FakeMediaStream();
    pending[0].resolve(late);
    await flush();
    expect(late.tracks[0].stopped).toBe(true);
    expect(newer.snapshot.status).toBe('asking');

    const current = new FakeMediaStream();
    pending[1].resolve(current);
    await flush();
    expect(newer.snapshot.stream).toBe(current);
  });

  it('reports a blocked permission as denied, with a readable message', async () => {
    const { mediaDevices, pending } = fakeMediaDevices();
    const controller = new MediaDeviceController(() => mediaDevices);
    const lease = controller.acquire('microphone', {});
    pending[0].reject({ name: 'NotAllowedError' });
    await flush();
    expect(lease.snapshot.status).toBe('denied');
    expect(lease.snapshot.message).toContain('blocked');
  });

  it('reports unsupported without getUserMedia', async () => {
    const controller = new MediaDeviceController(() => undefined);
    const lease = controller.acquire('camera', {});
    await flush();
    expect(lease.snapshot.status).toBe('unsupported');
    expect(lease.snapshot.message).toContain('https');
  });

  it('lists devices once access is granted', async () => {
    const { mediaDevices, pending } = fakeMediaDevices();
    const controller = new MediaDeviceController(() => mediaDevices);
    controller.acquire('camera', {});
    pending[0].resolve(new FakeMediaStream());
    await flush();
    await flush();
    expect(controller.getDevices('camera')).toEqual([
      { deviceId: 'cam-a', label: 'FaceTime HD Camera' },
    ]);
    expect(mediaDevices.addEventListener).toHaveBeenCalledWith(
      'devicechange',
      expect.any(Function),
    );
  });

  it('stops everything when the page goes away', async () => {
    const { mediaDevices, pending } = fakeMediaDevices();
    const controller = new MediaDeviceController(() => mediaDevices);
    controller.acquire('camera', {});
    const stream = new FakeMediaStream();
    pending[0].resolve(stream);
    await flush();
    controller.stopAll();
    expect(stream.tracks[0].stopped).toBe(true);
  });
});

describe('MediaInput', () => {
  it('goes off → asking → on → off, without asking twice for the same settings', async () => {
    const { mediaDevices, pending } = fakeMediaDevices();
    const input = new MediaInput(
      'camera',
      new MediaDeviceController(() => mediaDevices),
    );
    const statuses: string[] = [];
    input.subscribe(() => statuses.push(input.status));

    expect(input.status).toBe('off');
    input.apply(true, { width: { ideal: 1280 } });
    input.apply(true, { width: { ideal: 1280 } });
    expect(mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);

    const stream = new FakeMediaStream();
    pending[0].resolve(stream);
    await flush();
    expect(input.stream).toBe(stream);

    input.apply(false, {});
    expect(stream.tracks[0].stopped).toBe(true);
    expect(statuses).toEqual(['asking', 'on', 'off']);
  });

  it('lets go of the old device before asking for a new one', async () => {
    const { mediaDevices, pending } = fakeMediaDevices();
    const input = new MediaInput(
      'camera',
      new MediaDeviceController(() => mediaDevices),
    );
    input.apply(true, { facingMode: { ideal: 'user' } });
    const front = new FakeMediaStream();
    pending[0].resolve(front);
    await flush();

    input.apply(true, { facingMode: { ideal: 'environment' } });
    expect(front.tracks[0].stopped).toBe(true);
    expect(input.status).toBe('asking');
  });

  it('keeps the snapshot object stable between changes', () => {
    const input = new MediaInput('camera', new MediaDeviceController());
    expect(input.getSnapshot()).toBe(input.getSnapshot());
  });
});

// --- helpers -------------------------------------------------------------------

describe('device options and constraints', () => {
  const devices = [
    { deviceId: 'default', label: 'Default - FaceTime HD Camera' },
    { deviceId: 'a', label: 'FaceTime HD Camera' },
    { deviceId: 'b', label: '' },
  ];

  it('offers Default, Front and Back, then the devices by label', () => {
    expect(getDeviceOptions(devices, 'camera')).toEqual([
      DEFAULT_DEVICE_LABEL,
      FRONT_CAMERA_LABEL,
      BACK_CAMERA_LABEL,
      'FaceTime HD Camera',
      'Camera 2',
    ]);
    expect(getDeviceOptions(devices, 'microphone')[1]).toBe(
      'FaceTime HD Camera',
    );
  });

  it('finds devices by their label or stand-in name', () => {
    expect(findDeviceId(devices, 'FaceTime HD Camera', 'camera')).toBe('a');
    expect(findDeviceId(devices, 'Camera 2', 'camera')).toBe('b');
    expect(findDeviceId(devices, 'Gone', 'camera')).toBeUndefined();
  });

  it('asks for a facing mode for Front and Back, an exact device otherwise', () => {
    expect(buildVideoConstraints(devices, FRONT_CAMERA_LABEL, '480p')).toEqual({
      width: { ideal: 640 },
      height: { ideal: 480 },
      facingMode: { ideal: 'user' },
    });
    expect(
      buildVideoConstraints(devices, BACK_CAMERA_LABEL, '1080p').facingMode,
    ).toEqual({ ideal: 'environment' });
    expect(
      buildVideoConstraints(devices, 'FaceTime HD Camera', '720p').deviceId,
    ).toEqual({ exact: 'a' });
    expect(buildVideoConstraints(devices, 'nonsense', 'nonsense')).toEqual({
      width: { ideal: 1280 },
      height: { ideal: 720 },
    });
  });

  it('turns speech processing off for music', () => {
    expect(
      buildAudioConstraints([], DEFAULT_DEVICE_LABEL, false, false),
    ).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
  });

  it.each([
    ['NotAllowedError', 'denied'],
    ['NotFoundError', 'error'],
    ['NotReadableError', 'error'],
  ])('maps %s to %s', (name, status) => {
    expect(describeMediaError({ name }, 'camera').status).toBe(status);
  });
});

describe('level maths', () => {
  it('measures loudness on a decibel scale', () => {
    expect(computeRms([])).toBe(0);
    expect(computeRms([1, -1, 1, -1])).toBe(1);
    expect(rmsToLevel(0)).toBe(0);
    expect(rmsToLevel(1)).toBe(1);
    expect(rmsToLevel(0.001)).toBeCloseTo(0, 5); // -60 dB
    expect(rmsToLevel(0.0316)).toBeCloseTo(0.5, 2); // -30 dB
  });

  it('rises almost at once', () => {
    expect(smoothLevel(0, 1, 33)).toBeGreaterThan(0.95);
  });

  it('falls back over about the release time', () => {
    const afterRelease = smoothLevel(1, 0, LEVEL_RELEASE_MS);
    expect(afterRelease).toBeCloseTo(Math.exp(-1), 5);
    let level = 1;
    for (let t = 0; t < 1000; t += 33) level = smoothLevel(level, 0, 33);
    expect(level).toBeLessThan(0.05);
  });

  it('stays put when no time passed', () => {
    expect(smoothLevel(0.4, 1, 0)).toBe(0.4);
  });

  it('groups a spectrum into 0–1 bins', () => {
    const bins = groupSpectrum(new Uint8Array(1024).fill(255), 64);
    expect(bins).toHaveLength(64);
    expect(bins.every((value) => value === 1)).toBe(true);
    expect(groupSpectrum(new Uint8Array(0), 8)).toEqual(new Array(8).fill(0));
  });
});

// --- live push -------------------------------------------------------------------

describe('LivePush', () => {
  const target = (id: string, update = true) => ({
    id,
    updateBehaviour: { update },
  });

  const makeNode = () => {
    const sockets: Record<string, any[]> = {
      Graphics: [target('shader'), target('frozen', false)],
      Texture: [target('shader'), target('combine')],
      Width: [target('label')],
    };
    return {
      id: 'webcam',
      destroyed: false,
      getOutputSocketByName: (name: string) =>
        sockets[name] && {
          hasLink: () => sockets[name].length > 0,
          getDirectDependents: () => sockets[name],
        },
    };
  };

  it('runs only the nodes on its sockets, once each, with Update on', () => {
    const runChain = jest.fn(async () => {});
    const push = new LivePush(makeNode(), ['Graphics', 'Texture'], runChain);
    expect(push.push()).toBe(true);
    const [nodes, parent] = runChain.mock.calls[0] as unknown as [
      { id: string }[],
      string,
    ];
    expect(nodes.map((node) => node.id).sort()).toEqual(['combine', 'shader']);
    expect(parent).toBe('webcam');
  });

  it('drops a push while the last one is running', async () => {
    let finish: () => void = () => {};
    const runChain = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const push = new LivePush(makeNode(), ['Graphics'], runChain);
    expect(push.push()).toBe(true);
    expect(push.push()).toBe(false);
    expect(push.skipped).toBe(1);
    finish();
    await flush();
    expect(push.push()).toBe(true);
    expect(runChain).toHaveBeenCalledTimes(2);
  });

  it('does nothing with nobody wired', () => {
    const runChain = jest.fn(async () => {});
    const push = new LivePush(makeNode(), ['Missing'], runChain);
    expect(push.hasListeners()).toBe(false);
    expect(push.push()).toBe(false);
    expect(runChain).not.toHaveBeenCalled();
  });
});

// --- type and risks ------------------------------------------------------------

describe('MediaStreamType', () => {
  const type = new MediaStreamType();

  it('shares its stream in a snapshot, where other types make a copy', () => {
    // what a page renders from must not change along with the original
    const value = { list: [1] };
    const copy = new AbstractType().snapshot(value);
    expect(copy).toEqual(value);
    value.list.push(2);
    expect(copy).toEqual({ list: [1] });

    const stream = { clone: jest.fn() };
    expect(type.snapshot(stream)).toBe(stream);
    // a second stream would keep the camera on
    expect(stream.clone).not.toHaveBeenCalled();
  });

  it('is never saved', () => {
    expect(type.prepareDataForSaving()).toBeUndefined();
  });

  it('accepts only a MediaStream', () => {
    const stream = new FakeMediaStream();
    expect(type.parse(stream).value).toBe(stream);
    expect(type.parse('stream').value).toBeUndefined();
    expect(type.parse({ getTracks: () => [] }).value).toBeUndefined();
  });

  it('shows Live or Off instead of a value', () => {
    expect(type.getComment(new FakeMediaStream())).toBe('Live');
    expect(type.getComment(undefined)).toBe('Off');
  });
});

describe('MediaSourceType', () => {
  it('shares a stream in a snapshot, and keeps a file ID', () => {
    const type = new MediaSourceType();
    const stream = new FakeMediaStream();
    expect(type.snapshot(stream)).toBe(stream);
    expect(type.snapshot('clip.mp4-12')).toBe('clip.mp4-12');
  });
});

describe('camera and microphone risks', () => {
  it('names what the app can do', () => {
    expect(new CameraRisk().title).toBe('Use your camera');
    expect(new MicrophoneRisk().title).toBe('Use your microphone');
    expect(new CameraRisk().consequences).toEqual([CONSEQUENCE.recordsYou]);
  });
});
