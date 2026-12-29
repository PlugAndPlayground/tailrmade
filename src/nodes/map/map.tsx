import React, { useEffect, useMemo, useRef, useState } from 'react';
import type * as MapLibre from 'maplibre-gl';
import HybridNode2 from '../../classes/HybridNode2';
import FlowLogic from '../../classes/FlowLogic';
import { WidgetStatusOverlay } from '../../components/WidgetStatusOverlay';
import Socket from '../../classes/SocketClass';
import {
  NodeExecutionError,
  NodeExecutionWarning,
  PNPStatus,
  PNPSuccess,
} from '../../classes/ErrorClass';
import {
  DynamicContentRisk,
  NetworkRisk,
  NodeRisk,
} from '../../classes/NodeRisk';
import { TRgba } from '../../utils/color';
import { SOCKET_TYPE, TRIGGER_TYPE_OPTIONS } from '../../utils/constants';
import { WidgetContentProps } from '../../utils/interfaces';
import { BooleanType } from '../datatypes/booleanType';
import { ColorType } from '../datatypes/colorType';
import { DynamicEnumType } from '../datatypes/dynamicEnumType';
import { EnumType } from '../datatypes/enumType';
import { JSONType } from '../datatypes/jsonType';
import { NumberType } from '../datatypes/numberType';
import { StringType } from '../datatypes/stringType';
import { TriggerType } from '../datatypes/triggerType';
import { TwoDVectorType } from '../datatypes/twoDVectorType';
import {
  COLOR_PROPERTY,
  DEFAULT_COLOR_PROPERTY,
  LABEL_PROPERTY,
  MapData,
  OPENFREEMAP_BRIGHT,
  ROW_INDEX_PROPERTY,
  SIZE_PROPERTY,
  WIDTH_PROPERTY,
  getBounds,
  parseMapData,
  readCenter,
} from './mapData';
import { getNightAreas, readTime } from './dayNight';
import { DEFAULT_COLOR, toCssColor } from './mapColors';
import { ROUTE_SHAPES } from './mapCurves';
import { loadMapLibre } from './loadMapLibre';
import { MapCamera } from './mapCamera';

const styleURLName = 'Style URL';
const dataName = 'Data';
const labelName = 'Label';
const colorName = 'Color';
const colorByName = 'Color by';
const routeShapeName = 'Route shape';
const projectionName = 'Projection';
const dayNightName = 'Day and night';
const timeName = 'Time';
const centerName = 'Center';
const zoomName = 'Zoom';
const flyToName = 'Fly to';
const fitToDataName = 'Fit to data';
const interactiveName = 'Interactive';

const clickedPointName = 'Clicked point';
const clickedFeatureName = 'Clicked feature';
const viewName = 'View';

const SOURCE_ID = 'tm-data';
const LAYER_IDS = {
  fill: 'tm-data-fill',
  line: 'tm-data-line',
  point: 'tm-data-point',
  label: 'tm-data-label',
  lineLabel: 'tm-data-line-label',
} as const;
const NIGHT_ID = 'tm-night';
const NIGHT_COLOR = '#0b1736';
// Per area. Night and the three twilights lie on top of each other, so deep
// night ends up a little under half dark.
const NIGHT_OPACITY = 0.14;
// The shadow moves a quarter of a degree in this time.
const NIGHT_REFRESH_MS = 60_000;
const PROJECTIONS = ['Flat', 'Globe'] as const;
const SPACE_COLOR = '#1b2440';
const FIT_PADDING = 40;
const FIT_MAX_ZOOM = 15;

const defaultData = [
  { name: 'Vienna', lat: 48.2082, lng: 16.3738 },
  { name: 'Zurich', lat: 47.3769, lng: 8.5417 },
  { name: 'Berlin', lat: 52.52, lng: 13.405 },
];

type MapCommand = 'flyTo' | 'fitToData';

export class GeoMap extends HybridNode2 {
  // Fly to and Fit to data reach every open view of this node: the canvas and
  // each UI page it is on.
  public readonly commands = new EventTarget();

  public getName(): string {
    return 'Map';
  }

  public getDescription(): string {
    return 'Interactive world map (OpenStreetMap) that shows places, locations and GPS coordinates (lat/lng or GeoJSON) as pins, markers, lines or areas, curved routes between places, flat or as a globe, and day and night. Clicks and the current view come out as values.';
  }

  public getTags(): string[] {
    return ['Map', 'Widget'].concat(super.getTags());
  }

  public getDefaultNodeWidth(): number {
    return 500;
  }

  public getDefaultNodeHeight(): number {
    return 400;
  }

  public getDocs(): string {
    return `Shows an interactive map. Connect "ReactUI" to a UI page to show it in
an app. On the canvas, double-click the node to pan and zoom.

## Data
Either GeoJSON (a FeatureCollection, a Feature, a geometry or an array of
features) or rows with latitude and longitude fields, such as Table or CSV
output: [{"name":"Vienna","lat":48.2,"lng":16.37}]. The fields may be called
lat/latitude and lng/lon/long/longitude, in any case. Rows without a valid
position are skipped. "Label" picks the field written next to each pin.

## Routes
A row with a start and an end draws a line between them, such as a flight:
[{"name":"OS51","fromLat":48.1,"fromLng":16.6,"toLat":35.8,"toLng":140.4}] or
[{"from":{"lat":48.1,"lng":16.6},"to":{"lat":35.8,"lng":140.4}}]. The start may
be called from/start/origin/source and the end to/end/destination/dest/target.
A row that also has its own lat and lng is a pin. "Route shape" is Curved,
Great circle (the shortest way over the globe) or Straight. Pins and routes can
be mixed in one list.

## Look
"Color" is used for everything without a color of its own. "Color by" picks a
field to color by: numbers become a gradient from yellow (lowest) over red to
purple (highest), other values get one color each, repeating after six. A row,
or a GeoJSON feature's properties, can also set its own look: "color" (any CSS
color), "width" (line width in pixels) and "size" (pin radius in pixels).
"Color by" goes before a row's own color.

## Globe
"Projection" is Flat or Globe. The globe turns into the flat map by itself when
zoomed in; use a Zoom of about 1 to see it whole. At the same Zoom it gets
larger towards the poles. For routes on a globe, set
"Route shape" to Great circle. Clicks beside the globe are ignored, and
"Fit to data" cannot show places on opposite sides at once.

## Day and night
"Day and night" shades the part of the earth where it is night, with twilight
in between. "Time" is the moment to show: a date such as 2026-06-21T12:00Z, or
Unix time. End it with Z for UTC, otherwise it is read in the viewer's time
zone. Empty shows the current time and keeps up with it.

## View
"Center" is a 2D vector with x = longitude and y = latitude. Changing Center
or Zoom moves the map; trigger "Fly to" to animate there instead, or
"Fit to data" to show every feature. "View" can be wired back into Center and
Zoom: the map ignores a view it is already showing, so this does not loop.
"Interactive" off locks the map: no panning, zooming or clicking.

## Outputs
"Clicked point" is {lat, lng} of the last click. "Clicked feature" is the data
row (or GeoJSON feature) of the last clicked pin or shape. "View" is
{center: {lat, lng}, zoom, bounds: {west, south, east, north}}.

## Map style
"Style URL" points to a MapLibre style. The default is OpenFreeMap's
"bright" style: free, no API key, data from OpenStreetMap. Other free or paid
providers (MapTiler, Stadia, Maptoolkit, a self-hosted style) work the same
way. The map's attribution stays visible.`;
  }

  public getRisks(): NodeRisk[] {
    const style = this.getStaticInputData(styleURLName);
    if (!style.known) return [new DynamicContentRisk()];
    // The style names the tile, font and icon servers it loads from. The
    // review can only see the style's own address.
    return [new NetworkRisk(style.value, undefined, 'info')];
  }

  // A map is something to look at even with nothing wired to its outputs.
  public getSeemsUnused(): boolean {
    return false;
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(
        SOCKET_TYPE.IN,
        styleURLName,
        new StringType(),
        OPENFREEMAP_BRIGHT,
        false,
      ),
      new Socket(SOCKET_TYPE.IN, dataName, new JSONType(), defaultData, true),
      new Socket(SOCKET_TYPE.IN, labelName, this.getFieldType(), 'name', false),
      new Socket(
        SOCKET_TYPE.IN,
        colorName,
        new ColorType(),
        TRgba.fromString(DEFAULT_COLOR),
        false,
      ),
      new Socket(SOCKET_TYPE.IN, colorByName, this.getFieldType(), '', false),
      new Socket(
        SOCKET_TYPE.IN,
        routeShapeName,
        new EnumType(ROUTE_SHAPES.map((text) => ({ text }))),
        ROUTE_SHAPES[0],
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        projectionName,
        new EnumType(
          PROJECTIONS.map((text) => ({ text })),
          undefined,
          true,
        ),
        PROJECTIONS[0],
        false,
      ),
      new Socket(SOCKET_TYPE.IN, dayNightName, new BooleanType(), false, false),
      new Socket(SOCKET_TYPE.IN, timeName, new StringType(), '', false),
      new Socket(
        SOCKET_TYPE.IN,
        centerName,
        new TwoDVectorType(),
        { x: 12, y: 50 },
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        zoomName,
        new NumberType(false, 0, 22, 0.1),
        4,
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        flyToName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'flyTo'),
        0,
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        fitToDataName,
        new TriggerType(TRIGGER_TYPE_OPTIONS[0].text, 'fitToData'),
        0,
        false,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        interactiveName,
        new BooleanType(),
        true,
        false,
      ),
      new Socket(SOCKET_TYPE.OUT, clickedPointName, new JSONType(), {}),
      new Socket(SOCKET_TYPE.OUT, clickedFeatureName, new JSONType(), {}),
      new Socket(SOCKET_TYPE.OUT, viewName, new JSONType(), {}),
    ];
  }

  private getFieldType(): DynamicEnumType {
    return new DynamicEnumType(
      () => [
        { text: '(none)', value: '' },
        ...this.getFieldNames().map((name) => ({ text: name, value: name })),
      ],
      () => {},
    );
  }

  // What the node shows once the map itself is fine.
  public getReadyStatus(): PNPStatus {
    const time = this.getInputData(timeName);
    return this.getInputData(dayNightName) && !readTime(time)
      ? new NodeExecutionWarning(
          `Time "${time}" is not a date, so day and night is not shown. Use for example 2026-06-21T12:00Z.`,
        )
      : new PNPSuccess();
  }

  protected async onExecute(input: any, output: any): Promise<void> {
    await super.onExecute(input, output);
    const status = this.getReadyStatus();
    if (status instanceof NodeExecutionWarning) this.setStatus(status);
  }

  private getFieldNames(): string[] {
    return parseMapData(this.getInputData(dataName)).fields;
  }

  // Called by the Fly to and Fit to data triggers.
  flyTo = async (): Promise<void> => {
    this.commands.dispatchEvent(new Event('flyTo' satisfies MapCommand));
  };

  fitToData = async (): Promise<void> => {
    this.commands.dispatchEvent(new Event('fitToData' satisfies MapCommand));
  };

  // Runs only what depends on the outputs that changed: a click must not
  // re-run nodes that only read the View.
  public async sendOutputs(values: Record<string, unknown>): Promise<void> {
    const names = Object.keys(values);
    for (const name of names) this.setOutputData(name, values[name]);
    const dependents = new Set(
      names.flatMap((name) =>
        (this.getOutputSocketByName(name)?.links ?? [])
          .map((link) => link.getTarget().getNode())
          .filter((node) => node.updateBehaviour.update),
      ),
    );
    await FlowLogic.executeOptimizedChainBatch([...dependents]);
  }

  getWidgetContent(props: WidgetContentProps): React.ReactElement {
    return <MapView {...props} />;
  }
}

type MapLibreModule = Awaited<ReturnType<typeof loadMapLibre>>;

function describeView(map: MapLibre.Map) {
  const center = map.getCenter();
  const bounds = map.getBounds();
  return {
    center: { lat: center.lat, lng: center.lng },
    zoom: map.getZoom(),
    bounds: {
      west: bounds.getWest(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      north: bounds.getNorth(),
    },
  };
}

// Set again after every style change, since a style brings its own.
function showProjection(map: MapLibre.Map, globe: boolean): void {
  map.setProjection({ type: globe ? 'globe' : 'mercator' });
}

// Beside the globe the map reports the nearest point on its edge, which is not
// drawn where the click was.
function isOnMap(map: MapLibre.Map, event: MapLibre.MapMouseEvent): boolean {
  return map.project(event.lngLat).dist(event.point) < 2;
}

// Below the data, so pins and routes stay bright at night.
function showNight(map: MapLibre.Map, date: Date | undefined): void {
  if (!date) {
    if (map.getLayer(NIGHT_ID)) map.removeLayer(NIGHT_ID);
    if (map.getSource(NIGHT_ID)) map.removeSource(NIGHT_ID);
    return;
  }
  const data = getNightAreas(date) as any;
  const source = map.getSource(NIGHT_ID) as MapLibre.GeoJSONSource | undefined;
  if (source) {
    void source.setData(data);
    return;
  }
  map.addSource(NIGHT_ID, { type: 'geojson', data });
  map.addLayer(
    {
      id: NIGHT_ID,
      type: 'fill',
      source: NIGHT_ID,
      paint: {
        'fill-color': NIGHT_COLOR,
        'fill-opacity': NIGHT_OPACITY,
        // Its outline would show as a line along midnight.
        'fill-antialias': false,
      },
    },
    map.getLayer(LAYER_IDS.fill) ? LAYER_IDS.fill : undefined,
  );
}

// Pins, lines and areas on top of the style. Called again after every style
// change, since setStyle drops the layers that were added.
function addDataLayers(map: MapLibre.Map, mapData: MapData): void {
  if (!map.getSource(SOURCE_ID)) {
    map.addSource(SOURCE_ID, { type: 'geojson', data: mapData.geojson });
  }
  const polygon: MapLibre.FilterSpecification = [
    'any',
    ['==', ['geometry-type'], 'Polygon'],
    ['==', ['geometry-type'], 'MultiPolygon'],
  ];
  const line: MapLibre.FilterSpecification = [
    'any',
    ['==', ['geometry-type'], 'LineString'],
    ['==', ['geometry-type'], 'MultiLineString'],
  ];
  const point: MapLibre.FilterSpecification = [
    'any',
    ['==', ['geometry-type'], 'Point'],
    ['==', ['geometry-type'], 'MultiPoint'],
  ];
  const color: MapLibre.ExpressionSpecification = [
    'to-color',
    ['get', COLOR_PROPERTY],
    ['get', DEFAULT_COLOR_PROPERTY],
    DEFAULT_COLOR,
  ];
  const layers: MapLibre.AddLayerObject[] = [
    {
      id: LAYER_IDS.fill,
      type: 'fill',
      source: SOURCE_ID,
      filter: polygon,
      paint: { 'fill-color': color, 'fill-opacity': 0.25 },
    },
    {
      id: LAYER_IDS.line,
      type: 'line',
      source: SOURCE_ID,
      filter: ['any', polygon, line],
      paint: { 'line-color': color, 'line-width': ['get', WIDTH_PROPERTY] },
    },
    {
      id: LAYER_IDS.point,
      type: 'circle',
      source: SOURCE_ID,
      filter: point,
      paint: {
        'circle-color': color,
        'circle-radius': ['get', SIZE_PROPERTY],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
      },
    },
  ];
  // Text needs the style's fonts; a style without any cannot draw labels.
  if (map.getStyle().glyphs) {
    const layout: MapLibre.SymbolLayerSpecification['layout'] = {
      'text-field': ['get', LABEL_PROPERTY],
      'text-font': ['Noto Sans Regular'],
      'text-size': 13,
      'text-optional': true,
    };
    const paint = {
      'text-color': '#222222',
      'text-halo-color': '#ffffff',
      'text-halo-width': 1.5,
    };
    layers.push(
      {
        id: LAYER_IDS.label,
        type: 'symbol',
        source: SOURCE_ID,
        filter: ['any', polygon, point],
        layout: { ...layout, 'text-offset': [0, 1.1], 'text-anchor': 'top' },
        paint,
      },
      {
        id: LAYER_IDS.lineLabel,
        type: 'symbol',
        source: SOURCE_ID,
        filter: line,
        layout: {
          ...layout,
          'symbol-placement': 'line-center',
          'text-offset': [0, -0.9],
        },
        paint,
      },
    );
  }
  for (const layer of layers) {
    if (!map.getLayer(layer.id)) map.addLayer(layer);
  }
}

function setInteractive(map: MapLibre.Map, interactive: boolean): void {
  for (const handler of [
    map.dragPan,
    map.scrollZoom,
    map.boxZoom,
    map.dragRotate,
    map.keyboard,
    map.doubleClickZoom,
    map.touchZoomRotate,
    map.touchPitch,
  ]) {
    if (interactive) handler.enable();
    else handler.disable();
  }
}

function MapView(props: WidgetContentProps) {
  const node = props.node as unknown as GeoMap;
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre.Map>(undefined);
  const cameraRef = useRef<MapCamera>(undefined);
  const appliedStyle = useRef<string>(undefined);
  const [library, setLibrary] = useState<MapLibreModule>();
  const [message, setMessage] = useState('Loading map...');
  const [loaded, setLoaded] = useState(false);
  const styleReady = useRef(false);

  const styleURL: string = props[styleURLName] || OPENFREEMAP_BRIGHT;
  const center = readCenter(props[centerName]);
  const zoom = Number.isFinite(props[zoomName]) ? props[zoomName] : 0;
  const mapData = useMemo(
    () =>
      parseMapData(props[dataName], props[labelName], {
        colorBy: props[colorByName],
        color: props[colorName],
        routeShape: props[routeShapeName],
      }),
    [
      props[dataName],
      props[labelName],
      props[colorByName],
      toCssColor(props[colorName]),
      props[routeShapeName],
    ],
  );
  const mapDataRef = useRef(mapData);
  mapDataRef.current = mapData;
  const globe = props[projectionName] === 'Globe';
  const globeRef = useRef(globe);
  globeRef.current = globe;
  const dayNight = props[dayNightName] === true;
  const time = props[timeName];
  const getNightTime = () => (dayNight ? readTime(time) : undefined);
  const getNightTimeRef = useRef(getNightTime);
  getNightTimeRef.current = getNightTime;
  // Interactive turns the map's own controls on and off. On the canvas the
  // node must also be in interaction mode, so dragging moves the node.
  const allowed = props[interactiveName] !== false;
  const canvasLive = props.inDashboard
    ? !props.disabled
    : props.isInteractionEnabled;
  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;

  useEffect(() => {
    let cancelled = false;
    loadMapLibre()
      .then((module) => !cancelled && setLibrary(module))
      .catch((error) => {
        if (cancelled) return;
        const text = `Could not load the map: ${error?.message ?? error}`;
        setMessage(text);
        node.setStatus(new NodeExecutionError(text));
      });
    return () => {
      cancelled = true;
    };
  }, [node]);

  // Creates the map once the library is there; the style is set below.
  useEffect(() => {
    if (!library || !container.current) return;
    const map = new library.Map({
      container: container.current,
      style: styleURL,
      center,
      zoom,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    cameraRef.current = new MapCamera(map);
    appliedStyle.current = styleURL;
    setInteractive(map, allowedRef.current);

    map.on('style.load', () => {
      styleReady.current = true;
      showProjection(map, globeRef.current);
      addDataLayers(map, mapDataRef.current);
      showNight(map, getNightTimeRef.current());
      setMessage('');
      node.setStatus(node.getReadyStatus());
    });
    map.on('load', () => {
      setLoaded(true);
      setMessage('');
      node.setStatus(node.getReadyStatus());
      void node.sendOutputs({ [viewName]: describeView(map) });
    });
    map.on('error', (event) => {
      if ((event as { sourceId?: string }).sourceId === SOURCE_ID) {
        const text = `Data could not be drawn: ${event.error?.message ?? 'unknown error'}`;
        node.setStatus(new NodeExecutionError(text));
        return;
      }
      // Tile hiccups are common and the map recovers; a style that cannot load
      // leaves nothing to show.
      if (styleReady.current) return;
      const text = `Map style could not load: ${event.error?.message ?? 'unknown error'}`;
      setMessage(text);
      node.setStatus(new NodeExecutionError(text));
    });
    map.on('moveend', () => {
      void node.sendOutputs({ [viewName]: describeView(map) });
    });
    map.on('click', (event) => {
      if (!allowedRef.current || !isOnMap(map, event)) return;
      const point = { lat: event.lngLat.lat, lng: event.lngLat.lng };
      const layers = Object.values(LAYER_IDS).filter((id) => map.getLayer(id));
      const hit = layers.length
        ? map.queryRenderedFeatures(event.point, { layers })[0]
        : undefined;
      const row =
        hit && mapDataRef.current.rows[hit.properties?.[ROW_INDEX_PROPERTY]];
      void node.sendOutputs(
        row === undefined
          ? { [clickedPointName]: point }
          : { [clickedPointName]: point, [clickedFeatureName]: row },
      );
    });
    for (const id of [LAYER_IDS.point, LAYER_IDS.fill, LAYER_IDS.line]) {
      map.on('mouseenter', id, () => {
        if (allowedRef.current) map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', id, () => {
        map.getCanvas().style.cursor = '';
      });
    }

    const observer = new ResizeObserver(() => map.resize());
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = undefined;
      cameraRef.current = undefined;
      appliedStyle.current = undefined;
      styleReady.current = false;
      setLoaded(false);
    };
    // The map is built once; the effects below follow input changes.
  }, [library]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || appliedStyle.current === styleURL) return;
    appliedStyle.current = styleURL;
    styleReady.current = false;
    setMessage('Loading map...');
    // Without diffing the style reloads whole and fires style.load, which
    // puts the data layers back.
    map.setStyle(styleURL, { diff: false });
  }, [styleURL, library]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const source = map.getSource(SOURCE_ID) as
      MapLibre.GeoJSONSource | undefined;
    void source?.setData(mapData.geojson);
  }, [mapData, loaded]);

  useEffect(() => {
    if (!loaded || !mapRef.current || !styleReady.current) return;
    showProjection(mapRef.current, globe);
  }, [globe, loaded]);

  // While a style loads there is nothing to draw on; style.load catches up.
  useEffect(() => {
    if (!loaded) return;
    const update = () => {
      if (mapRef.current && styleReady.current) {
        showNight(mapRef.current, getNightTimeRef.current());
      }
    };
    update();
    // Only the current time moves on by itself.
    if (!dayNight || String(time ?? '').trim()) return;
    const timer = setInterval(update, NIGHT_REFRESH_MS);
    return () => clearInterval(timer);
  }, [dayNight, time, loaded]);

  // Moves to Center/Zoom when they change, unless the map already shows them,
  // which is the case when View is wired back into them.
  useEffect(() => {
    if (!loaded) return;
    cameraRef.current?.followInputs({ center, zoom });
  }, [center[0], center[1], zoom, loaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    setInteractive(map, allowed);
  }, [allowed, loaded]);

  // Triggers fire as their input changes, maybe before the rest of this run's
  // inputs arrive, so they read the node's inputs a frame later.
  useEffect(() => {
    let frame = 0;
    const onCommand = (event: Event) => {
      cameraRef.current?.beginCommand();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const map = mapRef.current;
        cameraRef.current?.endCommand();
        if (!map) return;
        if ((event.type as MapCommand) === 'flyTo') {
          const target = readCenter(node.getInputData(centerName));
          const targetZoom = node.getInputData(zoomName);
          cameraRef.current?.flyTo({
            center: target,
            zoom: Number.isFinite(targetZoom) ? targetZoom : map.getZoom(),
          });
          return;
        }
        const data = parseMapData(node.getInputData(dataName), '', {
          routeShape: node.getInputData(routeShapeName),
        });
        const bounds = getBounds(data.geojson);
        if (!bounds) return;
        const [[west, south], [east, north]] = bounds;
        if (west === east && south === north) {
          map.flyTo({
            center: [west, south],
            zoom: Math.max(map.getZoom(), FIT_MAX_ZOOM - 1),
          });
        } else {
          map.fitBounds(bounds, {
            padding: FIT_PADDING,
            maxZoom: FIT_MAX_ZOOM,
          });
        }
      });
    };
    node.commands.addEventListener('flyTo', onCommand);
    node.commands.addEventListener('fitToData', onCommand);
    return () => {
      cancelAnimationFrame(frame);
      node.commands.removeEventListener('flyTo', onCommand);
      node.commands.removeEventListener('fitToData', onCommand);
    };
  }, [node]);

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <div
        ref={container}
        data-testid="map-node"
        style={{
          width: '100%',
          height: '100%',
          pointerEvents: canvasLive ? 'auto' : 'none',
          background: globe ? SPACE_COLOR : undefined,
        }}
      />
      <WidgetStatusOverlay message={message} background="#f2efe9" />
    </div>
  );
}
