/*
 * Shared helpers for the property-based tests of extension/src/core/policy.js.
 *
 * No external library: a small seeded PRNG (mulberry32) drives the generators. Every property
 * derives its own stream from SEED and its name, so runs are reproducible and independent.
 * On failure the seed, the case number and the offending input are printed.
 * Override the seed with POLICY_PBT_SEED=<int> to explore other inputs.
 */
import { dirname, join } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspect } from 'node:util';

const POLICY_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../extension/src/core/policy.js',
);

await import(pathToFileURL(POLICY_PATH).href);
const P = globalThis.__popupShield.policy;

const SEED = Number(process.env.POLICY_PBT_SEED ?? 20260101) >>> 0;
const RUNS = 500;
const DOMAIN = 'tapemotion.com';
const SITES = P.CONFIG.protectedSites;
const FOREIGN_SUFFIXES = ['evil.test', 'example.net', 'ads.invalid'];
const KEYWORDS = {
  _self: 'self',
  _blank: 'new',
  _top: 'top',
  _unfencedtop: 'top',
  _parent: 'parent',
};

// ---------------------------------------------------------------------------------------------
// Seeded PRNG and property runner
// ---------------------------------------------------------------------------------------------

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRng(seed) {
  const next = mulberry32(seed);
  return {
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    bool: (p = 0.5) => next() < p,
    pick: (items) => items[Math.floor(next() * items.length)],
  };
}

function hashString(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Runs `check(gen(rng))` for `runs` generated inputs; failures report seed, case and input. */
function property(name, gen, check, { runs = RUNS, ...options } = {}) {
  it(name, options, () => {
    const rng = createRng((SEED ^ hashString(name)) >>> 0);
    for (let i = 0; i < runs; i += 1) {
      const input = gen(rng);
      try {
        check(input);
      } catch (error) {
        const detail = [
          `Property failed: ${name}`,
          `seed: ${SEED} (case #${i}, reproduce with POLICY_PBT_SEED=${SEED})`,
          `input: ${inspect(input, { depth: 6, breakLength: 100 })}`,
          `reason: ${error.message}`,
        ];
        throw new Error(detail.join('\n'), { cause: error });
      }
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------------------------

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const ALNUM = `${LETTERS}0123456789`;

const repeat = (r, min, max, make) => Array.from({ length: r.int(min, max) }, () => make(r));

function genLabel(r) {
  const length = r.int(1, 9);
  let out = r.pick(LETTERS);
  for (let i = 1; i < length; i += 1) out += r.pick(i === length - 1 ? ALNUM : `${ALNUM}-`);
  return out;
}

const randomCase = (r, text) =>
  [...text].map((c) => (r.bool() ? c.toUpperCase() : c.toLowerCase())).join('');

const genLabels = (r, min, max) => repeat(r, min, max, genLabel);
const genProtectedHost = (r) => [...genLabels(r, 0, 3), DOMAIN].join('.');
const genForeignHost = (r) => [...genLabels(r, 0, 2), r.pick(FOREIGN_SUFFIXES)].join('.');
const genOtherDomain = (r) => [...genLabels(r, 1, 2), 'com'].join('.');
const genPath = (r) => `/${genLabels(r, 0, 3).join('/')}`;

function genLookalikeHost(r) {
  return r.pick([
    () => `${genLabel(r)}${DOMAIN}`,
    () => `${DOMAIN}.${r.pick(FOREIGN_SUFFIXES)}`,
    () => `${DOMAIN}x`,
    () => `${DOMAIN.replace('.', '-')}`,
    () => 'com',
    () => `${genLabel(r)}.${DOMAIN}.${r.pick(FOREIGN_SUFFIXES)}`,
  ])();
}

function genHttpUrl(r, host, scheme = randomCase(r, r.pick(['http', 'https']))) {
  const userinfo = r.bool(0.2) ? `${genLabel(r)}:${genLabel(r)}@` : '';
  const port = r.bool(0.2) ? `:${r.int(1, 65535)}` : '';
  const query = r.bool(0.3) ? `?${genLabel(r)}=${genLabel(r)}` : '';
  const hash = r.bool(0.3) ? `#${genLabel(r)}` : '';
  return `${scheme}://${userinfo}${host}${port}${genPath(r)}${query}${hash}`;
}

const genProtectedUrl = (r) =>
  genHttpUrl(r, randomCase(r, genProtectedHost(r)) + (r.bool(0.15) ? '.' : ''));
const genForeignUrl = (r) => genHttpUrl(r, randomCase(r, genForeignHost(r)));

function genRelative(r) {
  return r.pick([
    () => genPath(r),
    () => genLabels(r, 1, 3).join('/'),
    () => `./${genLabel(r)}`,
    () => `../${genLabel(r)}`,
    () => `?${genLabel(r)}=1`,
    () => `#${genLabel(r)}`,
    () => '',
  ])();
}

const SPECIAL_PIECES = [
  '\u0000',
  '\t',
  '\n',
  ' ',
  ' ',
  '﻿',
  'İ',
  'ß',
  'K',
  '。',
  '😀',
  '\ud800',
  '\\',
  '/',
  '//',
  ':',
  '@',
  '#',
  '?',
  '%',
  '[',
  ']',
  '.',
  '..',
  'http://',
  'https://',
  'javascript:',
  'data:',
  'about:blank',
  DOMAIN,
  '_blank',
  'null',
];

function genAnyString(r) {
  let out = '';
  for (let i = r.int(0, 6); i > 0; i -= 1) {
    const kind = r.int(0, 2);
    if (kind === 0) out += r.pick(SPECIAL_PIECES);
    else if (kind === 1) out += genLabel(r);
    else out += String.fromCharCode(r.int(32, 126));
  }
  return out;
}

const VALUE_MAKERS = [
  genAnyString,
  genAnyString,
  genAnyString,
  (r) => r.pick([0, -0, 1, -1.5, Number.NaN, Number.POSITIVE_INFINITY]),
  () => null,
  () => undefined,
  (r) => r.bool(),
  () => ({}),
  () => [],
  () => ['https://tapemotion.com/'],
  () => ({ href: 'https://tapemotion.com/' }),
  () => Object.create(null),
  () => () => 'https://tapemotion.com/',
  () => 10n,
  () => Symbol('s'),
  () => new URL('https://www.tapemotion.com/a'),
  () => ({
    toString() {
      throw new Error('boom');
    },
  }),
];
const genAnyValue = (r) => r.pick(VALUE_MAKERS)(r);

const genFlags = (r) =>
  r.pick([
    { opensNewContext: true, navigatesTop: false },
    { opensNewContext: false, navigatesTop: true },
    { opensNewContext: true, navigatesTop: true },
  ]);

const allowlistTouches = (value) =>
  typeof value === 'string' &&
  P.CONFIG.allowedPopupHosts.some((host) => value.toLowerCase().includes(host));

const VERDICTS = ['allow', 'block'];

export {
  allowlistTouches,
  createRng,
  DOMAIN,
  FOREIGN_SUFFIXES,
  genAnyString,
  genAnyValue,
  genFlags,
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
  KEYWORDS,
  P,
  property,
  randomCase,
  repeat,
  SITES,
  VERDICTS,
};
