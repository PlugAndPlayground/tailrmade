import {
  doWithTestController,
  openNewGraph,
  shouldWithTestController,
} from '../helpers';

// The libraries come from esm.run on first use, so the first wait is longer.
const DOWNLOAD_TIMEOUT = 60000;

const details = (tc: any, id: string) => tc.getNodeOutputValue(id, 'Details');

const loadImage = (win: any, src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new win.Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });

describe('QR code generator', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('makes a PNG and an SVG of the size asked for', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('QRCodeGenerator', 'qr', 0, 0);
      tc.setNodeInputValue('qr', 'Text', 'https://example.com');
      tc.setNodeInputValue('qr', 'Size (px)', 300);
      await tc.executeNodeByID('qr');
      expect(details(tc, 'qr')).to.include({ status: 'ready', size: 300 });
      expect(tc.getNodeOutputValue('qr', 'SVG')).to.match(/^<svg/);
      // made here, so an Image node wired to it loads nothing from the web
      await tc.addNode('Image', 'photo', 400, 0);
      await tc.connectNodesByID('qr', 'photo', 'Image', 'Image');
      expect(tc.getNodeByID('photo').getRisks()).to.have.length(0);
    });
    cy.window().then((win) =>
      doWithTestController(async (tc) => {
        const image = await loadImage(
          win,
          tc.getNodeOutputValue('qr', 'Image'),
        );
        expect(image.naturalWidth).to.equal(300);
      }),
    );
    cy.get('[data-cy="qr-code-image"]').should('exist');
  });

  it('says why there is no code', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('QRCodeGenerator', 'qr', 0, 0);
      tc.setNodeInputValue('qr', 'Text', '');
      await tc.executeNodeByID('qr');
      expect(details(tc, 'qr').status).to.equal('empty');
      expect(tc.getNodeOutputValue('qr', 'Image')).to.equal('');
      expect(tc.doesNodeHaveError('qr')).to.equal(false);

      tc.setNodeInputValue('qr', 'Text', 'x'.repeat(5000));
      await tc.executeNodeByID('qr');
      expect(details(tc, 'qr').message).to.contain('too long');
      expect(tc.doesNodeHaveError('qr')).to.equal(true);
    });
    cy.get('[data-cy="qr-code-message"]').should('contain', 'too long');
  });
});

describe('QR code and barcode reader', () => {
  beforeEach(() => {
    openNewGraph();
  });

  it('reads back what the generator made, and keeps it', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('QRCodeGenerator', 'qr', 0, 0);
      await tc.addNode('QRCodeReader', 'reader', 400, 0);
      await tc.connectNodesByID('qr', 'reader', 'Image', 'Image');
      tc.setNodeInputValue('qr', 'Text', 'Grüße 👋');
      await tc.executeNodeByID('qr');
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('reader', 'Text')).to.equal('Grüße 👋');
      expect(tc.getNodeOutputValue('reader', 'Found')).to.be.greaterThan(0);
      expect(details(tc, 'reader')).to.include({
        status: 'done',
        visible: true,
        format: 'QRCode',
      });
    }, DOWNLOAD_TIMEOUT);
    cy.get('[data-cy="code-reader-outline"]').should('exist');

    // running again on the same picture isn't a new code
    let found = 0;
    doWithTestController(async (tc) => {
      found = tc.getNodeOutputValue('reader', 'Found');
      await tc.executeNodeByID('reader');
    });
    cy.wait(300);
    doWithTestController(async (tc) => {
      expect(tc.getNodeOutputValue('reader', 'Found')).to.equal(found);
      // without a picture the text stays
      tc.setNodeInputValue('qr', 'Text', '');
      await tc.executeNodeByID('qr');
    });
    shouldWithTestController((tc) => {
      expect(details(tc, 'reader')).to.include({
        status: 'off',
        visible: false,
      });
      expect(tc.getNodeOutputValue('reader', 'Text')).to.equal('Grüße 👋');
    });
  });

  it('reads barcodes, unless only QR codes are wanted', () => {
    cy.fixture('codes/ean13.png', 'base64').then((base64) =>
      doWithTestController(async (tc) => {
        await tc.addNode('QRCodeReader', 'reader', 0, 0);
        tc.setNodeInputValue('reader', 'Codes', 'QR codes');
        tc.setNodeInputValue(
          'reader',
          'Image',
          `data:image/png;base64,${base64}`,
        );
        await tc.executeNodeByID('reader');
        expect(details(tc, 'reader')).to.include({
          status: 'done',
          visible: false,
        });
        tc.setNodeInputValue('reader', 'Codes', 'QR codes and barcodes');
        await tc.executeNodeByID('reader');
        expect(details(tc, 'reader').format).to.equal('EAN13');
        expect(tc.getNodeOutputValue('reader', 'Text')).to.equal(
          '4006381333931',
        );
      }),
    );
  });

  it('refuses a remote address that only arrives while running', () => {
    doWithTestController(async (tc) => {
      const url = 'https://example.com/code.png';
      await tc.addNode('QRCodeReader', 'reader', 400, 0);
      tc.setNodeInputValue('reader', 'Image', url);
      expect(
        tc
          .getNodeByID('reader')
          .getRisks()
          .map((risk) => risk.kind),
      ).to.deep.equal(['external-image']);

      await tc.addNode('CustomFunction', 'source', 0, 0);
      tc.setNodeInputValue('source', 'Code', `() => '${url}'`);
      await tc.connectNodesByID('source', 'reader', 'OutData', 'Image');
      await tc.executeNodeByID('source');
      await tc.executeNodeByID('reader');
      expect(details(tc, 'reader').message).to.contain('Image node');
    });
  });

  it('scans a live stream: once per code, text kept when it leaves', () => {
    let context: CanvasRenderingContext2D;
    let drawing: number;
    let stream: MediaStream;
    let picture: HTMLImageElement | undefined;
    const pictures: HTMLImageElement[] = [];

    cy.window().then((win: any) => {
      const canvas = win.document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      context = canvas.getContext('2d');
      drawing = win.setInterval(() => {
        context.fillStyle = '#888';
        context.fillRect(0, 0, 640, 480);
        if (picture) context.drawImage(picture, 200, 100);
      }, 50);
      stream = canvas.captureStream(20);
      return doWithTestController(async (tc) => {
        await tc.addNode('QRCodeGenerator', 'qr', 0, 400);
        tc.setNodeInputValue('qr', 'Size (px)', 256);
        for (const text of ['one', 'two']) {
          tc.setNodeInputValue('qr', 'Text', text);
          await tc.executeNodeByID('qr');
          pictures.push(
            await loadImage(win, tc.getNodeOutputValue('qr', 'Image')),
          );
        }
        await tc.addNode('QRCodeReader', 'reader', 0, 0);
        // the node downstream has the text by the time Found counts
        await tc.addNode('Add', 'after', 400, 0);
        await tc.connectNodesByID('reader', 'after', 'Text');
        tc.setNodeInputValue('reader', 'Stream', stream);
        await tc.executeNodeByID('reader');
      });
    });
    shouldWithTestController((tc) => {
      expect(details(tc, 'reader')).to.include({
        status: 'scanning',
        visible: false,
        width: 640,
      });
    }, DOWNLOAD_TIMEOUT);

    cy.then(() => {
      picture = pictures[0];
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('reader', 'Text')).to.equal('one');
      expect(tc.getNodeOutputValue('reader', 'Found')).to.equal(1);
      const [topLeft] = details(tc, 'reader').corners;
      expect(topLeft.x).to.be.within(200, 260);
      expect(topLeft.y).to.be.within(100, 160);
    });
    cy.wait(1500);
    doWithTestController((tc) => {
      expect(tc.getNodeOutputValue('reader', 'Found')).to.equal(1);
      picture = pictures[1];
    });
    shouldWithTestController((tc) => {
      expect(tc.getNodeOutputValue('reader', 'Text')).to.equal('two');
      expect(tc.getNodeOutputValue('reader', 'Found')).to.equal(2);
    });
    cy.then(() => {
      picture = undefined;
    });
    shouldWithTestController((tc) => {
      expect(details(tc, 'reader').visible).to.equal(false);
      expect(tc.getNodeOutputValue('reader', 'Text')).to.equal('two');
    });

    // the source ends by itself
    cy.window().then((win) => {
      win.clearInterval(drawing);
      stream.getTracks().forEach((track) => track.stop());
    });
    shouldWithTestController((tc) => {
      expect(details(tc, 'reader').status).to.equal('off');
    });
    cy.get('[data-cy="code-reader-hidden-video"]').should('not.exist');
  });

  it('scans the Webcam node and lets go of it when removed', () => {
    doWithTestController(async (tc) => {
      await tc.addNode('Webcam', 'cam', 0, 0);
      await tc.addNode('QRCodeReader', 'reader', 400, 0);
      await tc.connectNodesByID('cam', 'reader', 'Stream', 'Stream');
      // on an app page the inputs are handed on, which a stream has to survive
      await tc.addNode('UISurfaceNode', 'page', 800, 0);
      await tc.callAITool('set_surface_layout', {
        node_id: 'page',
        layout: { direction: 'column', children: [{ widget: 'reader' }] },
      });
      tc.setNodeInputValue('cam', 'Active', true);
      await tc.executeNodeByID('cam');
    });
    shouldWithTestController((tc) => {
      expect(details(tc, 'reader').status).to.equal('scanning');
      expect(details(tc, 'reader').width).to.be.greaterThan(0);
      expect(tc.doesNodeHaveError('reader')).to.equal(false);
    }, DOWNLOAD_TIMEOUT);
    doWithTestController((tc) => tc.removeNode('reader'));
    cy.get('[data-cy="code-reader-hidden-video"]').should('not.exist');
    doWithTestController((tc) => {
      // the stream belongs to Webcam, which keeps running
      expect(details(tc, 'cam').status).to.equal('on');
    });
  });
});
