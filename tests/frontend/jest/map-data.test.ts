import {
  LABEL_PROPERTY,
  ROW_INDEX_PROPERTY,
  getBounds,
  getRowPosition,
  isSameView,
  parseMapData,
  readCenter,
} from '../../../src/nodes/map/mapData';

describe('Map node data', () => {
  it('turns rows with lat/lng fields into points, whatever the field case', () => {
    const rows = [
      { name: 'Vienna', lat: 48.2, lng: 16.37 },
      { Name: 'Zurich', Latitude: '47.37', LON: '8.54' },
      { name: 'Nowhere' },
      { name: 'Off the globe', lat: 120, lng: 0 },
    ];
    const { geojson, rows: kept, fields } = parseMapData(rows, 'name');
    expect(geojson.features.map((f) => f.geometry.coordinates)).toEqual([
      [16.37, 48.2],
      [8.54, 47.37],
    ]);
    expect(kept).toEqual([rows[0], rows[1]]);
    expect(fields).toEqual(['LON', 'Latitude', 'Name', 'lat', 'lng', 'name']);
    expect(geojson.features[0].properties[LABEL_PROPERTY]).toBe('Vienna');
    expect(geojson.features[1].properties[LABEL_PROPERTY]).toBe('');
    expect(geojson.features[1].properties[ROW_INDEX_PROPERTY]).toBe(1);
  });

  it('accepts GeoJSON collections, features and bare geometries', () => {
    const feature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [1, 2] },
      properties: { title: 'A' },
    };
    const line = {
      type: 'LineString',
      coordinates: [
        [0, 0],
        [3, 4],
      ],
    };
    const collection = parseMapData(
      { type: 'FeatureCollection', features: [feature] },
      'title',
    );
    expect(collection.rows).toEqual([feature]);
    expect(collection.geojson.features[0].properties).toMatchObject({
      title: 'A',
      [LABEL_PROPERTY]: 'A',
    });
    expect(parseMapData(feature).rows).toEqual([feature]);
    expect(parseMapData(line).geojson.features[0].geometry).toBe(line);
    expect(parseMapData([feature, line]).rows).toHaveLength(2);
  });

  it('ignores data it cannot place', () => {
    for (const data of [undefined, null, 'text', 42, {}, [1, 2], { lat: 1 }]) {
      expect(parseMapData(data).geojson.features).toEqual([]);
    }
    expect(getRowPosition({ lat: 'x', lng: 1 })).toBeUndefined();
  });

  it('fits bounds around nested coordinates', () => {
    const { geojson } = parseMapData([
      { lat: 10, lng: -5 },
      {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [20, 0],
            [20, -3],
            [0, 0],
          ],
        ],
      },
    ]);
    expect(getBounds(geojson)).toEqual([
      [-5, -3],
      [20, 10],
    ]);
    expect(getBounds(parseMapData([]).geojson)).toBeUndefined();
  });

  it('reads Center as x = longitude, y = latitude, within range', () => {
    expect(readCenter({ x: 16.37, y: 48.2 })).toEqual([16.37, 48.2]);
    expect(readCenter({ x: 400, y: -100 })).toEqual([180, -85]);
    expect(readCenter(undefined)).toEqual([0, 0]);
  });

  it('treats a view it already shows as the same, so View → Center does not loop', () => {
    const view = { center: [16.37, 48.2] as [number, number], zoom: 4 };
    expect(isSameView(view, { center: [16.37, 48.2], zoom: 4 })).toBe(true);
    expect(isSameView(view, { center: [16.38, 48.2], zoom: 4 })).toBe(false);
    expect(isSameView(view, { center: [16.37, 48.2], zoom: 5 })).toBe(false);
  });
});
