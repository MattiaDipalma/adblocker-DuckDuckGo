export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `action` and returns every page (tab/popup) the context opened meanwhile. */
export async function newPagesDuring(context, action, settleMs = 900) {
  const pages = [];
  const onPage = (page) => pages.push(page);
  context.on('page', onPage);
  try {
    await action();
    await sleep(settleMs);
  } finally {
    context.off('page', onPage);
  }
  return pages;
}

/**
 * What the protection reports blocking on `page` (and its frames) from now on: the kinds,
 * such as "link", "window.open" or "navigation". Whether a browser opens a scripted popup
 * at all can vary (WebKit under load): a report shows the protection itself acted.
 */
export function watchBlockReports(page) {
  const kinds = [];
  page.on('console', (message) => {
    const match = /^\[Popup Shield\] bloccato: (\S+)/.exec(message.text());
    if (match) kinds.push(match[1]);
  });
  return kinds;
}

/** Every request `page` (and its frames) sends to the fake ad network from now on. */
export function watchAdRequests(page) {
  const urls = [];
  page.on('request', (request) => {
    if (request.url().startsWith('http://ads.test/')) urls.push(request.url());
  });
  return urls;
}

/** Pages currently open on the fake ad network. */
export function openAdPages(context) {
  return context
    .pages()
    .filter((page) => !page.isClosed() && page.url().startsWith('http://ads.test/'));
}

/** What the fixture's ad script recorded for its last trick, e.g. "open:object". */
export function lastResult(pageOrFrame) {
  return pageOrFrame.evaluate(() => document.documentElement.dataset.lastResult ?? '');
}
