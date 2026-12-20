// Names match the tricks implemented in fixtures/sites/shared/ad-techniques.js.

/** Tricks that work the same from the top page and from inside the player iframe. */
const SHARED_TECHNIQUES = [
  'open',
  'anchor-detached',
  'anchor-attached',
  'anchor-dispatch',
  'form-submit',
  'form-requestsubmit',
  'formtarget-button',
  'fresh-iframe-open',
  'fresh-iframe-click',
  'fresh-iframe-dispatch',
  'document-open-3',
  'svg-anchor',
  'area',
  'base-target',
  'link-rewrite-in-listener',
  'form-rewrite-in-listener',
  'renamed-frame-target',
  'removed-frame-target',
  'synthetic-ctrl-click',
  'synthetic-middle-click',
  'prototype-pollution',
  'detached-parent-rewrite',
  'scripted-stop-immediate-rewrite',
  'scripted-doc-rewrite',
  'frames-index-open',
  'caption-frame-index-open',
  'surround-frame-index-open',
  'execcommand-frame-index-open',
];

/** Tricks an ad script can play from the top page of the streaming site. */
export const TOP_TECHNIQUES = [
  ...SHARED_TECHNIQUES,
  'open-then-redirect',
  'navigate-getter-override',
  'blob-top',
];

/** Tricks an ad script can play from inside the cross-origin player iframe. */
export const FRAME_TECHNIQUES = [...SHARED_TECHNIQUES, 'top-target-anchor', 'top-target-form'];
