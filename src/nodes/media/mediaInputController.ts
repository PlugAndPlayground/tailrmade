import {
  DeviceInfo,
  MediaDeviceKind,
  describeMediaError,
  findDeviceId,
  getDeviceOptions,
} from '../../utils/mediaInput';

export type MediaInputStatus = 'off' | 'starting' | 'live' | 'error';

export interface MediaInputSnapshot {
  status: MediaInputStatus;
  stream?: MediaStream;
  error?: string;
}

type MediaDevicesLike = Pick<
  MediaDevices,
  | 'getUserMedia'
  | 'enumerateDevices'
  | 'addEventListener'
  | 'removeEventListener'
>;

/**
 * Owns one camera or microphone stream for a node. The node's content can be
 * drawn more than once at a time (the canvas and an app surface), so views
 * only attach to the stream held here and never open their own.
 *
 * `apply` never waits for the browser: a permission prompt must not stall the
 * graph. Whoever needs the stream listens with `subscribe` or awaits `whenLive`.
 */
export class MediaInputController {
  private snapshot: MediaInputSnapshot = { status: 'off' };
  private devices: DeviceInfo[] = [];
  private listeners = new Set<() => void>();
  private settingsKey: string | undefined;
  // bumps on every start and stop, so a slow getUserMedia that resolves after
  // the settings moved on stops its stream instead of installing it
  private generation = 0;
  private devicesListening = false;

  constructor(
    private readonly kind: MediaDeviceKind,
    private readonly buildConstraints: (
      deviceId: string | undefined,
      settings: string,
    ) => MediaStreamConstraints,
    private readonly getMediaDevices: () =>
      MediaDevicesLike | undefined = () =>
      typeof navigator === 'undefined' ? undefined : navigator.mediaDevices,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Stable between changes, as useSyncExternalStore requires. */
  getSnapshot = (): MediaInputSnapshot => this.snapshot;

  get status(): MediaInputStatus {
    return this.snapshot.status;
  }

  get stream(): MediaStream | undefined {
    return this.snapshot.stream;
  }

  get error(): string | undefined {
    return this.snapshot.error;
  }

  getDeviceOptions = (): { text: string }[] =>
    getDeviceOptions(this.devices, this.kind).map((text) => ({ text }));

  /**
   * Brings the stream in line with the node's inputs. Changed settings restart
   * it. A failed start is retried only once the settings change, so a denied
   * permission does not turn into a prompt or an error on every execution.
   */
  apply(active: boolean, deviceLabel: string, settings = ''): void {
    if (!active) {
      this.stop();
      return;
    }
    const key = JSON.stringify([deviceLabel, settings]);
    if (key === this.settingsKey && this.status !== 'off') return;
    this.settingsKey = key;
    void this.start(deviceLabel, settings);
  }

  /** Resolves once live, rejects with a readable message if starting fails. */
  whenLive(): Promise<MediaStream> {
    return new Promise((resolve, reject) => {
      const check = (): boolean => {
        if (this.status === 'live' && this.stream) {
          resolve(this.stream);
          return true;
        }
        if (this.status === 'error' || this.status === 'off') {
          reject(new Error(this.error ?? `The ${this.kind} is off.`));
          return true;
        }
        return false;
      };
      if (check()) return;
      const unsubscribe = this.subscribe(() => {
        if (check()) unsubscribe();
      });
    });
  }

  stop(): void {
    this.generation += 1;
    this.settingsKey = undefined;
    this.stopTracks(this.stream);
    if (this.status !== 'off') this.update({ status: 'off' });
  }

  dispose(): void {
    this.stop();
    this.listeners.clear();
    if (this.devicesListening) {
      this.getMediaDevices()?.removeEventListener(
        'devicechange',
        this.refreshDevices,
      );
      this.devicesListening = false;
    }
  }

  private async start(deviceLabel: string, settings: string): Promise<void> {
    const generation = ++this.generation;
    this.stopTracks(this.stream);
    this.update({ status: 'starting' });

    const mediaDevices = this.getMediaDevices();
    if (!mediaDevices?.getUserMedia) {
      this.update({
        status: 'error',
        error: `This browser cannot use a ${this.kind}. It needs a secure (https) page.`,
      });
      return;
    }

    try {
      // labels only appear once access is granted, so the first start has to
      // go by the browser's default and match the saved label afterwards
      if (this.devices.length === 0) await this.refreshDevices();
      const deviceId = findDeviceId(this.devices, deviceLabel, this.kind);
      const stream = await mediaDevices.getUserMedia(
        this.buildConstraints(deviceId, settings),
      );
      if (generation !== this.generation) {
        this.stopTracks(stream);
        return;
      }
      stream.getTracks().forEach((track) =>
        track.addEventListener('ended', () => {
          if (this.stream !== stream) return;
          this.settingsKey = undefined;
          this.update({
            status: 'error',
            error: `The ${this.kind} stopped. It may have been unplugged or taken by another app.`,
          });
        }),
      );
      this.update({ status: 'live', stream });
      this.listenForDeviceChanges(mediaDevices);
      await this.refreshDevices();
    } catch (error) {
      if (generation !== this.generation) return;
      this.update({
        status: 'error',
        error: describeMediaError(error, this.kind),
      });
    }
  }

  private refreshDevices = async (): Promise<void> => {
    try {
      const all = (await this.getMediaDevices()?.enumerateDevices()) ?? [];
      const wanted = this.kind === 'camera' ? 'videoinput' : 'audioinput';
      this.devices = all
        .filter((device) => device.kind === wanted)
        .map(({ deviceId, label }) => ({ deviceId, label }));
    } catch {
      this.devices = [];
    }
  };

  private listenForDeviceChanges(mediaDevices: MediaDevicesLike): void {
    if (this.devicesListening) return;
    mediaDevices.addEventListener('devicechange', this.refreshDevices);
    this.devicesListening = true;
  }

  private stopTracks(stream: MediaStream | undefined): void {
    stream?.getTracks().forEach((track) => track.stop());
  }

  private update(snapshot: MediaInputSnapshot): void {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }
}
