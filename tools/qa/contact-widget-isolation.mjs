import yandex from '../../src/data/yandex.json' with { type: 'json' };

// These are browser documents. Keep the constructor script, the site's links
// and every other resource/method subject to their ordinary execution policy.
const rating = new URL(yandex.ratingBadge.src);
if (rating.origin !== 'https://yandex.ru' || !/^\/sprav\/widget\/rating-badge\/\d+\/?$/u.test(rating.pathname)) {
  throw new Error('Review the configured Contacts rating widget before isolating its document.');
}
const documents = new Set(['https://yandex.ru/map-widget/v1/', rating.origin + rating.pathname]);
const withoutQuery = url => String(url || '').split(/[?#]/u)[0];

export function observeContactWidgetDocuments(browser, contactsUrl) {
  let main = null;
  const children = new Set();
  browser.on('Page.frameNavigated', ({ frame }) => {
    if (!frame.parentId) {
      main = withoutQuery(frame.url) === contactsUrl ? frame.id : null;
      children.clear();
    }
  });
  browser.on('Page.frameAttached', ({ frameId, parentFrameId }) => {
    if (main && parentFrameId === main) children.add(frameId);
  });
  browser.on('Page.frameDetached', ({ frameId }) => children.delete(frameId));
  return ({ request, resourceType, frameId }) => {
    const url = withoutQuery(request.url);
    if (request.method !== 'GET' || resourceType !== 'Document' || !children.has(frameId) || !documents.has(url)) return null;
    return { method: request.method, url, resourceType, frameId, parentFrameId: main, parentUrl: contactsUrl };
  };
}

export function validIsolatedContactWidget(entry) {
  if (!entry || !URL.canParse(entry.parentUrl)) return false;
  const parent = new URL(entry.parentUrl);
  return entry.method === 'GET' && entry.resourceType === 'Document'
    && entry.blockConfirmed === true && documents.has(entry.url)
    && Boolean(entry.frameId) && Boolean(entry.parentFrameId) && entry.frameId !== entry.parentFrameId
    && parent.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parent.hostname)
    && parent.pathname.endsWith('/kontakty/');
}
