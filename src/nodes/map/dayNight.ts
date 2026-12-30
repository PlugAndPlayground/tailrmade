// The night side of the earth for a moment in time, calculated here so the
// map needs no extra service.
import type { MapFeatureCollection } from './mapData';

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const J2000_MS = Date.UTC(2000, 0, 1, 12);

// Night, then civil, nautical and astronomical twilight: one area per sun
// altitude. Drawn on top of each other they darken gradually, like dusk.
const SUN_ALTITUDES = [0, -6, -12, -18];

// Empty means now. Numbers are Unix time, in seconds or milliseconds.
// Undefined when the text is not a date.
export function readTime(value: unknown, now = Date.now()): Date | undefined {
  if (value === undefined || value === null) return new Date(now);
  const text =
    value instanceof Date ? value.toISOString() : String(value).trim();
  if (!text) return new Date(now);
  let time: number;
  if (/^-?\d{9,}(\.\d+)?$/.test(text)) {
    const number = Number(text);
    time = Math.abs(number) < 1e11 ? number * 1000 : number;
  } else {
    time = Date.parse(text);
  }
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

// Where the sun stands straight overhead (Astronomical Almanac's low-precision
// formula, good to about 0.01 degrees this century).
export function getSubsolarPoint(date: Date): { lat: number; lng: number } {
  const days = (date.getTime() - J2000_MS) / DAY_MS;
  const meanLongitude = 280.46 + 0.9856474 * days;
  const anomaly = (357.528 + 0.9856003 * days) * RAD;
  const longitude =
    (meanLongitude + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) *
    RAD;
  const obliquity = (23.439 - 0.0000004 * days) * RAD;
  const rightAscension =
    Math.atan2(Math.cos(obliquity) * Math.sin(longitude), Math.cos(longitude)) /
    RAD;
  const siderealTime = 280.46061837 + 360.98564736629 * days;
  const lng = rightAscension - siderealTime;
  return {
    lat: Math.asin(Math.sin(obliquity) * Math.sin(longitude)) / RAD,
    lng: ((((lng + 180) % 360) + 360) % 360) - 180,
  };
}

// The latitudes on one meridian where the sun is lower than `altitude`.
function getDarkLatitudes(
  sun: { lat: number; lng: number },
  lng: number,
  altitude: number,
): [number, number] | undefined {
  // sin(altitude) = a sin(lat) + b cos(lat) = r cos(lat - brightest)
  const a = Math.sin(sun.lat * RAD);
  const b = Math.cos(sun.lat * RAD) * Math.cos((lng - sun.lng) * RAD);
  const r = Math.hypot(a, b);
  const ratio = r === 0 ? 0 : Math.sin(altitude * RAD) / r;
  if (ratio <= -1) return undefined;
  const brightest = Math.atan2(a, b);
  const halfWidth = Math.PI - Math.acos(Math.min(1, ratio));
  const darkest = brightest > 0 ? brightest - Math.PI : brightest + Math.PI;
  const south = Math.max(-Math.PI / 2, darkest - halfWidth);
  const north = Math.min(Math.PI / 2, darkest + halfWidth);
  return south < north ? [south / RAD, north / RAD] : undefined;
}

export function getNightAreas(date: Date): MapFeatureCollection {
  const sun = getSubsolarPoint(date);
  const midnight = sun.lng + 180;
  const features = SUN_ALTITUDES.map((altitude) => {
    const northEdge: [number, number][] = [];
    const southEdge: [number, number][] = [];
    // Centered on midnight, so the dark meridians are always one run.
    for (let offset = -180; offset <= 180; offset++) {
      const lng = midnight + offset;
      const dark = getDarkLatitudes(sun, lng, altitude);
      if (!dark) continue;
      southEdge.push([lng, dark[0]]);
      northEdge.push([lng, dark[1]]);
    }
    return {
      type: 'Feature',
      properties: { altitude },
      geometry: {
        type: 'Polygon',
        coordinates: [[...southEdge, ...northEdge.reverse(), southEdge[0]]],
      },
    };
  });
  return { type: 'FeatureCollection', features };
}
