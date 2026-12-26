import React from 'react';
import { TRgba } from '../../utils/color';
import type { TParseType } from '../../utils/interfaces';
import { FileBrowserWidget } from '../../widgets';
import { AbstractType, DataTypeProps } from './abstractType';
import { parseString } from './stringType';

export interface FileTypeProps extends DataTypeProps {
  dataType: FileType;
}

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

  recommendedOutputNodeWidgets(): string[] {
    return ['audioplayer', 'video', 'audiosamples', 'videoframes'];
  }

  recommendedInputNodeWidgets(): string[] {
    return ['constant'];
  }
}
