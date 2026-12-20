/*
 * Popup Shield - page guard (classic script, page MAIN world).
 *
 * installGuard(win) stops the ways a script can open a new tab or popup window, or send
 * the top page elsewhere: window.open, document.open(url, name, features), link and form
 * activation (real or scripted), pristine copies of those APIs taken from fresh iframes,
 * and links hidden in closed shadow roots. The page's own click handlers still run: the
 * guard only cancels the navigation. Defines `installGuard` and `shouldGuardWindow` on
 * `globalThis.__popupShield`.
 */
(() => {
  'use strict';

  const ns = globalThis.__popupShield;
  if (!ns?.dom || ns.installGuard) return;
  const P = ns.policy;
  const D = ns.dom;
  const { apply, call, read, N } = D;
  const defineProperty = Object.defineProperty;
  const getOwnDescriptor = Object.getOwnPropertyDescriptor;
  const hasOwn = Object.hasOwn;
  const NativeProxy = Proxy;
  const MARK = Symbol.for('popup-shield.guard');
  const ACTIVATION_EVENTS = Object.freeze(['pointerdown', 'click', 'auxclick', 'submit']);
  // Attributes that change where a link or form goes.
  const REWRITES = Object.freeze([
    'href',
    'target',
    'action',
    'method',
    'formaction',
    'formtarget',
  ]);
  const VETTED_MS = 5000;
  // A click that leaves the site counts as the user's only if the button went down on the
  // same link, pointing to the same site, at most this long before.
  const PRESS_MS = 10000;
  const now = Date.now;
  const toLower = String.prototype.toLowerCase;
  const startsWith = String.prototype.startsWith;
  const NativeMutationObserver = MutationObserver;
  const COMPOSED = Object.freeze({ composed: true });
  const OBSERVE = MutationObserver.prototype.observe;
  const DISCONNECT = MutationObserver.prototype.disconnect;

  /** Replaces a method with a Proxy of the original, so it still looks native. */
  function wrapMethod(target, name, handler) {
    const desc = target ? getOwnDescriptor(target, name) : undefined;
    if (!desc || typeof desc.value !== 'function') return;
    const apply_ = (fn, self, args) => handler(fn, self, args);
    defineProperty(target, name, {
      ...desc,
      value: new NativeProxy(desc.value, { apply: apply_ }),
    });
  }

  function wrapSetter(target, name, handler) {
    const desc = target ? getOwnDescriptor(target, name) : undefined;
    if (!desc || typeof desc.set !== 'function') return;
    const apply_ = (fn, self, args) => handler(fn, self, args);
    defineProperty(target, name, { ...desc, set: new NativeProxy(desc.set, { apply: apply_ }) });
  }

  function wrapGetter(target, name, handler) {
    const desc = target ? getOwnDescriptor(target, name) : undefined;
    if (!desc || typeof desc.get !== 'function') return;
    const apply_ = (fn, self, args) => handler(fn, self, args);
    defineProperty(target, name, { ...desc, get: new NativeProxy(desc.get, { apply: apply_ }) });
  }

  function stringArg(value) {
    if (typeof value === 'string') return value;
    if (value === undefined || value === null) return '';
    try {
      return `${value}`;
    } catch {
      return '';
    }
  }

  const baseOf = (win) => {
    try {
      return win.document.baseURI;
    } catch {
      return undefined;
    }
  };

  /**
   * Verdict for following `url` in `rawTarget`. `leavesTopPage`: the top page would go
   * somewhere it may not, in the same tab (the navigation guard has the last word).
   */
  function verdictFor(env, rawTarget, url, event) {
    const kind = P.classifyTarget(rawTarget);
    const isTrusted = Boolean(event && event.isTrusted === true);
    let opensNewContext = kind === 'new' || D.wantsNewTab(event);
    let unverifiedFrame = false;
    if (kind === 'named' && !opensNewContext) {
      const state = D.namedFrameState(env.win, rawTarget);
      // A cross-origin frame may have renamed itself (the link would then open a new tab):
      // a script gets no benefit of the doubt, a real click only on a visible link.
      unverifiedFrame = state === 'unverifiable' && !P.isAllowedDestination(url, env.sites);
      opensNewContext = state === 'none' || (unverifiedFrame && !isTrusted);
    }
    const navigatesTop = !env.isTop && (kind === 'top' || (kind === 'parent' && env.parentIsTop));
    const leavesTopPage =
      env.isTop &&
      !opensNewContext &&
      kind !== 'named' &&
      !P.isAllowedTopNavigation(url, env.sites);
    const input = {
      __proto__: null,
      isTrusted,
      opensNewContext,
      navigatesTop,
      url,
      base: undefined,
      sites: env.sites,
    };
    const needsUserCheck = leavesTopPage || (unverifiedFrame && isTrusted);
    return { verdict: P.decideActivation(input), leavesTopPage, needsUserCheck };
  }

  /** A link activation or form submission being checked: `event` is null for form.submit(). */
  function newRecord(event, kind, element, submitter) {
    const trusted = Boolean(event && event.isTrusted === true);
    return { __proto__: null, event, kind, element, submitter, trusted, url: undefined };
  }

  function destinationOf(record) {
    if (record.kind === 'link') {
      return { target: D.linkTarget(record.element), url: D.linkUrl(record.element) };
    }
    return D.formSubmission(record.element, record.submitter);
  }

  /** The user clicked a visible link out of the site: let the navigation guard allow it. */
  function vet(env, url) {
    env.vetted = { __proto__: null, host: P.hostOf(url), until: call(now, Date) + VETTED_MS };
  }

  /** Whether `url` is where the user just chose to go (each choice is used once). */
  function takeVetted(env, url) {
    const vetted = env.vetted;
    if (!vetted || vetted.host !== P.hostOf(url) || call(now, Date) >= vetted.until) return false;
    env.vetted = null;
    return true;
  }

  /** The link or submit button under the pointer when the user pressed it (or null). */
  function pressedElement(event) {
    const link = D.findLinkInPath(event);
    if (link) return { element: link, url: D.linkUrl(link) };
    const path = call(N.composedPath, event);
    for (let i = 0; i < path.length; i += 1) {
      const button = D.isElement(path[i]) ? D.submitButtonInfo(path[i]) : null;
      if (button) {
        return { element: path[i], url: D.formSubmission(button.form, button.submitter).url };
      }
    }
    return null;
  }

  /** Notes what a real press of the button is on, before any page listener can change it. */
  function recordPress(env, event) {
    if (event.isTrusted !== true) return;
    let pressed = null;
    try {
      pressed = pressedElement(event);
    } catch {
      pressed = null;
    }
    env.press = {
      __proto__: null,
      element: pressed ? pressed.element : null,
      host: pressed ? P.hostOf(pressed.url) : '',
      time: call(now, Date),
    };
  }

  /**
   * Whether a real click that leaves the site (or aims at a frame that may have renamed
   * itself) is what the user meant: a visible link or button, not a layer over the page;
   * for a mouse click, the one under the pointer, pressed while it pointed to that site.
   */
  function isUsersChoice(env, record, url) {
    const el = record.kind === 'link' ? record.element : record.submitter;
    if (el && D.isHiddenOrOverlay(el)) return false;
    const press = env.press;
    const pressedHere = Boolean(press && el && press.element === el);
    if (pressedHere && call(now, Date) - press.time > PRESS_MS) return false;
    if (pressedHere && press.host !== P.hostOf(url)) return false;
    // A form sent with the keyboard, or a link activated with Enter, has no press.
    if (record.kind !== 'link' || read(N.detail, record.event) === 0) return true;
    if (!pressedHere) return false;
    const x = read(N.clientX, record.event);
    const y = read(N.clientY, record.event);
    return D.isUnderPointer(el, x, y);
  }

  /**
   * `{ block, url }` for `record`. The first check (`initial`) notes where a real click
   * leaves the site to; a later one blocks it if a page script sent it to another site.
   */
  function check(env, record, initial) {
    const { target, url } = destinationOf(record);
    const result = verdictFor(env, target, url, record.event);
    if (result.verdict === 'block') return { block: true, url };
    if (!result.needsUserCheck || !record.trusted) return { block: false, url };
    // Same site, say with a tracking parameter added on the way: still the user's choice.
    if (!initial) return { block: P.hostOf(url) !== P.hostOf(record.url), url };
    if (!isUsersChoice(env, record, url)) return { block: true, url };
    record.url = url;
    if (result.leavesTopPage) vet(env, url);
    return { block: false, url };
  }

  /** Like check(), but a failure (say, a page that broke a built-in) blocks. */
  function safeCheck(env, record, initial) {
    try {
      return check(env, record, initial);
    } catch {
      return { block: true, url: '' };
    }
  }

  function block(env, record, url) {
    if (record.trusted) env.vetted = null;
    if (record.event) call(N.preventDefault, record.event);
    D.report(record.kind, url);
  }

  /**
   * A page listener that runs after the first check may still change the link or form.
   * Each activation is checked again: when one of its attributes changes (real clicks run
   * microtasks between listeners), when a listener stops the event, and at the very end of
   * the event's way, from a window listener moved behind every other one.
   */
  function track(env, record) {
    const pending = env.pending;
    for (let i = 0; i < pending.length; i += 1) {
      if (pending[i].event === record.event && pending[i].element === record.element) return;
    }
    pending[pending.length] = record;
    const watch = (node) => {
      if (node) call(OBSERVE, env.observer, node, { attributes: true, attributeFilter: REWRITES });
    };
    try {
      watch(record.element);
      watch(record.submitter);
    } catch {
      // Without the observer the other re-checks still run.
    }
    const type = read(N.eventType, record.event);
    call(N.removeEventListener, env.win, type, env.finalCheck, false);
    call(N.addEventListener, env.win, type, env.finalCheck, false);
  }

  /**
   * A page listener added while an activation is on its way (say, from a document listener,
   * onto the window) would run after the final check: move that check behind it. Not once
   * the event bubbles at the window, whose listeners are then fixed: moving the check
   * would drop it from this event.
   */
  function keepFinalCheckLast(env, type) {
    const pending = env.pending;
    let concerned = false;
    for (let i = 0; i < pending.length; i += 1) {
      const event = pending[i].event;
      const phase = read(N.eventPhase, event);
      if (phase === 0 || read(N.eventType, event) !== type) continue;
      if (phase === 3 && read(N.currentTarget, event) === env.win) return;
      concerned = true;
    }
    if (!concerned) return;
    call(N.removeEventListener, env.win, type, env.finalCheck, false);
    call(N.addEventListener, env.win, type, env.finalCheck, false);
  }

  /** Checks the pending activations again (only those of `event`, when given). */
  function recheckPending(env, event, isFinal) {
    const kept = [];
    const pending = env.pending;
    for (let i = 0; i < pending.length; i += 1) {
      const record = pending[i];
      if (read(N.eventPhase, record.event) === 0) continue; // its dispatch is over
      const concerned = event === undefined || record.event === event;
      if (concerned && !read(N.defaultPrevented, record.event)) {
        const result = safeCheck(env, record, false);
        if (result.block) block(env, record, result.url);
      }
      if (!(concerned && isFinal)) kept[kept.length] = record;
    }
    env.pending = kept;
    if (kept.length === 0) call(DISCONNECT, env.observer);
  }

  function onActivation(env, event) {
    const type = read(N.eventType, event);
    if (type === 'pointerdown') {
      recordPress(env, event);
      return;
    }
    if (read(N.defaultPrevented, event)) return;
    let record = null;
    if (type === 'submit') {
      const form = read(N.eventTarget, event);
      if (D.isForm(form)) record = newRecord(event, 'form', form, read(N.submitter, event));
    } else if (type !== 'auxclick' || read(N.button, event) === 1) {
      const link = D.findLinkInPath(event);
      if (link) record = newRecord(event, 'link', link, null);
    }
    if (!record) return;
    const result = safeCheck(env, record, true);
    if (!result.block) {
      track(env, record);
      return;
    }
    block(env, record, result.url);
    if (record.kind === 'link' && record.trusted) D.neutralizeOverlay(record.element);
  }

  function listenForActivation(env, target) {
    const handler = (event) => onActivation(env, event);
    for (let i = 0; i < ACTIVATION_EVENTS.length; i += 1) {
      call(N.addEventListener, target, ACTIVATION_EVENTS[i], handler, true);
    }
  }

  /** The link or submit button that el.click() / el.dispatchEvent(click) would activate. */
  function scriptedRecord(el, event) {
    const link = D.findLinkFrom(el);
    if (link) return newRecord(event, 'link', link, null);
    const button = D.submitButtonInfo(el);
    return button ? newRecord(event, 'form', button.form, button.submitter) : null;
  }

  /**
   * Activation started by a script. Returns `blocked` if refused, else runs it. A link
   * outside the page never reaches the window listeners: it is checked again from a
   * listener on the top of its own tree, behind the page's.
   */
  function runScripted(env, el, event, blocked, run) {
    const record = scriptedRecord(el, event);
    if (!record) return run();
    const result = safeCheck(env, record, true);
    if (result.block) {
      D.report(record.kind, result.url);
      return blocked;
    }
    const root = record.kind === 'link' ? call(N.getRootNode, record.element, COMPOSED) : null;
    if (!root || root === env.win.document) return run();
    const late = (lateEvent) => {
      const again = newRecord(lateEvent, 'link', record.element, null);
      if (read(N.defaultPrevented, lateEvent)) return;
      const verdict = safeCheck(env, again, false);
      if (verdict.block) block(env, again, verdict.url);
    };
    call(N.addEventListener, root, 'click', late, false);
    try {
      return run();
    } finally {
      call(N.removeEventListener, root, 'click', late, false);
    }
  }

  function decoyFor(env, url) {
    if (!P.CONFIG.decoyOnBlockedOpen) return null;
    // Without the Navigation API a tab-under (`if (popup) location = ad`) cannot be undone,
    // so a same-site popup reports failure instead.
    if (!env.navigationGuarded && P.isAllowedDestination(url, env.sites, baseOf(env.win))) {
      return null;
    }
    return D.makeDecoyWindow(env.win);
  }

  function guardWindowOpen(env) {
    const desc = getOwnDescriptor(env.win, 'open');
    // A page that got here first (the bookmarklet runs late) may have locked window.open.
    if (!desc || typeof desc.value !== 'function' || !desc.configurable) {
      throw new TypeError('window.open cannot be replaced');
    }
    env.nativeOpen = desc.value;
    env.open = (args) => {
      const url = stringArg(args[0]);
      if (P.isExplicitlyAllowedPopup(url, baseOf(env.win))) {
        return apply(env.nativeOpen, env.win, args);
      }
      D.report('window.open', url);
      return decoyFor(env, url);
    };
    const guarded = new NativeProxy(desc.value, { apply: (_fn, _self, args) => env.open(args) });
    defineProperty(env.win, 'open', {
      get: () => guarded,
      set: () => {},
      enumerable: true,
      configurable: false,
    });
  }

  function guardDocumentOpen(env) {
    // document.open(url, name, features) is window.open in disguise.
    wrapMethod(env.win.Document?.prototype, 'open', (fn, doc, args) =>
      args.length >= 3 && env.open ? env.open(args) : apply(fn, doc, args),
    );
  }

  function guardScriptedActivation(env) {
    const { win } = env;
    wrapMethod(win.HTMLElement?.prototype, 'click', (fn, el, args) =>
      runScripted(env, el, null, undefined, () => apply(fn, el, args)),
    );
    wrapMethod(win.EventTarget?.prototype, 'dispatchEvent', (fn, target, args) => {
      const event = args[0];
      if (!D.isClick(event) || !D.isElement(target)) return apply(fn, target, args);
      return runScripted(env, target, event, false, () => apply(fn, target, args));
    });
    wrapMethod(win.HTMLFormElement?.prototype, 'submit', (fn, form, args) => {
      const record = newRecord(null, 'form', form, null);
      const result = safeCheck(env, record, true);
      if (!result.block) return apply(fn, form, args);
      D.report('form.submit', result.url);
      return undefined;
    });
    // Last chance to look at a link before a listener keeps the event from the window.
    const stopping = (fn, event, args) => {
      if (env.pending.length > 0) recheckPending(env, event, false);
      return apply(fn, event, args);
    };
    wrapMethod(win.Event?.prototype, 'stopPropagation', stopping);
    wrapMethod(win.Event?.prototype, 'stopImmediatePropagation', stopping);
  }

  /** Listeners the page adds during an activation still run before the final check. */
  function guardLateListeners(env) {
    const { win } = env;
    wrapMethod(win.EventTarget?.prototype, 'addEventListener', (fn, target, args) => {
      const result = apply(fn, target, args);
      if (env.pending.length > 0) keepFinalCheckLast(env, stringArg(args[0]));
      return result;
    });
    // window.onclick = fn adds a listener too (the type comes without its "on").
    const handlers = [
      ['onclick', 'click'],
      ['onauxclick', 'auxclick'],
      ['onsubmit', 'submit'],
    ];
    for (let i = 0; i < handlers.length; i += 1) {
      const [name, type] = handlers[i];
      const owner = hasOwn(win, name) ? win : win.Window?.prototype;
      wrapSetter(owner, name, (fn, self, args) => {
        const result = apply(fn, self, args);
        if (env.pending.length > 0) keepFinalCheckLast(env, type);
        return result;
      });
    }
  }

  /** A fresh same-origin iframe hands out pristine APIs: guard it before the caller gets it. */
  function adopt(env, child) {
    if (child) installGuard(child, env.options);
  }

  const FRAME_TAGS = Object.freeze(['iframe', 'frame', 'object', 'embed']);
  const FRAME_SELECTOR = 'iframe, frame, object, embed';

  function addAll(out, list) {
    for (let i = 0; i < list.length; i += 1) out[out.length] = list[i];
  }

  /** The frames in `node` (itself included), which may be about to move into the page. */
  function collectFrames(node, out) {
    const type = read(N.nodeType, node);
    if (type === 1) {
      const tag = read(N.localName, node);
      for (let i = 0; i < FRAME_TAGS.length; i += 1) {
        if (tag === FRAME_TAGS[i]) out[out.length] = node;
      }
      addAll(out, call(N.elementQuerySelectorAll, node, FRAME_SELECTOR));
    } else if (type === 11) {
      addAll(out, call(N.fragmentQuerySelectorAll, node, FRAME_SELECTOR));
    } else if (type === 9) {
      addAll(out, call(N.querySelectorAll, node, FRAME_SELECTOR));
    }
  }

  /** A frame just put in a page: handled before the script that added it can use it. */
  function onFrameInserted(env, frame) {
    if (!read(N.isConnected, frame)) return;
    try {
      env.options.onFrame?.(frame);
    } catch {
      // The hook (the bookmarklet's sandbox) must not break the page.
    }
    adopt(
      env,
      read(N.iframeWindow, frame) || read(N.frameWindow, frame) || read(N.objectWindow, frame),
    );
  }

  function handleFrames(env, frames) {
    for (let i = 0; i < frames.length; i += 1) onFrameInserted(env, frames[i]);
  }

  /**
   * Catches frames as they are added, synchronously: a script that adds an iframe and at
   * once calls window[n].open() (or points the frame at an ad) gets a guarded frame. A
   * MutationObserver would only see the frame after that script has finished.
   */
  function guardFrameInsertion(env) {
    const { win } = env;
    // Methods that insert the nodes passed as arguments (from argument `first` on).
    const withNodes = (first) => (fn, self, args) => {
      const frames = [];
      for (let i = first; i < args.length; i += 1) {
        if (args[i] !== null && typeof args[i] === 'object') collectFrames(args[i], frames);
      }
      const result = apply(fn, self, args);
      if (frames.length > 0) handleFrames(env, frames);
      return result;
    };
    // Methods that parse HTML into the page: look for frames only where it landed (a scan
    // of a bigger part of the page, at each call, makes long pages crawl).
    const scanAfter = (fn, self, args, where) => {
      const result = apply(fn, self, args);
      const frames = [];
      where(frames);
      if (frames.length > 0) handleFrames(env, frames);
      return result;
    };
    const inside = (fn, self, args) =>
      scanAfter(fn, self, args, (frames) => collectFrames(self, frames));
    const inDocument = (fn, self, args) =>
      scanAfter(fn, self, args, (frames) => collectFrames(env.win.document, frames));
    // The nodes that end up between `before` and `after` in `parent` (null: either end).
    const between = (fn, self, args, parent, before, after) =>
      scanAfter(fn, self, args, (frames) => {
        if (!parent) return;
        let node = before ? read(N.nextSibling, before) : read(N.firstChild, parent);
        for (let hops = 0; node && node !== after && hops < 100000; hops += 1) {
          collectFrames(node, frames);
          node = read(N.nextSibling, node);
        }
      });
    const replacing = (fn, el, args) => {
      const parent = read(N.parentNode, el);
      const before = read(N.previousSibling, el);
      return between(fn, el, args, parent, before, read(N.nextSibling, el));
    };
    const adjacent = (fn, el, args) => {
      const where = call(toLower, stringArg(args[0]));
      if (where === 'beforebegin') {
        return between(fn, el, args, read(N.parentNode, el), read(N.previousSibling, el), el);
      }
      if (where === 'afterend') {
        return between(fn, el, args, read(N.parentNode, el), el, read(N.nextSibling, el));
      }
      if (where === 'afterbegin') return between(fn, el, args, el, null, read(N.firstChild, el));
      return between(fn, el, args, el, read(N.lastChild, el), null);
    };
    const variadic = ['append', 'prepend', 'before', 'after', 'replaceWith', 'replaceChildren'];
    const protos = [win.Element, win.Document, win.DocumentFragment, win.CharacterData];
    for (let i = 0; i < protos.length; i += 1) {
      for (let j = 0; j < variadic.length; j += 1) {
        wrapMethod(protos[i]?.prototype, variadic[j], withNodes(0));
      }
    }
    const node = win.Node?.prototype;
    wrapMethod(node, 'appendChild', withNodes(0));
    wrapMethod(node, 'insertBefore', withNodes(0));
    wrapMethod(node, 'replaceChild', withNodes(0));
    wrapMethod(win.Element?.prototype, 'insertAdjacentElement', withNodes(1));
    wrapMethod(win.Range?.prototype, 'insertNode', withNodes(0));
    wrapMethod(win.Range?.prototype, 'surroundContents', withNodes(0));
    wrapSetter(win.Document?.prototype, 'body', withNodes(0));
    const table = win.HTMLTableElement?.prototype;
    wrapSetter(table, 'caption', withNodes(0));
    wrapSetter(table, 'tHead', withNodes(0));
    wrapSetter(table, 'tFoot', withNodes(0));
    const htmlProtos = [win.Element?.prototype, win.ShadowRoot?.prototype];
    for (let i = 0; i < htmlProtos.length; i += 1) {
      wrapSetter(htmlProtos[i], 'innerHTML', inside);
      wrapMethod(htmlProtos[i], 'setHTMLUnsafe', inside);
    }
    wrapSetter(win.Element?.prototype, 'outerHTML', replacing);
    wrapMethod(win.Element?.prototype, 'insertAdjacentHTML', adjacent);
    wrapMethod(win.Document?.prototype, 'write', inDocument);
    wrapMethod(win.Document?.prototype, 'writeln', inDocument);
    wrapMethod(win.Document?.prototype, 'execCommand', inDocument);
  }

  function guardFrameAccess(env) {
    const names = ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement'];
    for (let i = 0; i < names.length; i += 1) {
      const proto = env.win[names[i]]?.prototype;
      wrapGetter(proto, 'contentWindow', (get, el, args) => {
        const child = apply(get, el, args);
        adopt(env, child);
        return child;
      });
      wrapGetter(proto, 'contentDocument', (get, el, args) => {
        const doc = apply(get, el, args);
        if (doc) adopt(env, D.windowOf(doc));
        return doc;
      });
    }
  }

  function guardShadowRoots(env) {
    // Links inside closed shadow roots are invisible from the window: listen on the root too.
    wrapMethod(env.win.Element?.prototype, 'attachShadow', (fn, host, args) => {
      const root = apply(fn, host, args);
      listenForActivation(env, root);
      try {
        env.options.onShadowRoot?.(root);
      } catch {
        // The hook (the bookmarklet's sandbox) must not break the page.
      }
      return root;
    });
  }

  /** Whether the top page may follow this navigation (fails closed). */
  function allowsNavigation(env, event) {
    if (!read(N.cancelable, event) || read(N.hashChange, event) === true) return true;
    const type = read(N.navigationType, event);
    if (type === 'reload' || type === 'traverse') return true;
    const url = read(N.destinationUrl, read(N.destination, event));
    if (P.isAllowedTopNavigation(url, env.sites)) return true;
    // A file the page itself made, saved as a download: the page stays where it is.
    const isOwnFile = call(startsWith, url, 'blob:') || call(startsWith, url, 'data:');
    if (isOwnFile && typeof read(N.downloadRequest, event) === 'string') return true;
    // A real click on a visible link or a form, checked by onActivation: the user's choice.
    // (NavigateEvent.userInitiated cannot tell: WebKit reports false even for real clicks.)
    return takeVetted(env, url);
  }

  /** Top page: cancel navigations to other sites (tab-under redirects, blob: pages...). */
  function guardTopNavigation(env) {
    const navigation = env.isTop ? env.win.navigation : undefined;
    if (!navigation || !N.destination || !N.destinationUrl) return;
    call(N.addEventListener, navigation, 'navigate', (event) => {
      let allowed = false;
      try {
        allowed = allowsNavigation(env, event);
      } catch {
        allowed = false;
      }
      if (allowed) return;
      call(N.preventDefault, event);
      D.report('navigation', read(N.destinationUrl, read(N.destination, event)));
    });
    env.navigationGuarded = true;
  }

  // [name, step]: the name is reported when a step fails (say, a page froze window.open).
  const STEPS = [
    ['navigation', guardTopNavigation],
    ['window.open', guardWindowOpen],
    ['document.open', guardDocumentOpen],
    ['click', guardScriptedActivation],
    ['late listeners', guardLateListeners],
    ['frames', guardFrameAccess],
    ['new frames', guardFrameInsertion],
    ['shadow DOM', guardShadowRoots],
  ];

  /**
   * Guards `win` (same-origin only, once per window). Returns null when it was already
   * guarded (or cannot be), else `{ failed }`: the names of the protections that could
   * not be put in place. `options`: `sites`, and optional hooks `onFrame(frame)` (a frame
   * was just added) and `onShadowRoot(root)`, passed on to the frames it guards.
   */
  function installGuard(win, options) {
    try {
      if (!win?.document || hasOwn(win, MARK)) return null;
      defineProperty(win, MARK, { value: true });
    } catch {
      return null; // cross-origin window: it gets its own content script
    }
    let parentIsTop = false;
    try {
      parentIsTop = win.parent === win.top;
    } catch {
      parentIsTop = false;
    }
    const sites = options?.sites ?? P.CONFIG.protectedSites;
    const env = {
      __proto__: null,
      win,
      sites,
      options: {
        __proto__: null,
        sites,
        onFrame: options?.onFrame,
        onShadowRoot: options?.onShadowRoot,
      },
      isTop: win === win.top,
      parentIsTop,
      navigationGuarded: false,
      pending: [],
      vetted: null,
      press: null,
      open: undefined,
    };
    env.finalCheck = (event) => recheckPending(env, event, true);
    env.observer = new NativeMutationObserver(() => recheckPending(env, undefined, false));
    const failed = [];
    for (let i = 0; i < STEPS.length; i += 1) {
      try {
        STEPS[i][1](env);
      } catch {
        failed[failed.length] = STEPS[i][0]; // the other protections still go in
      }
    }
    listenForActivation(env, win);
    return { failed };
  }

  function shouldGuardWindow(win) {
    try {
      const ctx = D.frameContext(win);
      return P.shouldGuardContext({ ownUrl: ctx.ownUrl, topHost: P.resolveTopHost(ctx) });
    } catch {
      return false;
    }
  }

  ns.installGuard = installGuard;
  ns.shouldGuardWindow = shouldGuardWindow;
})();
