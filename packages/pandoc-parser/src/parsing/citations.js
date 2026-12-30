// A citation's key: `@` and an identifier, or one in braces.
//
// Ported from Pandoc's `Text.Pandoc.Parsing.Citations`.

import { char, isAlphaNum, isSpace, oneOf, satisfy } from '../char.js';
import { alt, attempt, FAIL, lookAhead, many } from '../core.js';
import { charsInBalanced } from './general.js';
import { notAfterString } from './state.js';

/** @template T @typedef {import('../core.js').Parser<T>} Parser */

/**
 * Whether `c` is a word character of a key: a letter, a digit or `_`.
 *
 * @see Text.Pandoc.Parsing.Citations.simpleCiteIdentifier
 * @param {string} c
 * @returns {boolean}
 */
const isRegChar = (c) => isAlphaNum(c) || c === '_';

/**
 * A word character of a key.
 *
 * @see Text.Pandoc.Parsing.Citations.simpleCiteIdentifier
 * @type {Parser<string>}
 */
const regChar = satisfy(isRegChar);

/**
 * A word character next, not read.
 *
 * @see Text.Pandoc.Parsing.Citations.simpleCiteIdentifier
 * @type {Parser<string>}
 */
const regCharAhead = lookAhead(regChar);

/**
 * A `/` next, not read.
 *
 * @see Text.Pandoc.Parsing.Citations.simpleCiteIdentifier
 * @type {Parser<string>}
 */
const slashAhead = lookAhead(char('/'));

/**
 * A punctuation character inside an identifier: before another word
 * character, or `:` and `/` before a `/`.
 *
 * @see Text.Pandoc.Parsing.Citations.simpleCiteIdentifier
 * @param {Parser<string>} p
 * @param {Parser<string>} ahead What has to follow it.
 * @returns {Parser<string>}
 */
const internal = (p, ahead) =>
  attempt((ctx) => {
    const c = p(ctx);
    return c === FAIL || ahead(ctx) === FAIL ? FAIL : c;
  });

/**
 * What an identifier starts with: `*` too, `nocite`'s wildcard.
 *
 * @see Text.Pandoc.Parsing.Citations.simpleCiteIdentifier
 * @type {Parser<string>}
 */
const firstChar = satisfy((c) => isRegChar(c) || c === '*');

/**
 * An identifier past its first character.
 *
 * @see Text.Pandoc.Parsing.Citations.simpleCiteIdentifier
 * @type {Parser<string[]>}
 */
const restChars = many(
  alt(
    regChar,
    internal(oneOf(':.#$%&-+?<>~/'), regCharAhead),
    internal(oneOf(':/'), slashAhead),
  ),
);

/**
 * A key's identifier: a letter, digit, `_` or `*`, then letters, digits
 * and `_`, punctuation between them.
 *
 * @see Text.Pandoc.Parsing.Citations.simpleCiteIdentifier
 * @type {Parser<string>}
 */
function simpleCiteIdentifier(ctx) {
  const first = firstChar(ctx);
  if (first === FAIL) return FAIL;
  const rest = restChars(ctx);
  return rest === FAIL ? FAIL : first + rest.join('');
}

/**
 * A key in balanced braces, with no space in it: the text inside.
 *
 * @see Text.Pandoc.Parsing.Citations.citeKey
 * @type {Parser<string>}
 */
const braced = charsInBalanced(
  '{',
  '}',
  satisfy((c) => !isSpace(c)),
);

/**
 * What a key follows.
 *
 * @see Text.Pandoc.Parsing.Citations.citeKey
 * @type {Parser<string>}
 */
const at = char('@');

/**
 * What suppresses the author.
 *
 * @see Text.Pandoc.Parsing.Citations.citeKey
 * @type {Parser<string>}
 */
const dash = char('-');

/**
 * A key past its `@`, plain or in braces.
 *
 * @see Text.Pandoc.Parsing.Citations.citeKey
 * @type {Parser<string>}
 */
const identifier = alt(simpleCiteIdentifier, braced);

/**
 * A citation's key, not right after a word: `-` to suppress the author,
 * `@`, then an identifier or text in braces. Whether the author is
 * suppressed, and the key.
 *
 * @see Text.Pandoc.Parsing.Citations.citeKey
 * @type {Parser<{suppress: boolean, key: string}>}
 */
export const citeKey = attempt((ctx) => {
  if (!notAfterString(ctx)) return FAIL;
  const suppress = dash(ctx) !== FAIL;
  if (at(ctx) === FAIL) return FAIL;
  const key = identifier(ctx);
  return key === FAIL ? FAIL : { suppress, key };
});
