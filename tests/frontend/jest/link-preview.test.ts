import {
  THUMBNAIL_HEIGHT,
  THUMBNAIL_MAX_DATA_URL_LENGTH,
  THUMBNAIL_WIDTH,
  computeThumbnailCrop,
  isThumbnailDataUrl,
} from '../../../src/utils/appThumbnailFormat';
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

describe('thumbnail crop', () => {
  const aspect = THUMBNAIL_WIDTH / THUMBNAIL_HEIGHT;

  it('keeps the top of a tall app', () => {
    const crop = computeThumbnailCrop(1000, 3000);
    expect(crop.sx).toBe(0);
    expect(crop.sy).toBe(0);
    expect(crop.sw).toBe(1000);
    expect(crop.sw / crop.sh).toBeCloseTo(aspect);
  });

  it('centres a wide capture', () => {
    const crop = computeThumbnailCrop(4000, 630);
    expect(crop.sh).toBe(630);
    expect(crop.sw).toBeCloseTo(1200);
    expect(crop.sx).toBeCloseTo((4000 - 1200) / 2);
  });

  it('takes an exact fit whole', () => {
    expect(computeThumbnailCrop(2400, 1260)).toEqual({
      sx: 0,
      sy: 0,
      sw: 2400,
      sh: 1260,
    });
  });
});

describe('thumbnail validation', () => {
  it('accepts only jpeg data urls within the limit', () => {
    expect(isThumbnailDataUrl('data:image/jpeg;base64,/9j/')).toBe(true);
    expect(isThumbnailDataUrl('data:image/png;base64,iVBO')).toBe(false);
    expect(isThumbnailDataUrl('javascript:alert(1)')).toBe(false);
    expect(isThumbnailDataUrl(undefined)).toBe(false);
    expect(
      isThumbnailDataUrl(
        'data:image/jpeg;base64,' + 'A'.repeat(THUMBNAIL_MAX_DATA_URL_LENGTH),
      ),
    ).toBe(false);
  });
});

describe('thumbnail endpoints', () => {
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
  const PATH = `${ORIGIN}/storage/graph/My%20place/My%20app%20%26%20co/thumbnail`;

  it('reads the picture beside the graph', async () => {
    const fetchMock = respondWith(
      new Response(
        JSON.stringify({
          success: true,
          data: { thumbnail: 'data:image/jpeg;base64,AAA' },
        }),
      ),
    );
    await expect(
      client().getGraphThumbnail('My app & co', 'My place'),
    ).resolves.toBe('data:image/jpeg;base64,AAA');
    expect(fetchMock.mock.calls[0][0]).toBe(PATH);
  });

  it('reads no picture as null', async () => {
    respondWith(new Response('', { status: 404 }));
    await expect(
      client().getGraphThumbnail('My app & co', 'My place'),
    ).resolves.toBeNull();
  });

  it('puts a picture and deletes it for null', async () => {
    let fetchMock = respondWith(new Response('{"success":true}'));
    await expect(
      client().setGraphThumbnail(
        'My app & co',
        'My place',
        'data:image/jpeg;base64,AAA',
      ),
    ).resolves.toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe(PATH);
    expect(fetchMock.mock.calls[0][1].method).toBe('PUT');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      thumbnail: 'data:image/jpeg;base64,AAA',
    });

    fetchMock = respondWith(new Response('{"success":true}'));
    await client().setGraphThumbnail('My app & co', 'My place', null);
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
  });

  it('reports an app not in the cloud as nothing stored, not an error', async () => {
    respondWith(new Response('', { status: 404 }));
    await expect(
      client().setGraphThumbnail('x', 'y', 'data:image/jpeg;base64,AAA'),
    ).resolves.toBe(false);
  });

  it('throws on other failures', async () => {
    respondWith(new Response('{"error":"too big"}', { status: 400 }));
    await expect(
      client().setGraphThumbnail('x', 'y', 'data:image/jpeg;base64,AAA'),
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
    const decoded = linkPreview.decodeThumbnail(
      `data:image/jpeg;base64,${jpeg.toString('base64')}`,
    );
    expect(decoded.contentType).toBe('image/jpeg');
    expect(decoded.bytes.equals(jpeg)).toBe(true);

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
    expect(
      linkPreview.decodeThumbnail(`data:image/jpeg;base64,${png}`),
    ).toBeUndefined();
    expect(
      linkPreview.decodeThumbnail(`data:image/svg+xml;base64,${png}`),
    ).toBeUndefined();
    const huge = Buffer.alloc(linkPreview.THUMBNAIL_MAX_BYTES + 1, 0xff);
    expect(
      linkPreview.decodeThumbnail(
        `data:image/jpeg;base64,${huge.toString('base64')}`,
      ),
    ).toBeUndefined();
    expect(linkPreview.decodeThumbnail(undefined)).toBeUndefined();
  });

  it('swaps the site tags for the app, once each, escaped', async () => {
    const html = await linkPreview.renderAppPage(
      INDEX_HTML,
      shareUrl,
      ORIGIN,
      async () => ({
        updatedAt: '2026-12-06T10:00:00.000Z',
        hasThumbnail: true,
      }),
    );
    const image =
      'https://tailrmade.app/public/thumbnail/uid%201/Default/Weather%20%26%20more?v=1796551200000';
    expect(metaContents(html, 'og:image')).toEqual([image]);
    expect(metaContents(html, 'twitter:image')).toEqual([image]);
    expect(metaContents(html, 'image')).toEqual([image]);
    expect(metaContents(html, 'og:image:width')).toEqual(['1200']);
    expect(metaContents(html, 'og:image:height')).toEqual(['630']);
    expect(metaContents(html, 'twitter:card')).toEqual(['summary_large_image']);
    expect(metaContents(html, 'og:title')).toEqual([
      'Weather &amp; more | tailrmade',
    ]);
    expect(html).toContain('<title>Weather &amp; more | tailrmade</title>');
    expect(metaContents(html, 'og:url')).toEqual([
      'https://tailrmade.app/?loadGraph=uid%201;;Weather%20%26%20more;;Default;;public',
    ]);
    expect(html).toContain(
      '<link rel="canonical" href="https://tailrmade.app/?loadGraph=uid%201;;Weather%20%26%20more;;Default;;public">',
    );
    expect(html).not.toContain('site.jpg');
    expect(html.indexOf('og:image:alt')).toBeLessThan(html.indexOf('</head>'));
  });

  it('keeps the site picture for an app saved before thumbnails', async () => {
    const html = await linkPreview.renderAppPage(
      INDEX_HTML,
      shareUrl,
      ORIGIN,
      async () => ({ updatedAt: undefined, hasThumbnail: false }),
    );
    expect(metaContents(html, 'og:image')).toEqual([
      'https://tailrmade.app/assets/site.jpg',
    ]);
    expect(metaContents(html, 'twitter:card')).toEqual(['summary']);
    expect(metaContents(html, 'og:title')).toEqual([
      'Weather &amp; more | tailrmade',
    ]);
  });

  it('serves the plain page for anything it cannot preview', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(
        await linkPreview.renderAppPage(INDEX_HTML, '/', ORIGIN, jest.fn()),
      ).toBe(INDEX_HTML);
      expect(
        await linkPreview.renderAppPage(
          INDEX_HTML,
          shareUrl,
          ORIGIN,
          async () => undefined,
        ),
      ).toBe(INDEX_HTML);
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
