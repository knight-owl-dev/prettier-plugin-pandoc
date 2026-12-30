// Fenced divs: blocks between `:::` fences, attributes or a class on the
// opening one.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`. `blocks.js`
// imports this module and this one `blocks.js`, as do the parsers asking
// for a closing fence: what they import from here is a function declaration,
// and what this reads from `blocks.js`, it reads when called.

import * as B from '../ast/builder.js';
import { char, string } from '../char.js';
import {
  alt,
  attempt,
  FAIL,
  many,
  notFollowedBy,
  skipMany,
  skipMany1,
} from '../core.js';
import { message, report } from '../logging.js';
import {
  blankline,
  blanklines,
  blockEnd,
  nonspaceChar,
  skipSpaces,
  textOf,
} from '../parsing/general.js';
import { enabled, updateState } from '../parsing/state.js';
import { attributes } from './attributes.js';
import { block } from './blocks.js';

/** @typedef {import('../parsing/state.js').Attr} Attr */
/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../core.js').Context} Context */

/**
 * A fence's first three colons.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @see Text.Pandoc.Readers.Markdown.divFenceEnd
 * @type {import('../core.js').Parser<string>}
 */
const fence = string(':::');

/**
 * A fence's colons past the third, or those after an opening one's attributes.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @see Text.Pandoc.Readers.Markdown.divFenceEnd
 * @type {import('../core.js').Parser<undefined>}
 */
const colons = skipMany(char(':'));

/**
 * The parser `divFenceEnd` runs.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenceEnd
 * @type {import('../core.js').Parser<string[]>}
 */
const closer = attempt((ctx) =>
  fence(ctx) === FAIL || colons(ctx) === FAIL ? FAIL : blanklines(ctx),
);

/**
 * No closing fence here.
 *
 * @see Text.Pandoc.Readers.Markdown.notFollowedByDivCloser
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @type {import('../core.js').Parser<undefined>}
 */
const notCloser = notFollowedBy(closer);

/**
 * A closing fence: `:::` or more, then blank lines.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenceEnd
 * @param {Context} ctx
 * @returns {string[] | typeof FAIL}
 */
export function divFenceEnd(ctx) {
  return closer(ctx);
}

/**
 * No closing fence of an open div here.
 *
 * @see Text.Pandoc.Readers.Markdown.notFollowedByDivCloser
 * @param {Context} ctx
 * @returns {undefined | typeof FAIL}
 */
export function notFollowedByDivCloser(ctx) {
  return inDiv(ctx) ? notCloser(ctx) : undefined;
}

/**
 * Whether the parse is in a fenced div.
 *
 * @see Text.Pandoc.Readers.Markdown.notFollowedByDivCloser
 * @see [Text.Pandoc.Readers.Markdown.blanklines']
 * @see Text.Pandoc.Readers.Markdown.para
 * @param {Context} ctx
 * @returns {boolean}
 */
export function inDiv(ctx) {
  return ctx.state.fencedDivLevel > 0 && enabled(ctx, 'fenced_divs');
}

/**
 * A class without braces after an opening fence: anything up to a space.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @type {import('../core.js').Parser<string>}
 */
const className = textOf(skipMany1(nonspaceChar));

/**
 * A class without braces, as attributes.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @type {import('../core.js').Parser<Attr>}
 */
const bareClass = (ctx) => {
  const name = className(ctx);
  return name === FAIL ? FAIL : ['', [name], []];
};

/**
 * What an opening fence has to have: attributes in braces, or a class.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @type {import('../core.js').Parser<Attr>}
 */
const divAttributes = alt(attributes, bareClass);

/**
 * The blocks before a closing fence, a list for each.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @type {import('../core.js').Parser<Blocks[]>}
 */
const contents = many((ctx) => (notCloser(ctx) === FAIL ? FAIL : block(ctx)));

/**
 * Count `by` more fenced divs open.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @param {Context} ctx
 * @param {number} by
 * @returns {void}
 */
const level = (ctx, by) =>
  updateState(ctx, { fencedDivLevel: ctx.state.fencedDivLevel + by });

/**
 * A div: an opening fence and its attributes, then blocks to a closing
 * fence, or to where the blocks end where none closes it, logged.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @param {Context} ctx
 * @returns {Blocks | typeof FAIL}
 */
export function divFenced(ctx) {
  return enabled(ctx, 'fenced_divs') ? fenced(ctx) : FAIL;
}

/**
 * A fenced div, `fenced_divs` on.
 *
 * @see Text.Pandoc.Readers.Markdown.divFenced
 * @type {import('../core.js').Parser<Blocks>}
 */
const fenced = attempt((ctx) => {
  const start = ctx.pos;
  if (fence(ctx) === FAIL) return FAIL;
  colons(ctx);
  skipSpaces(ctx);
  const attr = divAttributes(ctx);
  if (attr === FAIL) return FAIL;
  skipSpaces(ctx);
  colons(ctx);
  if (blankline(ctx) === FAIL) return FAIL;
  level(ctx, 1);
  const bs = contents(ctx);
  if (bs === FAIL) return FAIL;
  if (closer(ctx) === FAIL) report(ctx, message('UnclosedDiv', start, ctx.pos));
  level(ctx, -1);
  const blocks = bs.flat();
  const end = blockEnd(ctx.text, start, ctx.pos, blocks);
  return B.divWith(attr, blocks, start, end);
});
