export const DEFAULT_COLOR = '#e5484d';

// Okabe-Ito, easy to tell apart also with color blindness. Its yellow and
// black are left out: they get lost on light and dark maps.
export const CATEGORY_COLORS = [
  '#0072b2',
  '#e69f00',
  '#009e73',
  '#d55e00',
  '#cc79a7',
  '#56b4e9',
];
// Low to high.
const GRADIENT: [number, number, number][] = [
  [254, 217, 118],
  [240, 90, 60],
  [128, 0, 80],
];

// A color as MapLibre takes it: CSS text as it is, or a color socket's value.
export function toCssColor(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (!value || typeof value !== 'object') return undefined;
  const { r, g, b, a = 1 } = value as Record<string, unknown>;
  return [r, g, b, a].every(Number.isFinite)
    ? `rgba(${r}, ${g}, ${b}, ${a})`
    : undefined;
}

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || value === '';

const toKey = (value: unknown): string =>
  typeof value === 'object' ? JSON.stringify(value) : String(value);

function getGradientColor(position: number): string {
  const scaled = position * (GRADIENT.length - 1);
  const index = Math.min(Math.floor(scaled), GRADIENT.length - 2);
  const [from, to] = [GRADIENT[index], GRADIENT[index + 1]];
  const channels = from.map((channel, i) =>
    Math.round(channel + (to[i] - channel) * (scaled - index)),
  );
  return `rgb(${channels.join(', ')})`;
}

// One color per value: a gradient when every value is a number, else a color
// per distinct value. Empty values get none.
export function getColorsByValue(values: unknown[]): (string | undefined)[] {
  const filled = values.filter((value) => !isEmpty(value));
  const isNumeric = filled.every(
    (value) =>
      (typeof value === 'number' || typeof value === 'string') &&
      Number.isFinite(Number(value)),
  );
  if (isNumeric) {
    let min = Infinity;
    let max = -Infinity;
    for (const value of filled) {
      min = Math.min(min, Number(value));
      max = Math.max(max, Number(value));
    }
    return values.map((value) =>
      isEmpty(value)
        ? undefined
        : getGradientColor(
            max === min ? 0.5 : (Number(value) - min) / (max - min),
          ),
    );
  }
  // Sorted, so a value keeps its color when the rows are reordered.
  const categories = new Map(
    [...new Set(filled.map(toKey))]
      .sort()
      .map((key, i) => [key, CATEGORY_COLORS[i % CATEGORY_COLORS.length]]),
  );
  return values.map((value) =>
    isEmpty(value) ? undefined : categories.get(toKey(value)),
  );
}
