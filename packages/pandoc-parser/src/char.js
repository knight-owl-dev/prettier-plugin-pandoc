// Parsec's character parsers, and the character predicates they test with.
//
// Ported from parsec's `Text.Parsec.Char`, and from Pandoc's
// `Text.Pandoc.Sources`, which defines most of them again over its input
// stream. Like that stream, they read a code point at a time; offsets stay
// UTF-16 code units.

import { codePointLength } from './code-points.js';
import { FAIL, skipMany } from './core.js';
import {
  isAlpha,
  isAlphaNum,
  isDigit,
  isLower,
  isSpace,
  isUpper,
} from './data-char.js';

export { isAlpha, isAlphaNum, isDigit, isLower, isSpace, isUpper };

/** @template T @typedef {import('./core.js').Parser<T>} Parser */

/**
 * The code point at `pos`, as a string.
 *
 * @see Text.Pandoc.Sources.unconsSources
 * @param {string} text
 * @param {number} pos
 * @returns {string}
 */
const charAt = (text, pos) =>
  codePointLength(text, pos) === 1 ? text[pos] : text.slice(pos, pos + 2);

/**
 * The next character, where `test` holds of it; fails without consuming
 * otherwise, or at the end.
 *
 * @see Text.Pandoc.Sources.satisfy
 * @see Text.Parsec.Char.satisfy
 * @param {(c: string) => boolean} test
 * @returns {Parser<string>}
 */
export function satisfy(test) {
  return (ctx) => {
    const { text, pos } = ctx;
    if (pos >= text.length) return FAIL;
    const c = charAt(text, pos);
    if (!test(c)) return FAIL;
    ctx.pos = pos + c.length;
    return c;
  };
}

/**
 * Any character.
 *
 * @see Text.Pandoc.Sources.anyChar
 * @see Text.Parsec.Char.anyChar
 * @type {Parser<string>}
 */
export const anyChar = satisfy(() => true);

/**
 * The character `c`: `string` of one code point.
 *
 * @see Text.Pandoc.Sources.char
 * @see Text.Parsec.Char.char
 * @param {string} c
 * @returns {Parser<string>}
 */
export const char = (c) => string(c);

/**
 * Any character of `cs`.
 *
 * @see Text.Pandoc.Sources.oneOf
 * @see Text.Parsec.Char.oneOf
 * @param {string} cs
 * @returns {Parser<string>}
 */
export function oneOf(cs) {
  const set = new Set(cs);
  return satisfy((c) => set.has(c));
}

/**
 * Any character not in `cs`.
 *
 * @see Text.Pandoc.Sources.noneOf
 * @see Text.Parsec.Char.noneOf
 * @param {string} cs
 * @returns {Parser<string>}
 */
export function noneOf(cs) {
  const set = new Set(cs);
  return satisfy((c) => !set.has(c));
}

/**
 * The text `s`. Matching its first character consumes it, so a mismatch
 * after that is a consuming failure, as in Parsec's `tokens`.
 *
 * @see Text.Pandoc.Sources.string
 * @see Text.Parsec.Char.string
 * @see Text.Parsec.Prim.tokens
 * @param {string} s
 * @returns {Parser<string>}
 */
export function string(s) {
  const first = s.slice(0, codePointLength(s, 0));
  return (ctx) => {
    const { text, pos } = ctx;
    if (matchesAt(text, pos, s)) {
      ctx.pos = pos + s.length;
      return s;
    }
    // Consumed where its first character matched.
    if (s.length > first.length && matchesAt(text, pos, first)) {
      ctx.pos = pos + first.length;
    }
    return FAIL;
  };
}

/**
 * Whether `s` is at `pos`, ending on a code point's end, not mid-pair.
 *
 * @see Text.Parsec.Prim.tokens
 * @param {string} text
 * @param {number} pos
 * @param {string} s
 * @returns {boolean}
 */
const matchesAt = (text, pos, s) =>
  text.startsWith(s, pos) && !splitsPair(text, pos + s.length);

/**
 * Whether `end` falls inside a surrogate pair.
 *
 * @see none: Haskell's `Text` has no surrogate pairs
 * @param {string} text
 * @param {number} end
 * @returns {boolean}
 */
const splitsPair = (text, end) =>
  end > 0 && codePointLength(text, end - 1) === 2;

/**
 * A character `isSpace` holds of.
 *
 * @see Text.Pandoc.Sources.space
 * @see Text.Parsec.Char.space
 * @type {Parser<string>}
 */
export const space = satisfy(isSpace);

/**
 * A letter, by `isAlpha`.
 *
 * @see Text.Pandoc.Sources.letter
 * @see Text.Parsec.Char.letter
 * @type {Parser<string>}
 */
export const letter = satisfy(isAlpha);

/**
 * An ASCII digit.
 *
 * @see Text.Pandoc.Sources.digit
 * @see Text.Parsec.Char.digit
 * @type {Parser<string>}
 */
export const digit = satisfy(isDigit);

/**
 * A letter or number, by `isAlphaNum`.
 *
 * @see Text.Pandoc.Sources.alphaNum
 * @see Text.Parsec.Char.alphaNum
 * @type {Parser<string>}
 */
export const alphaNum = satisfy(isAlphaNum);

/**
 * An upper or title case letter.
 *
 * @see Text.Parsec.Char.upper
 * @type {Parser<string>}
 */
export const upper = satisfy(isUpper);

/**
 * A lower case letter.
 *
 * @see Text.Parsec.Char.lower
 * @type {Parser<string>}
 */
export const lower = satisfy(isLower);

/**
 * A line feed.
 *
 * @see Text.Pandoc.Sources.newline
 * @see Text.Parsec.Char.newline
 * @type {Parser<string>}
 */
export const newline = char('\n');

/**
 * A tab.
 *
 * @see Text.Parsec.Char.tab
 * @type {Parser<string>}
 */
export const tab = char('\t');

/**
 * Zero or more characters `isSpace` holds of.
 *
 * @see Text.Pandoc.Sources.spaces
 * @see Text.Parsec.Char.spaces
 * @type {Parser<undefined>}
 */
export const spaces = skipMany(space);
