import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, chromium, expect } from '@playwright/test';
import { startFixtureServer } from './fixture-server.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const EXTENSION_DIR = join(ROOT, 'extension');
export const MOVIE_URL = 'http://www.tapemotion.com/movie.html';
export const OTHER_URL = 'http://other.test/page.html';
export const TRICKS_URL = 'http://www.tapemotion.com/tricks.html';
/** POPUP_SHIELD_DISABLE=1 runs the suites without the protection, to prove they then fail. */
export const PROTECTION_ENABLED = process.env.POPUP_SHIELD_DISABLE !== '1';

/** The MAIN-world content scripts, in the order the manifest injects them. */
export async function manifestContentScripts() {
  const manifest = JSON.parse(await readFile(join(EXTENSION_DIR, 'manifest.json'), 'utf8'));
  return manifest.content_scripts[0].js.map((file) => join(EXTENSION_DIR, file));
}

const withServer = base.extend({
  fixtureServer: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright requires object destructuring here.
    async ({}, use) => {
      const server = await startFixtureServer();
      await use(server);
      await server.close();
    },
    { scope: 'worker' },
  ],
});

/** A plain WebKit/Chromium context whose traffic goes to the fixture server. */
export const test = withServer.extend({
  context: async ({ browser, fixtureServer }, use) => {
    const context = await browser.newContext({ proxy: { server: fixtureServer.proxy } });
    await use(context);
    await context.close();
  },
});

/**
 * Chromium with the real unpacked extension. POPUP_SHIELD_DISABLE=1 launches the same
 * browser without it, to prove the suite fails when the extension is missing.
 */
export const extensionTest = withServer.extend({
  extensionEnabled: [PROTECTION_ENABLED, { option: true }],
  context: async ({ fixtureServer, extensionEnabled }, use) => {
    const userDataDir = await mkdtemp(join(tmpdir(), 'popup-shield-'));
    const args = extensionEnabled
      ? [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`]
      : [];
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      args,
      proxy: { server: fixtureServer.proxy },
    });
    await use(context);
    await context.close();
    await rm(userDataDir, { recursive: true, force: true });
  },
  serviceWorker: async ({ context, extensionEnabled }, use) => {
    if (!extensionEnabled) {
      await use(null);
      return;
    }
    const [running] = context.serviceWorkers();
    await use(running ?? (await context.waitForEvent('serviceworker')));
  },
  page: async ({ context, serviceWorker }, use) => {
    void serviceWorker; // the extension must be up before the first navigation
    const [first] = context.pages();
    await use(first ?? (await context.newPage()));
  },
});

export { expect };
