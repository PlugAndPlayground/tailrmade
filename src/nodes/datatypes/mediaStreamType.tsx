import { TRgba } from '../../utils/color';
import type { TParseType } from '../../utils/interfaces';
import { AbstractType, Compatibility, CompatibilityType } from './abstractType';

export const MEDIA_STREAM_COLOR = new TRgba(214, 48, 72);

export const isMediaStream = (data: unknown): data is MediaStream =>
  typeof MediaStream !== 'undefined' && data instanceof MediaStream;

/**
 * A live camera or microphone stream. It exists only while the app runs:
 * saved graphs, copy and paste never carry one, and its socket shows whether
 * the stream is live instead of a value.
 */
export class MediaStreamType extends AbstractType {
  getName(): string {
    return 'Media stream';
  }

  getDefaultValue(): MediaStream | undefined {
    return undefined;
  }

  getColor(): TRgba {
    return MEDIA_STREAM_COLOR;
  }

  parse(data: unknown): TParseType {
    return { value: isMediaStream(data) ? data : undefined, warnings: [] };
  }

  getComment(data: unknown): string {
    return isMediaStream(data) && data.active ? 'Live' : 'Off';
  }

  getMetaText(data: unknown): string {
    return this.getComment(data);
  }

  prepareDataForSaving(): undefined {
    return undefined;
  }

  /**
   * The stream itself: it is a live handle. Its own clone() would keep the
   * camera or microphone on until that copy is stopped too.
   */
  snapshot(data: unknown): unknown {
    return data;
  }

  shouldStringifyForClipboard(): boolean {
    return false;
  }

  allowedToAutomaticallyAdapt(): boolean {
    return false;
  }

  protected dataIsCompatible(data: unknown): Compatibility {
    return new Compatibility(
      isMediaStream(data)
        ? CompatibilityType.Exact
        : CompatibilityType.Incompatible,
    );
  }

  recommendedOutputNodeWidgets(): string[] {
    return ['recorder', 'video', 'qrcodereader'];
  }

  recommendedInputNodeWidgets(): string[] {
    return ['webcam', 'microphone'];
  }
}
