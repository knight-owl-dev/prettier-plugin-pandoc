// What each tag declares: a class, an element's attributes, a type, every part as
// written, with a warning at each that can't be read.

import { BUILT_IN } from './alternatives.js';
import { Head } from './head.js';
import { nearest } from './tags.js';
import { joined, paragraphs, textOf } from './text.js';

/** @typedef {import('./comments.js').Line} Line */
/** @typedef {import('./head.js').Word} Word */
/** @typedef {import('./tags.js').Tag} Tag */
/** @typedef {import('../types.js').Alternative} Alternative */
/** @typedef {import('../types.js').Type} Type */

/**
 * Where a name is declared: the file, as `source` names it, and the name's
 * offsets in it.
 *
 * @typedef {{source: string, start: number, end: number}} Place
 */

/** @typedef {(at: Place, message: string) => void} Warn */

/**
 * An attribute, with what its annotation writes of it.
 *
 * @typedef {Place & {
 *   name: string,
 *   required: boolean,
 *   fixed: boolean,
 *   deprecated: boolean,
 *   type?: Type,
 *   default?: string,
 *   text?: string,
 * }} Attribute
 */

/**
 * A class, with what its annotation writes of it: `elements` are those it goes
 * on, `restricted` whether it refuses the attributes those take whatever their
 * class, and `deprecated` what to use instead, empty where that isn't said.
 *
 * @typedef {Place & {
 *   name: string,
 *   parent?: string,
 *   elements?: string[],
 *   empty: boolean,
 *   restricted: boolean,
 *   text?: string,
 *   deprecated?: string,
 *   see: string[],
 *   attributes: Attribute[],
 * }} ClassDeclaration
 */

/**
 * An element's attributes, whatever its class.
 *
 * @typedef {Place & {name: string, attributes: Attribute[]}} ElementDeclaration
 */

/** @typedef {Place & {name: string, type: Type, text?: string}} TypeDeclaration */

/**
 * What a reader of tags needs beside them: the name of the text they are in, and
 * where its warnings go.
 *
 * @typedef {object} Reading
 * @property {string} source
 * @property {(at: {start: number, end: number}, message: string) => void} warn
 */

/** The elements a class can go on, and `@element` names. */
const ELEMENTS = ['div', 'span', 'heading', 'code', 'link', 'image', 'table'];
export const CLASS_FLAGS = [...ELEMENTS, 'empty', 'restricted'];
export const ATTRIBUTE_FLAGS = ['required', 'fixed', 'deprecated'];

/**
 * The elements an `@element` tag names, each with the comment's attributes.
 *
 * @param {Tag} tag
 * @param {Tag[]} own
 * @param {Reading} reading
 * @returns {ElementDeclaration[]}
 */
export function elementsOf(tag, own, reading) {
  const head = new Head(tag.head);
  const names = head.names();
  const extra = restOf(head, tag.more);
  if (names.length === 0) reading.warn(tag, '@element names no element');
  else if (extra) {
    reading.warn(
      extra,
      `unexpected "${extra.text}": @element takes names alone, with commas between`,
    );
  }
  for (const other of own.filter((t) => t.name !== 'attr')) {
    reading.warn(
      other,
      `@${other.name} is for a class, and this comment has @element`,
    );
  }
  const known = knownOf('element', names, ELEMENTS, reading);
  const attributes = attributesOf(own, reading);
  return known.map((name) => ({ ...placeOf(name, reading), attributes }));
}

/**
 * What comes first after the part of a tag that was read, on its line or under
 * it; undefined for nothing.
 *
 * @param {Head} head
 * @param {Line[]} more
 * @returns {Word | undefined}
 */
const restOf = (head, more) =>
  [head, ...more.map((line) => new Head(line))].flatMap(
    (line) => line.rest() ?? [],
  )[0];

/**
 * The class a `@class` tag declares; null where it names none.
 *
 * @param {Tag} tag
 * @param {Line[]} description
 * @param {Tag[]} own
 * @param {Reading} reading
 * @returns {ClassDeclaration | null}
 */
export function classOf(tag, description, own, reading) {
  const head = new Head(tag.head);
  const name = withoutDot(head.name(), reading);
  if (!name) {
    reading.warn(tag, '@class names no class');
    return null;
  }
  const parent = withoutDot(head.parent(), reading)?.text;
  const flags = flagsOf(head.flags(), CLASS_FLAGS, reading);
  const said = joined(finish(head, reading), tag.more);
  const elements = flags.filter((flag) => ELEMENTS.includes(flag));
  const deprecated = own.find((t) => t.name === 'deprecated');
  return {
    ...placeOf(name, reading),
    parent,
    elements: elements.length > 0 ? elements : undefined,
    empty: flags.includes('empty'),
    restricted: flags.includes('restricted'),
    text: paragraphs(textOf(description), said),
    deprecated: deprecated && (bodyOf(deprecated) ?? ''),
    see: own.filter((t) => t.name === 'see').flatMap((t) => bodyOf(t) ?? []),
    attributes: attributesOf(own, reading),
  };
}

/**
 * A class's name without the dot `{.note}` has; a warning where it is there.
 *
 * @param {Word | null} word
 * @param {Reading} reading
 * @returns {Word | null}
 */
function withoutDot(word, reading) {
  if (!word || !/^\../.test(word.text)) return word;
  const name = { ...word, text: word.text.slice(1), start: word.start + 1 };
  reading.warn(word, `a class's name goes without its dot: ${name.text}`);
  return name;
}

/**
 * The attributes the `@attr`s among `tags` declare, one of each name.
 *
 * @param {Tag[]} tags
 * @param {Reading} reading
 * @returns {Attribute[]}
 */
function attributesOf(tags, reading) {
  const attributes = tags
    .filter((tag) => tag.name === 'attr')
    .flatMap((tag) => attributeOf(tag, reading) ?? []);
  return [...firstOfEach('attribute', attributes, reading.warn).values()];
}

/**
 * Declarations by name: the first of each, and a warning at the others.
 *
 * @template {Place & {name: string}} T
 * @param {string} what
 * @param {T[]} declarations
 * @param {Warn} warn
 * @returns {Map<string, T>}
 */
export function firstOfEach(what, declarations, warn) {
  const out = new Map();
  for (const d of declarations) {
    if (out.has(d.name)) warn(d, `${what} ${d.name} is declared again`);
    else out.set(d.name, d);
  }
  return out;
}

/**
 * The attribute an `@attr` tag declares; null where it names none.
 *
 * @param {Tag} tag
 * @param {Reading} reading
 * @returns {Attribute | null}
 */
function attributeOf(tag, reading) {
  const head = new Head(tag.head);
  const name = head.name();
  if (!name) {
    reading.warn(tag, '@attr names no attribute');
    return null;
  }
  const flags = flagsOf(head.flags(), ATTRIBUTE_FLAGS, reading);
  const written = head.type();
  const value = head.default();
  const text = finish(head, reading);
  const under = linesUnder(tag.more, text, reading);
  return {
    ...placeOf(name, reading),
    required: flags.includes('required'),
    fixed: flags.includes('fixed'),
    deprecated: flags.includes('deprecated'),
    type: typeFrom(name, written, under.alternatives, reading),
    default: value,
    text: under.text,
  };
}

/**
 * The type a `@type` tag names; null where it names none, or has no type.
 *
 * @param {Tag} tag
 * @param {Reading} reading
 * @returns {TypeDeclaration | null}
 */
export function typeOf(tag, reading) {
  const head = new Head(tag.head);
  const name = head.name();
  if (!name) {
    reading.warn(tag, '@type names no type');
    return null;
  }
  const mistake = mistakeInTypeName(name.text);
  if (mistake) {
    reading.warn(name, mistake);
    return null;
  }
  const written = head.type();
  const text = finish(head, reading);
  const under = linesUnder(tag.more, text, reading);
  const type = typeFrom(name, written, under.alternatives, reading);
  if (!type) {
    if (!written) reading.warn(name, `@type ${name.text} has no type`);
    return null;
  }
  return { ...placeOf(name, reading), type, text: under.text };
}

/**
 * What is wrong with a type's name, where another type is meant by it.
 *
 * @param {string} name
 * @returns {string | undefined}
 */
function mistakeInTypeName(name) {
  if (BUILT_IN.some((type) => type === name))
    return `${name} is a type already`;
  if (name.includes('.')) {
    return `a type's name has no dot: ${name} is an attribute of a class`;
  }
  return undefined;
}

/**
 * A type from the alternatives on its tag's line and those under it; undefined
 * where there are none. A warning where one can't be read.
 *
 * @param {Word} name What has the type.
 * @param {(Alternative | null)[]} onLine
 * @param {(Alternative | null)[]} under
 * @param {Reading} reading
 * @returns {Type | undefined}
 */
function typeFrom(name, onLine = [], under, reading) {
  const all = [...onLine, ...under];
  const type = all.filter((a) => a !== null);
  if (type.length < all.length)
    reading.warn(name, `the type of ${name.text} can't be read`);
  return type.length > 0 ? type : undefined;
}

/**
 * What the lines under a tag say: an alternative of its type on each that starts
 * with `|`, and text, the tag's own or the alternative's above it.
 *
 * @param {Line[]} lines
 * @param {string | undefined} text What the tag's line has.
 * @param {Reading} reading
 * @returns {{text: string | undefined, alternatives: (Alternative | null)[]}}
 */
function linesUnder(lines, text, reading) {
  const bars = lines.flatMap(({ text }, i) => (BAR.test(text) ? i : []));
  const until = bars.map((_, k) => bars[k + 1] ?? lines.length);
  return {
    text: joined(text, lines.slice(0, bars[0])),
    alternatives: bars.map((from, k) =>
      alternativeIn(lines.slice(from, until[k]), reading),
    ),
  };
}

const BAR = /^\s*\|/;

/**
 * The alternative a line with a `|` gives, and its text, on that line and those
 * after it; null where it can't be read.
 *
 * @param {Line[]} lines
 * @param {Reading} reading
 * @returns {Alternative | null}
 */
function alternativeIn([{ text, at }, ...more], reading) {
  const from = text.indexOf('|') + 1;
  const head = new Head({ text: text.slice(from), at: at + from });
  const alternative = head.alternative();
  const said = joined(finish(head, reading), more);
  return alternative && { ...alternative, text: said };
}

/**
 * The text that ends a tag's line; a warning for anything before it that no part
 * of the tag reads.
 *
 * @param {Head} head
 * @param {Reading} reading
 * @returns {string | undefined}
 */
function finish(head, reading) {
  const text = head.text();
  const rest = text === undefined && head.rest();
  if (rest)
    reading.warn(rest, `unexpected "${rest.text}": text goes after " - "`);
  return text;
}

/**
 * Those of `words` that are flags.
 *
 * @param {Word[]} words
 * @param {string[]} flags
 * @param {Reading} reading
 * @returns {string[]}
 */
const flagsOf = (words, flags, reading) =>
  knownOf('flag', words, flags, reading).map((word) => word.text);

/**
 * Those of `words` that are among `names`; a warning for each that isn't.
 *
 * @param {string} what
 * @param {Word[]} words
 * @param {string[]} names
 * @param {Reading} reading
 * @returns {Word[]}
 */
const knownOf = (what, words, names, reading) =>
  words.filter((word) => {
    if (names.includes(word.text)) return true;
    reading.warn(word, unknown(what, word.text, nearest(word.text, names)));
    return false;
  });

/**
 * The message for an unknown name, with the one it may be meant for.
 *
 * @param {string} what
 * @param {string} name
 * @param {string | undefined} meant
 * @param {string} [mark] What goes before `meant`.
 * @returns {string}
 */
export const unknown = (what, name, meant, mark = '') =>
  `unknown ${what} ${name}${meant ? `: ${mark}${meant}?` : ''}`;

/**
 * What a tag of text alone says, `@see` or `@deprecated`.
 *
 * @param {Tag} tag
 * @returns {string | undefined}
 */
const bodyOf = ({ head, more }) => joined(head.text.trim(), more);

/**
 * A name and its place.
 *
 * @param {Word} word
 * @param {Reading} reading
 * @returns {Place & {name: string}}
 */
const placeOf = ({ text, start, end }, { source }) => ({
  name: text,
  source,
  start,
  end,
});
