/**
 * The format of an app's link preview picture, free of the dom and of the
 * capture code, so the graph model and tests can use it.
 */

/** 1.91:1, the size Open Graph, X and LinkedIn all render without cropping */
export const THUMBNAIL_WIDTH = 1200;
export const THUMBNAIL_HEIGHT = 630;

/** jpeg: the one format every link unfurler accepts (webp is still patchy) */
export const THUMBNAIL_MIME_TYPE = 'image/jpeg';
const THUMBNAIL_DATA_URL_PREFIX = `data:${THUMBNAIL_MIME_TYPE};base64,`;
export const THUMBNAIL_QUALITIES = [0.82, 0.65, 0.5];

/** encoded data url length the backend accepts; keeps uploads quick */
export const THUMBNAIL_MAX_DATA_URL_LENGTH = 400 * 1024;

export const isThumbnailDataUrl = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.startsWith(THUMBNAIL_DATA_URL_PREFIX) &&
  value.length <= THUMBNAIL_MAX_DATA_URL_LENGTH;

export interface ThumbnailCrop {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * The part of a `sourceWidth` x `sourceHeight` image that fills the thumbnail
 * without distortion: centred horizontally, anchored to the top, because an
 * app reads from its header down and a tall page would otherwise show only
 * its middle.
 */
export const computeThumbnailCrop = (
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number = THUMBNAIL_WIDTH,
  targetHeight: number = THUMBNAIL_HEIGHT,
): ThumbnailCrop => {
  const targetAspect = targetWidth / targetHeight;
  if (sourceWidth / sourceHeight > targetAspect) {
    const sw = sourceHeight * targetAspect;
    return { sx: (sourceWidth - sw) / 2, sy: 0, sw, sh: sourceHeight };
  }
  return { sx: 0, sy: 0, sw: sourceWidth, sh: sourceWidth / targetAspect };
};
