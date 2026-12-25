import {
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

// Chrome's fake camera and beeping microphone, see cypress.config.ts.

const turnOn = (type: 'Webcam' | 'Microphone', id: string, y = 0) => {
  doWithTestController(async (tc) => {
    await tc.addNode(type, id, 0, y);
    tc.setNodeInputValue(id, 'Active', true);
    await tc.executeNodeByID(id);
  });
  shouldWithTestController((tc) => {
    expect(tc.getNodeOutputValue(id, 'Status')).to.equal('on');
  });
};

const startRecording = (id = 'rec') =>
  doWithTestController((tc) => (tc.getNodeByID(id) as any).startRecording());

const stopRecording = (id = 'rec') =>
  doWithTestController((tc) => (tc.getNodeByID(id) as any).stopRecording());

const shouldHaveRecorded = (format: string, id = 'rec') =>
  shouldWithTestController((tc) => {
    expect(tc.getNodeOutputValue(id, 'Status')).to.equal('idle');
    expect(tc.getNodeOutputValue(id, 'Done')).to.equal(1);
    expect(tc.getNodeOutputValue(id, 'Recording')).to.equal(false);
    expect(tc.getNodeOutputValue(id, 'Format')).to.equal(format);
    expect(tc.getNodeOutputValue(id, 'Resource ID')).to.match(/\.webm-\d+$/);
  });

const resourceNames = (): Promise<string[]> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open('GraphDatabase');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = open.result
        .transaction('localResources')
        .objectStore('localResources')
        .getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        open.result.close();
        resolve(request.result.map((resource) => resource.name));
      };
    };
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

describe('Record node', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('says what is missing instead of recording nothing', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 400, 0);
      await tc.executeNodeByID('rec');
    });
    // one click, without selecting the node first
    cy.get('[data-cy="record-toggle"]').click();
    cy.get('[data-cy="record-caption"]').should('contain', 'Wire Stream');
    doWithTestController(async (tc) => {
      expect(tc.getNodeOutputValue('rec', 'Status')).to.equal('error');
      await tc.addNode('Microphone', 'mic', 0, 0);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      await (tc.getNodeByID('rec') as any).startRecording();
      expect(tc.getNodeOutputValue('rec', 'Recording')).to.equal(false);
    });
    cy.get('[data-cy="record-caption"]').should(
      'contain',
      'Turn the microphone on',
    );
    // turning it on clears the message
    doWithTestController(async (tc) => {
      tc.setNodeInputValue('mic', 'Active', true);
      await tc.executeNodeByID('mic');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Status')).to.equal('idle');
    });
  });

  it('records the microphone, decodes it, and keeps it over a reload', () => {
    turnOn('Microphone', 'mic');
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 400, 0);
      await tc.addNode('DecodeAudio', 'decode', 800, 0);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      await tc.connectNodesByID('rec', 'decode', 'Resource ID', 'Resource ID');
    });
    cy.get('[data-cy="record-toggle"]').click();
    cy.get('[data-cy="record-elapsed"]').should('exist');
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Recording')).to.equal(true);
    });
    cy.wait(2000);
    cy.get('[data-cy="record-toggle"]').should('contain', 'Stop').click();
    shouldHaveRecorded('audio/webm');

    const checkSamples = (tc: any) => {
      const samples = tc.getNodeOutputValue('decode', 'Samples');
      const duration = tc.getNodeOutputValue('decode', 'Duration');
      // the app's own realm, so instanceof against the spec's class would fail
      expect(Object.prototype.toString.call(samples)).to.equal(
        '[object Float32Array]',
      );
      expect(duration).to.be.within(1, 5);
      expect(samples.length / 16000).to.be.closeTo(duration, 0.05);
      expect(
        samples.some((sample: number) => Math.abs(sample) > 0.01),
        'the beep made it into the samples',
      ).to.equal(true);
    };
    shouldWithTestController(checkSamples);

    let stored: any;
    let resourceId = '';
    doWithTestController(async (tc) => {
      expect(tc.getNodeOutputValue('rec', 'Duration')).to.be.closeTo(
        tc.getNodeOutputValue('decode', 'Duration'),
        0.6,
      );
      resourceId = tc.getNodeOutputValue('rec', 'Resource ID');
      await tc.removeNode('mic');
      stored = JSON.parse(
        JSON.stringify(tc.getGraph().getSerializedStoredGraph()),
      );
    });
    openNewGraph();
    doWithTestController((tc) => tc.getGraph().configure(stored));
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Resource ID')).to.equal(resourceId);
      checkSamples(tc);
    });

    // someone else opening the app doesn't have the file
    doWithTestController((tc) => {
      const rec = stored.graphData.nodes.find((node) => node.id === 'rec');
      const last = rec.socketArray.find(
        (socket) => socket.name === 'Last recording',
      );
      last.data = { ...last.data, resourceId: 'elsewhere.webm-1' };
      return tc.getGraph().configure(stored);
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeByID('rec')).to.not.equal(undefined);
      expect(tc.getNodeOutputValue('rec', 'Resource ID')).to.equal('');
      expect(tc.getNodeOutputValue('decode', 'Samples')).to.equal(null);
    });
  });

  it('records camera and microphone into a video with a known length', () => {
    turnOn('Webcam', 'cam');
    turnOn('Microphone', 'mic', 400);
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 800, 0);
      // on screen: Video player reads the file only while it's drawn
      await tc.addNode('Video', 'video', 400, 0);
      await tc.addNode('DecodeAudio', 'decode', 800, 400);
      await tc.connectNodesByID('cam', 'rec', 'Stream', 'Video stream');
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      await tc.connectNodesByID(
        'rec',
        'video',
        'Resource ID',
        'Local resource ID',
      );
      await tc.connectNodesByID('rec', 'decode', 'Resource ID', 'Resource ID');
    });
    startRecording();
    cy.wait(2500);
    stopRecording();
    shouldHaveRecorded('video/webm');
    // MediaRecorder leaves the length out, which players show as Infinity
    shouldWithTestController((tc) => {
      const details = tc.getNodeOutputValue('video', 'Details');
      expect(details.duration).to.be.within(1.5, 6);
      expect(details.videoWidth).to.be.greaterThan(0);
      expect(
        tc
          .getNodeOutputValue('decode', 'Samples')
          .some((sample: number) => Math.abs(sample) > 0.01),
        'the video has the sound',
      ).to.equal(true);
    });
  });

  it('stops at Max duration and when its source goes off', () => {
    turnOn('Microphone', 'mic');
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 400, 0);
      tc.setNodeInputValue('rec', 'Max duration', 1);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
    });
    startRecording();
    shouldHaveRecorded('audio/webm');
    doWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Duration')).to.be.within(0.9, 1.6);
      tc.setNodeInputValue('rec', 'Max duration', 0);
    });

    startRecording();
    cy.wait(1000);
    doWithTestController(async (tc) => {
      tc.setNodeInputValue('mic', 'Active', false);
      await tc.executeNodeByID('mic');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Done')).to.equal(2);
      expect(tc.getNodeOutputValue('rec', 'Recording')).to.equal(false);
    });
  });

  it('keeps the recording when the node is removed', () => {
    turnOn('Microphone', 'mic');
    let before = 0;
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 400, 0);
      tc.setNodeInputValue('rec', 'Name', 'Removed take');
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      before = (await resourceNames()).length;
      await (tc.getNodeByID('rec') as any).startRecording();
    });
    cy.wait(1000);
    doWithTestController((tc) => tc.removeNode('rec'));
    cy.wait(1000);
    cy.then(async () => {
      const names = await resourceNames();
      expect(names.length).to.equal(before + 1);
      expect(
        names.some((name) => /^Removed take .*\.webm$/.test(name)),
      ).to.equal(true);
    });
  });
});

describe('Audio player node', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('plays a recording to the end when Done triggers it', () => {
    turnOn('Microphone', 'mic');
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 400, 0);
      await tc.addNode('AudioPlayer', 'player', 800, 0);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      await tc.connectNodesByID('rec', 'player', 'Resource ID', 'Audio');
      await tc.connectNodesByID('rec', 'player', 'Done', 'Play');
    });
    startRecording();
    cy.wait(1500);
    stopRecording();
    shouldHaveRecorded('audio/webm');
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('player', 'Duration (s)')).to.be.within(
        0.8,
        5,
      );
      expect(tc.getNodeOutputValue('player', 'Ended')).to.equal(1);
      expect(tc.getNodeOutputValue('player', 'Playing')).to.equal(false);
    });
  });

  it('opens a dropped audio file, plays it with one click, and stops', () => {
    cy.get('#pixi-container').selectFile(
      { contents: toneWav(3), fileName: 'tone.wav', mimeType: 'audio/wav' },
      { action: 'drag-drop', force: true },
    );
    cy.get('#pixi-container').trigger('dragleave', { force: true });
    let playerId = '';
    shouldWithTestController((tc) => {
      const player = tc
        .getNodes()
        .find((node) => node.type.toLowerCase() === 'audioplayer');
      expect(player, 'an Audio player was added').to.not.equal(undefined);
      playerId = player!.id;
      expect(tc.getNodeOutputValue(playerId, 'Duration (s)')).to.be.closeTo(
        3,
        0.05,
      );
    });
    cy.contains(/0:00 \/ 0:03 · tone\.wav/).should('exist');
    cy.get('[data-cy="audio-player-toggle"]').click();
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue(playerId, 'Playing')).to.equal(true);
    });
    doWithTestController((tc) => (tc.getNodeByID(playerId) as any).stop());
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue(playerId, 'Playing')).to.equal(false);
      expect(tc.getNodeOutputValue(playerId, 'Position (s)')).to.equal(0);
      expect(tc.getNodeOutputValue(playerId, 'Ended')).to.equal(0);
    });
  });

  it('refuses an address from another site that arrives while running', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('AudioPlayer', 'player', 400, 0);
      const player = tc.getNodeByID('player') as any;
      tc.setNodeInputValue('player', 'Audio', 'https://example.com/a.mp3');
      expect(player.getRisks().map((risk) => risk.kind)).to.deep.equal([
        'external-audio',
      ]);
      tc.setNodeInputValue('player', 'Audio', '');
      await tc.addNode('CustomFunction', 'code', 0, 0);
      tc.setNodeInputValue('code', 'Code', '() => "https://example.com/a.mp3"');
      await tc.executeNodeByID('code');
      await tc.connectNodesByID('code', 'player', 'OutData', 'Audio');
      await tc.executeNodeByID('player');
      expect(player.view.error).to.contain('from another site');
      expect(player.audio.getAttribute('src')).to.equal(null);
    });
  });
});
