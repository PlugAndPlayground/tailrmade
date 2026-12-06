// PPStorage registers a pixi hook on window at import
(globalThis as any).window = globalThis;

// PPStorage reaches most of the app; only its thumbnail code runs here
jest.mock('../../../src/InterfaceController', () => ({
  __esModule: true,
  default: { notifyListeners: jest.fn(), showSnackBar: jest.fn() },
  ListenEvent: {},
}));
jest.mock('../../../src/utils/utils', () => ({}));
jest.mock('../../../src/utils/constants', () => ({ URL_PARAMETER_NAME: {} }));
jest.mock('../../../src/utils/graphMigrations', () => ({}));
jest.mock('../../../src/utils/share', () => ({}));
jest.mock('../../../src/utils/indexedDB', () => ({ GraphDatabase: class {} }));
jest.mock('../../../src/classes/Action', () => ({ ActionHandler: {} }));
jest.mock('../../../src/classes/NodeRisk', () => ({}));
jest.mock('../../../src/services/graphSource', () => ({}));
jest.mock('../../../src/services/appTrust', () => ({}));
jest.mock('../../../src/services/appExecution', () => ({}));
jest.mock('pixi.js', () => ({}));
jest.mock('pixi-viewport', () => ({}));
const mockCurrentGraph: any = {};
jest.mock('../../../src/classes/GraphClass', () => ({
  __esModule: true,
  default: {
    get currentGraph() {
      return mockCurrentGraph;
    },
  },
}));
const mockSetGraphThumbnail = jest.fn().mockResolvedValue(true);
const mockGetGraphThumbnail = jest.fn();
const mockStoreItem = jest.fn().mockResolvedValue(undefined);
const mockDeleteItem = jest.fn().mockResolvedValue(true);
let mockLoggedIn = true;
let mockSaveInCloud = false;
jest.mock('../../../src/services/BackendGateway', () => ({
  BackendGateway: {
    getInstance: () => ({
      getIsLoggedIn: () => mockLoggedIn,
      getCurrentUserId: () => 'me',
      getUserPreferences: async () => ({ saveInCloud: mockSaveInCloud }),
      setGraphThumbnail: mockSetGraphThumbnail,
      getGraphThumbnail: mockGetGraphThumbnail,
      storeItem: mockStoreItem,
      deleteItem: mockDeleteItem,
    }),
  },
}));
jest.mock('../../../src/services/shared-types', () => ({
  ...jest.requireActual('../../../src/services/shared-types'),
  CLOUD_MODE: true,
}));

import type PPStorageType from '../../../src/PPStorage';

// required, not imported, so that window above exists first
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PPStorage: typeof PPStorageType =
  require('../../../src/PPStorage').default;

const JPEG = 'data:image/jpeg;base64,/9j/AAA';

describe('app thumbnail storage', () => {
  let storage: PPStorageType;
  const update = jest.fn().mockResolvedValue(1);

  beforeEach(() => {
    jest.clearAllMocks();
    mockLoggedIn = true;
    mockSaveInCloud = false;
    Object.assign(mockCurrentGraph, {
      id: 'Default/My app',
      name: 'My app',
      location: 'Default',
      owner: 'me',
      isRemote: false,
      thumbnail: undefined,
    });
    storage = PPStorage.getInstance();
    (storage as any).db = { graphs_data: { update } };
    (storage as any).cloudThumbnails.clear();
  });

  it('leaves the picture out of downloads and content links', () => {
    const text = storage.getDownloadReadyGraph(
      { ...mockCurrentGraph, graphData: {}, date: new Date(), thumbnail: JPEG },
      false,
    );
    expect(text).not.toContain('thumbnail');
    expect(JSON.parse(text).name).toBe('My app');
  });

  it('stores a local app’s picture only locally', async () => {
    await expect(storage.setCurrentGraphThumbnail(JPEG)).resolves.toBe(true);
    expect(mockCurrentGraph.thumbnail).toBe(JPEG);
    expect(update).toHaveBeenCalledWith('Default/My app', { thumbnail: JPEG });
    expect(mockSetGraphThumbnail).not.toHaveBeenCalled();
  });

  it('stores it in the cloud for a cloud app, and removes it', async () => {
    mockCurrentGraph.isRemote = true;
    await storage.setCurrentGraphThumbnail(JPEG);
    expect(mockSetGraphThumbnail).toHaveBeenCalledWith(
      'My app',
      'Default',
      JPEG,
    );
    await storage.setCurrentGraphThumbnail(null);
    expect(mockCurrentGraph.thumbnail).toBeUndefined();
    expect(mockSetGraphThumbnail).toHaveBeenLastCalledWith(
      'My app',
      'Default',
      null,
    );
  });

  it('tries the cloud for an app saved there this session', async () => {
    mockSaveInCloud = true;
    await storage.setCurrentGraphThumbnail(JPEG);
    expect(mockSetGraphThumbnail).toHaveBeenCalled();
  });

  it('never touches the cloud copy of someone else’s app', async () => {
    Object.assign(mockCurrentGraph, { isRemote: true, owner: 'someone' });
    await storage.setCurrentGraphThumbnail(JPEG);
    expect(mockSetGraphThumbnail).not.toHaveBeenCalled();
    await storage.fetchCurrentGraphThumbnail();
    expect(mockGetGraphThumbnail).not.toHaveBeenCalled();
  });

  it('fetches the picture of a cloud app opened without it', async () => {
    mockCurrentGraph.isRemote = true;
    mockGetGraphThumbnail.mockResolvedValue(JPEG);
    await storage.fetchCurrentGraphThumbnail();
    expect(mockCurrentGraph.thumbnail).toBe(JPEG);
  });

  describe('when saving to the cloud', () => {
    const storedGraph = (overrides: Record<string, unknown> = {}) =>
      ({
        ...mockCurrentGraph,
        graphData: {},
        access: 'private',
        date: new Date(),
        thumbnail: JPEG,
        ...overrides,
      }) as any;
    const save = (graph: any, saveNew = false, oldName = graph.name) =>
      storage.potentiallySaveCloudGraph(
        graph,
        saveNew,
        oldName,
        graph.location,
      );

    beforeEach(() => {
      mockSaveInCloud = true;
    });

    it('uploads the picture once, not on every save', async () => {
      const graph = storedGraph();
      await save(graph);
      await save(graph);
      await save(graph);
      expect(mockStoreItem).toHaveBeenCalledTimes(3);
      expect(mockSetGraphThumbnail).toHaveBeenCalledTimes(1);
    });

    it('skips the upload when the picture was just set in the cloud', async () => {
      mockCurrentGraph.isRemote = true;
      await storage.setCurrentGraphThumbnail(JPEG);
      await save(storedGraph({ isRemote: true }));
      expect(mockSetGraphThumbnail).toHaveBeenCalledTimes(1);
    });

    it('skips the upload when the picture came from the cloud', async () => {
      mockCurrentGraph.isRemote = true;
      mockGetGraphThumbnail.mockResolvedValue(JPEG);
      await storage.fetchCurrentGraphThumbnail();
      await save(storedGraph({ isRemote: true }));
      expect(mockSetGraphThumbnail).not.toHaveBeenCalled();
    });

    it('uploads a changed picture', async () => {
      await save(storedGraph());
      await save(storedGraph({ thumbnail: `${JPEG}B` }));
      expect(mockSetGraphThumbnail).toHaveBeenCalledTimes(2);
      expect(mockSetGraphThumbnail).toHaveBeenLastCalledWith(
        'My app',
        'Default',
        `${JPEG}B`,
      );
    });

    it('uploads it to a new name, and again after renaming back', async () => {
      await save(storedGraph());
      await save(storedGraph({ name: 'Renamed' }), false, 'My app');
      expect(mockDeleteItem).toHaveBeenCalledWith('My app', 'Default', 'graph');
      await save(storedGraph(), false, 'Renamed');
      expect(mockSetGraphThumbnail.mock.calls.map(([name]) => name)).toEqual([
        'My app',
        'Renamed',
        'My app',
      ]);
    });

    it('tries again on the next save after a failed upload', async () => {
      mockSetGraphThumbnail.mockRejectedValueOnce(new Error('offline'));
      await save(storedGraph());
      await save(storedGraph());
      expect(mockSetGraphThumbnail).toHaveBeenCalledTimes(2);
    });

    it('tries again when there was no cloud copy to attach it to', async () => {
      // set before its first cloud save: no cloud copy yet, a 404
      mockSetGraphThumbnail.mockResolvedValueOnce(false);
      await storage.setCurrentGraphThumbnail(JPEG);
      await save(storedGraph());
      await save(storedGraph());
      // the first save stores it, the second skips it
      expect(mockSetGraphThumbnail).toHaveBeenCalledTimes(2);
    });
  });
});
