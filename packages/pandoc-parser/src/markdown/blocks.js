// The markdown reader's block parsers: each returns its blocks, every node
// spanning what it read. A block's span runs to the end of its last line,
// its newline left out.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`. A parser not
// ported yet keeps its place in `block`'s choice as a comment.

import * as B from '../ast/builder.js';
import { newline } from '../char.js';
import {
  alt,
  attempt,
  choice,
  eof,
  FAIL,
  lookAhead,
  manyTill,
} from '../core.js';
import { blanklines, blockEnd, notAhead } from '../parsing/general.js';
import { enabled, fileAt, filesOf, whenEnabled } from '../parsing/state.js';
import { blockQuote } from './blockquote.js';
import { codeBlockFenced, codeBlockIndented } from './code.js';
import { definitionList } from './definition-lists.js';
import { divFenced, divFenceEnd, inDiv } from './divs.js';
import { header } from './headers.js';
import { hrule } from './hrule.js';
import { inlines1 } from './inlines.js';
import { lineBlock } from './line-blocks.js';
import { implicitFigure, referenceKey } from './links.js';
import { bulletList, listStartInItem, orderedList } from './lists.js';
import { yamlMetaBlockPrime } from './metadata.js';
import { noteBlock } from './notes.js';
import { divHtml, htmlBlock, htmlDivCloserAhead } from './raw-html.js';
import { rawTeXBlock } from './raw-tex.js';
import { table } from './tables.js';

/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../core.js').Context} Context */

/**
 * A fenced div's closing fence ahead.
 *
 * @see Text.Pandoc.Readers.Markdown.para
 * @type {import('../core.js').Parser<string[]>}
 */
const divCloserAhead = lookAhead(divFenceEnd);

/**
 * Blank lines, which make no block.
 *
 * @see Text.Pandoc.Readers.Markdown.block
 * @type {import('../core.js').Parser<Blocks>}
 */
const blank = (ctx) => (blanklines(ctx) === FAIL ? FAIL : []);

/**
 * A paragraph's end after its last line's newline: blank lines, a fenced code
 * block, with `lists_without_preceding_blankline` anything but a list start in
 * a list item, or an open `<div>`'s or fenced div's closer.
 *
 * Not ported yet, each needing a default extension off: a block quote, a
 * heading.
 *
 * @see Text.Pandoc.Readers.Markdown.para
 * @type {import('../core.js').Parser<unknown>}
 */
const paragraphEnd = alt(
  blanklines,
  whenEnabled('backtick_code_blocks', lookAhead(codeBlockFenced)),
  whenEnabled('lists_without_preceding_blankline', notAhead(listStartInItem)),
  (ctx) => htmlDivCloserAhead(ctx),
  (ctx) => (inDiv(ctx) ? divCloserAhead(ctx) : FAIL),
);

/**
 * A paragraph's last newline, and what makes it the last.
 *
 * @see Text.Pandoc.Readers.Markdown.para
 * @type {import('../core.js').Parser<unknown>}
 */
const paragraphBreak = attempt((ctx) =>
  newline(ctx) === FAIL ? FAIL : paragraphEnd(ctx),
);

/**
 * Inlines a blank line ends: a paragraph; ended otherwise, a plain block.
 * With `implicit_figures`, an image alone with a description is a figure
 * either way.
 *
 * @see Text.Pandoc.Readers.Markdown.para
 * @type {import('../core.js').Parser<Blocks>}
 */
export const para = attempt((ctx) => {
  const start = ctx.pos;
  const read = inlines1(ctx);
  if (read === FAIL) return FAIL;
  const ils = B.trimInlines(read);
  const end = blockEnd(ctx.text, start, ctx.pos, ils);
  const build = paragraphBreak(ctx) === FAIL ? B.plain : B.para;
  const [only] = ils;
  const isFigure =
    ils.length === 1 &&
    only.t === 'Image' &&
    only.c[1].length > 0 &&
    enabled(ctx, 'implicit_figures');
  return isFigure ? implicitFigure(only, start, end) : build(ils, start, end);
});

/**
 * Inlines as a plain block.
 *
 * @see Text.Pandoc.Readers.Markdown.plain
 * @type {import('../core.js').Parser<Blocks>}
 */
export const plain = (ctx) => {
  const start = ctx.pos;
  const read = inlines1(ctx);
  if (read === FAIL) return FAIL;
  const ils = B.trimInlines(read);
  return B.plain(ils, start, blockEnd(ctx.text, start, ctx.pos, ils));
};

const BRACKET = /[ \t]*\[/y;

/**
 * A reference key's definition, looked for only where the line's first character
 * is `[`: it reads a citation first, to rule one out. Where a file has just
 * ended, Pandoc sees no first character in what is left of it, and looks.
 *
 * Pandoc guards most of its block parsers so, for speed. The others need no
 * guard here: they log nothing before they fail.
 *
 * @see Text.Pandoc.Readers.Markdown.block
 * @see Text.Pandoc.Readers.Markdown.lineStart
 * @type {import('../core.js').Parser<Blocks>}
 */
const referenceKeyAtBracket = (ctx) => {
  const { pos, text } = ctx;
  BRACKET.lastIndex = pos;
  const mayStart =
    BRACKET.test(text) || (pos > 0 && fileAt(filesOf(ctx), pos).at === pos);
  return mayStart ? referenceKey(ctx) : FAIL;
};

/**
 * One block, by the first of Pandoc's block parsers to read one.
 *
 * @see Text.Pandoc.Readers.Markdown.block
 * @param {Context} ctx
 * @returns {Blocks | typeof FAIL}
 */
export function block(ctx) {
  // Built on first call: some of these come from modules that import this
  // one, and may not exist yet when it loads.
  blockChoice ??= choice([
    blank,
    codeBlockFenced,
    yamlMetaBlockPrime,
    bulletList,
    divHtml,
    divFenced,
    header,
    // lhsCodeBlock,
    htmlBlock,
    table,
    codeBlockIndented,
    rawTeXBlock,
    lineBlock,
    blockQuote,
    hrule,
    orderedList,
    definitionList,
    noteBlock,
    referenceKeyAtBracket,
    // abbrevKey,
    para,
    plain,
  ]);
  return blockChoice(ctx);
}

/** @type {import('../core.js').Parser<Blocks> | undefined} */
let blockChoice;

/**
 * Blocks to the end of the input, a list for each.
 *
 * @see Text.Pandoc.Readers.Markdown.parseBlocks
 * @type {import('../core.js').Parser<Blocks[]>}
 */
const blocks = manyTill(block, eof);

/**
 * Blocks to the end of the input.
 *
 * @see Text.Pandoc.Readers.Markdown.parseBlocks
 * @type {import('../core.js').Parser<Blocks>}
 */
export const parseBlocks = (ctx) => {
  const xs = blocks(ctx);
  return xs === FAIL ? FAIL : xs.flat();
};
