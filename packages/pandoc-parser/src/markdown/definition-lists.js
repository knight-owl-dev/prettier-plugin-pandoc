// Definition lists: a term on a line of its own, then definitions, each a
// list item opened by `:` or `~`.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`. `blocks.js`
// imports this module, which imports modules that import `blocks.js`: what
// `blocks.js` imports from here is a function declaration, and what this
// reads from those modules, it reads when called.

import * as B from '../ast/builder.js';
import { keepContents } from '../ast/spans.js';
import {
  attempt,
  FAIL,
  lookAhead,
  many1,
  notFollowedBy,
  optional,
} from '../core.js';
import {
  anyLine,
  blankline,
  blanklines,
  blockEnd,
  optionalBlanklines,
  parseFromStringFresh,
} from '../parsing/general.js';
import { enabled } from '../parsing/state.js';
import { paraToPlain } from '../shared.js';
import { SourceText } from '../source-text.js';
import { inlines } from './inlines.js';
import { defListStart, listItem } from './lists.js';
import { table } from './tables.js';

/** @typedef {import('../core.js').Context} Context */
/** @typedef {import('../ast/nodes.js').Node} Node */
/** @template T @typedef {import('../core.js').Parser<T>} Parser */

/**
 * What `definitions` built, by whether the four-space rule holds.
 *
 * @type {Map<boolean, Parser<Node[][]>>}
 */
const definitionsOf = new Map();

/**
 * A term's definitions, each its blocks.
 *
 * @see Text.Pandoc.Readers.Markdown.definitionListItem
 * @param {boolean} fourSpaceRule
 * @returns {Parser<Node[][]>}
 */
function definitions(fourSpaceRule) {
  let parser = definitionsOf.get(fourSpaceRule);
  if (parser === undefined) {
    parser = many1(listItem(fourSpaceRule, defListStart));
    definitionsOf.set(fourSpaceRule, parser);
  }
  return parser;
}

/**
 * A term, its line read again as inlines, and its definitions; their
 * paragraphs plain where no blank line follows the term.
 *
 * @see Text.Pandoc.Readers.Markdown.definitionListItem
 * @type {Parser<[Node[], Node[][]]>}
 */
const definitionListItem = attempt((ctx) => {
  const from = ctx.pos;
  const line = anyLine(ctx);
  if (line === FAIL) return FAIL;
  const termText = SourceText.slice(ctx.text, from, from + line.length);
  const term = parseFromStringFresh(ctx, inlines, termText);
  if (term === FAIL) return FAIL;
  const tight = blanklines(ctx) === FAIL;
  const read = definitions(enabled(ctx, 'four_space_rule'))(ctx);
  if (read === FAIL || optionalBlanklines(ctx) === FAIL) return FAIL;
  const defs = tight
    ? read.map((blocks) => keepContents(blocks, blocks.map(paraToPlain)))
    : read;
  return [B.trimInlines(term), defs];
});

/**
 * Terms, each with its definitions.
 *
 * @see Text.Pandoc.Readers.Markdown.definitionList
 * @type {Parser<[Node[], Node[][]][]>}
 */
const definitionItems = many1(definitionListItem);

/**
 * No table here.
 *
 * @see Text.Pandoc.Readers.Markdown.definitionList
 * @type {Parser<undefined>}
 */
const notTable = notFollowedBy(table);

/**
 * A blank line or none, no table after one: the marker would be a caption's,
 * before it.
 *
 * @see Text.Pandoc.Readers.Markdown.definitionList
 * @type {Parser<undefined>}
 */
const maybeBlankline = optional((ctx) =>
  blankline(ctx) === FAIL ? FAIL : notTable(ctx),
);

/**
 * A term's line and its first definition's marker ahead.
 *
 * @see Text.Pandoc.Readers.Markdown.definitionList
 * @type {Parser<undefined>}
 */
const opens = lookAhead((ctx) =>
  anyLine(ctx) === FAIL || maybeBlankline(ctx) === FAIL
    ? FAIL
    : defListStart(ctx),
);

/**
 * Terms and their definitions, where `definition_lists` is on and a
 * definition's marker follows the first term, a blank line between them
 * or none.
 *
 * @see Text.Pandoc.Readers.Markdown.definitionList
 * @param {Context} ctx
 * @returns {Node[] | typeof FAIL}
 */
export function definitionList(ctx) {
  return definitionListAt(ctx);
}

/**
 * The parser `definitionList` runs.
 *
 * @see Text.Pandoc.Readers.Markdown.definitionList
 * @type {Parser<Node[]>}
 */
const definitionListAt = attempt((ctx) => {
  if (!enabled(ctx, 'definition_lists')) return FAIL;
  const start = ctx.pos;
  if (opens(ctx) === FAIL) return FAIL;
  const items = definitionItems(ctx);
  if (items === FAIL) return FAIL;
  const [, definitions] = items[items.length - 1];
  const last = definitions[definitions.length - 1];
  const end = blockEnd(ctx.text, start, ctx.pos, last);
  return B.definitionList(items, start, end);
});
