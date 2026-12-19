import { Viewport } from 'pixi-viewport';
import { copyText } from './utils/share';
import InterfaceController, { ListenEvent } from './InterfaceController';
import * as constants from './utils/constants';
import { GraphDatabase, StoredGraph } from './utils/indexedDB';
import { VISIBILITY_ACTION } from './utils/constants_shared';
import {
  downloadFile,
  formatDate,
  getFileNameFromLocalResourceId,
  getGraphFromIGraphSearch,
  getSetting,
  setGestureModeOnViewport,
} from './utils/utils';
import { migrateGraphDataOnLoad } from './utils/graphMigrations';
import * as PIXI from 'pixi.js';
import PPGraph from './classes/GraphClass';
import { hri } from 'human-readable-ids';
import { Button } from '@mui/material';
import React from 'react';
import {
  IGraphSearch,
  SerializedGraph,
  AccessType,
  GraphLoadOptions,
} from './utils/interfaces';
import * as pako from 'pako';
import { ActionHandler } from './classes/Action';
import { CLOUD_MODE } from './services/shared-types';
import { DASHBOARD_DEFAULT } from './utils/constants';
import throttle from 'lodash/throttle';
import { BackendGateway } from './services/BackendGateway';
import { collectAppRisks } from './classes/NodeRisk';
import { getGraphSource } from './services/graphSource';
import { getAppFingerprint, rememberAppApproval } from './services/appTrust';
import { appRisksAccepted, pendingAppRun } from './services/appExecution';
import {
  AppListingChanges,
  AppListingText,
  isEmptyListingText,
  isListingImage,
  listingTextKey,
  normalizeListingText,
} from './utils/appListingFormat';

(window as any).__PIXI_INSPECTOR_GLOBAL_HOOK__ &&
  (window as any).__PIXI_INSPECTOR_GLOBAL_HOOK__.register({ PIXI: PIXI });

export const DEFAULT_LOCATION = 'Default';
export const DEFAULT_ACCESS = 'private';
export const GET_STARTED_GRAPH_OWNER = 'publicUser';

export const autoSaveSuffix = ' - Autosave';

const autoLocalBackupInterval = 1000 * 60 * 3;

function detectTrackPad(event: WheelEvent) {
  let isTrackpad = false;

  // Check 1: deltaMode - trackpads typically use pixel mode
  if (event.deltaMode === 0) {
    // Check 2: Fractional deltas suggest trackpad
    const hasFractionalDelta =
      event.deltaY !== Math.floor(event.deltaY) ||
      event.deltaX !== Math.floor(event.deltaX);

    // Check 3: Small absolute values (< 4) are common with trackpads
    const hasSmallDelta = Math.abs(event.deltaY) < 4;

    // Trackpad if we have fractional values OR small deltas
    isTrackpad = hasFractionalDelta || hasSmallDelta;
  }

  const gestureMode = isTrackpad
    ? constants.GESTUREMODE.TRACKPAD
    : constants.GESTUREMODE.MOUSE;

  setGestureModeOnViewport(PPStorage.viewport, gestureMode);
  InterfaceController.showSnackBar(`${gestureMode} detected`);
}

export function checkForUnsavedChanges(): boolean {
  return (
    !ActionHandler.existsUnsavedChanges() ||
    window.confirm('Changes that you made may not be saved. OK to continue?')
  );
}

function removeUrlParameter(parameter: string): void {
  const currentUrl = new URL(window.location.href);
  const searchParams = new URLSearchParams(currentUrl.search);
  const hashParams = new URLSearchParams(currentUrl.hash.slice(1));
  if (!searchParams.has(parameter) && !hashParams.has(parameter)) {
    return;
  }
  if (searchParams.has(parameter)) {
    searchParams.delete(parameter);
    currentUrl.search = searchParams.toString();
  }
  if (hashParams.has(parameter)) {
    hashParams.delete(parameter);
    currentUrl.hash = hashParams.toString();
  }
  window.history.pushState({}, '', currentUrl.href);
}

function compressString(str) {
  const textEncoder = new TextEncoder();
  const input = textEncoder.encode(str);
  const compressed = pako.deflate(input);
  let binaryString = '';
  const chunkSize = 5000;
  for (let i = 0; i < compressed.length; i += chunkSize) {
    const chunk = compressed.subarray(i, i + chunkSize);
    binaryString += String.fromCharCode(...chunk);
  }
  // Use URL-safe Base64
  return btoa(binaryString)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

function decompressString(urlSafeBase64) {
  // Restore Base64 characters
  const base64String = urlSafeBase64
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(urlSafeBase64.length + ((4 - (urlSafeBase64.length % 4)) % 4), '=');

  const binaryString = atob(base64String);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  const decompressed = pako.inflate(bytes);
  const textDecoder = new TextDecoder();
  return textDecoder.decode(decompressed);
}

export default class PPStorage {
  dateOfLastGraphLoaded = new Date();

  autoBackupThrottled = throttle(
    async () => {
      // we make auto save in case we have the graph stored already, otherwise not, this is so that you wouldn't start auto saving a graph a user has opened via URL but not saved for example
      const loadedGraph: StoredGraph | undefined = await this.getGraphFromDB(
        PPGraph.currentGraph.id,
      );
      if (ActionHandler.existsUnsavedChanges() && loadedGraph !== undefined) {
        console.log('auto saved app');
        void this.saveGraphAction(
          true,
          PPGraph.currentGraph.name + autoSaveSuffix,
          PPGraph.currentGraph.location,
          false,
        );
      }
    },
    autoLocalBackupInterval,
    { leading: false },
  );

  public static getInstance(): PPStorage {
    if (this.instance == undefined) {
      this.instance = new PPStorage();
    }
    return this.instance;
  }

  debug_timesLoaded;
  constructor() {
    this.db = new GraphDatabase();
    this.debug_timesLoaded = 0;
  }

  public async createNewGraph(): Promise<void> {
    if (checkForUnsavedChanges()) {
      await this.createEmptyGraph();
    }
  }

  async createEmptyGraph(): Promise<string> {
    const currentOverlayState = InterfaceController.getOverlayState();
    InterfaceController.updateOverlayState({
      ...currentOverlayState,
      dashboard: DASHBOARD_DEFAULT,
    });
    InterfaceController.toggleDashboardInEditMode(VISIBILITY_ACTION.CLOSE);

    await PPGraph.currentGraph.clear();

    const graphId = hri.random();

    PPGraph.currentGraph.setBaselineMetadata({
      id: graphId,
      name: graphId,
    });

    InterfaceController.notifyListeners(
      ListenEvent.GraphChanged,
      this.currentGraphToIGraphSearch(),
    );
    InterfaceController.showSnackBar('Created new empty app');

    // Clear all graph-loading URL parameters when creating a new graph
    removeUrlParameter(constants.URL_PARAMETER_NAME.LOADURLGRAPH);
    removeUrlParameter(constants.URL_PARAMETER_NAME.LOADGRAPH);
    removeUrlParameter(constants.URL_PARAMETER_NAME.LOADLOCALGRAPH);
    removeUrlParameter(constants.URL_PARAMETER_NAME.LOADREMOTEGRAPH);
    removeUrlParameter(constants.URL_PARAMETER_NAME.NEW);
    removeUrlParameter(constants.URL_PARAMETER_NAME.APPVIEW);

    ActionHandler.setUnsavedChange(false);
    return graphId;
  }

  applyGestureMode(viewport: Viewport, newGestureMode?: string) {
    PPStorage.viewport = viewport;
    this.db
      .transaction('rw', this.db.settings, async () => {
        let gestureMode = newGestureMode;
        if (gestureMode) {
          // save newGestureMode
          await this.db.settings.put({
            name: 'gestureMode',
            value: gestureMode,
          });
        } else {
          // get saved gestureMode
          gestureMode = await getSetting(this.db, 'gestureMode');
          console.log(gestureMode);
        }

        if (
          gestureMode === constants.GESTUREMODE.MOUSE ||
          gestureMode === constants.GESTUREMODE.TRACKPAD
        ) {
          const otherMode =
            gestureMode === constants.GESTUREMODE.MOUSE
              ? constants.GESTUREMODE.TRACKPAD
              : constants.GESTUREMODE.MOUSE;
          setGestureModeOnViewport(viewport, gestureMode);
          InterfaceController.showSnackBar(
            `GestureMode is set to: ${gestureMode}`,
            {
              action: (key) => (
                <Button
                  size="small"
                  onClick={() => {
                    this.applyGestureMode(
                      PPGraph.currentGraph.viewport,
                      otherMode || 'Mouse',
                    );
                    InterfaceController.hideSnackBar(key);
                  }}
                >
                  Switch to {otherMode}
                </Button>
              ),
            },
          );
        } else {
          // subscribe to wheel event to detect pointer device
          window.addEventListener('wheel', detectTrackPad, {
            once: true,
            passive: true,
          });
        }
      })
      .catch((e) => {
        console.log(e.stack || e);
      });
  }

  potentiallyConvertSerializedGraphToStoredGraph(
    graph: SerializedGraph | StoredGraph | any,
  ): StoredGraph {
    // If this already looks like a complete StoredGraph, return it
    if (
      graph.name !== undefined &&
      graph.id !== undefined &&
      graph.date !== undefined &&
      graph.graphData !== undefined
    ) {
      return graph as StoredGraph;
    }

    // Otherwise, convert it to a StoredGraph
    console.log('Converting an older serialized graph to stored graph');
    const id = graph.id || hri.random();
    return {
      id: id,
      name: graph.name || id,
      location: graph.location || DEFAULT_LOCATION,
      graphData: graph.graphData || graph,
      date: graph.date || new Date(),
      access: graph.access || DEFAULT_ACCESS,
      owner: graph.owner || 'unknown',
      isRemote: graph.isRemote || false,
    };
  }

  // this gets a StoredGraph, but SerializedGraph is legacy so might need to convert
  stringToStoredGraph(stringifiedGraph: string): StoredGraph {
    const uncompressed =
      PPStorage.potentiallyDeCompressString(stringifiedGraph);
    const parsed = JSON.parse(uncompressed);
    return this.potentiallyConvertSerializedGraphToStoredGraph(parsed);
  }

  static potentiallyDeCompressString(stringifiedGraph: string) {
    // see if it is compressed by seeing if we can parse it
    try {
      JSON.parse(stringifiedGraph);
      console.log('string was not compressed, loading as usual');
      return stringifiedGraph;
    } catch (e) {
      console.log('Decompressing string');
      return decompressString(stringifiedGraph);
    }
  }

  getDownloadReadyGraph(graph: StoredGraph, compressed: boolean): string {
    // the listing lives beside the app, not in files and links
    const {
      listing: _listing,
      listingImage: _listingImage,
      ...withoutListing
    } = graph;
    let stringifiedGraph = compressed
      ? JSON.stringify(withoutListing)
      : JSON.stringify(withoutListing, null, 2);
    if (compressed) {
      return compressString(stringifiedGraph);
    } else {
      return stringifiedGraph;
    }
  }

  downloadStoredGraph(graph: StoredGraph, compressed: boolean) {
    const stringifiedGraph = this.getDownloadReadyGraph(graph, compressed);
    downloadFile(
      stringifiedGraph,
      `${graph.name} - ${formatDate()}.tmapp`,
      'text/plain',
    );
  }

  async downloadCurrentGraph(compressed: boolean) {
    this.downloadStoredGraph(
      PPGraph.currentGraph.getSerializedStoredGraph(),
      compressed,
    );
  }

  async downloadGraph(graph: IGraphSearch) {
    document.body.style.cursor = 'wait';
    const data = await getGraphFromIGraphSearch(graph);

    if (data !== undefined) {
      this.downloadStoredGraph(data, false);
      InterfaceController.showSnackBar(
        <span>
          <b>{data.name}</b> was saved to your Download folder
        </span>,
      );
    } else {
      console.error(
        "Unable to download graph, not found (this shouldn't happen 🤡)",
      );
    }
    document.body.style.cursor = 'default';
  }

  async deleteAllGraphs(): Promise<void> {
    await this.db.graphs_data.clear();
    void BackendGateway.getInstance().refreshGraphsMetadata();
    InterfaceController.showSnackBar('All apps were deleted');
  }

  async deleteGraph(graph: IGraphSearch): Promise<boolean> {
    let wasDeleted = false;
    try {
      await this.db.graphs_data.delete(graph.id);
      await this.db.graphs_data
        .filter(
          (item) =>
            item.name === graph.name &&
            item.location === graph.location &&
            item.date.toISOString() === graph.date.toISOString(),
        )
        .delete();
      console.log('Removed graph from local database');
      wasDeleted = true;
    } catch (error) {
      console.log('Did not remove graph from local database');
    }
    try {
      if (graph.isRemote) {
        wasDeleted = await BackendGateway.getInstance().deleteItem(
          graph.name,
          graph.location,
          'graph',
        );
        // its listing went with it
        this.forgetCloudListing(this.cloudListingKey(graph));
        console.log('Removed graph from cloud');
      }
    } catch (error) {
      console.log('Did not remove graph from cloud');
    }
    if (wasDeleted) {
      void BackendGateway.getInstance().refreshGraphsMetadata();
      InterfaceController.showSnackBar(`${graph.name} was deleted`);
    }
    return wasDeleted;
  }

  async loadGraphFromCloudReference(
    compactFormat: any,
    options: GraphLoadOptions = {},
  ): Promise<void> {
    const [owner, name, location, access = 'public'] =
      compactFormat.split(';;');
    const isPublic = access === 'public';

    if (!isPublic) {
      console.log('Need to login to load graph');
      InterfaceController.showSpinner('Trying to access app');
      const wasLoggedIn =
        await BackendGateway.getInstance().awaitPotentialLogin();
      InterfaceController.hideSpinner('Trying to access app');
      if (!wasLoggedIn) {
        InterfaceController.showSnackBar(
          'Failed to access app, special access required and you are not signed in',
        );
      }
    } else {
      console.log('Determined login not needed to load graph');
    }

    const data = await BackendGateway.getInstance().tryGetGraph(
      owner,
      name,
      location,
      isPublic,
    );
    // Where it was fetched from, not what the file says: the address is
    // rewritten from these after loading, and a copy of it must open the same app.
    data.name = name;
    data.location = location;
    data.owner = owner;
    data.access = access;
    data.isRemote = true;
    console.log('data', data);
    await this.loadGraphFromData(data, options);
    console.log('loaded graph');
    // Remove the URL parameter after loading
    removeUrlParameter(constants.URL_PARAMETER_NAME.LOADGRAPH);
  }

  async loadGraphFromData(
    fileData: StoredGraph,
    options: GraphLoadOptions = {},
  ) {
    try {
      document.body.style.cursor = 'wait';
      PPStorage.getInstance().dateOfLastGraphLoaded = new Date(fileData.date);
      const approvalGraphData = structuredClone(fileData.graphData);
      const migratedFileData = {
        ...fileData,
        graphData: migrateGraphDataOnLoad(fileData.graphData),
      };
      if (
        !(await PPGraph.currentGraph.configure(
          migratedFileData,
          approvalGraphData,
          getGraphSource(fileData),
          options,
        ))
      ) {
        return undefined;
      }

      InterfaceController.notifyListeners(
        ListenEvent.GraphChanged,
        this.currentGraphToIGraphSearch(),
      );
      ActionHandler.setUnsavedChange(false); // reset unsaved changes after loading a graph

      // Log app open event for analytics
      BackendGateway.getInstance().logAppOpened(fileData.name);

      // just want the green check mark
      InterfaceController.showSpinner('App was loaded');
      InterfaceController.hideSpinner('App was loaded');
      if (InterfaceController.toastEverything) {
        InterfaceController.showSnackBar('App was loaded');
      }
      document.body.style.cursor = 'default';

      return fileData;
    } catch (error) {
      InterfaceController.showSnackBar('Loading app failed: ' + error, {
        variant: 'error',
      });
      return undefined;
    } finally {
      document.body.style.cursor = 'default';
    }
  }

  async loadGraphFromDataEmbeddedInURL(
    stringifiedGraph: string,
    options: GraphLoadOptions = {},
  ): Promise<StoredGraph | undefined> {
    const graph = this.stringToStoredGraph(stringifiedGraph);
    const result = await this.loadGraphFromData(graph, options);
    // Remove the URL parameter after loading - this is a one-time load from URL
    removeUrlParameter(constants.URL_PARAMETER_NAME.LOADURLGRAPH);
    return result;
  }

  async getGraphNameFromDB(graphId: string): Promise<undefined | string> {
    try {
      return await this.db.graphs_data
        .where(':id')
        .equals(graphId)
        .first((graph: StoredGraph) => graph.name || graph.id);
    } catch (e) {
      console.log(e.stack || e);
      return '';
    }
  }

  getLatestGraphId(): Promise<string> {
    return this.db.graphs_data
      .toCollection()
      .sortBy('date')
      .then((graphs) =>
        graphs.length > 0 ? graphs[graphs.length - 1].id : '',
      );
  }

  async loadGetStartedGraph(): Promise<void> {
    if (!CLOUD_MODE) {
      await this.createEmptyGraph();
      return;
    }
    try {
      const data = await BackendGateway.getInstance().getPublicGraph(
        GET_STARTED_GRAPH_OWNER,
        DEFAULT_LOCATION,
        constants.GET_STARTED_GRAPH,
      );
      data.name = constants.GET_STARTED_GRAPH;
      data.location = DEFAULT_LOCATION;
      data.owner = GET_STARTED_GRAPH_OWNER;
      data.access = 'public';
      data.isRemote = true;
      await this.loadGraphFromData(data);
    } catch (error) {
      // the get-started graph may be unreachable
      console.log(error.stack || error);
      await this.createEmptyGraph();
    }
  }

  async loadLatestGraphFromDB(): Promise<void> {
    const latestGraphId = await this.getLatestGraphId();
    if (latestGraphId === '') {
      await this.loadGetStartedGraph();
    } else {
      await this.loadGraphFromDB(latestGraphId);
    }
  }

  async getGraphFromDB(id: string): Promise<StoredGraph | undefined> {
    try {
      const storedGraph = await this.db.graphs_data.get(id);
      return storedGraph;
    } catch (error) {
      console.error('Error retrieving graph from database:', error);
      return undefined;
    }
  }

  updateLocalURL = (storedGraph: StoredGraph, appView = false) => {
    const urlObj = new URL(window.location.href);
    urlObj.searchParams.delete(constants.URL_PARAMETER_NAME.LOADLOCALGRAPH);
    urlObj.searchParams.delete(constants.URL_PARAMETER_NAME.LOADREMOTEGRAPH);
    // Kept while it applies to the graph in the URL, so a reload stays in app
    // view, and dropped once another graph opens.
    if (!appView) {
      urlObj.searchParams.delete(constants.URL_PARAMETER_NAME.APPVIEW);
      const hashParams = new URLSearchParams(urlObj.hash.slice(1));
      if (hashParams.has(constants.URL_PARAMETER_NAME.APPVIEW)) {
        hashParams.delete(constants.URL_PARAMETER_NAME.APPVIEW);
        urlObj.hash = hashParams.toString();
      }
    }
    if (storedGraph.isRemote) {
      urlObj.searchParams.set(
        constants.URL_PARAMETER_NAME.LOADREMOTEGRAPH,
        JSON.stringify(this.storedGraphToIGraphSearch(storedGraph)),
      );
    } else {
      urlObj.searchParams.set(
        constants.URL_PARAMETER_NAME.LOADLOCALGRAPH,
        storedGraph.id,
      );
    }
    history.pushState(null, '', urlObj.toString());
  };

  async loadGraphFromDB(
    id: string,
    options: GraphLoadOptions = {},
  ): Promise<void> {
    this.debug_timesLoaded++;

    // look for the graph in the database
    const loadedGraph: StoredGraph | undefined = await this.getGraphFromDB(id);
    console.log('loaded', loadedGraph);
    if (loadedGraph !== undefined) {
      try {
        await this.loadGraphFromData(loadedGraph, options);
      } catch (e) {
        console.warn('Error loading graph:', e);
        await this.createEmptyGraph();
        InterfaceController.showSnackBar(
          <span>
            Failed to load <b>{loadedGraph.name}</b> from the database.
          </span>,
          { variant: 'error' },
        );
      }
    } else {
      console.warn('No graph found with id:', id);
      await this.createEmptyGraph();
      InterfaceController.showSnackBar(
        <span>
          <b>{id}</b> not found.
        </span>,
        { variant: 'error' },
      );
    }
  }

  idToGraphName(id: string): string {
    return id.substring(0, id.lastIndexOf('-')).replace('-', ' ');
  }

  async renameGraph(graphId: string, newName: string) {
    const loadedGraph = await this.db.graphs_data.get(graphId);
    if (loadedGraph !== undefined && loadedGraph.name !== newName) {
      await this.db.graphs_data.update(graphId, { name: newName });
      PPGraph.currentGraph.name = newName;

      void BackendGateway.getInstance().refreshGraphsMetadata();
      InterfaceController.notifyListeners(ListenEvent.GraphChanged, {
        ...this.currentGraphToIGraphSearch(),
        id: graphId,
        name: newName,
      });
      InterfaceController.showSnackBar(
        <span>
          Name changed to <b>{newName}</b>
        </span>,
      );
    }
  }

  /**
   * @param listing changes to the app's listing (title, description,
   * picture); stored first, so that a rename takes them along
   */
  async updateGraph(
    newName: string,
    access: AccessType,
    location: string,
    listing: AppListingChanges = {},
  ) {
    const graph = PPGraph.currentGraph;
    if (Object.keys(listing).length > 0) {
      await this.updateCurrentGraphListing(listing);
    }
    let changed =
      graph.name !== newName ||
      graph.location !== location ||
      graph.access !== access;
    PPGraph.currentGraph.access = access; // access is special and stored directly

    if (changed) {
      await this.saveGraphAction(false, newName, location);
    }
  }

  /** whether the current app is the user's to change */
  isCurrentGraphOwner(): boolean {
    const graph = PPGraph.currentGraph;
    return (
      !graph.isRemote ||
      graph.owner === BackendGateway.getInstance().getCurrentUserId()
    );
  }

  private canReachCloudListing(): boolean {
    return (
      CLOUD_MODE &&
      BackendGateway.getInstance().getIsLoggedIn() &&
      this.isCurrentGraphOwner()
    );
  }

  /**
   * Whether the current app may have a cloud copy. An app saved to the cloud
   * from this session still says isRemote false, so the preference counts.
   */
  private async mayBeInCloud(): Promise<boolean> {
    if (!this.canReachCloudListing()) return false;
    if (PPGraph.currentGraph.isRemote) return true;
    return Boolean(
      (await BackendGateway.getInstance().getUserPreferences())?.saveInCloud,
    );
  }

  /**
   * Changes the current app's listing (title, description, picture) and
   * stores it wherever the app is stored. An app never saved keeps it until
   * its first save. Returns whether it was stored.
   */
  async updateCurrentGraphListing(
    changes: AppListingChanges,
  ): Promise<boolean> {
    const graph = PPGraph.currentGraph;
    const merged: AppListingText = { ...graph.listing };
    if (changes.title !== undefined) merged.title = changes.title;
    if (changes.description !== undefined) {
      merged.description = changes.description;
    }
    const text = normalizeListingText(merged);
    if (!text || (changes.image != null && !isListingImage(changes.image))) {
      InterfaceController.showSnackBar(
        'This title, description or picture cannot be stored.',
        { variant: 'error' },
      );
      return false;
    }
    const textChanged = listingTextKey(text) !== listingTextKey(graph.listing);
    const imageChanged =
      changes.image !== undefined &&
      (changes.image ?? undefined) !== graph.listingImage;
    const { name, location } = graph;
    const key = this.cloudListingKey(graph);
    if (textChanged || imageChanged) graph.listing = text;
    if (imageChanged) graph.listingImage = changes.image ?? undefined;
    // Keep explicit removals as pending work, including when the local write
    // or an earlier part of the cloud update fails.
    if (this.canReachCloudListing()) {
      if (textChanged) this.pendingListingTexts.set(key, text);
      if (imageChanged) {
        this.pendingListingImages.set(key, graph.listingImage ?? null);
      }
    }
    if (textChanged || imageChanged) {
      InterfaceController.notifyListeners(
        ListenEvent.GraphListingChanged,
        undefined,
      );
    }
    try {
      // updates nothing for an app not saved yet
      await this.db.graphs_data.update(graph.id, {
        listing: graph.listing,
        listingImage: graph.listingImage,
      });
      // An app not in the cloud yet takes it along on its first cloud save.
      if (await this.mayBeInCloud()) {
        const pendingText = this.pendingListingTexts.get(key);
        if (pendingText) {
          await this.storeCloudListingText(name, location, pendingText);
        }
        if (this.pendingListingImages.has(key)) {
          await this.storeCloudListingImage(
            name,
            location,
            this.pendingListingImages.get(key)!,
          );
        }
      }
      return true;
    } catch (error) {
      console.error('Could not store the listing', error);
      InterfaceController.showSnackBar(
        'Could not store the link preview. Please try again.',
        { variant: 'error' },
      );
      return false;
    }
  }

  private cloudListingKey({
    name,
    location,
  }: {
    name: string;
    location: string;
  }): string {
    return [
      BackendGateway.getInstance().getCurrentUserId(),
      location,
      name,
    ].join(';;');
  }

  private forgetCloudListing(key: string): void {
    this.cloudListingTexts.delete(key);
    this.cloudListingImages.delete(key);
    this.pendingListingTexts.delete(key);
    this.pendingListingImages.delete(key);
  }

  /**
   * Stores the listing text in the cloud and remembers what the cloud copy
   * now has. Failed writes and missing cloud copies stay pending, so the
   * next edit or cloud save can retry them.
   */
  private async storeCloudListingText(
    name: string,
    location: string,
    text: AppListingText,
  ): Promise<void> {
    const key = this.cloudListingKey({ name, location });
    this.pendingListingTexts.set(key, text);
    if (
      await BackendGateway.getInstance().setGraphListing(name, location, text)
    ) {
      this.cloudListingTexts.set(key, text);
      if (this.pendingListingTexts.get(key) === text) {
        this.pendingListingTexts.delete(key);
      }
    }
  }

  /** As storeCloudListingText, for the picture; null removes it. */
  private async storeCloudListingImage(
    name: string,
    location: string,
    image: Blob | null,
  ): Promise<void> {
    const key = this.cloudListingKey({ name, location });
    this.pendingListingImages.set(key, image);
    if (
      await BackendGateway.getInstance().setGraphListingImage(
        name,
        location,
        image,
      )
    ) {
      this.cloudListingImages.set(key, image ?? undefined);
      if (this.pendingListingImages.get(key) === image) {
        this.pendingListingImages.delete(key);
      }
    }
  }

  /**
   * Restores a cloud app's listing from the session cache or the backend.
   * Pending edits take precedence, including empty text and removed pictures.
   */
  async fetchCurrentGraphListing(): Promise<void> {
    const graph = PPGraph.currentGraph;
    if (!graph.isRemote || !this.canReachCloudListing()) return;
    const {
      id,
      name,
      location,
      listing: initialText,
      listingImage: initialImage,
    } = graph;
    const key = this.cloudListingKey(graph);
    try {
      if (
        !this.cloudListingTexts.has(key) ||
        !this.cloudListingImages.has(key)
      ) {
        const gateway = BackendGateway.getInstance();
        const listing = await gateway.getGraphListing(name, location);
        if (!listing) return; // no cloud copy
        const text = normalizeListingText(listing) ?? {};
        const image = listing.imageUpdatedAt
          ? ((await gateway.getGraphListingImage(name, location)) ?? undefined)
          : undefined;
        // A write completed while fetching knows the newer cloud value.
        if (!this.cloudListingTexts.has(key)) {
          this.cloudListingTexts.set(key, text);
        }
        if (!this.cloudListingImages.has(key)) {
          this.cloudListingImages.set(key, image);
        }
      }
      // The graph object is reused when apps open. Its listing identity also
      // changes on edits, so a late fetch cannot undo a removal or a reload.
      if (
        PPGraph.currentGraph !== graph ||
        graph.id !== id ||
        graph.name !== name ||
        graph.location !== location ||
        graph.listing !== initialText ||
        graph.listingImage !== initialImage
      )
        return;
      const text =
        this.pendingListingTexts.get(key) ??
        this.cloudListingTexts.get(key) ??
        {};
      const image = this.pendingListingImages.has(key)
        ? this.pendingListingImages.get(key)
        : this.cloudListingImages.get(key);
      let changed = false;
      if (isEmptyListingText(graph.listing) && !isEmptyListingText(text)) {
        graph.listing = text;
        changed = true;
      }
      if (!graph.listingImage && image) {
        graph.listingImage = image;
        changed = true;
      }
      if (changed) {
        InterfaceController.notifyListeners(
          ListenEvent.GraphListingChanged,
          undefined,
        );
      }
    } catch (error) {
      console.warn('Could not fetch the listing', error);
    }
  }

  async potentiallySaveCloudGraph(
    graph: StoredGraph,
    saveNew: boolean,
    oldName: string,
    oldLocation: string,
  ): Promise<boolean> {
    if (!CLOUD_MODE) {
      return false;
    }
    if (
      !BackendGateway.getInstance().getIsLoggedIn() ||
      !(await BackendGateway.getInstance().getUserPreferences())?.saveInCloud
    ) {
      console.log(
        'Not saving to cloud because user is not logged in or saveInCloud is false',
      );
      return false;
    }

    const downloadReadyGraph = PPStorage.getInstance().getDownloadReadyGraph(
      graph,
      true,
    );
    await BackendGateway.getInstance().storeItem(
      downloadReadyGraph,
      graph.location,
      graph.name,
      'graph',
      graph.access,
      graph.date.toISOString(),
    );
    const renamed = oldName !== graph.name || oldLocation !== graph.location;
    // The listing is stored beside the app on its own, as the owner changes
    // it. A new cloud copy, name or location starts without one, and an app
    // opened from this device may never have had it uploaded. Send what the
    // cloud copy is not known to have, so routine saves upload nothing.
    const key = this.cloudListingKey(graph);
    const text = graph.listing ?? {};
    const knownText = this.cloudListingTexts.get(key);
    const knowsImage = this.cloudListingImages.has(key);
    try {
      if (
        this.pendingListingTexts.has(key) ||
        (knownText !== undefined
          ? listingTextKey(knownText) !== listingTextKey(text)
          : !isEmptyListingText(text))
      ) {
        await this.storeCloudListingText(graph.name, graph.location, text);
      }
      if (
        this.pendingListingImages.has(key) ||
        (knowsImage
          ? this.cloudListingImages.get(key) !== graph.listingImage
          : graph.listingImage !== undefined)
      ) {
        await this.storeCloudListingImage(
          graph.name,
          graph.location,
          graph.listingImage ?? null,
        );
      }
    } catch (error) {
      console.warn('Could not store the listing', error);
    }
    // if we didnt save new and stuff changed then delete the old graph
    if (!saveNew && renamed) {
      await BackendGateway.getInstance().deleteItem(
        oldName,
        oldLocation,
        'graph',
      );
      // its listing went with it
      this.forgetCloudListing(
        this.cloudListingKey({ name: oldName, location: oldLocation }),
      );
    }

    return true;
  }

  graphIDFromNameAndLocation(name: string, location: string) {
    return PPGraph.currentGraph.location + '/' + name;
  }

  async saveGraphAction(
    saveNew: boolean,
    name: string = PPGraph.currentGraph.name,
    location: string = PPGraph.currentGraph.location,
    setAsCurrentGraph: boolean = true,
  ) {
    const SAVING_GRAPH_SPINNER_MESSAGE = 'Saving app';
    InterfaceController.showSpinner(SAVING_GRAPH_SPINNER_MESSAGE);
    try {
      // A cloud app opens without its listing even when its editor is closed.
      // Restore it before taking the snapshot that will be saved or renamed.
      await this.fetchCurrentGraphListing();
      const storedGraph = PPGraph.currentGraph.getSerializedStoredGraph();
      // Bind trust to the snapshot being saved, even if editing continues during IO.
      // Saving is not a decision about risks: an app still waiting for its
      // review must ask again the next time it opens.
      const savedApproval =
        setAsCurrentGraph && appRisksAccepted.get() && !pendingAppRun.get()
          ? getAppFingerprint(
              storedGraph.graphData,
              collectAppRisks(Object.values(PPGraph.currentGraph.nodes)),
            )
          : null;
      const savedDate = storedGraph.date;

      const oldName = storedGraph.name;
      const oldLocation = storedGraph.location;

      const existingGraphRuntime = PPGraph.currentGraph;
      const newName = saveNew
        ? name == existingGraphRuntime.name
          ? existingGraphRuntime.name + ' (copy)'
          : name
        : name;

      storedGraph.name = newName;
      storedGraph.location = location;
      storedGraph.owner = storedGraph.owner || 'unknown';
      storedGraph.isRemote = storedGraph.isRemote || false;

      // An app opened from someone else's link is saved as your own private
      // copy, never with the access it was shared with.
      const currentUserId = BackendGateway.getInstance().getCurrentUserId();
      const isOthersApp =
        storedGraph.isRemote && storedGraph.owner !== currentUserId;
      if (isOthersApp) {
        storedGraph.owner = currentUserId || 'unknown';
        storedGraph.access = 'private';
      }

      // potentially save to cloud
      const savedToCloud = await this.potentiallySaveCloudGraph(
        storedGraph,
        saveNew,
        oldName,
        oldLocation,
      );
      // the copy lives in the cloud only if it was saved there
      if (isOthersApp) storedGraph.isRemote = savedToCloud;
      const loadedGraphId = PPGraph.currentGraph.id;
      const existingGraphDB: StoredGraph | undefined =
        await this.db.graphs_data.get(loadedGraphId);

      const newId = this.graphIDFromNameAndLocation(newName, location);
      if (setAsCurrentGraph && isOthersApp) {
        PPGraph.currentGraph.owner = storedGraph.owner;
        PPGraph.currentGraph.access = storedGraph.access;
        PPGraph.currentGraph.isRemote = storedGraph.isRemote;
      }
      if (saveNew || existingGraphDB === undefined) {
        storedGraph.id = newId;
        await this.saveGraphToDabase(storedGraph);
        if (setAsCurrentGraph) {
          PPGraph.currentGraph.id = newId;
          this.updateLocalURL(storedGraph); // update the URL to use the new id
        }
      } else {
        // override old ID if exists
        storedGraph.id = existingGraphDB!.id;
        await this.saveGraphToDabase(storedGraph);
        // the address still points at the app it was opened from
        if (setAsCurrentGraph && isOthersApp) this.updateLocalURL(storedGraph);
      }
      if (savedApproval) rememberAppApproval(await savedApproval);
      if (setAsCurrentGraph) {
        PPGraph.currentGraph.name = newName;
        PPGraph.currentGraph.location = location;
        PPGraph.currentGraph.date = savedDate;
        PPStorage.getInstance().dateOfLastGraphLoaded = savedDate;
        InterfaceController.notifyListeners(
          ListenEvent.GraphChanged,
          this.currentGraphToIGraphSearch(),
        );
      }
      void BackendGateway.getInstance().refreshGraphsMetadata();
      // if we are not setting as current graph then dont show the toast - its annoying
      if (setAsCurrentGraph) {
        if (!savedToCloud) {
          InterfaceController.showSnackBar(
            <span>
              <b>{newName}</b> was saved to local database
            </span>,
          );
        } else {
          InterfaceController.showSnackBar(
            <span>
              <b>{newName}</b> was saved to cloud and local database
            </span>,
          );
        }
      }
      ActionHandler.setUnsavedChange(false);
    } catch (e) {
      console.error(e);
    }
    InterfaceController.hideSpinner(SAVING_GRAPH_SPINNER_MESSAGE);
  }

  async saveGraphToDabase(storedGraph: StoredGraph) {
    storedGraph.isRemote = false;
    await this.db.graphs_data.put(storedGraph);
  }

  async getLocalGraphsList(): Promise<IGraphSearch[]> {
    // Use the .keys() method to fetch only the primary keys first
    const graphIds = await PPStorage.getInstance()
      .db.graphs_data.toCollection()
      .primaryKeys();

    // Then retrieve only the necessary fields for each key
    const graphs: IGraphSearch[] = await Promise.all(
      graphIds.map(async (id) => {
        return this.db.graphs_data
          .where(':id')
          .equals(id)
          .first((graph: StoredGraph) => this.storedGraphToIGraphSearch(graph));
      }),
    );
    //console.log('graphs: ' + JSON.stringify(graphs));

    // slight hack, make sure they dont register as remote
    graphs.forEach((graph) => {
      graph.isRemote = false;
    });

    return graphs;
  }

  // the payload of ListenEvent.GraphChanged, so listeners get the full metadata
  // and not just the id and name
  currentGraphToIGraphSearch(): IGraphSearch {
    const graph = PPGraph.currentGraph;
    return {
      id: graph.id,
      name: graph.name,
      location: graph.location || DEFAULT_LOCATION,
      owner: graph.owner || 'unknown',
      date: graph.date ?? new Date(),
      access: graph.access || DEFAULT_ACCESS,
      isRemote: graph.isRemote || false,
    };
  }

  storedGraphToIGraphSearch(graph: StoredGraph): IGraphSearch {
    return {
      id: graph.isRemote
        ? this.graphIDFromNameAndLocation(graph.name, graph.location)
        : graph.id,
      location: graph.location || DEFAULT_LOCATION,
      owner: graph.owner || 'unknown',
      name: graph.name,
      date: graph.date,
      access: graph.access || DEFAULT_ACCESS,
      isRemote: graph.isRemote || false,
    };
  }

  async getResources(): Promise<any[]> {
    return PPStorage.getInstance()
      .db.localResources.toCollection()
      .sortBy('date');
  }

  async loadResource(resourceId: string): Promise<Blob> {
    let foundResource;
    return this.db
      .transaction('rw', this.db.localResources, async () => {
        const resources = await this.db.localResources.toArray();

        if (resources.length > 0) {
          foundResource = resources.find(
            (resource) => resource.id === resourceId,
          );
          if (foundResource) {
            InterfaceController.showSnackBar(
              <span>
                <b>{getFileNameFromLocalResourceId(resourceId)}</b> was loaded
                from the local storage
              </span>,
            );
            return foundResource.data;
          }
        }
        console.log('Resource not found');
        return undefined;
      })
      .catch((e) => {
        console.log(e.stack || e);
        return undefined;
      });
  }

  async storeResource(
    resourceId: string,
    size: number,
    data: Blob,
    name: string,
  ): Promise<void> {
    return this.db
      .transaction('rw', this.db.localResources, async () => {
        const resources = await this.db.localResources.toArray();
        const foundResource = resources.find(
          (resource) => resource.id === resourceId,
        );
        const fileName = getFileNameFromLocalResourceId(resourceId);

        if (foundResource === undefined) {
          await this.db.localResources.put({
            id: resourceId,
            size,
            date: new Date(),
            data,
            name,
          });

          InterfaceController.showSnackBar(
            <span>
              <b>{fileName}</b> is stored in the local storage
            </span>,
          );
          console.log(`Resource ${resourceId} was stored`);
        } else {
          await this.db.localResources.where('id').equals(resourceId).modify({
            date: new Date(),
            data,
          });
          console.log(`Resource ${resourceId} was updated`);
        }
        InterfaceController.notifyListeners(ListenEvent.ResourceUpdated, {
          id: resourceId,
        });
      })
      .catch((e) => {
        console.log(e.stack || e);
      });
  }

  async deleteResource(resourceId: string): Promise<void> {
    return this.db
      .transaction('rw', this.db.localResources, async () => {
        const resource = await this.db.localResources.get(resourceId);

        if (resource) {
          await this.db.localResources.delete(resourceId);

          const fileName = getFileNameFromLocalResourceId(resourceId);

          InterfaceController.showSnackBar(
            <span>
              <b>{fileName}</b> has been removed from the local storage
            </span>,
          );
          console.log(`Resource ${resourceId} was deleted`);

          InterfaceController.notifyListeners(ListenEvent.ResourceUpdated, {
            id: resourceId,
            deleted: true,
          });
        } else {
          console.log(`Resource ${resourceId} not found`);
        }
      })
      .catch((e) => {
        console.error(`Error deleting resource ${resourceId}:`, e.stack || e);
        InterfaceController.showSnackBar(
          <span>Error deleting resource. Please try again.</span>,
        );
      });
  }

  /** The whole current app, compressed into a link. */
  public getCurrentGraphContentLink(): string {
    const serialized = this.getDownloadReadyGraph(
      PPGraph.currentGraph.getSerializedStoredGraph(),
      true,
    );
    return (
      `https://tailrmade.app/#${constants.URL_PARAMETER_NAME.LOADURLGRAPH}=` +
      serialized
    );
  }

  public async copyCurrentGraphURLToClipboard(): Promise<void> {
    const URL = this.getCurrentGraphContentLink();
    if ((await copyText(URL, 'Copy app in a link')) === 'copied') {
      InterfaceController.showSnackBar('Copied app link to clipboard');
    }
  }

  static viewport: Viewport; // WARNING, HACK, this should not be saved, TODO improve
  /**
   * What each cloud app's listing is known to have, by owner, location and
   * name, as this session stored or fetched it: its text
   * and its picture. Lets cloud saves skip uploading what is already there.
   */
  private cloudListingTexts = new Map<string, AppListingText>();
  private cloudListingImages = new Map<string, Blob | undefined>();
  private pendingListingTexts = new Map<string, AppListingText>();
  private pendingListingImages = new Map<string, Blob | null>();
  private db: GraphDatabase; // spent a lot of effort making this private, if you want to do something with it, please go through this class
  private static instance: PPStorage;
}
