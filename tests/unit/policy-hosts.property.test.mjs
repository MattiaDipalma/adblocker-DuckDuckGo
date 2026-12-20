/*
 * Property-based tests for host matching, URL helpers and frame context in policy.js.
 * Generators and the seeded runner live in ./support/pbt.mjs (seed: POLICY_PBT_SEED=<int>).
 */
import assert from 'node:assert/strict';
import { describe } from 'node:test';
import {
  createRng,
  DOMAIN,
  FOREIGN_SUFFIXES,
  genAnyString,
  genAnyValue,
  genForeignHost,
  genForeignUrl,
  genHttpUrl,
  genLabel,
  genLabels,
  genLookalikeHost,
  genOtherDomain,
  genPath,
  genProtectedHost,
  genProtectedUrl,
  genRelative,
  P,
  property,
  randomCase,
  repeat,
  SITES,
} from './support/pbt.mjs';

// ---------------------------------------------------------------------------------------------
// hostMatchesDomain / hostInList
// ---------------------------------------------------------------------------------------------

describe('hostMatchesDomain properties', () => {
  const genDomain = (r) => (r.bool() ? DOMAIN : genOtherDomain(r));

  property(
    'is case-insensitive',
    (r) => {
      const domain = genDomain(r);
      const host = r.pick([
        () => domain,
        () => `${genLabels(r, 1, 3).join('.')}.${domain}`,
        () => genForeignHost(r),
        () => genLookalikeHost(r),
      ])();
      return { host, domain, hostCased: randomCase(r, host), domainCased: randomCase(r, domain) };
    },
    ({ host, domain, hostCased, domainCased }) => {
      const expected = P.hostMatchesDomain(host, domain);
      assert.equal(P.hostMatchesDomain(hostCased, domain), expected);
      assert.equal(P.hostMatchesDomain(host, domainCased), expected);
      assert.equal(P.hostMatchesDomain(hostCased, domainCased), expected);
    },
  );

  property(
    'ignores one trailing dot on either side',
    (r) => {
      const domain = genDomain(r);
      const host = r.pick([
        () => domain,
        () => `${genLabel(r)}.${domain}`,
        () => genForeignHost(r),
        () => genLookalikeHost(r),
      ])();
      return { host, domain };
    },
    ({ host, domain }) => {
      const expected = P.hostMatchesDomain(host, domain);
      assert.equal(P.hostMatchesDomain(`${host}.`, domain), expected);
      assert.equal(P.hostMatchesDomain(host, `${domain}.`), expected);
      assert.equal(P.hostMatchesDomain(`${host}.`, `${domain}.`), expected);
    },
  );

  property(
    'is reflexive for non-empty hosts',
    (r) => (r.bool() ? randomCase(r, genProtectedHost(r)) : genAnyString(r)),
    (host) => {
      const normalized = host.toLowerCase().replace(/\.$/, '');
      if (normalized === '') return;
      assert.equal(P.hostMatchesDomain(host, host), true);
      if (!host.endsWith('.')) assert.equal(P.hostMatchesDomain(`${host}.`, host), true);
    },
  );

  property(
    'accepts every label + "." + domain and rejects the reverse',
    (r) => {
      const domain = genDomain(r);
      const sub = `${genLabels(r, 1, 3).join('.')}.${domain}`;
      return { domain, host: randomCase(r, sub) + (r.bool(0.2) ? '.' : '') };
    },
    ({ domain, host }) => {
      assert.equal(P.hostMatchesDomain(host, domain), true);
      assert.equal(P.hostMatchesDomain(domain, host), false);
    },
  );

  property(
    'rejects look-alikes of the protected domain',
    (r) => ({
      prefixed: `${genLabel(r)}${DOMAIN}`,
      suffixed: `${DOMAIN}.${r.pick(FOREIGN_SUFFIXES)}`,
      parent: DOMAIN.slice(DOMAIN.indexOf('.') + 1),
      sibling: `${genLabel(r)}-${DOMAIN}`,
      lookalike: genLookalikeHost(r),
    }),
    (hosts) => {
      for (const host of Object.values(hosts)) {
        assert.equal(P.hostMatchesDomain(host, DOMAIN), false, host);
        assert.equal(P.hostMatchesDomain(randomCase(createRng(1), host), DOMAIN), false);
      }
    },
  );

  property(
    'rejects look-alikes of generated domains',
    (r) => {
      const domain = genOtherDomain(r);
      return { domain, prefixed: `${genLabel(r)}${domain}`, suffixed: `${domain}.evil.test` };
    },
    ({ domain, prefixed, suffixed }) => {
      assert.equal(P.hostMatchesDomain(prefixed, domain), false);
      assert.equal(P.hostMatchesDomain(suffixed, domain), false);
    },
  );

  property(
    'is transitive along subdomain chains',
    (r) => {
      const c = genDomain(r);
      const b = `${genLabel(r)}.${c}`;
      return { a: `${genLabel(r)}.${b}`, b, c };
    },
    ({ a, b, c }) => {
      assert.equal(P.hostMatchesDomain(a, b), true);
      assert.equal(P.hostMatchesDomain(b, c), true);
      assert.equal(P.hostMatchesDomain(a, c), true);
    },
  );

  property(
    'is false for empty inputs',
    (r) => ({ host: r.pick(['', '.']), other: r.pick([DOMAIN, genAnyString(r), '', '.']) }),
    ({ host, other }) => {
      assert.equal(P.hostMatchesDomain(host, other), false);
      assert.equal(P.hostMatchesDomain(other, host), false);
    },
  );

  property(
    'never throws and is false when an argument is not a string',
    (r) => ({ a: genAnyValue(r), b: genAnyValue(r) }),
    ({ a, b }) => {
      const result = P.hostMatchesDomain(a, b);
      assert.equal(typeof result, 'boolean');
      if (typeof a !== 'string' || typeof b !== 'string') assert.equal(result, false);
    },
  );

  property(
    'hostInList agrees with an any-of over hostMatchesDomain',
    (r) => ({
      host: r.bool() ? randomCase(r, genProtectedHost(r)) : genForeignHost(r),
      list: repeat(r, 0, 3, (rr) => rr.pick([DOMAIN, genOtherDomain(rr), genForeignHost(rr)])),
    }),
    ({ host, list }) => {
      const expected = list.some((domain) => P.hostMatchesDomain(host, domain));
      assert.equal(P.hostInList(host, list), expected);
    },
  );
});

// ---------------------------------------------------------------------------------------------
// URL helpers, isAllowedDestination, isExplicitlyAllowedPopup, sitesForPage
// ---------------------------------------------------------------------------------------------

describe('URL helper properties', () => {
  property(
    'parseUrl never throws, returns a URL or null, and null for non-strings',
    (r) => ({ input: genAnyValue(r), base: r.pick([undefined, genAnyValue(r)]) }),
    ({ input, base }) => {
      const parsed = P.parseUrl(input, base);
      assert.ok(parsed === null || parsed instanceof URL);
      if (typeof input !== 'string') assert.equal(parsed, null);
    },
    { runs: 1000 },
  );

  property(
    'hostOf and isHttpUrl never throw on strings and stay consistent',
    genAnyString,
    (text) => {
      const host = P.hostOf(text);
      assert.equal(typeof host, 'string');
      assert.equal(host, host.toLowerCase());
      assert.equal(typeof P.isHttpUrl(text), 'boolean');
      if (P.parseUrl(text) === null) assert.equal(host, '');
      if (P.isHttpUrl(text)) assert.notEqual(host, '');
    },
    { runs: 1000 },
  );

  property(
    'hostOf, isHttpUrl and isProtectedUrl never throw on non-string input',
    genAnyValue,
    (value) => {
      assert.equal(typeof P.hostOf(value), 'string');
      assert.equal(typeof P.isHttpUrl(value), 'boolean');
      assert.equal(typeof P.isProtectedUrl(value), 'boolean');
    },
  );

  property(
    'URL objects and their href strings are interchangeable',
    (r) => (r.bool() ? genProtectedUrl(r) : genForeignUrl(r)),
    (text) => {
      const url = new URL(text);
      assert.equal(P.hostOf(url), P.hostOf(text));
      assert.equal(P.isHttpUrl(url), P.isHttpUrl(text));
      assert.equal(P.isProtectedUrl(url), P.isProtectedUrl(text));
    },
  );

  property(
    'absoluteUrl is "" or an idempotent absolute href',
    (r) => ({
      input: r.pick([genProtectedUrl, genForeignUrl, genRelative, genAnyString])(r),
      base: genProtectedUrl(r),
    }),
    ({ input, base }) => {
      const once = P.absoluteUrl(input, base);
      if (once === '') return;
      assert.equal(P.absoluteUrl(once), once);
      assert.equal(P.absoluteUrl(once, base), once);
    },
  );

  property(
    'isProtectedUrl is true exactly for http(s) URLs on the protected site',
    (r) => {
      const scheme = r.pick(['http', 'https', 'ftp', 'ws', 'wss', 'file']);
      const host = r.pick([genProtectedHost, genForeignHost, genLookalikeHost])(r);
      return { scheme, host, url: genHttpUrl(r, randomCase(r, host), scheme) };
    },
    ({ scheme, host, url }) => {
      const expected = ['http', 'https'].includes(scheme) && P.hostMatchesDomain(host, DOMAIN);
      assert.equal(P.isProtectedUrl(url), expected);
    },
  );
});

describe('isAllowedDestination properties', () => {
  const genSites = (r) =>
    repeat(r, 0, 3, (rr) => rr.pick([DOMAIN, 'example.net', 'ads.invalid', genOtherDomain(rr)]));

  property(
    'agrees with scheme + host matching for absolute URLs, regardless of base',
    (r) => {
      const scheme = r.pick(['http', 'https', 'ftp', 'ws', 'wss']);
      const host = r.pick([genProtectedHost, genForeignHost, genLookalikeHost])(r);
      return {
        scheme,
        host,
        sites: genSites(r),
        url: genHttpUrl(r, randomCase(r, host), scheme),
        base: r.pick([undefined, genProtectedUrl(r), genForeignUrl(r)]),
      };
    },
    ({ scheme, host, sites, url, base }) => {
      const expected =
        ['http', 'https'].includes(scheme) && sites.some((s) => P.hostMatchesDomain(host, s));
      assert.equal(P.isAllowedDestination(url, sites, base), expected);
    },
  );

  property(
    'resolves relative URLs against the base',
    (r) => ({
      url: genRelative(r),
      protectedBase: genProtectedUrl(r),
      foreignBase: genForeignUrl(r),
    }),
    ({ url, protectedBase, foreignBase }) => {
      assert.equal(P.isAllowedDestination(url, SITES, protectedBase), true);
      assert.equal(P.isAllowedDestination(url, SITES, foreignBase), false);
      assert.equal(P.isAllowedDestination(url, SITES, undefined), false);
    },
  );

  property(
    'treats protocol-relative URLs by their own host, not the base host',
    (r) => ({
      foreign: genForeignHost(r),
      own: randomCase(r, genProtectedHost(r)),
      path: genPath(r),
      bases: [genProtectedUrl(r), genForeignUrl(r)],
    }),
    ({ foreign, own, path, bases }) => {
      for (const base of bases) {
        assert.equal(P.isAllowedDestination(`//${foreign}${path}`, SITES, base), false);
        assert.equal(P.isAllowedDestination(`/\\${foreign}${path}`, SITES, base), false);
        assert.equal(P.isAllowedDestination(`//${own}${path}`, SITES, base), true);
      }
    },
  );

  property(
    'rejects non-http(s) schemes whatever the base and sites',
    (r) => ({
      url: `${randomCase(r, r.pick(['javascript', 'data', 'about', 'blob', 'file', 'ftp']))}:${genAnyString(r)}`,
      base: r.pick([undefined, genProtectedUrl(r)]),
    }),
    ({ url, base }) => assert.equal(P.isAllowedDestination(url, SITES, base), false),
  );

  property(
    'never throws on arbitrary url/base values and always returns a boolean',
    (r) => ({ url: genAnyValue(r), base: genAnyValue(r), sites: repeat(r, 0, 3, genAnyString) }),
    ({ url, base, sites }) => {
      assert.equal(typeof P.isAllowedDestination(url, sites, base), 'boolean');
      assert.equal(typeof P.isExplicitlyAllowedPopup(url, base), 'boolean');
    },
    { runs: 1000 },
  );

  property(
    'isExplicitlyAllowedPopup is true only for hosts on the popup allowlist',
    (r) => ({
      url: r.pick([genProtectedUrl, genForeignUrl, genAnyString])(r),
      base: r.pick([undefined, genProtectedUrl(r)]),
    }),
    ({ url, base }) => {
      if (!P.isExplicitlyAllowedPopup(url, base)) return;
      const host = new URL(url, base).hostname;
      assert.ok(P.CONFIG.allowedPopupHosts.some((allowed) => P.hostMatchesDomain(host, allowed)));
    },
  );
});

describe('sitesForPage properties', () => {
  const genPageHost = (r) =>
    `${r.bool() ? 'www.' : ''}${[...genLabels(r, 1, 3), r.pick(['com', 'org'])].join('.')}`;

  property(
    'always includes the protected sites and puts the page site first',
    (r) => ({ hostname: randomCase(r, genPageHost(r)) }),
    ({ hostname }) => {
      const sites = P.sitesForPage(hostname);
      const own = hostname.toLowerCase().replace(/^www\./, '');
      assert.equal(sites[0], own);
      assert.deepEqual(sites.slice(1), [...SITES]);
    },
  );

  property(
    'is case-insensitive',
    (r) => {
      const hostname = genPageHost(r);
      return { hostname, cased: randomCase(r, hostname) };
    },
    ({ hostname, cased }) => assert.deepEqual(P.sitesForPage(cased), P.sitesForPage(hostname)),
  );

  property(
    'covers the page and its subdomains, but not foreign hosts',
    (r) => {
      const hostname = genPageHost(r);
      const root = hostname.replace(/^www\./, '');
      return {
        hostname,
        covered: [hostname, root, `${genLabel(r)}.${root}`, `www.${root}`],
        foreign: genForeignHost(r),
        prefixed: `${genLabel(r)}${root}`,
      };
    },
    ({ hostname, covered, foreign, prefixed }) => {
      const sites = P.sitesForPage(hostname);
      for (const host of covered) assert.equal(P.hostInList(host, sites), true, host);
      assert.equal(P.hostInList(foreign, sites), false);
      assert.equal(P.hostInList(prefixed, sites), false);
    },
  );

  property(
    'never throws and falls back to the protected sites for non-strings and empty names',
    (r) => r.pick([genAnyValue(r), '', 'www.']),
    (value) => {
      const sites = P.sitesForPage(value);
      assert.ok(Array.isArray(sites));
      assert.ok(sites.every((site) => typeof site === 'string'));
      if (typeof value !== 'string' || value === '' || value === 'www.') {
        assert.deepEqual(sites, [...SITES]);
      }
    },
  );
});

// ---------------------------------------------------------------------------------------------
// resolveTopHost / shouldGuardContext
// ---------------------------------------------------------------------------------------------

describe('resolveTopHost properties', () => {
  const genOrigin = (r) =>
    r.pick([
      () => 'null',
      () => `https://${randomCase(r, genForeignHost(r))}`,
      () => `http://${genForeignHost(r)}:${r.int(1, 65535)}`,
      () => 'about:blank',
      () => '',
      () => genAnyString(r),
    ])();
  const asArrayLike = (r, items) =>
    r.bool() ? items : Object.assign({ length: items.length }, items);
  const genNoise = (r) => ({
    sameOriginTopHost: r.pick([undefined, '', 'other.test', 'Other.TEST']),
    parentIsTop: r.bool(),
    referrer: r.pick([undefined, '', 'https://referrer.test/path']),
  });

  property(
    'returns the lowercased own host for top frames',
    (r) => ({ ownHost: genAnyValue(r), ancestorOrigins: ['https://x.test'], ...genNoise(r) }),
    (ctx) => {
      const expected = typeof ctx.ownHost === 'string' ? ctx.ownHost.toLowerCase() : '';
      assert.equal(P.resolveTopHost({ isTop: true, ...ctx }), expected);
    },
  );

  property(
    'uses the LAST ancestor origin (the outermost frame), lowercased',
    (r) => {
      const host = randomCase(r, genForeignHost(r));
      const port = r.bool() ? `:${r.int(1, 65535)}` : '';
      const origins = [...repeat(r, 0, 3, genOrigin), `https://${host}${port}`];
      return {
        expected: host.toLowerCase(),
        ctx: {
          isTop: r.pick([false, undefined]),
          ancestorOrigins: asArrayLike(r, origins),
          ...genNoise(r),
        },
      };
    },
    ({ expected, ctx }) => assert.equal(P.resolveTopHost(ctx), expected),
  );

  property(
    'returns "" when the last ancestor origin is "null"',
    (r) => ({
      isTop: false,
      ancestorOrigins: asArrayLike(r, [...repeat(r, 0, 3, genOrigin), 'null']),
      ...genNoise(r),
    }),
    (ctx) => assert.equal(P.resolveTopHost(ctx), ''),
  );

  property(
    'falls back to sameOriginTopHost, then to the referrer of a top-level parent',
    (r) => {
      const sameOrigin = r.pick([undefined, '', randomCase(r, genForeignHost(r))]);
      const refHost = genForeignHost(r);
      const referrer = r.pick([undefined, '', 'garbage', `https://${randomCase(r, refHost)}/x`]);
      const parentIsTop = r.bool();
      let expected = '';
      if (sameOrigin) expected = sameOrigin.toLowerCase();
      else if (parentIsTop && referrer?.startsWith('https://')) expected = refHost.toLowerCase();
      return {
        expected,
        ctx: {
          isTop: false,
          ancestorOrigins: r.pick([undefined, [], asArrayLike(r, [])]),
          sameOriginTopHost: sameOrigin,
          parentIsTop,
          referrer,
        },
      };
    },
    ({ expected, ctx }) => assert.equal(P.resolveTopHost(ctx), expected),
  );

  property(
    'returns "" for a missing context and always a lowercase string otherwise',
    (r) => ({
      ctx: r.pick([null, undefined, false, 0, '']),
      random: {
        isTop: r.bool(),
        ownHost: genAnyString(r),
        ancestorOrigins: r.pick([undefined, repeat(r, 0, 3, genAnyString)]),
        sameOriginTopHost: genAnyString(r),
        parentIsTop: r.bool(),
        referrer: genAnyString(r),
      },
    }),
    ({ ctx, random }) => {
      assert.equal(P.resolveTopHost(ctx), '');
      const host = P.resolveTopHost(random);
      assert.equal(typeof host, 'string');
      assert.equal(host, host.toLowerCase());
    },
    { runs: 1000 },
  );

  property(
    'never throws on non-string origins, referrers and hosts',
    (r) => ({
      isTop: false,
      ancestorOrigins: r.pick([undefined, [genAnyValue(r)]]),
      sameOriginTopHost: genAnyValue(r),
      parentIsTop: true,
      referrer: genAnyValue(r),
    }),
    (ctx) => assert.equal(typeof P.resolveTopHost(ctx), 'string'),
  );
});

describe('shouldGuardContext properties', () => {
  const genExcludedUrl = (r) => {
    const rule = r.pick(P.CONFIG.excludedFrames);
    const host = rule.path ? rule.host : r.bool() ? rule.host : `${genLabel(r)}.${rule.host}`;
    return `https://${randomCase(r, host)}${rule.path ?? '/'}${genLabel(r)}`;
  };
  const genFrameUrl = (r) =>
    `https://${r.pick([genForeignHost(r), genProtectedHost(r), 'localhost'])}/${genLabel(r)}`;
  const genGuardedTop = (r) => randomCase(r, genProtectedHost(r)) + (r.bool(0.2) ? '.' : '');

  property(
    'guards any non-excluded frame whose top page is a protected site',
    (r) => ({
      ownUrl: r.pick([genFrameUrl(r), '', 'about:blank', `https://www.google.com/${genLabel(r)}`]),
      topHost: genGuardedTop(r),
    }),
    (ctx) => assert.equal(P.shouldGuardContext(ctx), true),
  );

  property(
    'never guards captcha / excluded frames, whatever the top page',
    (r) => ({
      ownUrl: genExcludedUrl(r),
      topHost: r.pick([genGuardedTop(r), genForeignHost(r), '']),
    }),
    (ctx) => assert.equal(P.shouldGuardContext(ctx), false),
  );

  property(
    'never guards a frame whose top page is not protected',
    (r) => ({
      ownUrl: r.pick([genFrameUrl(r), genExcludedUrl(r), '']),
      topHost: r.pick([genForeignHost(r), genLookalikeHost(r), '', 'localhost']),
    }),
    (ctx) => assert.equal(P.shouldGuardContext(ctx), false),
  );

  property(
    'returns false without a context and never throws on garbage',
    (r) => ({
      missing: r.pick([null, undefined, false, 0, '']),
      ctx: { ownUrl: genAnyValue(r), topHost: genAnyValue(r) },
    }),
    ({ missing, ctx }) => {
      assert.equal(P.shouldGuardContext(missing), false);
      assert.equal(typeof P.shouldGuardContext(ctx), 'boolean');
      assert.equal(typeof P.isExcludedFrameUrl(ctx.ownUrl), 'boolean');
    },
    { runs: 1000 },
  );
});
