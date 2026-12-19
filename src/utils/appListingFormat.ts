/**
 * An app's listing: the title, description and picture shown when its link
 * is shared, and later wherever apps are presented, such as a marketplace or
 * the examples. Free of the dom and of the capture code, so the graph model
 * and tests can use it.
 *
 * scripts/linkPreview.js holds the server's copy of these rules;
 * tests/frontend/jest/link-preview.test.ts keeps the two in step.
 */

/** 1.91:1, the size Open Graph, X and LinkedIn all render without cropping */
export const LISTING_IMAGE_WIDTH = 1200;
export const LISTING_IMAGE_HEIGHT = 630;

/** jpeg: the one format every link unfurler accepts (webp is still patchy) */
export const LISTING_IMAGE_TYPE = 'image/jpeg';
export const LISTING_IMAGE_QUALITIES = [0.82, 0.65, 0.5];
/** bytes the backend accepts; keeps uploads and previews quick */
export const LISTING_IMAGE_MAX_BYTES = 512 * 1024;

/** about what link previews show before they cut the text off */
export const LISTING_TITLE_MAX_LENGTH = 70;
export const LISTING_DESCRIPTION_MAX_LENGTH = 200;

/** The listing's text. A field left out has no text of its own. */
export interface AppListingText {
  title?: string;
  description?: string;
}

/**
 * A change to the listing: a field left out stays as it is. An empty title
 * or description removes it, and so does a null image.
 */
export interface AppListingChanges {
  title?: string;
  description?: string;
  image?: Blob | null;
}

/**
 * Plain single-line text: control characters and runs of white space become
 * one space. undefined when empty, null when not text or too long.
 */
const cleanText = (
  value: unknown,
  maxLength: number,
): string | undefined | null => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') return null;
  const text = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > maxLength) return null;
  return text || undefined;
};

/**
 * The listing text in `value` with its white space tidied, or undefined when
 * it is not one: a field that is not text, or is too long.
 */
export const normalizeListingText = (
  value: unknown,
): AppListingText | undefined => {
  if (typeof value !== 'object' || value === null) return undefined;
  const { title: rawTitle, description: rawDescription } = value as Record<
    string,
    unknown
  >;
  const title = cleanText(rawTitle, LISTING_TITLE_MAX_LENGTH);
  const description = cleanText(rawDescription, LISTING_DESCRIPTION_MAX_LENGTH);
  if (title === null || description === null) return undefined;
  return {
    ...(title && { title }),
    ...(description && { description }),
  };
};

export const isEmptyListingText = (text: AppListingText | undefined) =>
  !text?.title && !text?.description;

/** compares two listing texts by value */
export const listingTextKey = (text: AppListingText | undefined): string =>
  JSON.stringify([text?.title ?? '', text?.description ?? '']);

export const isListingImage = (value: unknown): value is Blob =>
  typeof Blob !== 'undefined' &&
  value instanceof Blob &&
  value.type === LISTING_IMAGE_TYPE &&
  value.size > 0 &&
  value.size <= LISTING_IMAGE_MAX_BYTES;

export interface ListingImageCrop {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * The part of a `sourceWidth` x `sourceHeight` image that fills the picture
 * without distortion: centred horizontally, anchored to the top, because an
 * app reads from its header down and a tall page would otherwise show only
 * its middle.
 */
export const computeListingImageCrop = (
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number = LISTING_IMAGE_WIDTH,
  targetHeight: number = LISTING_IMAGE_HEIGHT,
): ListingImageCrop => {
  const targetAspect = targetWidth / targetHeight;
  if (sourceWidth / sourceHeight > targetAspect) {
    const sw = sourceHeight * targetAspect;
    return { sx: (sourceWidth - sw) / 2, sy: 0, sw, sh: sourceHeight };
  }
  return { sx: 0, sy: 0, sw: sourceWidth, sh: sourceWidth / targetAspect };
};
