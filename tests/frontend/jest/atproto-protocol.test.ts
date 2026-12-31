import {
  AtprotoError,
  blobCid,
  buildAtUri,
  clearIdentityCache,
  didDocumentURL,
  Fetch,
  handleFromDidDocument,
  imageURL,
  isNsid,
  jetstreamFilter,
  jetstreamOptionsUpdate,
  jetstreamURL,
  listRecords,
  normalizeAccount,
  parseAtUri,
  pdsFromDidDocument,
  recordImages,
  resolveIdentity,
  resolveIdentityCached,
  splitList,
  toJetstreamEvent,
  webLink,
} from '../../../src/nodes/api/atproto/protocol';

const DID = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz';
const PDS = 'https://enoki.us-east.host.bsky.network';

const didDocument = (handle = 'alice.test', pds = PDS) => ({
  '@context': ['https://www.w3.org/ns/did/v1'],
  id: DID,
  alsoKnownAs: [`at://${handle}`],
  verificationMethod: [],
  service: [
    {
      id: '#atproto_pds',
      type: 'AtprotoPersonalDataServer',
      serviceEndpoint: pds,
    },
  ],
});

const json = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as Response;

// answers by URL, and records every request
function fakeFetch(routes: Record<string, (url: URL) => Response>) {
  const calls: string[] = [];
  const fetcher: Fetch = async (address) => {
    calls.push(address);
    const url = new URL(address);
    const key = Object.keys(routes).find((route) =>
      (url.origin + url.pathname).startsWith(route),
    );
    if (!key) throw new TypeError(`no route for ${address}`);
    return routes[key](url);
  };
  return { fetcher, calls };
}

describe('names and lists', () => {
  it('normalizes accounts', () => {
    expect(normalizeAccount(' @Alice.Bsky.Social ')).toBe('alice.bsky.social');
    expect(normalizeAccount(DID)).toBe(DID);
  });

  it('splits lists and drops repeats', () => {
    expect(splitList('a.b.c, a.b.c\nd.e.f  ')).toEqual(['a.b.c', 'd.e.f']);
    expect(splitList(['x.y.z', '', 'x.y.z'])).toEqual(['x.y.z']);
    expect(splitList(undefined)).toEqual([]);
  });

  it('knows collection names', () => {
    expect(isNsid('app.bsky.feed.post')).toBe(true);
    expect(isNsid('app.bsky.feed.*')).toBe(true);
    expect(isNsid('post')).toBe(false);
    expect(isNsid('app.bsky.feed post')).toBe(false);
  });
});

describe('DID documents', () => {
  it('finds where documents live', () => {
    expect(didDocumentURL(DID)).toBe(`https://plc.directory/${DID}`);
    expect(didDocumentURL('did:web:example.com')).toBe(
      'https://example.com/.well-known/did.json',
    );
    expect(didDocumentURL('did:web:localhost%3A8080')).toBe(
      'https://localhost:8080/.well-known/did.json',
    );
    expect(() => didDocumentURL('did:web:example.com:user')).toThrow(
      AtprotoError,
    );
    expect(() => didDocumentURL('did:key:z6Mk')).toThrow(AtprotoError);
  });

  it('reads the PDS and handle', () => {
    expect(pdsFromDidDocument(didDocument())).toBe(PDS);
    expect(pdsFromDidDocument(didDocument('a.test', 'http://evil.test'))).toBe(
      undefined,
    );
    expect(
      pdsFromDidDocument({ ...didDocument(), service: [] }),
    ).toBeUndefined();
    expect(handleFromDidDocument(didDocument('Bob.Test'))).toBe('bob.test');
  });
});

describe('resolving accounts', () => {
  beforeEach(() => clearIdentityCache());

  const routes = (handle = 'alice.test') => ({
    'https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle': (
      url: URL,
    ) =>
      url.searchParams.get('handle') === handle
        ? json({ did: DID })
        : json(
            { error: 'InvalidRequest', message: 'Unable to resolve handle' },
            400,
          ),
    [`https://plc.directory/${DID}`]: () => json(didDocument(handle)),
  });

  it('resolves a handle and verifies it both ways', async () => {
    const { fetcher } = fakeFetch(routes());
    const identity = await resolveIdentity('@Alice.test', fetcher);
    expect(identity).toMatchObject({
      did: DID,
      handle: 'alice.test',
      handleVerified: true,
      pds: PDS,
    });
  });

  it('does not verify a handle the DID document does not claim', async () => {
    const { fetcher } = fakeFetch({
      ...routes(),
      [`https://plc.directory/${DID}`]: () => json(didDocument('other.test')),
    });
    const identity = await resolveIdentity('alice.test', fetcher);
    expect(identity.handleVerified).toBe(false);
    expect(identity.handle).toBe('other.test');
  });

  it('resolves a DID and checks its handle', async () => {
    const { fetcher, calls } = fakeFetch(routes());
    const identity = await resolveIdentity(DID, fetcher);
    expect(identity.handle).toBe('alice.test');
    expect(identity.handleVerified).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('explains what went wrong', async () => {
    const { fetcher } = fakeFetch(routes());
    await expect(resolveIdentity('nobody.test', fetcher)).rejects.toThrow(
      'Unable to resolve handle',
    );
    await expect(resolveIdentity('not a handle', fetcher)).rejects.toThrow(
      'not a valid handle',
    );
    await expect(resolveIdentity('', fetcher)).rejects.toThrow(
      'Enter a handle or a DID',
    );
  });

  it('shares lookups and retries failed ones', async () => {
    const { fetcher, calls } = fakeFetch(routes());
    await Promise.all([
      resolveIdentityCached('alice.test', fetcher),
      resolveIdentityCached('@ALICE.test', fetcher),
    ]);
    expect(calls).toHaveLength(2);

    const failing = fakeFetch({});
    await expect(
      resolveIdentityCached('carol.test', failing.fetcher),
    ).rejects.toThrow('Could not reach');
    await expect(
      resolveIdentityCached('carol.test', failing.fetcher),
    ).rejects.toThrow();
    expect(failing.calls).toHaveLength(2);
  });
});

describe('listing records', () => {
  const identity = { did: DID, pds: PDS, handle: 'alice.test' };
  // 250 posts, newest first, served 100 at a time
  const posts = Array.from({ length: 250 }, (_, i) => ({
    uri: `at://${DID}/app.bsky.feed.post/${String(1000 - i)}`,
    cid: `bafy${i}`,
    value: { $type: 'app.bsky.feed.post', text: `post ${i}` },
  }));
  const listRoute = {
    [`${PDS}/xrpc/com.atproto.repo.listRecords`]: (url: URL) => {
      const limit = Number(url.searchParams.get('limit'));
      const start = Number(url.searchParams.get('cursor') ?? 0);
      const page = posts.slice(start, start + limit);
      const next = start + limit;
      return json({
        records: page,
        ...(next < posts.length ? { cursor: String(next) } : {}),
      });
    },
  };

  it('pages until the limit and links posts', async () => {
    const { fetcher, calls } = fakeFetch(listRoute);
    const page = await listRecords(
      identity,
      'app.bsky.feed.post',
      { limit: 150 },
      fetcher,
    );
    expect(page.records).toHaveLength(150);
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0]).searchParams.get('limit')).toBe('100');
    expect(new URL(calls[1]).searchParams.get('limit')).toBe('50');
    expect(page.cursor).toBe('150');
    expect(page.records[0]).toMatchObject({
      rkey: '1000',
      cid: 'bafy0',
      link: 'https://bsky.app/profile/alice.test/post/1000',
    });
  });

  it('continues from a cursor and stops at the end', async () => {
    const { fetcher } = fakeFetch(listRoute);
    const page = await listRecords(
      identity,
      'app.bsky.feed.post',
      { limit: 200, cursor: '150' },
      fetcher,
    );
    expect(page.records).toHaveLength(100);
    expect(page.cursor).toBe('');
  });

  it('asks for oldest first only when wanted', async () => {
    const { fetcher, calls } = fakeFetch(listRoute);
    await listRecords(identity, 'app.bsky.feed.post', { limit: 1 }, fetcher);
    await listRecords(
      identity,
      'app.bsky.feed.post',
      { limit: 1, oldestFirst: true },
      fetcher,
    );
    expect(new URL(calls[0]).searchParams.has('reverse')).toBe(false);
    expect(new URL(calls[1]).searchParams.get('reverse')).toBe('true');
  });

  it('rejects what is not a collection', async () => {
    const { fetcher, calls } = fakeFetch(listRoute);
    await expect(listRecords(identity, 'posts', {}, fetcher)).rejects.toThrow(
      'is not a collection',
    );
    await expect(
      listRecords(identity, 'app.bsky.feed.*', {}, fetcher),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe('addresses and links', () => {
  it('reads at:// addresses and bsky.app links', () => {
    expect(parseAtUri(`at://${DID}/app.bsky.feed.post/3k2a`)).toEqual({
      repo: DID,
      collection: 'app.bsky.feed.post',
      rkey: '3k2a',
    });
    expect(
      parseAtUri('https://bsky.app/profile/Alice.test/post/3k2a?ref=x'),
    ).toEqual({
      repo: 'alice.test',
      collection: 'app.bsky.feed.post',
      rkey: '3k2a',
    });
    expect(parseAtUri('https://bsky.app/profile/alice.test')).toEqual({
      repo: 'alice.test',
      collection: '',
      rkey: '',
    });
    expect(parseAtUri('at://alice.test')).toEqual({
      repo: 'alice.test',
      collection: '',
      rkey: '',
    });
    expect(parseAtUri('at://not a repo/x')).toBeUndefined();
    expect(parseAtUri('https://example.com')).toBeUndefined();
  });

  it('round-trips and links', () => {
    const uri = `at://${DID}/app.bsky.feed.post/3k2a`;
    expect(buildAtUri(parseAtUri(uri)!)).toBe(uri);
    expect(webLink(DID, 'app.bsky.feed.post', '3k2a')).toBe(
      `https://bsky.app/profile/${encodeURIComponent(DID)}/post/3k2a`,
    );
    expect(webLink(DID, 'app.bsky.feed.like', '3k2a')).toBe('');
    expect(webLink(DID, 'app.bsky.actor.profile', 'self', 'alice.test')).toBe(
      'https://bsky.app/profile/alice.test',
    );
  });
});

describe('images', () => {
  const ref = (cid: string) => ({
    $type: 'blob',
    ref: { $link: cid },
    mimeType: 'image/jpeg',
    size: 1,
  });
  const CID = 'bafkreicer3po7fw5c7iq6j4y5bbicrkia3236ojlnevr7pgt7jz7m3pcsm';

  it('finds CIDs in every form records use', () => {
    expect(blobCid(ref(CID))).toBe(CID);
    expect(blobCid({ cid: CID, mimeType: 'image/png' })).toBe(CID);
    expect(blobCid({ image: ref(CID), alt: '' })).toBe(CID);
    expect(blobCid(CID)).toBe(CID);
    expect(blobCid('not a cid')).toBe('');
  });

  it('finds the images of posts, quotes and profiles', () => {
    expect(
      recordImages({
        embed: {
          $type: 'app.bsky.embed.images',
          images: [
            { image: ref('a'.repeat(30)) },
            { image: ref('b'.repeat(30)) },
          ],
        },
      }),
    ).toEqual(['a'.repeat(30), 'b'.repeat(30)]);
    expect(
      recordImages({
        embed: {
          $type: 'app.bsky.embed.recordWithMedia',
          media: { images: [{ image: ref(CID) }] },
        },
      }),
    ).toEqual([CID]);
    expect(
      recordImages({
        avatar: ref('c'.repeat(30)),
        banner: ref('d'.repeat(30)),
      }),
    ).toEqual(['c'.repeat(30), 'd'.repeat(30)]);
    expect(recordImages({ text: 'hi' })).toEqual([]);
  });

  it('builds CDN and PDS addresses', () => {
    expect(imageURL(DID, CID)).toBe(
      `https://cdn.bsky.app/img/feed_thumbnail/plain/${DID}/${CID}@jpeg`,
    );
    expect(imageURL(DID, CID, 'Full size')).toContain('/feed_fullsize/');
    expect(imageURL(DID, CID, 'Original', PDS)).toBe(
      `${PDS}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(DID)}&cid=${CID}`,
    );
    expect(imageURL(DID, CID, 'Original')).toBe('');
    expect(imageURL('alice.test', CID)).toBe('');
  });
});

describe('Jetstream', () => {
  it('checks and builds filters', () => {
    const filter = jetstreamFilter('app.bsky.feed.post, app.bsky.graph.*', DID);
    expect(filter).toEqual({
      collections: ['app.bsky.feed.post', 'app.bsky.graph.*'],
      dids: [DID],
    });
    expect(() => jetstreamFilter('posts', '')).toThrow('is not a collection');
    expect(() => jetstreamFilter('', 'alice.test')).toThrow('is not a DID');
  });

  it('builds the address and the update message', () => {
    const filter = jetstreamFilter('app.bsky.feed.post', '');
    const url = new URL(
      jetstreamURL('jetstream1.us-west.bsky.network', filter, 1234.7),
    );
    expect(url.host).toBe('jetstream1.us-west.bsky.network');
    expect(url.pathname).toBe('/subscribe');
    expect(url.searchParams.getAll('wantedCollections')).toEqual([
      'app.bsky.feed.post',
    ]);
    expect(url.searchParams.get('cursor')).toBe('1234');
    expect(new URL(jetstreamURL('evil.example', filter)).host).toBe(
      'jetstream2.us-east.bsky.network',
    );
    expect(JSON.parse(jetstreamOptionsUpdate(filter))).toEqual({
      type: 'options_update',
      payload: {
        wantedCollections: ['app.bsky.feed.post'],
        wantedDids: [],
        maxMessageSizeBytes: 0,
      },
    });
  });

  const commit = (operation: string) => ({
    did: DID,
    time_us: 1797287420184957,
    kind: 'commit',
    commit: {
      rev: '3l3qo2vutsw2b',
      operation,
      collection: 'app.bsky.feed.post',
      rkey: '3n4nyf7qhik2w',
      ...(operation === 'delete'
        ? {}
        : {
            record: { $type: 'app.bsky.feed.post', text: 'hello' },
            cid: 'bafyreia',
          }),
    },
  });

  it('flattens commits', () => {
    expect(toJetstreamEvent(commit('create'))).toEqual({
      kind: 'commit',
      did: DID,
      timeUs: 1797287420184957,
      time: new Date(1797287420184.957).toISOString(),
      operation: 'create',
      collection: 'app.bsky.feed.post',
      rkey: '3n4nyf7qhik2w',
      uri: `at://${DID}/app.bsky.feed.post/3n4nyf7qhik2w`,
      cid: 'bafyreia',
      record: { $type: 'app.bsky.feed.post', text: 'hello' },
      link: `https://bsky.app/profile/${encodeURIComponent(DID)}/post/3n4nyf7qhik2w`,
    });
  });

  it('keeps only the events asked for', () => {
    const identity = {
      did: DID,
      time_us: 1,
      kind: 'identity',
      identity: { did: DID, handle: 'alice.test', seq: 1, time: '' },
    };
    const account = {
      did: DID,
      time_us: 1,
      kind: 'account',
      account: { active: false, did: DID, seq: 1, status: 'deactivated' },
    };
    const kept = (filter) =>
      [commit('create'), commit('update'), commit('delete'), identity, account]
        .map((message) => toJetstreamEvent(message, filter))
        .map((event) => (event ? (event.operation ?? event.kind) : null));
    expect(kept('New records')).toEqual(['create', null, null, null, null]);
    expect(kept('New and changed records')).toEqual([
      'create',
      'update',
      null,
      null,
      null,
    ]);
    expect(kept('All record changes')).toEqual([
      'create',
      'update',
      'delete',
      null,
      null,
    ]);
    expect(kept('Everything')).toEqual([
      'create',
      'update',
      'delete',
      'identity',
      'account',
    ]);
    expect(toJetstreamEvent(account, 'Everything')).toMatchObject({
      active: false,
      status: 'deactivated',
    });
    expect(toJetstreamEvent('not json')).toBeUndefined();
  });
});
