// Whether a line with braces may be prose about them, and no div's opener.

import { attributesWithEquals } from './equals.js';

/** @typedef {import('./braces.js').Takes} Takes */

/**
 * Whether braces may be in prose: after what is no attributes, `as in {a: b}`; or
 * after bare words, and never closed or before more text, `note {see: above} for`.
 *
 * A compromise: attributes there are lost in silence, as in `a {.b width:50%}
 * Title`. Nothing certain tells them from prose, and reporting prose would fail
 * a build.
 *
 * @param {string} before What is before the braces.
 * @param {string | undefined} text What is after them; undefined where they never
 *   close.
 * @param {Takes} takes
 * @returns {boolean}
 */
export function mayBeProse(before, text, takes) {
  if (before.trim() === '') return false;
  const isMarked = /(?:^|[\s,;])[.#]\p{L}|=/u.test(before);
  return (
    (text !== '' && !isMarked) || attributesWithEquals(before, takes) === null
  );
}
