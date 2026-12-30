// The builder Pandoc's reader makes its AST with: constructors, each a list
// of one node (or none: `plain` of nothing), captions, and the inline list
// operations of `inlines.js`.
//
// Ported from pandoc-types' `Text.Pandoc.Builder`. Each takes the
// node's content as Haskell's does, then its source span `start, end`, which
// the reader knows where it parses the node; a container's span holds its
// markup, which its content's spans cannot give.

import {
  DefaultDelim,
  DefaultStyle,
  DisplayMath,
  DoubleQuote,
  InlineMath,
  Node,
  nullAttr,
  SingleQuote,
} from './nodes.js';
import { noBlocks } from './tables.js';

export { concat, join, text, trimInlines } from './inlines.js';
export { cell, tableWith } from './tables.js';

/** @typedef {import('./inlines.js').Inlines} Inlines */
/** @typedef {import('./nodes.js').Attr} Attr */
/** @typedef {import('./nodes.js').Caption} Caption */
/** @typedef {import('./nodes.js').Citation} Citation */
/** @typedef {import('./nodes.js').ListAttributes} ListAttributes */
/** @typedef {import('./nodes.js').Nullary} Nullary */
/** @typedef {import('../metadata.js').MetaValue} MetaValue */
/** @typedef {Node[]} Blocks */

/**
 * The constructor of a node with content of type `T`, a list of that one
 * node.
 *
 * @template T
 * @typedef {(c: T, start?: number, end?: number) => Node[]} Build
 */

/**
 * The constructor of a node without content.
 *
 * @typedef {(start?: number, end?: number) => Node[]} BuildNullary
 */

/**
 * A list of the one node `t` with content `c`, spanning `start` to `end`.
 *
 * @see Text.Pandoc.Builder.singleton
 * @param {string} t
 * @param {unknown} c
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Node[]}
 */
const one = (t, c, start, end) => [new Node(t, c, start, end)];

/**
 * The constructor of `t` whose content is its one argument.
 *
 * @see Text.Pandoc.Builder.singleton
 * @template T
 * @param {string} t
 * @returns {Build<T>}
 */
const content = (t) => (c, start, end) => one(t, c, start, end);

/**
 * The constructor of `t`, which has no content.
 *
 * @see Text.Pandoc.Builder.singleton
 * @param {string} t
 * @returns {BuildNullary}
 */
const nullary = (t) => (start, end) => one(t, undefined, start, end);

/**
 * A word, or other text without a break in it.
 *
 * @see Text.Pandoc.Builder.str
 * @type {Build<string>}
 */
export const str = content('Str');

/**
 * Emphasized text: `*a*`.
 *
 * @see Text.Pandoc.Builder.emph
 * @type {Build<Inlines>}
 */
export const emph = content('Emph');

/**
 * Underlined text: `[a]{.underline}`.
 *
 * @see Text.Pandoc.Builder.underline
 * @type {Build<Inlines>}
 */
export const underline = content('Underline');

/**
 * Strongly emphasized text: `**a**`.
 *
 * @see Text.Pandoc.Builder.strong
 * @type {Build<Inlines>}
 */
export const strong = content('Strong');

/**
 * Struck out text: `~~a~~`.
 *
 * @see Text.Pandoc.Builder.strikeout
 * @type {Build<Inlines>}
 */
export const strikeout = content('Strikeout');

/**
 * Text raised above the line: `^a^`.
 *
 * @see Text.Pandoc.Builder.superscript
 * @type {Build<Inlines>}
 */
export const superscript = content('Superscript');

/**
 * Text lowered below the line: `~a~`.
 *
 * @see Text.Pandoc.Builder.subscript
 * @type {Build<Inlines>}
 */
export const subscript = content('Subscript');

/**
 * Text in small capitals: `[a]{.smallcaps}`.
 *
 * @see Text.Pandoc.Builder.smallcaps
 * @type {Build<Inlines>}
 */
export const smallcaps = content('SmallCaps');

/**
 * Text in quotation marks of the type `qt`, the marks left out.
 *
 * @see Text.Pandoc.Builder.quoted
 * @param {Nullary} qt
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const quoted = (qt, ils, start, end) =>
  one('Quoted', [qt, ils], start, end);

/**
 * Text in single quotation marks, the marks left out.
 *
 * @see Text.Pandoc.Builder.singleQuoted
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const singleQuoted = (ils, start, end) =>
  quoted(SingleQuote, ils, start, end);

/**
 * Text in double quotation marks, the marks left out.
 *
 * @see Text.Pandoc.Builder.doubleQuoted
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const doubleQuoted = (ils, start, end) =>
  quoted(DoubleQuote, ils, start, end);

/**
 * A group of citations, `ils` how the source writes it.
 *
 * @see Text.Pandoc.Builder.cite
 * @param {Citation[]} citations
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const cite = (citations, ils, start, end) =>
  one('Cite', [citations, ils], start, end);

/**
 * Verbatim text in a line, with attributes: `` `a`{.b} ``.
 *
 * @see Text.Pandoc.Builder.codeWith
 * @param {Attr} attr
 * @param {string} t
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const codeWith = (attr, t, start, end) =>
  one('Code', [attr, t], start, end);

/**
 * Verbatim text in a line: `` `a` ``.
 *
 * @see Text.Pandoc.Builder.code
 * @param {string} t
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const code = (t, start, end) => codeWith(nullAttr, t, start, end);

/**
 * The space between two words.
 *
 * @see Text.Pandoc.Builder.space
 * @type {BuildNullary}
 */
export const space = nullary('Space');

/**
 * A line's end inside a paragraph, which a writer may reflow.
 *
 * @see Text.Pandoc.Builder.softbreak
 * @type {BuildNullary}
 */
export const softbreak = nullary('SoftBreak');

/**
 * A line's end that stays one.
 *
 * @see Text.Pandoc.Builder.linebreak
 * @type {BuildNullary}
 */
export const linebreak = nullary('LineBreak');

/**
 * TeX math in a line, its delimiters left out: `$a$`.
 *
 * @see Text.Pandoc.Builder.math
 * @param {string} t
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const math = (t, start, end) => one('Math', [InlineMath, t], start, end);

/**
 * TeX math set on its own, its delimiters left out: `$$a$$`.
 *
 * @see Text.Pandoc.Builder.displayMath
 * @param {string} t
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const displayMath = (t, start, end) =>
  one('Math', [DisplayMath, t], start, end);

/**
 * Text in a line for writers of `format` alone, as written.
 *
 * @see Text.Pandoc.Builder.rawInline
 * @param {string} format
 * @param {string} t
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const rawInline = (format, t, start, end) =>
  one('RawInline', [format, t], start, end);

/**
 * A hyperlink with attributes, `ils` its text.
 *
 * @see Text.Pandoc.Builder.linkWith
 * @param {Attr} attr
 * @param {string} url
 * @param {string} title
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const linkWith = (attr, url, title, ils, start, end) =>
  one('Link', [attr, ils, [url, title]], start, end);

/**
 * A hyperlink, `ils` its text.
 *
 * @see Text.Pandoc.Builder.link
 * @param {string} url
 * @param {string} title
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const link = (url, title, ils, start, end) =>
  linkWith(nullAttr, url, title, ils, start, end);

/**
 * An image with attributes, `ils` its alternative text.
 *
 * @see Text.Pandoc.Builder.imageWith
 * @param {Attr} attr
 * @param {string} url
 * @param {string} title
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const imageWith = (attr, url, title, ils, start, end) =>
  one('Image', [attr, ils, [url, title]], start, end);

/**
 * An image, `ils` its alternative text.
 *
 * @see Text.Pandoc.Builder.image
 * @param {string} url
 * @param {string} title
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const image = (url, title, ils, start, end) =>
  imageWith(nullAttr, url, title, ils, start, end);

/**
 * A footnote or endnote where it is referred to, holding its blocks.
 *
 * @see Text.Pandoc.Builder.note
 * @type {Build<Blocks>}
 */
export const note = content('Note');

/**
 * Inlines grouped to carry attributes: `[a]{.b}`.
 *
 * @see Text.Pandoc.Builder.spanWith
 * @param {Attr} attr
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Inlines}
 */
export const spanWith = (attr, ils, start, end) =>
  one('Span', [attr, ils], start, end);

/**
 * A paragraph.
 *
 * @see Text.Pandoc.Builder.para
 * @type {Build<Inlines>}
 */
export const para = content('Para');

/**
 * Text that is no paragraph, as in a tight list; no block for no inlines.
 *
 * @see Text.Pandoc.Builder.plain
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const plain = (ils, start, end) =>
  ils.length === 0 ? [] : one('Plain', ils, start, end);

/**
 * Lines that keep their breaks, `| a`, each its inlines.
 *
 * @see Text.Pandoc.Builder.lineBlock
 * @type {Build<Inlines[]>}
 */
export const lineBlock = content('LineBlock');

/**
 * Verbatim lines with attributes, the last without its line feed.
 *
 * @see Text.Pandoc.Builder.codeBlockWith
 * @param {Attr} attr
 * @param {string} t
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const codeBlockWith = (attr, t, start, end) =>
  one('CodeBlock', [attr, t], start, end);

/**
 * Verbatim lines, the last without its line feed.
 *
 * @see Text.Pandoc.Builder.codeBlock
 * @param {string} t
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const codeBlock = (t, start, end) =>
  codeBlockWith(nullAttr, t, start, end);

/**
 * Lines for writers of `format` alone, as written.
 *
 * @see Text.Pandoc.Builder.rawBlock
 * @param {string} format
 * @param {string} t
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const rawBlock = (format, t, start, end) =>
  one('RawBlock', [format, t], start, end);

/**
 * Blocks quoted: `> a`.
 *
 * @see Text.Pandoc.Builder.blockQuote
 * @type {Build<Blocks>}
 */
export const blockQuote = content('BlockQuote');

/**
 * A numbered list, each item its blocks.
 *
 * @see Text.Pandoc.Builder.orderedListWith
 * @param {ListAttributes} attrs
 * @param {Blocks[]} items
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const orderedListWith = (attrs, items, start, end) =>
  one('OrderedList', [attrs, items], start, end);

/**
 * A list numbered from 1, its style and delimiter the writer's.
 *
 * @see Text.Pandoc.Builder.orderedList
 * @param {Blocks[]} items
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const orderedList = (items, start, end) =>
  orderedListWith([1, DefaultStyle, DefaultDelim], items, start, end);

/**
 * A list without numbers, each item its blocks.
 *
 * @see Text.Pandoc.Builder.bulletList
 * @type {Build<Blocks[]>}
 */
export const bulletList = content('BulletList');

/**
 * Terms, each with its definitions.
 *
 * @see Text.Pandoc.Builder.definitionList
 * @type {Build<[Inlines, Blocks[]][]>}
 */
export const definitionList = content('DefinitionList');

/**
 * A heading with attributes, `level` 1 the highest.
 *
 * @see Text.Pandoc.Builder.headerWith
 * @param {Attr} attr
 * @param {number} level
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const headerWith = (attr, level, ils, start, end) =>
  one('Header', [level, attr, ils], start, end);

/**
 * A heading, `level` 1 the highest.
 *
 * @see Text.Pandoc.Builder.header
 * @param {number} level
 * @param {Inlines} ils
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const header = (level, ils, start, end) =>
  headerWith(nullAttr, level, ils, start, end);

/**
 * A break between blocks, drawn as a line: `***`.
 *
 * @see Text.Pandoc.Builder.horizontalRule
 * @type {BuildNullary}
 */
export const horizontalRule = nullary('HorizontalRule');

/**
 * Blocks grouped to carry attributes: `::: a`.
 *
 * @see Text.Pandoc.Builder.divWith
 * @param {Attr} attr
 * @param {Blocks} blocks
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const divWith = (attr, blocks, start, end) =>
  one('Div', [attr, blocks], start, end);

/**
 * A caption, its short form null for none.
 *
 * @see Text.Pandoc.Builder.caption
 * @param {Inlines | null} short
 * @param {Blocks} blocks
 * @returns {Caption}
 */
export const caption = (short, blocks) => [short, blocks];

/**
 * A caption without a short form.
 *
 * @see Text.Pandoc.Builder.simpleCaption
 * @param {Blocks} blocks
 * @returns {Caption}
 */
export const simpleCaption = (blocks) => caption(null, blocks);

/**
 * The caption of a table or figure that has none.
 *
 * @see Text.Pandoc.Builder.emptyCaption
 */
export const emptyCaption = Object.freeze(simpleCaption(noBlocks));

/**
 * Blocks with a caption and attributes, set apart from the text.
 *
 * @see Text.Pandoc.Builder.figureWith
 * @param {Attr} attr
 * @param {Caption} capt
 * @param {Blocks} blocks
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const figureWith = (attr, capt, blocks, start, end) =>
  one('Figure', [attr, capt, blocks], start, end);

/**
 * Blocks with a caption, set apart from the text.
 *
 * @see Text.Pandoc.Builder.figure
 * @param {Caption} capt
 * @param {Blocks} blocks
 * @param {number} [start]
 * @param {number} [end]
 * @returns {Blocks}
 */
export const figure = (capt, blocks, start, end) =>
  figureWith(nullAttr, capt, blocks, start, end);

/**
 * Inlines as a metadata value.
 *
 * @see Text.Pandoc.Builder.toMetaValue
 * @param {Inlines} ils
 * @returns {MetaValue}
 */
export const metaInlines = (ils) => ({ t: 'MetaInlines', c: ils });

/**
 * Blocks as a metadata value.
 *
 * @see Text.Pandoc.Builder.toMetaValue
 * @param {Blocks} bs
 * @returns {MetaValue}
 */
export const metaBlocks = (bs) => ({ t: 'MetaBlocks', c: bs });

/**
 * `meta` with `key` set to inlines.
 *
 * @see Text.Pandoc.Builder.setMeta
 * @param {string} key
 * @param {Inlines} value
 * @param {Record<string, MetaValue>} meta
 * @returns {Record<string, MetaValue>}
 */
export const setMeta = (key, value, meta) => ({
  ...meta,
  [key]: metaInlines(value),
});
