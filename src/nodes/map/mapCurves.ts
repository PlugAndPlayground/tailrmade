// Lines between a start and an end position, for routes such as flights.

export type Position = [number, number];

export const ROUTE_SHAPES = ['Curved', 'Great circle', 'Straight'] as const;
export type RouteShape = (typeof ROUTE_SHAPES)[number];

const RAD = Math.PI / 180;
const STEPS = 64;
// How far a curve bends away from the straight line, as a part of its length.
const BEND = 0.2;
const MAX_MERCATOR_LAT = 85.0511;

// The nearest copy of `lng` to `reference`. It can lie beyond 180, which keeps
// a line across the date line in one piece instead of going round the world.
const unwrap = (lng: number, reference: number): number =>
  lng - 360 * Math.round((lng - reference) / 360);

const toMercatorY = (lat: number): number => {
  const limited = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  return Math.log(Math.tan(Math.PI / 4 + (limited * RAD) / 2)) / RAD;
};

const fromMercatorY = (y: number): number =>
  (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD;

// Bends to the left of the direction of travel, so there and back are two
// separate lines. Worked out in map space, so it looks as bent at any latitude.
function getCurved(start: Position, end: Position): Position[] {
  const y0 = toMercatorY(start[1]);
  const y1 = toMercatorY(end[1]);
  // A quadratic curve reaches half way to its control point.
  const controlX = (start[0] + end[0]) / 2 - (y1 - y0) * BEND * 2;
  const controlY = (y0 + y1) / 2 + (end[0] - start[0]) * BEND * 2;
  const line: Position[] = [];
  for (let step = 1; step < STEPS; step++) {
    const t = step / STEPS;
    const u = 1 - t;
    line.push([
      u * u * start[0] + 2 * u * t * controlX + t * t * end[0],
      fromMercatorY(u * u * y0 + 2 * u * t * controlY + t * t * y1),
    ]);
  }
  return [start, ...line, end];
}

const toVector = ([lng, lat]: Position): [number, number, number] => [
  Math.cos(lat * RAD) * Math.cos(lng * RAD),
  Math.cos(lat * RAD) * Math.sin(lng * RAD),
  Math.sin(lat * RAD),
];

// The shortest way over the globe, as planes fly.
function getGreatCircle(start: Position, end: Position): Position[] {
  const a = toVector(start);
  const b = toVector(end);
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sine = Math.sin(angle);
  // The same place, or opposite sides of the earth: no single shortest way.
  if (sine < 1e-9) return [start, end];
  const line: Position[] = [start];
  for (let step = 1; step <= STEPS; step++) {
    const t = step / STEPS;
    const wa = Math.sin((1 - t) * angle) / sine;
    const wb = Math.sin(t * angle) / sine;
    const [x, y, z] = a.map((value, i) => wa * value + wb * b[i]);
    line.push([
      unwrap(Math.atan2(y, x) / RAD, line[line.length - 1][0]),
      Math.atan2(z, Math.hypot(x, y)) / RAD,
    ]);
  }
  return line;
}

export function getRouteLine(
  start: Position,
  end: Position,
  shape: RouteShape = 'Curved',
): Position[] {
  if (shape === 'Great circle') return getGreatCircle(start, end);
  const nearEnd: Position = [unwrap(end[0], start[0]), end[1]];
  return shape === 'Straight' ? [start, nearEnd] : getCurved(start, nearEnd);
}
