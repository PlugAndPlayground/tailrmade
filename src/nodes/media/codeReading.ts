/**
 * Browser-free parts of the QR code and barcode reader, kept apart so they can
 * be tested without a camera or the decoder.
 */

export interface Point {
  x: number;
  y: number;
}

export interface FoundCode {
  text: string;
  /** The decoder's name for the kind of code, e.g. QRCode or EAN13. */
  format: string;
  /** Clockwise from the top left, in pixels of the scanned picture. */
  corners: Point[];
}

const QR_FORMATS = ['QRCode', 'MicroQRCode', 'RMQRCode'];

// Named one by one: "all formats" also has 2 and 5 digit add-ons and film edge
// codes, which are short enough to be read into a picture without any code
const BARCODE_FORMATS = [
  'EAN13',
  'EAN8',
  'UPCA',
  'UPCE',
  'Code128',
  'Code39',
  'Code93',
  'Codabar',
  'ITF',
  'DataBar',
  'DataBarExp',
  'DataMatrix',
  'PDF417',
  'Aztec',
];

export const CODE_KINDS = [
  {
    text: 'QR codes and barcodes',
    formats: [...QR_FORMATS, ...BARCODE_FORMATS],
  },
  { text: 'QR codes', formats: QR_FORMATS },
  { text: 'Barcodes', formats: BARCODE_FORMATS },
] as const;

export const DEFAULT_CODE_KIND = CODE_KINDS[0].text;

export const formatsFor = (kind: unknown): string[] => [
  ...(CODE_KINDS.find(({ text }) => text === kind) ?? CODE_KINDS[0]).formats,
];

/** A code missed for less than this is still there: single frames blur. */
export const CODE_GONE_MS = 1000;

const keyOf = (code: FoundCode): string => `${code.format}:${code.text}`;

/**
 * Turns what each frame shows into "a new code was scanned". A code counts as
 * new when it wasn't in view during the last second, so holding one still
 * reports it once, and showing it again later reports it again. With several
 * codes in view the reported one stays until it leaves the picture.
 */
export class CodeTracker {
  private current?: string;
  private reported = new Map<string, number>();

  update(
    codes: FoundCode[],
    now: number,
  ): {
    /** The reported code, if this frame shows it. */
    visible: FoundCode | undefined;
    /** Whether it is in view, not counting the odd missed frame. */
    inView: boolean;
    isNew: boolean;
  } {
    this.reported.forEach((lastSeen, key) => {
      if (now - lastSeen > CODE_GONE_MS) this.reported.delete(key);
    });
    codes.forEach((code) => {
      const key = keyOf(code);
      if (this.reported.has(key)) this.reported.set(key, now);
    });

    const inView =
      this.current !== undefined && this.reported.has(this.current);
    const same = codes.find((code) => keyOf(code) === this.current);
    if (inView && same) return { visible: same, inView, isNew: false };

    // while the reported code may only be blurred, one reported just before it
    // doesn't take its place: two codes side by side would alternate
    const next =
      codes.find((code) => !this.reported.has(keyOf(code))) ??
      (inView ? undefined : codes[0]);
    if (!next) return { visible: undefined, inView, isNew: false };
    this.current = keyOf(next);
    this.reported.set(this.current, now);
    return { visible: next, inView: true, isNew: true };
  }

  reset(): void {
    this.current = undefined;
    this.reported.clear();
  }
}

/** Fits a picture into `longest` pixels, never enlarging it. */
export const fitWithin = (
  width: number,
  height: number,
  longest: number,
): { width: number; height: number; scale: number } => {
  const scale = Math.min(1, longest / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
};
