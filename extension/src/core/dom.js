/*
 * Popup Shield - DOM helpers for the page guard (classic script, page MAIN world).
 *
 * Keeps safe references to DOM built-ins taken before page scripts run, and uses them to
 * find the link or form behind a click and where it would navigate. Defines
 * `globalThis.__popupShield.dom`.
 */
(() => {
  'use strict';

  const ns = globalThis.__popupShield;
  if (!ns || ns.dom || typeof Element !== 'function') return;
  const P = ns.policy;

  const apply = Reflect.apply;
  const reflectGet = Reflect.get;
  const hasOwn = Object.hasOwn;
  const freeze = Object.freeze;
  const NativeProxy = Proxy;
  const getter = (proto, name) => {
    const desc = proto ? Object.getOwnPropertyDescriptor(proto, name) : undefined;
    return desc ? desc.get : undefined;
  };
  const protoOf = (name) => {
    const ctor = globalThis[name];
    return typeof ctor === 'function' ? ctor.prototype : null;
  };
  const parseNumber = Number.parseFloat;
  const isNumber = (value) => !Number.isNaN(value);
  const indexOf = String.prototype.indexOf;
  const slice = String.prototype.slice;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';
  const CONSOLE = console;

  const N = freeze({
    getAttribute: Element.prototype.getAttribute,
    getAttributeNS: Element.prototype.getAttributeNS,
    hasAttribute: Element.prototype.hasAttribute,
    hasAttributeNS: Element.prototype.hasAttributeNS,
    removeAttribute: Element.prototype.removeAttribute,
    getBoundingClientRect: Element.prototype.getBoundingClientRect,
    getRootNode: Node.prototype.getRootNode,
    contains: Node.prototype.contains,
    elementFromPoint: Document.prototype.elementFromPoint,
    shadowElementFromPoint: protoOf('ShadowRoot')?.elementFromPoint,
    querySelector: Document.prototype.querySelector,
    querySelectorAll: Document.prototype.querySelectorAll,
    elementQuerySelectorAll: Element.prototype.querySelectorAll,
    fragmentQuerySelectorAll: DocumentFragment.prototype.querySelectorAll,
    composedPath: Event.prototype.composedPath,
    preventDefault: Event.prototype.preventDefault,
    addEventListener: EventTarget.prototype.addEventListener,
    removeEventListener: EventTarget.prototype.removeEventListener,
    setProperty: CSSStyleDeclaration.prototype.setProperty,
    getPropertyValue: CSSStyleDeclaration.prototype.getPropertyValue,
    getComputedStyle: window.getComputedStyle,
    createHTMLDocument: DOMImplementation.prototype.createHTMLDocument,
    bind: Function.prototype.bind,
    info: CONSOLE.info,
    localName: getter(Element.prototype, 'localName'),
    namespaceURI: getter(Element.prototype, 'namespaceURI'),
    nodeType: getter(Node.prototype, 'nodeType'),
    parentNode: getter(Node.prototype, 'parentNode'),
    nextSibling: getter(Node.prototype, 'nextSibling'),
    previousSibling: getter(Node.prototype, 'previousSibling'),
    firstChild: getter(Node.prototype, 'firstChild'),
    lastChild: getter(Node.prototype, 'lastChild'),
    isConnected: getter(Node.prototype, 'isConnected'),
    ownerDocument: getter(Node.prototype, 'ownerDocument'),
    baseURI: getter(Node.prototype, 'baseURI'),
    shadowHost: getter(ShadowRoot.prototype, 'host'),
    defaultView: getter(Document.prototype, 'defaultView'),
    implementation: getter(Document.prototype, 'implementation'),
    htmlStyle: getter(HTMLElement.prototype, 'style'),
    svgStyle: getter(typeof SVGElement === 'function' ? SVGElement.prototype : null, 'style'),
    eventType: getter(Event.prototype, 'type'),
    eventTarget: getter(Event.prototype, 'target'),
    eventPhase: getter(Event.prototype, 'eventPhase'),
    currentTarget: getter(Event.prototype, 'currentTarget'),
    detail: getter(UIEvent.prototype, 'detail'),
    cancelable: getter(Event.prototype, 'cancelable'),
    defaultPrevented: getter(Event.prototype, 'defaultPrevented'),
    // Navigation API (absent in older engines: the getters are then undefined).
    hashChange: getter(protoOf('NavigateEvent'), 'hashChange'),
    navigationType: getter(protoOf('NavigateEvent'), 'navigationType'),
    destination: getter(protoOf('NavigateEvent'), 'destination'),
    destinationUrl: getter(protoOf('NavigationDestination'), 'url'),
    downloadRequest: getter(protoOf('NavigateEvent'), 'downloadRequest'),
    windowName: getter(window, 'name'),
    innerWidth: getter(window, 'innerWidth'),
    innerHeight: getter(window, 'innerHeight'),
    iframeWindow: getter(HTMLIFrameElement.prototype, 'contentWindow'),
    frameWindow: getter(protoOf('HTMLFrameElement'), 'contentWindow'),
    objectWindow: getter(HTMLObjectElement.prototype, 'contentWindow'),
    button: getter(MouseEvent.prototype, 'button'),
    clientX: getter(MouseEvent.prototype, 'clientX'),
    clientY: getter(MouseEvent.prototype, 'clientY'),
    ctrlKey: getter(MouseEvent.prototype, 'ctrlKey'),
    metaKey: getter(MouseEvent.prototype, 'metaKey'),
    shiftKey: getter(MouseEvent.prototype, 'shiftKey'),
    submitter: getter(
      typeof SubmitEvent === 'function' ? SubmitEvent.prototype : null,
      'submitter',
    ),
    anchorHref: getter(HTMLAnchorElement.prototype, 'href'),
    areaHref: getter(HTMLAreaElement.prototype, 'href'),
    formAction: getter(HTMLFormElement.prototype, 'action'),
    buttonFormAction: getter(HTMLButtonElement.prototype, 'formAction'),
    inputFormAction: getter(HTMLInputElement.prototype, 'formAction'),
    buttonForm: getter(HTMLButtonElement.prototype, 'form'),
    inputForm: getter(HTMLInputElement.prototype, 'form'),
    buttonType: getter(HTMLButtonElement.prototype, 'type'),
    inputType: getter(HTMLInputElement.prototype, 'type'),
  });

  /** Reads a native getter; undefined when `self` is not of the expected type. */
  function read(nativeGetter, self) {
    if (!nativeGetter || self === null || typeof self !== 'object') return undefined;
    try {
      return apply(nativeGetter, self, []);
    } catch {
      return undefined;
    }
  }

  const call = (fn, self, ...args) => apply(fn, self, args);
  const isElement = (node) => read(N.nodeType, node) === 1;
  const localNameOf = (el) => read(N.localName, el);
  const isSvg = (el) => read(N.namespaceURI, el) === SVG_NS;

  function isLinkElement(node) {
    if (!isElement(node)) return false;
    const name = localNameOf(node);
    if (name !== 'a' && name !== 'area') return false;
    return call(N.hasAttribute, node, 'href') || call(N.hasAttributeNS, node, XLINK_NS, 'href');
  }

  /** The link that activating `node` would follow (walking up through shadow hosts). */
  function findLinkFrom(node) {
    let current = node;
    for (let hops = 0; current && hops < 128; hops += 1) {
      if (isLinkElement(current)) return current;
      current = read(N.parentNode, current) || read(N.shadowHost, current) || null;
    }
    return null;
  }

  function findLinkInPath(event) {
    let path;
    try {
      path = apply(N.composedPath, event, []);
    } catch {
      return null;
    }
    for (let i = 0; i < path.length; i += 1) {
      if (isLinkElement(path[i])) return path[i];
    }
    return null;
  }

  function linkUrl(link) {
    if (!isSvg(link)) {
      const href = read(localNameOf(link) === 'area' ? N.areaHref : N.anchorHref, link);
      if (typeof href === 'string') return href;
    }
    const raw =
      call(N.getAttribute, link, 'href') ?? call(N.getAttributeNS, link, XLINK_NS, 'href');
    return P.absoluteUrl(raw ?? '', read(N.baseURI, link));
  }

  function baseTargetOf(doc) {
    const base = doc ? call(N.querySelector, doc, 'base[target]') : null;
    return base ? (call(N.getAttribute, base, 'target') ?? '') : '';
  }

  function linkTarget(link) {
    const own = call(N.getAttribute, link, 'target');
    return own ?? baseTargetOf(read(N.ownerDocument, link));
  }

  /** `{ form, submitter }` when `el` is a submit button that belongs to a form. */
  function submitButtonInfo(el) {
    const name = localNameOf(el);
    if (name === 'button' && read(N.buttonType, el) === 'submit') {
      const form = read(N.buttonForm, el);
      return form ? { form, submitter: el } : null;
    }
    const type = name === 'input' ? read(N.inputType, el) : '';
    if (type === 'submit' || type === 'image') {
      const form = read(N.inputForm, el);
      return form ? { form, submitter: el } : null;
    }
    return null;
  }

  /** Where a form submission would go: `{ target, url }`, honouring formtarget/formaction. */
  function formSubmission(form, submitter) {
    const viaButton = isElement(submitter);
    const target =
      viaButton && call(N.hasAttribute, submitter, 'formtarget')
        ? call(N.getAttribute, submitter, 'formtarget')
        : (call(N.getAttribute, form, 'target') ?? baseTargetOf(read(N.ownerDocument, form)));
    let url = read(N.formAction, form);
    if (viaButton && call(N.hasAttribute, submitter, 'formaction')) {
      const isButton = localNameOf(submitter) === 'button';
      url = read(isButton ? N.buttonFormAction : N.inputFormAction, submitter);
    }
    return { target: target ?? '', url: typeof url === 'string' ? url : '' };
  }

  /**
   * A click that asks for a new tab (Cmd/Ctrl/Shift or middle button). Synthetic clicks
   * count too: Chromium opens a tab for those as well.
   */
  function wantsNewTab(event) {
    if (!event) return false;
    const pressed = (key) => read(key, event) === true;
    return (
      pressed(N.ctrlKey) || pressed(N.metaKey) || pressed(N.shiftKey) || read(N.button, event) === 1
    );
  }

  /** The browsing-context name of a frame's window, or undefined when it is cross-origin. */
  function frameWindowName(frame) {
    const child = read(N.iframeWindow, frame) || read(N.frameWindow, frame);
    if (!child) return null;
    return read(N.windowName, child);
  }

  /**
   * Whether `name` (a link/form target) reaches a frame of `win`'s document: 'match' when a
   * same-origin frame really has that name, 'unverifiable' when only a cross-origin frame's
   * name attribute says so (its real name cannot be read), 'none' otherwise (a new window).
   * The attribute alone is not enough: a page can rename a frame through its window.
   */
  function namedFrameState(win, name) {
    if (!name) return 'none';
    let state = 'none';
    try {
      const frames = call(N.querySelectorAll, win.document, 'iframe, frame');
      for (let i = 0; i < frames.length; i += 1) {
        const actual = frameWindowName(frames[i]);
        if (actual === name) return 'match';
        if (actual === undefined && call(N.getAttribute, frames[i], 'name') === name) {
          state = 'unverifiable';
        }
      }
    } catch {
      return 'none';
    }
    return state;
  }

  const windowOf = (doc) => read(N.defaultView, doc) || null;

  /** The area of `win`'s viewport (read with the native getters: a page can replace them). */
  function viewportArea(win) {
    const width = read(N.innerWidth, win) ?? win.innerWidth;
    const height = read(N.innerHeight, win) ?? win.innerHeight;
    return width * height;
  }

  /** Positioned element covering at least a quarter of its viewport. */
  function looksLikeOverlay(el) {
    const win = windowOf(read(N.ownerDocument, el));
    if (!win) return false;
    try {
      const style = apply(N.getComputedStyle, win, [el]);
      const position = call(N.getPropertyValue, style, 'position');
      if (position !== 'absolute' && position !== 'fixed') return false;
      const rect = call(N.getBoundingClientRect, el);
      return rect.width * rect.height >= 0.25 * viewportArea(win);
    } catch {
      return false;
    }
  }

  /** The opacity a computed `filter` value gives (its opacity() functions multiplied). */
  function filterOpacity(filter) {
    let opacity = 1;
    let from = 0;
    for (let hops = 0; hops < 16; hops += 1) {
      const start = call(indexOf, filter, 'opacity(', from);
      if (start < 0) break;
      const end = call(indexOf, filter, ')', start);
      if (end < 0) break;
      const arg = call(slice, filter, start + 8, end);
      const value = parseNumber(arg);
      if (isNumber(value)) opacity *= call(indexOf, arg, '%') >= 0 ? value / 100 : value;
      from = end;
    }
    return opacity;
  }

  /** Whether an element with this computed style shows nothing (or next to nothing). */
  function isTransparent(style) {
    if (Number(call(N.getPropertyValue, style, 'opacity')) < 0.1) return true;
    if (call(N.getPropertyValue, style, 'visibility') === 'hidden') return true;
    const filter = call(N.getPropertyValue, style, 'filter');
    return typeof filter === 'string' && filter !== 'none' && filterOpacity(filter) < 0.1;
  }

  /**
   * An ad link or button in disguise: a layer over the page (positioned, or simply as big
   * as half the viewport), or one that is (nearly) transparent, itself or through any
   * element around it, shadow hosts included.
   */
  function isHiddenOrOverlay(el) {
    if (looksLikeOverlay(el)) return true;
    const win = windowOf(read(N.ownerDocument, el));
    if (!win) return false;
    try {
      const rect = call(N.getBoundingClientRect, el);
      if (rect.width * rect.height >= 0.5 * viewportArea(win)) return true;
      let current = el;
      for (let hops = 0; current && hops < 64; hops += 1) {
        if (isElement(current) && isTransparent(apply(N.getComputedStyle, win, [current]))) {
          return true;
        }
        current = read(N.parentNode, current) || read(N.shadowHost, current) || null;
      }
      return false;
    } catch {
      return true; // a page that breaks these built-ins gets no benefit of the doubt
    }
  }

  /** Whether `el` (or something inside it) is what the user sees at (`x`, `y`). */
  function isUnderPointer(el, x, y) {
    if (localNameOf(el) === 'area') return true; // an image map: the image is hit instead
    try {
      const root = call(N.getRootNode, el);
      const fromPoint =
        read(N.nodeType, root) === 9 ? N.elementFromPoint : N.shadowElementFromPoint;
      const hit = call(fromPoint, root, x, y);
      return Boolean(hit) && (hit === el || call(N.contains, el, hit));
    } catch {
      return false;
    }
  }

  function disablePointerEvents(el) {
    const style = read(N.htmlStyle, el) || read(N.svgStyle, el);
    if (style) call(N.setProperty, style, 'pointer-events', 'none', 'important');
  }

  /**
   * After blocking a real click on an invisible ad layer, let later clicks reach the player.
   * A small link (say, in a cookie dialog) is left alone, and so is the dialog around it.
   */
  function neutralizeOverlay(link) {
    if (!looksLikeOverlay(link)) return;
    disablePointerEvents(link);
    call(N.removeAttribute, link, 'href');
    call(N.removeAttribute, link, 'target');
    let root = call(N.getRootNode, link);
    for (let hops = 0; hops < 16; hops += 1) {
      const host = read(N.shadowHost, root);
      if (!host) return;
      if (looksLikeOverlay(host)) disablePointerEvents(host);
      root = call(N.getRootNode, host);
    }
  }

  const noop = () => undefined;
  const ignoreWrites = { set: () => true, defineProperty: () => true, deleteProperty: () => true };
  const DECOY_NOOPS = freeze([
    'focus',
    'blur',
    'postMessage',
    'print',
    'stop',
    'moveTo',
    'moveBy',
    'resizeTo',
    'resizeBy',
    'scrollTo',
    'scrollBy',
    'addEventListener',
    'removeEventListener',
  ]);

  function fakeLocation() {
    return {
      get href() {
        return 'about:blank';
      },
      set href(_url) {},
      assign: noop,
      replace: noop,
      reload: noop,
      toString: () => 'about:blank',
    };
  }

  /** A document that swallows write()/open() and otherwise behaves like an empty page. */
  function decoyDocument(win, location) {
    let real = null;
    const overrides = { write: noop, writeln: noop, close: noop, location };
    const proxy = new NativeProxy(
      {},
      {
        ...ignoreWrites,
        get(_target, prop) {
          if (prop === 'open') return () => proxy;
          if (hasOwn(overrides, prop)) return overrides[prop];
          real ??= apply(N.createHTMLDocument, read(N.implementation, win.document), ['']);
          const value = reflectGet(real, prop);
          return typeof value === 'function' ? apply(N.bind, value, [real]) : value;
        },
      },
    );
    return proxy;
  }

  /** Stand-in for a blocked popup, so ad scripts believe it opened and stop retrying. */
  function makeDecoyWindow(win) {
    let closed = false;
    const location = fakeLocation();
    const decoy = {
      get closed() {
        return closed;
      },
      close: () => {
        closed = true;
      },
      get location() {
        return location;
      },
      document: decoyDocument(win, location),
      opener: null,
      name: '',
      length: 0,
      dispatchEvent: () => true,
    };
    for (let i = 0; i < DECOY_NOOPS.length; i += 1) decoy[DECOY_NOOPS[i]] = noop;
    const proxy = new NativeProxy(decoy, ignoreWrites);
    decoy.window = proxy;
    decoy.self = proxy;
    decoy.top = proxy;
    decoy.parent = proxy;
    decoy.frames = proxy;
    return proxy;
  }

  /** Facts about a window needed to tell which top-level page it belongs to. */
  function frameContext(win) {
    const loc = win.location;
    const ctx = {
      isTop: win === win.top,
      ownHost: loc.hostname,
      ownUrl: loc.href,
      parentIsTop: false,
      referrer: '',
    };
    const origins = loc.ancestorOrigins;
    if (origins) {
      ctx.ancestorOrigins = [];
      for (let i = 0; i < origins.length; i += 1) ctx.ancestorOrigins[i] = origins[i];
    }
    if (ctx.isTop) return ctx;
    try {
      ctx.parentIsTop = win.parent === win.top;
      ctx.referrer = win.document.referrer;
      if (!origins) ctx.sameOriginTopHost = win.top.location.hostname;
    } catch {
      // Cross-origin top without ancestorOrigins: the referrer is all we have.
    }
    return ctx;
  }

  function report(kind, url) {
    try {
      apply(N.info, CONSOLE, ['[Popup Shield] bloccato:', kind, url]);
    } catch {
      // Logging must never break the page.
    }
  }

  ns.dom = freeze({
    apply,
    call,
    read,
    N,
    isElement,
    findLinkFrom,
    findLinkInPath,
    linkUrl,
    linkTarget,
    submitButtonInfo,
    formSubmission,
    wantsNewTab,
    namedFrameState,
    isHiddenOrOverlay,
    isUnderPointer,
    windowOf,
    neutralizeOverlay,
    makeDecoyWindow,
    frameContext,
    report,
    isClick: (event) => read(N.eventType, event) === 'click',
    isForm: (node) => isElement(node) && localNameOf(node) === 'form',
  });
})();
