// Builds the card presets' data files (src/presets/*.json) in the real app,
// with the tools the AI builds apps with, so every node, surface layout and
// link is one the app made itself. Run it after a change that needs the
// presets re-exported, such as a new graph version:
//
//   CYPRESS_buildPresets=1 yarn cypress run --config-file tests/frontend/cypress/cypress.config.ts \
//     --spec tests/frontend/cypress/e2e/parallelizable/buildPresets.cy.ts --browser chrome
//
// then `yarn prettier --write src/presets` and check the jest preset tests.
// Without buildPresets it is skipped, so test runs never rewrite the presets.
import { clearGraph, doWithTestController, openNewGraph } from '../helpers';

type Step = [tool: string, input: Record<string, unknown>];

interface PresetBuild {
  file: string;
  groupName: string;
  // the preset id of each node, in the order they are added
  nodes: Record<string, string>;
  // tool calls, with nodes named by their preset id
  steps: (visibleSocketOf: (bodyId: string, widgetId: string) => string) => (
    | Step
    | (() => Step)
  )[];
}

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

const APP_CARD: PresetBuild = {
  file: 'appCard.json',
  groupName: 'App cards',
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
              emphasis: 'strong',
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
            description: 'Draw names for a gift exchange and tell everyone theirs.',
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
    ).map(
      ([parameter, field]): Step => [
        'set_socket_value',
        { node_id: 'list', socket_name: `${parameter} from`, value: field },
      ],
    ),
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

const STAT_CARD: PresetBuild = {
  file: 'statCard.json',
  groupName: 'Stat cards',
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
    ['set_socket_value', { node_id: 'progress', socket_name: 'Label', value: '' }],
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
              emphasis: 'strong',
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
    ).map(
      ([parameter, node, socket]): Step => [
        'connect_sockets',
        {
          from_node: 'template',
          from_socket: parameter,
          to_node: node,
          to_socket: socket,
        },
      ],
    ),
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
    ).map(
      ([parameter, field]): Step => [
        'set_socket_value',
        { node_id: 'list', socket_name: `${parameter} from`, value: field },
      ],
    ),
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

const BUILDS = [APP_CARD, STAT_CARD];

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

(Cypress.expose('buildPresets') ? describe : describe.skip)(
  'build the card presets',
  () => {
    before(() => {
      openNewGraph();
    });

    BUILDS.forEach((build) => {
      it(`builds ${build.file}`, () => {
        clearGraph();
        let data: unknown;
        doWithTestController(async (tc: any) => {
          const graph = tc.getGraph();
          // the AI's ids, by role, in the order the nodes are added
          const ids: Record<string, string> = {};
          Object.keys(build.nodes).forEach(
            (role, index) => (ids[role] = `ai-node-${index + 1}`),
          );
          const visibleSocketOf = (bodyRole: string, widgetRole: string) => {
            const body = tc.getNodeByID(ids[bodyRole]);
            const element = body.inputSocketArray.find((socket: any) =>
              socket.links.some(
                (link: any) => link.getSource().getNode().id === ids[widgetRole],
              ),
            );
            return `${element.name} visible`;
          };
          for (const entry of build.steps(visibleSocketOf)) {
            const [tool, input] = typeof entry === 'function' ? entry() : entry;
            const result = await tc.callAITool(tool, withIds(input, ids));
            if (result.is_error) {
              throw new Error(`${tool}: ${result.content}`);
            }
          }
          await tc.waitForPendingExecution();

          const nodes = Object.values(ids).map((id) => tc.getNodeByID(id));
          nodes.forEach((node: any) => {
            if (tc.doesNodeHaveError(node.id)) {
              throw new Error(`${node.nodeName} has an error`);
            }
          });
          // laid out the way auto layout would, from the top left
          await graph.selection.autoAlignNodes(nodes);
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const left = Math.min(...nodes.map((node: any) => node.x));
          const top = Math.min(...nodes.map((node: any) => node.y));
          nodes.forEach((node: any) =>
            node.setPosition(
              Math.round(node.x - left),
              Math.round(node.y - top),
            ),
          );
          const groupId = `${build.nodes.template.split('-')[0]}-group`;
          await tc.callAITool('group_nodes', {
            node_ids: Object.values(ids),
            name: build.groupName,
            group_id: groupId,
          });

          // the preset ids for the AI's: "ai-node-1" is never part of
          // "ai-node-10", as only digits could follow it
          let textOut = JSON.stringify(graph.serializeNodes(nodes, false));
          Object.entries(ids)
            .sort(([, a], [, b]) => b.length - a.length)
            .forEach(([role, id]) => {
              textOut = textOut.replace(
                new RegExp(`${id}(?!\\d)`, 'g'),
                build.nodes[role],
              );
            });
          data = JSON.parse(textOut);
        }).then(() => {
          // the repository, wherever cypress counts paths from
          const root = String(Cypress.config('projectRoot')).replace(
            /\/tests\/frontend\/cypress\/?$/,
            '',
          );
          cy.writeFile(`${root}/src/presets/${build.file}`, data);
        });
      });
    });
  },
);
