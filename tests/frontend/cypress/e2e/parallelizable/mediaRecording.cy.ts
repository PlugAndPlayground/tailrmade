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
    expect(tc.getNodeOutputValue(id, 'Details').status).to.equal('on');
  });
};

const startRecording = (id = 'rec') =>
  doWithTestController((tc) => (tc.getNodeByID(id) as any).startRecording());

const stopRecording = (id = 'rec') =>
  doWithTestController((tc) => (tc.getNodeByID(id) as any).stopRecording());

// what Automatic picks: Chromium builds without AAC fall back to WebM
const automaticFormat = (kind: 'audio' | 'video', win: any) => {
  const codecs = kind === 'video' ? 'avc1,mp4a.40.2' : 'mp4a.40.2';
  return win.MediaRecorder.isTypeSupported(`${kind}/mp4;codecs=${codecs}`)
    ? `${kind}/mp4`
    : `${kind}/webm`;
};

const shouldHaveRecorded = (kind: 'audio' | 'video', wanted?: string) =>
  cy.window().then((win) => {
    const format = wanted ?? automaticFormat(kind, win);
    const extension = { 'audio/mp4': 'm4a', 'video/mp4': 'mp4' }[format];
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Details').status).to.equal('idle');
      expect(tc.getNodeOutputValue('rec', 'Done')).to.equal(1);
      expect(tc.getNodeOutputValue('rec', 'Details').format).to.equal(format);
      expect(tc.getNodeOutputValue('rec', 'Resource ID')).to.match(
        new RegExp(`\\.${extension ?? 'webm'}-\\d+$`),
      );
    });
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
      expect(tc.getNodeOutputValue('rec', 'Details').status).to.equal('error');
      await tc.addNode('Microphone', 'mic', 0, 0);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      await (tc.getNodeByID('rec') as any).startRecording();
      expect(tc.getNodeOutputValue('rec', 'Details').status).to.not.equal(
        'recording',
      );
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
      expect(tc.getNodeOutputValue('rec', 'Details').status).to.equal('idle');
    });
  });

  it('records the microphone, decodes it, and keeps it over a reload', () => {
    turnOn('Microphone', 'mic');
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 400, 0);
      await tc.addNode('AudioSamples', 'decode', 800, 0);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      await tc.connectNodesByID('rec', 'decode', 'Resource ID', 'Resource ID');
    });
    cy.get('[data-cy="record-toggle"]').click();
    cy.get('[data-cy="record-elapsed"]').should('exist');
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Details').status).to.equal(
        'recording',
      );
    });
    cy.wait(2000);
    cy.get('[data-cy="record-toggle"]').should('contain', 'Stop').click();
    shouldHaveRecorded('audio');

    const checkSamples = (tc: any) => {
      const samples = tc.getNodeOutputValue('decode', 'Samples');
      const duration = tc.getNodeOutputValue('decode', 'Details').duration;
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
      const waveform = tc.getNodeOutputValue('decode', 'Waveform');
      expect(waveform).to.have.length(64);
      expect(Math.max(...waveform)).to.be.within(0.01, 1);
    };
    shouldWithTestController(checkSamples);

    let stored: any;
    let resourceId = '';
    doWithTestController(async (tc) => {
      expect(tc.getNodeOutputValue('rec', 'Details').duration).to.be.closeTo(
        tc.getNodeOutputValue('decode', 'Details').duration,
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
      expect(tc.getNodeOutputValue('decode', 'Waveform')).to.deep.equal([]);
    });
  });

  it('records camera and microphone into a video with a known length', () => {
    turnOn('Webcam', 'cam');
    turnOn('Microphone', 'mic', 400);
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 800, 0);
      // on screen: Video player reads the file only while it's drawn
      await tc.addNode('Video', 'video', 400, 0);
      await tc.addNode('AudioSamples', 'decode', 800, 400);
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
    doWithTestController((tc) => tc.setNodeInputValue('rec', 'Format', 'WebM'));
    startRecording();
    cy.wait(2500);
    stopRecording();
    shouldHaveRecorded('video', 'video/webm');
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

  it('records MP4 with a known length, or says why it could not', () => {
    turnOn('Webcam', 'cam');
    turnOn('Microphone', 'mic', 400);
    doWithTestController(async (tc) => {
      // on screen, so that its caption is drawn
      const rec = await tc.addNode('Recorder', 'rec', 400, 0);
      expect(rec.getInputSocketByName('Format').visible).to.equal(false);
      await tc.connectNodesByID('cam', 'rec', 'Stream', 'Video stream');
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      tc.setNodeInputValue('rec', 'Format', 'MP4');
      await tc.addNode('AudioSamples', 'decode', 800, 400);
      await tc.connectNodesByID('rec', 'decode', 'Resource ID', 'Resource ID');
    });
    // Chromium builds without H.264 and AAC may still offer MP4, or only WebM
    cy.window().then((win) => {
      const container = (win as any).MediaRecorder.isTypeSupported('video/mp4')
        ? 'mp4'
        : 'webm';
      startRecording();
      cy.wait(1500);
      stopRecording();
      shouldWithTestController((tc) => {
        const details = tc.getNodeOutputValue('rec', 'Details');
        expect(tc.getNodeOutputValue('rec', 'Done')).to.equal(1);
        expect(details.format).to.equal(`video/${container}`);
        expect(tc.getNodeOutputValue('rec', 'Resource ID')).to.include(
          `.${container}-`,
        );
        const sound = tc.getNodeOutputValue('decode', 'Details');
        expect(sound.status).to.equal('ready');
        expect(sound.duration).to.be.closeTo(details.duration, 0.6);
      });
    });
    // a browser without MP4: the take is kept as WebM, and Details says so
    cy.window().then((win) => {
      const Native = (win as any).MediaRecorder;
      cy.stub(Native, 'isTypeSupported').callsFake((type: string) =>
        type.includes('webm'),
      );
    });
    startRecording();
    cy.get('[data-cy="record-caption"]').should('contain', "can't record MP4");
    cy.wait(1500);
    stopRecording();
    shouldWithTestController((tc) => {
      const details = tc.getNodeOutputValue('rec', 'Details');
      expect(tc.getNodeOutputValue('rec', 'Done')).to.equal(2);
      expect(details.status).to.equal('idle');
      expect(details.format).to.equal('video/webm');
      expect(details.message).to.contain("can't record MP4");
    });
    cy.get('[data-cy="record-caption"]').should('contain', '.webm');
  });

  it('records from an app page', () => {
    turnOn('Microphone', 'mic');
    doWithTestController(async (tc) => {
      await tc.addNode('UISurfaceNode', 'page', 0, 400);
      await tc.addNode('Recorder', 'rec', 400, 0);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      const result = await tc.callAITool('set_surface_layout', {
        node_id: 'page',
        layout: { direction: 'column', children: [{ widget: 'rec' }] },
      });
      expect(result.is_error, String(result.content)).to.not.equal(true);
      tc.toggleDashboard('OPEN');
    });
    cy.get('[data-cy="dashboard"] [data-cy="record-toggle"]').click();
    cy.get('[data-cy="dashboard"] [data-cy="record-elapsed"]').should('exist');
    cy.wait(1000);
    cy.get('[data-cy="dashboard"] [data-cy="record-toggle"]')
      .should('contain', 'Stop')
      .click();
    shouldHaveRecorded('audio');
  });

  it('downloads a recording from the node and from the file list', () => {
    const downloads: { name: string; blob: Blob }[] = [];
    turnOn('Microphone', 'mic');
    doWithTestController(async (tc) => {
      const rec = await tc.addNode('Recorder', 'rec', 400, 0);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      tc.setNodeInputValue(
        'rec',
        'Name',
        'A take with a long name that never fits on one line of the file list',
      );
      expect(rec.nodeWidth).to.be.above(0);
    });
    cy.get('[data-cy="record-toggle"]').should('exist');
    cy.get('[data-cy="record-download"]').should('not.exist');
    startRecording();
    cy.wait(1000);
    stopRecording();
    shouldHaveRecorded('audio');
    cy.window().then((win: any) => {
      const blobs = new Map<string, Blob>();
      const createObjectURL = win.URL.createObjectURL.bind(win.URL);
      cy.stub(win.URL, 'createObjectURL').callsFake((blob: Blob) => {
        const url = createObjectURL(blob);
        blobs.set(url, blob);
        return url;
      });
      cy.stub(win.HTMLAnchorElement.prototype, 'click').callsFake(function () {
        downloads.push({ name: this.download, blob: blobs.get(this.href)! });
      });
    });
    cy.get('[data-cy="record-download"]').click();
    cy.wrap(downloads).should('have.length', 1);

    doWithTestController(async (tc) => {
      await tc.addNode('AudioPlayer', 'player', 400, 300);
      tc.selectNodesById(['player']);
      tc.toggleRightSideDrawer('OPEN');
    });
    cy.get('#inspector-filter-in').click();
    cy.get('[data-cy="file-select"] [role="combobox"]').click();
    cy.contains('li', 'A take with a long name')
      .should(($row) => {
        const row = $row[0].getBoundingClientRect();
        const text = $row.find('.MuiListItemText-root')[0];
        const name = text.getBoundingClientRect();
        const button = $row
          .find('[data-cy="file-download"]')[0]
          .getBoundingClientRect();
        expect(name.right, 'the name ends before the icons').to.be.at.most(
          button.left,
        );
        expect(text.scrollWidth, 'the whole name shows').to.be.at.most(
          text.clientWidth,
        );
        expect(row.right).to.be.at.most(Cypress.config('viewportWidth'));
      })
      .find('[data-cy="file-download"]')
      .click();
    cy.wrap(downloads).should('have.length', 2);
    doWithTestController((tc) => {
      const { name } = tc.getNodeOutputValue('rec', 'Details');
      for (const download of downloads) {
        expect(download.name).to.equal(name);
        expect(download.blob.size).to.be.above(1000);
      }
      // downloading doesn't pick the file
      expect(tc.getNodeInputValue('player', 'Source')).to.equal('');
    });
    cy.screenshot('file-list', { capture: 'viewport' });
  });

  it('stops at Max duration and when its source goes off', () => {
    turnOn('Microphone', 'mic');
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 400, 0);
      tc.setNodeInputValue('rec', 'Max duration (s)', 1);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
    });
    startRecording();
    shouldHaveRecorded('audio');
    doWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Details').duration).to.be.within(
        0.9,
        1.6,
      );
      tc.setNodeInputValue('rec', 'Max duration (s)', 0);
    });

    startRecording();
    cy.wait(1000);
    doWithTestController(async (tc) => {
      tc.setNodeInputValue('mic', 'Active', false);
      await tc.executeNodeByID('mic');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Done')).to.equal(2);
      expect(tc.getNodeOutputValue('rec', 'Details').status).to.not.equal(
        'recording',
      );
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
        names.some((name) => /^Removed take .*\.(m4a|webm)$/.test(name)),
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
      await tc.connectNodesByID('rec', 'player', 'Resource ID', 'Source');
      await tc.connectNodesByID('rec', 'player', 'Done', 'Play');
    });
    startRecording();
    cy.wait(1500);
    stopRecording();
    shouldHaveRecorded('audio');
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('player', 'Details').duration).to.be.within(
        0.8,
        5,
      );
      expect(tc.getNodeOutputValue('player', 'Done')).to.equal(1);
      expect(tc.getNodeOutputValue('player', 'Details').status).to.equal(
        'idle',
      );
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
      expect(tc.getNodeOutputValue(playerId, 'Details').duration).to.be.closeTo(
        3,
        0.05,
      );
    });
    cy.contains(/0:00 \/ 0:03 · tone\.wav/).should('exist');
    cy.get('[data-cy="audio-player-toggle"]').click();
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue(playerId, 'Details').status).to.equal(
        'playing',
      );
    });
    doWithTestController((tc) => (tc.getNodeByID(playerId) as any).stop());
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue(playerId, 'Details').status).to.equal(
        'idle',
      );
      expect(tc.getNodeOutputValue(playerId, 'Position (s)')).to.equal(0);
      expect(tc.getNodeOutputValue(playerId, 'Done')).to.equal(0);
    });
  });

  it('is drawn once, also when a redraw comes before it is fully added', () => {
    doWithTestController(async (tc) => {
      const graph = tc.getGraph();
      const node = graph.createNode('audioplayer', { overrideId: 'player' });
      // what a redraw does on a slow machine, while the node is being added
      (node as any).createContainerComponent();
      await graph.addNode(node, 'NEW');
    });
    cy.get('[data-cy="audio-player-toggle"]').should('have.length', 1);
    doWithTestController((tc) => tc.removeNode('player'));
    cy.get('[data-cy="audio-player-toggle"]').should('not.exist');
  });

  it('refuses an address from another site that arrives while running', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('AudioPlayer', 'player', 400, 0);
      const player = tc.getNodeByID('player') as any;
      tc.setNodeInputValue('player', 'Source', 'https://example.com/a.mp3');
      expect(player.getRisks().map((risk) => risk.kind)).to.deep.equal([
        'external-audio',
      ]);
      tc.setNodeInputValue('player', 'Source', '');
      await tc.addNode('CustomFunction', 'code', 0, 0);
      tc.setNodeInputValue('code', 'Code', '() => "https://example.com/a.mp3"');
      await tc.executeNodeByID('code');
      await tc.connectNodesByID('code', 'player', 'OutData', 'Source');
      await tc.executeNodeByID('player');
      expect(player.view.state.error).to.contain('from another site');
      expect(player.audio.getAttribute('src')).to.equal(null);
    });
  });
});

describe('Media node sockets', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('show only the result, with status in a hidden Details', () => {
    doWithTestController(async (tc) => {
      const shown = {
        Webcam: ['Texture', 'Image'],
        Microphone: ['Level'],
        Recorder: ['Resource ID'],
        AudioSamples: ['Samples'],
        AudioPlayer: [],
      };
      for (const [type, expected] of Object.entries(shown)) {
        const node = await tc.addNode(type, type, 0, 0);
        const outputs = node.outputSocketArray.filter(
          (socket) => socket.name !== 'ReactUI',
        );
        expect(
          outputs.filter((socket) => socket.visible).map(({ name }) => name),
          type,
        ).to.deep.equal(expected);
        const details = tc.getNodeOutputValue(type, 'Details');
        expect(details, type).to.include.keys('status', 'message');
        expect(outputs.map(({ name }) => name)).to.not.include('Status');
        // every visible socket sits beside the node, not below it
        const bottom = Math.max(
          ...node
            .getAllSockets()
            .filter((socket) => socket.visible)
            .map((socket) => socket.y + 24),
        );
        expect(node.nodeHeight, `${type} height`).to.be.at.least(bottom);
      }
      expect(
        tc
          .getNodeByID('Recorder')
          .getOutputSocketByName('Resource ID')
          .dataType.getName(),
      ).to.equal('File');
    });
  });

  it('gives a smooth position while a sound plays', () => {
    turnOn('Microphone', 'mic');
    doWithTestController(async (tc) => {
      await tc.addNode('Recorder', 'rec', 400, 0);
      await tc.addNode('AudioPlayer', 'player', 400, 300);
      await tc.addNode('Add', 'follow', 800, 0);
      await tc.connectNodesByID('mic', 'rec', 'Stream', 'Audio stream');
      await tc.connectNodesByID('rec', 'player', 'Resource ID', 'Source');
      await tc.connectNodesByID('player', 'follow', 'Position (s)');
    });
    startRecording();
    cy.wait(2500);
    stopRecording();
    shouldHaveRecorded('audio');
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('player', 'Details').duration).to.be.above(
        1.5,
      );
    });
    let before = 0;
    cy.window().then((win) => cy.spy(win, 'setInterval').as('setInterval'));
    doWithTestController(async (tc) => {
      tc.setNodeInputValue('player', 'Loop', true);
      await tc.executeNodeByID('player');
      before = (tc.getNodeByID('follow') as any).debug_timesExecuted;
      await (tc.getNodeByID('player') as any).play();
    });
    // the pace is read from the timer: how many updates arrive in a second
    // depends on how busy the machine is, as a slow chain drops some
    cy.get('@setInterval').should((spy: any) => {
      const paces = spy.getCalls().map((call) => call.args[1]);
      expect(
        paces.some((ms) => ms > 30 && ms < 35),
        'about 30 times a second',
      ).to.equal(true);
    });
    shouldWithTestController((tc) => {
      const runs =
        (tc.getNodeByID('follow') as any).debug_timesExecuted - before;
      expect(runs, 'updates reach the connected node').to.be.above(12);
      expect(tc.getNodeOutputValue('player', 'Position (s)')).to.be.above(0);
    });
  });
});
