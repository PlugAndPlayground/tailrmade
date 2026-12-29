import {
  getNightAreas,
  getSubsolarPoint,
  readTime,
} from '../../../src/nodes/map/dayNight';
import { getRouteLine } from '../../../src/nodes/map/mapCurves';
import {
  CATEGORY_COLORS,
  DEFAULT_COLOR,
} from '../../../src/nodes/map/mapColors';
import {
  COLOR_PROPERTY,
  SIZE_PROPERTY,
  WIDTH_PROPERTY,
  getRowRoute,
  parseMapData,
} from '../../../src/nodes/map/mapData';

const isInside = (ring: number[][], lng: number, lat: number): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    )
      inside = !inside;
  }
  return inside;
};
// How many of night and the three twilights cover a place.
const darkness = (time: string, lng: number, lat: number): number =>
  getNightAreas(new Date(time)).features.filter((feature) =>
    [-360, 0, 360].some((turn) =>
      isInside(feature.geometry.coordinates[0], lng + turn, lat),
    ),
  ).length;

describe('Map day and night', () => {
  it('puts the sun overhead where it should be', () => {
    const june = getSubsolarPoint(new Date('2026-06-21T12:00Z'));
    expect(june.lat).toBeCloseTo(23.44, 1);
    // The equation of time is about -2 minutes, half a degree.
    expect(june.lng).toBeCloseTo(0.45, 0);
    const equinox = getSubsolarPoint(new Date('2026-03-20T14:46Z'));
    expect(equinox.lat).toBeCloseTo(0, 1);
  });

  it('is dark at night, light by day, and right at the poles', () => {
    expect(darkness('2026-06-21T12:00Z', 0.5, 0.5)).toBe(0);
    expect(darkness('2026-06-21T12:00Z', 179.5, 0.5)).toBe(4);
    expect(darkness('2026-06-21T12:00Z', -179.5, 0.5)).toBe(4);
    expect(darkness('2026-06-21T00:00Z', 10.5, 85.5)).toBe(0);
    expect(darkness('2026-06-21T12:00Z', 10.5, -88.5)).toBe(4);
    expect(darkness('2026-12-21T12:00Z', 10.5, 88.5)).toBe(4);
    // Oslo's midsummer midnight never gets past nautical twilight.
    expect(darkness('2026-06-21T23:20Z', 10.75, 59.91)).toBe(2);
  });

  it('agrees with the sun altitude all over the earth', () => {
    const rad = Math.PI / 180;
    for (const time of ['2026-03-20T14:46Z', '2026-08-03T05:10Z']) {
      const sun = getSubsolarPoint(new Date(time));
      for (let lat = -84.5; lat < 85; lat += 13) {
        for (let lng = -179.5; lng < 180; lng += 17) {
          const altitude =
            Math.asin(
              Math.sin(lat * rad) * Math.sin(sun.lat * rad) +
                Math.cos(lat * rad) *
                  Math.cos(sun.lat * rad) *
                  Math.cos((lng - sun.lng) * rad),
            ) / rad;
          // Within a degree of an edge the 1 degree steps may differ.
          if ([0, -6, -12, -18].some((h) => Math.abs(altitude - h) < 1)) {
            continue;
          }
          const expected = [0, -6, -12, -18].filter((h) => altitude < h).length;
          expect([time, lng, lat, darkness(time, lng, lat)]).toEqual([
            time,
            lng,
            lat,
            expected,
          ]);
        }
      }
    }
  });

  it('reads dates and Unix time, takes empty as now, refuses the rest', () => {
    const iso = '2026-06-21T12:00:00.000Z';
    const ms = Date.parse(iso);
    for (const value of [iso, ms, String(ms), ms / 1000]) {
      expect(readTime(value)?.toISOString()).toBe(iso);
    }
    for (const value of ['', '  ', undefined, null]) {
      expect(readTime(value, 5)?.getTime()).toBe(5);
    }
    expect(readTime('tomorrow')).toBeUndefined();
  });
});

describe('Map routes', () => {
  it('finds both ends, flat or nested', () => {
    const route = [
      [16.6, 48.1],
      [140.4, 35.8],
    ];
    for (const row of [
      { fromLat: 48.1, fromLng: 16.6, toLat: 35.8, toLng: 140.4 },
      {
        start_latitude: '48.1',
        start_lon: '16.6',
        end_lat: 35.8,
        end_lon: 140.4,
      },
      { from: { lat: 48.1, lng: 16.6 }, to: { lat: 35.8, lng: 140.4 } },
      // place names next to the coordinates
      {
        from: 'VIE',
        fromLat: 48.1,
        fromLng: 16.6,
        to: 'NRT',
        toLat: 35.8,
        toLng: 140.4,
      },
    ]) {
      expect(getRowRoute(row)).toEqual(route);
    }
    expect(getRowRoute({ fromLat: 48.1, fromLng: 16.6 })).toBeUndefined();
  });

  it('keeps a row with its own position a pin', () => {
    const row = {
      lat: 1,
      lng: 2,
      from: { lat: 3, lng: 4 },
      to: { lat: 5, lng: 6 },
    };
    const { geojson } = parseMapData([row]);
    expect(geojson.features[0].geometry.coordinates).toEqual([2, 1]);
  });

  it('starts and ends in place, also across the date line', () => {
    for (const shape of ['Curved', 'Great circle', 'Straight'] as const) {
      const line = getRouteLine([139.8, 35.5], [-122.4, 37.6], shape);
      expect(line[0]).toEqual([139.8, 35.5]);
      const [lng, lat] = line[line.length - 1];
      expect(lng).toBeCloseTo(237.6);
      expect(lat).toBeCloseTo(37.6);
      for (let i = 1; i < line.length; i++) {
        expect(line[i][0]).toBeGreaterThan(line[i - 1][0]);
      }
    }
  });

  it('separates there and back when curved, and goes over the top on a great circle', () => {
    const middle = (line: number[][]) => line[32];
    const there = middle(getRouteLine([0, 0], [40, 0], 'Curved'));
    const back = middle(getRouteLine([40, 0], [0, 0], 'Curved'));
    expect(there[1]).toBeGreaterThan(5);
    expect(back[1]).toBeCloseTo(-there[1]);
    const flight = getRouteLine([16.6, 48.1], [140.4, 35.8], 'Great circle');
    expect(Math.max(...flight.map(([, lat]) => lat))).toBeGreaterThan(60);
  });
});

it('keeps row values away from the map worker, which may not copy them', () => {
  const row = { lat: 1, lng: 2, run: () => {}, from: { lat: 3, lng: 4 } };
  const { geojson, rows } = parseMapData([row]);
  expect(() => structuredClone(geojson)).not.toThrow();
  expect(geojson.features[0].properties).not.toHaveProperty('from');
  expect(rows[0]).toBe(row);
});

describe('Map look', () => {
  const look = (data: unknown, options = {}) =>
    parseMapData(data, '', options).geojson.features.map((f) => f.properties);
  const at = { lat: 1, lng: 1 };

  it('uses the Color input, then the row, then Color by', () => {
    const rows = [
      { ...at, kind: 'a', color: 'blue' },
      { ...at, kind: 'b' },
      at,
    ];
    const colors = (options = {}) =>
      look(rows, options).map((p) => p[COLOR_PROPERTY]);
    expect(colors()).toEqual(['blue', DEFAULT_COLOR, DEFAULT_COLOR]);
    const color = { r: 1, g: 2, b: 3, a: 1 };
    expect(colors({ color })[1]).toBe('rgba(1, 2, 3, 1)');
    expect(colors({ colorBy: 'kind' })).toEqual([
      CATEGORY_COLORS[0],
      CATEGORY_COLORS[1],
      DEFAULT_COLOR,
    ]);
  });

  it('makes numbers a gradient, also when they come as text', () => {
    const colors = look(
      ['0', '5', '10'].map((value) => ({ ...at, value })),
      { colorBy: 'value' },
    ).map((p) => p[COLOR_PROPERTY]);
    expect(colors).toEqual([
      'rgb(254, 217, 118)',
      'rgb(240, 90, 60)',
      'rgb(128, 0, 80)',
    ]);
  });

  it('reads width and size, and ignores what is not a number', () => {
    const [set, unset] = look([
      { ...at, width: '6', Size: 1000 },
      { ...at, width: 'wide' },
    ]);
    expect([set[WIDTH_PROPERTY], set[SIZE_PROPERTY]]).toEqual([6, 100]);
    expect([unset[WIDTH_PROPERTY], unset[SIZE_PROPERTY]]).toEqual([2.5, 7]);
  });
});
