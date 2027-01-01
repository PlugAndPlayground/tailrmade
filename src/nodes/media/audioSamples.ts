import PPNode from '../../classes/NodeClass';
import PPSocket from '../../classes/SocketClass';
import { NodeExecutionError } from '../../classes/ErrorClass';
import { TRgba } from '../../utils/color';
import { NODE_TYPE_COLOR, SOCKET_TYPE } from '../../utils/constants';
import { AnyType } from '../datatypes/anyType';
import { ArrayType } from '../datatypes/arrayType';
import { BooleanType } from '../datatypes/booleanType';
import { FileType } from '../datatypes/fileType';
import { JSONType } from '../datatypes/jsonType';
import { NumberType } from '../datatypes/numberType';
import { isProblem, mediaDetails } from './mediaHelpers';
import {
  AUDIO_FILE_EXTENSIONS,
  SPEECH_SAMPLE_RATE,
  VIDEO_WITH_SOUND_EXTENSIONS,
  WAVEFORM_BARS,
  clampSampleRate,
  downmixToMono,
  resourceTitle,
  waveformOf,
} from './recordingHelpers';
import { StoredResourceWait } from './storedResource';

export const samplesResourceName = 'Resource ID';
export const samplesRateName = 'Sample rate';
export const samplesMonoName = 'Mono';

export const samplesOutputName = 'Samples';
export const samplesWaveformName = 'Waveform';
export const samplesDetailsName = 'Details';

interface DecodedAudio {
  samples: Float32Array | Float32Array[];
  waveform: number[];
  duration: number;
  sampleRate: number;
  channels: number;
}

const NO_AUDIO = { name: null, duration: 0, sampleRate: null, channels: 0 };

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
    waveform: waveformOf(channels),
    duration: audio.duration,
    sampleRate: audio.sampleRate,
    channels: mono ? 1 : channels.length,
  };
};

export class AudioSamples extends PPNode {
  private stored = new StoredResourceWait();
  // what the current samples were made from, so a re-run doesn't decode again
  private decodedKey?: string;
  private decoded?: DecodedAudio;
  private problem?: string;

  public getName(): string {
    return 'Audio samples';
  }

  public getDescription(): string {
    return 'Decodes a recording, audio file or video file into sound samples, ready for speech-to-text';
  }

  public getDocs(): string {
    return `**Use it to** take a sound apart into numbers, for speech-to-text or for drawing it. It reads the sound of a file stored in this browser: a recording from **Record**, or an audio or video file you dropped in. Wiring a live **Stream** in puts a **Record** node in between, as it reads files only.

- **Samples** is a Float32Array of values from -1 to 1. With **Mono** off it's an array with one Float32Array per channel.
- **Waveform** is ${WAVEFORM_BARS} values from 0 to 1, the loudest point of each part from start to end, for drawing the sound. Use it instead of Samples in a custom function, which can't read a Float32Array unless Main Thread is on.
- **Sample rate** is how many samples there are per second. Speech-to-text models such as Whisper expect ${SPEECH_SAMPLE_RATE}, the default; use 44100 or 48000 for music.
- **Details** has the status and a message to show, and the file's name, duration in seconds, sample rate and number of channels. Its status is one of idle, ready or error.

Which formats work depends on the browser. A long file takes a lot of memory: one minute at ${SPEECH_SAMPLE_RATE} is about 4 MB.`;
  }

  public getTags(): string[] {
    return ['Media'].concat(super.getTags());
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.TRANSFORM);
  }

  getPreferredInputSocketName(): string {
    return samplesResourceName;
  }

  protected getDefaultIO(): PPSocket[] {
    return [
      new PPSocket(
        SOCKET_TYPE.IN,
        samplesResourceName,
        new FileType([
          ...AUDIO_FILE_EXTENSIONS,
          ...VIDEO_WITH_SOUND_EXTENSIONS,
        ]),
        '',
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        samplesRateName,
        new NumberType(true, 8000, 96000),
        SPEECH_SAMPLE_RATE,
      ),
      new PPSocket(
        SOCKET_TYPE.IN,
        samplesMonoName,
        new BooleanType(),
        true,
        false,
      ),
      // Any, not Array: an array socket would unpack the Float32Array
      new PPSocket(SOCKET_TYPE.OUT, samplesOutputName, new AnyType(), null),
      new PPSocket(
        SOCKET_TYPE.OUT,
        samplesWaveformName,
        new ArrayType(),
        [],
        false,
      ),
      new PPSocket(
        SOCKET_TYPE.OUT,
        samplesDetailsName,
        new JSONType(),
        mediaDetails('idle', undefined, NO_AUDIO),
        false,
      ),
    ];
  }

  protected async onExecute(
    input: Record<string, unknown>,
    output: Record<string, unknown>,
  ): Promise<void> {
    const resourceId = String(input[samplesResourceName] ?? '').trim();
    const sampleRate = clampSampleRate(input[samplesRateName]);
    const mono = input[samplesMonoName] !== false;
    const key = JSON.stringify([resourceId, sampleRate, mono]);
    if (key !== this.decodedKey) {
      this.stored.cancel();
      this.decodedKey = undefined;
      this.decoded = undefined;
      this.problem = undefined;
      if (resourceId) {
        this.decoded = await this.read(resourceId, sampleRate, mono);
      }
      if (this.decoded) this.decodedKey = key;
    }
    // null, not undefined, which would leave the last samples on the socket
    output[samplesOutputName] = this.decoded?.samples ?? null;
    output[samplesWaveformName] = this.decoded?.waveform ?? [];
    const status = this.problem ? 'error' : this.decoded ? 'ready' : 'idle';
    if (isProblem(status)) {
      this.setStatus(new NodeExecutionError(this.problem));
    }
    output[samplesDetailsName] = mediaDetails(
      status,
      this.problem,
      this.decoded
        ? {
            name: resourceTitle(resourceId),
            duration: this.decoded.duration,
            sampleRate: this.decoded.sampleRate,
            channels: this.decoded.channels,
          }
        : NO_AUDIO,
    );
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
      this.problem = `${title} isn't stored in this browser.`;
      return undefined;
    }
    try {
      return await decode(blob, sampleRate, mono);
    } catch (error) {
      console.warn('Could not decode audio', error);
      this.problem = `No sound could be read from ${title}. It may have none, or this browser can't decode it.`;
      return undefined;
    }
  }

  onRemoved(): void {
    super.onRemoved();
    this.stored.cancel();
  }
}
