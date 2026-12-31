// Keep rendering out of these tests; exercise the real nodes against a fake
// WebSocket and fetch.
jest.mock('../../../src/classes/NodeClass', () => ({
  __esModule: true,
  default: class {
    hasBeenAdded = true;
    destroyed = false;
    outputs: Record<string, unknown> = {};
    inputs: Record<string, unknown> = {};
    statuses: unknown[] = [];
    inputSocketArray: { name: string; data: unknown }[] = [];
    getInputData(name: string) {
      return this.inputs[name];
    }
    setOutputData(name: string, value: unknown) {
      this.outputs[name] = value;
    }
    getOutputData(name: string) {
      return this.outputs[name];
    }
    setStatus(status: unknown) {
      this.statuses.push(status);
    }
    getStaticInputData(name: string) {
      return name in this.inputs
        ? { known: true, value: this.inputs[name] }
        : { known: false, value: undefined };
    }
    getSeemsUnused() {
      return true;
    }
    executeChildren = jest.fn().mockResolvedValue(undefined);
    getTags() {
      return [];
    }
  },
}));
jest.mock('../../../src/classes/SocketClass', () => ({
  __esModule: true,
  default: class {
    constructor(direction, name, type, data) {
      Object.assign(this, { direction, name, type, data });
    }
  },
}));
jest.mock('../../../src/classes/UpdateBehaviourClass', () => ({
  __esModule: true,
  default: class {},
}));
jest.mock('../../../src/classes/ErrorClass', () => ({
  NodeExecutionError: class extends Error {},
}));
jest.mock('../../../src/services/appExecution', () => ({
  isNodeExecutionAllowed: () => true,
}));
jest.mock('../../../src/nodes/datatypes/anyType', () => ({
  AnyType: class {},
}));
jest.mock('../../../src/nodes/datatypes/arrayType', () => ({
  ArrayType: class {},
}));
jest.mock('../../../src/nodes/datatypes/booleanType', () => ({
  BooleanType: class {},
}));
jest.mock('../../../src/nodes/datatypes/enumType', () => ({
  EnumType: class {},
}));
jest.mock('../../../src/nodes/datatypes/jsonType', () => ({
  JSONType: class {},
}));
jest.mock('../../../src/nodes/datatypes/numberType', () => ({
  NumberType: class {},
}));
jest.mock('../../../src/nodes/datatypes/stringType', () => ({
  StringType: class {},
}));
jest.mock('../../../src/nodes/datatypes/triggerType', () => ({
  TriggerType: class {},
}));
jest.mock('../../../src/utils/color', () => ({
  TRgba: { fromString: () => ({}) },
}));
jest.mock('../../../src/utils/constants', () => ({
  NODE_TYPE_COLOR: {},
  SOCKET_TYPE: { IN: 'in', OUT: 'out' },
}));

import {
  AtprotoAccount,
  AtprotoAccountSearch,
  AtprotoImageURL,
  AtprotoJetstream,
  AtprotoRecords,
} from '../../../src/nodes/api/atproto/atprotoNodes';
import { clearIdentityCache } from '../../../src/nodes/api/atproto/protocol';

const DID = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz';
const PDS = 'https://pds.example.com';

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static instances: MockWebSocket[] = [];
  readyState = 0;
  send = jest.fn();
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { wasClean: boolean; code: number }) => void) | null = null;
  close = jest.fn(() => {
    this.readyState = 2;
  });
  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({ wasClean: false, code: 1006 });
  }
}

const post = (n: number, text = `post ${n}`, did = DID) => ({
  did,
  time_us: 1000 + n,
  kind: 'commit',
  commit: {
    rev: 'r',
    operation: 'create',
    collection: 'app.bsky.feed.post',
    rkey: `rkey${n}`,
    record: { $type: 'app.bsky.feed.post', text },
    cid: 'bafy',
  },
});

const jetstreamInputs = (overrides = {}) => ({
  Collections: 'app.bsky.feed.post',
  Accounts: '',
  Include: 'New records',
  Batch: 250,
  'Replay minutes': 0,
  Server: 'jetstream2.us-east.bsky.network',
  Enabled: true,
  ...overrides,
});

async function runNode(node: any, inputs: Record<string, unknown>) {
  node.inputs = inputs;
  node.inputSocketArray = Object.entries(inputs).map(([name, data]) => ({
    name,
    data,
  }));
  const output: Record<string, unknown> = {};
  await node.onExecute(inputs, output);
  Object.assign(node.outputs, output);
  return node.outputs;
}

describe('atproto Jetstream node', () => {
  const originalWebSocket = Object.getOwnPropertyDescriptor(
    globalThis,
    'WebSocket',
  );
  let node: any;

  beforeEach(() => {
    jest.useFakeTimers();
    MockWebSocket.instances = [];
    Object.defineProperty(globalThis, 'WebSocket', {
      configurable: true,
      writable: true,
      value: MockWebSocket,
    });
    node = new AtprotoJetstream('atproto Jetstream');
  });

  afterEach(() => {
    node.onNodeRemoved();
    jest.useRealTimers();
    if (originalWebSocket) {
      Object.defineProperty(globalThis, 'WebSocket', originalWebSocket);
    }
  });

  it('connects with the filter in the address', async () => {
    await runNode(node, jetstreamInputs({ Accounts: DID }));
    const url = new URL(MockWebSocket.instances[0].url);
    expect(url.host).toBe('jetstream2.us-east.bsky.network');
    expect(url.searchParams.getAll('wantedCollections')).toEqual([
      'app.bsky.feed.post',
    ]);
    expect(url.searchParams.getAll('wantedDids')).toEqual([DID]);
    expect(url.searchParams.has('cursor')).toBe(false);
  });

  it('passes events on in batches', async () => {
    await runNode(node, jetstreamInputs());
    const socket = MockWebSocket.instances[0];
    socket.open();
    node.executeChildren.mockClear();
    for (let n = 1; n <= 30; n++) socket.receive(post(n));
    expect(node.executeChildren).not.toHaveBeenCalled();
    jest.advanceTimersByTime(250);
    expect(node.executeChildren).toHaveBeenCalledTimes(1);
    expect(node.outputs.Events).toHaveLength(30);
    expect(node.outputs.Event).toMatchObject({ rkey: 'rkey30' });
    expect(node.outputs.Count).toBe(30);
  });

  it('passes every event on its own without a batch', async () => {
    await runNode(node, jetstreamInputs({ Batch: 0 }));
    const socket = MockWebSocket.instances[0];
    socket.open();
    node.executeChildren.mockClear();
    socket.receive(post(1));
    socket.receive(post(2));
    expect(node.executeChildren).toHaveBeenCalledTimes(2);
    expect(node.outputs.Events).toHaveLength(1);
  });

  it('drops deletes and repeats unless asked for', async () => {
    await runNode(node, jetstreamInputs({ Batch: 0 }));
    const socket = MockWebSocket.instances[0];
    socket.open();
    socket.receive(post(1));
    socket.receive(post(1));
    socket.receive({
      ...post(2),
      commit: { ...post(2).commit, operation: 'delete', record: undefined },
    });
    expect(node.outputs.Count).toBe(1);
  });

  it('changes the filter without reconnecting', async () => {
    await runNode(node, jetstreamInputs({ Batch: 0 }));
    const socket = MockWebSocket.instances[0];
    socket.open();
    socket.receive(post(1));
    expect(node.outputs.Count).toBe(1);

    await runNode(
      node,
      jetstreamInputs({ Batch: 0, Collections: 'app.bsky.feed.like' }),
    );
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(JSON.parse(socket.send.mock.calls[0][0])).toEqual({
      type: 'options_update',
      payload: {
        wantedCollections: ['app.bsky.feed.like'],
        wantedDids: [],
        maxMessageSizeBytes: 0,
      },
    });
    expect(node.outputs.Count).toBe(0);
    // a post still in flight from before the update is not passed on
    socket.receive(post(2));
    expect(node.outputs.Count).toBe(0);

    // changing only the batch keeps everything as it is
    await runNode(
      node,
      jetstreamInputs({ Batch: 100, Collections: 'app.bsky.feed.like' }),
    );
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('reconnects for a replay or a new server', async () => {
    jest.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    await runNode(node, jetstreamInputs());
    await runNode(node, jetstreamInputs({ 'Replay minutes': 10 }));
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(MockWebSocket.instances[0].close).toHaveBeenCalled();
    expect(
      new URL(MockWebSocket.instances[1].url).searchParams.get('cursor'),
    ).toBe(String((Date.parse('2026-12-16T12:00:00Z') - 600000) * 1000));
  });

  it('resumes after a dropped connection without gaps', async () => {
    await runNode(node, jetstreamInputs({ Batch: 0 }));
    const first = MockWebSocket.instances[0];
    first.open();
    first.receive(post(5));
    first.drop();
    expect(node.outputs.Connected).toBe(false);
    expect(node.outputs.Error).toContain('Reconnecting');
    jest.advanceTimersByTime(1000);
    const second = MockWebSocket.instances[1];
    expect(new URL(second.url).searchParams.get('cursor')).toBe('1004');
    second.open();
    expect(node.outputs.Connected).toBe(true);
    // the replayed event already seen is not counted twice
    second.receive(post(5));
    second.receive(post(6));
    expect(node.outputs.Count).toBe(2);
  });

  it('disconnects when disabled and reports bad filters', async () => {
    await runNode(node, jetstreamInputs());
    await runNode(node, jetstreamInputs({ Enabled: false }));
    expect(MockWebSocket.instances[0].close).toHaveBeenCalledWith(1000);
    expect(MockWebSocket.instances).toHaveLength(1);

    await runNode(node, jetstreamInputs({ Accounts: 'alice.test' }));
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(node.outputs.Error).toContain('is not a DID');
  });

  it('declares loading from its server', () => {
    node.inputs = jetstreamInputs({
      Server: 'jetstream1.us-west.bsky.network',
    });
    const [risk] = node.getRisks();
    expect(risk).toMatchObject({
      kind: 'atproto-read',
      severity: 'info',
      target: 'jetstream1.us-west.bsky.network',
    });
  });
});

describe('reading nodes', () => {
  const originalFetch = globalThis.fetch;
  const records = Array.from({ length: 30 }, (_, i) => ({
    uri: `at://${DID}/app.bsky.feed.post/${100 - i}`,
    cid: `bafy${i}`,
    value: { text: `post ${i}` },
  }));
  const json = (body: unknown, status = 200) =>
    ({
      ok: status < 400,
      status,
      text: async () => JSON.stringify(body),
    }) as Response;

  beforeEach(() => {
    clearIdentityCache();
    globalThis.fetch = jest.fn(async (address: string) => {
      const url = new URL(address);
      switch (url.pathname) {
        case '/xrpc/com.atproto.identity.resolveHandle':
          return url.searchParams.get('handle') === 'alice.test'
            ? json({ did: DID })
            : json(
                {
                  error: 'InvalidRequest',
                  message: 'Unable to resolve handle',
                },
                400,
              );
        case `/${DID}`:
          return json({
            id: DID,
            alsoKnownAs: ['at://alice.test'],
            service: [
              {
                id: '#atproto_pds',
                type: 'AtprotoPersonalDataServer',
                serviceEndpoint: PDS,
              },
            ],
          });
        case '/xrpc/com.atproto.repo.describeRepo':
          return json({
            collections: ['app.bsky.feed.post', 'fm.teal.alpha.feed.play'],
          });
        case '/xrpc/com.atproto.repo.listRecords': {
          const limit = Number(url.searchParams.get('limit'));
          const start = Number(url.searchParams.get('cursor') ?? 0);
          const next = start + limit;
          return json({
            records: records.slice(start, next),
            ...(next < records.length ? { cursor: String(next) } : {}),
          });
        }
        case '/xrpc/app.bsky.actor.searchActorsTypeahead':
          return json({
            actors: [
              {
                did: DID,
                handle: 'alice.test',
                displayName: 'Alice',
                avatar: 'https://cdn.bsky.app/a.jpg',
              },
              { handle: 'no-did.test' },
            ].slice(0, Number(url.searchParams.get('limit'))),
          });
        case '/xrpc/com.atproto.repo.getRecord':
          return json({
            uri: `at://${DID}/app.bsky.feed.post/${url.searchParams.get('rkey')}`,
            cid: 'bafyone',
            value: { text: 'one post' },
          });
      }
      throw new TypeError(`no route for ${address}`);
    }) as any;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('finds an account', async () => {
    const node: any = new AtprotoAccount('atproto account');
    const out = await runNode(node, { Account: '@alice.test' });
    expect(out).toMatchObject({
      DID: DID,
      Handle: 'alice.test',
      'Handle verified': true,
      PDS: PDS,
      Collections: ['app.bsky.feed.post', 'fm.teal.alpha.feed.play'],
    });
  });

  it('suggests accounts for a search', async () => {
    const node: any = new AtprotoAccountSearch('atproto account search');
    const out = await runNode(node, { Search: '@ali', Limit: 8 });
    expect(out.Accounts).toEqual([
      {
        did: DID,
        handle: 'alice.test',
        displayName: 'Alice',
        avatar: 'https://cdn.bsky.app/a.jpg',
      },
    ]);
    const [address] = (globalThis.fetch as jest.Mock).mock.calls[0];
    expect(new URL(address).searchParams.get('q')).toBe('ali');

    // an empty search sends nothing
    const calls = (globalThis.fetch as jest.Mock).mock.calls.length;
    expect((await runNode(node, { Search: '  ', Limit: 8 })).Accounts).toEqual(
      [],
    );
    expect(globalThis.fetch).toHaveBeenCalledTimes(calls);
    // what is typed is sent: a warning, unlike a fixed search
    node.inputs = {};
    expect(node.getRisks()[0]).toMatchObject({
      kind: 'atproto-read',
      severity: 'warning',
      resolved: false,
    });
    node.inputs = { Search: 'alice' };
    expect(node.getRisks()[0]).toMatchObject({
      severity: 'info',
      target: 'public.api.bsky.app',
    });
  });

  it('turns protocol problems into node errors', async () => {
    const node: any = new AtprotoAccount('atproto account');
    await expect(runNode(node, { Account: 'nobody.test' })).rejects.toThrow(
      'Unable to resolve handle',
    );
  });

  it('lists records and loads more', async () => {
    const node: any = new AtprotoRecords('atproto records');
    const inputs = {
      Account: 'alice.test',
      Collection: 'app.bsky.feed.post',
      Limit: 12,
      'Oldest first': false,
      'Load more': 0,
    };
    const out = await runNode(node, inputs);
    expect(out.Records).toHaveLength(12);
    expect(out['Has more']).toBe(true);
    expect(out.DID).toBe(DID);

    await node.loadMore();
    expect(node.outputs.Records).toHaveLength(24);
    expect(node.outputs.Records[12].value).toEqual({ text: 'post 12' });

    // the button that fired "Load more" also runs the node: nothing is re-read
    const reads = (globalThis.fetch as jest.Mock).mock.calls.length;
    const rerun = await runNode(node, { ...inputs, 'Load more': 1 });
    expect(rerun.Records).toHaveLength(24);
    expect(rerun['Has more']).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledTimes(reads);

    await node.loadMore();
    expect(node.outputs.Records).toHaveLength(30);
    expect(node.outputs['Has more']).toBe(false);
    expect(node.executeChildren).toHaveBeenCalledTimes(2);

    // a different collection starts over
    const again = await runNode(node, { ...inputs, Limit: 5 });
    expect(again.Records).toHaveLength(5);
  });

  it('reads one record from a key or an address', async () => {
    const node: any = new AtprotoRecords('atproto records');
    const inputs = {
      Account: 'alice.test',
      Collection: 'app.bsky.feed.post',
      'Record key': '3k2a',
      Limit: 25,
      'Oldest first': false,
      'Load more': 0,
    };
    const byKey = await runNode(node, inputs);
    expect(byKey.Records).toEqual([
      expect.objectContaining({
        uri: `at://${DID}/app.bsky.feed.post/3k2a`,
        cid: 'bafyone',
        value: { text: 'one post' },
      }),
    ]);
    expect(byKey['Has more']).toBe(false);

    // a bsky.app link names the account, collection and key itself
    const byLink = await runNode(node, {
      ...inputs,
      Account: 'https://bsky.app/profile/alice.test/post/3k2b',
      Collection: 'app.bsky.feed.like',
      'Record key': '',
    });
    expect(byLink.Records).toHaveLength(1);
    expect(byLink.Records[0].uri).toBe(`at://${DID}/app.bsky.feed.post/3k2b`);
    expect(byLink.DID).toBe(DID);

    // a profile link names only the account: the collection is listed
    const byProfile = await runNode(node, {
      ...inputs,
      Account: 'https://bsky.app/profile/alice.test',
      'Record key': '',
    });
    expect(byProfile.Records).toHaveLength(25);
  });

  it('declares what it reads', () => {
    const fixed: any = new AtprotoRecords('atproto records');
    fixed.inputs = { Account: '@alice.test' };
    expect(fixed.getRisks()[0]).toMatchObject({
      kind: 'atproto-read',
      severity: 'info',
      resolved: true,
      target: '@alice.test',
    });
    const typed: any = new AtprotoAccount('atproto account');
    typed.inputs = {};
    expect(typed.getRisks()[0]).toMatchObject({
      severity: 'warning',
      resolved: false,
    });
    const address: any = new AtprotoRecords('atproto records');
    address.inputs = { Account: `at://${DID}/app.bsky.feed.post/3k2a` };
    expect(address.getRisks()[0].target).toBe(DID);
  });
});

describe('helper nodes', () => {
  it('finds the images of a whole record', async () => {
    const node: any = new AtprotoImageURL('atproto image URL');
    const cid = (c: string) => c.repeat(30);
    const out = await runNode(node, {
      DID,
      Image: {
        text: 'two pictures',
        embed: {
          images: [
            { image: { $type: 'blob', ref: { $link: cid('a') } } },
            { image: { $type: 'blob', ref: { $link: cid('b') } } },
          ],
        },
      },
      Size: 'Full size',
      PDS: '',
    });
    expect(out.URLs).toEqual([
      `https://cdn.bsky.app/img/feed_fullsize/plain/${DID}/${cid('a')}@jpeg`,
      `https://cdn.bsky.app/img/feed_fullsize/plain/${DID}/${cid('b')}@jpeg`,
    ]);
    expect(out.URL).toBe(out.URLs[0]);
  });

  it('finds the images of listed records, each from its own account', async () => {
    const node: any = new AtprotoImageURL('atproto image URL');
    const cid = 'c'.repeat(30);
    const other = 'did:plc:otheraccountotheraccount';
    const out = await runNode(node, {
      DID: '',
      Image: [
        {
          uri: `at://${other}/app.bsky.actor.profile/self`,
          cid: 'bafyreirecordcidrecordcidrecordcid',
          value: { avatar: { $type: 'blob', ref: { $link: cid } } },
        },
      ],
      Size: 'Thumbnail',
      PDS: '',
    });
    expect(out.URL).toContain(`${other}/${cid}`);
  });
});
