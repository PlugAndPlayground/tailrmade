import {
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

// 4 seconds at 25 fps. Each frame shows its own number, as 8 black or white
// blocks, so a test can read which frame it got.
const FRAME_COUNT = 100;
const FRAME_RATE = 25;

/** Stores a fixture in the app's own storage, like a dropped file. */
const storeVideo = (fileName: string) =>
  cy.fixture(`video/${fileName}`, null).then((contents) =>
    cy.window().then(async (win) => {
      const blob = new (win as any).Blob([new Uint8Array(contents)]);
      await new Promise<void>((resolve, reject) => {
        const open = win.indexedDB.open('GraphDatabase');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const transaction = open.result.transaction(
            'localResources',
            'readwrite',
          );
          transaction.objectStore('localResources').put({
            id: `${fileName}-${blob.size}`,
            size: blob.size,
            date: new Date(),
            data: blob,
            name: fileName,
          });
          transaction.oncomplete = () => {
            open.result.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      });
      return `${fileName}-${blob.size}`;
    }),
  );

const readFrameNumber = async (dataUrl: string): Promise<number> => {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  let number = 0;
  for (let block = 0; block < 8; block += 1) {
    const x = Math.floor(((block + 0.5) * image.width) / 8);
    const [red] = context.getImageData(x, image.height / 2, 1, 1).data;
    number = number * 2 + (red > 127 ? 1 : 0);
  }
  return number;
};

const addFrames = (resourceId: string, inputs: Record<string, unknown>) =>
  doWithTestController(async (tc) => {
    await tc.addNode('VideoFrames', 'frames', 0, 0);
    tc.setNodeInputValue('frames', 'Resource ID', resourceId);
    Object.entries(inputs).forEach(([name, value]) =>
      tc.setNodeInputValue('frames', name, value),
    );
    await tc.executeNodeByID('frames');
  });

const extract = () =>
  doWithTestController((tc) => {
    void (tc.getNodeByID('frames') as any).extract();
  });

const shouldBeReady = (frames: number, method = 'decode') =>
  shouldWithTestController((tc) => {
    const details = tc.getNodeOutputValue('frames', 'Details');
    expect(details.message ?? '').to.not.match(/could not|can't decode this/);
    expect(details.status).to.equal('ready');
    expect(details.method).to.equal(method);
    expect(tc.getNodeOutputValue('frames', 'Images')).to.have.length(frames);
    expect(tc.getNodeOutputValue('frames', 'Progress')).to.equal(1);
    expect(tc.getNodeOutputValue('frames', 'Done')).to.equal(1);
  });

const shouldShow = (expected: number[], tolerance = 0) =>
  doWithTestController(async (tc) => {
    const images = tc.getNodeOutputValue('frames', 'Images');
    const numbers = await Promise.all(images.map(readFrameNumber));
    expect(numbers).to.have.length(expected.length);
    numbers.forEach((number, index) =>
      expect(number, `frame ${index}`).to.be.closeTo(
        expected[index],
        tolerance,
      ),
    );
  });

describe('Video frames node', () => {
  beforeEach(() => {
    openNewGraph();
  });

  const files = [
    { file: 'numbered-h264.mp4', codec: 'H.264' },
    { file: 'numbered-vp9.webm', codec: 'VP9' },
    { file: 'numbered-h264.mkv', codec: 'H.264' },
    {
      file: 'numbered-hevc.mov',
      codec: 'H.265 (HEVC)',
      codecs: 'hvc1.1.6.L60.90',
    },
  ];
  files.forEach(({ file, codec, codecs }) => {
    it(`takes the exact frames from ${file}, or names its codec`, () => {
      storeVideo(file).then((id) =>
        // not in order, and in between two frames
        addFrames(id, {
          Mode: 'At times',
          'Times (s)': [0, 1.01, 3.09, 2.5, 99],
          'Capture size': 'Full',
        }),
      );
      extract();
      cy.window().then(async (win) => {
        const supported =
          !codecs ||
          (await (win as any).VideoDecoder.isConfigSupported({ codec: codecs }))
            .supported;
        cy.log(`${codec} ${supported ? 'can' : "can't"} be decoded here`);
        if (supported) {
          shouldBeReady(5);
          shouldShow([0, 25, 77, 62, FRAME_COUNT - 1]);
          doWithTestController((tc) => {
            const details = tc.getNodeOutputValue('frames', 'Details');
            expect(details.codec).to.equal(codec);
            expect(details.duration).to.be.closeTo(4, 0.05);
            expect([details.width, details.height]).to.deep.equal([320, 180]);
            expect(details.times[1]).to.equal(1);
          });
        } else {
          shouldWithTestController((tc) => {
            const details = tc.getNodeOutputValue('frames', 'Details');
            expect(details.status).to.equal('unsupported');
            expect(details.message).to.contain(codec);
          });
        }
      });
    });
  });

  it('takes a count, a step and every frame in a range', () => {
    storeVideo('numbered-h264.mp4').then((id) =>
      addFrames(id, { Mode: 'Count', Count: 5, 'Capture size': 'Quarter' }),
    );
    // the button, without selecting the node first
    cy.get('[data-cy="video-frames-toggle"]').click();
    shouldBeReady(5);
    shouldShow([0, 25, 50, 75, 99]);
    doWithTestController(async (tc) => {
      const details = tc.getNodeOutputValue('frames', 'Details');
      expect([details.captureWidth, details.captureHeight]).to.deep.equal([
        80, 45,
      ]);
      tc.setNodeInputValue('frames', 'Mode', 'Every N s');
      tc.setNodeInputValue('frames', 'Every (s)', 0.5);
      tc.setNodeInputValue('frames', 'Start (s)', 1);
      tc.setNodeInputValue('frames', 'End (s)', 3);
      await (tc.getNodeByID('frames') as any).extract();
    });
    shouldShow([25, 37, 50, 62]);
    doWithTestController(async (tc) => {
      tc.setNodeInputValue('frames', 'Mode', 'Every frame');
      tc.setNodeInputValue('frames', 'End (s)', 1.2);
      await (tc.getNodeByID('frames') as any).extract();
    });
    shouldShow([25, 26, 27, 28, 29]);
    doWithTestController(async (tc) => {
      tc.setNodeInputValue('frames', 'Max frames', 2);
      await (tc.getNodeByID('frames') as any).extract();
      const details = tc.getNodeOutputValue('frames', 'Details');
      expect(details.status).to.equal('ready');
      expect(details.message).to.contain('Max frames');
    });
    shouldShow([25, 26]);
  });

  it('keeps the page responsive while it takes 200 frames', () => {
    storeVideo('numbered-h264.mp4').then((id) =>
      addFrames(id, { Count: 200, 'Capture size': 'Full' }),
    );
    doWithTestController(async (tc) => {
      let longest = 0;
      const start = performance.now();
      let last = start;
      let watching = true;
      const watch = () => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
        if (watching) window.setTimeout(watch, 5);
      };
      watch();
      await (tc.getNodeByID('frames') as any).extract();
      watching = false;
      cy.log(`longest pause: ${Math.round(longest)} ms`);
      // a slow machine pauses longer, but never for most of the work
      const total = performance.now() - start;
      expect(longest, 'longest pause in ms').to.be.lessThan(
        Math.max(500, total / 3),
      );
    });
    shouldBeReady(200);
  });

  it('cancels, starts over, and lets go when removed or given another file', () => {
    storeVideo('numbered-h264.mp4').then((id) =>
      addFrames(id, { Count: 2000, 'Capture size': 'Full' }),
    );
    extract();
    shouldWithTestController((tc) => {
      expect(
        tc.getNodeOutputValue('frames', 'Images').length,
        'frames come in while it runs',
      ).to.be.within(1, 1999);
    });
    doWithTestController((tc) => (tc.getNodeByID('frames') as any).cancel());
    doWithTestController(async (tc) => {
      const node = tc.getNodeByID('frames') as any;
      const kept = tc.getNodeOutputValue('frames', 'Images').length;
      expect(tc.getNodeOutputValue('frames', 'Details').status).to.equal(
        'idle',
      );
      expect(kept).to.be.within(1, 1999);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(node.view.state.frames).to.equal(kept);

      // a second Extract replaces the first
      const first = node.extract();
      tc.setNodeInputValue('frames', 'Count', 3);
      const second = node.extract();
      await Promise.all([first, second]);
      expect(tc.getNodeOutputValue('frames', 'Images')).to.have.length(3);
      expect(tc.getNodeOutputValue('frames', 'Done')).to.equal(1);

      tc.setNodeInputValue('frames', 'Count', 2000);
      const running = node.extract();
      await new Promise((resolve) => setTimeout(resolve, 100));
      tc.setNodeInputValue('frames', 'Resource ID', 'gone.mp4-1');
      await tc.executeNodeByID('frames');
      await running;
      expect(tc.getNodeOutputValue('frames', 'Images')).to.have.length(0);
      await node.extract();
      expect(tc.getNodeOutputValue('frames', 'Details').message).to.contain(
        "gone.mp4 isn't stored",
      );
      tc.removeNode('frames');
    });
  });

  it('seeks a player where the browser has no decoder', () => {
    let decoder: unknown;
    cy.window().then((win) => {
      decoder = (win as any).VideoDecoder;
      delete (win as any).VideoDecoder;
    });
    storeVideo('numbered-h264.mp4').then((id) =>
      addFrames(id, { Count: 5, 'Capture size': 'Full' }),
    );
    extract();
    shouldBeReady(5, 'seek');
    shouldShow([0, 25, 50, 75, 99], 1);
    doWithTestController((tc) => {
      expect(tc.getNodeOutputValue('frames', 'Details').message).to.contain(
        'seeking',
      );
    });
    cy.window().then((win) => {
      (win as any).VideoDecoder = decoder;
    });
  });
});

describe('Video player node', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('plays a file into Graphics and Texture, and captures a frame', () => {
    storeVideo('numbered-h264.mp4').then((id) =>
      doWithTestController(async (tc) => {
        await tc.addNode('Video', 'video', 0, 0);
        await tc.addNode('Shader', 'shader', 500, 0);
        await tc.connectNodesByID('video', 'shader', 'Texture', 'Images');
        tc.setNodeInputValue('video', 'Source', id);
        tc.setNodeInputValue('video', 'Capture size', 'Full');
        await tc.executeNodeByID('video');
      }),
    );
    shouldWithTestController((tc) => {
      const details = tc.getNodeOutputValue('video', 'Details');
      expect(details.status).to.equal('playing');
      expect(details.name).to.equal('numbered-h264.mp4');
      expect(details.duration).to.be.closeTo(4, 0.05);
      expect([details.width, details.captureWidth]).to.deep.equal([320, 320]);
      expect((tc.getNodeByID('video') as any).framesPushed).to.be.greaterThan(
        5,
      );
      expect(tc.doesNodeHaveError('shader')).to.equal(false);
    });
    // paused at a position, the picture is that frame
    doWithTestController(async (tc) => {
      tc.setNodeInputValue('video', 'Play/Pause', false);
      tc.setNodeInputValue('video', 'Position (s)', 2.02);
      await tc.executeNodeByID('video');
    });
    shouldWithTestController((tc) => {
      const { video } = tc.getNodeByID('video') as any;
      expect(tc.getNodeOutputValue('video', 'Details').status).to.equal(
        'paused',
      );
      expect(video.seeking).to.equal(false);
      expect(video.currentTime).to.be.closeTo(2.02, 0.01);
    });
    cy.wait(300);
    doWithTestController(async (tc) => {
      await (tc.getNodeByID('video') as any).captureImage();
      const image = tc.getNodeOutputValue('video', 'Image');
      expect(image).to.match(/^data:image\/jpeg/);
      expect(await readFrameNumber(image)).to.equal(
        Math.floor(2.02 * FRAME_RATE),
      );
    });
  });

  it('waits quietly when no file has been picked yet', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Video', 'video', 0, 0);
      await tc.addNode('VideoFrames', 'frames', 0, 300);
      for (const [id, name] of [
        ['video', 'Source'],
        ['frames', 'Resource ID'],
      ]) {
        // what the first of an empty list of files comes in as
        tc.setNodeInputValue(id, name, '0');
        await tc.executeNodeByID(id);
        expect(tc.getNodeOutputValue(id, 'Details').status).to.equal('idle');
        expect(tc.getNodeOutputValue(id, 'Details').name).to.equal(null);
        expect(tc.doesNodeHaveError(id)).to.equal(false);
      }
    });
  });

  it('counts Done at the end, and has one player however often it is drawn', () => {
    storeVideo('numbered-vp9.webm').then((id) =>
      doWithTestController(async (tc) => {
        await tc.addNode('Video', 'video', 0, 0);
        tc.setNodeInputValue('video', 'Loop', false);
        tc.setNodeInputValue('video', 'Speed', 4);
        tc.setNodeInputValue('video', 'Source', id);
        await tc.executeNodeByID('video');
      }),
    );
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('video', 'Done')).to.equal(1);
      expect(tc.getNodeOutputValue('video', 'Details').status).to.equal('idle');
    });
    doWithTestController((tc) => {
      const node = tc.getNodeByID('video') as any;
      const { video } = node;
      const canvasBody = video.parentElement;
      expect(canvasBody).to.not.equal(document.body);
      const page = video.ownerDocument.createElement('div');
      Object.assign(page.style, {
        position: 'fixed',
        inset: '0 auto auto 0',
        width: '200px',
        zIndex: '9999',
      });
      video.ownerDocument.body.appendChild(page);
      // an app page gets the player, the canvas a copy, and back again
      const hide = node.showIn(page, true, false);
      expect(video.parentElement).to.equal(page);
      expect(canvasBody.querySelector('[data-cy="video-copy"]')).to.exist;
      hide();
      page.remove();
      expect(video.parentElement).to.equal(canvasBody);
      expect(canvasBody.querySelector('[data-cy="video-copy"]')).to.equal(null);
    });
    cy.get('[data-cy="video-player"]').should('have.length', 1);
    doWithTestController((tc) => tc.removeNode('video'));
    cy.get('[data-cy="video-player"]').should('not.exist');
  });

  it('plays a live camera, and never saves the stream', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('Video', 'video', 400, 0);
      await tc.connectNodesByID('cam', 'video', 'Stream', 'Source');
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      const details = tc.getNodeOutputValue('video', 'Details');
      expect(details.status).to.equal('playing');
      expect(details.width).to.be.greaterThan(0);
    });
    doWithTestController(async (tc) => {
      const saved = tc.getNodeByID('video').serialize();
      expect(
        saved.socketArray.find(({ name }) => name === 'Source')!.data ?? '',
      ).to.equal('');
      tc.setNodeInputValue('cam', 'Active', false);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('video', 'Details').status).to.equal('idle');
    });
  });

  it('plays a live camera on an app page', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('UISurfaceNode', 'page', 0, 400);
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('Video', 'video', 400, 0);
      await tc.connectNodesByID('cam', 'video', 'Stream', 'Source');
      const result = await tc.callAITool('set_surface_layout', {
        node_id: 'page',
        layout: { direction: 'column', children: [{ widget: 'video' }] },
      });
      expect(result.is_error, String(result.content)).to.not.equal(true);
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
      tc.toggleDashboard('OPEN');
    });
    cy.get('[data-cy="dashboard"] [data-cy="video-player"]').should(($video) =>
      expect(($video[0] as HTMLVideoElement).videoWidth).to.be.greaterThan(0),
    );
    shouldWithTestController((tc) => {
      expect(tc.doesNodeHaveError('video')).to.equal(false);
      expect(tc.getNodeOutputValue('video', 'Details').status).to.equal(
        'playing',
      );
    });
  });

  it('plays a new recording and takes frames from it', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('Recorder', 'rec', 400, 0);
      await tc.addNode('Video', 'video', 0, 400);
      await tc.addNode('VideoFrames', 'frames', 400, 400);
      await tc.connectNodesByID('cam', 'rec', 'Stream', 'Video stream');
      await tc.connectNodesByID('rec', 'video', 'Resource ID', 'Source');
      await tc.connectNodesByID('rec', 'frames', 'Resource ID', 'Resource ID');
      tc.setNodeInputValue('frames', 'Mode', 'Count');
      tc.setNodeInputValue('frames', 'Count', 5);
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('on');
    });
    doWithTestController((tc) =>
      (tc.getNodeByID('rec') as any).startRecording(),
    );
    cy.wait(2000);
    doWithTestController((tc) =>
      (tc.getNodeByID('rec') as any).stopRecording(),
    );
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('rec', 'Done')).to.equal(1);
      const details = tc.getNodeOutputValue('video', 'Details');
      expect(details.duration).to.be.within(1, 5);
      expect(details.width).to.be.greaterThan(0);
    });
    extract();
    shouldBeReady(5);
  });

  it('keeps an app from before wired under the new names', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Video', 'video', 0, 0);
      await tc.addNode('WidgetButton', 'button', -400, 0);
      await tc.addNode('Constant', 'file', -400, 300);
      await tc.connectNodesByID('button', 'video', 'Out', 'Capture');
      await tc.connectNodesByID('file', 'video', 'Out', 'Source');
      const saved = JSON.parse(JSON.stringify(tc.getGraph().serialize()));
      const oldNames: Record<string, string> = {
        Source: 'Local resource ID',
        'Capture size': 'Capture Size',
        Capture: 'Get current frame',
        Image: 'Frame',
      };
      const video = saved.nodes.find((node: any) => node.id === 'video');
      delete video.version;
      video.socketArray.forEach((socket: any) => {
        if (socket.name === 'Capture') socket.socketType = 'in';
        if (socket.name === 'Capture size') socket.data = 'Quarter';
        socket.name = oldNames[socket.name] ?? socket.name;
      });
      video.socketArray.push({
        ...video.socketArray.find((socket: any) => socket.name === 'Loop'),
        name: 'Get frames',
      });
      saved.links.forEach((link: any) => {
        link.targetSocketName =
          oldNames[link.targetSocketName] ?? link.targetSocketName;
      });
      await tc.loadStringifiedGraph(JSON.stringify(saved));

      const node = tc.getNodeByID('video');
      const names = node.getAllSockets().map(({ name }) => name);
      expect(names).to.include.members(Object.keys(oldNames));
      expect(names).to.not.include.members(Object.values(oldNames));
      expect(names).to.not.include('Get frames');
      expect(tc.getNodeInputValue('video', 'Capture size')).to.equal('Quarter');
      expect(tc.getInputLinkSourceNodeID('video', 'Source')).to.equal('file');
      expect(
        node.nodeTriggerSocketArray
          .find(({ name }) => name === 'Capture')!
          .links[0].getSource()
          .getNode().id,
      ).to.equal('button');
    });
  });
});
