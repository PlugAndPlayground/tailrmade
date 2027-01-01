import {
  CODE_GONE_MS,
  CODE_KINDS,
  CodeTracker,
  FoundCode,
  fitWithin,
  formatsFor,
} from '../../../src/nodes/media/codeReading';

const code = (text: string, format = 'QRCode'): FoundCode => ({
  text,
  format,
  corners: [],
});
const A = code('a');
const B = code('b');

describe('CodeTracker', () => {
  it('reports a code held still once', () => {
    const tracker = new CodeTracker();
    expect(tracker.update([A], 0)).toEqual({
      visible: A,
      inView: true,
      isNew: true,
    });
    for (let now = 200; now < 5000; now += 200) {
      expect(tracker.update([A], now).isNew).toBe(false);
    }
  });

  it('rides out a missed frame, but not a code that left', () => {
    const tracker = new CodeTracker();
    tracker.update([A], 0);
    expect(tracker.update([], 200)).toEqual({
      visible: undefined,
      inView: true,
      isNew: false,
    });
    expect(tracker.update([A], 400).isNew).toBe(false);
    expect(tracker.update([], 401 + CODE_GONE_MS).inView).toBe(false);
    expect(tracker.update([A], 600 + CODE_GONE_MS).isNew).toBe(true);
  });

  it('reports a different code at once', () => {
    const tracker = new CodeTracker();
    tracker.update([A], 0);
    expect(tracker.update([B], 100)).toEqual({
      visible: B,
      inView: true,
      isNew: true,
    });
    // the same text in another kind of code is another code
    expect(tracker.update([code('b', 'Code128')], 200).isNew).toBe(true);
  });

  it('does not alternate between two codes side by side', () => {
    const tracker = new CodeTracker();
    const reports: string[] = [];
    // each is missed now and then
    const frames = [[A, B], [B], [A, B], [A], [B, A], [B], [A], [A, B]];
    for (let round = 0; round < 5; round += 1) {
      frames.forEach((codes, index) => {
        const now = (round * frames.length + index) * 200;
        const { visible, isNew } = tracker.update(codes, now);
        if (isNew) reports.push(visible!.text);
      });
    }
    expect(reports).toEqual(['a', 'b']);
  });

  it('goes back to a code still in view once the reported one left', () => {
    const tracker = new CodeTracker();
    tracker.update([A], 0);
    tracker.update([B], 100);
    tracker.update([A], 200);
    tracker.update([A], 700);
    expect(tracker.update([A], 101 + CODE_GONE_MS)).toEqual({
      visible: A,
      inView: true,
      isNew: true,
    });
  });
});

describe('formatsFor', () => {
  it('splits all codes into QR codes and barcodes', () => {
    const [all, qr, bars] = CODE_KINDS.map(({ text }) => formatsFor(text));
    expect([...qr, ...bars]).toEqual(all);
    expect(qr).toContain('QRCode');
    expect(bars).toContain('EAN13');
    expect(formatsFor('something else')).toEqual(all);
  });
});

describe('fitWithin', () => {
  it('shrinks to the longest side and never enlarges', () => {
    expect(fitWithin(1920, 1080, 1280)).toMatchObject({
      width: 1280,
      height: 720,
    });
    expect(fitWithin(300, 200, 1280)).toMatchObject({
      width: 300,
      height: 200,
    });
  });
});
