// PPStorage registers a pixi hook on window at import
(globalThis as any).window = globalThis;

// PPStorage reaches most of the app; only its listing code runs here
jest.mock('../../../src/InterfaceController', () => ({
  __esModule: true,
  default: {
    notifyListeners: jest.fn(),
    showSnackBar: jest.fn(),
    showSpinner: jest.fn(),
    hideSpinner: jest.fn(),
  },
  ListenEvent: {},
}));
jest.mock('../../../src/utils/utils', () => ({}));
jest.mock('../../../src/utils/constants', () => ({ URL_PARAMETER_NAME: {} }));
jest.mock('../../../src/utils/graphMigrations', () => ({}));
jest.mock('../../../src/utils/share', () => ({}));
jest.mock('../../../src/utils/indexedDB', () => ({ GraphDatabase: class {} }));
jest.mock('../../../src/classes/Action', () => ({
  ActionHandler: { setUnsavedChange: jest.fn() },
}));
jest.mock('../../../src/classes/NodeRisk', () => ({}));
jest.mock('../../../src/services/graphSource', () => ({}));
jest.mock('../../../src/services/appTrust', () => ({}));
jest.mock('../../../src/services/appExecution', () => ({
  appRisksAccepted: { get: () => false },
}));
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
const mockSetGraphListing = jest.fn().mockResolvedValue(true);
const mockSetGraphListingImage = jest.fn().mockResolvedValue(true);
const mockGetGraphListing = jest.fn();
const mockGetGraphListingImage = jest.fn();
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
      setGraphListing: mockSetGraphListing,
      setGraphListingImage: mockSetGraphListingImage,
      getGraphListing: mockGetGraphListing,
      getGraphListingImage: mockGetGraphListingImage,
      storeItem: mockStoreItem,
      deleteItem: mockDeleteItem,
      refreshGraphsMetadata: jest.fn(),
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

const jpeg = (byte = 1) =>
  new Blob([new Uint8Array([0xff, 0xd8, 0xff, byte])], { type: 'image/jpeg' });
const IMAGE = jpeg();

describe('app listing storage', () => {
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
      listing: {},
      listingImage: undefined,
    });
    storage = PPStorage.getInstance();
    (storage as any).db = { graphs_data: { update } };
    (storage as any).cloudListingTexts.clear();
    (storage as any).cloudListingImages.clear();
    (storage as any).pendingListingTexts.clear();
    (storage as any).pendingListingImages.clear();
  });

  it('leaves the listing out of downloads and content links', () => {
    const text = storage.getDownloadReadyGraph(
      {
        ...mockCurrentGraph,
        graphData: {},
        date: new Date(),
        listing: { title: 'Secret title' },
        listingImage: IMAGE,
      },
      false,
    );
    expect(text).not.toContain('listing');
    expect(text).not.toContain('Secret title');
    expect(JSON.parse(text).name).toBe('My app');
  });

  it('stores a local app’s listing only locally', async () => {
    await expect(
      storage.updateCurrentGraphListing({ title: ' Letters ', image: IMAGE }),
    ).resolves.toBe(true);
    expect(mockCurrentGraph.listing).toEqual({ title: 'Letters' });
    expect(mockCurrentGraph.listingImage).toBe(IMAGE);
    expect(update).toHaveBeenCalledWith('Default/My app', {
      listing: { title: 'Letters' },
      listingImage: IMAGE,
    });
    expect(mockSetGraphListing).not.toHaveBeenCalled();
    expect(mockSetGraphListingImage).not.toHaveBeenCalled();
  });

  it('keeps fields a change leaves out, and clears emptied ones', async () => {
    await storage.updateCurrentGraphListing({
      title: 'Letters',
      description: 'Counts them',
    });
    await storage.updateCurrentGraphListing({ description: '' });
    expect(mockCurrentGraph.listing).toEqual({ title: 'Letters' });
  });

  it('refuses text that is too long and pictures that are not jpegs', async () => {
    await expect(
      storage.updateCurrentGraphListing({ title: 'x'.repeat(71) }),
    ).resolves.toBe(false);
    await expect(
      storage.updateCurrentGraphListing({
        image: new Blob(['x'], { type: 'image/png' }),
      }),
    ).resolves.toBe(false);
    expect(mockCurrentGraph.listing).toEqual({});
    expect(update).not.toHaveBeenCalled();
  });

  it('sends only what changed to the cloud', async () => {
    mockCurrentGraph.isRemote = true;
    await storage.updateCurrentGraphListing({ title: 'Letters' });
    expect(mockSetGraphListing).toHaveBeenCalledWith('My app', 'Default', {
      title: 'Letters',
    });
    expect(mockSetGraphListingImage).not.toHaveBeenCalled();

    await storage.updateCurrentGraphListing({ image: IMAGE });
    expect(mockSetGraphListingImage).toHaveBeenCalledWith(
      'My app',
      'Default',
      IMAGE,
    );
    expect(mockSetGraphListing).toHaveBeenCalledTimes(1);

    await storage.updateCurrentGraphListing({ image: null });
    expect(mockCurrentGraph.listingImage).toBeUndefined();
    expect(mockSetGraphListingImage).toHaveBeenLastCalledWith(
      'My app',
      'Default',
      null,
    );
  });

  it('tries the cloud for an app saved there this session', async () => {
    mockSaveInCloud = true;
    await storage.updateCurrentGraphListing({ title: 'Letters' });
    expect(mockSetGraphListing).toHaveBeenCalled();
  });

  it('never touches the cloud copy of someone else’s app', async () => {
    Object.assign(mockCurrentGraph, { isRemote: true, owner: 'someone' });
    await storage.updateCurrentGraphListing({ title: 'Mine now' });
    expect(mockSetGraphListing).not.toHaveBeenCalled();
    await storage.fetchCurrentGraphListing();
    expect(mockGetGraphListing).not.toHaveBeenCalled();
  });

  describe('fetching a cloud app’s listing', () => {
    beforeEach(() => {
      mockCurrentGraph.isRemote = true;
    });

    it('fetches the text, and the picture when there is one', async () => {
      mockGetGraphListing.mockResolvedValue({
        title: 'Letters',
        imageUpdatedAt: '2026-12-06T10:00:00.000Z',
      });
      mockGetGraphListingImage.mockResolvedValue(IMAGE);
      await storage.fetchCurrentGraphListing();
      expect(mockCurrentGraph.listing).toEqual({ title: 'Letters' });
      expect(mockCurrentGraph.listingImage).toBe(IMAGE);
    });

    it('skips the picture request when there is none', async () => {
      mockGetGraphListing.mockResolvedValue({ title: 'Letters' });
      await storage.fetchCurrentGraphListing();
      expect(mockGetGraphListingImage).not.toHaveBeenCalled();
    });

    it('fetches once a session', async () => {
      mockGetGraphListing.mockResolvedValue({});
      await storage.fetchCurrentGraphListing();
      await storage.fetchCurrentGraphListing();
      expect(mockGetGraphListing).toHaveBeenCalledTimes(1);
    });

    it('keeps what this device has', async () => {
      mockCurrentGraph.listing = { description: 'Edited here' };
      mockGetGraphListing.mockResolvedValue({ title: 'From the cloud' });
      await storage.fetchCurrentGraphListing();
      expect(mockCurrentGraph.listing).toEqual({ description: 'Edited here' });
    });
  });

  describe('when saving to the cloud', () => {
    const storedGraph = (overrides: Record<string, unknown> = {}) =>
      ({
        ...mockCurrentGraph,
        graphData: {},
        access: 'private',
        date: new Date(),
        listing: { title: 'Letters' },
        listingImage: IMAGE,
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

    it('uploads the listing once, not on every save', async () => {
      const graph = storedGraph();
      await save(graph);
      await save(graph);
      await save(graph);
      expect(mockStoreItem).toHaveBeenCalledTimes(3);
      expect(mockSetGraphListing).toHaveBeenCalledTimes(1);
      expect(mockSetGraphListingImage).toHaveBeenCalledTimes(1);
    });

    it('uploads nothing for an app without a listing', async () => {
      await save(storedGraph({ listing: {}, listingImage: undefined }));
      expect(mockSetGraphListing).not.toHaveBeenCalled();
      expect(mockSetGraphListingImage).not.toHaveBeenCalled();
    });

    it('skips the upload when the listing was just set in the cloud', async () => {
      mockCurrentGraph.isRemote = true;
      await storage.updateCurrentGraphListing({
        title: 'Letters',
        image: IMAGE,
      });
      await save(storedGraph({ isRemote: true }));
      expect(mockSetGraphListing).toHaveBeenCalledTimes(1);
      expect(mockSetGraphListingImage).toHaveBeenCalledTimes(1);
    });

    it('skips the upload when the listing came from the cloud', async () => {
      mockCurrentGraph.isRemote = true;
      mockGetGraphListing.mockResolvedValue({
        title: 'Letters',
        imageUpdatedAt: '2026-12-06T10:00:00.000Z',
      });
      mockGetGraphListingImage.mockResolvedValue(IMAGE);
      await storage.fetchCurrentGraphListing();
      await save(storedGraph({ isRemote: true }));
      expect(mockSetGraphListing).not.toHaveBeenCalled();
      expect(mockSetGraphListingImage).not.toHaveBeenCalled();
    });

    it('uploads only the part that changed', async () => {
      await save(storedGraph());
      await save(storedGraph({ listingImage: jpeg(2) }));
      expect(mockSetGraphListing).toHaveBeenCalledTimes(1);
      expect(mockSetGraphListingImage).toHaveBeenCalledTimes(2);
      await save(
        storedGraph({ listingImage: jpeg(2), listing: { title: 'New' } }),
      );
      expect(mockSetGraphListing).toHaveBeenCalledTimes(2);
    });

    it('removes a picture the cloud copy still has', async () => {
      await save(storedGraph());
      await save(storedGraph({ listingImage: undefined }));
      expect(mockSetGraphListingImage).toHaveBeenLastCalledWith(
        'My app',
        'Default',
        null,
      );
    });

    it('uploads it to a new name, and again after renaming back', async () => {
      await save(storedGraph());
      await save(storedGraph({ name: 'Renamed' }), false, 'My app');
      expect(mockDeleteItem).toHaveBeenCalledWith('My app', 'Default', 'graph');
      await save(storedGraph(), false, 'Renamed');
      expect(mockSetGraphListing.mock.calls.map(([name]) => name)).toEqual([
        'My app',
        'Renamed',
        'My app',
      ]);
    });

    it('tries again on the next save after a failed upload', async () => {
      mockSetGraphListingImage.mockRejectedValueOnce(new Error('offline'));
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      await save(storedGraph());
      warn.mockRestore();
      await save(storedGraph());
      expect(mockSetGraphListingImage).toHaveBeenCalledTimes(2);
    });

    it('tries again when there was no cloud copy to attach it to', async () => {
      // set before its first cloud save: no cloud copy yet, a 404
      mockSetGraphListing.mockResolvedValueOnce(false);
      await storage.updateCurrentGraphListing({ title: 'Letters' });
      await save(storedGraph({ listingImage: undefined }));
      await save(storedGraph({ listingImage: undefined }));
      // the first save stores it, the second skips it
      expect(mockSetGraphListing).toHaveBeenCalledTimes(2);
    });
  });

  describe('listing persistence across reloads and failures', () => {
    it('restores the listing before renaming without opening its editor', async () => {
      mockCurrentGraph.isRemote = true;
      mockSaveInCloud = true;
      mockGetGraphListing.mockResolvedValue({
        title: 'Cloud title',
        imageUpdatedAt: '2026-12-06T10:00:00.000Z',
      });
      mockGetGraphListingImage.mockResolvedValue(IMAGE);
      mockCurrentGraph.getSerializedStoredGraph = () => ({
        ...mockCurrentGraph,
        graphData: {},
        date: new Date(),
        access: 'public',
      });
      const put = jest.fn().mockResolvedValue(undefined);
      (storage as any).db.graphs_data.get = jest
        .fn()
        .mockResolvedValue({ id: mockCurrentGraph.id });
      (storage as any).db.graphs_data.put = put;

      await storage.saveGraphAction(false, 'Renamed', 'Default');

      expect(mockSetGraphListing).toHaveBeenCalledWith('Renamed', 'Default', {
        title: 'Cloud title',
      });
      expect(mockSetGraphListingImage).toHaveBeenCalledWith(
        'Renamed',
        'Default',
        IMAGE,
      );
      expect(put).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Renamed',
          listing: { title: 'Cloud title' },
          listingImage: IMAGE,
        }),
      );
    });

    it('hydrates a cloud app again after reopening it in the same session', async () => {
      mockCurrentGraph.isRemote = true;
      mockGetGraphListing.mockResolvedValue({
        title: 'Cloud title',
        imageUpdatedAt: '2026-12-06T10:00:00.000Z',
      });
      mockGetGraphListingImage.mockResolvedValue(IMAGE);
      await storage.fetchCurrentGraphListing();
      // configureGraph calls setBaselineMetadata with the downloaded graph,
      // whose serialized data deliberately excludes the listing.
      mockCurrentGraph.listing = {};
      mockCurrentGraph.listingImage = undefined;
      await storage.fetchCurrentGraphListing();
      mockSaveInCloud = true;
      await storage.potentiallySaveCloudGraph(
        {
          ...mockCurrentGraph,
          graphData: {},
          date: new Date(),
          access: 'public',
        },
        false,
        'My app',
        'Default',
      );
      expect(mockSetGraphListing).not.toHaveBeenCalledWith(
        'My app',
        'Default',
        {},
      );
      expect(mockSetGraphListingImage).not.toHaveBeenCalledWith(
        'My app',
        'Default',
        null,
      );
      expect(mockCurrentGraph.listing).toEqual({ title: 'Cloud title' });
      expect(mockCurrentGraph.listingImage).toBe(IMAGE);
    });

    it('retries a failed picture removal on the next cloud save', async () => {
      mockCurrentGraph.isRemote = true;
      await storage.updateCurrentGraphListing({ image: IMAGE });
      mockSetGraphListingImage.mockRejectedValueOnce(new Error('offline'));
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      await expect(
        storage.updateCurrentGraphListing({ image: null }),
      ).resolves.toBe(false);
      error.mockRestore();
      mockSetGraphListingImage.mockClear();
      mockSaveInCloud = true;
      await storage.potentiallySaveCloudGraph(
        {
          ...mockCurrentGraph,
          graphData: {},
          date: new Date(),
          access: 'public',
        },
        false,
        'My app',
        'Default',
      );
      expect(mockSetGraphListingImage).toHaveBeenCalledWith(
        'My app',
        'Default',
        null,
      );
    });

    it('lets an explicit retry persist the same text after an upload failure', async () => {
      mockCurrentGraph.isRemote = true;
      mockSetGraphListing.mockRejectedValueOnce(new Error('offline'));
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      await expect(
        storage.updateCurrentGraphListing({ title: 'New title' }),
      ).resolves.toBe(false);
      error.mockRestore();
      mockSetGraphListing.mockClear();
      await expect(
        storage.updateCurrentGraphListing({ title: 'New title' }),
      ).resolves.toBe(true);
      expect(mockSetGraphListing).toHaveBeenCalledWith('My app', 'Default', {
        title: 'New title',
      });
      await storage.updateCurrentGraphListing({ title: 'New title' });
      expect(mockSetGraphListing).toHaveBeenCalledTimes(1);
    });

    it('retries cleared text even when the cloud value was never fetched', async () => {
      mockCurrentGraph.isRemote = true;
      mockCurrentGraph.listing = { title: 'Old title' };
      mockGetGraphListing.mockResolvedValue({ title: 'Old title' });
      mockSetGraphListing.mockRejectedValueOnce(new Error('offline'));
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      await expect(
        storage.updateCurrentGraphListing({ title: '' }),
      ).resolves.toBe(false);
      error.mockRestore();
      // A fetch after the failure must not put the old text back either.
      await storage.fetchCurrentGraphListing();
      expect(mockCurrentGraph.listing).toEqual({});
      mockSaveInCloud = true;
      await storage.potentiallySaveCloudGraph(
        {
          ...mockCurrentGraph,
          graphData: {},
          date: new Date(),
          access: 'public',
        },
        false,
        'My app',
        'Default',
      );
      expect(mockSetGraphListing).toHaveBeenCalledTimes(2);
      expect(mockSetGraphListing).toHaveBeenLastCalledWith(
        'My app',
        'Default',
        {},
      );
    });

    it('retries both parts when the text upload prevents the image upload', async () => {
      mockCurrentGraph.isRemote = true;
      mockSetGraphListing.mockRejectedValueOnce(new Error('offline'));
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      const changes = { title: 'New title', image: IMAGE };
      await expect(storage.updateCurrentGraphListing(changes)).resolves.toBe(
        false,
      );
      error.mockRestore();
      expect(mockSetGraphListingImage).not.toHaveBeenCalled();
      await expect(storage.updateCurrentGraphListing(changes)).resolves.toBe(
        true,
      );
      expect(mockSetGraphListing).toHaveBeenCalledTimes(2);
      expect(mockSetGraphListingImage).toHaveBeenCalledWith(
        'My app',
        'Default',
        IMAGE,
      );
    });

    it('retries an unchanged local edit after IndexedDB fails', async () => {
      update.mockRejectedValueOnce(new Error('storage unavailable'));
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      await expect(
        storage.updateCurrentGraphListing({ title: 'New title' }),
      ).resolves.toBe(false);
      error.mockRestore();
      await expect(
        storage.updateCurrentGraphListing({ title: 'New title' }),
      ).resolves.toBe(true);
      expect(update).toHaveBeenCalledTimes(2);
    });

    it('does not resurrect a picture removed while its initial fetch is pending', async () => {
      mockCurrentGraph.isRemote = true;
      mockCurrentGraph.listingImage = IMAGE;
      mockGetGraphListing.mockResolvedValue({
        imageUpdatedAt: '2026-12-06T10:00:00.000Z',
      });
      let finishImage: (image: Blob) => void;
      mockGetGraphListingImage.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishImage = resolve;
          }),
      );
      const fetching = storage.fetchCurrentGraphListing();
      await Promise.resolve();
      await storage.updateCurrentGraphListing({ image: null });
      finishImage!(IMAGE);
      await fetching;
      expect(mockCurrentGraph.listingImage).toBeUndefined();
    });
  });
});
