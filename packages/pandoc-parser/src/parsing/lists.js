// Ordered list markers: a number of some style, and its delimiter.
//
// Ported from Pandoc's `Text.Pandoc.Parsing.Lists`. A marker parser
// returns its list attributes, `[start, style, delimiter]`, as Pandoc's
// JSON writes them.

import {
  Decimal,
  DefaultDelim,
  DefaultStyle,
  Example,
  LowerAlpha,
  LowerRoman,
  OneParen,
  Period,
  TwoParens,
  UpperAlpha,
  UpperRoman,
} from '../ast/nodes.js';
import { alphaNum, char, digit } from '../char.js';
import { alt, attempt, choice, FAIL, skipMany, skipMany1 } from '../core.js';
import { textOf } from './general.js';
import { updateState } from './state.js';

/** @typedef {import('../core.js').Context} Context */
/** @template T @typedef {import('../core.js').Parser<T>} Parser */

/**
 * A list's start, style and delimiter.
 *
 * @see Text.Pandoc.Definition.ListAttributes
 * @typedef {[number, {t: string}, {t: string}]} ListAttributes
 */

/**
 * A number a marker holds: its style and value.
 *
 * @typedef {[{t: string}, number]} Numbered
 */

// Each case's roman digits.
const ROMAN = {
  upper: { M: 'M', D: 'D', C: 'C', L: 'L', X: 'X', V: 'V', I: 'I' },
  lower: { M: 'm', D: 'd', C: 'c', L: 'l', X: 'x', V: 'v', I: 'i' },
};

/**
 * How many of `c` start at the position, read.
 *
 * @see Text.Pandoc.Parsing.Lists.romanNumeral
 * @param {Context} ctx
 * @param {string} c
 * @returns {number}
 */
function run(ctx, c) {
  let n = 0;
  while (ctx.text[ctx.pos] === c) {
    ctx.pos++;
    n++;
  }
  return n;
}

/**
 * `value` where `pair` starts at the position, read; else 0, nothing read.
 *
 * @see Text.Pandoc.Parsing.Lists.romanNumeral
 * @param {Context} ctx
 * @param {string} pair Two characters.
 * @param {number} value
 * @returns {number}
 */
function pairOf(ctx, pair, value) {
  if (!ctx.text.startsWith(pair, ctx.pos)) return 0;
  ctx.pos += 2;
  return value;
}

/**
 * `value` where `c` is at the position, read; else 0, nothing read.
 *
 * @see Text.Pandoc.Parsing.Lists.romanNumeral
 * @param {Context} ctx
 * @param {string} c
 * @param {number} value
 * @returns {number}
 */
function oneOf(ctx, c, value) {
  if (ctx.text[ctx.pos] !== c) return 0;
  ctx.pos++;
  return value;
}

/**
 * A roman numeral of one case: its value, or `FAIL` with nothing read.
 *
 * @see Text.Pandoc.Parsing.Lists.romanNumeral
 * @param {Context} ctx
 * @param {boolean} upper
 * @returns {number | typeof FAIL}
 */
function romanNumeral(ctx, upper) {
  const { M, D, C, L, X, V, I } = upper ? ROMAN.upper : ROMAN.lower;
  if (![M, D, C, L, X, V, I].includes(ctx.text[ctx.pos])) return FAIL;
  const total =
    1000 * run(ctx, M) +
    pairOf(ctx, C + M, 900) +
    oneOf(ctx, D, 500) +
    pairOf(ctx, C + D, 400) +
    100 * run(ctx, C) +
    pairOf(ctx, X + C, 90) +
    oneOf(ctx, L, 50) +
    pairOf(ctx, X + L, 40) +
    10 * run(ctx, X) +
    pairOf(ctx, I + X, 9) +
    oneOf(ctx, V, 5) +
    pairOf(ctx, I + V, 4) +
    run(ctx, I);
  return total === 0 ? FAIL : total;
}

/**
 * Digits as Haskell reads an `Int`: wrapped at 64 bits, as `safeRead` does.
 * Past 2^53 the number is JSON's nearest.
 *
 * @see Text.Pandoc.Shared.safeRead
 * @param {string} digits One digit at least.
 * @returns {number}
 */
export const readInt = (digits) => Number(BigInt.asIntN(64, BigInt(digits)));

/**
 * A number parser's result: its style and value.
 *
 * @see Text.Pandoc.Parsing.Lists.decimal
 * @param {{t: string}} style
 * @param {number} value
 * @returns {Numbered}
 */
const styled = (style, value) => [style, value];

/**
 * One or more ASCII digits.
 *
 * @see Text.Pandoc.Parsing.Lists.decimal
 * @type {Parser<string>}
 */
const digits = textOf(skipMany1(digit));

/**
 * A decimal number.
 *
 * @see Text.Pandoc.Parsing.Lists.decimal
 * @type {Parser<Numbered>}
 */
function decimal(ctx) {
  const n = digits(ctx);
  return n === FAIL ? FAIL : styled(Decimal, readInt(n));
}

/**
 * An upper case roman numeral.
 *
 * @see Text.Pandoc.Parsing.Lists.upperRoman
 * @type {Parser<Numbered>}
 */
function upperRoman(ctx) {
  const n = romanNumeral(ctx, true);
  return n === FAIL ? FAIL : styled(UpperRoman, n);
}

/**
 * A lower case roman numeral.
 *
 * @see Text.Pandoc.Parsing.Lists.lowerRoman
 * @type {Parser<Numbered>}
 */
function lowerRoman(ctx) {
  const n = romanNumeral(ctx, false);
  return n === FAIL ? FAIL : styled(LowerRoman, n);
}

/**
 * An ASCII letter between `from` and `to`, and its place from 1.
 *
 * @see Text.Pandoc.Parsing.Lists.lowerAlpha
 * @see Text.Pandoc.Parsing.Lists.upperAlpha
 * @param {string} from
 * @param {string} to
 * @param {{t: string}} style
 * @returns {Parser<Numbered>}
 */
const letterIn = (from, to, style) => (ctx) => {
  const c = ctx.text[ctx.pos];
  if (c === undefined || c < from || c > to) return FAIL;
  ctx.pos++;
  return styled(style, c.charCodeAt(0) - from.charCodeAt(0) + 1);
};

/**
 * A lower case letter: `a` is 1.
 *
 * @see Text.Pandoc.Parsing.Lists.lowerAlpha
 * @type {Parser<Numbered>}
 */
const lowerAlpha = letterIn('a', 'z', LowerAlpha);

/**
 * An upper case letter: `A` is 1.
 *
 * @see Text.Pandoc.Parsing.Lists.upperAlpha
 * @type {Parser<Numbered>}
 */
const upperAlpha = letterIn('A', 'Z', UpperAlpha);

/**
 * `i` or `I`, a roman 1 of its case.
 *
 * @see Text.Pandoc.Parsing.Lists.romanOne
 * @type {Parser<Numbered>}
 */
function romanOne(ctx) {
  const c = ctx.text[ctx.pos];
  if (c !== 'i' && c !== 'I') return FAIL;
  ctx.pos++;
  return styled(c === 'i' ? LowerRoman : UpperRoman, 1);
}

/**
 * What stands for any number.
 *
 * @see Text.Pandoc.Parsing.Lists.defaultNum
 * @type {Parser<string>}
 */
const hash = char('#');

/**
 * `#`, a 1 of no style.
 *
 * @see Text.Pandoc.Parsing.Lists.defaultNum
 * @type {Parser<Numbered>}
 */
const defaultNum = (ctx) =>
  hash(ctx) === FAIL ? FAIL : styled(DefaultStyle, 1);

/**
 * What an example's marker has.
 *
 * @see Text.Pandoc.Parsing.Lists.exampleNum
 * @type {Parser<string>}
 */
const at = char('@');

/**
 * Letters and digits in an example's label, one `_` or `-` allowed before
 * them.
 *
 * @see Text.Pandoc.Parsing.Lists.exampleNum
 * @type {Parser<undefined>}
 */
const labelPart = alt(
  skipMany1(alphaNum),
  attempt((ctx) => {
    const c = ctx.text[ctx.pos];
    if (c !== '_' && c !== '-') return FAIL;
    ctx.pos++;
    return skipMany1(alphaNum)(ctx);
  }),
);

/**
 * An example's label; empty for none.
 *
 * @see Text.Pandoc.Parsing.Lists.exampleNum
 * @type {Parser<string>}
 */
const label = textOf(skipMany(labelPart));

/**
 * The digits before an example's `@`; empty for none.
 *
 * @see Text.Pandoc.Parsing.Lists.exampleNum
 * @type {Parser<string>}
 */
const count = textOf(skipMany(digit));

/**
 * `@`, a count before it and a label after it either optional: the next
 * example's number, a label's own where it has one already. A count sets the
 * next example's number.
 *
 * @see Text.Pandoc.Parsing.Lists.exampleNum
 * @type {Parser<Numbered>}
 */
function exampleNum(ctx) {
  const counted = count(ctx);
  if (counted === FAIL || at(ctx) === FAIL) return FAIL;
  const name = label(ctx);
  if (name === FAIL) return FAIL;
  if (counted !== '') updateState(ctx, { nextExample: readInt(counted) });
  const { examples, nextExample } = ctx.state;
  const known = examples.get(name);
  if (known !== undefined) return styled(Example, known);
  updateState(ctx, {
    nextExample: nextExample + 1,
    examples: name === '' ? examples : examples.set(name, nextExample),
  });
  return styled(Example, nextExample);
}

/**
 * The delimiter of `1.`.
 *
 * @see Text.Pandoc.Parsing.Lists.inPeriod
 * @see Text.Pandoc.Parsing.Lists.anyOrderedListMarker
 * @type {Parser<string>}
 */
const period = char('.');

/**
 * The delimiter of `1)` and `(1)`.
 *
 * @see Text.Pandoc.Parsing.Lists.inOneParen
 * @see Text.Pandoc.Parsing.Lists.inTwoParens
 * @see Text.Pandoc.Parsing.Lists.anyOrderedListMarker
 * @type {Parser<string>}
 */
const close = char(')');

/**
 * What `(1)` starts with.
 *
 * @see Text.Pandoc.Parsing.Lists.inTwoParens
 * @see Text.Pandoc.Parsing.Lists.anyOrderedListMarker
 * @type {Parser<string>}
 */
const open = char('(');

/**
 * The number `num` reads, then a period.
 *
 * @see Text.Pandoc.Parsing.Lists.inPeriod
 * @param {Parser<Numbered>} num
 * @returns {Parser<ListAttributes>}
 */
const inPeriod = (num) =>
  attempt((ctx) => {
    const n = num(ctx);
    if (n === FAIL || period(ctx) === FAIL) return FAIL;
    const [style, start] = n;
    return [start, style, style === DefaultStyle ? DefaultDelim : Period];
  });

/**
 * The number `num` reads, then a parenthesis.
 *
 * @see Text.Pandoc.Parsing.Lists.inOneParen
 * @param {Parser<Numbered>} num
 * @returns {Parser<ListAttributes>}
 */
const inOneParen = (num) =>
  attempt((ctx) => {
    const n = num(ctx);
    if (n === FAIL || close(ctx) === FAIL) return FAIL;
    return [n[1], n[0], OneParen];
  });

/**
 * The number `num` reads, in parentheses.
 *
 * @see Text.Pandoc.Parsing.Lists.inTwoParens
 * @param {Parser<Numbered>} num
 * @returns {Parser<ListAttributes>}
 */
const inTwoParens = (num) =>
  attempt((ctx) => {
    if (open(ctx) === FAIL) return FAIL;
    const n = num(ctx);
    if (n === FAIL || close(ctx) === FAIL) return FAIL;
    return [n[1], n[0], TwoParens];
  });

/**
 * The number `num` reads, then `.` or `)`: `)` closes two parentheses
 * where `(` opened the marker.
 *
 * @see Text.Pandoc.Parsing.Lists.anyOrderedListMarker
 * @param {Parser<Numbered>} num
 * @param {boolean} paren Whether `(` opened it.
 * @returns {Parser<ListAttributes>}
 */
const withDelim = (num, paren) =>
  attempt((ctx) => {
    const n = num(ctx);
    if (n === FAIL) return FAIL;
    const [style, start] = n;
    if (period(ctx) !== FAIL) {
      return [start, style, style === DefaultStyle ? DefaultDelim : Period];
    }
    return close(ctx) === FAIL
      ? FAIL
      : [start, style, paren ? TwoParens : OneParen];
  });

/**
 * The markers a first character may start, their numbers in Pandoc's order:
 * a test of the character, then the marker's parser with no parenthesis
 * before it and with one.
 *
 * @see Text.Pandoc.Parsing.Lists.anyOrderedListMarker
 * @type {[(c: string) => boolean, Parser<ListAttributes>[]][]}
 */
const NUMBERS = /** @type {[(c: string) => boolean, Parser<Numbered>[]][]} */ ([
  [(c) => c === '@', [exampleNum]],
  [(c) => c === '#', [defaultNum]],
  [(c) => c >= '0' && c <= '9', [exampleNum, decimal]],
  [(c) => c >= 'a' && c <= 'z', [romanOne, lowerAlpha, lowerRoman]],
  [(c) => c >= 'A' && c <= 'Z', [romanOne, upperAlpha, upperRoman]],
]).map(([starts, nums]) => [
  starts,
  [false, true].map((paren) =>
    choice(nums.map((num) => withDelim(num, paren))),
  ),
]);

/**
 * Any ordered list marker, `(` optional before it, the number read as its
 * first character says.
 *
 * @see Text.Pandoc.Parsing.Lists.anyOrderedListMarker
 * @type {Parser<ListAttributes>}
 */
export const anyOrderedListMarker = attempt((ctx) => {
  const paren = open(ctx) !== FAIL;
  const c = ctx.text[ctx.pos];
  const entry =
    c === undefined ? undefined : NUMBERS.find(([starts]) => starts(c));
  return entry === undefined ? FAIL : entry[1][Number(paren)](ctx);
});

/**
 * The number each list style reads.
 *
 * @see Text.Pandoc.Parsing.Lists.orderedListMarker
 * @type {Map<string, Parser<Numbered>>}
 */
const NUMBER_OF = new Map([
  ['DefaultStyle', decimal],
  ['Example', exampleNum],
  ['Decimal', decimal],
  ['UpperRoman', upperRoman],
  ['LowerRoman', lowerRoman],
  ['UpperAlpha', upperAlpha],
  ['LowerAlpha', lowerAlpha],
]);

/**
 * What makes a marker of a number, for each list delimiter.
 *
 * @see Text.Pandoc.Parsing.Lists.orderedListMarker
 * @type {Map<string, (num: Parser<Numbered>) => Parser<ListAttributes>>}
 */
const DELIMITED_BY = new Map([
  ['DefaultDelim', inPeriod],
  ['Period', inPeriod],
  ['OneParen', inOneParen],
  ['TwoParens', inTwoParens],
]);

/**
 * `orderedListMarker`'s parsers, by style and delimiter, each built once.
 *
 * @type {Map<string, Parser<number>>}
 */
const markers = new Map();

/**
 * A marker of `style` and `delim`, `#` standing for any number: the
 * number it reads.
 *
 * @see Text.Pandoc.Parsing.Lists.orderedListMarker
 * @param {{t: string}} style
 * @param {{t: string}} delim
 * @returns {Parser<number>}
 */
export function orderedListMarker(style, delim) {
  const key = `${style.t} ${delim.t}`;
  let marker = markers.get(key);
  if (marker === undefined) {
    const ofStyle = NUMBER_OF.get(style.t);
    const delimit = DELIMITED_BY.get(delim.t);
    if (ofStyle === undefined || delimit === undefined) {
      throw new Error(`no list marker of ${key}`);
    }
    const delimited = delimit(alt(defaultNum, ofStyle));
    marker = (ctx) => {
      const attrs = delimited(ctx);
      return attrs === FAIL ? FAIL : attrs[0];
    };
    markers.set(key, marker);
  }
  return marker;
}
