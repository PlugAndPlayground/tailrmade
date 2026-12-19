import * as format from '../../../src/utils/appListingFormat';
import { BackendApiClient } from '../../../src/services/BackendApiClient';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const linkPreview = require('../../../scripts/linkPreview.js');

// what HtmlWebpackPlugin writes, attribute order and all
const INDEX_HTML = `<!doctype html><html lang="en"><head><meta charset="UTF-8" />
<title>Tailrmade - Your Visual App Builder</title>
<link rel="canonical" href="https://tailrmade.app/" />
<meta name="description" content="Create web apps visually">
<meta itemprop="name" content="Tailrmade - Your Visual App Builder">
<meta itemprop="description" content="Create web apps visually">
<meta itemprop="image" content="https://tailrmade.app/assets/site.jpg">
<meta property="og:url" content="https://tailrmade.app">
<meta property="og:type" content="website">
<meta property="og:title" content="Tailrmade - Your Visual App Builder">
<meta property="og:description" content="Create web apps visually">
<meta property="og:image" content="https://tailrmade.app/assets/site.jpg">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="Tailrmade - Your Visual App Builder">
<meta name="twitter:description" content="Create web apps visually">
<meta name="twitter:image" content="https://tailrmade.app/assets/site.jpg">
</head><body><div id="root"></div></body></html>`;

const ORIGIN = 'https://tailrmade.app';

const metaContents = (html: string, key: string): string[] =>
  [
    ...html.matchAll(
      new RegExp(
        `<meta (?:property|name|itemprop)="${key}" content="([^"]*)">`,
        'g',
      ),
    ),
  ].map((match) => match[1]);

describe('listing image crop', () => {
  const aspect = format.LISTING_IMAGE_WIDTH / format.LISTING_IMAGE_HEIGHT;

  it('keeps the top of a tall app', () => {
    const crop = format.computeListingImageCrop(1000, 3000);
    expect(crop.sx).toBe(0);
    expect(crop.sy).toBe(0);
    expect(crop.sw).toBe(1000);
    expect(crop.sw / crop.sh).toBeCloseTo(aspect);
  });

  it('centres a wide capture', () => {
    const crop = format.computeListingImageCrop(4000, 630);
    expect(crop.sh).toBe(630);
    expect(crop.sw).toBeCloseTo(1200);
    expect(crop.sx).toBeCloseTo((4000 - 1200) / 2);
  });

  it('takes an exact fit whole', () => {
    expect(format.computeListingImageCrop(2400, 1260)).toEqual({
      sx: 0,
      sy: 0,
      sw: 2400,
      sh: 1260,
    });
  });
});

describe('listing format', () => {
  it('tidies text into one line and drops empty fields', () => {
    expect(
      format.normalizeListingText({
        title: '  Letter\n frequency\t',
        description: '   ',
      }),
    ).toEqual({ title: 'Letter frequency' });
    expect(format.normalizeListingText({})).toEqual({});
  });

  it('refuses text that is too long or not text', () => {
    expect(
      format.normalizeListingText({
        title: 'x'.repeat(format.LISTING_TITLE_MAX_LENGTH + 1),
      }),
    ).toBeUndefined();
    expect(
      format.normalizeListingText({
        description: 'x'.repeat(format.LISTING_DESCRIPTION_MAX_LENGTH + 1),
      }),
    ).toBeUndefined();
    expect(format.normalizeListingText({ title: 3 })).toBeUndefined();
    expect(format.normalizeListingText('title')).toBeUndefined();
  });

  it('accepts only jpegs within the limit as pictures', () => {
    const jpeg = (size: number) =>
      new Blob([new Uint8Array(size)], { type: 'image/jpeg' });
    expect(format.isListingImage(jpeg(10))).toBe(true);
    expect(
      format.isListingImage(jpeg(format.LISTING_IMAGE_MAX_BYTES + 1)),
    ).toBe(false);
    expect(format.isListingImage(jpeg(0))).toBe(false);
    expect(format.isListingImage(new Blob(['x'], { type: 'image/png' }))).toBe(
      false,
    );
    expect(format.isListingImage('data:image/jpeg;base64,/9j/')).toBe(false);
  });

  it('follows the same rules as the server', () => {
    expect(linkPreview.LISTING_IMAGE_WIDTH).toBe(format.LISTING_IMAGE_WIDTH);
    expect(linkPreview.LISTING_IMAGE_HEIGHT).toBe(format.LISTING_IMAGE_HEIGHT);
    expect(linkPreview.LISTING_IMAGE_MAX_BYTES).toBe(
      format.LISTING_IMAGE_MAX_BYTES,
    );
    expect(linkPreview.LISTING_TITLE_MAX_LENGTH).toBe(
      format.LISTING_TITLE_MAX_LENGTH,
    );
    expect(linkPreview.LISTING_DESCRIPTION_MAX_LENGTH).toBe(
      format.LISTING_DESCRIPTION_MAX_LENGTH,
    );
    for (const value of [
      { title: ' a\u0000 b ', description: 'c\n\nd' },
      { title: '', description: undefined },
      { title: 'x'.repeat(71) },
      { description: 5 },
      null,
    ]) {
      expect(linkPreview.normalizeListingText(value)).toEqual(
        format.normalizeListingText(value),
      );
    }
  });
});

describe('listing endpoints', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  const respondWith = (response: Response) => {
    const fetchMock = jest.fn().mockResolvedValue(response);
    global.fetch = fetchMock;
    return fetchMock;
  };
  const client = () => new BackendApiClient({ origin: ORIGIN });
  const PATH = `${ORIGIN}/storage/graph/My%20place/My%20app%20%26%20co/listing`;
  const JPEG = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], {
    type: 'image/jpeg',
  });

  it('reads the listing beside the graph', async () => {
    const listing = {
      title: 'Letters',
      description: 'Counts them',
      imageUpdatedAt: '2026-12-06T10:00:00.000Z',
    };
    const fetchMock = respondWith(
      new Response(JSON.stringify({ success: true, data: listing })),
    );
    await expect(
      client().getGraphListing('My app & co', 'My place'),
    ).resolves.toEqual(listing);
    expect(fetchMock.mock.calls[0][0]).toBe(PATH);
  });

  it('reads an app not in the cloud as null', async () => {
    respondWith(new Response('', { status: 404 }));
    await expect(
      client().getGraphListing('My app & co', 'My place'),
    ).resolves.toBeNull();
    respondWith(new Response('', { status: 404 }));
    await expect(
      client().getGraphListingImage('My app & co', 'My place'),
    ).resolves.toBeNull();
  });

  it('replaces the whole text, empty for what is not set', async () => {
    const fetchMock = respondWith(new Response('{"success":true}'));
    await expect(
      client().setGraphListing('My app & co', 'My place', { title: 'Letters' }),
    ).resolves.toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe(PATH);
    expect(fetchMock.mock.calls[0][1].method).toBe('PUT');
    expect(fetchMock.mock.calls[0][1].headers['Content-Type']).toBe(
      'application/json',
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      title: 'Letters',
      description: '',
    });
  });

  it('uploads the picture as raw jpeg, and deletes it for null', async () => {
    let fetchMock = respondWith(new Response('{"success":true}'));
    await expect(
      client().setGraphListingImage('My app & co', 'My place', JPEG),
    ).resolves.toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe(`${PATH}/image`);
    expect(fetchMock.mock.calls[0][1].method).toBe('PUT');
    expect(fetchMock.mock.calls[0][1].headers['Content-Type']).toBe(
      'image/jpeg',
    );
    expect(fetchMock.mock.calls[0][1].body).toBe(JPEG);

    fetchMock = respondWith(new Response('{"success":true}'));
    await client().setGraphListingImage('My app & co', 'My place', null);
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
  });

  it('reads the picture as a jpeg blob', async () => {
    respondWith(
      new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
    const image = await client().getGraphListingImage('x', 'y');
    expect(image?.type).toBe('image/jpeg');
    expect(image?.size).toBe(3);
  });

  it('reports an app not in the cloud as nothing stored, not an error', async () => {
    respondWith(new Response('', { status: 404 }));
    await expect(client().setGraphListing('x', 'y', {})).resolves.toBe(false);
    respondWith(new Response('', { status: 404 }));
    await expect(client().setGraphListingImage('x', 'y', JPEG)).resolves.toBe(
      false,
    );
  });

  it('throws on other failures', async () => {
    respondWith(new Response('{"error":"too big"}', { status: 400 }));
    await expect(
      client().setGraphListingImage('x', 'y', JPEG),
    ).rejects.toThrow();
  });
});

describe('link preview server module', () => {
  const reference = {
    owner: 'uid 1',
    name: 'Weather & more',
    location: 'Default',
  };
  const shareUrl = `/?loadGraph=${[
    'uid 1',
    'Weather & more',
    'Default',
    'public',
  ]
    .map(encodeURIComponent)
    .join(';;')}`;
  const render = (listing: unknown) =>
    linkPreview.renderAppPage(
      INDEX_HTML,
      shareUrl,
      ORIGIN,
      async () => listing,
    );

  it('reads the public app a share link opens', () => {
    expect(linkPreview.parseAppReference(shareUrl)).toEqual(reference);
    expect(
      linkPreview.parseAppReference(shareUrl.replace(/public$/, 'private')),
    ).toBeUndefined();
    expect(linkPreview.parseAppReference('/?new')).toBeUndefined();
  });

  it('round trips the share link it advertises', () => {
    const url = linkPreview.appLink(ORIGIN, reference);
    expect(linkPreview.parseAppReference(url)).toEqual(reference);
  });

  it('accepts only real jpegs within the limit', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    expect(linkPreview.validateListingImage(jpeg)).toBe(jpeg);
    expect(
      linkPreview.validateListingImage(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
    ).toBeUndefined();
    expect(
      linkPreview.validateListingImage(
        Buffer.alloc(linkPreview.LISTING_IMAGE_MAX_BYTES + 1, 0xff),
      ),
    ).toBeUndefined();
    expect(linkPreview.validateListingImage(undefined)).toBeUndefined();
    expect(linkPreview.validateListingImage('/9j/')).toBeUndefined();
  });

  it('swaps the site tags for the listing, once each, escaped', async () => {
    const html = await render({
      title: 'Weather <live>',
      description: 'Forecasts & "radar"',
      imageUpdatedAt: '2026-12-06T10:00:00.000Z',
    });
    const image =
      'https://tailrmade.app/public/graph/uid%201/Default/Weather%20%26%20more/listing/image?v=1796551200000';
    expect(metaContents(html, 'og:image')).toEqual([image]);
    expect(metaContents(html, 'twitter:image')).toEqual([image]);
    expect(metaContents(html, 'image')).toEqual([image]);
    expect(metaContents(html, 'og:image:width')).toEqual(['1200']);
    expect(metaContents(html, 'og:image:height')).toEqual(['630']);
    expect(metaContents(html, 'twitter:card')).toEqual(['summary_large_image']);
    expect(metaContents(html, 'og:title')).toEqual(['Weather &lt;live&gt;']);
    expect(metaContents(html, 'twitter:title')).toEqual([
      'Weather &lt;live&gt;',
    ]);
    expect(metaContents(html, 'og:description')).toEqual([
      'Forecasts &amp; &quot;radar&quot;',
    ]);
    expect(metaContents(html, 'description')).toEqual([
      'Forecasts &amp; &quot;radar&quot;',
    ]);
    expect(html).toContain('<title>Weather &lt;live&gt; | tailrmade</title>');
    expect(metaContents(html, 'og:url')).toEqual([
      'https://tailrmade.app/?loadGraph=uid%201;;Weather%20%26%20more;;Default;;public',
    ]);
    expect(html).toContain(
      '<link rel="canonical" href="https://tailrmade.app/?loadGraph=uid%201;;Weather%20%26%20more;;Default;;public">',
    );
    expect(html).not.toContain('site.jpg');
    expect(html.indexOf('og:image:alt')).toBeLessThan(html.indexOf('</head>'));
  });

  it('falls back to the app name and the site picture', async () => {
    const html = await render({});
    expect(metaContents(html, 'og:image')).toEqual([
      'https://tailrmade.app/assets/site.jpg',
    ]);
    expect(metaContents(html, 'twitter:card')).toEqual(['summary']);
    expect(metaContents(html, 'og:image:width')).toEqual([]);
    expect(metaContents(html, 'og:title')).toEqual(['Weather &amp; more']);
    expect(metaContents(html, 'og:description')).toEqual([
      'Open &quot;Weather &amp; more&quot;, an app made with tailrmade.',
    ]);
  });

  it('ignores stored text it would not accept', async () => {
    const html = await render({ title: 'x'.repeat(500) });
    expect(metaContents(html, 'og:title')).toEqual(['Weather &amp; more']);
  });

  it('serves the plain page for anything it cannot preview', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(
        await linkPreview.renderAppPage(INDEX_HTML, '/', ORIGIN, jest.fn()),
      ).toBe(INDEX_HTML);
      expect(await render(undefined)).toBe(INDEX_HTML);
      expect(
        await linkPreview.renderAppPage(
          INDEX_HTML,
          shareUrl,
          ORIGIN,
          async () => {
            throw new Error('down');
          },
        ),
      ).toBe(INDEX_HTML);
    } finally {
      warn.mockRestore();
    }
  });
});
