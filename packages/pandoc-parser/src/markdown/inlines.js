// The markdown reader's inline parsers: each returns its inlines, every node
// spanning what it read.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`. Its parsers
// return `F Inlines`, read once the whole document is; the port's return the
// inlines themselves. A parser not ported yet keeps its place as a comment.

import * as B from '../ast/builder.js';
import { nullAttr } from '../ast/nodes.js';
import {
  alphaNum,
  char,
  isSpace,
  newline,
  noneOf,
  satisfy,
  string,
} from '../char.js';
import {
  alt,
  attempt,
  eof,
  FAIL,
  lookAhead,
  many,
  many1,
  manyTill,
  notFollowedBy,
  option,
  skipMany1,
} from '../core.js';
import { inSource } from '../error.js';
import { htmlTag, isBlockTag } from '../html.js';
import { applyMacros } from '../latex/parsing.js';
import {
  blankline,
  charRef,
  many1Till,
  notAhead,
  skipSpaces,
  spaceChar,
  textOf,
} from '../parsing/general.js';
import { mathDisplay, mathInline, mathOffset } from '../parsing/math.js';
import {
  apostrophe,
  dash,
  doubleCloseQuote,
  doubleQuoteEnd,
  doubleQuoteStart,
  ellipses,
  singleQuoteEnd,
  singleQuoteStart,
} from '../parsing/smart.js';
import {
  enabled,
  updateLastStrPos,
  whenEnabled,
  withQuoteContext,
} from '../parsing/state.js';
import { NBSP, trim } from '../shared.js';
import { attributes, rawAttribute } from './attributes.js';
import { cite, exampleRef } from './citations.js';
import { codeBlockFenced } from './code.js';
import { escapedCharacter, unescaped } from './common.js';
import { notFollowedByDivCloser } from './divs.js';
import { mark, strikeout, strongOrEmph } from './emphasis.js';
import { autoLink, bracketedSpan, image, link } from './links.js';
import { listStart, listStartInItem } from './lists.js';
import { inlineNote, note } from './notes.js';
import {
  notFollowedByHtmlCloser,
  rawHtmlInline,
  spanHtml,
} from './raw-html.js';
import { rawLaTeXInlinePrime, rawTeXBlock } from './raw-tex.js';
import { subscript, superscript } from './scripts.js';

/** @typedef {import('../core.js').Context} Context */
/** @template T @typedef {import('../core.js').Parser<T>} Parser */
/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */
/** @typedef {import('../parsing/state.js').Attr} Attr */

/**
 * One kind of quotes: what opens and closes a span, the context its inlines
 * are read in, what builds it, and the opening quote as text.
 *
 * @typedef {object} Quotes
 * @property {Parser<unknown>} opens
 * @property {Parser<unknown>} closes
 * @property {'InSingleQuote' | 'InDoubleQuote'} context
 * @property {typeof B.singleQuoted} build
 * @property {string} alone
 */

/**
 * Zero or more inlines, each apart.
 *
 * @see Text.Pandoc.Readers.Markdown.inlines
 * @type {Parser<Inlines[]>}
 */
const manyInline = many((ctx) => inline(ctx));

/**
 * One or more inlines, each apart.
 *
 * @see Text.Pandoc.Readers.Markdown.inlines1
 * @type {Parser<Inlines[]>}
 */
const many1Inline = many1((ctx) => inline(ctx));

/**
 * Zero or more inlines, joined.
 *
 * @see Text.Pandoc.Readers.Markdown.inlines
 * @type {Parser<Inlines>}
 */
export const inlines = (ctx) => {
  const xs = manyInline(ctx);
  return xs === FAIL ? FAIL : B.concat(xs);
};

/**
 * One or more inlines, joined.
 *
 * @see Text.Pandoc.Readers.Markdown.inlines1
 * @type {Parser<Inlines>}
 */
export const inlines1 = (ctx) => {
  const xs = many1Inline(ctx);
  return xs === FAIL ? FAIL : B.concat(xs);
};

/**
 * No blank line after a line break.
 *
 * @see Text.Pandoc.Readers.Markdown.endline
 * @type {Parser<undefined>}
 */
const noBlankLine = notFollowedBy(blankline);

/**
 * No list start here, where the parse is in a list item.
 *
 * @see Text.Pandoc.Readers.Markdown.endline
 * @see Text.Pandoc.Readers.Markdown.code
 * @type {Parser<undefined>}
 */
const noListItemStart = notFollowedBy(listStartInItem);

/**
 * No list start here.
 *
 * @see Text.Pandoc.Readers.Markdown.endline
 * @type {Parser<undefined>}
 */
const noListStart = notFollowedBy(listStart);

/**
 * A code block fenced by backticks here, not read.
 *
 * @see Text.Pandoc.Readers.Markdown.endline
 * @type {Parser<Blocks>}
 */
const backtickFence = whenEnabled(
  'backtick_code_blocks',
  lookAhead((ctx) => (ctx.text[ctx.pos] === '`' ? codeBlockFenced(ctx) : FAIL)),
);

/**
 * A line break that is only a space: no blank line, and no block that may
 * interrupt a paragraph, after it.
 *
 * A list start interrupts in a list item, or anywhere with
 * `lists_without_preceding_blankline`; so do a backtick fence, an open HTML
 * block's closing tag and an open div's closing fence. Not ported yet: a block
 * quote or ATX heading, which interrupts with `blank_before_blockquote` or
 * `blank_before_header` off, both on by default.
 *
 * @see Text.Pandoc.Readers.Markdown.endline
 * @type {Parser<Inlines>}
 */
export const endline = attempt((ctx) => {
  const start = ctx.pos;
  if (newline(ctx) === FAIL || noBlankLine(ctx) === FAIL) return FAIL;
  if (!ctx.state.allowLineBreaks || noListItemStart(ctx) === FAIL) return FAIL;
  if (enabled(ctx, 'lists_without_preceding_blankline')) {
    if (noListStart(ctx) === FAIL) return FAIL;
  }
  if (backtickFence(ctx) !== FAIL) return FAIL;
  if (notFollowedByHtmlCloser(ctx) === FAIL) return FAIL;
  if (notFollowedByDivCloser(ctx) === FAIL) return FAIL;
  if (eof(ctx) !== FAIL) return [];
  if (enabled(ctx, 'hard_line_breaks')) return B.linebreak(start, ctx.pos);
  if (enabled(ctx, 'ignore_line_breaks')) return [];
  skipSpaces(ctx);
  return B.softbreak(start, ctx.pos);
});

/**
 * A line break that is only a space, null where there is none.
 *
 * @see Text.Pandoc.Readers.Markdown.whitespace
 * @type {Parser<Inlines | null>}
 */
const maybeEndline = option(null, endline);

/**
 * Spaces: a line break where two or more end a line, else a space.
 *
 * @see Text.Pandoc.Readers.Markdown.whitespace
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function whitespace(ctx) {
  const start = ctx.pos;
  if (spaceChar(ctx) === FAIL) return FAIL;
  if (spaceChar(ctx) === FAIL) return B.space(start, ctx.pos);
  skipSpaces(ctx);
  const broken = maybeEndline(ctx);
  if (broken === FAIL) return FAIL;
  return (broken === null ? B.space : B.linebreak)(start, ctx.pos);
}

/**
 * A dot, one or the first of several.
 *
 * @see Text.Pandoc.Readers.Markdown.strPiece
 * @type {Parser<string>}
 */
const dot = char('.');

/**
 * No second dot: two or more are no part of a word.
 *
 * @see Text.Pandoc.Readers.Markdown.strPiece
 * @type {Parser<undefined>}
 */
const noDot = notFollowedBy(dot);

/**
 * A dot with none after it.
 *
 * @see Text.Pandoc.Readers.Markdown.strPiece
 * @type {Parser<undefined>}
 */
const loneDot = attempt((ctx) => (dot(ctx) === FAIL ? FAIL : noDot(ctx)));

/**
 * A word's letters, digits and lone dots, read and dropped.
 *
 * @see Text.Pandoc.Readers.Markdown.str
 * @see Text.Pandoc.Readers.Markdown.strPiece
 * @type {Parser<undefined>}
 */
const strParts = skipMany1(alt(skipMany1(alphaNum), loneDot));

/**
 * No citation and no note here: the space before one stays a space.
 *
 * @see Text.Pandoc.Readers.Markdown.str
 * @type {Parser<undefined>}
 */
const noNoteAhead = notFollowedBy(alt(cite, note));

/**
 * The space after an abbreviation; null where there is none, or a citation or
 * note follows it.
 *
 * @see Text.Pandoc.Readers.Markdown.str
 * @type {Parser<Inlines | null>}
 */
const maybeSpaceAfter = option(
  null,
  attempt((ctx) => {
    const space = whitespace(ctx);
    return space === FAIL || noNoteAhead(ctx) === FAIL ? FAIL : space;
  }),
);

/**
 * A word: letters and digits, and dots one at a time. With `smart`, a space
 * after an abbreviation becomes a non-breaking space.
 *
 * @see Text.Pandoc.Readers.Markdown.str
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function str(ctx) {
  const start = ctx.pos;
  if (strParts(ctx) === FAIL) return FAIL;
  const end = ctx.pos;
  const result = ctx.text.slice(start, end);
  updateLastStrPos(ctx);
  const word = B.str(result, start, end);
  if (!enabled(ctx, 'smart') || !ctx.state.options.abbreviations.has(result)) {
    return word;
  }
  const after = maybeSpaceAfter(ctx);
  if (after === FAIL) return FAIL;
  if (after === null) return word;
  const space = after.length === 1 && after[0].t === 'Space';
  return B.join(word, space ? B.str(NBSP, end, ctx.pos) : after);
}

/**
 * No raw TeX block here.
 *
 * @see Text.Pandoc.Readers.Markdown.symbol
 * @type {Parser<undefined>}
 */
const noRawTeXBlock = notAhead((ctx) => rawTeXBlock(ctx));

/**
 * A character a symbol may be: no space, line break or `<`, and a backslash
 * only where no raw TeX block opens.
 *
 * @see Text.Pandoc.Readers.Markdown.symbol
 * @type {Parser<string>}
 */
const symbolChar = alt(
  noneOf('<\\\n\t '),
  attempt((ctx) =>
    ctx.text[ctx.pos] !== '\\' || noRawTeXBlock(ctx) === FAIL
      ? FAIL
      : char('\\')(ctx),
  ),
);

/**
 * Any other character, as a word of its own.
 *
 * @see Text.Pandoc.Readers.Markdown.symbol
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function symbol(ctx) {
  const start = ctx.pos;
  const c = symbolChar(ctx);
  return c === FAIL ? FAIL : B.str(c, start, ctx.pos);
}

/**
 * A span between quotes of one kind; where it never closes, the opening quote
 * alone.
 *
 * @see Text.Pandoc.Readers.Markdown.singleQuoted
 * @see Text.Pandoc.Readers.Markdown.doubleQuoted
 * @param {Quotes} quotes
 * @returns {Parser<Inlines>}
 */
const quotedSpan = ({ opens, closes, context, build, alone }) => {
  const inlinesTill = many1Till(inline, closes);
  const body = attempt(
    withQuoteContext(context, (ctx) => {
      const xs = inlinesTill(ctx);
      return xs === FAIL ? FAIL : B.trimInlines(B.concat(xs));
    }),
  );
  return (ctx) => {
    const start = ctx.pos;
    if (opens(ctx) === FAIL) return FAIL;
    const ils = body(ctx);
    return ils === FAIL
      ? B.str(alone, start, ctx.pos)
      : build(ils, start, ctx.pos);
  };
};

/**
 * Inlines in single quotes; a quote never closed, alone: an apostrophe.
 *
 * @see Text.Pandoc.Readers.Markdown.singleQuoted
 * @type {Parser<Inlines>}
 */
export const singleQuoted = quotedSpan({
  opens: singleQuoteStart,
  closes: singleQuoteEnd,
  context: 'InSingleQuote',
  build: B.singleQuoted,
  alone: '’',
});

/**
 * Inlines in double quotes; a quote never closed, alone, as it opens each
 * paragraph of a dialogue.
 *
 * @see Text.Pandoc.Readers.Markdown.doubleQuoted
 * @type {Parser<Inlines>}
 */
export const doubleQuoted = quotedSpan({
  opens: doubleQuoteStart,
  closes: doubleQuoteEnd,
  context: 'InDoubleQuote',
  build: B.doubleQuoted,
  alone: '“',
});

/**
 * A `<`, whatever follows it.
 *
 * @see Text.Pandoc.Readers.Markdown.ltSign
 * @type {Parser<string>}
 */
const lessThan = char('<');

/**
 * No block tag here, read or not.
 *
 * @see Text.Pandoc.Readers.Markdown.ltSign
 * @type {Parser<undefined>}
 */
const noBlockTag = (ctx) => {
  const { pos, state } = ctx;
  const found = htmlTag(ctx, isBlockTag);
  [ctx.pos, ctx.state] = [pos, state];
  return found === FAIL ? undefined : FAIL;
};

/**
 * A `<` that opens nothing, as a word of its own: with `raw_html`, not
 * where a block tag or the open HTML block's closing tag opens.
 *
 * @see Text.Pandoc.Readers.Markdown.ltSign
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function ltSign(ctx) {
  if (enabled(ctx, 'raw_html')) {
    if (notFollowedByHtmlCloser(ctx) === FAIL || noBlockTag(ctx) === FAIL) {
      return FAIL;
    }
  }
  const start = ctx.pos;
  return lessThan(ctx) === FAIL ? FAIL : B.str('<', start, ctx.pos);
}

/**
 * Smart punctuation, where `smart` is on.
 *
 * @see Text.Pandoc.Readers.Markdown.smart
 * @type {Parser<Inlines>}
 */
export const smart = whenEnabled(
  'smart',
  alt(doubleQuoted, singleQuoted, doubleCloseQuote, apostrophe, dash, ellipses),
);

/**
 * `t`'s text, math read from `start`, with the document's macros applied: a
 * macro loop is placed where the document has it.
 *
 * @see Text.Pandoc.Readers.Markdown.math
 * @param {Context} ctx
 * @param {string} t
 * @param {number} start
 * @returns {string}
 */
function withMacros(ctx, t, start) {
  const at = mathOffset(ctx.text, t, start);
  return inSource(
    (offset) => at + offset,
    () => applyMacros(ctx, t),
  );
}

/**
 * Display math, macros in it applied.
 *
 * @see Text.Pandoc.Readers.Markdown.math
 * @type {Parser<Inlines>}
 */
const displayMath = (ctx) => {
  const start = ctx.pos;
  const t = mathDisplay(ctx);
  if (t === FAIL) return FAIL;
  return B.displayMath(withMacros(ctx, t, start), start, ctx.pos);
};

/**
 * Inline math, macros in it applied.
 *
 * @see Text.Pandoc.Readers.Markdown.math
 * @type {Parser<Inlines>}
 */
const inlineMath = (ctx) => {
  const start = ctx.pos;
  const t = mathInline(ctx);
  if (t === FAIL) return FAIL;
  return B.math(withMacros(ctx, t, start), start, ctx.pos);
};

/**
 * No space or punctuation here: a word goes on.
 *
 * @see Text.Pandoc.Readers.Markdown.math
 * @type {Parser<undefined>}
 */
const noSpaceOrPunctuation = notFollowedBy(
  satisfy((c) => isSpace(c) || /^\p{P}$/u.test(c)),
);

/**
 * With `smart`, the apostrophe between inline math and the rest of a word; none
 * elsewhere.
 *
 * @see Text.Pandoc.Readers.Markdown.math
 * @type {Parser<Inlines>}
 */
const apostropheAfter = option(
  [],
  attempt(
    whenEnabled('smart', (ctx) => {
      const a = apostrophe(ctx);
      return a === FAIL || noSpaceOrPunctuation(ctx) === FAIL ? FAIL : a;
    }),
  ),
);

/**
 * TeX math, display or inline; with `smart`, an apostrophe right after
 * inline math, a word's.
 *
 * @see Text.Pandoc.Readers.Markdown.math
 * @type {Parser<Inlines>}
 */
export const math = alt(displayMath, (ctx) => {
  const m = inlineMath(ctx);
  if (m === FAIL) return FAIL;
  const a = apostropheAfter(ctx);
  return a === FAIL ? FAIL : B.concat([m, a]);
});

/**
 * One backtick.
 *
 * @see Text.Pandoc.Readers.Markdown.code
 * @type {Parser<string>}
 */
const backtick = char('`');

/**
 * A run of backticks, which opens a code span or is text in one.
 *
 * @see Text.Pandoc.Readers.Markdown.code
 * @type {Parser<undefined>}
 */
const backticks = skipMany1(backtick);

/**
 * No blank line here, which ends a code span's paragraph.
 *
 * @see Text.Pandoc.Readers.Markdown.code
 * @type {Parser<undefined>}
 */
const noBlank = notAhead(blankline);

/**
 * A piece of a code span's text: up to a backtick or line break, a run of
 * backticks, or a line break as a space.
 *
 * @see Text.Pandoc.Readers.Markdown.code
 * @type {Parser<string>}
 */
const codeText = alt(
  textOf(skipMany1(noneOf('`\n'))),
  textOf(backticks),
  (ctx) =>
    newline(ctx) === FAIL ||
    noListItemStart(ctx) === FAIL ||
    noBlank(ctx) === FAIL
      ? FAIL
      : ' ',
);

/**
 * No backtick here: a longer run closes no code span.
 *
 * @see Text.Pandoc.Readers.Markdown.code
 * @type {Parser<undefined>}
 */
const noBacktick = notFollowedBy(backtick);

/**
 * The parsers `codeBody` made, by their number of backticks.
 *
 * @type {Map<number, Parser<string[]>>}
 */
const codeBodies = new Map();

/**
 * The body of a code span opened by `n` backticks, through the `n` that close
 * it: its pieces. One parser for each `n`.
 *
 * @see Text.Pandoc.Readers.Markdown.code
 * @param {number} n
 * @returns {Parser<string[]>}
 */
function codeBody(n) {
  let body = codeBodies.get(n);
  if (body === undefined) {
    const run = string('`'.repeat(n));
    const closes = attempt((ctx) => {
      skipSpaces(ctx);
      return run(ctx) === FAIL ? FAIL : noBacktick(ctx);
    });
    body = manyTill(codeText, closes);
    codeBodies.set(n, body);
  }
  return body;
}

/**
 * The format in the raw attribute after a code span, with `raw_attribute`.
 *
 * @see Text.Pandoc.Readers.Markdown.code
 * @type {Parser<string>}
 */
const rawAttr = whenEnabled('raw_attribute', attempt(rawAttribute));

/**
 * The attributes after a code span, with `inline_code_attributes`; empty ones
 * where there are none.
 *
 * @see Text.Pandoc.Readers.Markdown.code
 * @type {Parser<Attr>}
 */
const codeAttributes = option(
  nullAttr,
  whenEnabled('inline_code_attributes', attributes),
);

/**
 * A code span: the text between runs of the same number of backticks,
 * trimmed, a line break in it a space; with attributes after it, or as raw
 * inline content with a raw attribute.
 *
 * @see Text.Pandoc.Readers.Markdown.code
 * @type {Parser<Inlines>}
 */
export const code = attempt((ctx) => {
  const start = ctx.pos;
  if (backticks(ctx) === FAIL) return FAIL;
  const n = ctx.pos - start;
  skipSpaces(ctx);
  const parts = codeBody(n)(ctx);
  if (parts === FAIL) return FAIL;
  const result = trim(parts.join(''));
  const format = rawAttr(ctx);
  if (format !== FAIL) return B.rawInline(format, result, start, ctx.pos);
  const attr = codeAttributes(ctx);
  return attr === FAIL ? FAIL : B.codeWith(attr, result, start, ctx.pos);
});

/**
 * The backslash of an escaped line break.
 *
 * @see Text.Pandoc.Readers.Markdown.escapedNewline
 * @type {Parser<string>}
 */
const backslash = char('\\');

/**
 * A line break here, not read.
 *
 * @see Text.Pandoc.Readers.Markdown.escapedNewline
 * @type {Parser<string>}
 */
const newlineAhead = lookAhead(newline);

/**
 * A backslash ending a line: a line break, the newline left to read.
 *
 * @see Text.Pandoc.Readers.Markdown.escapedNewline
 * @type {Parser<Inlines>}
 */
export const escapedNewline = whenEnabled(
  'escaped_line_breaks',
  attempt((ctx) => {
    const start = ctx.pos;
    if (backslash(ctx) === FAIL || newlineAhead(ctx) === FAIL) return FAIL;
    return B.linebreak(start, ctx.pos);
  }),
);

/**
 * An escaped character, as itself; an escaped space, a non-breaking one.
 *
 * @see Text.Pandoc.Readers.Markdown.escapedChar
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function escapedChar(ctx) {
  const start = ctx.pos;
  const c = escapedCharacter(ctx);
  if (c === FAIL) return FAIL;
  return B.str(unescaped(c), start, ctx.pos);
}

// `inline`'s dispatch: a parser by the character it starts with, then a
// word, then a symbol. Pandoc's choices not ported yet stay as comments.
// The parsers of `emphasis.js` and `scripts.js` are read when called: each
// imports this module, so whichever loads first, they may not exist yet here.

/**
 * A word, else a symbol: what `inline` tries last.
 *
 * @see Text.Pandoc.Readers.Markdown.inline
 * @type {Parser<Inlines>}
 */
const WORD_OR_SYMBOL = alt(/* bareURL, */ str, symbol);

/**
 * `p`, else a word, else a symbol.
 *
 * @see Text.Pandoc.Readers.Markdown.inline
 * @param {Parser<Inlines>} p
 * @returns {Parser<Inlines>}
 */
const then = (p) => alt(p, WORD_OR_SYMBOL);

/**
 * What reads an inline, by its first character.
 *
 * @see Text.Pandoc.Readers.Markdown.inline
 * @type {Map<string, Parser<Inlines>>}
 */
const BY_CHAR = new Map([
  [' ', then(whitespace)],
  ['\t', then(whitespace)],
  ['\n', then(endline)],
  ['`', then(code)],
  ['_', then((ctx) => strongOrEmph(ctx))],
  ['*', then((ctx) => strongOrEmph(ctx))],
  ['^', then(alt(inlineNote, (ctx) => superscript(ctx)))],
  // '[': wikilinks, off by default, not ported yet.
  ['[', then(alt(note, cite, bracketedSpan, link))],
  ['!', then(image)],
  ['$', then((ctx) => math(ctx))],
  [
    '~',
    then(
      alt(
        (ctx) => strikeout(ctx),
        (ctx) => subscript(ctx),
      ),
    ),
  ],
  ['=', then((ctx) => mark(ctx))],
  [
    '\\',
    then(
      alt(
        (ctx) => math(ctx),
        escapedNewline,
        escapedChar,
        (ctx) => rawLaTeXInlinePrime(ctx),
      ),
    ),
  ],
  ['@', then(alt(cite, exampleRef))],
  // ':': emoji, off by default, not ported yet.
  ['&', then(charRef)],
  ['<', then(alt(autoLink, spanHtml, rawHtmlInline, ltSign))],
  ['"', then(smart)],
  ["'", then(smart)],
  ['‘', then(smart)],
  ['\u0091', then(smart)],
  ['“', then(smart)],
  ['\u0093', then(smart)],
  ['-', then(alt(cite, smart))],
  ['.', then(smart)],
]);

/**
 * One inline, chosen by the character it starts with, else a word or a
 * symbol.
 *
 * @see Text.Pandoc.Readers.Markdown.inline
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function inline(ctx) {
  const c = ctx.text[ctx.pos];
  if (c === undefined) return FAIL;
  return (BY_CHAR.get(c) ?? WORD_OR_SYMBOL)(ctx);
}
