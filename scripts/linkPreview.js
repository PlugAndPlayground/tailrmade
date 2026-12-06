// Link previews for shared apps, for the server that serves index.html.
//
// Chat apps and social sites fetch a pasted link's html and read its Open
// Graph tags; they never run the app. So for a public app's link
// (`/?loadGraph=owner;;name;;location;;public`) the server rewrites the
// site-wide tags that webpack writes into index.html with the app's own
// title and the picture its owner set (src/components/AppThumbnailEditor).
//
// Backend contract, cloud mode. The picture is the owner's to set; it is
// stored beside the graph, never inside it, and saving a graph leaves it be.
//
//   GET    /storage/graph/:location/:name/thumbnail
//     { success, data: { thumbnail: 'data:image/jpeg;base64,...' | null } }
//     404 when there is no such graph.
//   PUT    /storage/graph/:location/:name/thumbnail   { thumbnail }
//     Store decodeThumbnail(body.thumbnail); 400 when that is undefined,
//     404 when there is no such graph.
//   DELETE /storage/graph/:location/:name/thumbnail
//     Remove it; 404 when there is no such graph.
//   DELETE /storage/graph/:location/:name also deletes its picture.
//
//   GET /public/thumbnail/:owner/:location/:name   (thumbnailPath)
//     The stored jpeg, only while the graph is public, otherwise 404.
//     Cache-Control: public, max-age=86400. The preview tags add
//     ?v=thumbnailUpdatedAt so a new picture is a new address and crawlers
//     fetch it again.
//
//   GET / (the app page)
//     html = await renderAppPage(indexHtml, request.url, origin, lookup)
//     where lookup({ owner, name, location }) resolves to
//     { updatedAt: thumbnailUpdatedAt, hasThumbnail } for a public graph and
//     undefined otherwise. Send it with the same no-cache headers as
//     index.html.
//
// Plain CommonJS with no dependencies, so any Node server can require it.

const THUMBNAIL_WIDTH = 1200;
const THUMBNAIL_HEIGHT = 630;
// decoded bytes; the client keeps its data url under 400 KB
const THUMBNAIL_MAX_BYTES = 512 * 1024;
const SITE_NAME = 'tailrmade';

const escapeAttribute = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const escapeText = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The app a page address opens, when it is a public cloud app.
// Same compact format as getLoadCloudGraphURL in src/utils/cloudGraphURL.ts.
function parseAppReference(requestUrl, base = 'http://localhost') {
  let value;
  try {
    value = new URL(requestUrl, base).searchParams.get('loadGraph');
  } catch {
    return undefined;
  }
  if (!value) return undefined;
  const [owner, name, location, access = 'public'] = value.split(';;');
  if (!owner || !name || !location || access !== 'public') return undefined;
  return { owner, name, location };
}

const encodeSegment = (value) => encodeURIComponent(value);

function appLink(origin, { owner, name, location }) {
  return `${origin}/?loadGraph=${[owner, name, location, 'public']
    .map(encodeSegment)
    .join(';;')}`;
}

function thumbnailPath({ owner, name, location }) {
  return `/public/thumbnail/${encodeSegment(owner)}/${encodeSegment(
    location,
  )}/${encodeSegment(name)}`;
}

// The jpeg in a thumbnail upload, or undefined for anything else: other
// types, broken base64, files that are not jpegs whatever they claim, and
// files over the size limit.
function decodeThumbnail(dataUrl) {
  if (typeof dataUrl !== 'string') return undefined;
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match) return undefined;
  const bytes = Buffer.from(match[1].replace(/\s/g, ''), 'base64');
  if (bytes.length < 4 || bytes.length > THUMBNAIL_MAX_BYTES) return undefined;
  // SOI marker, then the start of the next marker
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return undefined;
  }
  return { contentType: 'image/jpeg', bytes };
}

// What a public app's link preview shows.
function buildAppPreview({ origin, reference, updatedAt, hasThumbnail }) {
  const title = `${reference.name} | ${SITE_NAME}`;
  const preview = {
    title,
    description: `Open "${reference.name}", an app made with ${SITE_NAME}.`,
    url: appLink(origin, reference),
  };
  if (hasThumbnail) {
    const version = updatedAt
      ? `?v=${encodeURIComponent(new Date(updatedAt).getTime() || updatedAt)}`
      : '';
    preview.image = `${origin}${thumbnailPath(reference)}${version}`;
    preview.imageWidth = THUMBNAIL_WIDTH;
    preview.imageHeight = THUMBNAIL_HEIGHT;
    preview.imageAlt = `Screenshot of ${reference.name}`;
  }
  return preview;
}

const ATTRIBUTE_KEYS = ['property', 'name', 'itemprop'];

// Replaces the <meta> with that key, wherever webpack put it, or adds one.
function setMeta(html, attribute, key, content) {
  const tag = `<meta ${attribute}="${escapeAttribute(key)}" content="${escapeAttribute(content)}">`;
  const keyPattern = new RegExp(
    `<meta\\b[^>]*\\b(?:${ATTRIBUTE_KEYS.join('|')})\\s*=\\s*["']${escapeRegExp(
      key,
    )}["'][^>]*>`,
    'gi',
  );
  let replaced = false;
  const next = html.replace(keyPattern, () => {
    if (replaced) return '';
    replaced = true;
    return tag;
  });
  return replaced ? next : next.replace(/<\/head>/i, `${tag}</head>`);
}

function removeMeta(html, key) {
  return html.replace(
    new RegExp(
      `<meta\\b[^>]*\\b(?:${ATTRIBUTE_KEYS.join('|')})\\s*=\\s*["']${escapeRegExp(
        key,
      )}["'][^>]*>`,
      'gi',
    ),
    '',
  );
}

// index.html with the site-wide preview tags swapped for `preview`'s.
function injectLinkPreview(html, preview) {
  let next = html.replace(
    /<title>[\s\S]*?<\/title>/i,
    `<title>${escapeText(preview.title)}</title>`,
  );
  next = next.replace(
    /<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/i,
    `<link rel="canonical" href="${escapeAttribute(preview.url)}">`,
  );
  const tags = [
    ['property', 'og:url', preview.url],
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', SITE_NAME],
    ['property', 'og:title', preview.title],
    ['property', 'og:description', preview.description],
    ['name', 'description', preview.description],
    ['itemprop', 'name', preview.title],
    ['itemprop', 'description', preview.description],
    ['name', 'twitter:title', preview.title],
    ['name', 'twitter:description', preview.description],
  ];
  if (preview.image) {
    tags.push(
      ['property', 'og:image', preview.image],
      ['property', 'og:image:type', 'image/jpeg'],
      ['property', 'og:image:width', String(preview.imageWidth)],
      ['property', 'og:image:height', String(preview.imageHeight)],
      ['property', 'og:image:alt', preview.imageAlt],
      ['itemprop', 'image', preview.image],
      ['name', 'twitter:card', 'summary_large_image'],
      ['name', 'twitter:image', preview.image],
      ['name', 'twitter:image:alt', preview.imageAlt],
    );
  }
  for (const [attribute, key, content] of tags) {
    next = setMeta(next, attribute, key, content);
  }
  if (!preview.image) {
    // the site-wide picture stays; it just must not claim a size it lacks
    for (const key of ['og:image:width', 'og:image:height', 'og:image:alt']) {
      next = removeMeta(next, key);
    }
  }
  return next;
}

// The page for `requestUrl`: index.html as is, or with the public app's
// preview. Never throws; a failed lookup serves the plain page.
async function renderAppPage(html, requestUrl, origin, lookup) {
  const reference = parseAppReference(requestUrl, origin);
  if (!reference) return html;
  let app;
  try {
    app = await lookup(reference);
  } catch (error) {
    console.warn('Link preview lookup failed', error);
    return html;
  }
  if (!app) return html;
  return injectLinkPreview(
    html,
    buildAppPreview({
      origin,
      reference,
      updatedAt: app.updatedAt,
      hasThumbnail: Boolean(app.hasThumbnail),
    }),
  );
}

module.exports = {
  THUMBNAIL_WIDTH,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_MAX_BYTES,
  appLink,
  buildAppPreview,
  decodeThumbnail,
  injectLinkPreview,
  parseAppReference,
  renderAppPage,
  thumbnailPath,
};
