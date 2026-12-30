// Attributes in braces, `{#id .class key=value -}`, and the raw attribute
// `{=format}`.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`.

import { nullAttr } from '../ast/nodes.js';
import {
  alphaNum,
  char,
  isAlphaNum,
  letter,
  noneOf,
  oneOf,
  satisfy,
  string,
} from '../char.js';
import { alt, attempt, FAIL, many, many1 } from '../core.js';
import { enclosed, skipSpaces, textOf } from '../parsing/general.js';
import { words } from '../shared.js';
import { escapedCharacter, litChar, spnl } from './common.js';

/** @template T @typedef {import('../core.js').Parser<T>} Parser */
/** @typedef {import('../ast/nodes.js').Attr} Attr */
/**
 * What an attribute does to the attributes before it.
 *
 * @typedef {(attr: Attr) => Attr} Change
 */

/**
 * A character an identifier may have after its first: a letter, a digit or one
 * of `-_:.`.
 *
 * @see Text.Pandoc.Readers.Markdown.identifier
 * @see Text.Pandoc.Readers.Markdown.identifierAttr
 * @type {Parser<string>}
 */
const idChar = alt(alphaNum, oneOf('-_:.'));

/**
 * What follows an identifier's first letter.
 *
 * @see Text.Pandoc.Readers.Markdown.identifier
 * @type {Parser<string[]>}
 */
const idChars = many(idChar);

/**
 * A letter, then letters, digits and `-_:.`.
 *
 * @see Text.Pandoc.Readers.Markdown.identifier
 * @type {Parser<string>}
 */
export const identifier = textOf((ctx) =>
  letter(ctx) === FAIL ? FAIL : idChars(ctx),
);

/**
 * What an identifier attribute opens with.
 *
 * @see Text.Pandoc.Readers.Markdown.identifierAttr
 * @type {Parser<string>}
 */
const hash = char('#');

/**
 * An identifier attribute's identifier, which may start with any of its
 * characters: Pandoc's #7920.
 *
 * @see Text.Pandoc.Readers.Markdown.identifierAttr
 * @type {Parser<string>}
 */
const idValue = textOf(many1(idChar));

/**
 * What a class attribute opens with.
 *
 * @see Text.Pandoc.Readers.Markdown.classAttr
 * @type {Parser<string>}
 */
const dot = char('.');

/**
 * What comes between a key and its value, and before a raw attribute's format.
 *
 * @see Text.Pandoc.Readers.Markdown.keyValAttr
 * @see Text.Pandoc.Readers.Markdown.rawAttribute
 * @type {Parser<string>}
 */
const equals = char('=');

/**
 * `#id`: the identifier, in place of one before it.
 *
 * @see Text.Pandoc.Readers.Markdown.identifierAttr
 * @type {Parser<Change>}
 */
const identifierAttr = attempt((ctx) => {
  const id = hash(ctx) === FAIL ? FAIL : idValue(ctx);
  if (id === FAIL) return FAIL;
  return ([, classes, pairs]) => [id, classes, pairs];
});

/**
 * `.class`: one more class.
 *
 * @see Text.Pandoc.Readers.Markdown.classAttr
 * @type {Parser<Change>}
 */
const classAttr = attempt((ctx) => {
  if (dot(ctx) === FAIL) return FAIL;
  const name = identifier(ctx);
  if (name === FAIL) return FAIL;
  return ([id, classes, pairs]) => [id, [...classes, name], pairs];
});

/**
 * The values `p` returns, joined: escapes and references decoded, unlike
 * `textOf`, which slices the source.
 *
 * @see Text.Pandoc.Readers.Markdown.keyValAttr
 * @param {Parser<string[]>} p
 * @returns {Parser<string>}
 */
const asText = (p) => (ctx) => {
  const xs = p(ctx);
  return xs === FAIL ? FAIL : xs.join('');
};

/**
 * `quotes`, empty between them, as no text.
 *
 * @see Text.Pandoc.Readers.Markdown.keyValAttr
 * @param {string} quotes Both, `""` or `''`.
 * @returns {Parser<string>}
 */
const emptyQuotes = (quotes) => {
  const p = attempt(string(quotes));
  return (ctx) => (p(ctx) === FAIL ? FAIL : '');
};

/**
 * A value between two `q`, not empty and not opening on a space.
 *
 * @see Text.Pandoc.Readers.Markdown.keyValAttr
 * @param {string} q
 * @returns {Parser<string>}
 */
const quotedBy = (q) => asText(enclosed(char(q), char(q), litChar));

/**
 * A key's value, in quotes or bare: up to a space, line break or `}`, and
 * possibly empty.
 *
 * @see Text.Pandoc.Readers.Markdown.keyValAttr
 * @type {Parser<string>}
 */
const value = alt(
  quotedBy('"'),
  quotedBy("'"),
  emptyQuotes('""'),
  emptyQuotes("''"),
  asText(many(alt(escapedCharacter, noneOf(' \t\n\r}')))),
);

/**
 * `key=value`: one more pair, but for `id`, the identifier, and `class`, more
 * classes.
 *
 * @see Text.Pandoc.Readers.Markdown.keyValAttr
 * @type {Parser<Change>}
 */
const keyValAttr = attempt((ctx) => {
  const key = identifier(ctx);
  if (key === FAIL || equals(ctx) === FAIL) return FAIL;
  const val = value(ctx);
  if (val === FAIL) return FAIL;
  if (key === 'id') return ([, classes, pairs]) => [val, classes, pairs];
  if (key === 'class') {
    return ([id, classes, pairs]) => [id, [...classes, ...words(val)], pairs];
  }
  return ([id, classes, pairs]) => [id, classes, [...pairs, [key, val]]];
});

/**
 * The one special attribute there is.
 *
 * @see Text.Pandoc.Readers.Markdown.specialAttr
 * @type {Parser<string>}
 */
const hyphen = char('-');

/**
 * `-`: the class `unnumbered`.
 *
 * @see Text.Pandoc.Readers.Markdown.specialAttr
 * @type {Parser<Change>}
 */
const specialAttr = (ctx) =>
  hyphen(ctx) === FAIL
    ? FAIL
    : ([id, classes, pairs]) => [id, [...classes, 'unnumbered'], pairs];

/**
 * One attribute of any kind.
 *
 * @see Text.Pandoc.Readers.Markdown.attribute
 * @type {Parser<Change>}
 */
const attribute = alt(identifierAttr, classAttr, keyValAttr, specialAttr);

/**
 * The attributes between braces, the space after each read.
 *
 * @see Text.Pandoc.Readers.Markdown.attributes
 * @type {Parser<Change[]>}
 */
const attributeList = many((ctx) => {
  const change = attribute(ctx);
  return change === FAIL || spnl(ctx) === FAIL ? FAIL : change;
});

/**
 * What attributes and a raw attribute open with.
 *
 * @see Text.Pandoc.Readers.Markdown.attributes
 * @see Text.Pandoc.Readers.Markdown.rawAttribute
 * @type {Parser<string>}
 */
const open = char('{');

/**
 * What attributes and a raw attribute close with.
 *
 * @see Text.Pandoc.Readers.Markdown.attributes
 * @see Text.Pandoc.Readers.Markdown.rawAttribute
 * @type {Parser<string>}
 */
const close = char('}');

/**
 * Attributes in braces, applied in order to empty ones.
 *
 * @see Text.Pandoc.Readers.Markdown.attributes
 * @type {Parser<Attr>}
 */
export const attributes = attempt((ctx) => {
  if (open(ctx) === FAIL || spnl(ctx) === FAIL) return FAIL;
  const changes = attributeList(ctx);
  if (changes === FAIL || close(ctx) === FAIL) return FAIL;
  return changes.reduce((attr, change) => change(attr), nullAttr);
});

/**
 * A character of a raw attribute's format: a letter, a digit, `-` or `_`.
 *
 * @see Text.Pandoc.Readers.Markdown.rawAttribute
 * @type {Parser<string>}
 */
const formatChar = satisfy((c) => isAlphaNum(c) || c === '-' || c === '_');

/**
 * A raw attribute's format.
 *
 * @see Text.Pandoc.Readers.Markdown.rawAttribute
 * @type {Parser<string>}
 */
const formatChars = textOf(many1(formatChar));

/**
 * A raw attribute, `{=format}`: the format.
 *
 * @see Text.Pandoc.Readers.Markdown.rawAttribute
 * @type {Parser<string>}
 */
export function rawAttribute(ctx) {
  if (open(ctx) === FAIL) return FAIL;
  skipSpaces(ctx);
  if (equals(ctx) === FAIL) return FAIL;
  const format = formatChars(ctx);
  if (format === FAIL) return FAIL;
  skipSpaces(ctx);
  return close(ctx) === FAIL ? FAIL : format;
}
