// Small parsers the markdown reader shares across its constructs.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`.

import { char, isAlphaNum, newline, noneOf, oneOf, satisfy } from '../char.js';
import { alt, attempt, FAIL, notFollowedBy, optional } from '../core.js';
import {
  blankline,
  characterReference,
  gobbleAtMostSpaces,
  skipSpaces,
  spaceChar,
} from '../parsing/general.js';
import { whenEnabled } from '../parsing/state.js';
import { NBSP } from '../shared.js';

/**
 * No line break here.
 *
 * @see Text.Pandoc.Readers.Markdown.spnl
 * @type {import('../core.js').Parser<undefined>}
 */
const noNewline = notFollowedBy(char('\n'));

/**
 * A line break, or nothing.
 *
 * @see Text.Pandoc.Readers.Markdown.spnl
 * @type {import('../core.js').Parser<undefined>}
 */
const maybeNewline = optional(newline);

/**
 * Spaces, at most one line break among them, and no blank line after.
 *
 * @see Text.Pandoc.Readers.Markdown.spnl
 * @type {import('../core.js').Parser<undefined>}
 */
export const spnl = attempt((ctx) => {
  skipSpaces(ctx);
  if (maybeNewline(ctx) === FAIL) return FAIL;
  skipSpaces(ctx);
  return noNewline(ctx);
});

/**
 * The character that escapes the one after it.
 *
 * @see [Text.Pandoc.Readers.Markdown.escapedChar']
 * @type {import('../core.js').Parser<string>}
 */
const backslash = char('\\');

/**
 * What a backslash escapes with `all_symbols_escapable`.
 *
 * @see [Text.Pandoc.Readers.Markdown.escapedChar']
 * @type {import('../core.js').Parser<string>}
 */
const anySymbol = satisfy((c) => c !== '\n' && c !== '\r' && !isAlphaNum(c));

/**
 * What a backslash escapes with `angle_brackets_escapable`.
 *
 * @see [Text.Pandoc.Readers.Markdown.escapedChar']
 * @type {import('../core.js').Parser<string>}
 */
const extended = oneOf('\\`*_{}[]()>#+-.!~"<>');

/**
 * What a backslash escapes with neither extension.
 *
 * @see [Text.Pandoc.Readers.Markdown.escapedChar']
 * @type {import('../core.js').Parser<string>}
 */
const markdownSymbol = oneOf('\\`*_{}[]()>#+-.!');

/**
 * What a backslash escapes, by the extensions on.
 *
 * @see [Text.Pandoc.Readers.Markdown.escapedChar']
 * @type {import('../core.js').Parser<string>}
 */
const escapable = alt(
  whenEnabled('all_symbols_escapable', anySymbol),
  whenEnabled('angle_brackets_escapable', extended),
  markdownSymbol,
);

/**
 * A backslash and the character it escapes: with `all_symbols_escapable`,
 * any but a letter, digit or line break.
 *
 * @see [Text.Pandoc.Readers.Markdown.escapedChar']
 * @type {import('../core.js').Parser<string>}
 */
export const escapedCharacter = attempt((ctx) =>
  backslash(ctx) === FAIL ? FAIL : escapable(ctx),
);

/**
 * What an escaped character stands for: itself, an escaped space a
 * non-breaking one.
 *
 * @see Text.Pandoc.Readers.Markdown.escapedChar
 * @param {string} c
 * @returns {string}
 */
export const unescaped = (c) => (c === ' ' ? NBSP : c);

/**
 * No blank line here.
 *
 * @see Text.Pandoc.Readers.Markdown.litChar
 * @type {import('../core.js').Parser<undefined>}
 */
const noBlankLine = notFollowedBy(blankline);

/**
 * A line break inside a paragraph, as a space.
 *
 * @see Text.Pandoc.Readers.Markdown.litChar
 * @type {import('../core.js').Parser<string>}
 */
const lineJoin = attempt((ctx) =>
  newline(ctx) === FAIL || noBlankLine(ctx) === FAIL ? FAIL : ' ',
);

/**
 * A character of literal text: an escaped one, a character reference, any
 * but a newline, or a newline before a non-blank line, as a space.
 *
 * @see Text.Pandoc.Readers.Markdown.litChar
 * @type {import('../core.js').Parser<string>}
 */
export const litChar = alt(
  escapedCharacter,
  characterReference,
  noneOf('\n'),
  lineJoin,
);

/**
 * No space here.
 *
 * @see Text.Pandoc.Readers.Markdown.skipNonindentSpaces
 * @type {import('../core.js').Parser<undefined>}
 */
const noSpaceChar = notFollowedBy(spaceChar);

/**
 * Up to one less than a tab stop of spaces, no more after them: how many.
 *
 * @see Text.Pandoc.Readers.Markdown.skipNonindentSpaces
 * @type {import('../core.js').Parser<number>}
 */
export function skipNonindentSpaces(ctx) {
  const n = gobbleAtMostSpaces(ctx, ctx.state.options.tabStop - 1);
  return noSpaceChar(ctx) === FAIL ? FAIL : n;
}

/**
 * A tab stop of spaces: an indented line's indentation. Pandoc takes a tab
 * here too; the reader's input holds none.
 *
 * @see Text.Pandoc.Readers.Markdown.indentSpaces
 * @type {import('../core.js').Parser<undefined>}
 */
export function indentSpaces(ctx) {
  const { tabStop } = ctx.state.options;
  for (let k = 0; k < tabStop; k++) {
    if (ctx.text[ctx.pos + k] !== ' ') return FAIL;
  }
  ctx.pos += tabStop;
  return undefined;
}
