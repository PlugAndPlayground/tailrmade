// The parts of the AT Protocol the atproto nodes share: finding an account,
// reading its public records, turning references into links, and reading
// Jetstream's live stream. Kept free of graph code so it can be tested alone.
// Everything here reads public data only and sends no credentials.

export const PUBLIC_APPVIEW = 'https://public.api.bsky.app';
export const PLC_DIRECTORY = 'https://plc.directory';
export const BSKY_WEB = 'https://bsky.app';
export const BSKY_CDN = 'https://cdn.bsky.app';

// listRecords returns at most this many records per request
export const MAX_PAGE_SIZE = 100;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const defaultFetch: Fetch = (url, init) => fetch(url, init);

export class AtprotoError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'AtprotoError';
  }
}

const DID_PATTERN = /^did:[a-z]+:[a-zA-Z0-9._:%-]+$/;
// one or more labels and a top-level domain that does not start with a digit
const HANDLE_PATTERN =
  /^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
const NSID_PATTERN =
  /^[a-zA-Z]([a-zA-Z0-9-]{0,62})?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,62})?)+(\.\*)?$/;

export const isDid = (value: string): boolean => DID_PATTERN.test(value);
export const isHandle = (value: string): boolean =>
  value.length <= 253 && HANDLE_PATTERN.test(value);
export const isNsid = (value: string): boolean => NSID_PATTERN.test(value);

/** "@Alice.bsky.social " → "alice.bsky.social"; DIDs are kept as they are. */
export function normalizeAccount(value: unknown): string {
  const text = String(value ?? '').trim();
  if (text.startsWith('did:')) return text;
  return text.replace(/^@/, '').toLowerCase();
}

/** A comma, space or line separated list, without blanks or repeats. */
export function splitList(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value.map((item) => String(item ?? ''))
    : String(value ?? '').split(/[\s,]+/);
  return [...new Set(items.map((item) => item.trim()).filter(Boolean))];
}

async function readJSON(response: Response): Promise<any> {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { message: text.slice(0, 200) };
  }
}

/** GETs an XRPC query and returns its JSON, or throws the server's reason. */
export async function xrpcQuery(
  service: string,
  nsid: string,
  params: Record<string, string | number | boolean | undefined>,
  fetcher: Fetch = defaultFetch,
): Promise<any> {
  const url = new URL(`/xrpc/${nsid}`, service);
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      url.searchParams.set(name, String(value));
    }
  }
  let response: Response;
  try {
    response = await fetcher(url.toString());
  } catch (error) {
    throw new AtprotoError(
      `Could not reach ${url.host}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const body = await readJSON(response);
  if (!response.ok) {
    throw new AtprotoError(
      body?.message || body?.error || `${url.host} answered ${response.status}`,
      body?.error,
    );
  }
  return body;
}

export interface DidDocument {
  id: string;
  alsoKnownAs?: string[];
  service?: { id: string; type: string; serviceEndpoint: unknown }[];
  [key: string]: unknown;
}

/** Where a DID document lives: plc.directory, or the did:web host itself. */
export function didDocumentURL(did: string): string {
  if (did.startsWith('did:plc:')) return `${PLC_DIRECTORY}/${did}`;
  if (did.startsWith('did:web:')) {
    // a port is written as %3A; a further ":" would start a path, which
    // atproto does not use
    const host = decodeURIComponent(did.slice('did:web:'.length));
    if (!/^[^:/]+(:\d+)?$/.test(host)) {
      throw new AtprotoError(`${did} is not a did:web atproto supports.`);
    }
    return `https://${host}/.well-known/did.json`;
  }
  throw new AtprotoError(`${did} uses a DID method atproto does not support.`);
}

export async function fetchDidDocument(
  did: string,
  fetcher: Fetch = defaultFetch,
): Promise<DidDocument> {
  const url = didDocumentURL(did);
  let response: Response;
  try {
    response = await fetcher(url);
  } catch (error) {
    throw new AtprotoError(
      `Could not reach ${new URL(url).host}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 404) throw new AtprotoError(`${did} was not found.`);
  const document = await readJSON(response);
  if (!response.ok || document?.id !== did) {
    throw new AtprotoError(`No valid DID document for ${did}.`);
  }
  return document as DidDocument;
}

/** The account's PDS, the server that holds its records. */
export function pdsFromDidDocument(document: DidDocument): string | undefined {
  const service = (document.service ?? []).find(
    (entry) =>
      (entry.id === '#atproto_pds' ||
        entry.id === `${document.id}#atproto_pds`) &&
      entry.type === 'AtprotoPersonalDataServer',
  );
  const endpoint = service?.serviceEndpoint;
  if (typeof endpoint !== 'string') return undefined;
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' || url.hostname === 'localhost'
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

/** The handle the DID document claims; only true once it points back. */
export function handleFromDidDocument(
  document: DidDocument,
): string | undefined {
  const aka = (document.alsoKnownAs ?? []).find((entry) =>
    entry.startsWith('at://'),
  );
  const handle = aka?.slice('at://'.length).toLowerCase();
  return handle && isHandle(handle) ? handle : undefined;
}

export async function resolveHandle(
  handle: string,
  fetcher: Fetch = defaultFetch,
): Promise<string> {
  const { did } = await xrpcQuery(
    PUBLIC_APPVIEW,
    'com.atproto.identity.resolveHandle',
    { handle },
    fetcher,
  );
  if (typeof did !== 'string' || !isDid(did)) {
    throw new AtprotoError(`${handle} did not resolve to an account.`);
  }
  return did;
}

export interface Identity {
  did: string;
  // empty when the DID document claims none
  handle: string;
  // the handle and the DID point at each other
  handleVerified: boolean;
  pds: string;
  didDocument: DidDocument;
}

/**
 * Finds an account from a handle or a DID. A handle counts as verified only
 * when its DID document names it back, as atproto requires.
 */
export async function resolveIdentity(
  account: string,
  fetcher: Fetch = defaultFetch,
): Promise<Identity> {
  const input = normalizeAccount(account);
  if (!input) throw new AtprotoError('Enter a handle or a DID.');
  let did: string;
  let askedHandle: string | undefined;
  if (input.startsWith('did:')) {
    if (!isDid(input)) throw new AtprotoError(`${input} is not a valid DID.`);
    did = input;
  } else {
    if (!isHandle(input)) {
      throw new AtprotoError(`${input} is not a valid handle.`);
    }
    askedHandle = input;
    did = await resolveHandle(input, fetcher);
  }
  const didDocument = await fetchDidDocument(did, fetcher);
  const pds = pdsFromDidDocument(didDocument);
  if (!pds) throw new AtprotoError(`${did} names no PDS to read from.`);
  const claimed = handleFromDidDocument(didDocument);

  let handleVerified = false;
  if (askedHandle) {
    handleVerified = claimed === askedHandle;
  } else if (claimed) {
    try {
      handleVerified = (await resolveHandle(claimed, fetcher)) === did;
    } catch {
      // an unreachable handle stays unverified
    }
  }
  return { did, handle: claimed ?? '', handleVerified, pds, didDocument };
}

// Identities change rarely, and one app often asks for the same account in
// several nodes, so lookups are shared for a while.
const IDENTITY_CACHE_MS = 10 * 60 * 1000;
const identityCache = new Map<
  string,
  { expires: number; identity: Promise<Identity> }
>();

export function resolveIdentityCached(
  account: string,
  fetcher: Fetch = defaultFetch,
  now = Date.now(),
): Promise<Identity> {
  const key = normalizeAccount(account);
  const cached = identityCache.get(key);
  if (cached && cached.expires > now) return cached.identity;
  const identity = resolveIdentity(key, fetcher);
  identityCache.set(key, { expires: now + IDENTITY_CACHE_MS, identity });
  // a failed lookup is tried again next time
  identity.catch(() => identityCache.delete(key));
  return identity;
}

export function clearIdentityCache(): void {
  identityCache.clear();
}

/** The collections (record types) the account has records in. */
export async function describeRepo(
  identity: Pick<Identity, 'did' | 'pds'>,
  fetcher: Fetch = defaultFetch,
): Promise<string[]> {
  const { collections } = await xrpcQuery(
    identity.pds,
    'com.atproto.repo.describeRepo',
    { repo: identity.did },
    fetcher,
  );
  return Array.isArray(collections)
    ? collections.filter((item): item is string => typeof item === 'string')
    : [];
}

export interface FoundAccount {
  did: string;
  handle: string;
  displayName: string;
  // a cdn.bsky.app address, or empty
  avatar: string;
}

export const MAX_SEARCH_RESULTS = 25;

/**
 * Accounts whose handle or name starts like the text, as Bluesky's AppView
 * suggests them while typing. atproto itself has no network-wide search, so
 * this is Bluesky's index and its ranking.
 */
export async function searchAccounts(
  text: string,
  limit = 8,
  fetcher: Fetch = defaultFetch,
): Promise<FoundAccount[]> {
  const q = String(text ?? '')
    .trim()
    .replace(/^@/, '');
  if (!q) return [];
  const body = await xrpcQuery(
    PUBLIC_APPVIEW,
    'app.bsky.actor.searchActorsTypeahead',
    {
      q,
      limit: Math.max(1, Math.min(MAX_SEARCH_RESULTS, Math.round(limit))),
    },
    fetcher,
  );
  return (Array.isArray(body?.actors) ? body.actors : [])
    .filter((actor: any) => typeof actor?.did === 'string')
    .map((actor: any) => ({
      did: actor.did,
      handle: String(actor.handle ?? ''),
      displayName: String(actor.displayName ?? ''),
      avatar: String(actor.avatar ?? ''),
    }));
}

export interface AtprotoRecord {
  uri: string;
  // the record key, often a timestamp-based id
  rkey: string;
  cid: string;
  // the record itself, as the app that wrote it shaped it
  value: Record<string, unknown>;
  // a page showing it on the web, when there is a known one
  link: string;
}

export interface RecordPage {
  records: AtprotoRecord[];
  // where the next page starts; empty when there is none
  cursor: string;
}

export function toRecord(raw: any, handle = ''): AtprotoRecord | undefined {
  if (typeof raw?.uri !== 'string') return undefined;
  const parsed = parseAtUri(raw.uri);
  if (!parsed) return undefined;
  return {
    uri: raw.uri,
    rkey: parsed.rkey,
    cid: typeof raw.cid === 'string' ? raw.cid : '',
    value: raw.value && typeof raw.value === 'object' ? raw.value : {},
    link: webLink(parsed.repo, parsed.collection, parsed.rkey, handle),
  };
}

/** One page of an account's records in one collection, newest first by default. */
export async function listRecordsPage(
  identity: Pick<Identity, 'did' | 'pds' | 'handle'>,
  collection: string,
  {
    limit = 50,
    cursor = '',
    oldestFirst = false,
  }: { limit?: number; cursor?: string; oldestFirst?: boolean } = {},
  fetcher: Fetch = defaultFetch,
): Promise<RecordPage> {
  if (!isNsid(collection) || collection.endsWith('.*')) {
    throw new AtprotoError(
      `"${collection}" is not a collection name, like app.bsky.feed.post.`,
    );
  }
  const body = await xrpcQuery(
    identity.pds,
    'com.atproto.repo.listRecords',
    {
      repo: identity.did,
      collection,
      limit: Math.max(1, Math.min(MAX_PAGE_SIZE, Math.round(limit))),
      cursor: cursor || undefined,
      reverse: oldestFirst ? true : undefined,
    },
    fetcher,
  );
  const records = (Array.isArray(body.records) ? body.records : [])
    .map((raw) => toRecord(raw, identity.handle))
    .filter(Boolean) as AtprotoRecord[];
  return {
    records,
    cursor:
      typeof body.cursor === 'string' && records.length ? body.cursor : '',
  };
}

/** Pages through records until `limit` are read or none are left. */
export async function listRecords(
  identity: Pick<Identity, 'did' | 'pds' | 'handle'>,
  collection: string,
  {
    limit = 50,
    cursor = '',
    oldestFirst = false,
  }: { limit?: number; cursor?: string; oldestFirst?: boolean } = {},
  fetcher: Fetch = defaultFetch,
): Promise<RecordPage> {
  const records: AtprotoRecord[] = [];
  let next = cursor;
  do {
    const page = await listRecordsPage(
      identity,
      collection,
      {
        limit: Math.min(MAX_PAGE_SIZE, limit - records.length),
        cursor: next,
        oldestFirst,
      },
      fetcher,
    );
    records.push(...page.records);
    next = page.cursor;
  } while (next && records.length < limit);
  return { records, cursor: next };
}

export async function getRecord(
  identity: Pick<Identity, 'did' | 'pds' | 'handle'>,
  collection: string,
  rkey: string,
  fetcher: Fetch = defaultFetch,
): Promise<AtprotoRecord> {
  const body = await xrpcQuery(
    identity.pds,
    'com.atproto.repo.getRecord',
    { repo: identity.did, collection, rkey },
    fetcher,
  );
  const record = toRecord(body, identity.handle);
  if (!record) throw new AtprotoError('The record could not be read.');
  return record;
}

export interface AtUri {
  // a DID or a handle, as written
  repo: string;
  collection: string;
  rkey: string;
}

/**
 * Reads at://repo/collection/rkey, and the bsky.app links people copy:
 * /profile/<repo>/post/<rkey>, /profile/<repo>/feed/<rkey> and
 * /profile/<repo>/lists/<rkey>. A bare repo or repo/collection is allowed.
 */
export function parseAtUri(value: unknown): AtUri | undefined {
  const text = String(value ?? '').trim();
  const web = text.match(
    /^https?:\/\/(?:www\.)?bsky\.app\/profile\/([^/?#]+)(?:\/(post|feed|lists)\/([^/?#]+))?\/?(?:[?#].*)?$/,
  );
  if (web) {
    const collection =
      {
        post: 'app.bsky.feed.post',
        feed: 'app.bsky.feed.generator',
        lists: 'app.bsky.graph.list',
      }[web[2] ?? ''] ?? '';
    return {
      repo: normalizeAccount(decodeURIComponent(web[1])),
      collection,
      rkey: web[3] ?? '',
    };
  }
  const at = text.match(
    /^at:\/\/([^/?#]+)(?:\/([^/?#]+))?(?:\/([^/?#]+))?\/?$/,
  );
  if (!at) return undefined;
  const repo = normalizeAccount(decodeURIComponent(at[1]));
  if (!isDid(repo) && !isHandle(repo)) return undefined;
  if (at[2] && !isNsid(at[2])) return undefined;
  return { repo, collection: at[2] ?? '', rkey: at[3] ?? '' };
}

export function buildAtUri({ repo, collection, rkey }: AtUri): string {
  return ['at:/', repo, collection, rkey].filter(Boolean).join('/');
}

/**
 * A page that shows the record on the web. Bluesky shows posts, feeds, lists
 * and profiles; other collections have no page everyone agrees on, so they
 * get none. The handle reads better in the link than the DID.
 */
export function webLink(
  repo: string,
  collection: string,
  rkey: string,
  handle = '',
): string {
  const who = encodeURIComponent(handle || repo);
  const path = {
    'app.bsky.feed.post': 'post',
    'app.bsky.feed.generator': 'feed',
    'app.bsky.graph.list': 'lists',
  }[collection];
  if (path && rkey) return `${BSKY_WEB}/profile/${who}/${path}/${rkey}`;
  if (!collection || collection === 'app.bsky.actor.profile') {
    return `${BSKY_WEB}/profile/${who}`;
  }
  return '';
}

/**
 * The CID of a blob, from a blob reference as records hold it
 * ({ $type: "blob", ref: { $link } }), the older { cid } form, an image
 * embed ({ image: blob }), or the CID itself.
 */
export function blobCid(value: unknown): string {
  if (typeof value === 'string')
    return /^[a-z0-9]{20,}$/i.test(value.trim()) ? value.trim() : '';
  if (!value || typeof value !== 'object') return '';
  const blob = value as Record<string, any>;
  if (blob.image) return blobCid(blob.image);
  if (typeof blob.ref?.$link === 'string') return blob.ref.$link;
  if (typeof blob.ref === 'string') return blob.ref;
  if (typeof blob.cid === 'string') return blob.cid;
  return '';
}

export type ImageSize = 'Thumbnail' | 'Full size' | 'Original';
export const IMAGE_SIZES: ImageSize[] = ['Thumbnail', 'Full size', 'Original'];

/**
 * Where an image blob can be shown from. Thumbnail and Full size come from
 * Bluesky's image CDN, resized and as JPEG. Original is the file as uploaded,
 * straight from the account's PDS, which needs the PDS address.
 */
export function imageURL(
  did: string,
  cid: string,
  size: ImageSize = 'Thumbnail',
  pds = '',
): string {
  if (!isDid(did) || !cid) return '';
  if (size === 'Original') {
    if (!pds) return '';
    const url = new URL('/xrpc/com.atproto.sync.getBlob', pds);
    url.searchParams.set('did', did);
    url.searchParams.set('cid', cid);
    return url.toString();
  }
  const kind = size === 'Full size' ? 'feed_fullsize' : 'feed_thumbnail';
  return `${BSKY_CDN}/img/${kind}/plain/${did}/${cid}@jpeg`;
}

// The image blobs in a record: the images of a post (also next to a quote),
// a video's thumbnail is not a blob so it is left out, and the avatar and
// banner of a profile. Other records are searched for "image" fields.
export function recordImages(record: unknown): string[] {
  if (!record || typeof record !== 'object') return [];
  const value = record as Record<string, any>;
  const embed = value.embed?.media ?? value.embed;
  const fromEmbed = Array.isArray(embed?.images) ? embed.images : [];
  const found = [
    ...fromEmbed.map((entry) => blobCid(entry)),
    blobCid(value.avatar),
    blobCid(value.banner),
    blobCid(value.cover),
    blobCid(value.image),
  ].filter(Boolean);
  return [...new Set(found)];
}

// Jetstream: Bluesky's public, keyless stream of every record written on the
// network, as JSON. https://github.com/bluesky-social/jetstream

export const JETSTREAM_INSTANCES = [
  'jetstream2.us-east.bsky.network',
  'jetstream1.us-east.bsky.network',
  'jetstream1.us-west.bsky.network',
  'jetstream2.us-west.bsky.network',
];

// Jetstream accepts up to 100 collections and 10,000 accounts
const MAX_WANTED_COLLECTIONS = 100;
const MAX_WANTED_DIDS = 10000;

export interface JetstreamFilter {
  collections: string[];
  dids: string[];
}

export function jetstreamFilter(
  collections: unknown,
  dids: unknown,
): JetstreamFilter {
  const wantedCollections = splitList(collections);
  const invalid = wantedCollections.find((item) => !isNsid(item));
  if (invalid) {
    throw new AtprotoError(
      `"${invalid}" is not a collection, like app.bsky.feed.post or app.bsky.feed.*.`,
    );
  }
  const wantedDids = splitList(dids);
  const notDid = wantedDids.find((item) => !isDid(item));
  if (notDid) {
    throw new AtprotoError(
      `"${notDid}" is not a DID. Find an account's DID with the atproto account node.`,
    );
  }
  if (wantedCollections.length > MAX_WANTED_COLLECTIONS) {
    throw new AtprotoError(
      `Watch at most ${MAX_WANTED_COLLECTIONS} collections.`,
    );
  }
  if (wantedDids.length > MAX_WANTED_DIDS) {
    throw new AtprotoError(`Watch at most ${MAX_WANTED_DIDS} accounts.`);
  }
  return { collections: wantedCollections, dids: wantedDids };
}

/** The address to connect to. `cursor` (microseconds) replays from then. */
export function jetstreamURL(
  instance: string,
  filter: JetstreamFilter,
  cursor?: number,
): string {
  const host = JETSTREAM_INSTANCES.includes(instance)
    ? instance
    : JETSTREAM_INSTANCES[0];
  const url = new URL(`wss://${host}/subscribe`);
  filter.collections.forEach((item) =>
    url.searchParams.append('wantedCollections', item),
  );
  filter.dids.forEach((item) => url.searchParams.append('wantedDids', item));
  if (cursor && cursor > 0)
    url.searchParams.set('cursor', String(Math.floor(cursor)));
  return url.toString();
}

/** Changes what an open connection sends, without reconnecting. */
export function jetstreamOptionsUpdate(filter: JetstreamFilter): string {
  return JSON.stringify({
    type: 'options_update',
    payload: {
      wantedCollections: filter.collections,
      wantedDids: filter.dids,
      maxMessageSizeBytes: 0,
    },
  });
}

export type JetstreamOperation = 'create' | 'update' | 'delete';

export interface JetstreamEvent {
  // commit: a record changed; identity: a handle changed; account: an account
  // was activated, deactivated or taken down
  kind: 'commit' | 'identity' | 'account';
  did: string;
  // when Jetstream saw it, in microseconds; also the cursor to resume from
  timeUs: number;
  time: string;
  operation?: JetstreamOperation;
  collection?: string;
  rkey?: string;
  uri?: string;
  cid?: string;
  // the record, for creates and updates
  record?: Record<string, unknown>;
  link?: string;
  handle?: string;
  active?: boolean;
  status?: string;
}

export const EVENT_FILTERS = [
  'New records',
  'New and changed records',
  'All record changes',
  'Everything',
] as const;
export type EventFilter = (typeof EVENT_FILTERS)[number];

/** Jetstream's message as one flat event, or undefined if `filter` drops it. */
export function toJetstreamEvent(
  message: unknown,
  filter: EventFilter = 'New records',
): JetstreamEvent | undefined {
  const raw = message as Record<string, any>;
  if (!raw || typeof raw !== 'object' || typeof raw.did !== 'string') {
    return undefined;
  }
  const timeUs = Number(raw.time_us) || 0;
  const base = {
    did: raw.did,
    timeUs,
    time: timeUs ? new Date(timeUs / 1000).toISOString() : '',
  };
  if (raw.kind === 'commit' && raw.commit) {
    const operation = raw.commit.operation as JetstreamOperation;
    const allowed =
      filter === 'New records'
        ? operation === 'create'
        : filter === 'New and changed records'
          ? operation === 'create' || operation === 'update'
          : true;
    if (!allowed) return undefined;
    const collection = String(raw.commit.collection ?? '');
    const rkey = String(raw.commit.rkey ?? '');
    return {
      kind: 'commit',
      ...base,
      operation,
      collection,
      rkey,
      uri: buildAtUri({ repo: raw.did, collection, rkey }),
      cid: typeof raw.commit.cid === 'string' ? raw.commit.cid : undefined,
      record:
        raw.commit.record && typeof raw.commit.record === 'object'
          ? raw.commit.record
          : undefined,
      link: webLink(raw.did, collection, rkey),
    };
  }
  if (filter !== 'Everything') return undefined;
  if (raw.kind === 'identity') {
    return { kind: 'identity', ...base, handle: raw.identity?.handle };
  }
  if (raw.kind === 'account') {
    return {
      kind: 'account',
      ...base,
      active: Boolean(raw.account?.active),
      status: raw.account?.status,
    };
  }
  return undefined;
}
