// Attributes in braces, `{#id .class key=value}`: where they are, and the color of
// each. A list is colored where Pandoc reads it as attributes, or may once it is
// typed to the end; what it reads as text stays plain.

import { pattern } from '../pattern.js';

/** @typedef {import('../types.js').Rule} Rule */

const CHAR = String.raw`[\p{L}\p{N}_:.\-]`;
const KEY = pattern`\p{L}${CHAR}*+`;
const CLASS = pattern`[.]${KEY}`;
const ID = pattern`[#]${CHAR}++`;

// Pandoc takes no quoted value with a space first.
const DOUBLE = String.raw`"(?!\s)(?:[^"\\]|\\.)*"`;
const SINGLE = String.raw`'(?!\s)(?:[^'\\]|\\.)*'`;
const BARE = String.raw`(?!["'])(?:\\.|[^ \t\r\n}])*+`;
const PAIR = pattern`${KEY}=(?:${DOUBLE}|${SINGLE}|${BARE})`;

// Not `\s`, which has the no-break space: Pandoc reads none between attributes.
const SPACE = String.raw`[ \t\r\n]`;

// Pandoc reads one attribute after another and never goes back: `(?>…)` and `*+`
// do the same, and keep a long line fast.
const LIST = pattern`${SPACE}*(?>(?:${CLASS}|${ID}|${PAIR}|-)${SPACE}*)*+`;

// A value whose quote isn't closed yet.
const UNCLOSED = `["'][^"'{}]*`;

// The attribute being typed, last in the braces. What can't become one is text: a
// class or a key starts with a letter.
const TYPED = pattern`(?:${KEY}=${UNCLOSED}|${KEY}|[.#])?`;

/** The scopes of the braces. */
export const BEGIN = 'punctuation.definition.attributes.begin.pandoc';
export const END = 'punctuation.definition.attributes.end.pandoc';

/** From the brace on: a list, closed on this line. */
export const CLOSED = pattern`\{${LIST}${TYPED}${SPACE}*\}`;

/** From the brace on: a list this line doesn't close. */
export const OPEN = pattern`\{${LIST}${TYPED}${SPACE}*$`;

/** A line under an open list that goes on with it. */
export const MORE = pattern`(?=.*\S)(?!\s*-\s)${LIST}(?:\}[ \t]*:*)?\s*$`;

/** An opening brace with an attribute after it, as text in braces seldom has. */
export const BRACE = pattern`\{(?=${SPACE}*(?:[.#\-]|${KEY}=))`;

/** Where a list starts, its braces seen to hold one. */
export const START = pattern`(?=${CLOSED}|${OPEN})${BRACE}`;

const FORMAT = String.raw`[\p{L}\p{N}_\-]+`;

/**
 * A raw attribute: `{=html}`.
 *
 * @param {string} [format]
 * @returns {string}
 */
export const rawAttribute = (format = FORMAT) =>
  pattern`\{[ \t]*=${format}[ \t]*\}`;

/** Where a list that can't go on under its line ends. */
export const ON_LINE = String.raw`\}|$`;

/**
 * The attributes between braces, each by its kind.
 *
 * @type {Rule[]}
 */
export const ATTRIBUTES = [
  { match: CLASS, name: 'entity.name.type.class.pandoc' },
  { match: ID, name: 'entity.other.attribute-name.id.pandoc' },
  {
    match: pattern`(${KEY})(=)(?:(${DOUBLE})|(${SINGLE})|(${UNCLOSED}|${BARE}))`,
    captures: {
      1: { name: 'entity.other.attribute-name.pandoc' },
      2: { name: 'punctuation.separator.key-value.pandoc' },
      3: { name: 'string.quoted.double.pandoc' },
      4: { name: 'string.quoted.single.pandoc' },
      5: { name: 'string.unquoted.pandoc' },
    },
  },
  // Short for `.unnumbered`.
  {
    match: String.raw`(?<=[\s{])-(?=[\s}])`,
    name: 'entity.name.type.class.pandoc',
  },
];

/**
 * A list of attributes, from the brace `begin` matches to the one that closes it,
 * or to `end`.
 *
 * @param {string} begin
 * @param {string} [end]
 * @returns {Rule}
 */
export const attributes = (begin, end = String.raw`\}`) => ({
  name: 'meta.attributes.pandoc',
  begin,
  end,
  beginCaptures: { 0: { name: BEGIN } },
  endCaptures: { 0: { name: END } },
  patterns: ATTRIBUTES,
});

/**
 * A raw attribute, and its format.
 *
 * @type {Rule & {match: string}}
 */
export const RAW_ATTRIBUTE = {
  name: 'meta.attributes.pandoc',
  match: pattern`(\{)[ \t]*(=)(${FORMAT})[ \t]*(\})`,
  captures: {
    1: { name: BEGIN },
    2: { name: 'punctuation.separator.key-value.pandoc' },
    3: { name: 'entity.name.type.format.pandoc' },
    4: { name: END },
  },
};
