import { doWithTestController, openNewGraph } from '../helpers';

// Chrome runs with --use-fake-device-for-media-stream and
// --use-fake-ui-for-media-stream (see cypress.config.ts): a synthetic camera
// picture and a microphone that beeps once a second, granted without a prompt.

const testController = () =>
  cy.window({ log: false }).its('testController', { log: false });

describe('Webcam node', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('shows the camera live and outputs a picture as soon as it is up', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
    });

    // the first picture comes without a trigger, once access is granted
    testController().should((tc) => {
      expect(tc.getNodeOutputValue('cam', 'Image')).to.match(
        /^data:image\/jpeg;base64,/,
      );
    });

    doWithTestController((tc) => {
      const details = tc.getNodeOutputValue('cam', 'Details');
      expect(details.width).to.be.greaterThan(0);
      expect(details.height).to.be.greaterThan(0);
      const node = tc.getNodeByID('cam') as any;
      expect(node.media.status).to.equal('live');
    });

    // the preview plays the node's stream
    cy.get('video').should(($videos) => {
      const playing = [...$videos].some(
        (video: HTMLVideoElement) =>
          video.srcObject !== null && video.videoWidth > 0,
      );
      expect(playing, 'a preview video is playing').to.equal(true);
    });

    let firstTimestamp: string;
    doWithTestController(async (tc) => {
      firstTimestamp = tc.getNodeOutputValue('cam', 'Details').timestamp;
      await new Promise((resolve) => setTimeout(resolve, 20));
      await tc.executeNodeByID('cam');
      expect(
        tc.getNodeOutputValue('cam', 'Details').timestamp,
        'Capture takes a new picture',
      ).to.not.equal(firstTimestamp);
    });

    // off releases the camera and keeps the last picture
    doWithTestController(async (tc) => {
      const node = tc.getNodeByID('cam') as any;
      const tracks: MediaStreamTrack[] = node.media.stream.getTracks();
      tc.setNodeInputValue('cam', 'Active', false);
      await tc.executeNodeByID('cam');
      expect(node.media.status).to.equal('off');
      expect(tracks.every((track) => track.readyState === 'ended')).to.equal(
        true,
      );
      expect(tc.getNodeOutputValue('cam', 'Image')).to.match(
        /^data:image\/jpeg/,
      );
    });
  });
});

describe('Microphone node', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('measures the level and records a clip with speech samples', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Microphone', 'mic', 0, 0);
    });

    // the fake microphone beeps, so the meter has to move at some point
    testController().should((tc) => {
      expect(
        (tc.getNodeByID('mic') as any).media.status,
        'microphone is live',
      ).to.equal('live');
    });
    testController().should((tc) => {
      expect(tc.getNodeOutputValue('mic', 'Level')).to.be.greaterThan(0.1);
    });

    doWithTestController(async (tc) => {
      await (tc.getNodeByID('mic') as any).startRecording();
    });
    cy.contains('Recording 0:01', { timeout: 5000 }).should('exist');
    doWithTestController(async (tc) => {
      await (tc.getNodeByID('mic') as any).stopRecording();
    });

    testController().should((tc) => {
      expect(tc.getNodeOutputValue('mic', 'Recording')).to.match(
        /^data:audio\/(webm|mp4|ogg)/,
      );
    });

    doWithTestController((tc) => {
      const details = tc.getNodeOutputValue('mic', 'Details');
      const samples: Float32Array = tc.getNodeOutputValue(
        'mic',
        'Samples (16 kHz)',
      );
      expect(details.sampleRate).to.equal(16000);
      // the app's own realm, so instanceof against the spec's class would fail
      expect(Object.prototype.toString.call(samples)).to.equal(
        '[object Float32Array]',
      );
      expect(samples.length).to.equal(details.sampleCount);
      // about a second and a bit, measured from the decoded audio
      expect(details.duration).to.be.within(0.8, 4);
      expect(
        samples.some((sample) => Math.abs(sample) > 0.01),
        'the beep made it into the samples',
      ).to.equal(true);
    });
  });

  it('opens the microphone just for a recording when it is not active', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Microphone', 'mic', 0, 0);
      tc.setNodeInputValue('mic', 'Active', false);
      await tc.executeNodeByID('mic');
      const node = tc.getNodeByID('mic') as any;
      expect(node.media.status).to.equal('off');
      await node.startRecording();
      expect(node.media.status).to.equal('live');
    });
    cy.wait(500);
    doWithTestController(async (tc) => {
      await (tc.getNodeByID('mic') as any).stopRecording();
    });
    testController().should((tc) => {
      expect(tc.getNodeOutputValue('mic', 'Recording')).to.match(
        /^data:audio\//,
      );
      expect((tc.getNodeByID('mic') as any).media.status).to.equal('off');
    });
  });
});

// a mono 16-bit wav of a 440 Hz tone
const toneWav = (seconds: number, sampleRate = 8000) => {
  const count = Math.round(seconds * sampleRate);
  const buffer = Cypress.Buffer.alloc(44 + count * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + count * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // pcm
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i += 1) {
    const sample = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.3;
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return buffer;
};

describe('Audio player node', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('plays a microphone recording to the end and can be stopped', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Microphone', 'mic', 0, 0);
      await tc.addNode('AudioPlayer', 'player', 400, 0);
      await tc.connectNodesByID('mic', 'player', 'Recording', 'Audio');
    });
    testController().should((tc) => {
      expect((tc.getNodeByID('mic') as any).media.status).to.equal('live');
    });
    doWithTestController(async (tc) => {
      await (tc.getNodeByID('mic') as any).startRecording();
    });
    cy.wait(1200);
    doWithTestController(async (tc) => {
      await (tc.getNodeByID('mic') as any).stopRecording();
    });

    // MediaRecorder webm reports an Infinity duration until it is worked out
    testController().should((tc) => {
      const duration = tc.getNodeOutputValue('player', 'Duration (s)');
      expect(duration, 'a real duration').to.be.within(0.8, 4);
    });
    cy.contains(/0:00 \/ 0:01 · Recording/).should('exist');

    doWithTestController(async (tc) => {
      await (tc.getNodeByID('player') as any).play();
    });
    testController().should((tc) => {
      expect(tc.getNodeOutputValue('player', 'Playing')).to.equal(true);
    });
    // plays through to the end once
    testController().should((tc) => {
      expect(tc.getNodeOutputValue('player', 'Ended')).to.equal(1);
      expect(tc.getNodeOutputValue('player', 'Playing')).to.equal(false);
    });

    doWithTestController(async (tc) => {
      const player = tc.getNodeByID('player') as any;
      await player.play();
      await new Promise((resolve) => setTimeout(resolve, 300));
      player.stop();
    });
    testController().should((tc) => {
      expect(tc.getNodeOutputValue('player', 'Playing')).to.equal(false);
      expect(tc.getNodeOutputValue('player', 'Position (s)')).to.equal(0);
      expect(tc.getNodeOutputValue('player', 'Ended')).to.equal(1);
    });
  });

  it('opens a dropped audio file in a player', () => {
    cy.get('#pixi-container').selectFile(
      { contents: toneWav(0.5), fileName: 'tone.wav', mimeType: 'audio/wav' },
      { action: 'drag-drop', force: true },
    );
    cy.get('#pixi-container').trigger('dragleave', { force: true });

    let playerId: string;
    testController().should((tc) => {
      const player = tc
        .getNodes()
        .find((node) => node.type.toLowerCase() === 'audioplayer');
      expect(player, 'an Audio player was added').to.exist;
      playerId = player.id;
      expect(tc.getNodeOutputValue(playerId, 'Duration (s)')).to.be.closeTo(
        0.5,
        0.05,
      );
    });
    cy.contains(/0:00 \/ 0:00 · tone\.wav/).should('exist');

    doWithTestController(async (tc) => {
      await (tc.getNodeByID(playerId) as any).play();
    });
    testController().should((tc) => {
      expect(tc.getNodeOutputValue(playerId, 'Ended')).to.equal(1);
    });
  });

  it('autoplays a new recording when Autoplay is on', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Microphone', 'mic', 0, 0);
      await tc.addNode('AudioPlayer', 'player', 400, 0);
      tc.setNodeInputValue('player', 'Autoplay', true);
      await tc.connectNodesByID('mic', 'player', 'Recording', 'Audio');
    });
    testController().should((tc) => {
      expect((tc.getNodeByID('mic') as any).media.status).to.equal('live');
    });
    doWithTestController(async (tc) => {
      await (tc.getNodeByID('mic') as any).startRecording();
    });
    cy.wait(800);
    doWithTestController(async (tc) => {
      await (tc.getNodeByID('mic') as any).stopRecording();
    });
    testController().should((tc) => {
      expect(tc.getNodeOutputValue('player', 'Ended')).to.equal(1);
    });
  });
});
