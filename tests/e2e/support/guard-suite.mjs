import { registerClickSuite } from './click-suite.mjs';
import { MOVIE_URL, OTHER_URL } from './fixtures.mjs';
import { lastResult, newPagesDuring, watchBlockReports } from './popups.mjs';
import { FRAME_TECHNIQUES, TOP_TECHNIQUES } from './techniques.mjs';

const urlsOf = (pages) => pages.map((page) => page.url());

/**
 * Behaviour every guarded browser must show, whether the guard comes from the
 * installed extension (Chromium) or from the same files injected at document start (WebKit).
 */
export function registerGuardSuite(test, expect) {
  test.describe('top page of tapemotion.com', () => {
    for (const technique of TOP_TECHNIQUES) {
      test(`blocks ${technique}`, async ({ context, page }) => {
        await page.goto(MOVIE_URL);
        const reports = watchBlockReports(page);
        const button = page.locator(`[data-technique="${technique}"]`);
        const opened = await newPagesDuring(context, () => button.click());
        expect(urlsOf(opened)).toEqual([]);
        expect(page.url()).toBe(MOVIE_URL);
        expect(await lastResult(page)).not.toContain(':error');
        expect(reports.length).toBeGreaterThan(0);
      });
    }

    test('hands ad scripts a decoy window so they do not retry', async ({ context, page }) => {
      await page.goto(MOVIE_URL);
      const button = page.locator('[data-technique="open"]');
      const opened = await newPagesDuring(context, () => button.click());
      expect(urlsOf(opened)).toEqual([]);
      // Blocked, yet window.open returned an object (not null), as if the popup had opened.
      expect(await lastResult(page)).toBe('open:object');
    });

    test('still follows normal links within the site', async ({ page }) => {
      await page.goto(MOVIE_URL);
      await page.locator('#internal-same-tab').click();
      await expect(page).toHaveURL('http://www.tapemotion.com/other.html');
    });
  });

  test.describe('cross-origin player iframe', () => {
    for (const technique of FRAME_TECHNIQUES) {
      test(`blocks ${technique}`, async ({ context, page }) => {
        await page.goto(MOVIE_URL);
        const reports = watchBlockReports(page);
        const button = page.frameLocator('#player').locator(`[data-technique="${technique}"]`);
        const opened = await newPagesDuring(context, () => button.click());
        expect(urlsOf(opened)).toEqual([]);
        expect(page.url()).toBe(MOVIE_URL);
        expect(reports.length).toBeGreaterThan(0);
      });
    }

    test('the player still gets the click that triggered a popunder', async ({ context, page }) => {
      await page.goto(`${MOVIE_URL}?player=popunder.html`);
      const player = page.frameLocator('#player');
      const opened = await newPagesDuring(context, () => player.locator('#play').click());
      expect(urlsOf(opened)).toEqual([]);
      await expect(player.locator('html')).toHaveAttribute('data-played', '1');
    });

    for (const fixture of ['overlay.html', 'shadow-overlay.html']) {
      test(`an invisible ad overlay (${fixture}) is blocked, then lets clicks through`, async ({
        context,
        page,
      }) => {
        await page.goto(`${MOVIE_URL}?player=${fixture}`);
        const player = page.frameLocator('#player');
        const opened = await newPagesDuring(context, () => player.locator('#stage').click());
        expect(urlsOf(opened)).toEqual([]);
        await player.locator('#stage').click();
        await expect(player.locator('html')).toHaveAttribute('data-played', '1');
      });
    }
  });

  registerClickSuite(test, expect);

  test.describe('sites that are not protected (controls)', () => {
    test('window.open still opens popups on another site', async ({ context, page }) => {
      await page.goto(OTHER_URL);
      const button = page.locator('[data-technique="open"]');
      const opened = await newPagesDuring(context, () => button.click());
      expect(opened).toHaveLength(1);
      await expect(opened[0]).toHaveURL(/^http:\/\/ads\.test\/landing\.html/);
    });

    test('a player iframe on another site can still open popups', async ({ context, page }) => {
      await page.goto(OTHER_URL);
      const button = page.frameLocator('#player').locator('[data-technique="open"]');
      const opened = await newPagesDuring(context, () => button.click());
      expect(opened).toHaveLength(1);
    });
  });
}
