import { MapCamera } from '../../../src/nodes/map/mapCamera';

const target = { center: [16.37, 48.2] as [number, number], zoom: 8 };

function setup() {
  const map = {
    getCenter: () => ({ lng: 12, lat: 50 }),
    getZoom: () => 4,
    jumpTo: jest.fn(),
    flyTo: jest.fn(),
  };
  return { map, camera: new MapCamera(map as any) };
}

it.each(['before', 'after'])(
  'keeps a flight when inputs render %s the command frame',
  (order) => {
    const { map, camera } = setup();
    camera.beginCommand();
    if (order === 'before') camera.followInputs(target);
    camera.flyTo(target);
    if (order === 'after') camera.followInputs(target);
    expect(map.flyTo).toHaveBeenCalledWith(target);
    expect(map.jumpTo).not.toHaveBeenCalled();
  },
);

it('allows a different input target to interrupt a flight', () => {
  const { map, camera } = setup();
  camera.flyTo(target);
  const next = { center: [8, 47] as [number, number], zoom: 6 };
  camera.followInputs(next);
  expect(map.jumpTo).toHaveBeenCalledWith(next);
});

it('follows ordinary input changes but ignores feedback of the current view', () => {
  const { map, camera } = setup();
  camera.followInputs({ center: [12, 50], zoom: 4 });
  expect(map.jumpTo).not.toHaveBeenCalled();
  camera.followInputs(target);
  expect(map.jumpTo).toHaveBeenCalledWith(target);
});
