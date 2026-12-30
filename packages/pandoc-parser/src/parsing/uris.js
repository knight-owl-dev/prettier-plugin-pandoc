// URIs and e-mail addresses in text, as autolinks read them.
//
// Ported from Pandoc's `Text.Pandoc.Parsing.General`.

import { alphaNum, char, isAlphaNum, isSpace, satisfy } from '../char.js';
import { characterAt } from '../code-points.js';
import {
  alt,
  attempt,
  FAIL,
  lookAhead,
  many,
  many1,
  notFollowedBy,
  option,
} from '../core.js';
import { toLower } from '../data-char.js';
import { fromEntities } from '../entities.js';
import { escapeURI } from '../uri.js';
import { SCHEMES } from '../uri-schemes.js';
import { characterReference, textOf } from './general.js';

/** @template T @typedef {import('../core.js').Parser<T>} Parser */

/**
 * The longest of `strings` the text starts with, letter case aside, as
 * written; matched a character at a time, each a prefix of one of them.
 *
 * @see Text.Pandoc.Parsing.General.uriScheme
 * @see Text.Pandoc.Parsing.General.schemeTrie
 * @param {string[]} strings
 * @returns {Parser<string>}
 */
function oneOfStringsCI(strings) {
  const prefixes = new Set();
  for (const s of strings) {
    for (let i = 1; i <= s.length; i++) prefixes.add(s.slice(0, i));
  }
  const whole = new Set(strings);
  return (ctx) => {
    const from = ctx.pos;
    let matched = -1;
    let key = '';
    for (let at = from; at < ctx.text.length; ) {
      const c = characterAt(ctx.text, at);
      key += toLower(c);
      if (!prefixes.has(key)) break;
      at += c.length;
      if (whole.has(key)) matched = at;
    }
    if (matched === -1) return FAIL;
    ctx.pos = matched;
    return ctx.text.slice(from, matched);
  };
}

/**
 * A scheme Pandoc recognizes, the longest, in either case.
 *
 * @see Text.Pandoc.Parsing.General.uriScheme
 * @type {Parser<string>}
 */
const uriScheme = oneOfStringsCI(SCHEMES);

// A URI's word characters but letters and numbers.
const WORD_SYMBOLS = new Set('#$%+/@\\_-&=');

/**
 * Whether `c` is a word character of a URI.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @param {string} c
 * @returns {boolean}
 */
const isWordChar = (c) => WORD_SYMBOLS.has(c) || isAlphaNum(c);

/**
 * A word character of a URI.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const wordChar = satisfy(isWordChar);

/**
 * An ASCII hexadecimal digit.
 *
 * @see Text.Pandoc.Sources.hexDigit
 * @type {Parser<string>}
 */
const hexDigit = satisfy((c) => /^[0-9A-Fa-f]$/.test(c));

/**
 * `%` and the hexadecimal digits after it, one at least.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const percentEscaped = attempt((ctx) => {
  const pct = char('%')(ctx);
  if (pct === FAIL) return FAIL;
  const hex = textOf(many1(hexDigit))(ctx);
  return hex === FAIL ? FAIL : pct + hex;
});

/**
 * A character reference: the text it stands for.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const entity = attempt(characterReference);

/**
 * One or more commas.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const commas = textOf(many1(char(',')));

/**
 * Any character a URI may have: not a space, `<` or `>`.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const punctuationChar = satisfy((c) => !isSpace(c) && c !== '<' && c !== '>');

/**
 * Punctuation in a URI: a run of commas, or a character.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const punctuation = attempt(alt(commas, punctuationChar));

/**
 * A word character or a percent escape next, not read.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const wordAhead = lookAhead(alt(wordChar, percentEscaped));

/**
 * One or more word characters.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const words = textOf(many1(wordChar));

/**
 * A run of a URI: word characters, a percent escape, a character
 * reference, or punctuation before more of them.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const uriChunk = alt(
  words,
  percentEscaped,
  entity,
  attempt((ctx) => {
    const p = punctuation(ctx);
    return p === FAIL || wordAhead(ctx) === FAIL ? FAIL : p;
  }),
);

/**
 * A run of a URI between `open` and `close`, kept with them.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @param {string} open
 * @param {string} close
 * @returns {Parser<string>}
 */
const uriChunkBetween = (open, close) => {
  const [o, c] = [char(open), char(close)];
  return attempt((ctx) => {
    if (o(ctx) === FAIL) return FAIL;
    const chunk = uriChunk(ctx);
    if (chunk === FAIL || c(ctx) === FAIL) return FAIL;
    return open + chunk + close;
  });
};

/**
 * A URI past its colon, a slash at its end aside.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string[]>}
 */
const uriChunks = many1(
  alt(
    uriChunkBetween('(', ')'),
    uriChunkBetween('{', '}'),
    uriChunkBetween('[', ']'),
    uriChunk,
  ),
);

/**
 * What a URI's scheme is before.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const colon = char(':');

/**
 * Succeed where no `*`, `_` or `]` is next: `**Notes:**` is no URI.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<undefined>}
 */
const notEmphasisAfter = notFollowedBy(satisfy((c) => '*_]'.includes(c)));

/**
 * A slash, or nothing.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<string>}
 */
const trailingSlash = option('', char('/'));

/**
 * A URI of a known scheme, no sentence punctuation at its end: as written,
 * its character references resolved, and escaped.
 *
 * @see Text.Pandoc.Parsing.General.uri
 * @type {Parser<{orig: string, src: string}>}
 */
export const uri = attempt((ctx) => {
  const scheme = uriScheme(ctx);
  if (scheme === FAIL || colon(ctx) === FAIL) return FAIL;
  if (notEmphasisAfter(ctx) === FAIL) return FAIL;
  const chunks = uriChunks(ctx);
  if (chunks === FAIL) return FAIL;
  const slash = trailingSlash(ctx);
  if (slash === FAIL) return FAIL;
  const orig = `${scheme}:${fromEntities(chunks.join('') + slash)}`;
  return { orig, src: escapeURI(orig) };
});

// `emailPunctChars`: what an e-mail address has before its `@` but letters
// and numbers.
const EMAIL_SYMBOLS = new Set('!"#$%&\'*+-/=?^_{|}~;');

/**
 * Whether an e-mail address may have `c` before its `@`, past the first
 * character.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @param {string} c
 * @returns {boolean}
 */
const isEmailChar = (c) => isAlphaNum(c) || EMAIL_SYMBOLS.has(c);

/**
 * What an address's parts are separated by.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<string>}
 */
const dot = char('.');

/**
 * A part of an address before its `@`, a letter or number first.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<string>}
 */
const emailWord = attempt((ctx) => {
  const first = alphaNum(ctx);
  if (first === FAIL) return FAIL;
  const rest = textOf(many(satisfy(isEmailChar)))(ctx);
  return rest === FAIL ? FAIL : first + rest;
});

/**
 * What a subdomain may have inside.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<string>}
 */
const hyphen = char('-');

/**
 * Succeed where a letter or number is next, or the end.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<undefined>}
 */
const alphaNumAfter = notFollowedBy(satisfy((c) => !isAlphaNum(c)));

/**
 * A hyphen inside a subdomain: before a letter or number, or at the end.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<string>}
 */
const innerHyphen = attempt((ctx) =>
  hyphen(ctx) === FAIL || alphaNumAfter(ctx) === FAIL ? FAIL : '-',
);

/**
 * A part of an address after its `@`.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<string>}
 */
const subdomain = textOf(many1(alt(alphaNum, innerHyphen)));

/**
 * `p`s separated by `.`, a `.` read only before another `p`: joined again.
 *
 * @see [Text.Pandoc.Parsing.General.sepBy1']
 * @param {Parser<string>} p
 * @returns {Parser<string>}
 */
const dotted = (p) => {
  const more = many(attempt((ctx) => (dot(ctx) === FAIL ? FAIL : p(ctx))));
  return (ctx) => {
    const first = p(ctx);
    if (first === FAIL) return FAIL;
    const rest = more(ctx);
    return rest === FAIL ? FAIL : [first, ...rest].join('.');
  };
};

/**
 * An address before its `@`.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<string>}
 */
const mailbox = dotted(emailWord);

/**
 * An address after its `@`.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<string>}
 */
const domain = dotted(subdomain);

/**
 * What an address's two halves are separated by.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<string>}
 */
const at = char('@');

/**
 * An e-mail address: as written, its character references resolved, and
 * as an escaped `mailto:` URI.
 *
 * @see Text.Pandoc.Parsing.General.emailAddress
 * @type {Parser<{orig: string, src: string}>}
 */
export const emailAddress = attempt((ctx) => {
  const box = mailbox(ctx);
  if (box === FAIL || at(ctx) === FAIL) return FAIL;
  const dom = domain(ctx);
  if (dom === FAIL) return FAIL;
  const orig = fromEntities(`${box}@${dom}`);
  return { orig, src: escapeURI(`mailto:${orig}`) };
});
