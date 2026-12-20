/*
 * Popup Shield - shared policy.
 *
 * Pure decisions used by the page guard (MAIN-world content script and bookmarklet) and by
 * the background service worker. The file is valid both as a classic script and as an ES
 * module: its only effect is to define `globalThis.__popupShield.policy`.
 */
(() => {
  'use strict';

  const ns = globalThis.__popupShield || {};
  if (ns.policy) return;

  // Safe copies of built-ins, taken before any page script can replace them.
  const apply = Reflect.apply;
  const freeze = Object.freeze;
  const NativeURL = globalThis.URL;
  const urlGetter = (name) => Object.getOwnPropertyDescriptor(NativeURL.prototype, name).get;
  const URL_HOSTNAME = urlGetter('hostname');
  const URL_PROTOCOL = urlGetter('protocol');
  const URL_HREF = urlGetter('href');
  const URL_PATHNAME = urlGetter('pathname');
  const toLowerCase = String.prototype.toLowerCase;
  const trim = String.prototype.trim;
  const endsWith = String.prototype.endsWith;
  const startsWith = String.prototype.startsWith;
  const slice = String.prototype.slice;

  const CONFIG = freeze({
    // Sites to protect: their pages and every frame inside them (subdomains included).
    protectedSites: freeze(['tapemotion.com']),
    // Hosts that protected pages may still open as popups (empty: block every popup).
    allowedPopupHosts: freeze([]),
    // Captcha / bot-check frames are left alone so that verification keeps working
    // (the same list as the manifest's exclude_matches). `path`: only under that path.
    excludedFrames: freeze([
      freeze({ host: 'challenges.cloudflare.com' }),
      freeze({ host: 'hcaptcha.com' }),
      freeze({ host: 'recaptcha.net' }),
      freeze({ host: 'www.google.com', path: '/recaptcha/' }),
    ]),
    // How long the background keeps an eye on a tab opened by a protected page, at least,
    // and at most while that tab's first page is still loading (a slow redirect).
    suspectTabWatchMs: 5000,
    suspectTabMaxWatchMs: 60000,
    // A blocked window.open() returns a harmless fake window instead of null.
    decoyOnBlockedOpen: true,
  });

  const lower = (value) => (typeof value === 'string' ? apply(toLowerCase, value, []) : '');

  function parseUrl(input, base) {
    if (typeof input !== 'string') return null;
    try {
      return base === undefined ? new NativeURL(input) : new NativeURL(input, base);
    } catch {
      return null;
    }
  }

  /** A string is parsed, a real URL object is kept, anything else gives null. */
  function toUrl(url) {
    if (typeof url === 'string') return parseUrl(url);
    try {
      apply(URL_HREF, url, []); // brand check: throws unless `url` is a real URL
      return url;
    } catch {
      return null;
    }
  }

  function hostOf(url) {
    const parsed = toUrl(url);
    return parsed ? lower(apply(URL_HOSTNAME, parsed, [])) : '';
  }

  function absoluteUrl(input, base) {
    const parsed = parseUrl(input, base);
    return parsed ? apply(URL_HREF, parsed, []) : '';
  }

  function isHttpUrl(url) {
    const parsed = toUrl(url);
    if (!parsed) return false;
    const protocol = apply(URL_PROTOCOL, parsed, []);
    return protocol === 'http:' || protocol === 'https:';
  }

  function normalizeHost(host) {
    const value = lower(host);
    return apply(endsWith, value, ['.']) ? apply(slice, value, [0, -1]) : value;
  }

  function hostMatchesDomain(host, domain) {
    const h = normalizeHost(host);
    const d = normalizeHost(domain);
    if (h === '' || d === '') return false;
    return h === d || apply(endsWith, h, [`.${d}`]);
  }

  function hostInList(host, list) {
    for (let i = 0; i < list.length; i += 1) {
      if (hostMatchesDomain(host, list[i])) return true;
    }
    return false;
  }

  function isProtectedUrl(url) {
    const parsed = toUrl(url);
    return isHttpUrl(parsed) && hostInList(hostOf(parsed), CONFIG.protectedSites);
  }

  /** A captcha / bot-check frame, left alone (`url`: the frame's address). */
  function isExcludedFrameUrl(url) {
    const parsed = toUrl(url);
    if (!isHttpUrl(parsed)) return false;
    const host = hostOf(parsed);
    const path = apply(URL_PATHNAME, parsed, []);
    for (let i = 0; i < CONFIG.excludedFrames.length; i += 1) {
      const rule = CONFIG.excludedFrames[i];
      if (!hostMatchesDomain(host, rule.host)) continue;
      if (rule.path === undefined || apply(startsWith, path, [rule.path])) return true;
    }
    return false;
  }

  /** May a protected page send the user to `url` (new tab or top-level navigation)? */
  function isAllowedDestination(url, sites, base) {
    const parsed = parseUrl(url, base);
    if (!isHttpUrl(parsed)) return false;
    const host = hostOf(parsed);
    return hostInList(host, sites) || hostInList(host, CONFIG.allowedPopupHosts);
  }

  // Pages with no site of their own: from there an ad script runs outside the guard.
  const INERT_SCHEMES = freeze(['blob:', 'data:', 'about:', 'filesystem:']);

  /**
   * May the top page of a protected site go to `url` in the same tab? Within the protected
   * sites yes; to another web site or to a blob:/data:/about: page no; to mailto:, tel:
   * and other apps yes, since those do not replace the page.
   */
  function isAllowedTopNavigation(url, sites) {
    const parsed = toUrl(url);
    if (!parsed) return false;
    const protocol = lower(apply(URL_PROTOCOL, parsed, []));
    if (protocol === 'http:' || protocol === 'https:') {
      return isAllowedDestination(apply(URL_HREF, parsed, []), sites);
    }
    for (let i = 0; i < INERT_SCHEMES.length; i += 1) {
      if (protocol === INERT_SCHEMES[i]) return false;
    }
    return true;
  }

  /** May a script on a protected page open `url` as a popup? Only explicitly allowed hosts. */
  function isExplicitlyAllowedPopup(url, base) {
    const parsed = parseUrl(url, base);
    return isHttpUrl(parsed) && hostInList(hostOf(parsed), CONFIG.allowedPopupHosts);
  }

  /** Sites a bookmarklet protects: the page it runs on plus the configured ones. */
  function sitesForPage(hostname) {
    const own = lower(hostname);
    const site = apply(startsWith, own, ['www.']) ? apply(slice, own, [4]) : own;
    const sites = [];
    if (site) sites[sites.length] = site;
    for (let i = 0; i < CONFIG.protectedSites.length; i += 1) {
      sites[sites.length] = CONFIG.protectedSites[i];
    }
    return sites;
  }

  /** Host name of the top-level page a frame lives in, or '' when it cannot be known. */
  function resolveTopHost(ctx) {
    if (!ctx) return '';
    if (ctx.isTop) return lower(ctx.ownHost);
    const origins = ctx.ancestorOrigins;
    if (origins && origins.length > 0) {
      const outermost = origins[origins.length - 1];
      return outermost === 'null' ? '' : hostOf(outermost);
    }
    if (typeof ctx.sameOriginTopHost === 'string' && ctx.sameOriginTopHost !== '') {
      return lower(ctx.sameOriginTopHost);
    }
    return ctx.parentIsTop ? hostOf(ctx.referrer) : '';
  }

  function shouldGuardContext(ctx) {
    if (!ctx || isExcludedFrameUrl(ctx.ownUrl)) return false;
    return hostInList(ctx.topHost, CONFIG.protectedSites);
  }

  /** Kind of browsing context a link/form `target` points at. */
  function classifyTarget(raw) {
    const target = typeof raw === 'string' ? lower(apply(trim, raw, [])) : '';
    if (target === '' || target === '_self') return 'self';
    if (target === '_blank') return 'new';
    if (target === '_top' || target === '_unfencedtop') return 'top';
    if (target === '_parent') return 'parent';
    return 'named';
  }

  /**
   * Verdict for a link activation or form submission on a protected page.
   * Scripts may not open new tabs/windows or navigate the top page (unless the host is
   * explicitly allowed); a real user click may, but only towards the protected sites.
   */
  function decideActivation(input) {
    if (!input.opensNewContext && !input.navigatesTop) return 'allow';
    if (!input.isTrusted)
      return isExplicitlyAllowedPopup(input.url, input.base) ? 'allow' : 'block';
    return isAllowedDestination(input.url, input.sites, input.base) ? 'allow' : 'block';
  }

  function isBlankUrl(url) {
    return url === undefined || url === null || url === '' || lower(url) === 'about:blank';
  }

  /**
   * Verdict for a tab opened by a protected page, `elapsedMs` after it was created. A page
   * of a site in `guardedSites` (default: `sites`) is released as soon as it has `loaded`:
   * its own page guard then decides where it may go, and a link the user follows out of it
   * must not close the tab. Any other allowed page is released once it has `loaded` and
   * `watchMs` has passed; any page after `maxWatchMs`. Until then it may still redirect.
   */
  function decideSuspectTab(input) {
    const watchOver = input.elapsedMs >= input.watchMs;
    if (isBlankUrl(input.url)) return watchOver ? 'close' : 'wait';
    if (!isAllowedDestination(input.url, input.sites)) return 'close';
    const parsed = toUrl(input.url);
    const guarded = hostInList(hostOf(parsed), input.guardedSites ?? input.sites);
    if (guarded && input.loaded === true) return 'release';
    const settled = input.loaded === true || input.elapsedMs >= input.maxWatchMs;
    return watchOver && settled ? 'release' : 'wait';
  }

  ns.policy = freeze({
    CONFIG,
    parseUrl,
    hostOf,
    absoluteUrl,
    isHttpUrl,
    hostMatchesDomain,
    hostInList,
    isProtectedUrl,
    isExcludedFrameUrl,
    isAllowedDestination,
    isAllowedTopNavigation,
    isExplicitlyAllowedPopup,
    sitesForPage,
    resolveTopHost,
    shouldGuardContext,
    classifyTarget,
    decideActivation,
    isBlankUrl,
    decideSuspectTab,
  });
  globalThis.__popupShield = ns;
})();
