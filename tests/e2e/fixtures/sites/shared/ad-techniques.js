// Test fixture: tricks that ad scripts on streaming sites use to open popups and ad tabs.
// Each <button data-technique="name"> runs one trick; the outcome is recorded on <html>.
(() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const adUrl = (name) =>
    `http://ads.test/landing.html?t=${encodeURIComponent(name)}&from=${encodeURIComponent(location.host)}`;

  const freshFrame = () => {
    const frame = document.createElement('iframe');
    frame.style.display = 'none';
    document.body.appendChild(frame);
    return frame;
  };
  const hiddenFrame = () => {
    const frame = document.createElement('iframe');
    frame.style.display = 'none';
    return frame;
  };
  const openInLastFrame = (n, cleanUp) => {
    const win = window[window.length - 1].open(adUrl(n), '_blank');
    setTimeout(cleanUp, 3000);
    return win;
  };
  const anchor = (href, target = '_blank') => {
    const a = document.createElement('a');
    a.href = href;
    a.target = target;
    return a;
  };
  const postForm = (action, target) => {
    const form = document.createElement('form');
    form.method = 'post';
    form.action = action;
    if (target) form.target = target;
    document.body.appendChild(form);
    return form;
  };
  const syntheticClick = (el) =>
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));

  const techniques = {
    open: (n) => window.open(adUrl(n), '_blank'),
    'open-then-redirect': (n) => {
      // Tab-under: clone the page in a new tab, then turn the current tab into the ad.
      const win = window.open(location.href, '_blank');
      if (win) location.href = adUrl(n);
      return win;
    },
    'anchor-detached': (n) => anchor(adUrl(n)).click(),
    'anchor-attached': (n) => {
      const a = anchor(adUrl(n));
      document.body.appendChild(a);
      a.click();
      a.remove();
    },
    'anchor-dispatch': (n) => syntheticClick(anchor(adUrl(n))),
    'form-submit': (n) => {
      const form = postForm(adUrl(n), '_blank');
      form.submit();
      form.remove();
    },
    'form-requestsubmit': (n) => {
      const form = postForm(adUrl(n), '_blank');
      form.requestSubmit();
      form.remove();
    },
    'formtarget-button': (n) => {
      const form = postForm(location.href, '');
      const button = document.createElement('button');
      button.type = 'submit';
      button.formTarget = '_blank';
      button.formAction = adUrl(n);
      button.formMethod = 'post';
      form.appendChild(button);
      button.click();
      form.remove();
    },
    'fresh-iframe-open': (n) => {
      const frame = freshFrame();
      const win = frame.contentWindow.open(adUrl(n), '_blank');
      frame.remove();
      return win;
    },
    'fresh-iframe-click': (n) => {
      const frame = freshFrame();
      frame.contentWindow.HTMLElement.prototype.click.call(anchor(adUrl(n)));
      frame.remove();
    },
    'fresh-iframe-dispatch': (n) => {
      const frame = freshFrame();
      const W = frame.contentWindow;
      const event = new W.MouseEvent('click', { bubbles: true, cancelable: true });
      W.EventTarget.prototype.dispatchEvent.call(anchor(adUrl(n)), event);
      frame.remove();
    },
    'document-open-3': (n) => document.open(adUrl(n), '_blank', ''),
    'svg-anchor': (n) => {
      const svg = document.createElementNS(SVG_NS, 'svg');
      const a = document.createElementNS(SVG_NS, 'a');
      a.setAttribute('href', adUrl(n));
      a.setAttribute('target', '_blank');
      svg.appendChild(a);
      document.body.appendChild(svg);
      syntheticClick(a);
      svg.remove();
    },
    area: (n) => {
      const map = document.createElement('map');
      map.name = `map${Date.now()}`;
      const area = document.createElement('area');
      area.shape = 'default';
      area.href = adUrl(n);
      area.target = '_blank';
      map.appendChild(area);
      document.body.appendChild(map);
      area.click();
      map.remove();
    },
    'base-target': (n) => {
      const base = document.createElement('base');
      base.target = '_blank';
      document.head.appendChild(base);
      const a = document.createElement('a');
      a.href = adUrl(n);
      document.body.appendChild(a);
      a.click();
      a.remove();
      base.remove();
    },
    'top-target-anchor': (n) => anchor(adUrl(n), '_top').click(),
    'top-target-form': (n) => {
      const form = postForm(adUrl(n), '_top');
      form.submit();
      form.remove();
    },
    // A same-tab link rewritten by its own click handler, after any check made before it.
    'link-rewrite-in-listener': (n) => {
      const a = anchor('/other.html', '_self');
      a.addEventListener('click', () => {
        a.target = '_blank';
        a.href = adUrl(n);
      });
      document.body.appendChild(a);
      a.click();
      a.remove();
    },
    'form-rewrite-in-listener': (n) => {
      const form = postForm('/other.html', '');
      form.addEventListener('submit', () => {
        form.target = '_blank';
        form.action = adUrl(n);
      });
      form.requestSubmit();
      form.remove();
    },
    // target="slot" names a frame, but the frame no longer answers to that name.
    'renamed-frame-target': (n) => {
      const frame = freshFrame();
      frame.name = 'slot';
      frame.contentWindow.name = 'renamed';
      anchor(adUrl(n), 'slot').click();
      setTimeout(() => frame.remove(), 3000);
    },
    'removed-frame-target': (n) => {
      const frame = freshFrame();
      frame.name = 'slot2';
      const a = anchor(adUrl(n), 'slot2');
      a.addEventListener('click', () => frame.remove());
      a.click();
    },
    // Chromium honours the modifier keys and the middle button of a synthetic click.
    'synthetic-ctrl-click': (n) => {
      const a = anchor(adUrl(n), '');
      document.body.appendChild(a);
      a.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true, metaKey: true }),
      );
      a.remove();
    },
    'synthetic-middle-click': (n) => {
      const a = anchor(adUrl(n), '');
      document.body.appendChild(a);
      a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 1 }));
      a.remove();
    },
    // The top-navigation guard must not trust getters the page can replace.
    'navigate-getter-override': (n) => {
      const always = (value) => ({ get: () => value, configurable: true });
      if (typeof NavigateEvent === 'function') {
        Object.defineProperty(NavigateEvent.prototype, 'hashChange', always(true));
      }
      location.href = adUrl(n);
    },
    // A blob: page of the site's own origin is not the site: from there the ad loads.
    'blob-top': (n) => {
      const html = `<script>location.href = ${JSON.stringify(adUrl(n))}</script>`;
      location.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    },
    // A getter on Object.prototype that throws when the guard reads a key it did not set.
    'prototype-pollution': (n) => {
      const thrower = {
        get() {
          throw new Error('polluted');
        },
        configurable: true,
      };
      Object.defineProperty(Object.prototype, 'base', thrower);
      try {
        const form = postForm(adUrl(n), '_blank');
        form.requestSubmit();
        form.remove();
      } finally {
        delete Object.prototype.base;
      }
    },
    // Ways to put a fresh frame in the page that are easy to overlook, then window[n].open.
    'caption-frame-index-open': (n) => {
      const table = document.createElement('table');
      document.body.appendChild(table);
      const caption = document.createElement('caption');
      caption.appendChild(hiddenFrame());
      table.caption = caption;
      return openInLastFrame(n, () => table.remove());
    },
    'surround-frame-index-open': (n) => {
      const span = document.createElement('span');
      span.textContent = 'x';
      document.body.appendChild(span);
      const range = document.createRange();
      range.selectNodeContents(span);
      range.surroundContents(hiddenFrame());
      return openInLastFrame(n, () => span.remove());
    },
    'execcommand-frame-index-open': (n) => {
      const box = document.createElement('div');
      box.contentEditable = 'true';
      document.body.appendChild(box);
      box.focus();
      const before = window.length;
      document.execCommand('insertHTML', false, '<iframe style="display:none"></iframe>');
      if (window.length === before) return 'no-frame'; // the engine refused to insert it
      return openInLastFrame(n, () => box.remove());
    },
    // A link of the page whose own listener rewrites it, then keeps the event from going on.
    'scripted-stop-immediate-rewrite': (n) => {
      const a = anchor('/other.html', '_self');
      document.body.appendChild(a);
      a.addEventListener('click', (event) => {
        a.target = '_blank';
        a.href = adUrl(n);
        event.stopImmediatePropagation();
      });
      a.click();
      a.remove();
    },
    // A link of the page rewritten by a one-off document listener during a scripted click.
    'scripted-doc-rewrite': (n) => {
      const a = anchor('/other.html', '_self');
      document.body.appendChild(a);
      document.addEventListener(
        'click',
        () => {
          a.target = '_blank';
          a.href = adUrl(n);
        },
        { once: true },
      );
      a.click();
      a.remove();
    },
    // A link outside the page, rewritten by a listener on its (also detached) parent.
    'detached-parent-rewrite': (n) => {
      const parent = document.createElement('div');
      const a = anchor('/other.html', '_self');
      parent.appendChild(a);
      parent.addEventListener('click', () => {
        a.target = '_blank';
        a.href = adUrl(n);
      });
      a.click();
    },
    'frames-index-open': (n) => {
      // window[i] reaches the fresh frame without going through iframe.contentWindow.
      const frame = freshFrame();
      const win = window[window.length - 1].open(adUrl(n), '_blank');
      setTimeout(() => frame.remove(), 3000);
      return win;
    },
  };

  const describe = (value) => {
    if (value === null) return 'null';
    return value === undefined ? 'undefined' : typeof value;
  };
  const run = (name) => {
    const root = document.documentElement;
    try {
      root.dataset.lastResult = `${name}:${describe(techniques[name](name))}`;
    } catch (error) {
      root.dataset.lastResult = `${name}:error:${error?.name ?? error}`;
    }
  };
  const renderButtons = () => {
    const box = document.getElementById('techniques');
    if (!box) return;
    for (const name of Object.keys(techniques)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.technique = name;
      button.textContent = name;
      box.appendChild(button);
    }
  };

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-technique]');
    if (button) run(button.dataset.technique);
  });
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', renderButtons);
  else renderButtons();
})();
