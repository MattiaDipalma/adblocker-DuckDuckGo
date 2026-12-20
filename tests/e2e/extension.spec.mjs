import { expect, MOVIE_URL, OTHER_URL, extensionTest as test } from './support/fixtures.mjs';
import { registerGuardSuite } from './support/guard-suite.mjs';
import { openAdPages, sleep } from './support/popups.mjs';

// The real unpacked extension in Chromium: content scripts + background service worker.
registerGuardSuite(test, expect);

const adUrlsOpen = (context) => openAdPages(context).map((page) => page.url());

test.describe('background safety net', () => {
  test('closes a new tab that bounces from the site to an ad (HTTP redirect)', async ({
    context,
    page,
  }) => {
    await page.goto(MOVIE_URL);
    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('#bounce-302').click(),
    ]);
    await popup.waitForEvent('close', { timeout: 4_000 });
  });

  test('closes a new tab whose redirect to an ad takes longer than the watch window', async ({
    context,
    page,
  }) => {
    await page.goto(MOVIE_URL);
    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('#bounce-slow').click(),
    ]);
    await popup.waitForEvent('close', { timeout: 12_000 });
  });

  test('no ad survives a bounce through a script on the site', async ({ context, page }) => {
    await page.goto(MOVIE_URL);
    await page.locator('#bounce-js').click();
    await sleep(3_000);
    expect(adUrlsOpen(context)).toEqual([]);
  });

  test('no ad survives window[n].open on the page, which skips the page guard', async ({
    context,
    page,
  }) => {
    await page.goto(MOVIE_URL);
    await page.locator('[data-technique="frames-index-open"]').click();
    await sleep(3_000);
    expect(adUrlsOpen(context)).toEqual([]);
  });

  test('no ad survives window[n].open inside the player', async ({ context, page }) => {
    await page.goto(MOVIE_URL);
    await page.frameLocator('#player').locator('[data-technique="frames-index-open"]').click();
    await sleep(3_000);
    expect(adUrlsOpen(context)).toEqual([]);
  });

  test('keeps a new tab the user opens on the site itself', async ({ context, page }) => {
    await page.goto(MOVIE_URL);
    const [tab] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('#internal-blank').click(),
    ]);
    await sleep(5_800); // longer than the background's watch window
    expect(tab.isClosed()).toBe(false);
    await expect(tab).toHaveURL('http://www.tapemotion.com/other.html');
  });

  test('keeps a new tab on the site that is slow to load', async ({ context, page }) => {
    await page.goto(MOVIE_URL);
    const [tab] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('#slow-internal').click(),
    ]);
    await sleep(8_000);
    expect(tab.isClosed()).toBe(false);
    await expect(tab).toHaveURL('http://www.tapemotion.com/other.html');
  });

  test('keeps a tab opened from the site when the user types another address in it', async ({
    context,
    page,
  }) => {
    await page.goto(MOVIE_URL);
    const [tab] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('#internal-blank').click(),
    ]);
    await tab.waitForLoadState();
    await tab.goto(OTHER_URL); // like typing in the address bar, within the watch window
    await sleep(5_800);
    expect(tab.isClosed()).toBe(false);
  });

  test('keeps a tab opened from the site when the user follows a link out of it', async ({
    context,
    page,
  }) => {
    await page.goto(MOVIE_URL);
    const [tab] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('#internal-blank').click(),
    ]);
    await tab.waitForLoadState();
    await tab.locator('#trailer').click();
    await sleep(1_500);
    expect(tab.isClosed()).toBe(false);
    await expect(tab).toHaveURL(OTHER_URL);
  });

  test('never closes a tab the user opens from the browser while on the site', async ({
    context,
    page,
  }) => {
    await page.goto(MOVIE_URL);
    // Like Cmd+T or a bookmark opened in a new tab: Chrome may still record the movie tab
    // as the new tab's opener, although the page did not open it.
    const tab = await context.newPage();
    await tab.goto(OTHER_URL);
    await sleep(5_800); // longer than the background's watch window
    expect(tab.isClosed()).toBe(false);
  });

  test('counts closed tabs on the toolbar badge', async ({ context, page, serviceWorker }) => {
    await page.goto(MOVIE_URL);
    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('#bounce-302').click(),
    ]);
    await popup.waitForEvent('close', { timeout: 4_000 });
    const badge = await serviceWorker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'http://www.tapemotion.com/*' });
      return chrome.action.getBadgeText({ tabId: tab.id });
    });
    expect(badge).toBe('1');
  });
});
