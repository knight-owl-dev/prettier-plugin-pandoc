// Headings: ATX (`# Title`) and setext (a title underlined by `=` or `-`),
// with attributes, identifiers, and implicit reference keys.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`.

import * as B from '../ast/builder.js';
import { nullAttr } from '../ast/nodes.js';
import { char, oneOf } from '../char.js';
import {
  alt,
  attempt,
  FAIL,
  lookAhead,
  many,
  notFollowedBy,
  option,
  skipMany,
  skipMany1,
} from '../core.js';
import { unlogged } from '../logging.js';
import {
  anyLine,
  blankline,
  blanklines,
  isSpaceChar,
  lineEnd,
  registerHeader,
  skipSpaces,
} from '../parsing/general.js';
import { enabled, toKey, updateState, whenEnabled } from '../parsing/state.js';
import { attributes } from './attributes.js';
import { inline } from './inlines.js';
import { lookupCount, withoutTables } from './references.js';

/** @typedef {import('../core.js').Context} Context */
/** @typedef {import('../parsing/state.js').Attr} Attr */
/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */

/**
 * A heading's text: its inlines, the text read, and the inlines its
 * identifier is made from.
 *
 * @typedef {{ils: Inlines, raw: string, unresolved: Inlines}} HeadingText
 */

/**
 * The attributes that end a heading; empty for none.
 *
 * @see Text.Pandoc.Readers.Markdown.atxClosing
 * @see Text.Pandoc.Readers.Markdown.setextHeaderEnd
 * @type {import('../core.js').Parser<Attr>}
 */
const maybeAttributes = option(
  nullAttr,
  whenEnabled('header_attributes', attributes),
);

/**
 * The inlines `ends` reads, a heading's up to what ends it, with line breaks
 * off: trimmed.
 *
 * @see Text.Pandoc.Readers.Markdown.atxHeader
 * @see Text.Pandoc.Readers.Markdown.setextHeader
 * @param {Context} ctx
 * @param {import('../core.js').Parser<Inlines[]>} ends
 * @returns {Inlines | typeof FAIL}
 */
function readHeadingText(ctx, ends) {
  const outer = ctx.state.allowLineBreaks;
  updateState(ctx, { allowLineBreaks: false });
  const xs = ends(ctx);
  if (xs === FAIL) return FAIL;
  updateState(ctx, { allowLineBreaks: outer });
  return B.trimInlines(B.concat(xs));
}

/**
 * A heading's text, read by `ends`. Pandoc reads the inlines its identifier is
 * made from with no reference resolved (`runF text defaultParserState`).
 *
 * @see Text.Pandoc.Readers.Markdown.atxHeader
 * @see Text.Pandoc.Readers.Markdown.setextHeader
 * @param {Context} ctx
 * @param {import('../core.js').Parser<Inlines[]>} ends
 * @returns {HeadingText | typeof FAIL}
 */
function headingText(ctx, ends) {
  const start = ctx.pos;
  const lookups = lookupCount(ctx);
  const ils = readHeadingText(ctx, ends);
  if (ils === FAIL) return FAIL;
  const raw = ctx.text.slice(start, ctx.pos);
  if (lookupCount(ctx) === lookups) return { ils, raw, unresolved: ils };
  const { pos, state } = ctx;
  ctx.pos = start;
  const unresolved = unlogged(ctx, () =>
    withoutTables(ctx, (c) => readHeadingText(c, ends)),
  );
  [ctx.pos, ctx.state] = [pos, state];
  if (unresolved === FAIL) return FAIL;
  return { ils, raw, unresolved };
}

/**
 * `inline`s while `closing` does not follow.
 *
 * @see Text.Pandoc.Readers.Markdown.atxHeader
 * @see Text.Pandoc.Readers.Markdown.setextHeader
 * @param {import('../core.js').Parser<unknown>} closing
 * @returns {import('../core.js').Parser<Inlines[]>}
 */
const inlinesBefore = (closing) => {
  const notClosing = notFollowedBy(closing);
  return many((ctx) => (notClosing(ctx) === FAIL ? FAIL : inline(ctx)));
};

/**
 * Record a heading's text as a reference key to it, unless one is already.
 *
 * @see Text.Pandoc.Readers.Markdown.registerImplicitHeader
 * @param {Context} ctx
 * @param {string} raw
 * @param {Attr} attr
 */
function registerImplicitHeader(ctx, raw, attr) {
  if (raw === '' || !enabled(ctx, 'implicit_header_references')) return;
  const key = toKey(`[${raw}]`);
  const keys = ctx.state.headerKeys;
  if (keys.has(key)) return;
  /** @type {[string, string]} */
  const target = [`#${attr[0]}`, ''];
  updateState(ctx, { headerKeys: keys.set(key, [target, attr]) });
}

/**
 * A heading of `level` and its text: attributes and identifier settled.
 *
 * @see Text.Pandoc.Readers.Markdown.atxHeader
 * @see Text.Pandoc.Readers.Markdown.setextHeader
 * @param {Context} ctx
 * @param {Attr} attr
 * @param {number} level
 * @param {HeadingText} text
 * @param {number} start
 * @param {number} end
 * @returns {Blocks}
 */
function heading(ctx, attr, level, { ils, raw, unresolved }, start, end) {
  const settled = registerHeader(ctx, attr, unresolved, [start, end]);
  registerImplicitHeader(ctx, raw, settled);
  return B.headerWith(settled, level, ils, start, end);
}

/**
 * The character an ATX heading's marks are made of: `=` under
 * `literate_haskell`, else `#`.
 *
 * @see Text.Pandoc.Readers.Markdown.atxChar
 * @param {Context} ctx
 * @returns {'=' | '#'}
 */
const atxChar = (ctx) => (enabled(ctx, 'literate_haskell') ? '=' : '#');

/**
 * An ATX heading's closing marks, or none.
 *
 * @see Text.Pandoc.Readers.Markdown.atxClosing
 * @type {import('../core.js').Parser<undefined>}
 */
const hashes = skipMany(char('#'));

/**
 * An ATX heading's closing marks under `literate_haskell`, or none.
 *
 * @see Text.Pandoc.Readers.Markdown.atxClosing
 * @type {import('../core.js').Parser<undefined>}
 */
const equalSigns = skipMany(char('='));

/**
 * What ends an ATX heading's line: closing marks, spaces, attributes and
 * blank lines. The attributes, and where the line's text ends.
 *
 * Not ported yet: `mmd_header_identifiers`, off by default.
 *
 * @see Text.Pandoc.Readers.Markdown.atxClosing
 * @type {import('../core.js').Parser<[Attr, number]>}
 */
const atxClosing = attempt((ctx) => {
  (atxChar(ctx) === '#' ? hashes : equalSigns)(ctx);
  skipSpaces(ctx);
  const attr = maybeAttributes(ctx);
  if (attr === FAIL) return FAIL;
  const end = lineEnd(ctx.text, ctx.pos);
  return blanklines(ctx) === FAIL ? FAIL : [attr, end];
});

/**
 * An ATX heading's inlines, up to its closing.
 *
 * @see Text.Pandoc.Readers.Markdown.atxHeader
 * @type {import('../core.js').Parser<Inlines[]>}
 */
const atxText = inlinesBefore(atxClosing);

/**
 * An ordered list marker's delimiter ahead.
 *
 * @see Text.Pandoc.Readers.Markdown.atxHeader
 * @type {import('../core.js').Parser<string>}
 */
const listDelimiterAhead = lookAhead(oneOf('.)'));

/**
 * `#` to `######` and more, then the heading's text.
 *
 * @see Text.Pandoc.Readers.Markdown.atxHeader
 * @type {import('../core.js').Parser<Blocks>}
 */
export const atxHeader = attempt((ctx) => {
  const start = ctx.pos;
  const mark = atxChar(ctx);
  while (ctx.text[ctx.pos] === mark) ctx.pos++;
  const level = ctx.pos - start;
  if (level === 0) return FAIL;
  // `#.` or `#)` opens a fancy list instead.
  if (enabled(ctx, 'fancy_lists') && listDelimiterAhead(ctx) !== FAIL) {
    return FAIL;
  }
  const next = ctx.text[ctx.pos];
  if (enabled(ctx, 'space_in_atx_header') && next !== undefined) {
    if (!isSpaceChar(next)) return FAIL;
  }
  skipSpaces(ctx);
  const text = headingText(ctx, atxText);
  if (text === FAIL) return FAIL;
  const closing = atxClosing(ctx);
  if (closing === FAIL) return FAIL;
  const [attr, end] = closing;
  return heading(ctx, attr, level, text, start, end);
});

/**
 * Attributes and blank lines after a setext heading's text: the attributes.
 *
 * Not ported yet: `mmd_header_identifiers`, off by default.
 *
 * @see Text.Pandoc.Readers.Markdown.setextHeaderEnd
 * @type {import('../core.js').Parser<Attr>}
 */
const setextHeaderEnd = attempt((ctx) => {
  const attr = maybeAttributes(ctx);
  return attr === FAIL || blanklines(ctx) === FAIL ? FAIL : attr;
});

/**
 * A setext heading's inlines, up to its line's end.
 *
 * @see Text.Pandoc.Readers.Markdown.setextHeader
 * @type {import('../core.js').Parser<Inlines[]>}
 */
const setextText = inlinesBefore(setextHeaderEnd);
const UNDERLINES = '=-';

/**
 * The characters that underline a setext heading, looked for before its text is
 * read: one kind, or both.
 *
 * @see Text.Pandoc.Readers.Markdown.setextUnderline
 * @type {import('../core.js').Parser<undefined>}
 */
const underlineChars = skipMany1(oneOf(UNDERLINES));

/**
 * A line, then an underline, ahead: no inlines are read in vain.
 *
 * @see Text.Pandoc.Readers.Markdown.setextHeader
 * @see Text.Pandoc.Readers.Markdown.setextUnderline
 * @type {import('../core.js').Parser<string>}
 */
const underlined = lookAhead(
  attempt((ctx) =>
    anyLine(ctx) === FAIL || underlineChars(ctx) === FAIL
      ? FAIL
      : blankline(ctx),
  ),
);

/**
 * A line of text, then a line of `=` (level 1) or `-` (level 2).
 *
 * @see Text.Pandoc.Readers.Markdown.setextHeader
 * @type {import('../core.js').Parser<Blocks>}
 */
export const setextHeader = attempt((ctx) => {
  const start = ctx.pos;
  if (underlined(ctx) === FAIL) return FAIL;
  skipSpaces(ctx);
  const text = headingText(ctx, setextText);
  if (text === FAIL) return FAIL;
  const attr = setextHeaderEnd(ctx);
  if (attr === FAIL) return FAIL;
  const underline = ctx.text[ctx.pos];
  if (!UNDERLINES.includes(underline)) return FAIL;
  while (ctx.text[ctx.pos] === underline) ctx.pos++;
  const end = lineEnd(ctx.text, ctx.pos);
  if (blanklines(ctx) === FAIL) return FAIL;
  return heading(
    ctx,
    attr,
    UNDERLINES.indexOf(underline) + 1,
    text,
    start,
    end,
  );
});

/**
 * A setext heading, else an ATX one.
 *
 * @see Text.Pandoc.Readers.Markdown.header
 * @type {import('../core.js').Parser<Blocks>}
 */
export const header = alt(setextHeader, atxHeader);
