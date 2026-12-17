// Native atproto nodes: find an account, read its public records, turn
// image references into addresses, and watch the network live.
// Everything protocol-specific lives in protocol.ts.
import PPNode from '../../../classes/NodeClass';
import Socket from '../../../classes/SocketClass';
import UpdateBehaviourClass from '../../../classes/UpdateBehaviourClass';
import { NodeExecutionError } from '../../../classes/ErrorClass';
import {
  AtprotoReadRisk,
  NetworkRisk,
  NodeRisk,
} from '../../../classes/NodeRisk';
import { isNodeExecutionAllowed } from '../../../services/appExecution';
import { TRgba } from '../../../utils/color';
import { NODE_TYPE_COLOR, SOCKET_TYPE } from '../../../utils/constants';
import { AnyType } from '../../datatypes/anyType';
import { ArrayType } from '../../datatypes/arrayType';
import { BooleanType } from '../../datatypes/booleanType';
import { EnumType } from '../../datatypes/enumType';
import { JSONType } from '../../datatypes/jsonType';
import { NumberType } from '../../datatypes/numberType';
import { StringType } from '../../datatypes/stringType';
import { TriggerType } from '../../datatypes/triggerType';
import {
  AtprotoError,
  AtprotoRecord,
  EVENT_FILTERS,
  EventFilter,
  IMAGE_SIZES,
  ImageSize,
  JETSTREAM_INSTANCES,
  JetstreamEvent,
  JetstreamFilter,
  MAX_SEARCH_RESULTS,
  PUBLIC_APPVIEW,
  blobCid,
  describeRepo,
  getRecord,
  imageURL,
  jetstreamFilter,
  jetstreamOptionsUpdate,
  jetstreamURL,
  listRecords,
  normalizeAccount,
  parseAtUri,
  recordImages,
  resolveIdentityCached,
  searchAccounts,
  toJetstreamEvent,
} from './protocol';

const ATPROTO_TAG = 'atproto';
const DEFAULT_ACCOUNT = 'tailrmade.app';
const DEFAULT_COLLECTION = 'app.bsky.feed.post';

const accountName = 'Account';
const collectionName = 'Collection';
const recordKeyName = 'Record key';

// Protocol errors are the user's to fix (a typo in a handle, a missing
// record), so they show as the node's error without a stack.
const asNodeError = (error: unknown): Error =>
  error instanceof AtprotoError
    ? new NodeExecutionError(error.message)
    : (error as Error);

const enumOptions = (values: readonly string[]) =>
  values.map((text) => ({ text, value: text }));

abstract class AtprotoNode extends PPNode {
  public getTags(): string[] {
    return ['Input', ATPROTO_TAG].concat(super.getTags());
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.INPUT);
  }
}

export class AtprotoAccount extends AtprotoNode {
  public getRisks(): NodeRisk[] {
    return [new AtprotoReadRisk(this.getStaticInputData(accountName).value)];
  }

  public getName(): string {
    return 'atproto account';
  }

  public getDescription(): string {
    return 'Finds an atproto account, such as a Bluesky account, from its handle or DID';
  }

  public getDocs(): string {
    return `Enter a handle like alice.bsky.social or a DID like did:plc:… in "Account".

- "DID" is the account's permanent id. Handles can change, DIDs do not.
- "Handle" is the handle the account claims, and "Handle verified" is true
  when that handle points back at the account, as atproto requires.
- "PDS" is the server that holds the account's data.
- "Collections" lists the kinds of records the account has, one per app that
  wrote them, for example app.bsky.feed.post for Bluesky posts. Pass one to
  "atproto records" to read them.

Only public data is read and no login is needed. Lookups are kept for ten
minutes, so several nodes asking for the same account cost one lookup.`;
  }

  public getUpdateBehaviour(): UpdateBehaviourClass {
    return new UpdateBehaviourClass(true, true, false, 1000, this);
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(
        SOCKET_TYPE.IN,
        accountName,
        new StringType(),
        DEFAULT_ACCOUNT,
      ),
      new Socket(SOCKET_TYPE.OUT, 'DID', new StringType(), ''),
      new Socket(SOCKET_TYPE.OUT, 'Handle', new StringType(), ''),
      new Socket(SOCKET_TYPE.OUT, 'Handle verified', new BooleanType(), false),
      new Socket(SOCKET_TYPE.OUT, 'PDS', new StringType(), ''),
      new Socket(SOCKET_TYPE.OUT, 'Collections', new ArrayType(), []),
      new Socket(SOCKET_TYPE.OUT, 'DID document', new JSONType(), {}),
    ];
  }

  protected async onExecute(
    input: Record<string, any>,
    output: Record<string, unknown>,
  ): Promise<void> {
    try {
      const identity = await resolveIdentityCached(input[accountName]);
      output['DID'] = identity.did;
      output['Handle'] = identity.handle;
      output['Handle verified'] = identity.handleVerified;
      output['PDS'] = identity.pds;
      output['DID document'] = identity.didDocument;
      // an account is still found when its PDS will not list its collections
      output['Collections'] = await describeRepo(identity).catch(() => []);
    } catch (error) {
      throw asNodeError(error);
    }
  }
}

export class AtprotoAccountSearch extends AtprotoNode {
  // the search the outputs belong to, so a slow answer to older text is dropped
  private latest = 0;
  private accounts: unknown[] = [];

  public getRisks(): NodeRisk[] {
    // a search set while running sends what is typed; a fixed one only loads
    const search = this.getStaticInputData('Search');
    return [
      new NetworkRisk(
        `${PUBLIC_APPVIEW}/xrpc/app.bsky.actor.searchActorsTypeahead?q=search`,
        undefined,
        search.known ? 'info' : 'warning',
      ),
    ];
  }

  public getName(): string {
    return 'atproto account search';
  }

  public getDescription(): string {
    return 'Suggests accounts whose handle or name starts like the text, for a search-as-you-type field';
  }

  public getDocs(): string {
    return `Connect a text field to "Search". "Accounts" lists the accounts whose
handle or display name starts like it, best match first, each with did,
handle, displayName and avatar (an image address, or empty). Pass a "did" or
"handle" on to "atproto account" to look one up.

The suggestions come from Bluesky's public service (${new URL(PUBLIC_APPVIEW).host}):
atproto itself has no network-wide search. It knows nearly every account, on
Bluesky's servers or elsewhere. No login is needed.

Searching on every key press sends many requests: let the field commit after
a pause. An empty search gives no accounts and sends nothing.`;
  }

  public getUpdateBehaviour(): UpdateBehaviourClass {
    return new UpdateBehaviourClass(true, true, false, 1000, this);
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(SOCKET_TYPE.IN, 'Search', new StringType(), ''),
      new Socket(
        SOCKET_TYPE.IN,
        'Limit',
        new NumberType(true, 1, MAX_SEARCH_RESULTS, 1),
        8,
      ),
      new Socket(SOCKET_TYPE.OUT, 'Accounts', new ArrayType(), []),
    ];
  }

  protected async onExecute(
    input: Record<string, any>,
    output: Record<string, unknown>,
  ): Promise<void> {
    const search = ++this.latest;
    try {
      const accounts = await searchAccounts(
        input['Search'],
        Number(input['Limit']) || 8,
      );
      // a newer search has started: its answer counts, not this one
      if (search === this.latest) this.accounts = accounts;
      output['Accounts'] = this.accounts;
    } catch (error) {
      throw asNodeError(error);
    }
  }
}

export class AtprotoRecords extends AtprotoNode {
  private nextCursor = '';
  private records: AtprotoRecord[] = [];
  private query = '';
  // the inputs of the last read that worked, and what it found
  private loadedKey = '';
  private loaded?: { did: string; pds: string };

  public getRisks(): NodeRisk[] {
    const account = this.getStaticInputData(accountName);
    return [
      new AtprotoReadRisk(
        account.known
          ? (parseAtUri(account.value)?.repo ?? account.value)
          : undefined,
      ),
    ];
  }

  public getName(): string {
    return 'atproto records';
  }

  public getDescription(): string {
    return "Reads an atproto account's public records of one kind, such as its Bluesky posts, or one record from its address";
  }

  public getDocs(): string {
    return `Reads the records an app wrote to an account, straight from the server
that holds them. No login is needed: atproto records are public.

"Account" is a handle, a DID, or an address: an at:// address like the "uri"
of a record, or a bsky.app link copied from the browser. A collection or key
in the address is used in place of "Collection" and "Record key".

"Collection" picks the kind of record by its name, for example:
- app.bsky.feed.post: Bluesky posts
- app.bsky.feed.like: Bluesky likes
- app.bsky.graph.follow: who the account follows
- app.bsky.actor.profile: the profile (one record, key "self")
"Collections" on the "atproto account" node lists the ones an account has.

"Record key" reads just that record, for example "self" for a profile.
"Records" then holds that one record. Leave it empty to list the collection.

"Limit" is how many records to read. Pages are fetched until it is reached.
"Load more" reads the next "Limit" records and adds them to the end, while
"Has more" is true. Running the node again with the same inputs keeps the
records read so far; changing an input starts over.

Each record has:
- value: the record itself, as the app that wrote it shaped it
- uri: its at:// address, rkey: its key, cid: its content hash
- link: a page showing it on bsky.app, for posts, feeds, lists and profiles

"DID" and "PDS" are the account's. "Records" can go straight into
"atproto image URL" to show their pictures.`;
  }

  public getUpdateBehaviour(): UpdateBehaviourClass {
    return new UpdateBehaviourClass(true, true, false, 1000, this);
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(
        SOCKET_TYPE.IN,
        accountName,
        new StringType(),
        DEFAULT_ACCOUNT,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        collectionName,
        new StringType(),
        DEFAULT_COLLECTION,
      ),
      new Socket(SOCKET_TYPE.IN, recordKeyName, new StringType(), ''),
      new Socket(SOCKET_TYPE.IN, 'Limit', new NumberType(true, 1, 1000, 1), 25),
      new Socket(SOCKET_TYPE.IN, 'Oldest first', new BooleanType(), false),
      new Socket(
        SOCKET_TYPE.IN,
        'Load more',
        new TriggerType(undefined, 'loadMore'),
        0,
      ),
      new Socket(SOCKET_TYPE.OUT, 'Records', new ArrayType(), []),
      new Socket(SOCKET_TYPE.OUT, 'Has more', new BooleanType(), false),
      new Socket(SOCKET_TYPE.OUT, 'DID', new StringType(), ''),
      new Socket(SOCKET_TYPE.OUT, 'PDS', new StringType(), ''),
    ];
  }

  // what the inputs ask for, with an address in "Account" filling in the rest
  private target(input: Record<string, any>) {
    const address = parseAtUri(input[accountName]);
    return {
      account: address?.repo ?? normalizeAccount(input[accountName]),
      collection:
        address?.collection || String(input[collectionName] ?? '').trim(),
      rkey: address?.rkey || String(input[recordKeyName] ?? '').trim(),
      oldestFirst: Boolean(input['Oldest first']),
      limit: Math.max(1, Number(input['Limit']) || 25),
    };
  }

  private async read(input: Record<string, any>, more: boolean) {
    const { account, collection, rkey, oldestFirst, limit } =
      this.target(input);
    const query = JSON.stringify([account, collection, rkey, oldestFirst]);
    // a different account or collection starts over
    if (query !== this.query) more = false;
    const identity = await resolveIdentityCached(account);
    const page = rkey
      ? {
          records: [await getRecord(identity, collection, rkey)],
          cursor: '',
        }
      : await listRecords(identity, collection, {
          limit,
          cursor: more ? this.nextCursor : '',
          oldestFirst,
        });
    this.query = query;
    this.nextCursor = page.cursor;
    this.records = more ? this.records.concat(page.records) : page.records;
    return { identity, records: this.records, hasMore: Boolean(page.cursor) };
  }

  protected async onExecute(
    input: Record<string, any>,
    output: Record<string, unknown>,
  ): Promise<void> {
    const key = JSON.stringify(this.target(input));
    // A press of a button wired to "Load more" also runs the node, once as it
    // goes down and once as it comes up. Reading again would throw away the
    // pages "Load more" added, so unchanged inputs keep them.
    if (key === this.loadedKey && this.loaded) {
      output['Records'] = this.records;
      output['Has more'] = Boolean(this.nextCursor);
      output['DID'] = this.loaded.did;
      output['PDS'] = this.loaded.pds;
      return;
    }
    try {
      const { identity, records, hasMore } = await this.read(input, false);
      this.loadedKey = key;
      this.loaded = { did: identity.did, pds: identity.pds };
      output['Records'] = records;
      output['Has more'] = hasMore;
      output['DID'] = identity.did;
      output['PDS'] = identity.pds;
    } catch (error) {
      this.nextCursor = '';
      this.records = [];
      this.loadedKey = '';
      this.loaded = undefined;
      throw asNodeError(error);
    }
  }

  public async loadMore(): Promise<void> {
    if (!isNodeExecutionAllowed(this)) return;
    if (!this.hasBeenAdded || this.destroyed || !this.nextCursor) return;
    const input = Object.fromEntries(
      this.inputSocketArray.map((socket) => [socket.name, socket.data]),
    );
    try {
      const { records, hasMore } = await this.read(input, true);
      this.setOutputData('Records', records);
      this.setOutputData('Has more', hasMore);
    } catch (error) {
      this.setStatus(
        new NodeExecutionError(
          error instanceof Error ? error.message : String(error),
        ),
      );
      return;
    }
    await this.executeChildren();
  }
}

export class AtprotoImageURL extends PPNode {
  public getName(): string {
    return 'atproto image URL';
  }

  public getDescription(): string {
    return 'Turns the image references in atproto records into addresses an Image node can show';
  }

  public getDocs(): string {
    return `Records hold images as references, not addresses. Connect "Image" to a
reference (the "image" of an embed, a profile's "avatar"), a CID, or a whole
record: then all of its images are found, such as a post's pictures or a
profile's avatar and banner. "DID" is the account the record belongs to;
records from "atproto records" name their account themselves.

"Size":
- Thumbnail and Full size come from Bluesky's image service as JPEG
- Original is the file as it was uploaded, from the account's own server,
  and needs "PDS" from "atproto records" or "atproto account"

"URL" is the first image, "URLs" all of them. Nothing is fetched here; the
Image node that shows them loads them.`;
  }

  public getTags(): string[] {
    return ['Image', ATPROTO_TAG].concat(super.getTags());
  }

  public getColor(): TRgba {
    return TRgba.fromString(NODE_TYPE_COLOR.TRANSFORM);
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(SOCKET_TYPE.IN, 'DID', new StringType(), ''),
      new Socket(SOCKET_TYPE.IN, 'Image', new AnyType(), ''),
      new Socket(
        SOCKET_TYPE.IN,
        'Size',
        new EnumType(enumOptions(IMAGE_SIZES), undefined, true),
        IMAGE_SIZES[0],
      ),
      new Socket(SOCKET_TYPE.IN, 'PDS', new StringType(), ''),
      new Socket(SOCKET_TYPE.OUT, 'URL', new StringType(), ''),
      new Socket(SOCKET_TYPE.OUT, 'URLs', new ArrayType(), []),
    ];
  }

  protected async onExecute(
    input: Record<string, any>,
    output: Record<string, unknown>,
  ): Promise<void> {
    const image = input['Image'];
    const given = Array.isArray(image) ? image : [image];
    const did = String(input['DID'] ?? '').trim();
    const size = input['Size'] as ImageSize;
    const pds = String(input['PDS'] ?? '').trim();
    // records as "atproto records" lists them carry their account in "uri",
    // and their own "cid", which is not an image
    const isListed = (item: any) =>
      typeof item?.uri === 'string' &&
      Boolean(item.value) &&
      typeof item.value === 'object';
    const direct = given
      .filter((item) => !isListed(item))
      .map(blobCid)
      .filter(Boolean);
    // references or CIDs, or else whole records
    const found: { did: string; cid: string }[] = direct.length
      ? direct.map((cid) => ({ did, cid }))
      : given.flatMap((item) => {
          const listed = isListed(item);
          const owner = listed ? parseAtUri(item.uri)?.repo || did : did;
          return recordImages(listed ? item.value : item).map((cid) => ({
            did: owner,
            cid,
          }));
        });
    const urls = found
      .map((image) => imageURL(image.did, image.cid, size, pds))
      .filter(Boolean);
    output['URL'] = urls[0] ?? '';
    output['URLs'] = urls;
  }
}

const RECONNECT_FIRST_MS = 1000;
const RECONNECT_MAX_MS = 30000;

export class AtprotoJetstream extends AtprotoNode {
  private connection?: WebSocket;
  // what a reconnect is needed for: the server, the replay start, on or off
  private connectionKey = '';
  private filter?: JetstreamFilter;
  private filterKey = '';
  private eventFilter: EventFilter = 'New records';
  private batchMs = 250;
  private buffer: JetstreamEvent[] = [];
  private flushTimer?: ReturnType<typeof setTimeout>;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private reconnectDelay = RECONNECT_FIRST_MS;
  private count = 0;
  // where to pick up after a dropped connection, so nothing is missed
  private lastTimeUs = 0;

  public getRisks(): NodeRisk[] {
    const server = this.getStaticInputData('Server');
    return [
      new NetworkRisk(
        `wss://${
          server.known && JETSTREAM_INSTANCES.includes(String(server.value))
            ? String(server.value)
            : JETSTREAM_INSTANCES[0]
        }/subscribe`,
        undefined,
        'info',
      ),
    ];
  }

  public getSeemsUnused(): boolean {
    return !this.getInputData('Enabled') && super.getSeemsUnused();
  }

  public getName(): string {
    return 'atproto Jetstream';
  }

  public getDescription(): string {
    return 'Receives new records from the whole atproto network as they are written, such as every Bluesky post';
  }

  public getDocs(): string {
    return `Jetstream is Bluesky's public stream of everything written on the atproto
network, about 50 Bluesky posts a second. No login is needed.

## What to watch
- "Collections": the kinds of records, comma separated, such as
  app.bsky.feed.post, or app.bsky.feed.* for posts, likes and reposts.
  Leave empty for everything.
- "Accounts": DIDs to follow, comma separated. Leave empty for everyone.
- "Include": new records only, also changed ones, also deletions, or
  everything including handle and account changes.
Changing these updates the open connection; nothing is reconnected.

## Batching
Every event would run everything downstream, up to hundreds of times a
second. "Batch" (milliseconds) collects events and passes them on together:
"Events" is the batch, "Event" its newest. Set it to 0 to get every event on
its own.

"Count" is how many events arrived since the filter last changed.

## Replay and reconnecting
"Replay minutes" starts that many minutes in the past (Jetstream keeps about
a day). A dropped connection reconnects by itself and continues where it
stopped.

Each event has did, time, operation (create, update, delete), collection,
rkey, uri, record and link (on bsky.app, for posts).`;
  }

  public getUpdateBehaviour(): UpdateBehaviourClass {
    return new UpdateBehaviourClass(true, true, false, 1000, this);
  }

  protected getDefaultIO(): Socket[] {
    return [
      new Socket(
        SOCKET_TYPE.IN,
        'Collections',
        new StringType(),
        DEFAULT_COLLECTION,
      ),
      new Socket(SOCKET_TYPE.IN, 'Accounts', new StringType(), ''),
      new Socket(
        SOCKET_TYPE.IN,
        'Include',
        new EnumType(enumOptions(EVENT_FILTERS)),
        EVENT_FILTERS[0],
      ),
      new Socket(
        SOCKET_TYPE.IN,
        'Batch',
        new NumberType(true, 0, 5000, 50),
        250,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        'Replay minutes',
        new NumberType(true, 0, 1440, 1),
        0,
      ),
      new Socket(
        SOCKET_TYPE.IN,
        'Server',
        new EnumType(enumOptions(JETSTREAM_INSTANCES)),
        JETSTREAM_INSTANCES[0],
      ),
      new Socket(SOCKET_TYPE.IN, 'Enabled', new BooleanType(), true),
      new Socket(SOCKET_TYPE.OUT, 'Event', new JSONType(), {}),
      new Socket(SOCKET_TYPE.OUT, 'Events', new ArrayType(), []),
      new Socket(SOCKET_TYPE.OUT, 'Count', new NumberType(true), 0),
      new Socket(SOCKET_TYPE.OUT, 'Connected', new BooleanType(), false),
      new Socket(SOCKET_TYPE.OUT, 'Error', new StringType(), ''),
    ];
  }

  protected async onExecute(input: Record<string, any>): Promise<void> {
    this.batchMs = Math.max(0, Number(input['Batch']) || 0);
    this.eventFilter = EVENT_FILTERS.includes(input['Include'])
      ? input['Include']
      : EVENT_FILTERS[0];

    let filter: JetstreamFilter;
    try {
      filter = jetstreamFilter(input['Collections'], input['Accounts']);
    } catch (error) {
      this.disconnect();
      this.setOutputData('Connected', false);
      this.setOutputData(
        'Error',
        error instanceof Error ? error.message : String(error),
      );
      return;
    }

    const server = JETSTREAM_INSTANCES.includes(input['Server'])
      ? input['Server']
      : JETSTREAM_INSTANCES[0];
    const replayMinutes = Math.max(0, Number(input['Replay minutes']) || 0);
    const enabled = Boolean(input['Enabled']);
    const connectionKey = JSON.stringify([server, replayMinutes, enabled]);
    const filterKey = JSON.stringify(filter);
    const filterChanged = filterKey !== this.filterKey;
    this.filter = filter;
    this.filterKey = filterKey;
    if (filterChanged) this.resetCounts();

    if (
      enabled &&
      connectionKey === this.connectionKey &&
      this.connection &&
      this.connection.readyState < WebSocket.CLOSING
    ) {
      // the same connection, now watching something else
      if (filterChanged && this.connection.readyState === WebSocket.OPEN) {
        this.connection.send(jetstreamOptionsUpdate(filter));
      }
      return;
    }

    this.disconnect();
    this.connectionKey = connectionKey;
    this.lastTimeUs = 0;
    this.setOutputData('Connected', false);
    this.setOutputData('Error', '');
    if (!enabled) return;
    const cursor = replayMinutes
      ? (Date.now() - replayMinutes * 60000) * 1000
      : undefined;
    this.connect(server, cursor);
  }

  private resetCounts(): void {
    this.count = 0;
    this.buffer = [];
    this.setOutputData('Count', 0);
    this.setOutputData('Events', []);
    this.setOutputData('Event', {});
  }

  private connect(server: string, cursor?: number): void {
    if (!this.filter) return;
    let connection: WebSocket;
    try {
      // filters go in the address, so they apply from the first event
      connection = new WebSocket(jetstreamURL(server, this.filter, cursor));
    } catch (error) {
      this.setOutputData(
        'Error',
        error instanceof Error ? error.message : String(error),
      );
      return;
    }
    this.connection = connection;
    // the address was built with the filter of that moment; one changed while
    // connecting is sent once open
    const sentFilterKey = this.filterKey;

    connection.onopen = () => {
      if (this.connection !== connection) return;
      this.reconnectDelay = RECONNECT_FIRST_MS;
      if (this.filterKey !== sentFilterKey && this.filter) {
        connection.send(jetstreamOptionsUpdate(this.filter));
      }
      this.setOutputData('Connected', true);
      this.setOutputData('Error', '');
      void this.executeChildren();
    };
    connection.onmessage = (event) => {
      if (this.connection !== connection) return;
      this.receive(event.data);
    };
    connection.onerror = () => {
      if (this.connection !== connection) return;
      this.setOutputData('Error', 'Jetstream could not be reached.');
    };
    connection.onclose = (event) => {
      if (this.connection !== connection) return;
      this.connection = undefined;
      this.flush();
      this.setOutputData('Connected', false);
      if (!event.wasClean || event.code !== 1000) {
        this.setOutputData(
          'Error',
          `Disconnected (${event.code}). Reconnecting in ${Math.round(this.reconnectDelay / 1000)} s.`,
        );
        this.scheduleReconnect(server);
      }
      void this.executeChildren();
    };
  }

  private scheduleReconnect(server: string): void {
    clearTimeout(this.reconnectTimer);
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(RECONNECT_MAX_MS, delay * 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.destroyed || this.connection) return;
      // pick up just before the last event seen; Jetstream skips nothing
      this.connect(server, this.lastTimeUs ? this.lastTimeUs - 1 : undefined);
    }, delay);
  }

  private receive(data: unknown): void {
    if (typeof data !== 'string') return;
    let message: unknown;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    const event = toJetstreamEvent(message, this.eventFilter);
    if (!event) return;
    // events sent before an update reached the server
    if (event.kind === 'commit' && !this.matchesFilter(event)) return;
    if (event.timeUs <= this.lastTimeUs) return;
    this.lastTimeUs = event.timeUs;
    this.count++;
    this.buffer.push(event);
    if (this.batchMs <= 0) {
      this.flush();
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = undefined;
        this.flush();
      }, this.batchMs);
    }
  }

  private matchesFilter(event: JetstreamEvent): boolean {
    const filter = this.filter;
    if (!filter) return false;
    if (filter.dids.length && !filter.dids.includes(event.did)) return false;
    if (!filter.collections.length) return true;
    const collection = event.collection ?? '';
    return filter.collections.some((wanted) =>
      wanted.endsWith('.*')
        ? collection.startsWith(wanted.slice(0, -1))
        : collection === wanted,
    );
  }

  private flush(): void {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    if (!this.buffer.length) return;
    const events = this.buffer;
    this.buffer = [];
    this.setOutputData('Events', events);
    this.setOutputData('Event', events[events.length - 1]);
    this.setOutputData('Count', this.count);
    void this.executeChildren();
  }

  private disconnect(): void {
    clearTimeout(this.flushTimer);
    clearTimeout(this.reconnectTimer);
    this.flushTimer = undefined;
    this.reconnectTimer = undefined;
    this.reconnectDelay = RECONNECT_FIRST_MS;
    this.buffer = [];
    this.connectionKey = '';
    const connection = this.connection;
    this.connection = undefined;
    if (!connection) return;
    connection.onopen = null;
    connection.onmessage = null;
    connection.onerror = null;
    connection.onclose = null;
    if (connection.readyState < WebSocket.CLOSING) connection.close(1000);
  }

  public onNodeRemoved = (): void => {
    this.disconnect();
  };
}
