/*
 * The background service worker, driven through a stand-in for the `chrome` API (the only
 * thing it talks to). Each test loads a fresh copy of background.js, with fake timers.
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BACKGROUND_URL = pathToFileURL(
  join(dirname(fileURLToPath(import.meta.url)), '../../extension/src/background.js'),
).href;

const SITE_TAB = 1;
const NEW_TAB = 2;
const SITE = 'http://www.tapemotion.com/movie.html';
const AD = 'http://ads.test/landing.html';

/** A fake `chrome` with the tabs the test sets up, recording what the extension does. */
function fakeChrome() {
  const listeners = {};
  const event = (name) => ({
    addListener: (fn) => {
      listeners[name] = fn;
    },
  });
  const tabs = new Map();
  const calls = { removed: [], badge: [], activated: [], focused: [] };
  const chrome = {
    webNavigation: {
      onCreatedNavigationTarget: event('createdTarget'),
      onCommitted: event('committed'),
      onCompleted: event('completed'),
    },
    tabs: {
      onCreated: event('tabCreated'),
      onUpdated: event('tabUpdated'),
      onRemoved: event('removed'),
      get: async (id) => {
        if (!tabs.has(id)) throw new Error(`no tab ${id}`);
        return tabs.get(id);
      },
      remove: async (id) => {
        calls.removed.push(id);
        tabs.delete(id);
      },
      update: async (id, props) => {
        if (props.active) calls.activated.push(id);
      },
    },
    windows: {
      update: async (id) => {
        calls.focused.push(id);
      },
    },
    action: {
      setBadgeBackgroundColor: async () => {},
      setBadgeText: async ({ tabId, text }) => {
        calls.badge.push([tabId, text]);
      },
    },
  };
  return { chrome, listeners, tabs, calls };
}

let loads = 0;
let world;

/** Lets the extension's pending promises (tab lookups, closing) settle. */
async function settle() {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

async function advance(ms) {
  mock.timers.tick(ms);
  await settle();
}

beforeEach(async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  mock.method(console, 'info', () => {});
  mock.method(console, 'warn', () => {});
  world = fakeChrome();
  globalThis.chrome = world.chrome;
  world.tabs.set(SITE_TAB, { id: SITE_TAB, windowId: 7, url: SITE });
  loads += 1;
  await import(`${BACKGROUND_URL}?copy=${loads}`);
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  delete globalThis.chrome;
});

/** The site's page opens a new tab (window.open, target=_blank...) showing `url`. */
async function siteOpensTab(url = 'about:blank', opener = SITE_TAB) {
  world.tabs.set(NEW_TAB, { id: NEW_TAB, windowId: 7, pendingUrl: url });
  world.listeners.createdTarget({ sourceTabId: opener, tabId: NEW_TAB, url });
  await settle();
}

async function commit(url, transitionType = 'link', frameId = 0, qualifiers = []) {
  world.tabs.set(NEW_TAB, { id: NEW_TAB, windowId: 7, url });
  world.listeners.committed({
    tabId: NEW_TAB,
    frameId,
    url,
    transitionType,
    transitionQualifiers: qualifiers,
  });
  await settle();
}

async function complete(url) {
  world.listeners.completed({ tabId: NEW_TAB, frameId: 0, url });
  await settle();
}

describe('background: tabs opened by a protected page', () => {
  it('closes one that lands on an ad, refocuses the site and counts it on the badge', async () => {
    await siteOpensTab();
    await commit(AD);
    assert.deepEqual(world.calls.removed, [NEW_TAB]);
    assert.deepEqual(world.calls.activated, [SITE_TAB]);
    assert.deepEqual(world.calls.focused, [7]);
    assert.deepEqual(world.calls.badge, [[SITE_TAB, '1']]);
  });

  it('adds each closed tab to the same badge count', async () => {
    await siteOpensTab();
    await commit(AD);
    await siteOpensTab();
    await commit(AD);
    assert.deepEqual(world.calls.badge.at(-1), [SITE_TAB, '2']);
  });

  it('closes one that stays blank once the watch window is over, not before', async () => {
    await siteOpensTab('about:blank');
    await advance(4_900);
    assert.deepEqual(world.calls.removed, []);
    await advance(300);
    assert.deepEqual(world.calls.removed, [NEW_TAB]);
  });

  it('ignores what a frame inside the tab loads', async () => {
    await siteOpensTab(SITE);
    await commit(AD, 'auto_subframe', 3);
    assert.deepEqual(world.calls.removed, []);
  });

  it('leaves the tab alone when the user types an address in it', async () => {
    await siteOpensTab(SITE);
    await commit(AD, 'typed');
    await commit('http://other.test/elsewhere', 'link');
    assert.deepEqual(world.calls.removed, []);
  });

  it('also when the address comes from the address bar as a link', async () => {
    await siteOpensTab(SITE);
    await commit(AD, 'link', 0, ['from_address_bar']);
    assert.deepEqual(world.calls.removed, []);
  });

  it('releases a page of the site once it has loaded: a link out of it stays open', async () => {
    await siteOpensTab(SITE);
    await commit(SITE);
    await complete(SITE);
    await commit(AD);
    assert.deepEqual(world.calls.removed, []);
  });

  it('keeps watching a page of the site that is still loading', async () => {
    await siteOpensTab(SITE);
    await commit(SITE);
    await advance(30_000);
    await commit(AD, 'link', 0, ['client_redirect']);
    assert.deepEqual(world.calls.removed, [NEW_TAB]);
  });

  it('gives up on a page that never finishes loading after a minute', async () => {
    await siteOpensTab(SITE);
    await commit(SITE);
    await advance(60_200);
    await commit(AD);
    assert.deepEqual(world.calls.removed, []);
  });
});

describe('background: tabs the page did not open', () => {
  it('never watches a tab opened by a page outside the protected sites', async () => {
    world.tabs.set(5, { id: 5, windowId: 7, url: 'http://other.test/page.html' });
    await siteOpensTab('about:blank', 5);
    await commit(AD);
    await advance(10_000);
    assert.deepEqual(world.calls.removed, []);
  });

  it('never watches a tab the user opens from the browser, even with the site as opener', async () => {
    world.tabs.set(NEW_TAB, { id: NEW_TAB, windowId: 7, openerTabId: SITE_TAB, url: '' });
    world.listeners.tabCreated?.({ id: NEW_TAB, openerTabId: SITE_TAB, pendingUrl: '' });
    await settle();
    await commit(AD, 'link');
    await advance(10_000);
    assert.deepEqual(world.calls.removed, []);
  });
});
