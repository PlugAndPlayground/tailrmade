import {
  doWithTestController,
  openNewGraph,
  serializedNode,
  serializedSocket,
  shouldWithTestController,
} from '../helpers';

// Chrome runs with --use-fake-device-for-media-stream and
// --use-fake-ui-for-media-stream (see cypress.config.ts): a synthetic camera
// picture and a microphone that beeps, granted without a prompt.

const managedTextureCount = (tc: any): number =>
  tc.getGraph().app.renderer.texture.managedTextures.length;

const liveTracks = (tc: any, nodeId: string): MediaStreamTrack[] =>
  tc.getNodeByID(nodeId).media.stream?.getTracks() ?? [];

describe('Webcam node', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('stays off until Active is switched on', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.executeNodeByID('cam');
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('off');
      expect((tc.getNodeByID('cam') as any).media.stream).to.equal(undefined);
    });
    cy.contains('Camera off').should('exist');
  });

  it('turns on with one click on the node, undoably, unless Active is wired', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.executeNodeByID('cam');
    });
    // no selecting or double-clicking first: the button takes a single click
    cy.get('[data-cy="media-turn-on"]').should('contain', 'Turn on camera');
    cy.get('[data-cy="media-turn-on"]').click();
    shouldWithTestController((tc) => {
      expect(tc.getNodeInputValue('cam', 'Active')).to.equal(true);
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('on');
    });
    cy.get('[data-cy="media-turn-on"]').should('not.exist');

    // undo switches it off again
    doWithTestController((tc) => tc.undo());
    shouldWithTestController((tc) => {
      expect(tc.getNodeInputValue('cam', 'Active')).to.equal(false);
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('off');
    });

    // wired Active, such as an app's switch, hides the button
    doWithTestController(async (tc) => {
      await tc.addNode('Constant', 'flag', -400, 0);
      await tc.connectNodesByID('flag', 'cam', 'Out', 'Active');
      await tc.executeNodeByID('cam');
    });
    cy.get('[data-cy="media-turn-on"]').should('not.exist');
  });

  it('follows the widget rules on the canvas', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('Constant', 'other', 500, 0);
      tc.selectNodesById(['cam', 'other']);
    });
    // in a multi-selection a press drags the nodes instead
    cy.get('[data-cy="media-turn-on"]').should(
      'have.css',
      'pointer-events',
      'none',
    );
    doWithTestController((tc) => {
      tc.selectNodesById(['cam']);
    });
    cy.get('[data-cy="media-turn-on"]').should(
      'have.css',
      'pointer-events',
      'auto',
    );
    // and there is no edit mode to enter
    doWithTestController((tc) => {
      const cam = tc.getNodeByID('cam') as any;
      expect(cam.onEnterKeyPressed()).to.equal(false);
      expect(cam.isInteractionEnabled()).to.equal(false);
    });
  });

  it('turns on from its body on an app page', () => {
    let camId = '';
    doWithTestController(async (tc) => {
      // added first, so it's the page that shows
      const page = await tc.addNode('UISurfaceNode', undefined, 0, 0);
      camId = (await tc.addNode('Webcam', undefined, 400, 0)).id;
      const result = await tc.callAITool('set_surface_layout', {
        node_id: page.id,
        layout: { direction: 'column', children: [{ widget: camId }] },
      });
      expect(result.is_error, String(result.content)).to.not.equal(true);
      tc.toggleDashboard('OPEN');
    });
    cy.get('[data-cy="dashboard"] [data-cy="media-turn-on"]')
      .should('contain', 'Turn on camera')
      .click();
    shouldWithTestController((tc) => {
      expect(tc.getNodeInputValue(camId, 'Active')).to.equal(true);
      expect(tc.getNodeOutputValue(camId, 'Details').status).to.equal('on');
    });
  });

  it('runs the camera, takes a picture and stops when removed', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('on');
      const details = tc.getNodeOutputValue('cam', 'Details');
      expect(details.width).to.be.greaterThan(0);
      expect(details.height).to.be.greaterThan(0);
      expect(details.mirrored).to.equal(true);
      expect(details.name).to.be.a('string');
    });
    cy.get('[data-cy="media-in-use"]').should('exist');

    doWithTestController(async (tc) => {
      await (tc.getNodeByID('cam') as any).captureImage();
      expect(tc.getNodeOutputValue('cam', 'Image')).to.match(
        /^data:image\/jpeg;base64,/,
      );
    });

    // a picture from the camera never comes from the web
    doWithTestController(async (tc) => {
      await tc.addNode('Image', 'photo', 400, 0);
      await tc.connectNodesByID('cam', 'photo', 'Image', 'Image');
      expect(tc.getNodeByID('photo').getRisks()).to.have.length(0);
    });

    let tracks: MediaStreamTrack[] = [];
    doWithTestController(async (tc) => {
      tracks = liveTracks(tc, 'cam');
      expect(tracks.length).to.be.greaterThan(0);
      await tc.removeNode('cam');
    });
    cy.then(() => {
      expect(tracks.every((track) => track.readyState === 'ended')).to.equal(
        true,
      );
    });
    cy.get('[data-cy="webcam-hidden-video"]').should('not.exist');
  });

  it('keeps secondary outputs hidden until asked for', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('Microphone', 'mic', 0, 400);
      // ReactUI comes with every node that has a React body
      const visible = (id: string) =>
        tc
          .getNodeByID(id)
          .outputSocketArray.filter(
            (socket) => socket.visible && socket.name !== 'ReactUI',
          )
          .map((socket) => socket.name);
      expect(visible('cam')).to.deep.equal(['Texture', 'Image']);
      expect(visible('mic')).to.deep.equal(['Level']);
    });
  });

  it('draws live into Combine objects, whose bounds survive a live texture', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('DRAW_Combine', 'combine', 400, 0);
      await tc.connectNodesByID('cam', 'combine', 'Graphics');
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('on');
    });
    cy.wait(1000);
    doWithTestController((tc) => {
      expect(tc.doesNodeHaveError('combine')).to.equal(false);
    });

    // Combine places the picture: padding moves it
    doWithTestController(async (tc) => {
      const graphApp = tc.getGraph().app;
      const Container = graphApp.stage.constructor;
      const cameraTexture = (tc.getNodeByID('cam') as any).graphicsTexture;
      const pictureAt = async () => {
        const container = new Container();
        await tc
          .getNodeOutputValue('combine', 'Graphics')
          .drawFunction(container, undefined, {});
        const find = (node: any): any =>
          node.texture === cameraTexture
            ? node
            : node.children?.map(find).find(Boolean);
        const picture = find(container);
        expect(picture, 'the camera picture is drawn').to.not.equal(undefined);
        const { x, y } = picture.getGlobalPosition();
        container.destroy({ children: true });
        return { x, y };
      };
      const before = await pictureAt();
      tc.setNodeInputValue('combine', 'Padding', 40);
      await tc.executeNodeByID('combine');
      const after = await pictureAt();
      expect(after.x - before.x).to.equal(40);
      expect(after.y - before.y).to.equal(40);
    });

    // an app page draws each Pixi widget with its own renderer, which can't
    // read pixels that only live on the canvas's GPU context
    doWithTestController(async (tc) => {
      const graphApp = tc.getGraph().app;
      const Application = graphApp.constructor;
      const Container = graphApp.stage.constructor;
      const pageApp = new Application();
      await pageApp.init({ width: 64, height: 64, backgroundAlpha: 0 });
      try {
        const container = new Container();
        await tc
          .getNodeOutputValue('cam', 'Graphics')
          .drawFunction(container, undefined, {});
        expect(container.children.length).to.equal(1);
        container.width = 64;
        container.height = 64;
        const { pixels } = pageApp.renderer.extract.pixels(container);
        let opaque = 0;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] > 0) opaque += 1;
        }
        expect(
          opaque,
          'the picture reaches a second renderer',
        ).to.be.greaterThan((64 * 64) / 2);
      } finally {
        pageApp.destroy(true);
      }
    });
  });

  it('is combined with Shift+C like the Draw nodes', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      tc.selectNodesById(['cam']);
    });
    cy.window().then((win) => {
      win.dispatchEvent(
        new win.KeyboardEvent('keydown', {
          code: 'KeyC',
          key: 'C',
          shiftKey: true,
        }),
      );
    });
    shouldWithTestController((tc) => {
      const combine = Object.values(tc.getGraph().nodes).find(
        (node: any) => node.type.toLowerCase() === 'draw_combine',
      ) as any;
      expect(combine, 'a Combine objects node was added').to.not.equal(
        undefined,
      );
      const graphics = tc.getNodeByID('cam').getOutputSocketByName('Graphics');
      expect(graphics.links.map((link) => link.target.getNode())).to.include(
        combine,
      );
      expect(graphics.visible).to.equal(true);
    });
  });

  it('switches off and back on without a second stream', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('on');
    });
    let first: MediaStreamTrack[] = [];
    doWithTestController(async (tc) => {
      first = liveTracks(tc, 'cam');
      tc.setNodeInputValue('cam', 'Active', false);
      await tc.executeNodeByID('cam');
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('off');
      expect(first.every((track) => track.readyState === 'ended')).to.equal(
        true,
      );
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('on');
    });
    cy.get('[data-cy="webcam-hidden-video"]').should('have.length', 1);
  });

  it('drives Draw shader live, one texture, no backlog', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('Shader', 'shader', 400, 0);
      await tc.connectNodesByID('cam', 'shader', 'Texture', 'Images');
      tc.setNodeInputValue('shader', 'Width', 320);
      tc.setNodeInputValue('shader', 'Height', 180);
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('on');
      expect((tc.getNodeByID('cam') as any).framesPushed).to.be.greaterThan(10);
    });

    let startFrames = 0;
    let startShaderRuns = 0;
    let startTextures = 0;
    let startTime = 0;
    doWithTestController((tc) => {
      startFrames = (tc.getNodeByID('cam') as any).framesPushed;
      startShaderRuns = (tc.getNodeByID('shader') as any).debug_timesExecuted;
      startTextures = managedTextureCount(tc);
      startTime = performance.now();
    });
    cy.wait(4000);
    doWithTestController((tc) => {
      const seconds = (performance.now() - startTime) / 1000;
      const cam = tc.getNodeByID('cam') as any;
      const frames = cam.framesPushed - startFrames;
      const shaderRuns =
        (tc.getNodeByID('shader') as any).debug_timesExecuted - startShaderRuns;
      const fps = frames / seconds;
      cy.log(
        `pushed ${fps.toFixed(1)} fps, shader ran ${(shaderRuns / seconds).toFixed(1)}/s, skipped ${cam.framesSkipped}, textures ${startTextures} → ${managedTextureCount(tc)}`,
      );
      // the fake camera delivers 30 fps; software GL in CI is slower
      expect(fps, 'frames pushed per second').to.be.greaterThan(5);
      expect(shaderRuns, 'shader runs once per pushed frame').to.be.within(
        frames - 2,
        frames + 2,
      );
      expect(
        managedTextureCount(tc),
        'no texture is created per frame',
      ).to.be.at.most(startTextures + 1);
    });

    // the shader keeps drawing while Mirror flips and the camera goes off:
    // the Texture it holds is never destroyed under it
    doWithTestController(async (tc) => {
      tc.setNodeInputValue('cam', 'Mirror', false);
      await tc.executeNodeByID('cam');
    });
    cy.wait(500);
    doWithTestController(async (tc) => {
      const texture = tc.getNodeOutputValue('cam', 'Texture').Image;
      tc.setNodeInputValue('cam', 'Mirror', true);
      await tc.executeNodeByID('cam');
      tc.setNodeInputValue('cam', 'Active', false);
      await tc.executeNodeByID('cam');
      expect(tc.getNodeOutputValue('cam', 'Texture').Image).to.equal(texture);
      expect(texture.destroyed).to.equal(false);
    });
    cy.wait(500);
    doWithTestController((tc) => {
      expect(tc.doesNodeHaveError('shader')).to.equal(false);
      tc.setNodeInputValue('cam', 'Active', true);
      return tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('cam', 'Details').status).to.equal('on');
    });

    // unplugged, the frames stop going out
    doWithTestController(async (tc) => {
      await tc.disconnectLink('shader', 'Images');
      startFrames = (tc.getNodeByID('cam') as any).framesPushed;
    });
    cy.wait(500);
    doWithTestController((tc) => {
      expect((tc.getNodeByID('cam') as any).framesPushed).to.equal(startFrames);
    });
  });
});

describe('Microphone node', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('turns the microphone on with one click on the node', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Microphone', 'mic', 0, 0);
      await tc.executeNodeByID('mic');
    });
    cy.get('[data-cy="media-turn-on"]').should('contain', 'Turn on microphone');
    cy.get('[data-cy="media-turn-on"]').click();
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('mic', 'Details').status).to.equal('on');
    });
  });

  it('measures the level of the fake tone and stops when switched off', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Microphone', 'mic', 0, 0);
      await tc.addNode('Add', 'sum', 400, 0);
      await tc.connectNodesByID('mic', 'sum', 'Level');
      tc.setNodeInputValue('mic', 'Active', true);
      await tc.executeNodeByID('mic');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('mic', 'Details').status).to.equal('on');
    });
    // the fake microphone beeps, so the level has to move at some point
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('mic', 'Level')).to.be.greaterThan(0.05);
    }, 10000);
    cy.get('[data-cy="microphone-meter"]').should('exist');
    doWithTestController((tc) => {
      const details = tc.getNodeOutputValue('mic', 'Details');
      expect(details.name).to.be.a('string');
      expect(details.message).to.equal(null);
    });

    doWithTestController(async (tc) => {
      const tracks = liveTracks(tc, 'mic');
      tc.setNodeInputValue('mic', 'Active', false);
      await tc.executeNodeByID('mic');
      expect(tc.getNodeOutputValue('mic', 'Details').status).to.equal('off');
      expect(tracks.every((track) => track.readyState === 'ended')).to.equal(
        true,
      );
    });
  });
});

describe('Media nodes in the app review', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('lists the camera and microphone, without turning either on', () => {
    let loading: Promise<boolean>;
    doWithTestController((tc) => {
      const graph = tc.getGraph();
      const stored = graph.getSerializedStoredGraph();
      stored.name = 'Media review test';
      stored.graphData.nodes = [
        serializedNode('webcam', 'cam', [
          serializedSocket('Active', true, 'BooleanType'),
        ]),
        serializedNode(
          'microphone',
          'mic',
          [serializedSocket('Active', true, 'BooleanType')],
          { x: 400, y: 0 },
        ),
      ] as any;
      stored.graphData.links = [];
      loading = graph.configure(stored);
    });
    cy.then(() => loading).should('equal', true);
    cy.get('[data-cy="risk-details"][data-risk-kind="camera"]').should(
      'contain',
      'Use your camera',
    );
    cy.get('[data-cy="risk-details"][data-risk-kind="microphone"]').should(
      'contain',
      'Use your microphone',
    );
    // nothing runs before the review is accepted, so no prompt either
    doWithTestController((tc) => {
      expect((tc.getNodeByID('cam') as any).media.status).to.equal('off');
      expect((tc.getNodeByID('mic') as any).media.status).to.equal('off');
    });
  });
});
