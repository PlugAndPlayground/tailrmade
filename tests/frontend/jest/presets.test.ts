import {
  getPreset,
  getPresetNodeIds,
  getPresetTagNames,
  getStepNodeIds,
  parsePreset,
  preparePreset,
  PRESET_DATA_VERSION,
  PRESETS,
} from '../../../src/presets/presets';

const counter = () => {
  let n = 0;
  return () => `new-${++n}`;
};

describe.each(PRESETS.map((preset) => [preset.name, preset] as const))(
  'preset %s',
  (_name, preset) => {
    const presetIds = getPresetNodeIds(preset.steps);

    it('is found by its key and matches the step format', () => {
      expect(getPreset(preset.key)).toBe(preset);
      expect(preset.version).toBe(PRESET_DATA_VERSION);
    });

    it('only refers to nodes it has added by then', () => {
      const added = new Set<string>();
      preset.steps.forEach((step) => {
        if (step.tool === 'add_node') {
          added.add(String(step.input.node_id));
          return;
        }
        getStepNodeIds(step.input).forEach((id) =>
          expect([step.tool, id, added.has(id)]).toEqual([step.tool, id, true]),
        );
      });
      [
        preset.input?.nodeId,
        preset.output?.nodeId,
        preset.pageNodeId,
        ...(preset.sampleNodeIds ?? []),
        ...(preset.namedNodeIds ?? []),
      ]
        .filter(Boolean)
        .forEach((id) => expect(added.has(id as string)).toBe(true));
      expect(new Set(presetIds).size).toBe(presetIds.length);
    });

    it('leaves positions, groups and full layouts to the app', () => {
      preset.steps.forEach((step) => {
        // auto layout places the nodes when the preset is added
        expect(step.tool).not.toBe('move_nodes');
        if (step.tool === 'add_node') {
          expect(step.input.x).toBeUndefined();
          expect(step.input.y).toBeUndefined();
        }
        // a node is in one group at most, so a preset's group would keep its
        // nodes out of the app's own groups
        expect(step.tool).not.toBe('group_nodes');
        // pages are laid out in the short format
        if (step.tool === 'set_socket_value') {
          expect(step.input.socket_name).not.toBe('Layout JSON');
        }
      });
    });

    it('gets new ids everywhere, layouts included', () => {
      const { steps, ids } = preparePreset(preset, {
        newId: counter(),
        takenNames: [],
      });
      expect(Object.keys(ids)).toEqual(presetIds);
      steps.forEach((step) =>
        getStepNodeIds(step.input).forEach((id) =>
          expect(id).toMatch(/^new-\d+$/),
        ),
      );
    });
  },
);

describe('settings form preset', () => {
  const preset = getPreset('preset:settingsform')!;
  type Steps = ReturnType<typeof preparePreset>['steps'];
  const nameOf = (steps: Steps, nodeId: string) =>
    steps.find(
      (step) => step.tool === 'set_node_name' && step.input.node_id === nodeId,
    )?.input.name;
  const valueOf = (steps: Steps, nodeId: string, socket: string) =>
    steps.find(
      (step) =>
        step.tool === 'set_socket_value' &&
        step.input.node_id === nodeId &&
        step.input.socket_name === socket,
    )?.input.value;

  it('names its template after the ones already in the graph', () => {
    const first = preparePreset(preset, {
      newId: counter(),
      takenNames: ['Settings form'],
    });
    expect(nameOf(first.steps, first.ids['sf-template'])).toBe(
      'Settings field',
    );
    const third = preparePreset(preset, {
      newId: counter(),
      takenNames: ['Settings field', 'Settings field 2'],
    });
    expect(nameOf(third.steps, third.ids['sf-template'])).toBe(
      'Settings field 3',
    );
    // the list places the template it came with
    expect(valueOf(third.steps, third.ids['sf-list'], 'Template')).toBe(
      'Settings field 3',
    );
  });

  it('leaves the sample out when a wire brings the data', () => {
    const { steps, ids } = preparePreset(preset, {
      newId: counter(),
      takenNames: [],
      withoutSamples: true,
    });
    expect(ids['sf-sample']).toBeUndefined();
    expect(getPresetNodeIds(steps)).toHaveLength(
      getPresetNodeIds(preset.steps).length - 1,
    );
    expect(
      steps.some(
        (step) =>
          step.tool === 'connect_sockets' &&
          step.input.to_node === ids['sf-list'] &&
          step.input.to_socket === 'Items',
      ),
    ).toBe(false);
  });
});

describe('preset tags', () => {
  it('can be filtered on in node search, each once', () => {
    const tags = getPresetTagNames();
    expect(tags).toContain('Preset');
    expect(new Set(tags).size).toBe(tags.length);
  });
});

describe('preset files', () => {
  const valid = {
    version: PRESET_DATA_VERSION,
    id: 'example',
    name: 'Example',
    description: 'An example',
    tags: ['Preset'],
    steps: [{ tool: 'add_node', input: { node_type: 'text', node_id: 'a' } }],
  };

  it('are told apart by their ids', () => {
    const keys = PRESETS.map((preset) => preset.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(parsePreset(valid).key).toBe('preset:example');
  });

  it.each([
    ['a version this app does not know', { version: 99 }, 'version'],
    ['no name', { name: '' }, 'name'],
    ['no tags', { tags: [] }, 'tags'],
    ['an input without a socket', { input: { nodeId: 'a' } }, 'input'],
    ['a step without a tool', { steps: [{ input: {} }] }, 'step'],
  ])('are refused with %s', (_case, change, mentioned) => {
    expect(() => parsePreset({ ...valid, ...change })).toThrow(mentioned);
  });
});
