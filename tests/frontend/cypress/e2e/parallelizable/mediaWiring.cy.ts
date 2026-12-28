import {
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

// Chrome's fake camera and beeping microphone, see cypress.config.ts.

const nodesOfType = (tc: any, type: string): any[] =>
  tc
    .getNodes()
    .filter((node: any) => node.type.toLowerCase() === type.toLowerCase());

const recorders = (tc: any): any[] => nodesOfType(tc, 'Recorder');

const sourceOf = (tc: any, id: string, input: string) =>
  tc.getNodeByID(id).getInputSocketByName(input).links[0]?.getSource();

/** Which source node reaches each input of the only Record node there is. */
const recordInputs = (tc: any) => {
  expect(recorders(tc)).to.have.length(1);
  const [{ id }] = recorders(tc);
  return {
    video: sourceOf(tc, id, 'Video stream')?.getNode().id,
    audio: sourceOf(tc, id, 'Audio stream')?.getNode().id,
  };
};

const storeFixture = (fileName: string) =>
  cy.fixture(`video/${fileName}`, null).then((contents) => {
    cy.get('#pixi-container').selectFile(
      { contents, fileName, mimeType: 'video/webm' },
      { action: 'drag-drop', force: true },
    );
    cy.get('#pixi-container').trigger('dragleave', { force: true });
  });

describe('Wiring media nodes', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('puts Record between a camera that is off and Video frames, undoably', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('VideoFrames', 'frames', 800, 0);
      expect(tc.getNodeOutputValue('cam', 'Stream')).to.equal(undefined);
      await tc.connectNodesByIDAction('cam', 'frames', 'Stream', 'Resource ID');
      expect(recordInputs(tc)).to.deep.equal({
        video: 'cam',
        audio: undefined,
      });
      const source = sourceOf(tc, 'frames', 'Resource ID');
      expect(source.getNode()).to.equal(recorders(tc)[0]);
      expect(source.name).to.equal('Resource ID');
      expect(tc.doesNodeHaveError('frames')).to.equal(false);

      await tc.undo();
      expect(recorders(tc)).to.have.length(0);
      expect(sourceOf(tc, 'frames', 'Resource ID')).to.equal(undefined);
      await tc.redo();
      expect(recordInputs(tc).video).to.equal('cam');

      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('on');
    });
    doWithTestController((tc) => recorders(tc)[0].startRecording());
    cy.wait(1500);
    doWithTestController((tc) => recorders(tc)[0].stopRecording());
    shouldWithTestController((tc) => {
      expect(recorders(tc)[0].getOutputData('Done')).to.equal(1);
    });
    doWithTestController((tc) => {
      void (tc.getNodeByID('frames') as any).extract();
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('frames', 'Details').status).to.equal(
        'ready',
      );
      expect(tc.getNodeOutputValue('frames', 'Images')).to.have.length(10);
    });
  });

  ['AudioPlayer', 'AudioSamples'].forEach((type) => {
    it(`records a microphone wired into ${type}, as sound`, () => {
      const input = type === 'AudioPlayer' ? 'Source' : 'Resource ID';
      doWithTestController(async (tc) => {
        await tc.addNode('Microphone', 'mic', 0, 0);
        await tc.addNode(type, 'target', 800, 0);
        await tc.connectNodesByID('mic', 'target', 'Stream', input);
        expect(recordInputs(tc)).to.deep.equal({
          video: undefined,
          audio: 'mic',
        });
        await tc.removeNode(recorders(tc)[0].id);

        // the same while it's on, dropped on the node
        tc.setNodeInputValue('mic', 'Active', true);
        await tc.executeNodeByID('mic');
      });
      shouldWithTestController((tc) => {
        expect(tc.getNodeOutputValue('mic', 'Details').status).to.equal('on');
      });
      doWithTestController(async (tc) => {
        await tc.connectNodesByID('mic', 'target', 'Stream');
        expect(recordInputs(tc).audio).to.equal('mic');
        expect(sourceOf(tc, 'target', input).name).to.equal('Resource ID');
      });
    });
  });

  it('adds no Record where a stream fits, or no media does', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('Video', 'video', 800, 0);
      await tc.connectNodesByID('cam', 'video', 'Stream');
      expect(sourceOf(tc, 'video', 'Source').getNode().id).to.equal('cam');
      await tc.addNode('PDFReader', 'pdf', 800, 400);
      await tc.connectNodesByID('cam', 'pdf', 'Stream', 'PDF File');
      expect(recorders(tc)).to.have.length(0);
    });
  });

  it('picks the matching output for a wire dropped on a node', () => {
    doWithTestController(async (tc) => {
      for (const type of [
        'Webcam',
        'Microphone',
        'Recorder',
        'Video',
        'VideoFrames',
        'AudioPlayer',
        'AudioSamples',
        'Shader',
      ]) {
        await tc.addNode(type, type, 0, 0);
      }
      const pick = (source: string, target: string, input: string) =>
        tc
          .getNodeByID(source)
          .getSocketForNewConnection(
            tc.getNodeByID(target).getInputSocketByName(input),
          )?.name;
      expect(pick('Webcam', 'Recorder', 'Video stream')).to.equal('Stream');
      // live, not the still picture that is visible
      expect(pick('Webcam', 'Shader', 'Images')).to.equal('Texture');
      expect(pick('Video', 'Shader', 'Images')).to.equal('Texture');
      expect(pick('Webcam', 'Video', 'Source')).to.equal('Stream');
      expect(pick('Webcam', 'VideoFrames', 'Resource ID')).to.equal('Stream');
      expect(pick('Microphone', 'AudioSamples', 'Resource ID')).to.equal(
        'Stream',
      );
      expect(pick('Video', 'VideoFrames', 'Resource ID')).to.equal(
        'Resource ID',
      );
      expect(pick('AudioPlayer', 'AudioSamples', 'Resource ID')).to.equal(
        'Resource ID',
      );
    });
  });

  it('passes on the file a player plays, but not a live camera', () => {
    storeFixture('numbered-vp9.webm');
    let playerId = '';
    shouldWithTestController((tc) => {
      const [player] = nodesOfType(tc, 'Video');
      expect(player).to.not.equal(undefined);
      expect(player.getOutputData('Details').width).to.be.greaterThan(0);
      playerId = player.id;
    });
    doWithTestController(async (tc) => {
      await tc.addNode('VideoFrames', 'frames', 600, 0);
      await tc.addNode('AudioPlayer', 'sound', 600, 400);
      await tc.connectNodesByID(
        playerId,
        'frames',
        'Resource ID',
        'Resource ID',
      );
      await tc.connectNodesByID(playerId, 'sound', 'Resource ID', 'Source');
      expect(recorders(tc)).to.have.length(0);
      void (tc.getNodeByID('frames') as any).extract();
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('frames', 'Images')).to.have.length(10);
      expect(tc.getNodeOutputValue('frames', 'Details').status).to.equal(
        'ready',
      );
      expect(tc.getNodeOutputValue('sound', 'Resource ID')).to.equal(
        tc.getNodeOutputValue(playerId, 'Resource ID'),
      );
    });
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', -600, 0);
      await tc.connectNodesByID('cam', playerId, 'Stream', 'Source');
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue(playerId, 'Details').status).to.equal(
        'playing',
      );
      expect(tc.getNodeOutputValue(playerId, 'Resource ID')).to.equal('');
    });
  });
});
