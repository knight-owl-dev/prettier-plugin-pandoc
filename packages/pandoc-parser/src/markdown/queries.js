// The port's adapter: what the lint, the prettier plugin and a language server
// ask of Pandoc's reader short of a whole read. No Haskell is ported here. Each
// function runs a ported parser as it is and answers in a shape of our own, free
// to change with its callers; where Pandoc changes, the port follows it and this
// module absorbs the difference.

import { FAIL } from '../core.js';
import { readerInput } from '../input.js';
import { readerOptions } from '../options.js';
import { defaultParserState } from '../parsing/state.js';
import { positions } from '../position.js';
import { attributes } from './attributes.js';
import { codeBlockFenced } from './code.js';
import { endline, inline } from './inlines.js';

/**
 * Whether a paragraph goes on past the end of a line when `next` follows
 * it: Pandoc's `endline` there, and an inline after it — a block's closing
 * tag or raw TeX is none. `inListItem`, `divLevel` and `inHtmlBlock` give
 * the paragraph's context: in a list item, a list start ends it; in a div,
 * a closing fence; in an HTML block, the tag closing it (`div`).
 *
 * @see none: the adapter's own, over `endline` and `inline`
 * @param {string} next
 * @param {{tabStop?: number, inListItem?: boolean, divLevel?: number, inHtmlBlock?: string | null}} [options]
 * @returns {boolean}
 */
export function continuesParagraph(next, options = {}) {
  const opts = readerOptions(options);
  const { text } = readerInput(`\n${next}`, opts.tabStop);
  /** @type {import('../parsing/state.js').ParserState} */
  const state = {
    ...defaultParserState(opts),
    parserContext: options.inListItem ? 'ListItemState' : 'NullState',
    fencedDivLevel: options.divLevel ?? 0,
    inHtmlBlock: options.inHtmlBlock ?? null,
  };
  const ctx = { text, pos: 0, state };
  if (endline(ctx) === FAIL) return false;
  return ctx.pos === text.length || inline(ctx) !== FAIL;
}

/**
 * Where the attributes in braces that `source` starts with end, as Pandoc reads
 * them; null where it starts with none.
 *
 * @see none: the adapter's own, over `attributes`
 * @param {string} source
 * @param {{tabStop?: number, extensions?: string[]}} [options]
 * @returns {number | null}
 */
export const attributesEnd = (source, options) =>
  endOf(attributes, source, options);

/**
 * Where the fenced code that `source` starts with ends, the blank lines after it
 * read too; null where it starts with none, as at a fence never closed.
 *
 * @see none: the adapter's own, over `codeBlockFenced`
 * @param {string} source
 * @param {{tabStop?: number, extensions?: string[]}} [options]
 * @returns {number | null}
 */
export const fencedCodeEnd = (source, options) =>
  endOf(codeBlockFenced, source, options);

/**
 * Offsets in `text` as an editor locates them: a column is a UTF-16 unit, a tab
 * one column, where Pandoc's runs to the next tab stop.
 *
 * @see none: the adapter's own, over `positions`
 * @param {string} text
 * @returns {(offset: number) => {line: number, column: number}} Both from 1.
 */
export function editorPositions(text) {
  const at = positions(text);
  return (offset) => {
    const { line } = at.locate(offset);
    return { line, column: offset - at.lineStart(line) + 1 };
  };
}

/**
 * Where what `parser` reads at the start of `source` ends; null where it reads
 * nothing there.
 *
 * @see none: the adapter's own
 * @param {import('../core.js').Parser<unknown>} parser
 * @param {string} source
 * @param {{tabStop?: number, extensions?: string[]}} [options]
 * @returns {number | null}
 */
function endOf(parser, source, options) {
  const opts = readerOptions(options);
  const { text, toSource } = readerInput(source, opts.tabStop);
  const ctx = { text, pos: 0, state: defaultParserState(opts) };
  return parser(ctx) === FAIL ? null : toSource(ctx.pos);
}
