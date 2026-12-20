import { defineConfig } from '@playwright/test';

// Every project talks to the local fixture server through an HTTP proxy, so the
// real protected host name (www.tapemotion.com) is used without touching the network.
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 4,
  reporter: [['list']],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  projects: [
    // The real unpacked extension (content scripts + service worker) in Chromium.
    { name: 'extension-chromium', testMatch: 'extension.spec.mjs' },
    // The same content scripts injected at document start in WebKit (DuckDuckGo's engine).
    { name: 'guard-webkit', testMatch: 'guard.spec.mjs', use: { browserName: 'webkit' } },
    // The bookmarklet, run after page load like DuckDuckGo does.
    {
      name: 'bookmarklet-webkit',
      testMatch: 'bookmarklet.spec.mjs',
      use: { browserName: 'webkit' },
    },
    {
      name: 'bookmarklet-chromium',
      testMatch: 'bookmarklet.spec.mjs',
      use: { browserName: 'chromium' },
    },
  ],
});
