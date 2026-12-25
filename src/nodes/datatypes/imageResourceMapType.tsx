import * as PIXI from 'pixi.js';
import { Compatibility, CompatibilityType } from './abstractType';
import { TRgba } from '../../utils/color';
import { JSONType } from './jsonType';
import type { TParseType } from '../../utils/interfaces';

const isInlineImage = (data: unknown): data is string =>
  typeof data === 'string' && data.startsWith('data:image/');

export class ImageResourceMapType extends JSONType {
  getName(): string {
    return 'Image Resource Map';
  }

  getDefaultWidgetSize(): any {
    return {
      w: 4,
      h: 6,
      minW: 2,
      minH: 2,
    };
  }

  // these are too heavy to save
  prepareDataForSaving(data: any) {
    return undefined;
  }

  getDefaultValue(): any {
    return {};
  }

  getColor(): TRgba {
    return new TRgba(58, 58, 158);
  }

  getComment(data: any): string {
    return Object.keys(data).join(',');
  }
  parse(data: any): TParseType {
    return isInlineImage(data)
      ? { value: { Image: data }, warnings: [] }
      : super.parse(data);
  }

  protected dataIsCompatible(data: any): Compatibility {
    if (typeof data == 'object') {
      const values = Object.values(data);
      if (
        values.length &&
        values.find(
          (value) =>
            // RenderTexture from Shader, a live video texture from Webcam
            value instanceof PIXI.Texture ||
            value?.constructor?.name == 'RenderTexture' ||
            isInlineImage(value),
        )
      ) {
        return new Compatibility(CompatibilityType.Exact);
      }
    } else if (isInlineImage(data)) {
      return new Compatibility(CompatibilityType.Preferred);
    }
    return new Compatibility(CompatibilityType.Incompatible);
  }

  recommendedOutputNodeWidgets(): string[] {
    return ['imageshader'];
  }
}
