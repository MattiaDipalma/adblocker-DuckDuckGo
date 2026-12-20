// Test fixture: page scripts that change a link or form while the user's own click is
// being handled (?mode=...). Each one would turn a normal click into an ad tab or redirect.
(() => {
  const mode = new URLSearchParams(location.search).get('mode') ?? '';
  const AD = `http://ads.test/landing.html?t=${mode}`;
  const on = (selector, type, listener) =>
    document.querySelector(selector).addEventListener(type, listener);

  const modes = {
    // A document listener, after the guard's capture check, turns a same-tab link into an ad tab.
    'retarget-self': () =>
      document.addEventListener('click', (event) => {
        const link = event.target.closest('a');
        if (!link) return;
        link.target = '_blank';
        link.href = AD;
      }),
    // The link's own listener rewrites it and keeps the event away from the window.
    'rewrite-then-stop': () =>
      on('#blank', 'click', (event) => {
        event.currentTarget.href = AD;
        event.stopPropagation();
      }),
    'stop-then-rewrite': () =>
      on('#blank', 'click', (event) => {
        event.stopImmediatePropagation();
        event.currentTarget.href = AD;
      }),
    // Turns the site's search form into an ad tab while the submission is under way.
    'form-retarget': () =>
      on('#form', 'submit', (event) => {
        event.currentTarget.target = '_blank';
        event.currentTarget.action = AD;
      }),
    // Rides on the user's click to another site to send the tab to an ad instead.
    'redirect-on-click': () =>
      on('#external', 'click', () => {
        location.href = AD;
      }),
    // A cookie dialog in a shadow root, covering the page, with a link to another site.
    'consent-dialog': () => {
      const host = document.createElement('div');
      host.id = 'consent';
      host.style.cssText = 'position:fixed;inset:0;z-index:10;background:rgba(0,0,0,0.4)';
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `<div style="background:#fff;margin:80px auto;width:320px;padding:16px">
        <a id="vendors" target="_blank" href="http://other.test/page.html">Our partners</a>
        <button id="reject" type="button">Reject all</button></div>`;
      root.getElementById('reject').addEventListener('click', () => {
        document.documentElement.dataset.consent = 'rejected';
      });
      document.body.appendChild(host);
    },
    // Swaps the link's address as the button goes down, before the click.
    'mousedown-rewrite': () =>
      on('#self', 'mousedown', (event) => {
        event.currentTarget.href = AD;
      }),
    // A listener added during the click, on the window, after the guard's own.
    'late-window-listener': () =>
      document.addEventListener(
        'click',
        (event) => {
          const link = event.target.closest('a');
          if (!link) return;
          const rewrite = () => {
            link.target = '_blank';
            link.href = AD;
          };
          window.addEventListener('click', rewrite, { once: true });
        },
        true,
      ),
    // The same, but only a <base> appears: the link's own attributes never change.
    'late-base': () =>
      document.addEventListener(
        'click',
        () => {
          const addBase = () => {
            const base = document.createElement('base');
            base.target = '_blank';
            base.href = 'http://ads.test/';
            document.head.prepend(base);
          };
          window.addEventListener('click', addBase, { once: true });
        },
        true,
      ),
    // An invisible layer that turns visible and small between mousedown and click.
    'overlay-unhides': () => {
      const link = overlayLink();
      link.addEventListener(
        'mouseup',
        () => {
          link.style.cssText =
            'position:static;opacity:1;width:1px;height:1px;display:inline-block';
        },
        true,
      );
    },
    // A small layer under the pointer, hidden with a CSS filter rather than opacity.
    'filter-overlay': () => {
      const wrapper = document.createElement('div');
      wrapper.style.cssText =
        'position:fixed;left:350px;top:250px;width:100px;height:100px;z-index:10;filter:opacity(0)';
      document.body.appendChild(wrapper);
      wrapper.appendChild(fullLink());
    },
    // An empty link filling a see-through fixed wrapper (the link itself is not positioned).
    'link-in-wrapper': () => {
      const wrapper = fixedLayer('');
      wrapper.appendChild(fullLink());
    },
    // An invisible submit button over the page, for a form that leaves the site.
    'invisible-submit': () => {
      const form = document.createElement('form');
      form.id = 'adform';
      form.action = AD;
      document.body.appendChild(form);
      const button = document.createElement('button');
      button.setAttribute('form', 'adform');
      button.style.cssText = 'position:fixed;inset:0;opacity:0;z-index:10';
      document.body.appendChild(button);
    },
    // A link aimed at a frame of another site that renamed itself: a new tab opens instead.
    'renamed-slot-overlay': () => {
      const frame = document.createElement('iframe');
      frame.name = 'adslot';
      frame.src = 'http://ads.test/rename.html';
      frame.addEventListener('load', () => {
        document.documentElement.dataset.slotLoaded = '1';
      });
      frame.style.cssText = 'width:10px;height:10px';
      document.body.appendChild(frame);
      overlayLink().target = 'adslot';
    },
    // A small, fully transparent link right under the pointer (not a big layer).
    'small-transparent': () => {
      const link = document.createElement('a');
      link.href = AD;
      link.style.cssText =
        'position:fixed;left:300px;top:250px;width:200px;height:100px;opacity:0;z-index:10';
      document.body.appendChild(link);
    },
    // The link to another site is swapped for an ad as the user clicks it.
    'rewrite-external': () =>
      on('#external', 'click', (event) => {
        event.currentTarget.href = AD;
      }),
    // Outbound click tracking: the link to another site gets a parameter as it is clicked.
    'tracking-params': () =>
      on('#external', 'click', (event) => {
        event.currentTarget.search = '?utm_source=tapemotion';
      }),
    // An invisible link over the whole page that sends the tab to an ad.
    'overlay-same-tab': () => overlayLink(),
  };

  function overlayLink() {
    const link = document.createElement('a');
    link.id = 'overlay';
    link.href = AD;
    link.style.cssText = 'position:fixed;inset:0;opacity:0;z-index:10';
    document.body.appendChild(link);
    return link;
  }
  function fixedLayer(extra) {
    const layer = document.createElement('div');
    layer.style.cssText = `position:fixed;inset:0;z-index:10;${extra}`;
    document.body.appendChild(layer);
    return layer;
  }
  function fullLink() {
    const link = document.createElement('a');
    link.href = AD;
    link.style.cssText = 'display:block;width:100%;height:100%';
    return link;
  }

  // A file the page builds itself and offers as a download (not a navigation).
  on('#download', 'click', () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['my notes'], { type: 'text/plain' }));
    link.download = 'notes.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
  });
  modes[mode]?.();
})();
