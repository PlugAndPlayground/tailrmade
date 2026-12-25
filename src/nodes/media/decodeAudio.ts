import PPNode from '../../classes/NodeClass';
import PPSocket from '../../classes/SocketClass';
import {
  NodeExecutionError,
  NodeExecutionWarning,
} from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import { NODE_TYPE_COLOR, SOCKET_TYPE } from '../../utils/constants';
import { AnyType } from '../datatypes/anyType';
import { BooleanType } from '../datatypes/booleanType';
import { FileType } from '../datatypes/fileType';
import { NumberType } from '../datatypes/numberType';
import {
  AUDIO_FILE_EXTENSIONS,
  SPEECH_SAMPLE_RATE,
  VIDEO_WITH_SOUND_EXTENSIONS,
  clampSampleRate,
  downmixToMono,
  resourceTitle,
} from './recordingHelpers';
import { StoredResourceWait } from './storedResource';

export const decodeResourceName = 'Resource ID';
export const decodeRateName = 'Sample rate';
export const decodeMonoName = 'Mono';

export const decodeSamplesName = 'Samples';
export const decodeDurationName = 'Duration';

interface DecodedAudio {
  samples: Float32Array | Float32Array[];
  duration: number;
  sampleRate: number;
}

const decode = async (
  blob: Blob,
  sampleRate: number,
  mono: boolean,
): Promise<DecodedAudio> => {
  // decoding into a context resamples to its rate, with a proper filter
  const context = new OfflineAudioContext(1, 1, sampleRate);
  const audio = await context.decodeAudioData(await blob.arrayBuffer());
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
    audio.getChannelData(i),
  );
  return {
    samples: mono ? downmixToMono(channels) : channels,
    duration: audio.duration,
    sampleRate: audio.sampleRate,
  };
};

export class DecodeAudio extends PPNode {
  private stored = new StoredResourceWait();
  // what the current samples were made from, so a re-run doesn't decode again
  private decodedKey?: string;
  private decoded?: DecodedAudio;

  public getName(): string {
    return 'Decode audio';
  }

  public getDescription(): string {
    return 'Turns a recording, audio file or video file into sound samples, ready for speech-to-text';
  }

  public getDocs(): string {
    return `Reads the sound of a file stored in this browser: a recording from **Record**, or an audio or video file you dropped in.

- **Samples** is a Float32Array of values from -1 to 1. With **Mono** off it's an array with one Float32Array per channel.
- **Sample rate** is how many samples there are per second. Speech-to-text models such as Whisper expect ${SPEECH_SAMPLE_RATE}, the default; use 44100 or 48000 for music.
- **Duration** is in seconds.

Which formats work depends on the browser. A long file takes a lot of memory: one minute at ${SPEECH_SAMPLE_RATE} is about 4 MB.`;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.TRANSFORM);
  }

  getPreferredInputSocketName(): string {
    return decodeResourceName;
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(
        SOCKET_TYPE.IN,
        decodeResourceName,
        new FileType([
          ...AUDIO_FILE_EXTENSIONS,
          ...VIDEO_WITH_SOUND_EXTENSIONS,
        ]),
        '',
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        decodeRateName,
        new NumberType(true, 8000, 96000),
        SPEECH_SAMPLE_RATE,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        decodeMonoName,
        new BooleanType(),
        true,
        false,
      ),
      // Any, not Array: an array socket would unpack the Float32Array
      new PPSocket(SOCKET_TYPE.OUT, decodeSamplesName, new AnyType(), null),
      new PPSocket(SOCKET_TYPE.OUT, decodeDurationName, new NumberType(), 0),
      new PPSocket(
        SOCKET_TYPE.OUT,
        decodeRateName,
        new NumberType(true),
        SPEECH_SAMPLE_RATE,
        false,
      ),
    ];
  }

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    const resourceId = String(input[decodeResourceName] ?? '').trim();
    const sampleRate = clampSampleRate(input[decodeRateName]);
    const mono = input[decodeMonoName] !== false;
    const key = JSON.stringify([resourceId, sampleRate, mono]);
    if (key !== this.decodedKey) {
      this.stored.cancel();
      this.decodedKey = undefined;
      this.decoded = undefined;
      if (resourceId) {
        this.decoded = await this.read(resourceId, sampleRate, mono);
      }
      if (this.decoded) this.decodedKey = key;
    }
    // null, not undefined, which would leave the last samples on the socket
    output[decodeSamplesName] = this.decoded?.samples ?? null;
    output[decodeDurationName] = this.decoded?.duration ?? 0;
    output[decodeRateName] = this.decoded?.sampleRate ?? sampleRate;
  }

  private async read(
    resourceId: string,
    sampleRate: number,
    mono: boolean,
  ): Promise<DecodedAudio | undefined> {
    const title = resourceTitle(resourceId);
    const blob = await this.stored.load(resourceId);
    if (this.destroyed) return undefined;
    if (!blob) {
      this.stored.waitFor(resourceId, () => void this.executeOptimizedChain());
      this.setStatus(
        new NodeExecutionWarning(`${title} isn't stored in this browser.`),
      );
      return undefined;
    }
    try {
      return await decode(blob, sampleRate, mono);
    } catch (error) {
      console.warn('Could not decode audio', error);
      this.setStatus(
        new NodeExecutionError(
          `No sound could be read from ${title}. It may have none, or this browser can't decode it.`,
        ),
      );
      return undefined;
    }
  }

  onRemoved(): void {
    super.onRemoved();
    this.stored.cancel();
  }
}
