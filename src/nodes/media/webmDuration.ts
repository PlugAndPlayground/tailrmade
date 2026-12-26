/**
 * MediaRecorder streams its WebM out as it records, so the header is written
 * before the length is known and the Duration is left out. Players then show
 * no length and can't seek. This writes the measured duration into the header
 * once the recording is done.
 */

const EBML_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const SEEK_HEAD_ID = 0x114d9b74;
const INFO_ID = 0x1549a966;
const CLUSTER_ID = 0x1f43b675;
const TIMECODE_SCALE_ID = 0x2ad7b1;
const DURATION_ID = 0x4489;
const VOID_ID = 0xec;

const DEFAULT_TIMECODE_SCALE = 1_000_000; // nanoseconds per tick: 1 ms
// the header sits at the very start, well within this
const HEADER_BYTES = 64 * 1024;

interface EbmlElement {
  id: number;
  start: number;
  sizeStart: number;
  dataStart: number;
  // undefined: "unknown", as a live recording writes for the Segment
  size: number | undefined;
}

// the leading zeros of the first byte say how many bytes the number takes
const vintLength = (firstByte: number): number => Math.clz32(firstByte) - 23;

const readElement = (
  bytes: Uint8Array,
  start: number,
): EbmlElement | undefined => {
  if (start >= bytes.length) return undefined;
  const idLength = vintLength(bytes[start]);
  const sizeStart = start + idLength;
  if (idLength > 4 || sizeStart >= bytes.length) return undefined;
  let id = 0;
  for (let i = start; i < sizeStart; i += 1) id = id * 256 + bytes[i];

  const sizeLength = vintLength(bytes[sizeStart]);
  const dataStart = sizeStart + sizeLength;
  if (sizeLength > 8 || dataStart > bytes.length) return undefined;
  const marker = 1 << (8 - sizeLength);
  let size = bytes[sizeStart] & (marker - 1);
  let allOnes = size === marker - 1;
  for (let i = sizeStart + 1; i < dataStart; i += 1) {
    size = size * 256 + bytes[i];
    allOnes = allOnes && bytes[i] === 0xff;
  }
  return { id, start, sizeStart, dataStart, size: allOnes ? undefined : size };
};

/** A size in the full 8 bytes, which fits any value. */
const encodeSize = (size: number): Uint8Array => {
  const bytes = new Uint8Array(8);
  let rest = size;
  for (let i = 7; i > 0; i -= 1) {
    bytes[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  bytes[0] = 0x01;
  return bytes;
};

const concat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const result = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let offset = 0;
  parts.forEach((part) => {
    result.set(part, offset);
    offset += part.length;
  });
  return result;
};

const readFloat = (bytes: Uint8Array, start: number, size: number): number => {
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, size);
  if (size === 4) return view.getFloat32(0);
  return size === 8 ? view.getFloat64(0) : NaN;
};

/**
 * The start of a WebM file with its duration filled in, or undefined when
 * there is nothing to fix: it has one already, or it isn't WebM.
 */
export const patchWebmHeader = (
  head: Uint8Array,
  durationMs: number,
): Uint8Array<ArrayBuffer> | undefined => {
  if (!(durationMs > 0)) return undefined;
  const ebml = readElement(head, 0);
  if (ebml?.id !== EBML_ID || ebml.size === undefined) return undefined;
  const segment = readElement(head, ebml.dataStart + ebml.size);
  if (segment?.id !== SEGMENT_ID) return undefined;

  let info: EbmlElement | undefined;
  const seekHeads: EbmlElement[] = [];
  let element = readElement(head, segment.dataStart);
  while (element && element.id !== CLUSTER_ID && element.size !== undefined) {
    if (element.id === SEEK_HEAD_ID) seekHeads.push(element);
    if (element.id === INFO_ID) info = element;
    element = readElement(head, element.dataStart + element.size);
  }
  if (info?.size === undefined) return undefined;
  const infoEnd = info.dataStart + info.size;
  if (infoEnd > head.length) return undefined;

  let scale = 0;
  let existing: EbmlElement | undefined;
  let child = readElement(head, info.dataStart);
  while (child?.size !== undefined && child.dataStart + child.size <= infoEnd) {
    if (child.id === TIMECODE_SCALE_ID) {
      for (let i = 0; i < child.size; i += 1) {
        scale = scale * 256 + head[child.dataStart + i];
      }
    } else if (child.id === DURATION_ID) {
      existing = child;
    }
    child = readElement(head, child.dataStart + child.size);
  }
  const ticks = (durationMs * 1_000_000) / (scale || DEFAULT_TIMECODE_SCALE);

  const patched = head.slice();
  if (existing) {
    const size = existing.size ?? 0;
    if (readFloat(head, existing.dataStart, size) > 0) return undefined;
    const view = new DataView(patched.buffer, existing.dataStart);
    if (size === 4) view.setFloat32(0, ticks);
    else if (size === 8) view.setFloat64(0, ticks);
    else return undefined;
    return patched;
  }

  // a SeekHead lists byte positions that the added bytes move, so it is
  // blanked: it is only a shortcut, and players find the parts without it
  seekHeads.forEach((seekHead) => {
    const total = seekHead.dataStart + (seekHead.size ?? 0) - seekHead.start;
    if (total < 9 || seekHead.start + total > head.length) return;
    patched[seekHead.start] = VOID_ID;
    patched.set(encodeSize(total - 9), seekHead.start + 1);
    patched.fill(0, seekHead.start + 9, seekHead.start + total);
  });

  const duration = new Uint8Array(11);
  duration.set([DURATION_ID >> 8, DURATION_ID & 0xff, 0x88]);
  new DataView(duration.buffer).setFloat64(3, ticks);
  const newInfo = concat(
    patched.subarray(info.start, info.sizeStart),
    encodeSize(info.size + duration.length),
    duration,
    patched.subarray(info.dataStart, infoEnd),
  );
  const added = newInfo.length - (infoEnd - info.start);
  return concat(
    patched.subarray(0, segment.sizeStart),
    segment.size === undefined
      ? patched.subarray(segment.sizeStart, segment.dataStart)
      : encodeSize(segment.size + added),
    patched.subarray(segment.dataStart, info.start),
    newInfo,
    patched.subarray(infoEnd),
  );
};

/** The recording with its duration written in; anything else as it was. */
export const fixWebmDuration = async (
  blob: Blob,
  durationMs: number,
): Promise<Blob> => {
  const head = new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer());
  const patched = patchWebmHeader(head, durationMs);
  return patched
    ? new Blob([patched, blob.slice(head.length)], { type: blob.type })
    : blob;
};
