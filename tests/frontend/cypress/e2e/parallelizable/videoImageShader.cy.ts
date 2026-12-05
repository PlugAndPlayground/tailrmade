import type { FederatedPointerEvent } from 'pixi.js';
import type { Shader } from '../../../../../src/nodes/image/shader';
import {
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

describe('Video frames in Draw image shader', () => {
  let frame: string;
  let preview: HTMLCanvasElement;

  beforeEach(() => {
    openNewGraph();
    cy.document().then((doc) => {
      preview = doc.createElement('canvas');
      const canvas = doc.createElement('canvas');
      canvas.width = canvas.height = 20;
      const context = canvas.getContext('2d')!;
      context.fillStyle = 'rgb(25, 200, 70)';
      context.fillRect(0, 0, 20, 20);
      frame = canvas.toDataURL();
    });
  });

  const expectFrame = (sampler: string, inputKey = 'Image') =>
    shouldWithTestController((tc) => {
      expect(tc.getNodeInputValue('shader', 'Images')).to.deep.equal({
        [inputKey]: frame,
      });
      const shader = tc.getNodeByID('shader') as Shader;
      expect(shader.shader?.resources[sampler]).to.exist;
      expect(shader.copyToCanvas(preview)).to.equal(true);
      const pixel = preview
        .getContext('2d')!
        .getImageData(
          Math.floor(preview.width / 2),
          Math.floor(preview.height / 2),
          1,
          1,
        );
      expect(Array.from(pixel.data)).to.deep.equal([25, 200, 70, 255]);
    });

  it('renders when added from Video Frame and after undo and redo', () => {
    doWithTestController(async (tc) => {
      const video = await tc.addNode('video', 'video');
      video.setOutputData('Frame', frame);
      await tc
        .getGraph()
        .perform_action_addConnectedNode(
          video.getOutputSocketByName('Frame'),
          'imageshader',
          'shader',
        );
    });
    expectFrame('Image');
    doWithTestController(async (tc) => {
      expect(tc.getInputLinkSourceNodeID('shader', 'Images')).to.equal('video');
      await tc.undo();
      expect(tc.getNodes().map((node) => node.id)).to.deep.equal(['video']);
      await tc.redo();
      expect(tc.getNodes()).to.have.length(2);
    });
    expectFrame('Image');
  });

  it('binds a custom sampler on a backwards drag after a render with no image', () => {
    doWithTestController(async (tc) => {
      const video = await tc.addNode('video', 'video');
      video.setOutputData('Frame', frame);
      await tc.addNode('imageshader', 'shader');
      const fragment = tc.getNodeInputValue('shader', 'WebGL Fragment');
      tc.setNodeInputValue(
        'shader',
        'WebGL Fragment',
        fragment.replace(/\bImage\b/g, 'Feed'),
      );
      tc.setNodeInputValue('shader', 'Images', {});
      await tc.executeNodeByID('shader');
    });
    shouldWithTestController((tc) => {
      const shader = tc.getNodeByID('shader') as Shader;
      expect(shader.shader?.glProgram.fragment).to.include('sampler2D Feed');
      expect(shader.shader.resources.Feed).to.equal(undefined);
    });
    doWithTestController(async (tc) => {
      await tc.pressOnSocket('shader', 'Images');
      await tc
        .getGraph()
        .socketMouseUp(
          tc.getOutputSocketByIDandName('video', 'Frame'),
          {} as FederatedPointerEvent,
        );
    });
    expectFrame('Feed');
  });

  it('renders an older graph with a single image stored under Frame', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('video', 'video');
      await tc.addNode('make', 'make');
      await tc.addNode('imageshader', 'shader');
      await tc.connectNodesByID('video', 'make', 'Frame');
      await tc.connectNodesByID('make', 'shader', 'JSON', 'Images');
      await tc.loadStringifiedGraph(JSON.stringify(tc.getGraph().serialize()));
      const video = tc.getNodeByID('video');
      video.setOutputData('Frame', frame);
      await video.executeChildren();
      expect(tc.getNodeInputValue('make', 'Frame - Override Name')).to.equal(
        '',
      );
    });
    expectFrame('Image', 'Frame');
  });

  it('uses explicit keys when the shader declares two samplers', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('imageshader', 'shader');
      tc.setNodeInputValue(
        'shader',
        'WebGL Fragment',
        `in vec2 UV;
uniform sampler2D First;
uniform sampler2D Second;
void main() {
  gl_FragColor = mix(texture2D(First, UV), texture2D(Second, UV), 0.5);
}`,
      );
      tc.setNodeInputValue('shader', 'Images', { Frame: frame });
      await tc.executeNodeByID('shader');
    });
    shouldWithTestController((tc) => {
      const shader = tc.getNodeByID('shader') as Shader;
      expect(shader.shader?.resources.Frame).to.exist;
      expect(shader.shader.resources.First).to.equal(undefined);
      expect(shader.shader.resources.Second).to.equal(undefined);
    });
    doWithTestController(async (tc) => {
      tc.setNodeInputValue('shader', 'Images', { First: frame, Second: frame });
      await tc.executeNodeByID('shader');
    });
    shouldWithTestController((tc) => {
      const shader = tc.getNodeByID('shader') as Shader;
      expect(shader.shader?.resources.First).to.exist;
      expect(shader.shader.resources.Second).to.exist;
    });
  });
});
