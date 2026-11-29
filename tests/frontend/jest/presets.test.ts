import { GRAPH_DATA_VERSION } from '../../../src/utils/graphMigrations';
import {
  getPreset,
  preparePreset,
  PRESETS,
} from '../../../src/presets/presets';

const counter = () => {
  let n = 0;
  return () => `new-${++n}`;
};

describe.each(PRESETS.map((preset) => [preset.name, preset] as const))(
  'preset %s',
  (_name, preset) => {
    const presetIds = [
      ...preset.data.nodes.map((node) => node.id),
      ...(preset.data.groups ?? []).map((group) => group.id),
    ];

    it('is found by its key and matches the graph version', () => {
      expect(getPreset(preset.key)).toBe(preset);
      // pasting runs node migrations but not graph ones: a preset saved at an
      // older version has to be re-exported
      expect(preset.data.version).toBe(GRAPH_DATA_VERSION);
    });

    it('only refers to its own nodes and sockets', () => {
      const ids = new Set(preset.data.nodes.map((node) => node.id));
      preset.data.links.forEach((link) => {
        expect(ids.has(link.sourceNodeId)).toBe(true);
        expect(ids.has(link.targetNodeId)).toBe(true);
      });
      [
        preset.input,
        preset.output,
        preset.pageNodeId,
        ...(preset.sampleNodeIds ?? []),
      ]
        .map((ref) => (typeof ref === 'string' ? ref : ref?.nodeId))
        .filter(Boolean)
        .forEach((id) => expect(ids.has(id as string)).toBe(true));
      // no id may be part of another, or replacing one would rewrite both
      presetIds.forEach((a) =>
        presetIds
          .filter((b) => b !== a)
          .forEach((b) => expect(b.includes(a)).toBe(false)),
      );
    });

    it('gets new ids everywhere, layouts included', () => {
      const { data, ids } = preparePreset(preset, {
        newId: counter(),
        takenNames: [],
      });
      const text = JSON.stringify(data);
      presetIds.forEach((id) => expect(text).not.toContain(id));
      expect(data.nodes.map((node) => node.id)).toEqual(
        preset.data.nodes.map((node) => ids[node.id]),
      );
      // every widget a surface lays out is one of the pasted nodes
      const pasted = new Set(data.nodes.map((node) => node.id));
      const refs = [...text.matchAll(/(?:NODE|SOCKET)_(new-\d+)/g)];
      refs.forEach(([, id]) => expect(pasted.has(id)).toBe(true));
    });
  },
);

describe('settings form preset', () => {
  const preset = getPreset('preset:settingsform')!;
  const templateName = (data: ReturnType<typeof preparePreset>) =>
    data.data.nodes.find((node) => node.id === data.ids['sf-template'])?.name;
  const listTemplate = (data: ReturnType<typeof preparePreset>) =>
    data.data.nodes
      .find((node) => node.id === data.ids['sf-list'])
      ?.socketArray.find((socket) => socket.name === 'Template')?.data;

  it('names its template after the ones already in the graph', () => {
    const first = preparePreset(preset, {
      newId: counter(),
      takenNames: ['Settings form'],
    });
    expect(templateName(first)).toBe('Settings field');
    const third = preparePreset(preset, {
      newId: counter(),
      takenNames: ['Settings field', 'Settings field 2'],
    });
    expect(templateName(third)).toBe('Settings field 3');
    // the list places the template it came with
    expect(listTemplate(third)).toBe('Settings field 3');
  });

  it('leaves the sample out when a wire brings the data', () => {
    const { data, ids } = preparePreset(preset, {
      newId: counter(),
      takenNames: [],
      withoutSamples: true,
    });
    expect(ids['sf-sample']).toBeUndefined();
    expect(data.nodes).toHaveLength(preset.data.nodes.length - 1);
    expect(
      data.links.some(
        (link) =>
          link.targetNodeId === ids['sf-list'] &&
          link.targetSocketName === 'Items',
      ),
    ).toBe(false);
    data.groups?.forEach((group) =>
      expect(group.nodeIds.every(Boolean)).toBe(true),
    );
  });
});
