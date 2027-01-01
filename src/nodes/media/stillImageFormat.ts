// Kept apart from stillImage.ts so that the video frames worker doesn't pull
// in the rest of the app.

// a frame is a photo: jpeg is a tenth of the png size at no visible cost
export const STILL_TYPE = 'image/jpeg';
export const STILL_QUALITY = 0.92;

export const scaledSize = (
  width: number,
  height: number,
  scale: number,
): { width: number; height: number } => ({
  width: Math.max(1, Math.round(width * scale)),
  height: Math.max(1, Math.round(height * scale)),
});
