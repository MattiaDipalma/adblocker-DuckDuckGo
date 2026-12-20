/*
 * Property-based tests for the blocking decisions in policy.js.
 * Generators and the seeded runner live in ./support/pbt.mjs (seed: POLICY_PBT_SEED=<int>).
 */
import assert from 'node:assert/strict';
import { describe } from 'node:test';
import {
  allowlistTouches,
  DOMAIN,
  genAnyString,
  genAnyValue,
  genFlags,
  genForeignHost,
  genForeignUrl,
  genLabel,
  genLookalikeHost,
  genOtherDomain,
  genPath,
  genProtectedUrl,
  genRelative,
  KEYWORDS,
  P,
  property,
  randomCase,
  repeat,
  SITES,
  VERDICTS,
} from './support/pbt.mjs';

// ---------------------------------------------------------------------------------------------
// classifyTarget
// ---------------------------------------------------------------------------------------------

describe('classifyTarget properties', () => {
  const WHITESPACE = [' ', '\t', '\n', '\r', '\f'];
  const genPad = (r) => repeat(r, 0, 3, (rr) => rr.pick(WHITESPACE)).join('');
  const genUnknownName = (r) =>
    r.pick([
      () => `x${genLabel(r)}`,
      () => `_x${genLabel(r)}`,
      () => `_blank_${genLabel(r)}`,
      () => `_selfie`,
      () => `${genLabel(r)} ${genLabel(r)}`,
      () => `frame-${genLabel(r)}`,
    ])();

  property(
    'always answers with one of the five kinds',
    genAnyValue,
    (value) => {
      assert.ok(['self', 'new', 'top', 'parent', 'named'].includes(P.classifyTarget(value)));
    },
    { runs: 1000 },
  );

  property(
    'maps the HTML keywords, ignoring case and surrounding whitespace',
    (r) => {
      const keyword = r.pick(Object.keys(KEYWORDS));
      return { keyword, padded: genPad(r) + randomCase(r, keyword) + genPad(r) };
    },
    ({ keyword, padded }) => {
      assert.equal(P.classifyTarget(keyword), KEYWORDS[keyword]);
      assert.equal(P.classifyTarget(padded), KEYWORDS[keyword]);
    },
  );

  property(
    'is invariant to ASCII case and to surrounding whitespace',
    (r) => {
      const name = r.bool() ? genUnknownName(r) : r.pick(Object.keys(KEYWORDS));
      return { name, variant: genPad(r) + randomCase(r, name) + genPad(r) };
    },
    ({ name, variant }) => {
      assert.equal(P.classifyTarget(variant), P.classifyTarget(name));
    },
  );

  property(
    'gives "named" for unknown window names',
    (r) => {
      const name = genUnknownName(r);
      return { name, variant: genPad(r) + randomCase(r, name) + genPad(r) };
    },
    ({ name, variant }) => {
      assert.equal(P.classifyTarget(name), 'named');
      assert.equal(P.classifyTarget(variant), 'named');
    },
  );

  property(
    'gives "self" for empty, blank-only and non-string targets',
    (r) => {
      const blank = genPad(r);
      const nonString = r.pick([null, undefined, 0, 1, false, true, {}, [], 10n, Symbol('t')]);
      return { blank, nonString };
    },
    ({ blank, nonString }) => {
      assert.equal(P.classifyTarget(blank), 'self');
      assert.equal(P.classifyTarget(nonString), 'self');
    },
  );
});

// ---------------------------------------------------------------------------------------------
// decideActivation
// ---------------------------------------------------------------------------------------------

describe('decideActivation properties', () => {
  const genAnyUrl = (r) =>
    r.pick([genProtectedUrl, genForeignUrl, genRelative, genAnyString, genAnyValue])(r);

  const genProtectedDestination = (r) => {
    if (r.bool()) {
      return { url: genProtectedUrl(r), base: r.pick([undefined, genForeignUrl(r)]) };
    }
    return { url: genRelative(r), base: genProtectedUrl(r) };
  };

  const genNonHttpUrl = (r) => {
    const scheme = randomCase(r, r.pick(['javascript', 'data', 'about']));
    const lead = r.pick(['', ' ', '\t', '\n', '\u0000']);
    return `${lead}${scheme}:${r.pick(['blank', '', genAnyString(r), 'void(0)'])}`;
  };

  const genForeignDestination = (r) => {
    const foreign = genForeignHost(r);
    const base = genProtectedUrl(r);
    return r.pick([
      () => ({ url: genForeignUrl(r), base }),
      () => ({ url: `https://${DOMAIN}@${foreign}/`, base }),
      () => ({ url: `https://${DOMAIN}.${foreign}/`, base }),
      () => ({ url: `https://${foreign}/?u=${DOMAIN}#${DOMAIN}`, base }),
      () => ({ url: `https://${foreign}\\@${DOMAIN}/`, base }),
      () => ({ url: `//${foreign}${genPath(r)}`, base }),
      () => ({ url: `/\\${foreign}${genPath(r)}`, base }),
      () => ({ url: `\\\\${foreign}${genPath(r)}`, base }),
      () => ({ url: `${genLookalikeHost(r)}`.replace(/^/, 'https://'), base }),
    ])();
  };

  property(
    'allows everything that neither opens a new context nor navigates the top page',
    (r) => ({
      isTrusted: r.bool(),
      opensNewContext: r.pick([false, undefined]),
      navigatesTop: r.pick([false, undefined]),
      url: genAnyUrl(r),
      base: genAnyValue(r),
      sites: genAnyValue(r),
    }),
    (input) => assert.equal(P.decideActivation(input), 'allow'),
  );

  property(
    'blocks untrusted new-context / top navigation to any non-allowlisted URL',
    (r) => ({
      ...genFlags(r),
      isTrusted: false,
      url: genAnyUrl(r),
      base: r.pick([undefined, genProtectedUrl(r)]),
      sites: SITES,
    }),
    (input) => {
      if (allowlistTouches(input.url) || allowlistTouches(input.base)) return;
      assert.equal(P.decideActivation(input), 'block');
    },
  );

  property(
    'allows trusted new-context / top navigation to protected http(s) URLs',
    (r) => ({ ...genFlags(r), isTrusted: true, ...genProtectedDestination(r), sites: SITES }),
    (input) => assert.equal(P.decideActivation(input), 'allow'),
  );

  property(
    'blocks trusted javascript:, data: and about: URLs that open a new context',
    (r) => ({
      ...genFlags(r),
      isTrusted: r.bool(),
      url: genNonHttpUrl(r),
      base: r.pick([undefined, genProtectedUrl(r)]),
      sites: SITES,
    }),
    (input) => assert.equal(P.decideActivation(input), 'block'),
  );

  property(
    'blocks trusted navigation to foreign hosts, including host-confusion tricks',
    (r) => ({ ...genFlags(r), isTrusted: true, ...genForeignDestination(r), sites: SITES }),
    (input) => assert.equal(P.decideActivation(input), 'block'),
  );

  property(
    'is monotone in the allowed sites (more sites never turn allow into block)',
    (r) => {
      const small = repeat(r, 0, 2, (rr) => rr.pick([DOMAIN, genOtherDomain(rr), 'example.net']));
      const dest = r.bool() ? genProtectedDestination(r) : genForeignDestination(r);
      return {
        ...genFlags(r),
        isTrusted: true,
        ...dest,
        sites: small,
        bigger: [...small, ...repeat(r, 0, 2, (rr) => rr.pick([DOMAIN, genForeignHost(rr)]))],
      };
    },
    ({ bigger, ...input }) => {
      if (P.decideActivation(input) === 'allow') {
        assert.equal(P.decideActivation({ ...input, sites: bigger }), 'allow');
      }
    },
  );

  property(
    'never throws on garbage URLs and bases, and always returns allow or block',
    (r) => ({
      isTrusted: r.bool(),
      ...genFlags(r),
      url: genAnyValue(r),
      base: genAnyValue(r),
      sites: repeat(r, 0, 3, genAnyString),
    }),
    (input) => assert.ok(VERDICTS.includes(P.decideActivation(input))),
    { runs: 1000 },
  );
});

// ---------------------------------------------------------------------------------------------
// decideSuspectTab
// ---------------------------------------------------------------------------------------------

describe('decideSuspectTab properties', () => {
  const genBlank = (r) =>
    r.pick(['', null, undefined, 'about:blank', randomCase(r, 'about:blank')]);
  const genWatch = (r) => r.pick([0, r.int(1, 20000)]);
  const genBefore = (r, watchMs) => r.pick([-1, 0, watchMs - 1, r.int(-5, watchMs) - 1, -1e9]);
  const genAtOrAfter = (r, watchMs) =>
    r.pick([watchMs, watchMs + 1, watchMs + r.int(0, 1e6), Number.POSITIVE_INFINITY]);
  // A tab whose page has finished loading; the cap on still-loading tabs is out of the way.
  // `guardedSites: []`: no page guard runs there, so only the background can watch it.
  const verdict = (url, elapsedMs, watchMs, guardedSites = []) =>
    P.decideSuspectTab({
      url,
      elapsedMs,
      watchMs,
      maxWatchMs: Number.POSITIVE_INFINITY,
      loaded: true,
      sites: SITES,
      guardedSites,
    });

  property(
    'releases a loaded page of a guarded site at once, whatever the time',
    (r) => ({ url: genProtectedUrl(r), watchMs: genWatch(r), elapsedMs: r.int(-5, 1e6) }),
    ({ url, watchMs, elapsedMs }) => {
      assert.equal(verdict(url, elapsedMs, watchMs, SITES), 'release');
    },
  );

  property(
    'never releases a protected tab that is still loading before maxWatchMs',
    (r) => {
      const watchMs = genWatch(r);
      const maxWatchMs = watchMs + r.int(0, 100000);
      return { url: genProtectedUrl(r), watchMs, maxWatchMs, elapsedMs: r.int(-5, maxWatchMs - 1) };
    },
    ({ url, watchMs, maxWatchMs, elapsedMs }) => {
      const input = { url, elapsedMs, watchMs, maxWatchMs, loaded: false, sites: SITES };
      assert.equal(P.decideSuspectTab(input), 'wait');
    },
  );

  property(
    'never releases before watchMs, whatever the URL',
    (r) => {
      const watchMs = r.int(1, 20000);
      const url = r.pick([genProtectedUrl, genForeignUrl, genBlank, genAnyString, genAnyValue])(r);
      return { url, watchMs, elapsedMs: r.int(-5, watchMs - 1) };
    },
    ({ url, watchMs, elapsedMs }) => {
      assert.notEqual(verdict(url, elapsedMs, watchMs), 'release');
    },
    { runs: 1000 },
  );

  property(
    'closes a foreign http(s) URL at any elapsed time',
    (r) => {
      const watchMs = genWatch(r);
      const elapsedMs = r.pick([genBefore, genAtOrAfter])(r, watchMs);
      return { url: genForeignUrl(r), watchMs, elapsedMs };
    },
    ({ url, watchMs, elapsedMs }) => assert.equal(verdict(url, elapsedMs, watchMs), 'close'),
  );

  property(
    'waits on a blank URL before watchMs and closes it at or after',
    (r) => {
      const watchMs = genWatch(r);
      return {
        url: genBlank(r),
        watchMs,
        before: genBefore(r, watchMs),
        after: genAtOrAfter(r, watchMs),
      };
    },
    ({ url, watchMs, before, after }) => {
      if (before < watchMs) assert.equal(verdict(url, before, watchMs), 'wait');
      assert.equal(verdict(url, after, watchMs), 'close');
    },
  );

  property(
    'waits on a protected URL before watchMs and releases it at or after',
    (r) => {
      const watchMs = genWatch(r);
      return {
        url: genProtectedUrl(r),
        watchMs,
        before: genBefore(r, watchMs),
        after: genAtOrAfter(r, watchMs),
      };
    },
    ({ url, watchMs, before, after }) => {
      if (before < watchMs) assert.equal(verdict(url, before, watchMs), 'wait');
      assert.equal(verdict(url, after, watchMs), 'release');
    },
  );

  property(
    'a verdict other than wait is final as time moves forward',
    (r) => {
      const watchMs = genWatch(r);
      const url = r.pick([genProtectedUrl, genForeignUrl, genBlank, genAnyString])(r);
      const first = r.int(-10, 30000);
      return { url, watchMs, first, later: first + r.int(0, 30000) };
    },
    ({ url, watchMs, first, later }) => {
      const early = verdict(url, first, watchMs);
      if (early !== 'wait') assert.equal(verdict(url, later, watchMs), early);
    },
  );

  property(
    'never throws on garbage and only returns wait, close or release',
    (r) => ({
      url: genAnyValue(r),
      elapsedMs: r.pick([0, -1, 5000, Number.POSITIVE_INFINITY, r.int(0, 20000)]),
      watchMs: r.pick([0, 5000, r.int(0, 20000)]),
      sites: repeat(r, 0, 3, genAnyString),
    }),
    (input) => assert.ok(['wait', 'close', 'release'].includes(P.decideSuspectTab(input))),
    { runs: 1000 },
  );
});
