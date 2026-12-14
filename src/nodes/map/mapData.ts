// Turns what arrives on the Map node's Data input into GeoJSON the map can
// draw, and keeps a way back to the original row for "Clicked feature".
// No MapLibre imports: the node loads MapLibre lazily, and tests run this
// without a browser.

export const OPENFREEMAP_LIBERTY =
  'https://tiles.openfreemap.org/styles/liberty';

// Each drawn feature carries its row's index and label in these properties.
export const ROW_INDEX_PROPERTY = '__tmRow';
export const LABEL_PROPERTY = '__tmLabel';

const LAT_KEYS = ['lat', 'latitude'];
const LNG_KEYS = ['lng', 'lon', 'long', 'longitude'];

type Position = [number, number];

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
  const lat = toNumber(row[latKey]);
  const lng = toNumber(row[lngKey]);
  if (lat === undefined || lng === undefined) return undefined;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return [lng, lat];
}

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

const isFeature = (value: unknown): boolean =>
  isObject(value) &&
  value.type === 'Feature' &&
  (value.geometry === null || isGeometry(value.geometry));

const labelText = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

// GeoJSON (a FeatureCollection, a Feature, a geometry, or an array of
// features) or rows with lat/lng fields, such as Table or CSV output.
export function parseMapData(data: unknown, labelField = ''): MapData {
  const features: any[] = [];
  const rows: unknown[] = [];
  const fields = new Set<string>();

  const addFeature = (
    geometry: unknown,
    properties: Record<string, any>,
    row: unknown,
  ) => {
    if (!geometry) return;
    Object.keys(properties).forEach((key) => fields.add(key));
    features.push({
      type: 'Feature',
      geometry,
      properties: {
        ...properties,
        [ROW_INDEX_PROPERTY]: rows.length,
        [LABEL_PROPERTY]: labelField ? labelText(properties[labelField]) : '',
      },
    });
    rows.push(row);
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
      const position = getRowPosition(item);
      if (position) {
        addFeature(
          { type: 'Point', coordinates: position },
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
