import React from 'react';
import { TRgba } from '../../utils/color';
import type { TParseType } from '../../utils/interfaces';
import { FileBrowserWidget } from '../../widgets';
import {
  AUDIO_FILE_EXTENSIONS,
  VIDEO_FILE_EXTENSIONS,
} from '../media/recordingHelpers';
import {
  AbstractType,
  Compatibility,
  CompatibilityType,
  DataTypeProps,
} from './abstractType';
import { isMediaStream, MediaStreamType } from './mediaStreamType';
import { parseString } from './stringType';

export interface FileTypeProps extends DataTypeProps {
  dataType: FileType;
}

const MEDIA_EXTENSIONS = new Set([
  ...AUDIO_FILE_EXTENSIONS,
  ...VIDEO_FILE_EXTENSIONS,
]);

export class FileType extends AbstractType {
  filterExtensions: string[];
  constructor(filterExtensions: string[] = []) {
    super();
    this.filterExtensions = filterExtensions;
  }

  getName(): string {
    return 'File';
  }

  getInputWidget = (props: FileTypeProps): any => {
    props.dataType = this;
    return <FileBrowserWidget {...props} />;
  };

  getDefaultValue(): any {
    return '';
  }

  getColor(): TRgba {
    return new TRgba(148, 0, 148);
  }

  parse(data: any): TParseType {
    // Resource IDs are "<file name>-<size>", so a bare number names no file:
    // it's what the first element of an empty list of files arrives as.
    return parseString(/^\d+$/.test(String(data)) ? '' : data);
  }

  /** Whether it takes video or audio files, rather than PDFs or databases. */
  isForMedia(): boolean {
    return this.filterExtensions.some((extension) =>
      MEDIA_EXTENSIONS.has(extension),
    );
  }

  // Not in dataIsCompatible: that isn't asked while there is no data, and a
  // camera that is off, as every new one is, has no stream yet.
  public getCompatability(
    data: unknown,
    convertFrom?: AbstractType,
  ): Compatibility {
    return this.isForMedia() &&
      (convertFrom instanceof MediaStreamType || isMediaStream(data))
      ? new Compatibility(CompatibilityType.Preferred, 'Recorder')
      : super.getCompatability(data, convertFrom);
  }

  recommendedOutputNodeWidgets(): string[] {
    return ['audioplayer', 'video', 'audiosamples', 'videoframes'];
  }

  recommendedInputNodeWidgets(): string[] {
    return ['constant'];
  }
}
