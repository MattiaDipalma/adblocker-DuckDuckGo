import { OTHER_URL, TRICKS_URL } from './fixtures.mjs';
import { newPagesDuring, sleep, watchAdRequests, watchBlockReports } from './popups.mjs';

const urlsOf = (pages) => pages.map((page) => page.url());

/** Page scripts that rewrite a link or form during the user's click, and what is clicked. */
const TAMPERED_CLICKS = [
  ['retarget-self', '#self'],
  ['rewrite-then-stop', '#blank'],
  ['stop-then-rewrite', '#blank'],
  ['form-retarget', '#submit'],
  ['mousedown-rewrite', '#self'],
  ['late-window-listener', '#self'],
  ['late-base', '#self'],
];

/** Invisible layers over the page: a click anywhere must not lead to an ad. */
const HIDDEN_LAYERS = [
  'overlay-same-tab',
  'overlay-unhides',
  'filter-overlay',
  'link-in-wrapper',
  'invisible-submit',
  'renamed-slot-overlay',
  'small-transparent',
];

/**
 * Real user clicks on tricks.html. `protect(page)` turns the protection on after the page
 * has loaded (the bookmarklet); with the extension or injected guard there is nothing to do.
 */
export function registerClickSuite(test, expect, protect = async () => {}) {
  async function openTricks(page, mode = '') {
    await page.goto(mode ? `${TRICKS_URL}?mode=${mode}` : TRICKS_URL);
    await protect(page);
  }

  test.describe('real clicks the page rewrites on the way', () => {
    for (const [mode, selector] of TAMPERED_CLICKS) {
      test(`${mode}: the click opens no ad`, async ({ context, page }) => {
        await openTricks(page, mode);
        const reports = watchBlockReports(page);
        const opened = await newPagesDuring(context, () => page.locator(selector).click());
        expect(urlsOf(opened)).toEqual([]);
        expect(page.url()).not.toContain('ads.test');
        expect(reports.length).toBeGreaterThan(0);
      });
    }

    for (const mode of HIDDEN_LAYERS) {
      test(`${mode}: a click on the page opens no ad`, async ({ context, page }) => {
        await openTricks(page, mode);
        if (mode === 'renamed-slot-overlay') {
          // The ad slot has renamed itself once its page has loaded.
          await expect(page.locator('html')).toHaveAttribute('data-slot-loaded', '1');
        }
        const reports = watchBlockReports(page);
        const opened = await newPagesDuring(context, () => page.mouse.click(400, 300));
        expect(urlsOf(opened)).toEqual([]);
        expect(page.url()).toContain(TRICKS_URL);
        expect(reports.length).toBeGreaterThan(0);
      });
    }
  });

  test('a plain click on a link of the site still works on this page', async ({ page }) => {
    await openTricks(page);
    await page.locator('#self').click();
    await expect(page).toHaveURL('http://www.tapemotion.com/other.html');
  });

  test('a cookie dialog keeps working after one of its links is blocked', async ({
    context,
    page,
  }) => {
    await openTricks(page, 'consent-dialog');
    const opened = await newPagesDuring(context, () => page.locator('#vendors').click());
    expect(urlsOf(opened)).toEqual([]);
    await page.locator('#reject').click();
    await expect(page.locator('html')).toHaveAttribute('data-consent', 'rejected');
  });

  test.describe('the user may still leave the site on purpose', () => {
    test('a visible link to another site, same tab', async ({ page }) => {
      await openTricks(page);
      await page.locator('#external').click();
      await expect(page).toHaveURL(OTHER_URL);
    });

    test('a script cannot ride on that click to send the tab to an ad', async ({ page }) => {
      await openTricks(page, 'redirect-on-click');
      const reports = watchBlockReports(page);
      const adRequests = watchAdRequests(page);
      await page.locator('#external').click();
      await expect(page).toHaveURL(OTHER_URL);
      expect(adRequests).toEqual([]);
      expect(reports).toContain('navigation');
    });

    test('a script cannot swap that link for an ad as it is clicked', async ({ page }) => {
      await openTricks(page, 'rewrite-external');
      const reports = watchBlockReports(page);
      const adRequests = watchAdRequests(page);
      await page.locator('#external').click();
      await sleep(900);
      expect(page.url()).not.toContain('ads.test');
      expect(adRequests).toEqual([]);
      expect(reports.length).toBeGreaterThan(0);
    });

    test('outbound click tracking may add a parameter to that link', async ({ page }) => {
      await openTricks(page, 'tracking-params');
      await page.locator('#external').click();
      await expect(page).toHaveURL(`${OTHER_URL}?utm_source=tapemotion`);
    });

    test('a file the site generates can still be downloaded', async ({ page }) => {
      await openTricks(page);
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#download').click(),
      ]);
      expect(download.suggestedFilename()).toBe('notes.txt');
    });

    test('a form posted to another site (payments, login)', async ({ page }) => {
      await openTricks(page);
      await page.locator('#external-submit').click();
      await expect(page).toHaveURL(/^http:\/\/other\.test\/page\.html/);
    });
  });

  test('page updates stay about as fast as on a page without protection', async ({ page }) => {
    const timeUpdates = () =>
      page.evaluate(() => {
        const list = document.createElement('ul');
        list.innerHTML = '<li>row</li>'.repeat(20_000);
        document.body.appendChild(list);
        const rows = list.children;
        const start = performance.now();
        for (let i = 0; i < 1_000; i += 1) rows[i * 7].innerHTML = `<b>row ${i}</b>`;
        for (let i = 0; i < 200; i += 1) {
          rows[i * 11].insertAdjacentHTML('afterend', '<li>new</li>');
        }
        return performance.now() - start;
      });
    await page.goto(OTHER_URL); // not a protected site: no guard there
    const unprotected = await timeUpdates();
    await openTricks(page);
    const protectedMs = await timeUpdates();
    // A scan of the whole page at each update takes about 7-80 times longer.
    expect(protectedMs).toBeLessThan(4 * unprotected + 150);
  });
}
