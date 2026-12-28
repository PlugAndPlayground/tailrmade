import React from 'react';
import type { TParseType } from '../../utils/interfaces';
import { AbstractType, Compatibility, CompatibilityType } from './abstractType';
import { FileType, FileTypeProps } from './fileType';
import { isMediaStream, MediaStreamType } from './mediaStreamType';

/**
 * Something to play: a file stored in this browser, by its resource ID, or a
 * live camera or microphone stream. A stream is never saved with the graph.
 */
export class MediaSourceType extends FileType {
  getName(): string {
    return 'File or media stream';
  }

  parse(data: unknown): TParseType {
    return isMediaStream(data)
      ? { value: data, warnings: [] }
      : super.parse(data ?? '');
  }

  getInputWidget = (props: FileTypeProps): any => {
    if (isMediaStream(props.socketsToUpdate[0]?.data)) {
      return <div>{this.getComment(props.socketsToUpdate[0].data)}</div>;
    }
    return new FileType(this.filterExtensions).getInputWidget(props);
  };

  getComment(data: unknown): string {
    if (!isMediaStream(data)) return super.getComment(data);
    return data.active ? 'Live' : 'Off';
  }

  prepareDataForSaving(data: unknown): unknown {
    return isMediaStream(data) ? '' : data;
  }

  /** A stream is shared, see MediaStreamType. */
  snapshot(data: unknown): unknown {
    return isMediaStream(data) ? data : super.snapshot(data);
  }

  allowedToAutomaticallyAdapt(): boolean {
    return false;
  }

  // takes a stream as it is, also one that is off for now
  public getCompatability(
    data: unknown,
    convertFrom?: AbstractType,
  ): Compatibility {
    return convertFrom instanceof MediaStreamType || isMediaStream(data)
      ? new Compatibility(CompatibilityType.Exact)
      : super.getCompatability(data, convertFrom);
  }

  protected dataIsCompatible(data: unknown): Compatibility {
    return new Compatibility(
      isMediaStream(data) || typeof data === 'string'
        ? CompatibilityType.Exact
        : CompatibilityType.Incompatible,
    );
  }

  recommendedInputNodeWidgets(): string[] {
    return ['filedropzone', 'webcam', 'recorder'];
  }
}
