import { expect, manifestContentScripts, PROTECTION_ENABLED, test } from './support/fixtures.mjs';
import { registerGuardSuite } from './support/guard-suite.mjs';

// WebKit is DuckDuckGo's engine but cannot load the extension in Playwright, so the
// manifest's MAIN-world content scripts are injected at document start in every frame.
const guardedTest = test.extend({
  context: async ({ context }, use) => {
    if (PROTECTION_ENABLED) {
      for (const path of await manifestContentScripts()) await context.addInitScript({ path });
    }
    await use(context);
  },
});

registerGuardSuite(guardedTest, expect);
