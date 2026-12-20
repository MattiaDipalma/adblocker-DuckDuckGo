/*
 * Popup Shield - background service worker: the safety net behind the page guard.
 *
 * Any tab opened by a protected page is watched until its first page has loaded. If it
 * shows (or redirects to) a page outside the protected sites, or stays blank, it is
 * closed, the user is sent back to the opener and the toolbar badge counts it. Once a
 * page of a protected site has loaded there, its own page guard takes over (a link the
 * user then follows out of it is theirs). An address the user types ends the watch too.
 */
import './core/policy.js';

const { policy } = globalThis.__popupShield;
const { CONFIG } = policy;

/** Tabs opened by a protected page that are still being watched: tabId -> watch. */
const suspects = new Map();
/** Tabs closed so far, per opener tab (shown on the badge). */
const closedPerOpener = new Map();

const logError = (error) => console.warn('[Popup Shield]', error);

function forget(tabId) {
  const watch = suspects.get(tabId);
  if (watch) for (const timer of watch.timers) clearTimeout(timer);
  suspects.delete(tabId);
}

async function showClosedCount(watch) {
  const count = (closedPerOpener.get(watch.openerTabId) ?? 0) + 1;
  closedPerOpener.set(watch.openerTabId, count);
  const tabId = watch.openerTabId;
  await Promise.allSettled([
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#d93025' }),
    chrome.action.setBadgeText({ tabId, text: String(count) }),
  ]);
}

async function closeSuspect(tabId, watch, url) {
  await chrome.tabs.remove(tabId);
  console.info('[Popup Shield] scheda pubblicitaria chiusa:', url);
  await showClosedCount(watch);
  await Promise.allSettled([
    chrome.tabs.update(watch.openerTabId, { active: true }),
    chrome.windows.update(watch.openerWindowId, { focused: true }),
  ]);
}

function judge(tabId, url) {
  const watch = suspects.get(tabId);
  if (!watch) return;
  const verdict = policy.decideSuspectTab({
    url,
    elapsedMs: Date.now() - watch.createdAt,
    watchMs: CONFIG.suspectTabWatchMs,
    maxWatchMs: CONFIG.suspectTabMaxWatchMs,
    loaded: watch.loaded,
    sites: CONFIG.protectedSites,
    guardedSites: CONFIG.protectedSites,
  });
  if (verdict === 'wait') return;
  forget(tabId);
  if (verdict === 'close') closeSuspect(tabId, watch, url).catch(logError);
}

const urlOf = (tab) => tab.pendingUrl || tab.url || '';

async function refreshAndJudge(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) judge(tabId, urlOf(tab));
  else forget(tabId);
}

/** Judges the tab again when the watch window ends, and when the longest watch ends. */
function scheduleChecks(tabId) {
  const later = (ms) => setTimeout(() => refreshAndJudge(tabId).catch(logError), ms + 100);
  return [later(CONFIG.suspectTabWatchMs), later(CONFIG.suspectTabMaxWatchMs)];
}

/** Watches tab `tabId` if the page in tab `sourceTabId`, a protected site, opened it. */
async function watchIfOpenedByProtectedPage({ sourceTabId, tabId }) {
  const opener = await chrome.tabs.get(sourceTabId).catch(() => null);
  if (!opener || !policy.isProtectedUrl(urlOf(opener))) return;
  suspects.set(tabId, {
    openerTabId: opener.id,
    openerWindowId: opener.windowId,
    createdAt: Date.now(),
    loaded: false,
    timers: scheduleChecks(tabId),
  });
  // The tab may have moved on while the opener was being looked up.
  await refreshAndJudge(tabId);
}

// Navigations only the user can start, from the browser itself: the tab is theirs now.
const USER_TRANSITIONS = new Set([
  'typed',
  'auto_bookmark',
  'generated',
  'keyword',
  'keyword_generated',
  'start_page',
]);
const startedByUser = ({ transitionType, transitionQualifiers = [] }) =>
  USER_TRANSITIONS.has(transitionType) || transitionQualifiers.includes('from_address_bar');

// Only tabs a page opened (window.open, target="_blank", a middle click...). Not
// tabs.onCreated + openerTabId: Chrome also sets an opener on tabs the user opens from
// the browser (a new tab, a bookmark), and those must never be closed.
chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
  watchIfOpenedByProtectedPage(details).catch(logError);
});

// Each page the tab commits to (after any HTTP redirects) is judged. Not tabs.onUpdated:
// it cannot tell an ad script's redirect from an address the user typed.
chrome.webNavigation.onCommitted.addListener((details) => {
  const watch = suspects.get(details.tabId);
  if (!watch || details.frameId !== 0) return;
  if (startedByUser(details)) {
    forget(details.tabId);
    return;
  }
  watch.loaded = false;
  judge(details.tabId, details.url);
});

chrome.webNavigation.onCompleted.addListener((details) => {
  const watch = suspects.get(details.tabId);
  if (!watch || details.frameId !== 0) return;
  watch.loaded = true;
  judge(details.tabId, details.url);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  forget(tabId);
  closedPerOpener.delete(tabId);
});
