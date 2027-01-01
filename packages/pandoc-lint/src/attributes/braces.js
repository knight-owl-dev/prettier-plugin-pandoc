// What the readings of a div's attributes share: a pair of braces, a quoted value
// in them, and the attributes a reading gives.

import { pattern } from '../pattern.js';

/**
 * Whether braces take a class or identifier written by its mark, `.a` or `#a`.
 *
 * @typedef {(marked: string) => boolean} Takes
 */

/**
 * Attributes, each as braces take it.
 *
 * @typedef {object} Attributes
 * @property {string[]} written
 * @property {boolean} byKey Whether one is a class or identifier its mark can't
 *   write, as `class=2col`.
 * @property {boolean} trailing Whether text follows them.
 * @property {'value' | 'colon' | 'lines' | 'quotes' | null} unclear What can be
 *   read more than one way: where an unquoted value ends, `a=b, c`; a word with a
 *   colon, `a=b c:d`; one in braces over lines, which text may be in too; or a
 *   value's quotes, `a="b .c`.
 */

// A value in the quotes Pandoc takes, a backslash escaping any character.
export const QUOTED = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/u;

// A value in quotes after a colon, on one line: an apostrophe is text, `: 'tis`.
const AFTER_COLON = pattern('u')`
  :[ \t]*(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')(?=[\s,;\}]|$)
`;

// What is in a pair of braces, a quoted value in it holding any character. Only
// one alternative takes each quote: with two, a brace in there backtracks
// exponentially.
export const INSIDE = pattern('u')`
  (?:
    =\s*${QUOTED}
    |${AFTER_COLON}
    |(?!=\s*["']|${AFTER_COLON})[^{}]
  )*
`;

// A pair of braces.
export const BRACES = pattern('uy')`\{${INSIDE}\}`;
