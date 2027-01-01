import {
  BlobSource,
  CanvasSink,
  Input,
  MATROSKA,
  MP4,
  MPEG_TS,
  QTFF,
  WEBM,
} from 'mediabunny';
import { STILL_QUALITY, STILL_TYPE, scaledSize } from './stillImageFormat';
import {
  FRAME_MODES,
  FrameRequest,
  codecName,
  frameRange,
  planFrameTimes,
} from './videoFramesPlan';

export interface VideoFacts {
  duration: number;
  width: number;
  height: number;
  captureWidth: number;
  captureHeight: number;
  codec: string | null;
}

export interface VideoFramesJob {
  blob: Blob;
  request: FrameRequest;
}

export type VideoFramesMessage =
  | { type: 'facts'; facts: VideoFacts }
  | { type: 'frame'; image: string; time: number; progress: number }
  | { type: 'done'; limited: boolean }
  // this browser or this file needs the other method
  | { type: 'failed'; reason: string; codec: string | null };

const post = (message: VideoFramesMessage): void => self.postMessage(message);

const toDataURL = async (canvas: OffscreenCanvas): Promise<string> => {
  const blob = await canvas.convertToBlob({
    type: STILL_TYPE,
    quality: STILL_QUALITY,
  });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
};

// One job per worker: cancelling ends the worker, and with it the decoder and
// every frame it still holds.
self.onmessage = async ({ data }: MessageEvent<VideoFramesJob>) => {
  const { blob, request } = data;
  let codec: string | null = null;
  try {
    const input = new Input({
      source: new BlobSource(blob),
      formats: [MP4, QTFF, WEBM, MATROSKA, MPEG_TS],
    });
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('The file has no picture.');
    codec = codecName(await track.getCodec());
    if (!(await track.canDecode())) {
      throw new Error(`${codec ?? 'The codec'} can't be decoded here.`);
    }

    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const duration = await track.computeDuration();
    const capture = scaledSize(width, height, request.scale);
    post({
      type: 'facts',
      facts: {
        duration,
        width,
        height,
        captureWidth: capture.width,
        captureHeight: capture.height,
        codec,
      },
    });

    const sink = new CanvasSink(track, {
      ...capture,
      fit: 'fill',
      // one canvas, reused: each frame is encoded before the next is drawn
      poolSize: 1,
    });

    if (request.mode === FRAME_MODES.every) {
      const { start, end } = frameRange(request, duration);
      let count = 0;
      for await (const { canvas, timestamp } of sink.canvases(start, end)) {
        if (request.maxFrames > 0 && count >= request.maxFrames) {
          post({ type: 'done', limited: true });
          return;
        }
        count += 1;
        post({
          type: 'frame',
          image: await toDataURL(canvas as OffscreenCanvas),
          time: timestamp,
          progress:
            end > start ? Math.min(1, (timestamp - start) / (end - start)) : 1,
        });
      }
      post({ type: 'done', limited: false });
      return;
    }

    const { times, limited } = planFrameTimes(request, duration);
    // some files start a little after 0, where there is no frame yet
    const first = await track.getFirstTimestamp();
    let index = 0;
    for await (const frame of sink.canvasesAtTimestamps(
      times.map((time) => Math.max(time, first)),
    )) {
      if (!frame) throw new Error(`There is no frame at ${times[index]} s.`);
      index += 1;
      post({
        type: 'frame',
        image: await toDataURL(frame.canvas as OffscreenCanvas),
        time: frame.timestamp,
        progress: index / times.length,
      });
    }
    post({ type: 'done', limited });
  } catch (error) {
    post({
      type: 'failed',
      reason: error instanceof Error ? error.message : String(error),
      codec,
    });
  }
};
