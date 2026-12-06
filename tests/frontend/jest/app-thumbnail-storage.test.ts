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
});
