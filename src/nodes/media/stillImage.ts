import { StaticValue, UNKNOWN_STATIC_VALUE } from '../../classes/StaticValue';
import { SIMPLE_SIZE_OPTIONS } from '../../utils/constants';
import { STILL_QUALITY, STILL_TYPE, scaledSize } from './stillImageFormat';

/** The factor behind a Capture size option, half if there is no such option. */
export const captureScale = (sizeName: unknown): number =>
  (SIMPLE_SIZE_OPTIONS.find((option) => option.text === sizeName)?.value as
    number | undefined) ?? 0.5;

/** The frame a video shows right now, as a JPEG data URL. */
export const captureStill = (
  video: HTMLVideoElement,
  scale: number,
  mirror = false,
): string => {
  const canvas = document.createElement('canvas');
  const size = scaledSize(video.videoWidth, video.videoHeight, scale);
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d')!;
  if (mirror) {
    context.translate(canvas.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL(STILL_TYPE, STILL_QUALITY);
};

/**
 * For an output that only ever holds a picture taken here, as a data: URL, or
 * nothing: the app review can then tell that an Image node wired to it loads
 * nothing from the web.
 */
export const staticStill = (value: unknown): StaticValue =>
  typeof value === 'string' && (value === '' || value.startsWith('data:image/'))
    ? { known: true, value }
    : UNKNOWN_STATIC_VALUE;
