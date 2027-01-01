export const createVideoFramesWorker = (): Worker =>
  new Worker(new URL('./video-frames-worker.ts', import.meta.url));
