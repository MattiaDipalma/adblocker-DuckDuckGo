import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Checks the artifacts of `npm run build` (run before the unit tests by `npm test`).
const DIST = join(dirname(fileURLToPath(import.meta.url)), '../../dist');
const read = (name) => readFileSync(join(DIST, name), 'utf8');
const PREFIX = 'javascript:';

describe('bookmarklet build output', () => {
  const url = read('bookmarklet.txt').trim();
  const minified = read('bookmarklet.min.js');

  it('is a javascript: URL that decodes back to the minified script', () => {
    assert.ok(url.startsWith(PREFIX));
    assert.equal(decodeURIComponent(url.slice(PREFIX.length)), minified);
  });

  it('is plain ASCII with no raw spaces, so it can be pasted into a bookmark', () => {
    assert.match(url, /^[\x21-\x7e]+$/);
  });

  it('contains valid JavaScript', () => {
    assert.doesNotThrow(() => new vm.Script(minified));
  });

  it('bundles the guard, the frame sandboxing and the toast', () => {
    const source = read('bookmarklet.js');
    for (const marker of ['installGuard', 'createFrameSandbox', 'popup-shield-toast']) {
      assert.ok(source.includes(marker), `missing ${marker}`);
    }
  });

  it('keeps its namespace private: nothing on the page can stand in for it', () => {
    assert.ok(!minified.includes('__popupShield'));
  });

  it('install page offers exactly this bookmarklet', () => {
    const page = read('installa-bookmarklet.html');
    const escaped = url.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    assert.ok(page.includes(`href="${escaped}"`));
  });
});
