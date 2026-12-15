import React, { useEffect, useMemo, useRef, useState } from 'react';
import type * as MapLibre from 'maplibre-gl';
import HybridNode2 from '../../classes/HybridNode2';
import FlowLogic from '../../classes/FlowLogic';
import { WidgetStatusOverlay } from '../../components/WidgetStatusOverlay';
import Socket from '../../classes/SocketClass';
import { NodeExecutionError, PNPSuccess } from '../../classes/ErrorClass';
import {
  DynamicContentRisk,
  NetworkRisk,
  NodeRisk,
} from '../../classes/NodeRisk';
import { SOCKET_TYPE, TRIGGER_TYPE_OPTIONS } from '../../utils/constants';
import { WidgetContentProps } from '../../utils/interfaces';
import { BooleanType } from '../datatypes/booleanType';
import { DynamicEnumType } from '../datatypes/dynamicEnumType';
import { JSONType } from '../datatypes/jsonType';
import { NumberType } from '../datatypes/numberType';
import { StringType } from '../datatypes/stringType';
import { TriggerType } from '../datatypes/triggerType';
import { TwoDVectorType } from '../datatypes/twoDVectorType';
import {
  LABEL_PROPERTY,
  MapData,
  OPENFREEMAP_BRIGHT,
  ROW_INDEX_PROPERTY,
  getBounds,
  parseMapData,
  readCenter,
} from './mapData';
import { loadMapLibre } from './loadMapLibre';
import { MapCamera } from './mapCamera';

const styleURLName = 'Style URL';
const dataName = 'Data';
const labelName = 'Label';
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
} as const;
const PIN_COLOR = '#e5484d';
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
    return 'Interactive world map (OpenStreetMap) that shows places, locations and GPS coordinates (lat/lng or GeoJSON) as pins, markers, lines or areas. Clicks and the current view come out as values.';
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
      new Socket(
        SOCKET_TYPE.IN,
        labelName,
        new DynamicEnumType(
          () => [
            { text: '(none)', value: '' },
            ...this.getFieldNames().map((name) => ({
              text: name,
              value: name,
            })),
          ],
          () => {},
        ),
        'name',
        false,
      ),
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
  const layers: MapLibre.AddLayerObject[] = [
    {
      id: LAYER_IDS.fill,
      type: 'fill',
      source: SOURCE_ID,
      filter: polygon,
      paint: { 'fill-color': PIN_COLOR, 'fill-opacity': 0.25 },
    },
    {
      id: LAYER_IDS.line,
      type: 'line',
      source: SOURCE_ID,
      filter: ['any', polygon, line],
      paint: { 'line-color': PIN_COLOR, 'line-width': 2.5 },
    },
    {
      id: LAYER_IDS.point,
      type: 'circle',
      source: SOURCE_ID,
      filter: point,
      paint: {
        'circle-color': PIN_COLOR,
        'circle-radius': 7,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
      },
    },
  ];
  // Text needs the style's fonts; a style without any cannot draw labels.
  if (map.getStyle().glyphs) {
    layers.push({
      id: LAYER_IDS.label,
      type: 'symbol',
      source: SOURCE_ID,
      layout: {
        'text-field': ['get', LABEL_PROPERTY],
        'text-font': ['Noto Sans Regular'],
        'text-size': 13,
        'text-offset': [0, 1.1],
        'text-anchor': 'top',
        'text-optional': true,
      },
      paint: {
        'text-color': '#222222',
        'text-halo-color': '#ffffff',
        'text-halo-width': 1.5,
      },
    });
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
    () => parseMapData(props[dataName], props[labelName]),
    [props[dataName], props[labelName]],
  );
  const mapDataRef = useRef(mapData);
  mapDataRef.current = mapData;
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
      addDataLayers(map, mapDataRef.current);
      setMessage('');
      node.setStatus(new PNPSuccess());
    });
    map.on('load', () => {
      setLoaded(true);
      setMessage('');
      node.setStatus(new PNPSuccess());
      void node.sendOutputs({ [viewName]: describeView(map) });
    });
    map.on('error', (event) => {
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
      if (!allowedRef.current) return;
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
        const data = parseMapData(node.getInputData(dataName));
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
        }}
      />
      <WidgetStatusOverlay message={message} background="#f2efe9" />
    </div>
  );
}
