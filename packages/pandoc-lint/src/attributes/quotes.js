// A div's attributes with a slip in the quotes around a value: one left out, one
// of their kind within them, or a closing curly one for the first. Read only
// where the value's end is not in doubt: at the last brace, or before another
// attribute, with none within the value.

import { pattern } from '../pattern.js';
import { QUOTED } from './braces.js';
import { attributesWithEquals } from './equals.js';
import { mayBeProse } from './prose.js';

/** @typedef {import('./braces.js').Attributes} Attributes */
/** @typedef {import('./braces.js').Takes} Takes */

// A pair's key and equals sign.
const KEY = /\p{L}[\p{L}\p{N}_.:-]*\s*=/u;

// What may start another attribute: `.2col` is meant as a class too, and
// `width:50%` as a pair, but no web address is.
const NEXT = pattern('u')`
  [\s,;]+(?:[.#]\p{N}*\p{L}|${KEY}|\p{L}[\p{L}\p{N}_\-]*:[^\s:\/])
`;

// Where a value ends: before that, or at the last brace.
const END = pattern('u')`(?=[\s,;]*$|${NEXT})`;

// The quotes either kind is written in.
const DOUBLE = /["“”„]/u;
const SINGLE = /['‘’‚]/u;

// An apostrophe in a word: `It's`.
const APOSTROPHE = /(?<=\p{L})['’](?=\p{L})/u;

// A value in a pair of quotes, straight or curly, and nothing after it but what
// may follow one: where a word does, and another quote, its end is further on.
// Pandoc takes no space after the first quote.
const SOUND = pattern('u')`
  (?!["']\s)${QUOTED}(?:${END}|(?=[\s,;][^"'“”„‘’‚]*$))
  |(?:“[^“”„"]*”|‘[^‘’‚"]*’)${END}
`;

// A pair with its value in those.
const SOUND_PAIR = pattern('u')`${KEY}\s*${SOUND}`;

// What was meant as a pair, with a value in straight quotes that nothing is
// against: its key may be none, as `2x`, and a slash may end the braces.
const CLOSED_PAIR = pattern('u')`
  (?<![^\s,;])[^\s"'“”„‘’‚=,;]+\s*=\s*(?!["']\s)${QUOTED}(?=[\s,;\/]|$)
`;

// What is in a value, short of what may be another attribute.
const HELD = pattern('u')`(?:(?!${NEXT})[^{}])+?`;

// A value in quotes that hold another of their kind, or in the wrong curly ones.
const NESTED = pattern('u')`
  ${DOUBLE}(?<inDouble>${HELD})${DOUBLE}${END}
  |${SINGLE}(?<inSingle>${HELD})${SINGLE}${END}
`;

// An entity, short of its semicolon: `&quot`.
const ENTITY = /&#?[\p{L}\p{N}]+/u;

// A single quote that may be an apostrophe: `'90s`, `'tis` or any closing one.
const ELISION = pattern('u')`
  ['‘](?:\p{N}|(?:[Tt](?:is|was|il)|[Ee]m|[Nn])(?!\p{L}))|’
`;

// A value with its opening quote alone, through the last brace. A word of some
// length against a single quote may be past the value: `'Foo bar'wide`.
const UNCLOSED = pattern('u')`
  (?:
    ${DOUBLE}(?<afterDouble>(?:(?!${NEXT}|${DOUBLE}).)+?)
    |(?!${ELISION})${SINGLE}(?<afterSingle>(?:(?!${NEXT})(?:${APOSTROPHE}|(?!${SINGLE}).))+?)(?<!\p{L}['’]\p{L}{3,})
  )
  (?!(?<=${ENTITY});)[\s,;]*$
`;

// A value with its closing quote alone: a double one, as a single one may be a
// possessive's, `dogs'`, and not after a digit, where it may be inches, `5"`. A
// word with a colon in it may be a pair.
const UNOPENED = pattern('u')`
  (?!${DOUBLE}|${SINGLE})
  (?<beforeDouble>(?:(?!${NEXT}|${DOUBLE}|[\s,;]\p{L}[\p{L}\p{N}_\-]*:\s)[^=])+)
  (?<!\p{N})${DOUBLE}${END}
`;

// A pair, sound or with one of those slips.
const PAIR = pattern('gu')`
  (?<![^\s,;])(?<key>${KEY})\s*(?:${SOUND}|${NESTED}|${UNCLOSED}|${UNOPENED})
`;

// An attribute with no quote, or one with a colon; a sound pair is an `x`. Its
// lookahead and last character leave one way to match it, or many of them
// backtrack exponentially.
const ATTRIBUTE = pattern('u')`
  (?=[.#]|\p{L}[\p{L}\p{N}_.:-]*[=:]|[x\-](?:[\s,;]|$))
  [^\s"'“”„‘’‚]*[^\s"'“”„‘’‚,;]
`;

// Those before a pair, each but the last with a space after it.
const BEFORE = pattern('u')`
  (?:${ATTRIBUTE}[,;]*\s[\s,;]*)*(?:${ATTRIBUTE}[,;]+)?
`;

// Those, then a pair with a quote in no sound one. Space about its equals sign is
// prose but before a quote, `x = 5, or "five"`; and so is a word first, but where
// the one quote opens the value, as in `note title="Foo .b`.
const STRAY = pattern('u')`
  ^[\s,;]*(?:
    ${BEFORE}
    (?:\p{L}[\p{L}\p{N}_.:-]*=(?=\S)|${KEY}\s*(?=${DOUBLE}|${SINGLE}))
    .*(?:${DOUBLE}|${SINGLE})
    |[\p{L}\p{N}_\-]+[\s,;]+${BEFORE}
    ${KEY}\s*(?:${DOUBLE}|${SINGLE})[^"'“”„‘’‚]*$
  )
`;

// A quote in a value with another attribute against it: `'Foo'width=5`.
const AGAINST = /(?<=[^\s(])["'“”„‘’‚](?=\p{L}[\p{L}\p{N}_.:-]*[=:])/u;

// A quote at the end that may be inches, as the first is of another kind, `"5”`,
// or as one before it is: `"5" x 7"`.
const INCHES = pattern('u')`
  =\s*(?:".*\p{N}[“”„]|[“”„].*\p{N}"|${DOUBLE}.*\p{N}["”].*\p{N}["”])$
`;

// A value in quotes, on one line, that may hold a brace.
const WHOLE = pattern('u')`
  [=:]\s*(?!["']\s)(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')(?=[\s,;\}]|$)
`;

// Braces that close on the one line there is, and what is before and after them.
const BRACED = pattern('u')`
  ^(?<before>[^{}]*)
  \{(?<inside>(?:${WHOLE}|(?!${WHOLE})[^{}\n])*)\}
  (?<text>.*)$
`;

// Quotes that pair up in a value: around words, `"best"`.
const PAIRED = pattern('gu')`
  (?<![^\s\(])(?:"[^"]*"|'[^']*'|“[^“”]*”|‘[^‘’]*’)(?![\p{L}\p{N}])
`;

// Quotes that need no other in a value, but at its end: inches, `5"`, and a
// possessive, `dogs'`.
const ALONE = /(?<=\p{N})["”](?=.)|(?<=s)['’](?=.)/gu;

/**
 * The attributes in `body`, each value with a slip in its quotes in a sound pair
 * of them. Null where no value has one whose end is certain, or where the braces
 * may be in prose.
 *
 * @param {string} body
 * @param {Takes} takes
 * @returns {Attributes | null}
 */
export function attributesWithQuotes(body, takes) {
  const braced = bracedIn(body, takes);
  if (braced === null) return null;
  const { before, inside, text } = braced;
  if (mayRunOn(text)) return null;
  const mended = inside.replace(PAIR, (pair, ...matched) =>
    mend(pair, matched.at(-1)),
  );
  if (mended === inside) return null;
  // One left over may end a value mended short of it: `’the dogs' .NET’`.
  if (/[‘’]/.test(without(mended, SOUND_PAIR, APOSTROPHE))) return null;
  return attributesWithEquals(`${before}{${mended}}${text}`, takes);
}

/**
 * Whether the braces may close in the text after them, past a brace in a value:
 * where it has another, or a quote that is no apostrophe.
 *
 * @param {string} text
 * @returns {boolean}
 */
const mayRunOn = (text) =>
  /[}"'“”„‘’‚]/u.test(without(text, /\{[^{}]*\}/, APOSTROPHE));

/**
 * That `body` has attributes, one value with a quote that is no apostrophe and
 * in no sound pair; null otherwise.
 *
 * @param {string} body
 * @param {Takes} takes
 * @returns {Attributes | null}
 */
export function attributesWithStray(body, takes) {
  const braced = bracedIn(body, takes);
  if (braced === null) return null;
  if (!hasStray(braced.inside)) return null;
  const isText = braced.text.replace(/\{[^{}]*\}/g, '').trim() !== '';
  const trailing = isText && !mayRunOn(braced.text);
  return { written: [], byKey: false, trailing, unclear: 'quotes' };
}

/**
 * Whether a value in braces has a quote that is no apostrophe and in no sound
 * pair, and not every value is in quotes that nothing is against.
 *
 * @param {string} inside
 * @returns {boolean}
 */
const hasStray = (inside) =>
  STRAY.test(without(inside, SOUND_PAIR, APOSTROPHE)) &&
  /["'“”„‘’‚]/u.test(without(inside, CLOSED_PAIR, SOUND_PAIR, APOSTROPHE));

/**
 * The one pair of braces in `body`, and what is before and after it; null where
 * they may be in prose.
 *
 * @param {string} body
 * @param {Takes} takes
 * @returns {Record<string, string> | null}
 */
function bracedIn(body, takes) {
  const braced = BRACED.exec(body)?.groups;
  if (braced === undefined) return null;
  return mayBeProse(braced.before, braced.text, takes) ? null : braced;
}

/**
 * A pair with its value in double quotes, those within it escaped; as written
 * where its quotes are sound, or where its end is in doubt.
 *
 * @param {string} pair
 * @param {Record<string, string | undefined>} parts The groups of `PAIR`.
 * @returns {string}
 */
function mend(pair, { key, ...slips }) {
  const value = Object.values(slips).find((slip) => slip !== undefined);
  if (value === undefined || INCHES.test(pair) || mayEndWithin(value)) {
    return pair;
  }
  return `${key}"${value.trimStart().replace(/\\.|"/gs, escaped)}"`;
}

/**
 * Whether a quote in a value may end it: one with an attribute against it, or
 * any that neither pairs up there nor needs no other.
 *
 * @param {string} value
 * @returns {boolean}
 */
const mayEndWithin = (value) =>
  AGAINST.test(value) ||
  /["'“”„‘’‚]/u.test(without(value, APOSTROPHE, PAIRED, ALONE));

/**
 * `text` with a letter for each match of `patterns`, in order, and for each
 * character with a backslash before it.
 *
 * @param {string} text
 * @param {...RegExp} patterns
 * @returns {string}
 */
const without = (text, ...patterns) =>
  patterns.reduce(
    (rest, { source }) => rest.replace(new RegExp(source, 'gu'), 'x'),
    text.replace(/\\./g, 'x'),
  );

/**
 * A quote with a backslash before it; what has one, as written.
 *
 * @param {string} written
 * @returns {string}
 */
const escaped = (written) => (written === '"' ? '\\"' : written);
