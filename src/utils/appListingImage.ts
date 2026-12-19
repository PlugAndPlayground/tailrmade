/**
 * The listing's picture: what chat apps and social sites show when someone
 * pastes a public app's link. Crawlers never run the app, so the owner sets
 * the picture (captured or uploaded, see AppListingEditor) and the backend
 * serves it through the link preview tags (see scripts/linkPreview.js).
 *
 * The pure parts (sizes, crop maths, validation) are in appListingFormat.
 */
import { capture, CaptureSource } from '../services/CaptureService';
import {
  LISTING_IMAGE_HEIGHT,
  LISTING_IMAGE_QUALITIES,
  LISTING_IMAGE_TYPE,
  LISTING_IMAGE_WIDTH,
  computeListingImageCrop,
  isListingImage,
} from './appListingFormat';

export * from './appListingFormat';

/** html2canvas can stall on a heavy page; nobody should wait longer */
const CAPTURE_TIMEOUT_MS = 10000;

/** what a picture can be made from: the app itself, or the canvas */
export type ListingImageSource = Extract<
  CaptureSource,
  'User interface' | 'Graph'
>;

const isTransparent = (color: string): boolean =>
  color === '' ||
  color === 'transparent' ||
  /^rgba\(.*,\s*0(\.0+)?\)$/.test(color.replace(/\s+/g, ' '));

/**
 * The colour the app is drawn on. Captures keep transparency, which jpeg
 * would render black, so the picture is flattened onto this.
 */
const appBackgroundColor = (): string => {
  let element: Element | null =
    document.querySelector('[data-cy="dashboard"] #ROOT') ??
    document.querySelector('[data-cy="dashboard"]');
  while (element) {
    const color = getComputedStyle(element).backgroundColor;
    if (!isTransparent(color)) return color;
    element = element.parentElement;
  }
  return '#ffffff';
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Capturing took too long. Please try again.')),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

const canvasToBlob = (
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, LISTING_IMAGE_TYPE, quality));

/** crops and scales any image to the listing's jpeg */
const renderListingImage = async (blob: Blob): Promise<Blob> => {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error('This file is not an image this browser can open.');
  }
  try {
    if (bitmap.width === 0 || bitmap.height === 0) {
      throw new Error('The image is empty.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = LISTING_IMAGE_WIDTH;
    canvas.height = LISTING_IMAGE_HEIGHT;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not draw the picture.');
    context.fillStyle = appBackgroundColor();
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    const { sx, sy, sw, sh } = computeListingImageCrop(
      bitmap.width,
      bitmap.height,
    );
    context.drawImage(
      bitmap,
      sx,
      sy,
      sw,
      sh,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    for (const quality of LISTING_IMAGE_QUALITIES) {
      const image = await canvasToBlob(canvas, quality);
      if (isListingImage(image)) return image;
    }
    throw new Error('The picture is too detailed to store.');
  } finally {
    bitmap.close();
  }
};

/**
 * A 1200x630 jpeg of the app's user interface or its canvas.
 * Throws with a message fit for the user.
 */
export const captureListingImage = async (
  source: ListingImageSource,
): Promise<Blob> => {
  const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const { blob } = await withTimeout(
    capture(source, { scale }),
    CAPTURE_TIMEOUT_MS,
  );
  return renderListingImage(blob);
};

/** A 1200x630 jpeg of an uploaded image, cropped from the top. */
export const listingImageFromFile = (file: Blob): Promise<Blob> => {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('Please choose an image file.'));
  }
  return renderListingImage(file);
};
