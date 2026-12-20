/*
 * Popup Shield - bookmarklet: runs the video players in a sandbox.
 *
 * A bookmarklet runs only in the top page, so it cannot reach the scripts of a player
 * served by another site. It can, however, have the browser run that player in a sandbox
 * without `allow-popups` and `allow-top-navigation`: the player keeps its scripts, cookies,
 * forms and fullscreen, but can no longer open tabs or send the page elsewhere. The flags
 * only apply to a new browsing context, so each frame restarts once.
 * Frames are caught as the page adds them (through the guard's onFrame hook) and by a
 * MutationObserver on each document and shadow root. Empty frames get the sandbox before
 * the page points them anywhere; `<object>`/`<embed>` documents become sandboxed iframes.
 * A frame whose sandbox the page keeps taking off is removed after a few restarts.
 * Defines `globalThis.__popupShield.createFrameSandbox`.
 */
(() => {
  'use strict';

  const ns = globalThis.__popupShield;
  if (!ns?.dom || !ns.installGuard || ns.createFrameSandbox) return;
  const P = ns.policy;
  const D = ns.dom;
  const { call, read, N } = D;

  const getter = (proto, name) => Object.getOwnPropertyDescriptor(proto, name)?.get;
  const IFRAME_SRC = getter(HTMLIFrameElement.prototype, 'src');
  const SHADOW_ROOT = getter(Element.prototype, 'shadowRoot');
  const NEXT_SIBLING = getter(Node.prototype, 'nextSibling');
  const INSERT_BEFORE = Node.prototype.insertBefore;
  const REPLACE_CHILD = Node.prototype.replaceChild;
  const SET_ATTRIBUTE = Element.prototype.setAttribute;
  const CREATE_ELEMENT = Document.prototype.createElement;
  const NativeMutationObserver = MutationObserver;
  const NativeWeakSet = WeakSet;
  const NativeWeakMap = WeakMap;
  const WEAKMAP_GET = WeakMap.prototype.get;
  const WEAKMAP_SET = WeakMap.prototype.set;
  const REMOVE_CHILD = Node.prototype.removeChild;
  const WEAKSET_ADD = WeakSet.prototype.add;
  const WEAKSET_HAS = WeakSet.prototype.has;
  const OBSERVE = MutationObserver.prototype.observe;
  const split = String.prototype.split;
  const trim = String.prototype.trim;
  const toLowerCase = String.prototype.toLowerCase;
  const startsWith = String.prototype.startsWith;

  // What a sandboxed player may still do. Left out on purpose: allow-popups and
  // allow-top-navigation (the ads), allow-modals (alert/confirm scams). A plain string:
  // building it with Array.prototype.join would let the page slip a token in.
  const SANDBOX =
    'allow-scripts allow-same-origin allow-forms allow-presentation allow-pointer-lock ' +
    'allow-orientation-lock allow-storage-access-by-user-activation';
  // Tokens that would let a sandboxed frame open tabs or move the page.
  const ESCAPES = Object.freeze([
    'allow-popups',
    'allow-popups-to-escape-sandbox',
    'allow-top-navigation',
    'allow-top-navigation-by-user-activation',
    'allow-top-navigation-to-custom-protocols',
  ]);
  const FRAMES = 'iframe, object, embed';
  const WATCHED_ATTRIBUTES = Object.freeze(['src', 'srcdoc', 'sandbox', 'data', 'type']);
  // Restarts allowed per frame: a page that keeps taking the sandbox off loses the frame.
  const MAX_RESTARTS = 3;
  // <object>/<embed> types that cannot hold a document (and so cannot run a script).
  const MEDIA_TYPES = Object.freeze(['image/', 'video/', 'audio/', 'application/pdf']);
  // Attributes an <object>/<embed> passes on to the iframe that replaces it.
  const KEPT_ATTRIBUTES = Object.freeze(['id', 'class', 'style', 'width', 'height', 'title']);

  const lower = (text) => call(toLowerCase, typeof text === 'string' ? text : '');
  const tagOf = (node) => (D.isElement(node) ? read(N.localName, node) : '');
  const isFrameTag = (tag) => tag === 'iframe' || tag === 'object' || tag === 'embed';
  const isEscape = (token) => {
    for (let i = 0; i < ESCAPES.length; i += 1) if (ESCAPES[i] === token) return true;
    return false;
  };

  function tokensOf(value) {
    const text = lower(call(trim, typeof value === 'string' ? value : ''));
    if (text === '') return [];
    const parts = call(split, text, /\s+/);
    const tokens = [];
    for (let i = 0; i < parts.length; i += 1) tokens[tokens.length] = parts[i];
    return tokens;
  }

  /** The site's own sandbox without the escapes, or ours when the frame has none. */
  function safeSandbox(frame) {
    if (!call(N.hasAttribute, frame, 'sandbox')) return SANDBOX;
    let kept = '';
    const tokens = tokensOf(call(N.getAttribute, frame, 'sandbox'));
    for (let i = 0; i < tokens.length; i += 1) {
      if (!isEscape(tokens[i])) kept = kept === '' ? tokens[i] : `${kept} ${tokens[i]}`;
    }
    return kept;
  }

  function hasSafeSandbox(frame) {
    if (!call(N.hasAttribute, frame, 'sandbox')) return false;
    const tokens = tokensOf(call(N.getAttribute, frame, 'sandbox'));
    for (let i = 0; i < tokens.length; i += 1) {
      if (isEscape(tokens[i])) return false;
    }
    return true;
  }

  /** Frames not loaded from anywhere yet (about:blank, srcdoc, javascript:). */
  function isUnloaded(frame, url) {
    if (call(N.hasAttribute, frame, 'srcdoc') || url === '') return true;
    const scheme = call(split, lower(url), ':')[0];
    return scheme === 'about' || scheme === 'javascript';
  }

  /**
   * Restarts the frame so that its sandbox applies. Putting the same element back in place
   * gives it a new browsing context, created with the sandbox. A reload is not enough:
   * Chromium fixes the flags when a navigation starts and drops a same-URL reload while
   * the first load is still running. The site keeps its reference to the element.
   */
  function restart(env, frame) {
    const parent = read(N.parentNode, frame);
    if (!parent) return;
    const count = (call(WEAKMAP_GET, env.restarts, frame) ?? 0) + 1;
    call(WEAKMAP_SET, env.restarts, frame, count);
    if (count > MAX_RESTARTS) {
      // The page puts the escapes back each time: rather no player than one with popups.
      call(REMOVE_CHILD, parent, frame);
      D.report('player removed (it refuses the sandbox)', read(IFRAME_SRC, frame) ?? '');
      return;
    }
    call(INSERT_BEFORE, parent, frame, read(NEXT_SIBLING, frame));
  }

  /**
   * Each document a frame loads in the page's own origin gets the page guard and has its
   * frames watched. (Chromium may keep the window of a frame's first document for the
   * next one, so the guard may already be there while the document is new.)
   */
  function guardSameOrigin(env, frame) {
    const adopt = () => {
      const child = read(N.iframeWindow, frame);
      if (!child) return;
      try {
        ns.installGuard(child, env.guardOptions);
        watchDocument(env, child);
      } catch {
        // Another site's document: the sandbox is all it gets.
      }
    };
    if (!call(WEAKSET_HAS, env.adopted, frame)) {
      call(WEAKSET_ADD, env.adopted, frame);
      call(N.addEventListener, frame, 'load', adopt, false);
    }
    adopt();
  }

  /** Whether an <object>/<embed> of this type shows media only (an image, a video...). */
  function isMediaType(type) {
    if (type === 'image/svg+xml') return false; // an SVG document can run scripts
    for (let i = 0; i < MEDIA_TYPES.length; i += 1) {
      if (call(startsWith, type, MEDIA_TYPES[i])) return true;
    }
    return false;
  }

  /**
   * An <object>/<embed> that may show a document (a page, an SVG, from any site or a
   * blob:/data: address) becomes a sandboxed iframe: it would otherwise run with neither
   * the sandbox nor the page guard.
   */
  function replaceEmbedded(env, el) {
    const tag = tagOf(el);
    const raw = call(N.getAttribute, el, tag === 'object' ? 'data' : 'src') ?? '';
    const type = lower(call(N.getAttribute, el, 'type') ?? '');
    if (call(trim, raw) === '' || isMediaType(type)) return false;
    const url = P.absoluteUrl(raw, read(N.baseURI, el));
    if (url === '' || P.isExcludedFrameUrl(url)) return false;
    const parent = read(N.parentNode, el);
    const doc = read(N.ownerDocument, el);
    if (!parent || !doc) return false;
    const frame = call(CREATE_ELEMENT, doc, 'iframe');
    for (let i = 0; i < KEPT_ATTRIBUTES.length; i += 1) {
      const value = call(N.getAttribute, el, KEPT_ATTRIBUTES[i]);
      if (value !== null) call(SET_ATTRIBUTE, frame, KEPT_ATTRIBUTES[i], value);
    }
    call(SET_ATTRIBUTE, frame, 'sandbox', SANDBOX);
    call(SET_ATTRIBUTE, frame, 'src', url);
    call(REPLACE_CHILD, parent, frame, el);
    guardSameOrigin(env, frame);
    D.report('player in sandbox', url);
    return true;
  }

  /** Returns true when the frame now runs (or will run) a player in a safe sandbox. */
  function protectFrame(env, frame) {
    if (!read(N.isConnected, frame)) return false;
    const tag = tagOf(frame);
    if (tag === 'object' || tag === 'embed') return replaceEmbedded(env, frame);
    if (tag !== 'iframe') return false;
    const url = read(IFRAME_SRC, frame) ?? '';
    if (isUnloaded(frame, url)) {
      // The sandbox applies to wherever the page sends the frame next (a script, a link
      // target): the document it shows now stays as it is, with the page guard.
      if (!hasSafeSandbox(frame)) call(SET_ATTRIBUTE, frame, 'sandbox', safeSandbox(frame));
      guardSameOrigin(env, frame);
      return false;
    }
    if (P.isExcludedFrameUrl(url)) return false; // captcha / bot checks
    if (!hasSafeSandbox(frame)) {
      call(SET_ATTRIBUTE, frame, 'sandbox', safeSandbox(frame));
      D.report('player in sandbox', url);
      restart(env, frame);
    }
    guardSameOrigin(env, frame); // a frame of the site itself also gets the guard
    return true;
  }

  function protectSafely(env, frame) {
    try {
      return protectFrame(env, frame);
    } catch {
      return false; // one odd frame must not stop the others
    }
  }

  /** Protects the frames under `root` (a document, an element or a shadow root). */
  function protectTree(env, root) {
    let count = 0;
    if (isFrameTag(tagOf(root)) && protectSafely(env, root)) count += 1;
    const type = read(N.nodeType, root);
    let frames = [];
    if (type === 1) frames = call(N.elementQuerySelectorAll, root, FRAMES);
    else if (type === 11) frames = call(N.fragmentQuerySelectorAll, root, FRAMES);
    else if (type === 9) frames = call(N.querySelectorAll, root, FRAMES);
    for (let i = 0; i < frames.length; i += 1) {
      if (protectSafely(env, frames[i])) count += 1;
    }
    return count;
  }

  function onMutations(env, records) {
    for (let i = 0; i < records.length; i += 1) {
      const record = records[i];
      if (record.type === 'attributes') {
        if (isFrameTag(tagOf(record.target))) protectSafely(env, record.target);
        continue;
      }
      const added = record.addedNodes;
      for (let j = 0; j < added.length; j += 1) protectTree(env, added[j]);
    }
  }

  /** Watches `root` (a document or shadow root) and the open shadow roots inside it. */
  function watchRoot(env, root) {
    if (!root || call(WEAKSET_HAS, env.watched, root)) return 0;
    call(WEAKSET_ADD, env.watched, root);
    const observer = new NativeMutationObserver((records) => onMutations(env, records));
    call(OBSERVE, observer, root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: WATCHED_ATTRIBUTES,
    });
    let count = protectTree(env, root);
    const type = read(N.nodeType, root);
    const all =
      type === 9
        ? call(N.querySelectorAll, root, '*')
        : call(N.fragmentQuerySelectorAll, root, '*');
    for (let i = 0; i < all.length; i += 1) {
      const shadow = read(SHADOW_ROOT, all[i]);
      if (shadow) count += watchRoot(env, shadow);
    }
    return count;
  }

  // window.document cannot be redefined by the page ([LegacyUnforgeable]).
  const watchDocument = (env, win) => watchRoot(env, win.document);

  /**
   * The sandbox for one page. `guardOptions()` returns the options to give installGuard
   * (so the frames the page adds reach the sandbox at once); `watchWindow(win)` protects
   * the frames of `win` from now on and returns how many players it sandboxed.
   */
  function createFrameSandbox(options) {
    const sites = options?.sites ?? P.CONFIG.protectedSites;
    const env = {
      adopted: new NativeWeakSet(),
      watched: new NativeWeakSet(),
      restarts: new NativeWeakMap(),
    };
    env.guardOptions = {
      sites,
      onFrame: (frame) => protectSafely(env, frame),
      onShadowRoot: (root) => watchRoot(env, root),
    };
    return {
      guardOptions: env.guardOptions,
      watchWindow: (win) => watchDocument(env, win),
    };
  }

  ns.createFrameSandbox = createFrameSandbox;
})();
