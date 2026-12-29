// Turns what arrives on the Map node's Data input into GeoJSON the map can
// draw, and keeps a way back to the original row for "Clicked feature".
// No MapLibre imports: the node loads MapLibre lazily, and tests run this
// without a browser.

import { DEFAULT_COLOR, getColorsByValue, toCssColor } from './mapColors';
import { Position, RouteShape, getRouteLine } from './mapCurves';

export const OPENFREEMAP_BRIGHT = 'https://tiles.openfreemap.org/styles/bright';

// Each drawn feature carries only its row's index, label and look, in these
// properties. The row's own values stay out: the map copies features to a
// worker, and one value it cannot copy would make it drop all the data.
export const ROW_INDEX_PROPERTY = '__tmRow';
export const LABEL_PROPERTY = '__tmLabel';
export const COLOR_PROPERTY = '__tmColor';
export const DEFAULT_COLOR_PROPERTY = '__tmDefaultColor';
export const WIDTH_PROPERTY = '__tmWidth';
export const SIZE_PROPERTY = '__tmSize';

export const DEFAULT_LINE_WIDTH = 2.5;
export const DEFAULT_PIN_SIZE = 7;
const MAX_PIXELS = 100;

const LAT_KEYS = ['lat', 'latitude'];
const LNG_KEYS = ['lng', 'lon', 'long', 'longitude'];

// Written fromLat, from_lat, startLatitude and so on.
const START_KEYS = ['from', 'start', 'origin', 'source'];
const END_KEYS = ['to', 'end', 'destination', 'dest', 'target'];

export interface MapFeatureCollection {
  type: 'FeatureCollection';
  features: any[];
}

export interface MapData {
  geojson: MapFeatureCollection;
  // What Clicked feature returns for each feature, by ROW_INDEX_PROPERTY.
  rows: unknown[];
  // Field names Label can pick from.
  fields: string[];
}

export interface MapDataOptions {
  // The field Color by picked. It goes before a row's own color.
  colorBy?: string;
  // What features without a color of their own get.
  color?: unknown;
  routeShape?: RouteShape;
}

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const toNumber = (value: unknown): number | undefined => {
  const number =
    typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number)
    ? number
    : undefined;
};

// Field names are matched without regard to case: Lat, LAT and lat all work.
const findKey = (
  row: Record<string, any>,
  candidates: string[],
): string | undefined =>
  Object.keys(row).find((key) => candidates.includes(key.toLowerCase()));

export function getRowPosition(row: unknown): Position | undefined {
  if (!isObject(row)) return undefined;
  const latKey = findKey(row, LAT_KEYS);
  const lngKey = findKey(row, LNG_KEYS);
  if (!latKey || !lngKey) return undefined;
  return toPosition(row[latKey], row[lngKey]);
}

function toPosition(
  latValue: unknown,
  lngValue: unknown,
): Position | undefined {
  const lat = toNumber(latValue);
  const lng = toNumber(lngValue);
  if (lat === undefined || lng === undefined) return undefined;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return [lng, lat];
}

function getRouteEnd(
  row: Record<string, any>,
  prefixes: string[],
): Position | undefined {
  const values = new Map(
    Object.entries(row).map(([key, value]) => [
      key.toLowerCase().replace(/[^a-z]/g, ''),
      value,
    ]),
  );
  for (const prefix of prefixes) {
    // {from: {lat, lng}} or {fromLat, fromLng}
    const nested = getRowPosition(values.get(prefix));
    if (nested) return nested;
    const pick = (keys: string[]) =>
      keys.map((key) => values.get(prefix + key)).find((v) => v !== undefined);
    const flat = toPosition(pick(LAT_KEYS), pick(LNG_KEYS));
    if (flat) return flat;
  }
  return undefined;
}

// Both ends of a row that describes a route rather than a place.
export function getRowRoute(row: unknown): [Position, Position] | undefined {
  if (!isObject(row)) return undefined;
  const start = getRouteEnd(row, START_KEYS);
  const end = start && getRouteEnd(row, END_KEYS);
  return start && end ? [start, end] : undefined;
}

const readPixels = (
  properties: Record<string, any>,
  name: string,
  fallback: number,
): number => {
  const key = findKey(properties, [name]);
  const value = key === undefined ? undefined : toNumber(properties[key]);
  return value === undefined
    ? fallback
    : Math.max(0, Math.min(MAX_PIXELS, value));
};

const GEOMETRY_TYPES = new Set([
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
  'GeometryCollection',
]);

const isGeometry = (value: unknown): boolean =>
  isObject(value) && GEOMETRY_TYPES.has(value.type);

// A fresh object for the same reason. The coordinates are not copied.
const toPlainGeometry = (geometry: any): any =>
  geometry.type === 'GeometryCollection'
    ? {
        type: geometry.type,
        geometries: (geometry.geometries ?? []).map(toPlainGeometry),
      }
    : { type: geometry.type, coordinates: geometry.coordinates };

const isFeature = (value: unknown): boolean =>
  isObject(value) &&
  value.type === 'Feature' &&
  (value.geometry === null || isGeometry(value.geometry));

const labelText = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

// GeoJSON (a FeatureCollection, a Feature, a geometry, or an array of
// features) or rows with lat/lng fields, such as Table or CSV output. Rows with
// a start and an end position become a line between them.
export function parseMapData(
  data: unknown,
  labelField = '',
  { colorBy = '', color, routeShape }: MapDataOptions = {},
): MapData {
  const defaultColor = toCssColor(color) ?? DEFAULT_COLOR;
  const features: any[] = [];
  const rows: unknown[] = [];
  const colorValues: unknown[] = [];
  const fields = new Set<string>();

  const addFeature = (
    geometry: unknown,
    properties: Record<string, any>,
    row: unknown,
  ) => {
    if (!geometry) return;
    Object.keys(properties).forEach((key) => fields.add(key));
    const colorKey = findKey(properties, ['color', 'colour']);
    features.push({
      type: 'Feature',
      geometry: toPlainGeometry(geometry),
      properties: {
        [ROW_INDEX_PROPERTY]: rows.length,
        [LABEL_PROPERTY]: labelField ? labelText(properties[labelField]) : '',
        [COLOR_PROPERTY]:
          (colorKey && toCssColor(properties[colorKey])) || defaultColor,
        // Used when the row's color is not one the map can read.
        [DEFAULT_COLOR_PROPERTY]: defaultColor,
        [WIDTH_PROPERTY]: readPixels(properties, 'width', DEFAULT_LINE_WIDTH),
        [SIZE_PROPERTY]: readPixels(properties, 'size', DEFAULT_PIN_SIZE),
      },
    });
    rows.push(row);
    if (colorBy) colorValues.push(properties[colorBy]);
  };

  const addItem = (item: unknown) => {
    if (isFeature(item)) {
      const feature = item as Record<string, any>;
      addFeature(
        feature.geometry,
        isObject(feature.properties) ? feature.properties : {},
        feature,
      );
    } else if (isGeometry(item)) {
      addFeature(item, {}, item);
    } else {
      // A row with its own position stays a pin.
      const position = getRowPosition(item);
      const route = position ? undefined : getRowRoute(item);
      if (position || route) {
        addFeature(
          route
            ? {
                type: 'LineString',
                coordinates: getRouteLine(route[0], route[1], routeShape),
              }
            : { type: 'Point', coordinates: position },
          item as Record<string, any>,
          item,
        );
      }
    }
  };

  if (Array.isArray(data)) {
    data.forEach(addItem);
  } else if (isObject(data) && data.type === 'FeatureCollection') {
    (Array.isArray(data.features) ? data.features : []).forEach(addItem);
  } else {
    addItem(data);
  }

  if (colorBy) {
    getColorsByValue(colorValues).forEach((value, i) => {
      features[i].properties[COLOR_PROPERTY] = value ?? defaultColor;
    });
  }

  return {
    geojson: { type: 'FeatureCollection', features },
    rows,
    fields: [...fields].sort(),
  };
}

// Every position in a geometry, however deeply its coordinates are nested.
function collectPositions(geometry: any, into: Position[]): void {
  if (!isObject(geometry)) return;
  if (geometry.type === 'GeometryCollection') {
    (geometry.geometries ?? []).forEach((child: any) =>
      collectPositions(child, into),
    );
    return;
  }
  const visit = (coordinates: unknown): void => {
    if (!Array.isArray(coordinates)) return;
    if (typeof coordinates[0] === 'number') {
      const [lng, lat] = coordinates as number[];
      if (Number.isFinite(lng) && Number.isFinite(lat)) into.push([lng, lat]);
      return;
    }
    coordinates.forEach(visit);
  };
  visit(geometry.coordinates);
}

// [[west, south], [east, north]], or undefined when there is nothing to show.
export function getBounds(
  geojson: MapFeatureCollection,
): [Position, Position] | undefined {
  const positions: Position[] = [];
  geojson.features.forEach((feature) =>
    collectPositions(feature.geometry, positions),
  );
  if (!positions.length) return undefined;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of positions) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [
    [west, south],
    [east, north],
  ];
}

// The Center input is a 2D vector: x is longitude, y is latitude.
export function readCenter(value: unknown): Position {
  const lng = isObject(value) ? toNumber(value.x) : undefined;
  const lat = isObject(value) ? toNumber(value.y) : undefined;
  return [
    Math.max(-180, Math.min(180, lng ?? 0)),
    Math.max(-85, Math.min(85, lat ?? 0)),
  ];
}

// The map ignores a Center or Zoom equal to where it already is, so View can
// be wired back into them without the map moving itself in a loop.
export function isSameView(
  a: { center: Position; zoom: number },
  b: { center: Position; zoom: number },
): boolean {
  const precision = 1e-6;
  return (
    Math.abs(a.center[0] - b.center[0]) < precision &&
    Math.abs(a.center[1] - b.center[1]) < precision &&
    Math.abs(a.zoom - b.zoom) < 1e-3
  );
}
