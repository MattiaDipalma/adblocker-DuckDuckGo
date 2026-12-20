/*
 * Popup Shield - content script entry (page MAIN world, every frame, document start).
 * Runs after policy.js, dom.js and guard.js; removes their global before any page
 * script can see it, then guards this frame if it belongs to a protected page.
 */
(() => {
  'use strict';

  const ns = globalThis.__popupShield;
  try {
    delete globalThis.__popupShield;
  } catch {
    // Nothing to clean up.
  }
  if (!ns || typeof ns.installGuard !== 'function') return;
  if (ns.shouldGuardWindow(window)) {
    ns.installGuard(window, { sites: ns.policy.CONFIG.protectedSites });
  }
})();
