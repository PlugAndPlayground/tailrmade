const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * A name the AI sends as plain text: trimmed, with HTML entities decoded.
 * Models sometimes escape text in tool calls as if it were HTML, so a group
 * titled "City input & geocoding" would otherwise show as
 * "City input &amp; geocoding". Names here are never HTML, so decoding is safe.
 */
export const toPlainName = (value: unknown): string =>
  String(value ?? '')
    .replace(
      /&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi,
      (match, decimal, hex, named) => {
        if (decimal || hex) {
          const codePoint = decimal ? parseInt(decimal, 10) : parseInt(hex, 16);
          return codePoint > 0 && codePoint <= 0x10ffff
            ? String.fromCodePoint(codePoint)
            : match;
        }
        return NAMED_ENTITIES[named.toLowerCase()] ?? match;
      },
    )
    .trim();
