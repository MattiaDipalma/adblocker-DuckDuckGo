import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registerClickSuite } from './support/click-suite.mjs';
import { expect, MOVIE_URL, ROOT, test } from './support/fixtures.mjs';
import { newPagesDuring, sleep } from './support/popups.mjs';
import { FRAME_TECHNIQUES, TOP_TECHNIQUES } from './support/techniques.mjs';

// The minified script inside the javascript: URL (built by `npm run build`), run after the
// page has loaded, the way DuckDuckGo runs a bookmarklet.
const BOOKMARKLET = readFileSync(join(ROOT, 'dist/bookmarklet.min.js'), 'utf8');

const urlsOf = (pages) => pages.map((page) => page.url());
const loadsOf = (page) => page.locator('html').getAttribute('data-player-loads');

async function openMovie(page, player = 'embed.html') {
  await page.goto(`${MOVIE_URL}?player=${player}`);
  await expect(page.locator('html')).toHaveAttribute('data-player-loads', '1');
}

async function runBookmarklet(page) {
  await page.evaluate(BOOKMARKLET);
  // The player reloads once inside its new sandbox.
  await expect(page.locator('html')).toHaveAttribute('data-player-loads', '2');
}

/** Waits until the player load counter reaches `min` and stops changing. */
async function waitForSettledLoads(page, min) {
  let previous = null;
  await expect
    .poll(
      async () => {
        const now = Number(await loadsOf(page));
        const settled = now >= min && now === previous;
        previous = now;
        return settled;
      },
      { intervals: [400] },
    )
    .toBe(true);
}

registerClickSuite(test, expect, async (page) => {
  await page.evaluate(BOOKMARKLET);
  await expect(page.locator('#popup-shield-toast')).toContainText('Popup Shield');
});

test('without the bookmarklet the player can open popups (control)', async ({ context, page }) => {
  await openMovie(page);
  const button = page.frameLocator('#player').locator('[data-technique="open"]');
  const opened = await newPagesDuring(context, () => button.click());
  expect(opened).toHaveLength(1);
});

test('confirms it is active and installs only once', async ({ page }) => {
  await openMovie(page);
  await runBookmarklet(page);
  await expect(page.locator('#popup-shield-toast')).toContainText('Popup Shield attivo');
  await page.evaluate(BOOKMARKLET);
  await expect(page.locator('#popup-shield-toast')).toContainText('già attivo');
  await sleep(600);
  expect(await loadsOf(page)).toBe('2');
});

for (const technique of FRAME_TECHNIQUES) {
  test(`blocks ${technique} in the player`, async ({ context, page }) => {
    await openMovie(page);
    await runBookmarklet(page);
    const button = page.frameLocator('#player').locator(`[data-technique="${technique}"]`);
    const opened = await newPagesDuring(context, () => button.click());
    expect(urlsOf(opened)).toEqual([]);
    expect(page.url()).toContain(MOVIE_URL);
  });
}

for (const technique of TOP_TECHNIQUES) {
  test(`blocks ${technique} on the page`, async ({ context, page }) => {
    await openMovie(page);
    await runBookmarklet(page);
    const button = page.locator(`[data-technique="${technique}"]`);
    const opened = await newPagesDuring(context, () => button.click());
    expect(urlsOf(opened)).toEqual([]);
    expect(page.url()).toContain(MOVIE_URL);
  });
}

test('the player still plays when its popunder is blocked', async ({ context, page }) => {
  await openMovie(page, 'popunder.html');
  await runBookmarklet(page);
  const player = page.frameLocator('#player');
  const opened = await newPagesDuring(context, () => player.locator('#play').click());
  expect(urlsOf(opened)).toEqual([]);
  await expect(player.locator('html')).toHaveAttribute('data-played', '1');
});

test('blocks the invisible ad overlay in the player', async ({ context, page }) => {
  await openMovie(page, 'overlay.html');
  await runBookmarklet(page);
  const stage = page.frameLocator('#player').locator('#stage');
  const opened = await newPagesDuring(context, () => stage.click());
  expect(urlsOf(opened)).toEqual([]);
});

test('keeps protecting after the site switches source', async ({ context, page }) => {
  await openMovie(page);
  await runBookmarklet(page);
  await page.evaluate(() => {
    document.getElementById('player').src = 'http://player.test/popunder.html';
  });
  await expect(page.locator('html')).toHaveAttribute('data-player-loads', '3');
  const play = page.frameLocator('#player').locator('#play');
  const opened = await newPagesDuring(context, () => play.click());
  expect(urlsOf(opened)).toEqual([]);
});

test('protects a player iframe the site adds later', async ({ context, page }) => {
  await openMovie(page);
  await runBookmarklet(page);
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.id = 'player2';
    frame.src = 'http://player.test/popunder.html';
    document.body.appendChild(frame);
  });
  await expect(page.locator('#player2')).toHaveAttribute('sandbox', /allow-scripts/);
  await waitForSettledLoads(page, 3);
  const play = page.frameLocator('#player2').locator('#play');
  const opened = await newPagesDuring(context, () => play.click());
  expect(urlsOf(opened)).toEqual([]);
});

test('protects an empty player frame once the site gives it an address', async ({
  context,
  page,
}) => {
  await openMovie(page);
  await runBookmarklet(page);
  await page.evaluate(async () => {
    const frame = document.createElement('iframe');
    frame.id = 'player3';
    document.body.appendChild(frame);
    await new Promise((resolve) => setTimeout(resolve, 100));
    frame.src = 'http://player.test/popunder.html';
  });
  await expect(page.locator('#player3')).toHaveAttribute('sandbox', /allow-scripts/);
  await waitForSettledLoads(page, 3);
  const play = page.frameLocator('#player3').locator('#play');
  const opened = await newPagesDuring(context, () => play.click());
  expect(urlsOf(opened)).toEqual([]);
});

const AD_PLAYER = 'http://player.test/popunder.html';

/** Ways a site can put a cross-origin player on the page after the bookmarklet ran. */
const LATE_PLAYERS = {
  'an <object> element': (url) => {
    const el = document.createElement('object');
    el.type = 'text/html';
    el.data = url;
    el.style.cssText = 'width:400px;height:300px';
    document.body.appendChild(el);
  },
  'an <embed> element': (url) => {
    const el = document.createElement('embed');
    el.type = 'text/html';
    el.src = url;
    el.style.cssText = 'width:400px;height:300px';
    document.body.appendChild(el);
  },
  'an iframe in a closed shadow root': (url) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const frame = document.createElement('iframe');
    frame.src = url;
    host.attachShadow({ mode: 'closed' }).appendChild(frame);
  },
  'an empty iframe the site then points at the player': (url) => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    frame.contentWindow.location.href = url;
  },
  'an empty iframe loaded by a link target': (url) => {
    const frame = document.createElement('iframe');
    frame.name = 'adslot';
    document.body.appendChild(frame);
    const link = document.createElement('a');
    link.href = url;
    link.target = 'adslot';
    document.body.appendChild(link);
    link.click();
  },
  'an iframe inside a srcdoc iframe': (url) => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'width:420px;height:320px';
    frame.srcdoc = `<iframe src="${url}" style="width:400px;height:300px"></iframe>`;
    document.body.appendChild(frame);
  },
  'an iframe behind a redirect on www.google.com': (url) => {
    const frame = document.createElement('iframe');
    frame.src = `http://www.google.com/redirect?to=${encodeURIComponent(url)}`;
    document.body.appendChild(frame);
  },
};

/** The (last) frame whose address matches `pattern`, once it has stopped reloading. */
async function adPlayerFrame(page, pattern = AD_PLAYER) {
  const matches = (url) => (typeof pattern === 'string' ? url === pattern : pattern.test(url));
  const find = () => page.frames().filter((frame) => matches(frame.url()));
  await expect.poll(() => find().length, { timeout: 8_000 }).toBeGreaterThan(0);
  await sleep(1_500); // a frame put in a sandbox restarts once
  const frames = find();
  return frames[frames.length - 1];
}

const POPUNDER_PAGE = `<button id="play" style="width:200px;height:80px">Play</button><script>
document.addEventListener('click', () => window.open('http://ads.test/landing.html?t=embedded', '_blank'), true);
</script>`;

/** Nested documents in <object>/<embed> from places other than a player site. */
const EMBEDDED_PLAYERS = {
  "an <object> of the page's own site": [
    () => {
      const el = document.createElement('object');
      el.type = 'text/html';
      el.data = '/popunder.html';
      document.body.appendChild(el);
    },
    'http://www.tapemotion.com/popunder.html',
  ],
  'an <object> showing a blob: page': [
    (html) => {
      const el = document.createElement('object');
      el.type = 'text/html';
      el.data = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
      document.body.appendChild(el);
    },
    /^blob:/,
  ],
  'an <embed> showing a data: page': [
    (html) => {
      const el = document.createElement('embed');
      el.type = 'text/html';
      el.src = `data:text/html,${encodeURIComponent(html)}`;
      document.body.appendChild(el);
    },
    /^data:/,
  ],
  'a scripted SVG in an <object>': [
    () => {
      const el = document.createElement('object');
      el.type = 'image/svg+xml';
      el.data = 'http://player.test/pop.svg';
      el.style.cssText = 'width:400px;height:300px';
      document.body.appendChild(el);
    },
    'http://player.test/pop.svg',
  ],
};

for (const [name, [insert, pattern]] of Object.entries(EMBEDDED_PLAYERS)) {
  test(`contains a document embedded later: ${name}`, async ({ context, page }) => {
    await openMovie(page);
    await runBookmarklet(page);
    await page.evaluate(`(${insert})(${JSON.stringify(POPUNDER_PAGE)})`);
    const frame = await adPlayerFrame(page, pattern);
    const opened = await newPagesDuring(context, () => frame.locator('#play').click());
    expect(urlsOf(opened)).toEqual([]);
  });
}

test('does not freeze a page that keeps putting its own sandbox back', async ({ page }) => {
  await openMovie(page);
  await page.evaluate(() => {
    const player = document.getElementById('player');
    new MutationObserver(() => {
      if (player.getAttribute('sandbox') !== 'allow-scripts allow-popups') {
        player.setAttribute('sandbox', 'allow-scripts allow-popups');
      }
    }).observe(player, { attributes: true, attributeFilter: ['sandbox'] });
  });
  await page.evaluate(BOOKMARKLET);
  await expect(page.locator('#popup-shield-toast')).toBeVisible();
  expect(await page.evaluate(() => 1 + 1)).toBe(2); // the page still answers
});

for (const [name, insert] of Object.entries(LATE_PLAYERS)) {
  test(`sandboxes a player added later: ${name}`, async ({ context, page }) => {
    await openMovie(page);
    await runBookmarklet(page);
    await page.evaluate(`(${insert})(${JSON.stringify(AD_PLAYER)})`);
    const frame = await adPlayerFrame(page);
    const opened = await newPagesDuring(context, () => frame.locator('#play').click());
    expect(urlsOf(opened)).toEqual([]);
  });
}

test('sandboxes a player already inside an open shadow root', async ({ context, page }) => {
  await openMovie(page);
  await page.evaluate((url) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const frame = document.createElement('iframe');
    frame.src = url;
    host.attachShadow({ mode: 'open' }).appendChild(frame);
  }, AD_PLAYER);
  await page.evaluate(BOOKMARKLET);
  const frame = await adPlayerFrame(page);
  const opened = await newPagesDuring(context, () => frame.locator('#play').click());
  expect(urlsOf(opened)).toEqual([]);
});

test('blocks window[n].open on a fresh frame of the page', async ({ context, page }) => {
  await openMovie(page);
  await runBookmarklet(page);
  const button = page.locator('[data-technique="frames-index-open"]');
  const opened = await newPagesDuring(context, () => button.click());
  expect(urlsOf(opened)).toEqual([]);
});

test.describe('a page that ran first and works against the bookmarklet', () => {
  test('a fake namespace does not stop it', async ({ page }) => {
    await openMovie(page);
    await page.evaluate(() => {
      const fake = { policy: {}, dom: {}, installGuard: () => ({ failed: [] }) };
      Object.defineProperty(window, '__popupShield', { get: () => fake, set() {} });
    });
    await runBookmarklet(page);
    await expect(page.locator('#player')).toHaveAttribute('sandbox', /allow-scripts/);
  });

  test('it says so when the page locked window.open', async ({ page }) => {
    await openMovie(page);
    await page.evaluate(() => {
      const open = window.open;
      Object.defineProperty(window, 'open', { value: open, writable: false, configurable: false });
    });
    await runBookmarklet(page);
    await expect(page.locator('#popup-shield-toast')).toContainText('solo in parte');
  });

  test('a fake "already active" marker is not taken at its word', async ({ page }) => {
    await openMovie(page);
    await page.evaluate(() => {
      Object.defineProperty(window, Symbol.for('popup-shield.guard'), { value: true });
    });
    await runBookmarklet(page);
    await expect(page.locator('#popup-shield-toast')).toContainText('solo in parte');
    await expect(page.locator('#player')).toHaveAttribute('sandbox', /allow-scripts/);
  });
});
