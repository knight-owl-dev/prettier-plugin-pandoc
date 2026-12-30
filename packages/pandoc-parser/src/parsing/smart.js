// Smart punctuation: quotes, apostrophes, dashes and ellipses as the
// typographic characters they stand for. Each returns its inlines spanning
// what it read.
//
// Ported from Pandoc's `Text.Pandoc.Parsing.Smart`; the quoted spans
// themselves are each reader's, `markdown/inlines.js` for markdown.

import * as B from '../ast/builder.js';
import { alphaNum, char, digit, satisfy, string } from '../char.js';
import { alt, attempt, FAIL, lookAhead, notFollowedBy } from '../core.js';
import { isSpaceChar } from './general.js';
import { enabled, failIfInQuoteContext, notAfterString } from './state.js';

/** @template T @typedef {import('../core.js').Parser<T>} Parser */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */

/**
 * A character other than a space, tab or line break next, not read.
 *
 * @see Text.Pandoc.Parsing.Smart.singleQuoteStart
 * @see Text.Pandoc.Parsing.Smart.doubleQuoteStart
 * @type {Parser<string>}
 */
const notSpaceAhead = lookAhead(satisfy((c) => !isSpaceChar(c)));

/**
 * Succeed where no letter or number is next.
 *
 * @see Text.Pandoc.Parsing.Smart.singleQuoteEnd
 * @type {Parser<undefined>}
 */
const notAlphaNumAhead = notFollowedBy(alphaNum);

/**
 * What makes a dash, two or three in a row.
 *
 * @see Text.Pandoc.Parsing.Smart.dash
 * @type {Parser<string>}
 */
const hyphen = char('-');

/**
 * What a dash starts with, `old_dashes` aside.
 *
 * @see Text.Pandoc.Parsing.Smart.dash
 * @type {Parser<string>}
 */
const twoHyphens = string('--');

/**
 * A digit next, not read.
 *
 * @see Text.Pandoc.Parsing.Smart.dash
 * @type {Parser<string>}
 */
const digitAhead = lookAhead(digit);

/**
 * A quote that opens, read: not inside the same kind, not right after a
 * word, and not before a space.
 *
 * @see Text.Pandoc.Parsing.Smart.singleQuoteStart
 * @see Text.Pandoc.Parsing.Smart.doubleQuoteStart
 * @param {string} quote
 * @param {'InSingleQuote' | 'InDoubleQuote'} context Its own kind.
 * @returns {Parser<string>} The character after it, not read.
 */
const quoteStart = (quote, context) => {
  const outside = failIfInQuoteContext(context);
  const mark = char(quote);
  const opens = attempt((ctx) =>
    mark(ctx) === FAIL ? FAIL : notSpaceAhead(ctx),
  );
  return (ctx) =>
    outside(ctx) === FAIL || !notAfterString(ctx) ? FAIL : opens(ctx);
};

/**
 * A single quote that opens, read.
 *
 * @see Text.Pandoc.Parsing.Smart.singleQuoteStart
 * @type {Parser<string>}
 */
export const singleQuoteStart = quoteStart("'", 'InSingleQuote');

/**
 * A double quote that opens, read.
 *
 * @see Text.Pandoc.Parsing.Smart.doubleQuoteStart
 * @type {Parser<string>}
 */
export const doubleQuoteStart = quoteStart('"', 'InDoubleQuote');

/**
 * An ASCII single quote, whatever it does.
 *
 * @see Text.Pandoc.Parsing.Smart.singleQuoteEnd
 * @see Text.Pandoc.Parsing.Smart.apostrophe
 * @type {Parser<string>}
 */
const singleQuote = char("'");

/**
 * A single quote that closes: not before a letter or number.
 *
 * @see Text.Pandoc.Parsing.Smart.singleQuoteEnd
 * @type {Parser<undefined>}
 */
export const singleQuoteEnd = attempt((ctx) =>
  singleQuote(ctx) === FAIL ? FAIL : notAlphaNumAhead(ctx),
);

/**
 * A double quote that closes: any.
 *
 * @see Text.Pandoc.Parsing.Smart.doubleQuoteEnd
 * @type {Parser<string>}
 */
export const doubleQuoteEnd = char('"');

/**
 * A `Str` of `value` in place of what `p` reads, spanning it.
 *
 * @see Text.Pandoc.Parsing.Smart.apostrophe
 * @see Text.Pandoc.Parsing.Smart.doubleCloseQuote
 * @see Text.Pandoc.Parsing.Smart.ellipses
 * @param {Parser<unknown>} p
 * @param {string} value
 * @returns {Parser<Inlines>}
 */
const replacing = (p, value) => (ctx) => {
  const start = ctx.pos;
  return p(ctx) === FAIL ? FAIL : B.str(value, start, ctx.pos);
};

/**
 * An apostrophe, ASCII or typographic: a right single quotation mark.
 *
 * @see Text.Pandoc.Parsing.Smart.apostrophe
 * @type {Parser<Inlines>}
 */
export const apostrophe = replacing(alt(singleQuote, char('\u2019')), '\u2019');

/**
 * An ASCII quotation mark: a right double quotation mark.
 *
 * @see Text.Pandoc.Parsing.Smart.doubleCloseQuote
 * @type {Parser<Inlines>}
 */
export const doubleCloseQuote = replacing(doubleQuoteEnd, '\u201d');

/**
 * Three dots: a horizontal ellipsis.
 *
 * @see Text.Pandoc.Parsing.Smart.ellipses
 * @type {Parser<Inlines>}
 */
export const ellipses = replacing(attempt(string('...')), '\u2026');

/**
 * Two hyphens an en dash, three an em dash; with `old_dashes`, two an em
 * dash, and one before a digit an en dash.
 *
 * @see Text.Pandoc.Parsing.Smart.dash
 * @type {Parser<Inlines>}
 */
export const dash = attempt((ctx) => {
  const start = ctx.pos;
  const dashOf = (c) => B.str(c, start, ctx.pos);
  if (enabled(ctx, 'old_dashes')) {
    if (hyphen(ctx) === FAIL) return FAIL;
    if (hyphen(ctx) !== FAIL) return dashOf('\u2014');
    return digitAhead(ctx) === FAIL ? FAIL : dashOf('\u2013');
  }
  if (twoHyphens(ctx) === FAIL) return FAIL;
  return hyphen(ctx) === FAIL ? dashOf('\u2013') : dashOf('\u2014');
});
