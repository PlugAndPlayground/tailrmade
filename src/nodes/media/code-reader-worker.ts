// Finds QR codes and barcodes in one picture at a time. A busy camera frame
// takes over 100 ms, which would make the canvas stutter on the main thread.
import type { FoundCode } from './codeReading';

interface ReadRequest {
  id: number;
  // the pinned esm.run address that DynamicImport loads
  url: string;
  image: ImageData;
  formats: string[];
}

type Corner = { x: number; y: number };

interface ZXingReader {
  readBarcodes(
    image: ImageData,
    options: Record<string, unknown>,
  ): Promise<
    {
      isValid: boolean;
      text: string;
      format: string;
      position: Record<
        'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft',
        Corner
      >;
    }[]
  >;
}

let reader: Promise<ZXingReader> | undefined;

const loadReader = (url: string): Promise<ZXingReader> => {
  reader ??= import(/* webpackIgnore: true */ url);
  // a failed download can be tried again
  reader.catch(() => {
    reader = undefined;
  });
  return reader;
};

self.onmessage = async ({ data }: MessageEvent<ReadRequest>) => {
  const { id, url, image, formats } = data;
  try {
    const { readBarcodes } = await loadReader(url);
    const results = await readBarcodes(image, {
      formats,
      maxNumberOfSymbols: 4,
      textMode: 'Plain',
    });
    const result: FoundCode[] = results
      .filter(({ isValid, text }) => isValid && text !== '')
      .map(({ text, format, position }) => ({
        text,
        format,
        corners: [
          position.topLeft,
          position.topRight,
          position.bottomRight,
          position.bottomLeft,
        ].map(({ x, y }) => ({ x, y })),
      }));
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
