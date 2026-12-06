// Link previews for shared apps, for the server that serves index.html.
//
// Chat apps and social sites fetch a pasted link's html and read its Open
// Graph tags; they never run the app. So for a public app's link
// (`/?loadGraph=owner;;name;;location;;public`) the server rewrites the
// site-wide tags that webpack writes into index.html with the app's
// listing: the title, description and picture its owner set
// (src/components/AppListingEditor). The same listing is meant for anywhere
// apps are presented later, such as a marketplace or the examples.
//
// Backend contract, cloud mode. The listing is the owner's to set; it is
// stored beside the graph, never inside it, and saving a graph leaves it be.
// Text and picture are separate, so lists of listings stay small and
// pictures are fetched, and cached, on their own.
//
//   GET    /storage/graph/:location/:name/listing
//     { success, data: { title?, description?, imageUpdatedAt? } }
//     404 when there is no such graph.
//   PUT    /storage/graph/:location/:name/listing   { title, description }
//     Replaces the text with normalizeListingText(body): an empty or
//     missing field removes it. 400 when that is undefined, 404 when there
//     is no such graph.
//   GET    /storage/graph/:location/:name/listing/image
//     The jpeg, whatever the graph's access; 404 when there is none.
//   PUT    /storage/graph/:location/:name/listing/image   raw jpeg body
//     Content-Type: image/jpeg. Store validateListingImage(body); 400 when
//     that is undefined, 404 when there is no such graph.
//     { success, data: { imageUpdatedAt } }
//   DELETE /storage/graph/:location/:name/listing/image
//     Remove it; 404 when there is no such graph.
//   DELETE /storage/graph/:location/:name also deletes its listing.
//
//   GET /public/graph/:owner/:location/:name/listing/image (listingImagePath)
//     The jpeg, only while the graph is public, otherwise 404.
//     Cache-Control: public, max-age=86400. The preview tags add
//     ?v=imageUpdatedAt so a new picture is a new address and crawlers
//     fetch it again.
//
//   GET / (the app page)
//     html = await renderAppPage(indexHtml, request.url, origin, lookup)
//     where lookup({ owner, name, location }) resolves to the listing
//     { title?, description?, imageUpdatedAt? } for a public graph, {} when
//     it has none, and undefined when the graph is not public. Send it with
//     the same no-cache headers as index.html.
//
// Plain CommonJS with no dependencies, so any Node server can require it.
// src/utils/appListingFormat.ts holds the app's copy of the limits and the
// text rules; tests/frontend/jest/link-preview.test.ts keeps them in step.

const LISTING_IMAGE_WIDTH = 1200;
const LISTING_IMAGE_HEIGHT = 630;
const LISTING_IMAGE_MAX_BYTES = 512 * 1024;
const LISTING_TITLE_MAX_LENGTH = 70;
const LISTING_DESCRIPTION_MAX_LENGTH = 200;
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

function listingImagePath({ owner, name, location }) {
  return `/public/graph/${encodeSegment(owner)}/${encodeSegment(
    location,
  )}/${encodeSegment(name)}/listing/image`;
}

// Plain single-line text: control characters and runs of white space become
// one space. undefined when empty, null when not text or too long.
function cleanText(value, maxLength) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') return null;
  const text = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > maxLength) return null;
  return text || undefined;
}

// The listing text in a request body, tidied: { title?, description? }, or
// undefined when it is not one (a field that is not text, or too long).
function normalizeListingText(value) {
  if (typeof value !== 'object' || value === null) return undefined;
  const title = cleanText(value.title, LISTING_TITLE_MAX_LENGTH);
  const description = cleanText(
    value.description,
    LISTING_DESCRIPTION_MAX_LENGTH,
  );
  if (title === null || description === null) return undefined;
  const text = {};
  if (title) text.title = title;
  if (description) text.description = description;
  return text;
}

// The bytes of a picture upload when they are a jpeg within the size limit,
// whatever the request claims; undefined otherwise.
function validateListingImage(bytes) {
  if (!Buffer.isBuffer(bytes)) return undefined;
  if (bytes.length < 4 || bytes.length > LISTING_IMAGE_MAX_BYTES) {
    return undefined;
  }
  // SOI marker, then the start of the next marker
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return undefined;
  }
  return bytes;
}

// What a public app's link preview shows. The owner's text where there is
// some, else the app's name and a line about it.
function buildAppPreview({ origin, reference, listing = {} }) {
  const text = normalizeListingText(listing) || {};
  const title = text.title || reference.name;
  const preview = {
    title,
    pageTitle: `${title} | ${SITE_NAME}`,
    description:
      text.description || `Open "${title}", an app made with ${SITE_NAME}.`,
    url: appLink(origin, reference),
  };
  if (listing.imageUpdatedAt) {
    const version = encodeURIComponent(
      new Date(listing.imageUpdatedAt).getTime() || listing.imageUpdatedAt,
    );
    preview.image = `${origin}${listingImagePath(reference)}?v=${version}`;
    preview.imageWidth = LISTING_IMAGE_WIDTH;
    preview.imageHeight = LISTING_IMAGE_HEIGHT;
    preview.imageAlt = `Screenshot of ${title}`;
  }
  return preview;
}

const ATTRIBUTE_KEYS = ['property', 'name', 'itemprop'];

const metaPattern = (key) =>
  new RegExp(
    `<meta\\b[^>]*\\b(?:${ATTRIBUTE_KEYS.join('|')})\\s*=\\s*["']${escapeRegExp(
      key,
    )}["'][^>]*>`,
    'gi',
  );

// Replaces the <meta> with that key, wherever webpack put it, or adds one.
function setMeta(html, attribute, key, content) {
  const tag = `<meta ${attribute}="${escapeAttribute(key)}" content="${escapeAttribute(content)}">`;
  let replaced = false;
  const next = html.replace(metaPattern(key), () => {
    if (replaced) return '';
    replaced = true;
    return tag;
  });
  return replaced ? next : next.replace(/<\/head>/i, `${tag}</head>`);
}

function removeMeta(html, key) {
  return html.replace(metaPattern(key), '');
}

// index.html with the site-wide preview tags swapped for `preview`'s.
function injectLinkPreview(html, preview) {
  let next = html.replace(
    /<title>[\s\S]*?<\/title>/i,
    `<title>${escapeText(preview.pageTitle)}</title>`,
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
  let listing;
  try {
    listing = await lookup(reference);
  } catch (error) {
    console.warn('Link preview lookup failed', error);
    return html;
  }
  if (!listing) return html;
  return injectLinkPreview(
    html,
    buildAppPreview({ origin, reference, listing }),
  );
}

module.exports = {
  LISTING_IMAGE_WIDTH,
  LISTING_IMAGE_HEIGHT,
  LISTING_IMAGE_MAX_BYTES,
  LISTING_TITLE_MAX_LENGTH,
  LISTING_DESCRIPTION_MAX_LENGTH,
  appLink,
  buildAppPreview,
  injectLinkPreview,
  listingImagePath,
  normalizeListingText,
  parseAppReference,
  renderAppPage,
  validateListingImage,
};
