/*
 * Popup Shield - bookmarklet entry point.
 *
 * DuckDuckGo for Mac cannot load custom extensions, so this runs the extension's page
 * guard from a bookmark: it guards the page it is clicked on, runs the video players in a
 * sandbox and confirms with a short message. Click it once after each page load.
 */
(() => {
  'use strict';

  const ns = globalThis.__popupShield;
  try {
    delete globalThis.__popupShield;
  } catch {
    // Nothing to clean up.
  }
  if (!ns || typeof ns.createFrameSandbox !== 'function') return;

  const TOAST_ID = 'popup-shield-toast';
  const TOAST_MS = 5000;
  // Important, so the site's CSS cannot restyle the message. Opacity and transform are
  // left to `all: initial` only, because animations cannot override !important.
  const TOAST_STYLE = {
    position: 'fixed',
    top: '16px',
    right: '16px',
    'z-index': '2147483647',
    display: 'block',
    'box-sizing': 'border-box',
    'max-width': 'min(340px, calc(100vw - 32px))',
    margin: '0',
    padding: '10px 14px',
    border: '1px solid rgba(255, 255, 255, 0.35)',
    'border-radius': '10px',
    background: '#1d4ed8',
    color: '#ffffff',
    font: '600 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    'text-align': 'left',
    'box-shadow': '0 0 0 1px rgba(0, 0, 0, 0.25), 0 8px 24px rgba(0, 0, 0, 0.4)',
    'pointer-events': 'none',
  };

  /** Short fade; skipped when the user prefers reduced motion. */
  function fade(toast, keyframes, done) {
    try {
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const animation = toast.animate(keyframes, { duration: 200, easing: 'ease-out' });
        if (done) animation.onfinish = done;
        return;
      }
    } catch {
      // No animations: show and hide without them.
    }
    done?.();
  }

  const WARNING_BACKGROUND = '#b45309';

  function showToast(text, warning = false) {
    document.getElementById(TOAST_ID)?.remove();
    const toast = document.createElement('div');
    toast.id = TOAST_ID;
    toast.setAttribute('role', 'status');
    toast.textContent = text;
    toast.style.setProperty('all', 'initial');
    for (const [name, value] of Object.entries(TOAST_STYLE)) {
      toast.style.setProperty(name, value, 'important');
    }
    if (warning) toast.style.setProperty('background', WARNING_BACKGROUND, 'important');
    (document.body || document.documentElement).appendChild(toast);
    fade(toast, [
      { opacity: 0, transform: 'translateY(-6px)' },
      { opacity: 1, transform: 'none' },
    ]);
    setTimeout(() => fade(toast, [{ opacity: 1 }, { opacity: 0 }], () => toast.remove()), TOAST_MS);
  }

  /** True when window.open is the guard's own (a non-configurable accessor). */
  function openIsGuarded() {
    const desc = Object.getOwnPropertyDescriptor(window, 'open');
    return Boolean(desc && typeof desc.get === 'function' && !desc.configurable);
  }

  const sites = ns.policy.sitesForPage(location.hostname);
  const sandbox = ns.createFrameSandbox({ sites });
  const result = ns.installGuard(window, sandbox.guardOptions);
  if (!result && openIsGuarded()) {
    showToast('🛡️ Popup Shield già attivo su questa pagina');
    return;
  }
  // No result without a guarded window.open: a page script claims the guard is in place.
  const failed = result ? result.failed : ['window.open', 'click'];
  const players = sandbox.watchWindow(window);
  const detail =
    players === 0 ? '' : players === 1 ? ' · 1 player protetto' : ` · ${players} player protetti`;
  if (failed.length === 0) {
    showToast(`🛡️ Popup Shield attivo${detail}`);
  } else {
    showToast(
      `⚠️ Popup Shield attivo solo in parte: la pagina blocca ${failed.join(', ')}${detail}`,
      true,
    );
  }
})();
