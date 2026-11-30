// Builds the presets' data files (src/presets/*.json) in the real app. The
// card presets are built with the tools the AI builds apps with, so every
// node, surface layout and link is one the app made itself; the Settings form
// is taken as it is. Each keeps only what differs from a node just added, and
// is loaded back to check it makes the same nodes. Run it after a change that needs the
// presets re-exported, such as a new graph version:
//
//   CYPRESS_buildPresets=1 yarn cypress run --config-file tests/frontend/cypress/cypress.config.ts \
//     --spec tests/frontend/cypress/e2e/parallelizable/buildPresets.cy.ts --browser chrome
//
// then `yarn prettier --write src/presets` and check the jest preset tests.
// Without buildPresets it is skipped, so test runs never rewrite the presets.
import { getPreset } from '../../../../../src/presets/presets';
import { clearGraph, doWithTestController, openNewGraph } from '../helpers';

type Step = [tool: string, input: Record<string, unknown>];

interface StepsBuild {
  file: string;
  // the preset id of each node, in the order they are added
  nodes: Record<string, string>;
  // tool calls, with nodes named by their preset id
  steps: (
    visibleSocketOf: (bodyId: string, widgetId: string) => string,
  ) => (Step | (() => Step))[];
}

// an existing preset, made sparse as it is
interface SourceBuild {
  file: string;
  source: string;
}

type PresetBuild = StepsBuild | SourceBuild;

// a picture to show without a network: a diagonal gradient
const gradient = (from: string, to: string): string =>
  'data:image/svg+xml;base64,' +
  btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>` +
      `</linearGradient></defs><rect width="640" height="360" fill="url(#g)"/></svg>`,
  );

const text = (id: string, variant: string, tone = 'default'): Step[] => [
  ['set_socket_value', { node_id: id, socket_name: 'Variant', value: variant }],
  ['set_socket_value', { node_id: id, socket_name: 'Tone', value: tone }],
];

const APP_CARD: StepsBuild = {
  file: 'appCard.json',
  nodes: {
    template: 'ac-template',
    body: 'ac-body',
    image: 'ac-image',
    title: 'ac-title',
    description: 'ac-description',
    sample: 'ac-sample',
    list: 'ac-list',
    page: 'ac-page',
  },
  steps: () => [
    ['add_node', { node_type: 'uitemplate', node_id: 'template' }],
    ['set_node_name', { node_id: 'template', name: 'App card' }],
    ['add_node', { node_type: 'uisurfacenode', node_id: 'body' }],
    ['set_node_name', { node_id: 'body', name: 'App card body' }],
    ['add_node', { node_type: 'image', node_id: 'image' }],
    ['set_node_name', { node_id: 'image', name: 'Picture' }],
    ['add_node', { node_type: 'text', node_id: 'title' }],
    ['set_node_name', { node_id: 'title', name: 'Title' }],
    ...text('title', 'h3'),
    ['add_node', { node_type: 'text', node_id: 'description' }],
    ['set_node_name', { node_id: 'description', name: 'Description' }],
    ...text('description', 'body', 'muted'),
    [
      'set_surface_layout',
      {
        node_id: 'body',
        layout: {
          direction: 'column',
          padding: 0,
          // a card as tall as the tallest in its row
          height: '100%',
          children: [
            {
              direction: 'column',
              emphasis: 'subtle',
              padding: 0,
              gap: 0,
              height: '100%',
              children: [
                { widget: 'image', width: '100%', height: '180px' },
                {
                  direction: 'column',
                  padding: 16,
                  gap: 4,
                  children: [{ widget: 'title' }, { widget: 'description' }],
                },
              ],
            },
          ],
        },
      },
    ],
    [
      'connect_sockets',
      {
        from_node: 'body',
        from_socket: 'ReactUI',
        to_node: 'template',
        to_socket: 'UI',
      },
    ],
    [
      'connect_sockets',
      {
        from_node: 'template',
        from_socket: 'Parameter 1',
        to_node: 'image',
        to_socket: 'Image',
      },
    ],
    [
      'connect_sockets',
      {
        from_node: 'template',
        from_socket: 'Parameter 2',
        to_node: 'title',
        to_socket: 'Content',
      },
    ],
    [
      'connect_sockets',
      {
        from_node: 'template',
        from_socket: 'Parameter 3',
        to_node: 'description',
        to_socket: 'Content',
      },
    ],

    ['add_node', { node_type: 'constant', node_id: 'sample' }],
    ['set_node_name', { node_id: 'sample', name: 'Apps' }],
    [
      'set_socket_value',
      {
        node_id: 'sample',
        socket_name: 'In',
        value: [
          {
            title: 'Mood journal',
            description:
              'Log how you feel each day and see the patterns over time.',
            image: gradient('#6d5dfc', '#25c2a0'),
          },
          {
            title: 'Simple weather',
            description: 'The forecast for any city, one glance per day.',
            image: gradient('#2f80ed', '#56ccf2'),
          },
          {
            title: 'Secret Santa',
            description:
              'Draw names for a gift exchange and tell everyone theirs.',
            image: gradient('#eb5757', '#f2c94c'),
          },
        ],
      },
    ],
    ['add_node', { node_type: 'repeattemplate', node_id: 'list' }],
    ['set_node_name', { node_id: 'list', name: 'App cards' }],
    [
      'set_socket_value',
      { node_id: 'list', socket_name: 'Template', value: 'App card' },
    ],
    ...(
      [
        ['Parameter 1', 'image'],
        ['Parameter 2', 'title'],
        ['Parameter 3', 'description'],
      ] as const
    ).map(([parameter, field]): Step => [
      'set_socket_value',
      { node_id: 'list', socket_name: `${parameter} from`, value: field },
    ]),
    ['set_socket_value', { node_id: 'list', socket_name: 'Columns', value: 3 }],
    [
      'set_socket_value',
      { node_id: 'list', socket_name: 'Min column width', value: 260 },
    ],
    ['set_socket_value', { node_id: 'list', socket_name: 'Gap', value: 24 }],
    [
      'set_socket_value',
      { node_id: 'list', socket_name: 'Key field', value: 'title' },
    ],
    [
      'set_socket_value',
      {
        node_id: 'list',
        socket_name: 'Empty text',
        value: 'Connect a list of apps to Items to get a card per app.',
      },
    ],
    [
      'connect_sockets',
      {
        from_node: 'sample',
        from_socket: 'Out',
        to_node: 'list',
        to_socket: 'Items',
      },
    ],
    ['add_node', { node_type: 'uisurfacenode', node_id: 'page' }],
    ['set_node_name', { node_id: 'page', name: 'App gallery' }],
    [
      'set_surface_layout',
      {
        node_id: 'page',
        layout: {
          direction: 'column',
          padding: 24,
          gap: 16,
          children: [
            { text: 'Apps', variant: 'h1' },
            { widget: 'list', width: '100%' },
          ],
        },
      },
    ],
  ],
};

const STAT_CARD: StepsBuild = {
  file: 'statCard.json',
  nodes: {
    template: 'st-template',
    body: 'st-body',
    label: 'st-label',
    value: 'st-value',
    caption: 'st-caption',
    progress: 'st-progress',
    kind: 'st-kind',
    sample: 'st-sample',
    list: 'st-list',
    page: 'st-page',
  },
  steps: (visibleSocketOf) => [
    ['add_node', { node_type: 'uitemplate', node_id: 'template' }],
    ['set_node_name', { node_id: 'template', name: 'Stat card' }],
    ['add_node', { node_type: 'uisurfacenode', node_id: 'body' }],
    ['set_node_name', { node_id: 'body', name: 'Stat card body' }],
    ['add_node', { node_type: 'text', node_id: 'label' }],
    ['set_node_name', { node_id: 'label', name: 'Stat label' }],
    ...text('label', 'label', 'muted'),
    ['add_node', { node_type: 'text', node_id: 'value' }],
    ['set_node_name', { node_id: 'value', name: 'Stat value' }],
    ...text('value', 'stat'),
    ['add_node', { node_type: 'text', node_id: 'caption' }],
    ['set_node_name', { node_id: 'caption', name: 'Stat caption' }],
    ...text('caption', 'caption', 'muted'),
    ['add_node', { node_type: 'widgetprogressbar', node_id: 'progress' }],
    ['set_node_name', { node_id: 'progress', name: 'Stat progress' }],
    [
      'set_socket_value',
      { node_id: 'progress', socket_name: 'Label', value: '' },
    ],
    ['add_node', { node_type: 'typeof', node_id: 'kind' }],
    ['set_node_name', { node_id: 'kind', name: 'Has progress' }],
    [
      'set_surface_layout',
      {
        node_id: 'body',
        layout: {
          direction: 'column',
          padding: 0,
          // a card as tall as the tallest in its row
          height: '100%',
          children: [
            {
              direction: 'column',
              emphasis: 'subtle',
              padding: 20,
              gap: 4,
              height: '100%',
              children: [
                { widget: 'label' },
                { widget: 'value' },
                { widget: 'caption' },
                { widget: 'progress', width: '100%' },
              ],
            },
          ],
        },
      },
    ],
    [
      'connect_sockets',
      {
        from_node: 'body',
        from_socket: 'ReactUI',
        to_node: 'template',
        to_socket: 'UI',
      },
    ],
    ...(
      [
        ['Parameter 1', 'label', 'Content'],
        ['Parameter 2', 'value', 'Content'],
        ['Parameter 3', 'caption', 'Content'],
        ['Parameter 4', 'progress', 'Value'],
        ['Parameter 4', 'kind', 'Value'],
      ] as const
    ).map(([parameter, node, socket]): Step => [
      'connect_sockets',
      {
        from_node: 'template',
        from_socket: parameter,
        to_node: node,
        to_socket: socket,
      },
    ]),
    // a card without a progress value has no bar
    () => [
      'connect_sockets',
      {
        from_node: 'kind',
        from_socket: 'Is Number',
        to_node: 'body',
        to_socket: visibleSocketOf('body', 'progress'),
      },
    ],

    ['add_node', { node_type: 'constant', node_id: 'sample' }],
    ['set_node_name', { node_id: 'sample', name: 'Stats' }],
    [
      'set_socket_value',
      {
        node_id: 'sample',
        socket_name: 'In',
        value: [
          { label: 'Active users', value: '1,284', caption: '+12% this week' },
          {
            label: 'Revenue',
            value: '€8.4k',
            caption: '64% of the monthly goal',
            progress: 64,
          },
          { label: 'Uptime', value: '99.98%', caption: 'Last 30 days' },
          {
            label: 'Storage',
            value: '38 GB',
            caption: 'of 50 GB',
            progress: 76,
          },
        ],
      },
    ],
    ['add_node', { node_type: 'repeattemplate', node_id: 'list' }],
    ['set_node_name', { node_id: 'list', name: 'Stat cards' }],
    [
      'set_socket_value',
      { node_id: 'list', socket_name: 'Template', value: 'Stat card' },
    ],
    ...(
      [
        ['Parameter 1', 'label'],
        ['Parameter 2', 'value'],
        ['Parameter 3', 'caption'],
        ['Parameter 4', 'progress'],
      ] as const
    ).map(([parameter, field]): Step => [
      'set_socket_value',
      { node_id: 'list', socket_name: `${parameter} from`, value: field },
    ]),
    ['set_socket_value', { node_id: 'list', socket_name: 'Columns', value: 4 }],
    [
      'set_socket_value',
      { node_id: 'list', socket_name: 'Min column width', value: 200 },
    ],
    ['set_socket_value', { node_id: 'list', socket_name: 'Gap', value: 16 }],
    [
      'set_socket_value',
      { node_id: 'list', socket_name: 'Key field', value: 'label' },
    ],
    [
      'set_socket_value',
      {
        node_id: 'list',
        socket_name: 'Empty text',
        value: 'Connect a list of stats to Items to get a card per stat.',
      },
    ],
    [
      'connect_sockets',
      {
        from_node: 'sample',
        from_socket: 'Out',
        to_node: 'list',
        to_socket: 'Items',
      },
    ],
    ['add_node', { node_type: 'uisurfacenode', node_id: 'page' }],
    ['set_node_name', { node_id: 'page', name: 'Dashboard' }],
    [
      'set_surface_layout',
      {
        node_id: 'page',
        layout: {
          direction: 'column',
          padding: 24,
          gap: 16,
          children: [
            { text: 'Dashboard', variant: 'h1' },
            { widget: 'list', width: '100%' },
          ],
        },
      },
    ],
  ],
};

const BUILDS: PresetBuild[] = [
  APP_CARD,
  STAT_CARD,
  { file: 'settingsForm.json', source: 'preset:settingsform' },
];

// the ids in a tool call's input, swapped for the ones the app was given
const withIds = (value: unknown, ids: Record<string, string>): unknown => {
  if (Array.isArray(value)) return value.map((item) => withIds(item, ids));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        ['node_id', 'from_node', 'to_node', 'widget'].includes(key) &&
        typeof item === 'string' &&
        ids[item]
          ? ids[item]
          : withIds(item, ids),
      ]),
    );
  }
  return value;
};

// a socket as it would load: the parts configure applies
const socketKey = (socket: any) => `${socket.socketType}:${socket.name}`;
const socketState = (socket: any, withData: boolean) =>
  JSON.stringify({
    data: withData && socket.socketType !== 'out' ? socket.data : undefined,
    dataType: socket.dataType,
    visible: socket.visible ?? true,
    dependentSocketName: socket.dependentSocketName || '',
  });
const linkedInputs = (data: any) =>
  new Set(
    data.links.map(
      (link: any) => `${link.targetNodeId}|in:${link.targetSocketName}`,
    ),
  );

/**
 * Only what differs from a node just added: sockets the node made while it was
 * used (a page's widget slots, a template's parameters), and values that are
 * not the default. A wired input gets its value over the wire. Whatever is
 * left out loads as the node's default, so a preset follows a changed default.
 */
const sparse = (data: any, defaults: Record<string, any>) => {
  const linked = linkedInputs(data);
  return {
    ...data,
    nodes: data.nodes.map((node: any) => {
      const fresh = new Map<string, any>(
        defaults[node.type].socketArray.map((socket: any) => [
          socketKey(socket),
          socket,
        ]),
      );
      return {
        ...node,
        socketArray: node.socketArray.filter((socket: any) => {
          const own = fresh.get(socketKey(socket));
          if (!own) return true;
          const wired = linked.has(`${node.id}|${socketKey(socket)}`);
          return socketState(socket, !wired) !== socketState(own, !wired);
        }),
      };
    }),
  };
};

// every difference between two copies of a preset that would change the app
const differences = (full: any, loaded: any): string[] => {
  const found: string[] = [];
  const linked = linkedInputs(full);
  full.nodes.forEach((node: any) => {
    const other = loaded.nodes.find((n: any) => n.id === node.id);
    if (!other) {
      found.push(`${node.name}: missing`);
      return;
    }
    ['type', 'name', 'width', 'height'].forEach((field) => {
      if (node[field] !== other[field]) found.push(`${node.name}: ${field}`);
    });
    const theirs = new Map<string, any>(
      other.socketArray.map((socket: any) => [socketKey(socket), socket]),
    );
    node.socketArray.forEach((socket: any) => {
      const key = socketKey(socket);
      const wired = linked.has(`${node.id}|${key}`);
      if (!theirs.has(key)) {
        found.push(`${node.name}: socket ${key} missing`);
      } else if (
        socketState(socket, !wired) !== socketState(theirs.get(key), !wired)
      ) {
        found.push(`${node.name}: socket ${key} differs`);
      }
    });
    if (theirs.size !== node.socketArray.length) {
      found.push(`${node.name}: socket count`);
    }
  });
  return found;
};

// a serialized selection with the app's ids swapped for the preset's
const withPresetIds = (data: unknown, ids: Record<string, string>) => {
  let text = JSON.stringify(data);
  Object.keys(ids)
    .sort((a, b) => b.length - a.length)
    .forEach((id) => {
      text = text.replace(
        new RegExp(`${id.replace(/[-]/g, '\\-')}(?![\\w-])`, 'g'),
        ids[id],
      );
    });
  const { groups: _groups, ...withoutGroups } = JSON.parse(text);
  return withoutGroups;
};

// what a node of each type holds when it is just added
const defaultsFor = async (tc: any, types: string[]) => {
  const graph = tc.getGraph();
  const defaults: Record<string, any> = {};
  for (const [index, type] of [...new Set(types)].entries()) {
    const node = await tc.addNode(type, `default-${index}`, 20000, 20000);
    await tc.waitForPendingExecution();
    defaults[type] = node.serialize(false);
    graph.removeNode(node);
  }
  return defaults;
};

const repoFile = (file: string) =>
  `${String(Cypress.config('projectRoot')).replace(
    /\/tests\/frontend\/cypress\/?$/,
    '',
  )}/src/presets/${file}`;

(Cypress.expose('buildPresets') ? describe : describe.skip)(
  'build the presets',
  () => {
    before(() => {
      openNewGraph();
    });

    BUILDS.forEach((build) => {
      it(`builds ${build.file}`, () => {
        clearGraph();
        let full: any;
        let data: any;
        doWithTestController(async (tc: any) => {
          const graph = tc.getGraph();
          let nodes: any[];
          // app id -> preset id
          const ids: Record<string, string> = {};
          if ('source' in build) {
            // an existing preset, as it is now
            nodes = await graph.insertPreset(getPreset(build.source)!, {
              x: 0,
              y: 0,
            });
            await tc.waitForPendingExecution();
            getPreset(build.source)!.data.nodes.forEach((presetNode) => {
              ids[nodes.find((n) => n.nodeName === presetNode.name).id] =
                presetNode.id;
            });
          } else {
            // the AI's ids, by role, in the order the nodes are added
            const aiIds: Record<string, string> = {};
            Object.keys(build.nodes).forEach((role, index) => {
              aiIds[role] = `ai-node-${index + 1}`;
              ids[aiIds[role]] = build.nodes[role];
            });
            const visibleSocketOf = (bodyRole: string, widgetRole: string) => {
              const body = tc.getNodeByID(aiIds[bodyRole]);
              const element = body.inputSocketArray.find((socket: any) =>
                socket.links.some(
                  (link: any) =>
                    link.getSource().getNode().id === aiIds[widgetRole],
                ),
              );
              return `${element.name} visible`;
            };
            for (const entry of build.steps(visibleSocketOf)) {
              const [tool, input] =
                typeof entry === 'function' ? entry() : entry;
              const result = await tc.callAITool(tool, withIds(input, aiIds));
              if (result.is_error) {
                throw new Error(`${tool}: ${result.content}`);
              }
            }
            await tc.waitForPendingExecution();
            nodes = Object.values(aiIds).map((id) => tc.getNodeByID(id));
            // laid out the way auto layout would
            await graph.selection.autoAlignNodes(nodes);
            await new Promise((resolve) => setTimeout(resolve, 1500));
          }
          nodes.forEach((node: any) => {
            if (tc.doesNodeHaveError(node.id)) {
              throw new Error(`${node.nodeName} has an error`);
            }
          });
          // from the top left
          const left = Math.min(...nodes.map((node: any) => node.x));
          const top = Math.min(...nodes.map((node: any) => node.y));
          nodes.forEach((node: any) =>
            node.setPosition(
              Math.round(node.x - left),
              Math.round(node.y - top),
            ),
          );
          full = withPresetIds(graph.serializeNodes(nodes, false), ids);
          const defaults = await defaultsFor(
            tc,
            full.nodes.map((node: any) => node.type),
          );
          data = sparse(full, defaults);
        });

        // loaded back, the sparse preset makes the same nodes as the full one
        clearGraph();
        doWithTestController(async (tc: any) => {
          const preset = {
            key: 'build',
            name: '',
            description: '',
            tags: [],
            data,
          };
          const added = await tc
            .getGraph()
            .insertPreset(preset, { x: 0, y: 0 });
          await tc.waitForPendingExecution();
          const ids: Record<string, string> = {};
          data.nodes.forEach((presetNode: any) => {
            ids[added.find((n: any) => n.nodeName === presetNode.name).id] =
              presetNode.id;
          });
          const loaded = withPresetIds(
            tc.getGraph().serializeNodes(added, false),
            ids,
          );
          const found = differences(full, loaded);
          if (found.length > 0) {
            throw new Error(
              `The sparse preset loads differently:\n${found.join('\n')}`,
            );
          }
        }).then(() => cy.writeFile(repoFile(build.file), data));
      });
    });
  },
);
