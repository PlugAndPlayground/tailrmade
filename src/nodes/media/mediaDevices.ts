import {
  DeviceInfo,
  MediaKind,
  MediaStatus,
  describeMediaError,
  unsupportedMessage,
} from './mediaHelpers';

export type MediaDevicesLike = Pick<
  MediaDevices,
  | 'getUserMedia'
  | 'enumerateDevices'
  | 'addEventListener'
  | 'removeEventListener'
>;

export interface MediaSnapshot {
  status: MediaStatus;
  message?: string;
  stream?: MediaStream;
}

const OFF: MediaSnapshot = Object.freeze({ status: 'off' as const });

interface SharedEntry {
  key: string;
  kind: MediaKind;
  // identifies this request: a prompt that resolves for an entry that is no
  // longer registered under its key, or under another generation, was given
  // up while it waited and its stream is stopped straight away
  generation: number;
  refs: number;
  snapshot: MediaSnapshot;
  listeners: Set<() => void>;
}

/** One node's hold on a shared stream. */
export interface MediaLease {
  readonly snapshot: MediaSnapshot;
  subscribe(listener: () => void): () => void;
  release(): void;
}

const stopTracks = (stream: MediaStream | undefined): void => {
  stream?.getTracks().forEach((track) => track.stop());
};

/**
 * Hands out camera and microphone streams. Nodes asking for the same device
 * with the same settings share one getUserMedia stream, counted by reference:
 * the tracks stop when the last node lets go. A request starts only when a
 * node acquires, which nodes do only once Active is on, so loading a graph
 * never opens a permission prompt.
 */
export class MediaDeviceController {
  private entries = new Map<string, SharedEntry>();
  private generation = 0;
  private devices: Record<MediaKind, DeviceInfo[]> = {
    camera: [],
    microphone: [],
  };
  private deviceListeners = new Set<() => void>();
  private listeningForChanges = false;

  constructor(
    private readonly getMediaDevices: () =>
      MediaDevicesLike | undefined = () =>
      typeof navigator === 'undefined' ? undefined : navigator.mediaDevices,
  ) {}

  acquire(kind: MediaKind, constraints: MediaTrackConstraints): MediaLease {
    const key = JSON.stringify([kind, constraints]);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        key,
        kind,
        generation: ++this.generation,
        refs: 0,
        snapshot: { status: 'asking' },
        listeners: new Set(),
      };
      this.entries.set(key, entry);
      void this.request(entry, constraints);
    }
    entry.refs += 1;
    return this.createLease(entry);
  }

  /** Streams currently held open, for tests and the "in use" check. */
  get openStreamCount(): number {
    let count = 0;
    this.entries.forEach((entry) => {
      if (entry.snapshot.stream) count += 1;
    });
    return count;
  }

  getDevices(kind: MediaKind): DeviceInfo[] {
    return this.devices[kind];
  }

  /** Labels appear only once access is granted, so this is re-run after each grant. */
  listDevices = async (kind: MediaKind): Promise<DeviceInfo[]> => {
    await this.refreshDevices();
    return this.devices[kind];
  };

  onDevicesChanged(listener: () => void): () => void {
    this.deviceListeners.add(listener);
    return () => this.deviceListeners.delete(listener);
  }

  /** Stops every stream, for when the page goes away. */
  stopAll(): void {
    this.entries.forEach((entry) => {
      stopTracks(entry.snapshot.stream);
      this.setSnapshot(entry, OFF);
    });
    this.entries.clear();
  }

  private createLease(entry: SharedEntry): MediaLease {
    let released = false;
    const ownListeners = new Set<() => void>();
    return {
      get snapshot() {
        return released ? OFF : entry.snapshot;
      },
      subscribe: (listener) => {
        ownListeners.add(listener);
        entry.listeners.add(listener);
        return () => {
          ownListeners.delete(listener);
          entry.listeners.delete(listener);
        };
      },
      release: () => {
        if (released) return;
        released = true;
        ownListeners.forEach((listener) => entry.listeners.delete(listener));
        ownListeners.clear();
        entry.refs -= 1;
        if (entry.refs <= 0 && this.entries.get(entry.key) === entry) {
          this.entries.delete(entry.key);
          stopTracks(entry.snapshot.stream);
          entry.snapshot = OFF;
        }
      },
    };
  }

  private isCurrent(entry: SharedEntry): boolean {
    const registered = this.entries.get(entry.key);
    return (
      registered === entry &&
      registered.generation === entry.generation &&
      entry.refs > 0
    );
  }

  private async request(
    entry: SharedEntry,
    constraints: MediaTrackConstraints,
  ): Promise<void> {
    const mediaDevices = this.getMediaDevices();
    if (!mediaDevices?.getUserMedia) {
      this.setSnapshot(entry, {
        status: 'unsupported',
        message: unsupportedMessage(entry.kind),
      });
      return;
    }
    let stream: MediaStream;
    try {
      stream = await mediaDevices.getUserMedia(
        entry.kind === 'camera'
          ? { video: constraints, audio: false }
          : { audio: constraints, video: false },
      );
    } catch (error) {
      if (!this.isCurrent(entry)) return;
      this.setSnapshot(entry, describeMediaError(error, entry.kind));
      return;
    }
    if (!this.isCurrent(entry)) {
      // the node was switched off or removed while the prompt was open
      stopTracks(stream);
      return;
    }
    stream.getTracks().forEach((track) =>
      track.addEventListener('ended', () => {
        if (entry.snapshot.stream !== stream) return;
        this.setSnapshot(entry, {
          status: 'error',
          message: `The ${entry.kind} stopped. It may have been unplugged or taken by another app.`,
        });
      }),
    );
    this.setSnapshot(entry, { status: 'on', stream });
    this.listenForDeviceChanges(mediaDevices);
    await this.refreshDevices();
  }

  private refreshDevices = async (): Promise<void> => {
    try {
      const all = (await this.getMediaDevices()?.enumerateDevices()) ?? [];
      const pick = (wanted: MediaDeviceKind): DeviceInfo[] =>
        all
          .filter((device) => device.kind === wanted)
          .map(({ deviceId, label }) => ({ deviceId, label }));
      this.devices = {
        camera: pick('videoinput'),
        microphone: pick('audioinput'),
      };
    } catch {
      // keep the last list
    }
    this.deviceListeners.forEach((listener) => listener());
  };

  private listenForDeviceChanges(mediaDevices: MediaDevicesLike): void {
    if (this.listeningForChanges) return;
    mediaDevices.addEventListener('devicechange', this.refreshDevices);
    this.listeningForChanges = true;
  }

  private setSnapshot(entry: SharedEntry, snapshot: MediaSnapshot): void {
    entry.snapshot = snapshot;
    Array.from(entry.listeners).forEach((listener) => listener());
  }
}

export const sharedMediaDevices = new MediaDeviceController();

if (typeof window !== 'undefined') {
  // the camera light must go off with the tab, even if no node is told
  window.addEventListener('pagehide', () => sharedMediaDevices.stopAll());
}

/**
 * A node's view of its camera or microphone. `apply` brings the stream in
 * line with the node's inputs and never waits for the browser: a permission
 * prompt must not stall the graph. A failed start is retried only once the
 * settings change or Active goes off and on, so a denied permission doesn't
 * turn into a prompt or an error on every execution.
 */
export class MediaInput {
  private lease?: MediaLease;
  private leaseKey?: string;
  private unsubscribeLease?: () => void;
  private listeners = new Set<() => void>();
  private snapshot: MediaSnapshot = OFF;

  constructor(
    readonly kind: MediaKind,
    readonly controller: MediaDeviceController = sharedMediaDevices,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Stable between changes, as useSyncExternalStore requires. */
  getSnapshot = (): MediaSnapshot => this.snapshot;

  get status(): MediaStatus {
    return this.snapshot.status;
  }

  get stream(): MediaStream | undefined {
    return this.snapshot.stream;
  }

  apply(active: boolean, constraints: MediaTrackConstraints): void {
    if (!active) {
      this.stop();
      return;
    }
    const key = JSON.stringify(constraints);
    if (key === this.leaseKey && this.lease) return;
    // let go first: phones often can't open a second camera while one is open
    this.releaseLease();
    this.leaseKey = key;
    const lease = this.controller.acquire(this.kind, constraints);
    this.lease = lease;
    this.unsubscribeLease = lease.subscribe(() => this.sync());
    this.sync();
  }

  stop(): void {
    this.releaseLease();
    this.sync();
  }

  dispose(): void {
    this.stop();
    this.listeners.clear();
  }

  private releaseLease(): void {
    this.unsubscribeLease?.();
    this.unsubscribeLease = undefined;
    this.lease?.release();
    this.lease = undefined;
    this.leaseKey = undefined;
  }

  private sync(): void {
    const next = this.lease?.snapshot ?? OFF;
    if (next === this.snapshot) return;
    this.snapshot = next;
    Array.from(this.listeners).forEach((listener) => listener());
  }
}
