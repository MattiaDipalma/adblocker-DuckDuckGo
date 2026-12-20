import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const POLICY_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../extension/src/core/policy.js',
);

await import(pathToFileURL(POLICY_PATH).href);
const P = globalThis.__popupShield.policy;
const SITES = P.CONFIG.protectedSites;

describe('policy.js loading', () => {
  it('works as a classic script in a fresh realm (content script / bookmarklet)', () => {
    const sandbox = { URL };
    vm.runInNewContext(readFileSync(POLICY_PATH, 'utf8'), sandbox);
    const policy = sandbox.__popupShield.policy;
    assert.equal(policy.isProtectedUrl('https://www.tapemotion.com/en/movies'), true);
  });

  it('works as an ES module (background service worker)', () => {
    assert.equal(typeof P.decideSuspectTab, 'function');
    assert.ok(Object.isFrozen(P.CONFIG));
  });

  it('protects tapemotion.com by default', () => {
    assert.deepEqual([...SITES], ['tapemotion.com']);
  });
});

describe('hostMatchesDomain', () => {
  it('matches the domain itself and its subdomains, case-insensitively', () => {
    assert.equal(P.hostMatchesDomain('tapemotion.com', 'tapemotion.com'), true);
    assert.equal(P.hostMatchesDomain('www.tapemotion.com', 'tapemotion.com'), true);
    assert.equal(P.hostMatchesDomain('WWW.TapeMotion.COM', 'tapemotion.com'), true);
  });

  it('rejects look-alike hosts', () => {
    assert.equal(P.hostMatchesDomain('eviltapemotion.com', 'tapemotion.com'), false);
    assert.equal(P.hostMatchesDomain('tapemotion.com.evil.net', 'tapemotion.com'), false);
    assert.equal(P.hostMatchesDomain('', 'tapemotion.com'), false);
    assert.equal(P.hostMatchesDomain('tapemotion.com', ''), false);
  });
});

describe('URL classification', () => {
  it('detects protected http(s) URLs only', () => {
    assert.equal(P.isProtectedUrl('https://www.tapemotion.com/en/movie/1'), true);
    assert.equal(P.isProtectedUrl('http://tapemotion.com/'), true);
    assert.equal(P.isProtectedUrl('https://ads.example/landing'), false);
    assert.equal(P.isProtectedUrl('ftp://tapemotion.com/'), false);
    assert.equal(P.isProtectedUrl('not a url'), false);
    assert.equal(P.isProtectedUrl(''), false);
  });

  it('resolves relative destinations against a base', () => {
    const base = 'https://www.tapemotion.com/en/movies';
    assert.equal(P.isAllowedDestination('/en/movie/2', SITES, base), true);
    assert.equal(P.isAllowedDestination('//ads.example/x', SITES, base), false);
  });

  it('never allows non-http destinations', () => {
    assert.equal(P.isAllowedDestination('javascript:alert(1)', SITES), false);
    assert.equal(P.isAllowedDestination('data:text/html,hi', SITES), false);
    assert.equal(P.isAllowedDestination('about:blank', SITES), false);
  });

  it('allows popups only for the explicit allowlist, which is empty by default', () => {
    assert.deepEqual([...P.CONFIG.allowedPopupHosts], []);
    assert.equal(P.isExplicitlyAllowedPopup('https://www.tapemotion.com/'), false);
    assert.equal(P.isExplicitlyAllowedPopup('https://ads.example/'), false);
  });

  it('builds the site list for the page a bookmarklet runs on', () => {
    assert.deepEqual(P.sitesForPage('www.example.org'), ['example.org', 'tapemotion.com']);
    assert.deepEqual(P.sitesForPage(''), ['tapemotion.com']);
  });
});

describe('resolveTopHost / shouldGuardContext', () => {
  const frame = (extra) => ({ isTop: false, ownHost: 'player.example', ...extra });

  it('uses the own host for the top frame', () => {
    assert.equal(
      P.resolveTopHost({ isTop: true, ownHost: 'WWW.TAPEMOTION.COM' }),
      'www.tapemotion.com',
    );
  });

  it('uses the outermost ancestor origin for subframes', () => {
    const ctx = frame({
      ancestorOrigins: ['https://middle.example', 'https://www.tapemotion.com'],
    });
    assert.equal(P.resolveTopHost(ctx), 'www.tapemotion.com');
  });

  it('returns an empty host when the outermost ancestor is masked', () => {
    assert.equal(P.resolveTopHost(frame({ ancestorOrigins: ['null'] })), '');
  });

  it('falls back to the same-origin top, then to the referrer of a direct child', () => {
    assert.equal(
      P.resolveTopHost(frame({ sameOriginTopHost: 'tapemotion.com' })),
      'tapemotion.com',
    );
    const viaReferrer = frame({ referrer: 'https://www.tapemotion.com/x', parentIsTop: true });
    assert.equal(P.resolveTopHost(viaReferrer), 'www.tapemotion.com');
    const nested = frame({ referrer: 'https://www.tapemotion.com/x', parentIsTop: false });
    assert.equal(P.resolveTopHost(nested), '');
  });

  it('guards frames under a protected top page, except captcha/challenge frames', () => {
    const guards = (ownUrl, topHost) => P.shouldGuardContext({ ownUrl, topHost });
    assert.equal(guards('https://player.example/e/1', 'tapemotion.com'), true);
    assert.equal(guards('https://player.example/e/1', 'news.example'), false);
    assert.equal(guards('https://challenges.cloudflare.com/cdn-cgi/x', 'tapemotion.com'), false);
    assert.equal(guards('https://newassets.hcaptcha.com/captcha', 'tapemotion.com'), false);
    assert.equal(guards('https://www.google.com/recaptcha/api2/anchor', 'tapemotion.com'), false);
  });

  it('leaves only reCAPTCHA alone on www.google.com, not its redirects', () => {
    assert.equal(P.isExcludedFrameUrl('https://www.google.com/recaptcha/api2/anchor'), true);
    assert.equal(P.isExcludedFrameUrl('https://www.google.com/url?q=https://ads.example/'), false);
    assert.equal(P.isExcludedFrameUrl('https://www.recaptcha.net/recaptcha/api.js'), true);
    assert.equal(P.isExcludedFrameUrl('https://player.example/'), false);
    assert.equal(P.isExcludedFrameUrl('not a url'), false);
  });
});

describe('classifyTarget', () => {
  it('maps link/form targets to navigation kinds', () => {
    assert.equal(P.classifyTarget(''), 'self');
    assert.equal(P.classifyTarget(null), 'self');
    assert.equal(P.classifyTarget(' _SELF '), 'self');
    assert.equal(P.classifyTarget('_blank'), 'new');
    assert.equal(P.classifyTarget('_Top'), 'top');
    assert.equal(P.classifyTarget('_parent'), 'parent');
    assert.equal(P.classifyTarget('playerFrame'), 'named');
    assert.equal(P.classifyTarget('_new'), 'named');
  });
});

describe('decideActivation', () => {
  const base = { sites: SITES, isTrusted: true, opensNewContext: true, navigatesTop: false };

  it('lets ordinary same-context navigation through', () => {
    const d = P.decideActivation({ ...base, opensNewContext: false, url: 'https://ads.example/' });
    assert.equal(d, 'allow');
  });

  it('blocks a real click that would open a foreign site in a new tab', () => {
    assert.equal(P.decideActivation({ ...base, url: 'https://ads.example/' }), 'block');
  });

  it('allows a real click that opens the protected site in a new tab', () => {
    assert.equal(P.decideActivation({ ...base, url: 'https://www.tapemotion.com/m/2' }), 'allow');
  });

  it('blocks script-made new tabs even towards the protected site (tab-under)', () => {
    const d = P.decideActivation({ ...base, isTrusted: false, url: 'https://www.tapemotion.com/' });
    assert.equal(d, 'block');
  });

  it('treats top navigation from a subframe like a new context', () => {
    const top = { ...base, opensNewContext: false, navigatesTop: true };
    assert.equal(P.decideActivation({ ...top, url: 'https://ads.example/' }), 'block');
    assert.equal(P.decideActivation({ ...top, url: 'https://tapemotion.com/' }), 'allow');
  });
});

describe('decideSuspectTab', () => {
  const watchMs = 5000;
  const maxWatchMs = 60000;
  const decide = (url, elapsedMs, loaded = true) =>
    P.decideSuspectTab({ url, elapsedMs, watchMs, maxWatchMs, loaded, sites: SITES });

  it('closes a tab that shows a foreign page, at any time', () => {
    assert.equal(decide('https://ads.example/landing', 0), 'close');
    assert.equal(decide('https://ads.example/landing', 4999), 'close');
    assert.equal(decide('data:text/html,ad', 10), 'close');
  });

  it('releases a protected-site tab once its page has loaded (its own guard takes over)', () => {
    assert.equal(decide('https://www.tapemotion.com/out?to=ad', 100, false), 'wait');
    assert.equal(decide('https://www.tapemotion.com/movie', 100), 'release');
    assert.equal(decide('https://www.tapemotion.com/movie', watchMs), 'release');
  });

  it('keeps watching a tab on an allowed host without a guard until the window ends', () => {
    const allowed = (url, elapsedMs) =>
      P.decideSuspectTab({
        url,
        elapsedMs,
        watchMs,
        maxWatchMs,
        loaded: true,
        sites: SITES,
        guardedSites: [],
      });
    assert.equal(allowed('https://www.tapemotion.com/movie', 100), 'wait');
    assert.equal(allowed('https://www.tapemotion.com/movie', watchMs), 'release');
  });

  it('keeps watching a protected-site tab that is still loading (a slow bounce)', () => {
    assert.equal(decide('https://www.tapemotion.com/out?to=ad', watchMs, false), 'wait');
    assert.equal(decide('https://www.tapemotion.com/out?to=ad', maxWatchMs - 1, false), 'wait');
    assert.equal(decide('https://www.tapemotion.com/out?to=ad', maxWatchMs, false), 'release');
  });

  it('waits for blank tabs and closes them if they stay blank', () => {
    assert.equal(decide('', 0), 'wait');
    assert.equal(decide('about:blank', 1000), 'wait');
    assert.equal(decide(undefined, watchMs), 'close');
    assert.equal(decide('about:blank', watchMs + 1), 'close');
  });
});
