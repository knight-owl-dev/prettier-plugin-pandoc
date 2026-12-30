// Pandoc's LaTeX reader: TeX to Pandoc's AST, each block and inline with
// the span of the source it was read from.
//
// Ported from Pandoc's `Text.Pandoc.Readers.LaTeX`. What it reads
// outside the text it reads through its host's hooks: `common-state.js`.

import * as B from '../ast/builder.js';
import { doc } from '../ast/document.js';
import { DefaultDelim, DefaultStyle, Node, nullAttr } from '../ast/nodes.js';
import { mapSpans } from '../ast/spans.js';
import { walk, walkInlines } from '../ast/walk.js';
import { string } from '../char.js';
import { codePoint } from '../code-points.js';
import { renderLang } from '../collate/lang.js';
import { commonState } from '../common-state.js';
import {
  alt,
  attempt,
  count,
  FAIL,
  lookAhead,
  many,
  many1,
  manyTill,
  notFollowedBy,
  option,
  optional,
  parse,
  sepBy,
  skipMany,
} from '../core.js';
import { isAlphaNum, isAlpha as isLetter } from '../data-char.js';
import { languagesByExtension } from '../highlighting.js';
import { numUnit, showFl } from '../image-size.js';
import { readerInput } from '../input.js';
import { message, report } from '../logging.js';
import { readerOptions } from '../options.js';
import { anyOrderedListMarker } from '../parsing/lists.js';
import { defaultParserState } from '../parsing/state.js';
import {
  blocksToInlines,
  extractSpaces,
  formatCode,
  NBSP,
  safeReadInt,
  splitTextBy,
  stringify,
  strip,
  toLower,
  trim,
} from '../shared.js';
import { citationCommands, cites } from './citation.js';
import {
  accentCommands,
  acronymCommands,
  biblatexInlineCommands,
  charCommands,
  listingsLanguage,
  miscCommands,
  nameCommands,
  rawInlineOr,
  refCommands,
  verbCommands,
} from './inline.js';
import {
  babelLangToBCP47,
  enquoteCommands,
  inlineLanguageCommands,
  setDefaultLanguage,
} from './lang.js';
import { macroDef } from './macro.js';
import {
  dollarsMath,
  INLINE_ENVIRONMENTS,
  inlineEnvironment,
  mathDisplay,
  mathInline,
  newtheorem,
  proof,
  theoremEnvironment,
  theoremstyle,
  withMathMode,
} from './math.js';
import {
  addMeta,
  anyControlSeq,
  anyTok,
  begin_,
  bgroup,
  blankline,
  braced,
  bracedUrl,
  bracketed,
  bracketedToks,
  controlSeq,
  defaultLaTeXState,
  egroup,
  end_,
  endline,
  env,
  getInputTokens,
  getNextNumber,
  getRawCommand,
  grouped,
  incrementDottedNum,
  isNewlineTok,
  isWordTok,
  keyvals,
  label,
  lpContext,
  newlineTok,
  overlaySpecification,
  parseFromToks,
  peekTok,
  popGroupMacros,
  prepend,
  primEscape,
  rawLaTeXParser,
  rawopt,
  registerHeader,
  renderDottedNum,
  resetCaption,
  ruleSpecs,
  satisfyTok,
  setCaption,
  setInput,
  skipopts,
  sp,
  spaces,
  spaces1,
  streamOf,
  symbol,
  symbolIn,
  tail,
  tokenize,
  tokWith,
  untokenize,
  updateLaTeXState,
  verbEnv,
  withRaw,
  withVerbatimMode,
} from './parsing.js';
import { siunitxCommands } from './siunitx.js';
import { tableEnvironments } from './table.js';

/** @typedef {import('./parsing.js').LPContext} Context */
/** @template T @typedef {import('./parsing.js').Parser<T>} Parser */
/** @template T @typedef {import('../core.js').Parser<T>} TextParser */
/** @typedef {import('../tex.js').Tok} Tok */
/** @typedef {import('./parsing.js').TokList} TokList */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */
/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../collate/lang.js').Lang} Lang */
/** @typedef {import('../parsing/state.js').Attr} Attr */
/** @typedef {import('../ast/nodes.js').Caption} Caption */
/** @typedef {import('../parsing/lists.js').ListAttributes} ListAttributes */
/** @typedef {[string, string][]} KeyVals */

/**
 * An inline command: reads what follows the command, which starts at `start`.
 *
 * @typedef {(ctx: Context, start: number) => Inlines | typeof FAIL} Command
 */

/**
 * As `Command`, for blocks.
 *
 * @typedef {(ctx: Context, start: number) => Blocks | typeof FAIL} BlockCommand
 */

/**
 * What makes inlines into others, a node of them from `start` to `end`.
 *
 * @typedef {(ils: Inlines, start: number, end: number) => Inlines} InlineMaker
 */

/**
 * Whether the reader's extension `ext` is on.
 *
 * @see Text.Pandoc.Extensions.extensionEnabled
 * @param {Context} ctx
 * @param {string} ext
 * @returns {boolean}
 */
const enabled = (ctx, ext) => ctx.state.s.options.extensions.has(ext);

/**
 * Read `source` as Pandoc's LaTeX reader does.
 *
 * Differs from Pandoc on purpose: the newline its command line adds to every
 * file is left out, as its `readLaTeX` leaves it out of a text
 * (prettier-plugin-pandoc#355), and there is no `log`
 * (prettier-plugin-pandoc#230).
 *
 * @see Text.Pandoc.Readers.LaTeX.readLaTeX
 * @param {string} source
 * @param {{tabStop?: number, extensions?: string[], lang?: string, defaultImageExtension?: string, host?: Partial<import('../common-state.js').Host>}} [options]
 *   `lang` is the BCP 47 tag of the language terms are translated to, as
 *   `-M lang=…` gives it; `host` the IO allowed, by default none.
 * @returns {ReturnType<typeof doc>}
 */
export function readLaTeX(source, options) {
  const opts = readerOptions({ ...options, format: 'latex' });
  const { text, toSource } = readerInput(source, opts.tabStop, 1);
  const input = streamOf(tokenize(text));
  const common = commonState({ lang: options?.lang, host: options?.host });
  const ctx = lpContext(input, defaultLaTeXState(opts), text.length, common);
  const pandoc = parseLaTeX(ctx);
  return { ...pandoc, blocks: mapSpans(pandoc.blocks, toSource, toSource) };
}

/**
 * The document's blocks to the end of input; references and footnote
 * marks resolved, headers raised where `\part` or `\chapter` went below
 * level 1.
 *
 * @see Text.Pandoc.Readers.LaTeX.parseLaTeX
 * @param {Context} ctx
 * @returns {ReturnType<typeof doc>}
 */
function parseLaTeX(ctx) {
  const bs = blocks(ctx);
  // Parsec's `eof` on Pandoc's token stream: no macro expanded first.
  if (bs === FAIL || ctx.state.input !== null) {
    throw new Error(
      `the LaTeX reader failed at offset ${ctx.state.at} (line ${ctx.state.line}, column ${ctx.state.column})`,
    );
  }
  const { meta, labels, footnoteTexts } = ctx.state.s;
  let levels = Number.POSITIVE_INFINITY;
  walk(
    {
      block: (x) => {
        if (x.t === 'Header') levels = Math.min(levels, x.c[0]);
        return x;
      },
    },
    bs,
  );
  const bottomLevel = levels === Number.POSITIVE_INFINITY ? 1 : levels;
  let out = walk({ inline: (x) => resolveRefs(labels, x) }, bs);
  out = walk({ inline: (x) => resolveFootnoteMarks(footnoteTexts, x) }, out);
  if (bottomLevel < 1) {
    const m = 1 - bottomLevel;
    out = walk(
      {
        block: (x) =>
          x.t === 'Header'
            ? new Node('Header', [x.c[0] + m, x.c[1], x.c[2]], x.start, x.end)
            : x,
      },
      out,
    );
  }
  return doc(out, meta);
}

/**
 * The value of the first pair keyed `key`.
 *
 * @see none: the Prelude's `lookup`
 * @param {KeyVals} kvs
 * @param {string} key
 * @returns {string | undefined}
 */
const lookupKv = (kvs, key) => kvs.find(([k]) => k === key)?.[1];

/**
 * A `\ref` link's text, the number of the label it refers to; its spans
 * empty where the link starts.
 *
 * @see Text.Pandoc.Readers.LaTeX.resolveRefs
 * @param {Map<string, Inlines>} labels
 * @param {Node} x
 * @returns {Node}
 */
function resolveRefs(labels, x) {
  if (x.t !== 'Link') return x;
  const [[ident, classes, kvs]] = x.c;
  const type = lookupKv(kvs, 'reference-type');
  const lab = lookupKv(kvs, 'reference');
  if (type === undefined || type.split('+')[0] !== 'ref' || lab === undefined) {
    return x;
  }
  const txt = labels.get(lab);
  if (txt === undefined) return x;
  const at = () => x.start;
  return new Node(
    'Link',
    [[ident, classes, kvs], mapSpans(txt, at, at), [`#${lab}`, '']],
    x.start,
    x.end,
  );
}

/**
 * A footnote mark's span, the note its text gave its key, the marks in it
 * resolved too; an empty string without one. Each text serves one mark on
 * a path, so the marks in it end.
 *
 * @see Text.Pandoc.Readers.LaTeX.resolveFootnoteMarks
 * @param {Map<string, Blocks>} fnTexts
 * @param {Node} x
 * @returns {Node}
 */
function resolveFootnoteMarks(fnTexts, x) {
  if (x.t !== 'Span') return x;
  const [[, classes, kvs]] = x.c;
  const key = lookupKv(kvs, 'note-key');
  if (!classes.includes('footnote-mark') || key === undefined) return x;
  const contents = fnTexts.get(key);
  if (contents === undefined) return new Node('Str', '', x.start, x.end);
  const rest = new Map(fnTexts);
  rest.delete(key);
  const inner = walk(
    { inline: (y) => resolveFootnoteMarks(rest, y) },
    contents,
  );
  return new Node('Note', inner, x.start, x.end);
}

// ---------------------------------------------------------------------
// Raw TeX in other formats

/**
 * Whether a backslash and a letter are next in another format's text.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawLaTeXBlock
 * @see Text.Pandoc.Readers.LaTeX.rawLaTeXInline
 * @see Text.Pandoc.Readers.LaTeX.inlineCommand
 * @param {import('../core.js').Context} ctx
 * @returns {boolean}
 */
const commandAhead = (ctx) => {
  const c = ctx.text[ctx.pos];
  const next = ctx.text.codePointAt(ctx.pos + 1);
  return (
    c === '\\' && next !== undefined && isLetter(String.fromCodePoint(next))
  );
};

/**
 * `\makeatletter` to `\makeatother`: macro definitions, environments and
 * block commands in it.
 *
 * @see Text.Pandoc.Readers.LaTeX.makeAtLetterSection
 * @type {Parser<undefined>}
 */
const makeAtLetterSection = attempt((ctx) => {
  if (controlSeq('makeatletter')(ctx) === FAIL) return FAIL;
  const part = alt(
    (/** @type {Context} */ c) =>
      anyTokOf(c, 'Spaces') === FAIL ? FAIL : undefined,
    (/** @type {Context} */ c) =>
      anyTokOf(c, 'Newline') === FAIL ? FAIL : undefined,
    macroDef(() => []),
    (/** @type {Context} */ c) => (environment(c) === FAIL ? FAIL : undefined),
    (/** @type {Context} */ c) => (blockCommand(c) === FAIL ? FAIL : undefined),
  );
  return manyTill(part, controlSeq('makeatother'))(ctx) === FAIL
    ? FAIL
    : undefined;
});

/**
 * A token of `type`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.whitespace
 * @see Text.Pandoc.Readers.LaTeX.Parsing.newlineTok
 * @param {Context} ctx
 * @param {import('../tex.js').TokType} type
 * @returns {Tok | typeof FAIL}
 */
const anyTokOf = (ctx, type) => satisfyTok((t) => t.type === type)(ctx);

/**
 * `\begin{name}` or `\end{name}` alone, raw: macros sometimes expand to one
 * (Pandoc's #4667), which no block command takes. Not an inline environment's.
 *
 * @see Text.Pandoc.Readers.LaTeX.beginOrEndCommand
 * @type {Parser<Blocks>}
 */
const beginOrEndCommand = attempt((ctx) => {
  const start = ctx.state.at;
  const cs = anyControlSeq(ctx);
  if (cs === FAIL || (cs.name !== 'begin' && cs.name !== 'end')) return FAIL;
  const r = withRaw(braced)(ctx);
  if (r === FAIL) return FAIL;
  const [envname, rawargs] = r;
  if (INLINE_ENVIRONMENTS.has(untokenize(envname))) return FAIL;
  return B.rawBlock(
    'latex',
    cs.text + untokenize(rawargs),
    start,
    ctx.state.at,
  );
});

/**
 * What a raw block may be that no block or inline is: a `\makeatletter`
 * section, a macro definition, or a command that reads a file.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawLaTeXBlock
 * @type {Parser<Blocks | undefined>}
 */
const declarative = alt(
  makeAtLetterSection,
  macroDef(() => []),
  (ctx) => {
    const names = ['include', 'input', 'subfile', 'usepackage'];
    if (alt(...names.map(controlSeq))(ctx) === FAIL) return FAIL;
    if (skipMany(opt)(ctx) === FAIL) return FAIL;
    return braced(ctx) === FAIL ? FAIL : [];
  },
);

/**
 * Blocks, a stray `\begin` or `\end` among them, each one's own list.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawLaTeXBlock
 * @type {Parser<Blocks[]>}
 */
const blockOrBeginEnd = many(alt((ctx) => block(ctx), beginOrEndCommand));

/**
 * `blockOrBeginEnd`'s blocks, joined.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawLaTeXBlock
 * @type {Parser<Blocks>}
 */
const blocksOrBeginEnd = (ctx) => {
  const bs = blockOrBeginEnd(ctx);
  return bs === FAIL ? FAIL : bs.flat();
};

/**
 * Raw TeX blocks in another format's parse: macro definitions and the like,
 * else an environment or a block command; the text they take.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawLaTeXBlock
 * @type {TextParser<string>}
 */
export function rawLaTeXBlock(ctx) {
  if (!commandAhead(ctx)) return FAIL;
  const toks = getInputTokens(ctx);
  const r = alt(
    rawLaTeXParser(toks, declarative, (c) => blocks(c)),
    rawLaTeXParser(
      toks,
      (c) => (alt(environment, blockCommand)(c) === FAIL ? FAIL : undefined),
      blocksOrBeginEnd,
    ),
  )(ctx);
  return r === FAIL ? FAIL : r[1];
}

/**
 * `\input`, to the end of its file name.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawLaTeXInline
 * @type {Parser<Tok[]>}
 */
const inputCommand = (ctx) => {
  if (controlSeq('input')(ctx) === FAIL) return FAIL;
  return skipMany(rawopt)(ctx) === FAIL ? FAIL : braced(ctx);
};

/**
 * Each `{}` next in another format's text.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawLaTeXInline
 * @type {TextParser<string[]>}
 */
const finalBraces = many(
  attempt((ctx) => (string('{}')(ctx) === FAIL ? FAIL : '{}')),
);

/**
 * Raw TeX inline in another format's parse: the text an inline takes, and empty
 * braces after it (Pandoc's #5439).
 *
 * @see Text.Pandoc.Readers.LaTeX.rawLaTeXInline
 * @type {TextParser<string>}
 */
export function rawLaTeXInline(ctx) {
  if (!commandAhead(ctx)) return FAIL;
  const toks = getInputTokens(ctx);
  const r = alt(
    rawLaTeXParser(toks, inputCommand, (c) => inlines(c)),
    rawLaTeXParser(
      toks,
      (c) => (inline(c) === FAIL ? FAIL : undefined),
      (c) => inlines(c),
    ),
  )(ctx);
  if (r === FAIL) return FAIL;
  const braces = finalBraces(ctx);
  return braces === FAIL ? FAIL : r[1] + braces.join('');
}

/**
 * An inline LaTeX command in another format's parse: its inlines.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommand
 * @type {TextParser<Inlines>}
 */
export function inlineCommand(ctx) {
  if (!commandAhead(ctx)) return FAIL;
  const toks = getInputTokens(ctx);
  const parser = (c) =>
    alt(inlineEnvironment, inlineCommandPrime)(c) === FAIL ? FAIL : undefined;
  const r = rawLaTeXParser(toks, parser, (c) => inlines(c))(ctx);
  return r === FAIL ? FAIL : r[0];
}

// ---------------------------------------------------------------------
// Inlines

/**
 * A group's inlines, as a span: it may matter that `{C}` was braced.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineGroup
 * @type {Parser<Inlines>}
 */
function inlineGroup(ctx) {
  const start = ctx.state.at;
  const ils = groupedInlines(ctx);
  if (ils === FAIL) return FAIL;
  return ils.length === 0 ? [] : B.spanWith(nullAttr, ils, start, ctx.state.at);
}

/**
 * A group's inlines, joined.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineGroup
 * @see Text.Pandoc.Readers.LaTeX.section
 * @see Text.Pandoc.Readers.LaTeX.coloredBlock
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @type {Parser<Inlines>}
 */
const groupedInlines = grouped((ctx) => inline(ctx), B.concat);

/**
 * Any token but a newline.
 *
 * @see Text.Pandoc.Readers.LaTeX.doLHSverb
 * @type {Parser<Tok>}
 */
const notNewline = satisfyTok((t) => !isNewlineTok(t));

/**
 * The tokens to a `|` on the same line.
 *
 * @see Text.Pandoc.Readers.LaTeX.doLHSverb
 * @type {Parser<Tok[]>}
 */
const lhsVerb = manyTill(notNewline, symbol('|'));

/**
 * Literate Haskell's `|code|`, its opening `|` read.
 *
 * @see Text.Pandoc.Readers.LaTeX.doLHSverb
 * @param {Context} ctx
 * @param {number} start Where the opening `|` starts.
 * @returns {Inlines | typeof FAIL}
 */
function doLHSverb(ctx, start) {
  const toks = lhsVerb(ctx);
  if (toks === FAIL) return FAIL;
  return B.codeWith(
    ['', ['haskell'], []],
    untokenize(toks),
    start,
    ctx.state.at,
  );
}

/**
 * `p`'s token, in a list.
 *
 * @see Text.Pandoc.Readers.LaTeX.doubleQuote
 * @see Text.Pandoc.Readers.LaTeX.singleQuote
 * @param {Parser<Tok>} p
 * @returns {Parser<Tok[]>}
 */
const tokens = (p) => (ctx) => {
  const t = p(ctx);
  return t === FAIL ? FAIL : [t];
};

/**
 * Each of `ps` in turn, their tokens; a failure consumes nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.doubleQuote
 * @param {...Parser<Tok>} ps
 * @returns {Parser<Tok[]>}
 */
const sequence = (...ps) =>
  attempt((ctx) => {
    const out = [];
    for (const p of ps) {
      const t = p(ctx);
      if (t === FAIL) return FAIL;
      out.push(t);
    }
    return out;
  });

/**
 * `p`, its value dropped.
 *
 * @see Text.Pandoc.Readers.LaTeX.doubleQuote
 * @param {Parser<unknown>} p
 * @returns {Parser<undefined>}
 */
const skip = (p) => (ctx) => (p(ctx) === FAIL ? FAIL : undefined);

/**
 * “Double quotes”: ``…'', “…”, or babel's "`…"'.
 *
 * @see Text.Pandoc.Readers.LaTeX.doubleQuote
 * @type {Parser<Inlines>}
 */
const doubleQuote = alt(
  quoted(
    B.doubleQuoted,
    attempt(count(2, symbol('`'))),
    skip(attempt(count(2, symbol("'")))),
  ),
  quoted(B.doubleQuoted, tokens(symbol('“')), skip(symbol('”'))),
  quoted(
    B.doubleQuoted,
    sequence(symbol('"'), symbol('`')),
    skip(sequence(symbol('"'), symbol("'"))),
  ),
);

/**
 * Whether a token is a word that a letter starts.
 *
 * @see Text.Pandoc.Readers.LaTeX.startsWithLetter
 * @param {Tok} t
 * @returns {boolean}
 */
const startsWithLetter = (t) =>
  t.type === 'Word' && t.text !== '' && isLetter([...t.text][0]);

/**
 * Fail before a letter: the `'` before it is an apostrophe.
 *
 * @see Text.Pandoc.Readers.LaTeX.singleQuote
 * @type {Parser<undefined>}
 */
const notLetter = notFollowedBy(satisfyTok(startsWithLetter));

/**
 * A single quote's closing `c`, before no letter.
 *
 * @see Text.Pandoc.Readers.LaTeX.singleQuote
 * @param {string} c
 * @returns {Parser<undefined>}
 */
const closingQuote = (c) =>
  attempt((ctx) => (symbol(c)(ctx) === FAIL ? FAIL : notLetter(ctx)));

/**
 * ‘Single quotes’: `…' or ‘…’, the closing one before no letter.
 *
 * @see Text.Pandoc.Readers.LaTeX.singleQuote
 * @type {Parser<Inlines>}
 */
const singleQuote = alt(
  quoted(B.singleQuoted, tokens(symbol('`')), closingQuote("'")),
  quoted(B.singleQuoted, tokens(symbol('‘')), closingQuote('’')),
);

/**
 * Inlines `f` quotes, from `starter` to `ender` where `smart` is on; without an
 * `ender`, or with `smart` off, the opening quote as text.
 *
 * @see [Text.Pandoc.Readers.LaTeX.quoted']
 * @param {InlineMaker} f
 * @param {Parser<Tok[]>} starter
 * @param {Parser<unknown>} ender
 * @returns {Parser<Inlines>}
 */
function quoted(f, starter, ender) {
  const notEnder = notFollowedBy(ender);
  const contents = many((/** @type {Context} */ ctx) =>
    notEnder(ctx) === FAIL ? FAIL : inline(ctx),
  );
  return (ctx) => {
    const start = ctx.state.at;
    const toks = starter(ctx);
    if (toks === FAIL) return FAIL;
    const startchs = untokenize(toks);
    const starterEnd = ctx.state.at;
    if (!enabled(ctx, 'smart')) return lit(startchs, start, starterEnd);
    const ils = contents(ctx);
    if (ils === FAIL) return FAIL;
    const inner = B.concat(ils);
    const at = ctx.pos;
    if (ender(ctx) !== FAIL) return f(inner, start, ctx.state.at);
    if (ctx.pos !== at) return FAIL;
    const open = startchs === '``' ? '“' : startchs === '`' ? '‘' : startchs;
    return B.join(lit(open, start, starterEnd), inner);
  };
}

/**
 * Text as it is, one string.
 *
 * @see Text.Pandoc.Readers.LaTeX.lit
 * @param {string} t
 * @param {number} start
 * @param {number} end
 * @returns {Inlines}
 */
const lit = (t, start, end) => B.str(t, start, end);

/**
 * The next token, whatever it is, read as the inlines `f` makes of it.
 *
 * @see Text.Pandoc.Readers.LaTeX.inline
 * @param {(t: Tok) => Inlines} f
 * @returns {Parser<Inlines>}
 */
const eatOne = (f) => (ctx) => {
  const t = anyTok(ctx);
  return t === FAIL ? FAIL : f(t);
};

/**
 * The next token as text.
 *
 * @see Text.Pandoc.Readers.LaTeX.symbolAsString
 * @type {Parser<Inlines>}
 */
const symbolAsString = eatOne((t) => B.str(t.text, t.start, t.end));

/**
 * The next token as text, logged as a special character not escaped.
 *
 * @see Text.Pandoc.Readers.LaTeX.unescapedSymbolAsString
 * @type {Parser<Inlines>}
 */
const unescapedSymbolAsString = (ctx) => {
  const t = anyTok(ctx);
  if (t === FAIL) return FAIL;
  report(
    ctx,
    message('ParsingUnescaped', t.start, t.end, { contents: t.text }),
  );
  return B.str(t.text, t.start, t.end);
};

/**
 * Log `contents` skipped, from `start` to where the parse is.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.ignore
 * @see Text.Pandoc.Readers.LaTeX.rawEnv
 * @see Text.Pandoc.Readers.LaTeX.rawVerbEnv
 * @see [Text.Pandoc.Readers.LaTeX.orderedList']
 * @param {Context} ctx
 * @param {string} contents
 * @param {number} start
 * @param {number} [pos] Pandoc's position, by default where the parse is.
 */
function skipped(ctx, contents, start, pos = ctx.state.at) {
  const fields = { contents, pos };
  report(ctx, message('SkippedContent', start, ctx.state.at, fields));
}

/**
 * Nothing, `raw` logged as skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.ignore
 * @param {Context} ctx
 * @param {string} raw
 * @param {number} start
 * @returns {[]}
 */
function ignore(ctx, raw, start) {
  skipped(ctx, raw, start);
  return [];
}

/**
 * A hyphen, two as an en dash, or three as an em dash.
 *
 * @see Text.Pandoc.Readers.LaTeX.inline
 * @type {Parser<Inlines>}
 */
const hyphens = (ctx) => {
  const start = ctx.state.at;
  anyTok(ctx);
  const str = (t) => B.str(t, start, ctx.state.at);
  if (symbol('-')(ctx) === FAIL) return str('-');
  if (symbol('-')(ctx) === FAIL) return str('–');
  return str('—');
};

/**
 * `'` as an apostrophe, `''` as a closing double quote.
 *
 * @see Text.Pandoc.Readers.LaTeX.inline
 * @type {Parser<Inlines>}
 */
const apostrophe = (ctx) => {
  const start = ctx.state.at;
  anyTok(ctx);
  const double = symbol("'")(ctx) !== FAIL;
  return B.str(double ? '”' : '’', start, ctx.state.at);
};

/**
 * A backtick that starts no quotation, as an opening quote.
 *
 * @see Text.Pandoc.Readers.LaTeX.inline
 * @type {Parser<Inlines>}
 */
const backtick = eatOne((t) => B.str('‘', t.start, t.end));

/**
 * A quotation, double or single, else `p`.
 *
 * @see Text.Pandoc.Readers.LaTeX.inline
 * @param {Parser<Inlines>} p
 * @returns {Parser<Inlines>}
 */
const quotesOr = (p) => alt(doubleQuote, singleQuote, p);

/**
 * What a control sequence starts among inlines.
 *
 * @see Text.Pandoc.Readers.LaTeX.inline
 * @type {Parser<Inlines>}
 */
const ctrlSeqInline = alt(
  macroDef((t, start, end) => B.rawInline('latex', t, start, end)),
  inlineGroup,
  (ctx) => inlineCommandPrime(ctx),
  inlineEnvironment,
);

/**
 * The character a TeX escape such as `^^41` stands for.
 *
 * @see Text.Pandoc.Readers.LaTeX.inline
 * @type {Parser<Inlines>}
 */
const escapedChar = (ctx) => {
  const start = ctx.state.at;
  const c = primEscape(ctx);
  return c === FAIL ? FAIL : B.str(c, start, ctx.state.at);
};

/**
 * Literate Haskell's `|code|`, where `literate_haskell` is on.
 *
 * @see Text.Pandoc.Readers.LaTeX.inline
 * @type {Parser<Inlines>}
 */
const lhsCode = (ctx) => {
  if (!enabled(ctx, 'literate_haskell')) return FAIL;
  const start = ctx.state.at;
  anyTok(ctx);
  return doLHSverb(ctx, start);
};

/**
 * An inline, by its first token.
 *
 * @see Text.Pandoc.Readers.LaTeX.inline
 * @type {Parser<Inlines>}
 */
export function inline(ctx) {
  const tk = peekTok(ctx);
  if (tk === FAIL) return FAIL;
  const { type, text: t } = tk;
  const { ligatures } = ctx.state.s;
  switch (type) {
    case 'Comment':
      anyTok(ctx);
      return [];
    case 'Spaces':
      anyTok(ctx);
      return B.space(tk.start, tk.end);
    case 'Newline': {
      const start = ctx.state.at;
      return endline(ctx) === FAIL ? FAIL : B.softbreak(start, ctx.state.at);
    }
    case 'Word':
      anyTok(ctx);
      return B.str(t, tk.start, tk.end);
    case 'Symbol':
      switch (t) {
        case '-':
          if (ligatures) return hyphens(ctx);
          break;
        case "'":
          return ligatures ? apostrophe(ctx) : symbolAsString(ctx);
        case '~':
          anyTok(ctx);
          return B.str(NBSP, tk.start, tk.end);
        case '`':
          return ligatures ? quotesOr(backtick)(ctx) : symbolAsString(ctx);
        case '"':
          if (ligatures) return quotesOr(symbolAsString)(ctx);
          break;
        case '“':
          return alt(doubleQuote, symbolAsString)(ctx);
        case '‘':
          return alt(singleQuote, symbolAsString)(ctx);
        case '$':
          return alt(dollarsMath, unescapedSymbolAsString)(ctx);
        case '|':
          return alt(lhsCode, symbolAsString)(ctx);
        case '{':
          return inlineGroup(ctx);
        case '#':
        case '&':
        case '_':
        case '^':
          return unescapedSymbolAsString(ctx);
        case '\\':
        case '}':
          return FAIL;
      }
      return symbolAsString(ctx);
    case 'CtrlSeq':
      return ctrlSeqInline(ctx);
    case 'Esc1':
    case 'Esc2':
      return escapedChar(ctx);
    default:
      return FAIL;
  }
}

/**
 * Each inline's own list: one may give none, or several.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlines
 * @type {Parser<Inlines[]>}
 */
const manyInlines = many(inline);

/**
 * Zero or more inlines, joined.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlines
 * @type {Parser<Inlines>}
 */
export function inlines(ctx) {
  const ils = manyInlines(ctx);
  return ils === FAIL ? FAIL : B.concat(ils);
}

/**
 * An option's tokens without its brackets, the spaces after it read.
 *
 * @see Text.Pandoc.Readers.LaTeX.opt
 * @type {Parser<Tok[]>}
 */
const optToks = attempt((ctx) => {
  const toks = bracketedToks(ctx);
  return toks === FAIL || sp(ctx) === FAIL ? FAIL : toks;
});

/**
 * An option in brackets, read as inlines: what it leaves unread is dropped,
 * what it changes of the state kept, as it is no TeX group.
 *
 * @see Text.Pandoc.Readers.LaTeX.opt
 * @type {Parser<Inlines>}
 */
export function opt(ctx) {
  const toks = optToks(ctx);
  return toks === FAIL ? FAIL : parseFromToks(inlines, toks)(ctx);
}

/**
 * One argument's inlines: a group, a command or a single character.
 *
 * @see Text.Pandoc.Readers.LaTeX.tok
 * @type {Parser<Inlines>}
 */
export const tok = tokWith(inline);

// ---------------------------------------------------------------------
// Commands

/**
 * A URL with the escapes of `#$%&~_^\{}` dropped; any other backslash
 * kept.
 *
 * @see Text.Pandoc.Readers.LaTeX.unescapeURL
 * @param {string} t
 * @returns {string}
 */
function unescapeURL(t) {
  let out = '';
  let i = 0;
  for (let j = t.indexOf('\\'); j !== -1; j = t.indexOf('\\', i)) {
    const c = t[j + 1];
    if (c !== undefined && '#$%&~_^\\{}'.includes(c)) {
      out += t.slice(i, j) + c;
      i = j + 2;
    } else {
      out += t.slice(i, j + 1);
      i = j + 1;
    }
  }
  return out + t.slice(i);
}

/**
 * `p` with the ligatures of `--`, quotes and the like off.
 *
 * @see Text.Pandoc.Readers.LaTeX.disableLigatures
 * @template T
 * @param {Parser<T>} p
 * @returns {Parser<T>}
 */
const disableLigatures = (p) => (ctx) => {
  const old = ctx.state.s.ligatures;
  updateLaTeXState(ctx, { ligatures: false });
  const res = p(ctx);
  if (res !== FAIL) updateLaTeXState(ctx, { ligatures: old });
  return res;
};

/**
 * A command: `p`'s inlines made into others by `f`, which spans what it makes.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @param {Parser<Inlines>} p
 * @param {InlineMaker} f
 * @returns {Command}
 */
const wrapping = (p, f) => (ctx, start) => {
  const ils = p(ctx);
  return ils === FAIL ? FAIL : f(ils, start, ctx.state.at);
};

/**
 * As `wrapping`, the spaces at either end kept outside what `f` makes.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @param {Parser<Inlines>} p
 * @param {InlineMaker} f
 * @returns {Command}
 */
const extracting = (p, f) =>
  wrapping(p, (ils, start, end) => extractSpaces(f, ils, start, end));

/**
 * The maker of a span of class `cls`.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @see Text.Pandoc.Readers.LaTeX.textFontCommands
 * @param {string} cls
 * @returns {InlineMaker}
 */
const classed = (cls) => (ils, start, end) =>
  B.spanWith(['', [cls], []], ils, start, end);

/**
 * Inlines with their text as code.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @param {Inlines} ils
 * @returns {Inlines}
 */
const code = (ils) => formatCode(nullAttr, ils);

/**
 * `p` after options, which are skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @template T
 * @param {(ctx: Context, start: number) => T | typeof FAIL} p
 * @returns {(ctx: Context, start: number) => T | typeof FAIL}
 */
const skipping = (p) => (ctx, start) =>
  skipopts(ctx) === FAIL ? FAIL : p(ctx, start);

/**
 * A group's blocks, joined, as an argument; `groupedBlocks` reads one that
 * stands among blocks.
 *
 * @see Text.Pandoc.Readers.LaTeX.storeFootnoteText
 * @see Text.Pandoc.Readers.LaTeX.blockGroup
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @type {Parser<Blocks>}
 */
const groupedBlock = grouped(
  (ctx) => block(ctx),
  (xs) => xs.flat(),
);

/**
 * A note, its number the next; labels in it name that number.
 *
 * @see Text.Pandoc.Readers.LaTeX.footnote
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines | typeof FAIL}
 */
function footnote(ctx, start) {
  updateLaTeXState(ctx, { lastNoteNum: ctx.state.s.lastNoteNum + 1 });
  const contents = noteBlocks(ctx);
  return contents === FAIL ? FAIL : B.note(contents, start, ctx.state.at);
}

/**
 * A group's blocks, their labels resolved to the current note's number.
 *
 * @see Text.Pandoc.Readers.LaTeX.footnote
 * @see Text.Pandoc.Readers.LaTeX.storeFootnoteText
 * @type {Parser<Blocks>}
 */
function noteBlocks(ctx) {
  const bs = groupedBlock(ctx);
  if (bs === FAIL) return FAIL;
  return walk({ inline: (x) => resolveNoteLabel(ctx, x) }, bs);
}

/**
 * `\footnotemark[n]`: a mark for note `n`, else the next, resolved to the
 * note `\footnotetext` gives it after reading.
 *
 * @see Text.Pandoc.Readers.LaTeX.footnotemark
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines | typeof FAIL}
 */
function footnotemark(ctx, start) {
  const mbNum = optionalFootnoteNum(ctx);
  if (mbNum === FAIL) return FAIL;
  let noteNum = mbNum;
  if (noteNum === null) {
    noteNum = ctx.state.s.lastNoteNum + 1;
    updateLaTeXState(ctx, { lastNoteNum: noteNum });
  }
  return footnoteMarkSpan(String(noteNum), start, ctx.state.at);
}

/**
 * `\footnotetext[n]{…}`: the text of note `n`, else the current one.
 *
 * @see Text.Pandoc.Readers.LaTeX.footnotetext
 * @type {Parser<[]>}
 */
function footnotetext(ctx) {
  const mbNum = optionalFootnoteNum(ctx);
  if (mbNum === FAIL) return FAIL;
  return storeFootnoteText(ctx, String(mbNum ?? ctx.state.s.lastNoteNum));
}

/**
 * `\pandocfootnotemark{id}`, Pandoc's LaTeX writer's mark for a note in a
 * table, caption and the like: a mark for the text
 * `\pandocfootnotetext{id}` gives.
 *
 * @see Text.Pandoc.Readers.LaTeX.pandocfootnotemark
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines | typeof FAIL}
 */
function pandocfootnotemark(ctx, start) {
  const key = braced(ctx);
  if (key === FAIL) return FAIL;
  updateLaTeXState(ctx, { lastNoteNum: ctx.state.s.lastNoteNum + 1 });
  return footnoteMarkSpan(`pandoc:${untokenize(key)}`, start, ctx.state.at);
}

/**
 * `\pandocfootnotetext{id}{…}`: the text of the note marked `id`.
 *
 * @see Text.Pandoc.Readers.LaTeX.pandocfootnotetext
 * @type {Parser<[]>}
 */
function pandocfootnotetext(ctx) {
  const key = braced(ctx);
  if (key === FAIL) return FAIL;
  return storeFootnoteText(ctx, `pandoc:${untokenize(key)}`);
}

/**
 * A footnote mark, resolved after reading (`resolveFootnoteMarks`).
 *
 * @see Text.Pandoc.Readers.LaTeX.footnoteMarkSpan
 * @param {string} key
 * @param {number} start
 * @param {number} end
 * @returns {Inlines}
 */
const footnoteMarkSpan = (key, start, end) =>
  B.spanWith(['', ['footnote-mark'], [['note-key', key]]], [], start, end);

/**
 * The group next as the text of the note keyed `key`.
 *
 * @see Text.Pandoc.Readers.LaTeX.storeFootnoteText
 * @param {Context} ctx
 * @param {string} key
 * @returns {[] | typeof FAIL}
 */
function storeFootnoteText(ctx, key) {
  const contents = noteBlocks(ctx);
  if (contents === FAIL) return FAIL;
  const footnoteTexts = new Map(ctx.state.s.footnoteTexts).set(key, contents);
  updateLaTeXState(ctx, { footnoteTexts });
  return [];
}

/**
 * `\addtocounter{ctr}{n}`: the footnote counter moved by `n`, so a
 * `\footnotetext` after gets its number; for any other counter, or where `n` is
 * no number, raw where `raw_tex` is on, else nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.addtocounter
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function addtocounter(ctx, start) {
  const r = withRaw((c) => {
    const ctr = braced(c);
    if (ctr === FAIL) return FAIL;
    const num = braced(c);
    return num === FAIL ? FAIL : [untokenize(ctr), untokenize(num)];
  })(ctx);
  if (r === FAIL) return FAIL;
  const [[ctr, num], toks] = r;
  const n = ctr === 'footnote' ? safeReadInt(num) : null;
  if (n !== null) {
    updateLaTeXState(ctx, { lastNoteNum: ctx.state.s.lastNoteNum + n });
    return [];
  }
  const raw = `\\addtocounter${untokenize(toks)}`;
  return enabled(ctx, 'raw_tex')
    ? B.rawBlock('latex', raw, start, ctx.state.at)
    : ignore(ctx, raw, start);
}

/**
 * A note's number in brackets; null where it is no number.
 *
 * @see Text.Pandoc.Readers.LaTeX.optionalFootnoteNum
 * @type {Parser<number | null>}
 */
const optionalFootnoteNum = option(null, (ctx) => {
  const t = bracketedToks(ctx);
  if (t === FAIL) return FAIL;
  // Haskell's `reads` of an `Int`, all of it.
  const s = untokenize(t).replace(/^\s+/, '');
  return /^-?[0-9]+$/.test(s) ? Number(BigInt.asIntN(64, BigInt(s))) : null;
});

/**
 * A label in a note: its span emptied, the note's number its text.
 *
 * @see Text.Pandoc.Readers.LaTeX.resolveNoteLabel
 * @param {Context} ctx
 * @param {Node} il
 * @returns {Node}
 */
function resolveNoteLabel(ctx, il) {
  if (il.t !== 'Span') return il;
  const [[, cls, kvs]] = il.c;
  const lab = kvs.find(([k]) => k === 'label')?.[1];
  if (lab === undefined) return il;
  const { labels, lastNoteNum } = ctx.state.s;
  const text = B.text(String(lastNoteNum), il.start);
  updateLaTeXState(ctx, { labels: new Map(labels).set(lab, text) });
  return new Node('Span', [[lab, cls, kvs], []], il.start, il.end);
}

/**
 * `\lettrine[options]{L}{ead}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.lettrine
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines | typeof FAIL}
 */
function lettrine(ctx, start) {
  if (optional(rawopt)(ctx) === FAIL) return FAIL;
  const x = tok(ctx);
  if (x === FAIL) return FAIL;
  const mid = ctx.state.at;
  const y = tok(ctx);
  if (y === FAIL) return FAIL;
  return B.concat([
    extractSpaces(classed('lettrine'), x, start, mid),
    B.smallcaps(y, mid, ctx.state.at),
  ]);
}

/**
 * The tokens to `\fi`.
 *
 * @see Text.Pandoc.Readers.LaTeX.ifdim
 * @type {Parser<Tok[]>}
 */
const toFi = manyTill(anyTok, controlSeq('fi'));

/**
 * `\ifdim…\fi`, raw.
 *
 * @see Text.Pandoc.Readers.LaTeX.ifdim
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines | typeof FAIL}
 */
function ifdim(ctx, start) {
  const contents = toFi(ctx);
  if (contents === FAIL) return FAIL;
  const raw = `\\ifdim${untokenize(contents)}\\fi`;
  return B.rawInline('latex', raw, start, ctx.state.at);
}

/**
 * Text in upper case by Unicode's full mapping, which no context changes.
 *
 * @see Data.Text.toUpper
 * @param {string} t
 * @returns {string}
 */
const upper = (t) => t.toUpperCase();

/**
 * A case-changing command's argument with `f` applied, the exclusions
 * `\Declare*caseExclusions` made for `kind` kept; its locale options read
 * and ignored.
 *
 * @see Text.Pandoc.Readers.LaTeX.caseTransform
 * @param {string} kind
 * @param {(t: string) => string} f
 * @returns {Parser<Inlines>}
 */
const caseTransform = (kind, f) => (ctx) => {
  if (option([], keyvals)(ctx) === FAIL) return FAIL;
  const excl = ctx.state.s.caseExclusions.get(kind) ?? new Set();
  const ils = tok(ctx);
  return ils === FAIL ? FAIL : caseTransformWith(excl, f, ils);
};

/** @type {Attr} */
const NO_CASE_CHANGE = ['', ['nocasechange'], []];

/**
 * Whether a span's attributes are `\NoCaseChange`'s: its class, nothing else.
 *
 * @see Text.Pandoc.Readers.LaTeX.caseTransformWith
 * @param {Attr} attr
 * @returns {boolean}
 */
const isNoCaseChange = ([id, classes, kvs]) =>
  id === '' &&
  classes.length === 1 &&
  classes[0] === 'nocasechange' &&
  kvs.length === 0;
const STYLED = new Set([
  'Emph',
  'Strong',
  'Underline',
  'Strikeout',
  'Superscript',
  'Subscript',
  'SmallCaps',
]);

/**
 * Inlines with `f` applied to their text but for excluded words, math,
 * code and citations; `\NoCaseChange`'s contents unwrapped, unchanged.
 *
 * @see Text.Pandoc.Readers.LaTeX.caseTransformWith
 * @param {Set<string>} excl
 * @param {(t: string) => string} f
 * @param {Inlines} ils
 * @returns {Inlines}
 */
function caseTransformWith(excl, f, ils) {
  const go = (xs) => xs.flatMap(goInline);
  const goInline = (x) => {
    const { t, c, start, end } = x;
    if (t === 'Span' && isNoCaseChange(c[0])) return c[1];
    if (t === 'Str') return [excl.has(c) ? x : new Node(t, f(c), start, end)];
    if (STYLED.has(t)) return [new Node(t, go(c), start, end)];
    if (t === 'Quoted' || t === 'Span') {
      return [new Node(t, [c[0], go(c[1])], start, end)];
    }
    if (t === 'Link') return [new Node(t, [c[0], go(c[1]), c[2]], start, end)];
    return [x];
  };
  return go(ils);
}

/**
 * `\MakeTitlecase`'s argument title-cased: its first word, or with `words=all`
 * each, but for excluded words.
 *
 * @see Text.Pandoc.Readers.LaTeX.makeTitlecaseCommand
 * @type {Parser<Inlines>}
 */
function makeTitlecaseCommand(ctx) {
  const options = option([], keyvals)(ctx);
  if (options === FAIL) return FAIL;
  const excl = ctx.state.s.caseExclusions.get('title') ?? new Set();
  const ils = tok(ctx);
  if (ils === FAIL) return FAIL;
  return lookupKv(options, 'words') === 'all'
    ? makeTitlecaseAll(excl, ils)
    : makeTitlecase(ils);
}

/**
 * Whether an inline separates words.
 *
 * @see Text.Pandoc.Readers.LaTeX.isSep
 * @param {Node} x
 * @returns {boolean}
 */
const isSep = (x) =>
  x.t === 'Space' || x.t === 'SoftBreak' || x.t === 'LineBreak';

/**
 * Each word's first letter title-cased, but for excluded words.
 *
 * @see Text.Pandoc.Readers.LaTeX.makeTitlecaseAll
 * @param {Set<string>} excl
 * @param {Inlines} xs
 * @returns {Inlines}
 */
function makeTitlecaseAll(excl, xs) {
  const out = [];
  for (let k = 0; k < xs.length; ) {
    let j = k;
    while (j < xs.length && !isSep(xs[j])) j++;
    const w = xs.slice(k, j);
    out.push(...(excl.has(stringify(w)) ? w : makeTitlecase(w)));
    while (j < xs.length && isSep(xs[j])) out.push(xs[j++]);
    k = j;
  }
  return out;
}

/**
 * `\Declare*caseExclusions`: its comma-separated words kept from case
 * changes of `kind`.
 *
 * @see Text.Pandoc.Readers.LaTeX.declareCaseExclusions
 * @param {string} kind
 * @returns {Parser<[]>}
 */
const declareCaseExclusions = (kind) => (ctx) => {
  const ts = braced(ctx);
  if (ts === FAIL) return FAIL;
  const ws = untokenize(ts).split(',').map(strip);
  const exclusions = new Map(ctx.state.s.caseExclusions);
  exclusions.set(kind, new Set([...(exclusions.get(kind) ?? []), ...ws]));
  updateLaTeXState(ctx, { caseExclusions: exclusions });
  return [];
};

/**
 * The first character of the first text title-cased, as LaTeX3's
 * `\MakeTitlecase` does by default.
 *
 * @see Text.Pandoc.Readers.LaTeX.makeTitlecase
 * @param {Inlines} ils
 * @returns {Inlines}
 */
function makeTitlecase(ils) {
  // Whether the first text is found, and the inlines.
  const go = (xs) => {
    for (let k = 0; k < xs.length; k++) {
      const [done, y] = goInline(xs[k]);
      if (done) return [true, [...xs.slice(0, k), y, ...xs.slice(k + 1)]];
    }
    return [false, xs];
  };
  const goInline = (x) => {
    const { t, c, start, end } = x;
    let done;
    let d;
    if (t === 'Str' && c !== '') {
      const first = String.fromCodePoint(c.codePointAt(0));
      return [
        true,
        new Node(t, toTitle(first) + c.slice(first.length), start, end),
      ];
    } else if (TITLE_STYLED.has(t)) {
      [done, d] = go(c);
    } else if (t === 'Span' || t === 'Quoted') {
      const [k, ys] = go(c[1]);
      [done, d] = [k, [c[0], ys]];
    } else if (t === 'Link') {
      const [k, ys] = go(c[1]);
      [done, d] = [k, [c[0], ys, c[2]]];
    } else {
      return [false, x];
    }
    return [done, done ? new Node(t, d, start, end) : x];
  };
  return go(ils)[1];
}

const TITLE_STYLED = new Set(['Emph', 'Strong', 'Underline', 'SmallCaps']);

/**
 * Where a character's title case is not its upper case: digraphs and
 * ligatures capitalized, Greek with iota subscript, Georgian unchanged.
 *
 * @type {Map<string, string>}
 */
const TITLE_CASE = new Map([
  ['ß', 'Ss'],
  ...['Ǆǅǆ', 'Ǉǈǉ', 'Ǌǋǌ', 'Ǳǲǳ'].flatMap((cs) =>
    [...cs].map(/** @returns {[string, string]} */ (c) => [c, cs[1]]),
  ),
  ['և', 'Եւ'],
  ['ﬀ', 'Ff'],
  ['ﬁ', 'Fi'],
  ['ﬂ', 'Fl'],
  ['ﬃ', 'Ffi'],
  ['ﬄ', 'Ffl'],
  ['ﬅ', 'St'],
  ['ﬆ', 'St'],
  ['ﬓ', 'Մն'],
  ['ﬔ', 'Մե'],
  ['ﬕ', 'Մի'],
  ['ﬖ', 'Վն'],
  ['ﬗ', 'Մխ'],
  ['ᾲ', 'Ὰͅ'],
  ['ᾴ', 'Άͅ'],
  ['ᾷ', '\u0391\u0342\u0345'],
  ['ῂ', 'Ὴͅ'],
  ['ῄ', 'Ήͅ'],
  ['ῇ', '\u0397\u0342\u0345'],
  ['ῲ', 'Ὼͅ'],
  ['ῴ', 'Ώͅ'],
  ['ῷ', '\u03a9\u0342\u0345'],
  ['ᾳ', 'ᾼ'],
  ['ᾼ', 'ᾼ'],
  ['ῃ', 'ῌ'],
  ['ῌ', 'ῌ'],
  ['ῳ', 'ῼ'],
  ['ῼ', 'ῼ'],
]);

/**
 * A character title-cased, by Unicode's full mapping.
 *
 * @see Data.Text.toTitle
 * @param {string} c
 * @returns {string}
 */
function toTitle(c) {
  const mapped = TITLE_CASE.get(c);
  if (mapped !== undefined) return mapped;
  const code = codePoint(c);
  // Greek with iota subscript, lower case: its title case form, 8 on.
  for (const base of [0x1f80, 0x1f90, 0x1fa0]) {
    if (code >= base && code < base + 8) return String.fromCodePoint(code + 8);
    if (code >= base + 8 && code < base + 16) return c;
  }
  // Georgian lower case: no title case form.
  if (
    (code >= 0x10d0 && code <= 0x10fa) ||
    (code >= 0x10fd && code <= 0x10ff)
  ) {
    return c;
  }
  return c.toUpperCase();
}

/**
 * Code with the escapes of `%{}\` the LaTeX writer puts in `\passthrough`
 * dropped.
 *
 * @see Text.Pandoc.Readers.LaTeX.fixPassthroughEscapes
 * @param {Inlines} ils
 * @returns {Inlines}
 */
const fixPassthroughEscapes = (ils) =>
  walkInlines(
    {
      inline: (x) =>
        x.t === 'Code'
          ? new Node(
              'Code',
              [x.c[0], x.c[1].replace(/\\([%{}\\])/g, '$1')],
              x.start,
              x.end,
            )
          : x,
    },
    ils,
  );

/**
 * `\hyperlink{target}{text}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.hyperlink
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines | typeof FAIL}
 */
function hyperlink(ctx, start) {
  return attempt((/** @type {Context} */ c) => {
    const src = braced(c);
    if (src === FAIL) return FAIL;
    const lab = tok(c);
    if (lab === FAIL) return FAIL;
    return B.link(`#${untokenize(src)}`, '', lab, start, c.state.at);
  })(ctx);
}

/**
 * `\hyperref`'s label in brackets, as a URL: a fragment.
 *
 * @see Text.Pandoc.Readers.LaTeX.hyperref
 * @type {Parser<string>}
 */
const hyperrefLabel = attempt((ctx) => {
  const t = bracketedToks(ctx);
  return t === FAIL || sp(ctx) === FAIL ? FAIL : `#${untokenize(t)}`;
});

/**
 * `\hyperref`'s URL, its category and name skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.hyperref
 * @type {Parser<string>}
 */
const hyperrefURL = (ctx) => {
  const url = bracedUrl(ctx);
  if (url === FAIL || bracedUrl(ctx) === FAIL || bracedUrl(ctx) === FAIL) {
    return FAIL;
  }
  return untokenize(url);
};

/**
 * `\hyperref[label]{text}`, or `\hyperref{url}{category}{name}{text}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.hyperref
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines | typeof FAIL}
 */
function hyperref(ctx, start) {
  return attempt((/** @type {Context} */ c) => {
    const url = alt(hyperrefLabel, hyperrefURL)(c);
    if (url === FAIL) return FAIL;
    const ils = tok(c);
    return ils === FAIL ? FAIL : B.link(url, '', ils, start, c.state.at);
  })(ctx);
}

/**
 * `\hypertarget{name}{text}`: a span with the name for identifier.
 *
 * @see Text.Pandoc.Readers.LaTeX.hypertargetInline
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines | typeof FAIL}
 */
function hypertargetInline(ctx, start) {
  return attempt((/** @type {Context} */ c) => {
    const ref = braced(c);
    if (ref === FAIL) return FAIL;
    const ils = tok(c);
    if (ils === FAIL) return FAIL;
    return B.spanWith([untokenize(ref), [], []], ils, start, c.state.at);
  })(ctx);
}

/**
 * `\newtoggle{name}`: a toggle, off.
 *
 * @see Text.Pandoc.Readers.LaTeX.newToggle
 * @type {Parser<[]>}
 */
function newToggle(ctx) {
  const name = braced(ctx);
  if (name === FAIL) return FAIL;
  const toggles = new Map(ctx.state.s.toggles).set(untokenize(name), false);
  updateLaTeXState(ctx, { toggles });
  return [];
}

/**
 * `\toggletrue{name}` or `\togglefalse{name}`, for a toggle defined.
 *
 * @see Text.Pandoc.Readers.LaTeX.setToggle
 * @param {boolean} on
 * @returns {Parser<[]>}
 */
const setToggle = (on) => (ctx) => {
  const name = braced(ctx);
  if (name === FAIL) return FAIL;
  const key = untokenize(name);
  if (ctx.state.s.toggles.has(key)) {
    updateLaTeXState(ctx, {
      toggles: new Map(ctx.state.s.toggles).set(key, on),
    });
  }
  return [];
};

/**
 * A braced argument with no macros expanded: a branch may not be taken.
 *
 * @see Text.Pandoc.Readers.LaTeX.ifToggle
 * @type {Parser<Tok[]>}
 */
const verbatimBraced = withVerbatimMode(braced);

/**
 * `\iftoggle{name}{yes}{no}`: the branch the toggle takes, put back to
 * read; neither for a toggle not defined, logged.
 *
 * @see Text.Pandoc.Readers.LaTeX.ifToggle
 * @type {Parser<undefined>}
 */
function ifToggle(ctx) {
  const from = ctx.state.at;
  const name = braced(ctx);
  if (name === FAIL || spaces(ctx) === FAIL) return FAIL;
  const yes = verbatimBraced(ctx);
  if (yes === FAIL || spaces(ctx) === FAIL) return FAIL;
  const no = verbatimBraced(ctx);
  if (no === FAIL) return FAIL;
  const contents = untokenize(name);
  const on = ctx.state.s.toggles.get(contents);
  if (on !== undefined) {
    setInput(ctx, prepend(on ? yes : no, ctx.state.input), false);
  } else {
    const fields = { contents, pos: ctx.state.at };
    report(ctx, message('UndefinedToggle', from, ctx.state.at, fields));
  }
  return undefined;
}

/**
 * A span styled `stylename: color`.
 *
 * @see Text.Pandoc.Readers.LaTeX.coloredInline
 * @param {string} stylename
 * @returns {Command}
 */
const coloredInline = (stylename) => (ctx, start) => {
  if (skipopts(ctx) === FAIL) return FAIL;
  const color = braced(ctx);
  if (color === FAIL) return FAIL;
  const ils = tok(ctx);
  if (ils === FAIL) return FAIL;
  /** @type {Attr} */
  const attr = ['', [], [['style', `${stylename}: ${untokenize(color)}`]]];
  return B.spanWith(attr, ils, start, ctx.state.at);
};

/**
 * A box's spaces unbreakable, its line breaks gone.
 *
 * @see Text.Pandoc.Readers.LaTeX.processHBox
 * @param {Inlines} ils
 * @returns {Inlines}
 */
const processHBox = (ils) =>
  walkInlines(
    {
      inline: (x) => {
        if (x.t === 'Space' || x.t === 'SoftBreak') {
          return new Node('Str', NBSP, x.start, x.end);
        }
        return x.t === 'LineBreak' ? new Node('Str', '', x.start, x.end) : x;
      },
    },
    ils,
  );

/**
 * A command: its argument's inlines made into others by `f`.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @param {InlineMaker} f
 * @returns {Command}
 */
const tokThen = (f) => wrapping((ctx) => tok(ctx), f);

/**
 * A command such as `\tt`: the inlines after it, to its group's end, made into
 * others by `f`.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @param {InlineMaker} f
 * @returns {Command}
 */
const inlinesThen = (f) => wrapping((ctx) => inlines(ctx), f);

/**
 * A command that stands for the text `t`.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @param {string} t
 * @returns {Command}
 */
const constant = (t) => (ctx, start) => lit(t, start, ctx.state.at);

/**
 * `p` read, nothing made.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @param {Parser<unknown>} p
 * @returns {Parser<[]>}
 */
const discarding = (p) => (ctx) => (p(ctx) === FAIL ? FAIL : []);

/**
 * A control sequence, spaces before it.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @type {Parser<Tok>}
 */
const spacesThenControlSeq = (ctx) =>
  spaces(ctx) === FAIL ? FAIL : anyControlSeq(ctx);

/**
 * A braced argument after options, which are skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @see Text.Pandoc.Readers.LaTeX.parbox
 * @see Text.Pandoc.Readers.LaTeX.notLineWidthRule
 * @type {Parser<Tok[]>}
 */
const optsThenBraced = (ctx) => (skipopts(ctx) === FAIL ? FAIL : braced(ctx));

/**
 * The second of two braced arguments after options, which are skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @type {Parser<Tok[]>}
 */
const optsThenTwoBraced = (ctx) =>
  optsThenBraced(ctx) === FAIL ? FAIL : braced(ctx);

/**
 * A braced URL, its escapes dropped.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @type {Parser<string>}
 */
const urlArg = (ctx) => {
  const url = bracedUrl(ctx);
  return url === FAIL ? FAIL : unescapeURL(untokenize(url));
};

/**
 * A plain TeX font setup command: raw where `raw_tex` is on, else nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.fontSetup
 * @param {string} name
 * @param {Parser<unknown>} args
 * @returns {Command}
 */
const fontSetup = (name, args) => (ctx, start) => {
  const r = withRaw(args)(ctx);
  if (r === FAIL) return FAIL;
  if (!enabled(ctx, 'raw_tex')) return [];
  const raw = `\\${name}${untokenize(r[1])}`;
  return B.rawInline('latex', raw, start, ctx.state.at);
};

/**
 * Each parser in turn, their values dropped.
 *
 * @see none: Haskell's `*>`, over any number
 * @param {...Parser<unknown>} ps
 * @returns {Parser<undefined>}
 */
const inTurn =
  (...ps) =>
  (ctx) => {
    for (const p of ps) if (p(ctx) === FAIL) return FAIL;
    return undefined;
  };

/**
 * A word.
 *
 * @see Text.Pandoc.Readers.LaTeX.fontDeclaration
 * @see Text.Pandoc.Readers.LaTeX.familyFont
 * @type {Parser<Tok>}
 */
const wordTok = satisfyTok(isWordTok);

/**
 * A font's file name.
 *
 * @see Text.Pandoc.Readers.LaTeX.fontDeclaration
 * @type {Parser<Tok[]>}
 */
const fileNameToks = many1(
  satisfyTok(
    (t) =>
      t.type === 'Word' ||
      (t.type === 'Symbol' && !['{', '}', '\\'].includes(t.text)),
  ),
);

/**
 * A font's size or factor, such as `10pt` or `1.2`.
 *
 * @see Text.Pandoc.Readers.LaTeX.fontDeclaration
 * @type {Parser<Tok[]>}
 */
const sizeToks = many1(
  satisfyTok(
    (t) => t.type === 'Word' || (t.type === 'Symbol' && t.text === '.'),
  ),
);

/**
 * A font's factor as a step: `\magstep1` or `\magstephalf`.
 *
 * @see Text.Pandoc.Readers.LaTeX.magnification
 * @type {Parser<Tok | undefined>}
 */
const magnification = alt(
  inTurn(controlSeq('magstep'), sp, wordTok),
  controlSeq('magstephalf'),
);

/**
 * The rest of a font declaration, `\font\name=file`, `at` a size or `scaled`
 * by a factor or not.
 *
 * @see Text.Pandoc.Readers.LaTeX.fontDeclaration
 * @type {Parser<undefined>}
 */
const fontDeclaration = inTurn(
  sp,
  anyControlSeq,
  sp,
  optional(symbol('=')),
  sp,
  fileNameToks,
  optional(
    attempt((ctx) => {
      if (sp(ctx) === FAIL) return FAIL;
      const t = wordTok(ctx);
      if (t === FAIL || (t.text !== 'at' && t.text !== 'scaled')) return FAIL;
      return sp(ctx) === FAIL ? FAIL : alt(magnification, sizeToks)(ctx);
    }),
  ),
);

/**
 * The rest of a math family's assignment, `\textfont\Bbbfam=\tenBbb` or
 * `\scriptfont1=\seveni`.
 *
 * @see Text.Pandoc.Readers.LaTeX.familyFont
 * @type {Parser<undefined>}
 */
const familyFont = inTurn(
  sp,
  alt(anyControlSeq, wordTok),
  sp,
  optional(symbol('=')),
  sp,
  anyControlSeq,
);

const LINE_LENGTHS = new Set([
  'linewidth',
  'textwidth',
  'columnwidth',
  'hsize',
]);

/**
 * Fail on a rule as wide as the line: the paragraph ends there, and it is a
 * horizontal rule.
 *
 * @see Text.Pandoc.Readers.LaTeX.notLineWidthRule
 * @type {Parser<undefined>}
 */
function notLineWidthRule(ctx) {
  const width = lookAhead(optsThenBraced)(ctx);
  if (width === FAIL) return FAIL;
  return width.some((t) => t.type === 'CtrlSeq' && LINE_LENGTHS.has(t.name))
    ? FAIL
    : undefined;
}

/**
 * Package and class messages, with their numbers of arguments.
 *
 * @see Text.Pandoc.Readers.LaTeX.messageCommands
 * @see Text.Pandoc.Readers.LaTeX.messageArgs
 * @type {[string, number][]}
 */
const MESSAGE_COMMANDS = [
  ['PackageError', 3],
  ['PackageWarning', 2],
  ['PackageWarningNoLine', 2],
  ['PackageInfo', 2],
  ['ClassError', 3],
  ['ClassWarning', 2],
  ['ClassWarningNoLine', 2],
  ['ClassInfo', 2],
];

/**
 * A `\vbox`'s contents as inlines, an `\hrule` in it skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.vboxInlines
 * @type {Parser<Inlines>}
 */
const vboxInlines = tokWith(
  alt(inline, discarding(inTurn(controlSeq('hrule'), ruleSpecs))),
);

/**
 * A group's blocks, as a box's contents: `\\` in it is a line break even in a
 * table cell (Pandoc's #5711).
 *
 * @see Text.Pandoc.Readers.LaTeX.blockGroup
 * @type {Parser<Blocks>}
 */
function blockGroup(ctx) {
  const old = ctx.state.s.inTableCell;
  updateLaTeXState(ctx, { inTableCell: false });
  const res = groupedBlock(ctx);
  if (res === FAIL) return FAIL;
  updateLaTeXState(ctx, { inTableCell: old });
  return res;
}

/**
 * Fail before an argument that can be read as inlines.
 *
 * @see Text.Pandoc.Readers.LaTeX.hboxBlocks
 * @type {Parser<undefined>}
 */
const notTok = notFollowedBy(tok);

/**
 * A box's contents, where inlines cannot be, as blocks; left to the inline
 * command with `raw_tex`.
 *
 * @see Text.Pandoc.Readers.LaTeX.hboxBlocks
 * @type {Parser<Blocks>}
 */
const hboxBlocks = attempt((ctx) =>
  enabled(ctx, 'raw_tex') || notTok(ctx) === FAIL ? FAIL : blockGroup(ctx),
);

/**
 * A text font command's contents, where inlines cannot be, as blocks, their
 * text formatted by `f`.
 *
 * @see Text.Pandoc.Readers.LaTeX.fontBlocks
 * @param {InlineMaker} f
 * @returns {Parser<Blocks>}
 */
const fontBlocks = (f) => (ctx) => {
  const bs = hboxBlocks(ctx);
  if (bs === FAIL) return FAIL;
  const format = (x) =>
    x.t === 'Para' || x.t === 'Plain'
      ? new Node(x.t, f(x.c, x.start, x.end), x.start, x.end)
      : x;
  return walk({ block: format }, bs);
};

/**
 * A paragraph break in a box, as a space.
 *
 * @see Text.Pandoc.Readers.LaTeX.paragraphBreak
 * @type {Parser<Inlines>}
 */
const paragraphBreak = attempt((ctx) => {
  const start = ctx.state.at;
  if (newlineTok(ctx) === FAIL || many1(blankline)(ctx) === FAIL) return FAIL;
  return B.space(start, ctx.state.at);
});

/**
 * A box's contents as inlines, blank lines spaces: it is set in horizontal
 * mode, where a paragraph break does nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.boxInlines
 * @type {Parser<Inlines>}
 */
const boxInlines = attempt(tokWith(alt(inline, paragraphBreak)));

/**
 * A box's contents in an inline context: skipped where not inline.
 *
 * @see Text.Pandoc.Readers.LaTeX.boxContents
 * @type {Parser<Inlines>}
 */
const boxContents = alt(boxInlines, discarding(braced));

/**
 * A box's contents as blocks, where inlines cannot be: a box that starts a
 * paragraph does not end it.
 *
 * @see Text.Pandoc.Readers.LaTeX.boxBlocks
 * @type {Parser<Blocks>}
 */
const boxBlocks = attempt((ctx) =>
  notFollowedBy(boxInlines)(ctx) === FAIL ? FAIL : blockGroup(ctx),
);

/**
 * graphicx's and adjustbox's boxes: what precedes their contents.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @see Text.Pandoc.Readers.LaTeX.boxArg
 * @type {[string, Parser<unknown>[]][]}
 */
const BOXES = [
  ['resizebox', [braced, braced]],
  ['scalebox', [braced, skipopts]],
  ['rotatebox', [skipopts, braced]],
  ['reflectbox', []],
  ['adjustbox', [braced]],
];

/**
 * A box's `contents`, the arguments before them read and dropped.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @template T
 * @param {Parser<unknown>[]} args
 * @param {Parser<T>} contents
 * @returns {Parser<T>}
 */
const boxed = (args, contents) => (ctx) =>
  inTurn(...args)(ctx) === FAIL ? FAIL : contents(ctx);

/**
 * Text font commands, with the formatting of their contents.
 *
 * @see Text.Pandoc.Readers.LaTeX.textFontCommands
 * @type {[string, InlineMaker][]}
 */
const TEXT_FONTS = [
  ['emph', B.emph],
  ['textit', B.emph],
  ['textsl', B.emph],
  ['textsc', B.smallcaps],
  ['textsf', classed('sans-serif')],
  ['textmd', classed('medium')],
  ['textrm', classed('roman')],
  ['textup', classed('upright')],
  ['textbf', B.strong],
  ['textnormal', classed('nodecor')],
];

/**
 * `\rule` among inlines: raw where `raw_tex` is on, else nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @type {Command}
 */
const inlineRule = rawInlineOr('rule', discarding(inTurn(skipopts, tok, tok)));

/**
 * The entries of `LaTeX.hs`'s own table.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @type {[string, Command][]}
 */
const REST_COMMANDS = [
  ...TEXT_FONTS.map(
    /** @returns {[string, Command]} */ ([name, f]) => [
      name,
      extracting((ctx) => tok(ctx), f),
    ],
  ),
  [
    'texttt',
    wrapping(
      disableLigatures((ctx) => tok(ctx)),
      code,
    ),
  ],
  ['alert', skipping(tokThen(classed('alert')))], // beamer
  ['textsuperscript', extracting((ctx) => tok(ctx), B.superscript)],
  ['textsubscript', extracting((ctx) => tok(ctx), B.subscript)],
  ['underline', tokThen(B.underline)],
  ['mbox', rawInlineOr('mbox', tokThen(processHBox))],
  ['hbox', rawInlineOr('hbox', tokThen(processHBox))],
  ['vbox', rawInlineOr('vbox', (ctx) => vboxInlines(ctx))],
  ['vrule', rawInlineOr('vrule', discarding(ruleSpecs))],
  // plain TeX font setup, which produces no output
  ['font', fontSetup('font', fontDeclaration)],
  ['newfam', fontSetup('newfam', inTurn(sp, anyControlSeq))],
  ['textfont', fontSetup('textfont', familyFont)],
  ['scriptfont', fontSetup('scriptfont', familyFont)],
  ['scriptscriptfont', fontSetup('scriptscriptfont', familyFont)],
  ['strut', () => []],
  // `\rule` and `\centerline` start a paragraph as blocks, but also occur
  // inline, as a legend's swatch in a caption.
  [
    'rule',
    (ctx, start) =>
      notLineWidthRule(ctx) === FAIL ? FAIL : inlineRule(ctx, start),
  ],
  [
    'centerline',
    (ctx) => {
      if (skipopts(ctx) === FAIL) return FAIL;
      const ils = tok(ctx);
      return ils === FAIL ? FAIL : B.trimInlines(ils);
    },
  ],
  .../** @type {typeof BOXES} */ ([
    ...BOXES,
    ['resizebox*', [braced, braced]],
  ]).map(
    /** @returns {[string, Command]} */ ([name, args]) => [
      name,
      rawInlineOr(name, boxed(args, boxContents)),
    ],
  ),
  ['lettrine', rawInlineOr('lettrine', lettrine)],
  ['(', mathUntil(')', mathInline)],
  ['[', mathUntil(']', mathDisplay)],
  [
    'ensuremath',
    (ctx, start) => {
      const toks = withMathMode(braced)(ctx);
      return toks === FAIL
        ? FAIL
        : mathInline(untokenize(toks), start, ctx.state.at);
    },
  ],
  [
    'texorpdfstring',
    (ctx) => {
      const x = tok(ctx);
      return x === FAIL || tok(ctx) === FAIL ? FAIL : x;
    },
  ],
  // old TeX commands
  ['em', extracting((ctx) => inlines(ctx), B.emph)],
  ['it', extracting((ctx) => inlines(ctx), B.emph)],
  ['sl', extracting((ctx) => inlines(ctx), B.emph)],
  ['bf', extracting((ctx) => inlines(ctx), B.strong)],
  ['tt', inlinesThen(code)],
  ['ttfamily', extracting((ctx) => inlines(ctx), code)],
  ['rm', (ctx) => inlines(ctx)],
  ['itshape', extracting((ctx) => inlines(ctx), B.emph)],
  ['slshape', extracting((ctx) => inlines(ctx), B.emph)],
  ['scshape', extracting((ctx) => inlines(ctx), B.smallcaps)],
  ['bfseries', extracting((ctx) => inlines(ctx), B.strong)],
  ['MakeUppercase', caseTransform('upper', upper)],
  ['MakeTextUppercase', caseTransform('upper', upper)], // textcase
  ['uppercase', caseTransform('upper', upper)],
  ['MakeLowercase', caseTransform('lower', toLower)],
  ['MakeTextLowercase', caseTransform('lower', toLower)],
  ['lowercase', caseTransform('lower', toLower)],
  ['MakeTitlecase', makeTitlecaseCommand],
  [
    'NoCaseChange',
    tokThen((ils, s, e) => B.spanWith(NO_CASE_CHANGE, ils, s, e)),
  ],
  [
    'CaseSwitch',
    (ctx) => {
      const x = tok(ctx);
      return x === FAIL || count(3, tok)(ctx) === FAIL ? FAIL : x;
    },
  ],
  [
    'thanks',
    skipping((ctx, start) => {
      const bs = groupedBlock(ctx);
      return bs === FAIL ? FAIL : B.note(bs, start, ctx.state.at);
    }),
  ],
  ['footnote', skipping(footnote)],
  ['footnotemark', footnotemark],
  ['footnotetext', footnotetext],
  ['pandocfootnotemark', pandocfootnotemark],
  ['pandocfootnotetext', pandocfootnotetext],
  ['newline', (ctx, start) => B.linebreak(start, ctx.state.at)],
  // xparse argument markers, in case they leak into the document:
  ['NoValue', constant('-NoValue-')],
  ['BooleanTrue', () => []],
  ['BooleanFalse', () => []],
  ['passthrough', tokThen(fixPassthroughEscapes)],
  // \passthrough macro used by latex writer for listings
  ['includegraphics', includegraphics],
  // svg
  ['includesvg', includegraphics],
  // hyperref
  [
    'url',
    (ctx, start) => {
      const url = urlArg(ctx);
      if (url === FAIL) return FAIL;
      const end = ctx.state.at;
      const text = B.str(url, start, end);
      return B.linkWith(['', ['uri'], []], url, '', text, start, end);
    },
  ],
  [
    'nolinkurl',
    (ctx, start) => {
      const url = urlArg(ctx);
      return url === FAIL ? FAIL : B.code(url, start, ctx.state.at);
    },
  ],
  [
    'href',
    (ctx, start) => {
      const url = urlArg(ctx);
      if (url === FAIL || sp(ctx) === FAIL) return FAIL;
      const ils = tok(ctx);
      return ils === FAIL ? FAIL : B.link(url, '', ils, start, ctx.state.at);
    },
  ],
  // url
  [
    'path',
    (ctx, start) => {
      const url = urlArg(ctx);
      return url === FAIL ? FAIL : B.code(url, start, ctx.state.at);
    },
  ],
  ['hyperlink', hyperlink],
  ['hyperref', hyperref],
  ['hypertarget', hypertargetInline],
  // hyphenat
  ['nohyphens', (ctx) => tok(ctx)],
  ['textnhtt', tokThen(code)],
  ['nhttfamily', tokThen(code)],
  // LaTeX colors
  ['textcolor', coloredInline('color')],
  ['colorbox', coloredInline('background-color')],
  // etoolbox
  ['newtoggle', newToggle],
  ['toggletrue', setToggle(true)],
  ['togglefalse', setToggle(false)],
  ['iftoggle', attempt((ctx) => (ifToggle(ctx) === FAIL ? FAIL : inline(ctx)))],
  // include
  ['input', rawInlineOr('input', include('input'))],
  ['expandableinput', rawInlineOr('expandableinput', include('input'))],
  // soul package
  ['st', extracting((ctx) => tok(ctx), B.strikeout)],
  ['ul', tokThen(B.underline)],
  ['hl', extracting((ctx) => tok(ctx), classed('mark'))],
  // ulem package
  ['sout', extracting((ctx) => tok(ctx), B.strikeout)],
  ['uline', tokThen(B.underline)],
  // plain tex stuff that should just be passed through as raw tex
  ['ifdim', ifdim],
  // generally only used in \date
  ['today', today],
  // this is used internally by pandoc but the definition is too complicated
  // for pandoc to handle (see Pandoc's #11140):
  ['pandocbounded', (ctx) => tok(ctx)],
  // LaTeX3 constants
  ['c_ampersand_str', constant('&')],
  ['c_atsign_str', constant('@')],
  ['c_backslash_str', constant('\\')],
  ['c_left_brace_str', constant('{')],
  ['c_right_brace_str', constant('}')],
  ['c_circumflex_str', constant('^')],
  ['c_colon_str', constant(':')],
  ['c_dollar_str', constant('$')],
  ['c_hash_str', constant('#')],
  ['c_percent_str', constant('%')],
  ['c_tilde_str', constant('~')],
  ['c_underscore_str', constant('_')],
];

// ---------------------------------------------------------------------
// Files and the clock, through the host's hooks

/**
 * A file name's extension, its dot included; none for none.
 *
 * @see System.FilePath.Posix.takeExtension
 * @param {string} fp
 * @returns {string}
 */
function takeExtension(fp) {
  const name = fp.slice(fp.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot);
}

/**
 * A file name with `ext` added, with or without its dot; as it is for an empty
 * one.
 *
 * @see System.FilePath.Posix.addExtension
 * @param {string} fp
 * @param {string} ext
 * @returns {string}
 */
const addExtension = (fp, ext) =>
  ext === '' ? fp : ext.startsWith('.') ? fp + ext : `${fp}.${ext}`;

/**
 * The path of `fp` in `dir`; an absolute `fp` alone.
 *
 * @see [System.FilePath.Posix.</>]
 * @param {string} dir
 * @param {string} fp
 * @returns {string}
 */
const joinPath = (dir, fp) =>
  fp.startsWith('/') ? fp : dir.endsWith('/') ? dir + fp : `${dir}/${fp}`;

/**
 * `fp`, with `defaultExt` added where its own extension is not allowed.
 *
 * @see Text.Pandoc.Readers.LaTeX.ensureExtension
 * @param {(ext: string) => boolean} isAllowed
 * @param {string} defaultExt
 * @param {string} fp
 * @returns {string}
 */
const ensureExtension = (isAllowed, defaultExt, fp) =>
  isAllowed(takeExtension(fp)) ? fp : addExtension(fp, defaultExt);

/**
 * Text without the double quotes around it, where it has both.
 *
 * @see Text.Pandoc.Readers.LaTeX.removeDoubleQuotes
 * @param {string} t
 * @returns {string}
 */
const removeDoubleQuotes = (t) =>
  t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;

/**
 * Whether a token is a comment.
 *
 * @see Text.Pandoc.Readers.LaTeX.isComment
 * @param {Tok} t
 * @returns {boolean}
 */
const isCommentTok = (t) => t.type === 'Comment';

/**
 * A braced file name: comments dropped, spaces and double quotes around
 * it too.
 *
 * @see Text.Pandoc.Readers.LaTeX.bracedFilename
 * @type {Parser<string>}
 */
function bracedFilename(ctx) {
  const t = braced(ctx);
  if (t === FAIL) return FAIL;
  return removeDoubleQuotes(
    strip(untokenize(t.filter((x) => !isCommentTok(x)))),
  );
}

/**
 * Braced file names separated by commas, each cleaned as `bracedFilename` does.
 *
 * @see Text.Pandoc.Readers.LaTeX.include
 * @see Text.Pandoc.Readers.LaTeX.usepackage
 * @type {Parser<string[]>}
 */
function bracedFilenames(ctx) {
  const t = braced(ctx);
  if (t === FAIL) return FAIL;
  return untokenize(t.filter((x) => !isCommentTok(x)))
    .split(',')
    .map((f) => removeDoubleQuotes(strip(f)));
}

/**
 * A file's text as Pandoc decodes it: its byte order mark and carriage returns
 * dropped.
 *
 * @see Text.Pandoc.UTF8.toText
 * @param {string} t
 * @returns {string}
 */
const toText = (t) => t.replace(/^﻿/, '').replaceAll('\r', '');

/**
 * A file's text: one `filecontents` gave, else the first found in the
 * directories `TEXINPUTS` names, the current one by default; null for none.
 *
 * @see Text.Pandoc.Readers.LaTeX.readFileFromTexinputs
 * @see Text.Pandoc.Class.PandocMonad.readFileFromDirs
 * @param {Context} ctx
 * @param {string} fp
 * @returns {string | null}
 */
function readFileFromTexinputs(ctx, fp) {
  const given = ctx.state.s.fileContents.get(fp);
  if (given !== undefined) return given;
  const { host } = ctx.common;
  const dirs = (host.env('TEXINPUTS') ?? '')
    .split(':')
    .map((t) => (t === '' ? '.' : t));
  for (const dir of dirs) {
    const text = host.readFile(joinPath(dir, fp));
    if (text !== null) return toText(text);
  }
  return null;
}

/**
 * A file's tokens, read in at `at`: from that file, spanning nothing there, as
 * an expansion does. A file including itself while it is read is a loop.
 *
 * @see Text.Pandoc.Readers.LaTeX.getIncludedToks
 * @param {Context} ctx
 * @param {string} f
 * @param {number} at
 * @returns {Tok[]}
 */
function getIncludedToks(ctx, f, at) {
  if (ctx.state.s.containers.includes(f)) {
    throw new Error(`Include file loop at offset ${ctx.state.at}`);
  }
  updateLaTeXState(ctx, { containers: [f, ...ctx.state.s.containers] });
  // Pandoc warns of a file it cannot load (`CouldNotLoadIncludeFile`).
  const contents = readFileFromTexinputs(ctx, f) ?? '';
  updateLaTeXState(ctx, { containers: ctx.state.s.containers.slice(1) });
  return [...tokenize(contents)].map((t) => ({
    ...t,
    source: f,
    start: at,
    end: at,
  }));
}

/**
 * A file's tokens before the input, where it is.
 *
 * @see Text.Pandoc.Readers.LaTeX.insertIncluded
 * @param {Context} ctx
 * @param {string} f
 */
function insertIncluded(ctx, f) {
  const toks = getIncludedToks(ctx, f, ctx.state.at);
  setInput(ctx, prepend(toks, ctx.state.input), false);
}

/**
 * Options, each read as inlines for what it changes of the state.
 *
 * @see Text.Pandoc.Readers.LaTeX.include
 * @see Text.Pandoc.Readers.LaTeX.usepackage
 * @see Text.Pandoc.Readers.LaTeX.doSubfile
 * @type {Parser<undefined>}
 */
const skipOpts = skipMany((ctx) => opt(ctx));

/**
 * `\input{a,b}` or `\include{a}`: the files read in its place, `.tex` added
 * where the extension is not one it takes.
 *
 * @see Text.Pandoc.Readers.LaTeX.include
 * @param {string} name
 * @returns {Parser<[]>}
 */
function include(name) {
  const isAllowed =
    name === 'include'
      ? (ext) => ext === '.tex'
      : name === 'input'
        ? (ext) => ext !== ''
        : () => false;
  return (ctx) => {
    if (skipOpts(ctx) === FAIL) return FAIL;
    const fs = bracedFilenames(ctx);
    if (fs === FAIL) return FAIL;
    for (const f of fs)
      insertIncluded(ctx, ensureExtension(isAllowed, '.tex', f));
    return [];
  };
}

/**
 * The command raw where `raw_tex` is on, else `fallback`.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawBlockOr
 * @param {string} name
 * @param {BlockCommand} fallback
 * @returns {BlockCommand}
 */
function rawBlockOr(name, fallback) {
  const raw = getRawCommand(name, `\\${name}`);
  return (ctx, start) => {
    if (!enabled(ctx, 'raw_tex')) return fallback(ctx, start);
    const t = raw(ctx);
    return t === FAIL ? FAIL : B.rawBlock('latex', t, start, ctx.state.at);
  };
}

/**
 * `\subfile{f}`: the file's blocks, to its end.
 *
 * @see Text.Pandoc.Readers.LaTeX.doSubfile
 * @type {Parser<Blocks>}
 */
function doSubfile(ctx) {
  if (skipOpts(ctx) === FAIL) return FAIL;
  const f = bracedFilename(ctx);
  if (f === FAIL) return FAIL;
  const { input, expanded } = ctx.state;
  setInput(ctx, null, false);
  insertIncluded(
    ctx,
    ensureExtension((ext) => ext !== '', '.tex', f),
  );
  const bs = blocks(ctx);
  if (bs === FAIL || ctx.state.input !== null) return FAIL;
  setInput(ctx, input, expanded);
  return bs;
}

/**
 * `\usepackage{p}`: a local `p.sty` read for its macros.
 *
 * @see Text.Pandoc.Readers.LaTeX.usepackage
 * @type {Parser<[]>}
 */
function usepackage(ctx) {
  if (skipOpts(ctx) === FAIL) return FAIL;
  const fs = bracedFilenames(ctx);
  if (fs === FAIL) return FAIL;
  for (const f of fs) {
    const sty = ensureExtension((ext) => ext === '.sty', '.sty', f);
    const ts = getIncludedToks(ctx, sty, ctx.state.at);
    // Pandoc warns of a package it cannot read to its end
    // (`CouldNotParseIncludeFile`).
    if (parseFromToks(blocks, ts)(ctx) === FAIL) return FAIL;
  }
  return [];
}

const IMAGE_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.mps',
  '.jpeg',
  '.jbig2',
  '.jb2',
];
const RELATIVE_UNITS = new Set(['\\textwidth', '\\linewidth', '\\textheight']);

/**
 * An image of `src`: its width and height, relative ones as percentages, and
 * its alt text; an extension found for it where it has none.
 *
 * @see Text.Pandoc.Readers.LaTeX.mkImage
 * @param {Context} ctx
 * @param {KeyVals} options
 * @param {string} src
 * @param {number} start
 * @returns {Inlines}
 */
function mkImage(ctx, options, src, start) {
  /** @returns {[string, string]} */
  const replaceRelative = ([k, v]) => {
    const nu = numUnit(v);
    return nu !== null && RELATIVE_UNITS.has(nu[1])
      ? [k, `${showFl(nu[0] * 100)}%`]
      : [k, v];
  };
  const kvs = options
    .filter(([k]) => k === 'width' || k === 'height')
    .map(replaceRelative);
  const altText = options.find(([k]) => k === 'alt')?.[1] ?? 'image';
  const { defaultImageExtension } = ctx.state.s.options;
  let src2 = src;
  if (takeExtension(src) === '') {
    if (defaultImageExtension !== '') {
      src2 = addExtension(src, defaultImageExtension);
    } else {
      const exts = [
        ...IMAGE_EXTENSIONS,
        ...IMAGE_EXTENSIONS.map((e) => e.toUpperCase()),
      ];
      const found = exts
        .map((e) => addExtension(src, e))
        .find((s2) => ctx.common.host.fileExists(s2));
      if (found !== undefined) src2 = found;
    }
  }
  const end = ctx.state.at;
  return B.imageWith(
    ['', [], kvs],
    src2,
    '',
    B.str(altText, start, start),
    start,
    end,
  );
}

/**
 * An image's options, none by default.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @type {Parser<KeyVals>}
 */
const imageOptions = option([], keyvals);

/**
 * `\includegraphics[options]{file}`, and `\includesvg`.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines | typeof FAIL}
 */
function includegraphics(ctx, start) {
  const options = imageOptions(ctx);
  if (options === FAIL) return FAIL;
  const src = bracedFilename(ctx);
  if (src === FAIL) return FAIL;
  return mkImage(ctx, options, unescapeURL(src), start);
}

/**
 * `\today`: the date, as the host's clock gives it.
 *
 * @see Text.Pandoc.Readers.LaTeX.today
 * @param {Context} ctx
 * @param {number} start
 * @returns {Inlines}
 */
function today(ctx, start) {
  const d = ctx.common.host.now();
  const pad = (n, w) => String(n).padStart(w, '0');
  const t = `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;
  return B.str(t, start, ctx.state.at);
}

/**
 * `\inputminted{language}{file}`: the file as code.
 *
 * @see Text.Pandoc.Readers.LaTeX.inputMinted
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function inputMinted(ctx, start) {
  const attr = mintedAttr(ctx);
  if (attr === FAIL) return FAIL;
  const f = braced(ctx);
  if (f === FAIL) return FAIL;
  // Pandoc warns of a file it cannot load (`CouldNotLoadIncludeFile`).
  const code =
    readFileFromTexinputs(ctx, untokenize(f).replaceAll('"', '')) ?? '';
  return B.codeBlockWith(attr, code, start, ctx.state.at);
}

/**
 * `\lstinputlisting[options]{file}`: the file, or the lines `firstline`
 * to `lastline` of it, as code; in the language its extension gives
 * where the options give none.
 *
 * @see Text.Pandoc.Readers.LaTeX.inputListing
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function inputListing(ctx, start) {
  const options = optionalKeyvals(ctx);
  if (options === FAIL) return FAIL;
  const ft = braced(ctx);
  if (ft === FAIL) return FAIL;
  const f = untokenize(ft).replaceAll('"', '');
  // Pandoc warns of a file it cannot load (`CouldNotLoadIncludeFile`).
  const text = readFileFromTexinputs(ctx, f);
  // Haskell's `T.lines`.
  const codeLines =
    text === null || text === '' ? [] : text.replace(/\n$/, '').split('\n');
  const [ident, classes, kvs] = parseListingsOptions(options);
  const byExtension =
    listingsLanguage(options) === null
      ? languagesByExtension(takeExtension(f)).slice(0, 1)
      : [];
  const lookup = (k) => options.find(([key]) => key === k)?.[1];
  const firstline = safeReadInt(lookup('firstline') ?? '') ?? 1;
  const lastline = safeReadInt(lookup('lastline') ?? '') ?? codeLines.length;
  const take = Math.max(0, 1 + lastline - firstline);
  const code = codeLines
    .slice(Math.max(0, firstline - 1))
    .slice(0, take)
    .join('\n');
  /** @type {Attr} */
  const attr = [ident, [...byExtension, ...classes], kvs];
  return B.codeBlockWith(attr, code, start, ctx.state.at);
}

/**
 * The directories `\graphicspath` lists, each in its own braces.
 *
 * @see Text.Pandoc.Readers.LaTeX.graphicsPath
 * @type {Parser<string[]>}
 */
const graphicsDirs = (ctx) => {
  if (bgroup(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
  return manyTill((c) => {
    const t = braced(c);
    return t === FAIL || spaces(c) === FAIL ? FAIL : untokenize(t);
  }, egroup)(ctx);
};

/**
 * `\graphicspath{{dir/}…}`: directories added to the resource path.
 *
 * @see Text.Pandoc.Readers.LaTeX.graphicsPath
 * @type {Parser<[]>}
 */
function graphicsPath(ctx) {
  const ps = graphicsDirs(ctx);
  if (ps === FAIL) return FAIL;
  ctx.common.resourcePath = [...ctx.common.resourcePath, ...ps];
  return [];
}

/** @type {Attr} */
const UNNUMBERED = ['', ['unnumbered'], []];

/**
 * Inline commands, by name. Haskell's `M.unions` keeps the first map's entry
 * for a name: each map here overrides those before it.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @see Text.Pandoc.Readers.LaTeX.latexEnv
 * @type {Map<string, Command>}
 */
const INLINE_COMMANDS = new Map([
  ...REST_COMMANDS,
  ...biblatexInlineCommands(tok),
  ...inlineLanguageCommands(tok),
  ...enquoteCommands(tok),
  ...charCommands,
  ...verbCommands,
  ...nameCommands,
  ...refCommands,
  ...acronymCommands,
  ...siunitxCommands(tok),
  ...citationCommands(inline),
  ...miscCommands,
  ...MESSAGE_COMMANDS.map(
    /** @returns {[string, Command]} */ ([name, n]) => [
      name,
      discarding(count(n, braced)),
    ],
  ),
  ...accentCommands(tok),
]);

/**
 * A command: the math to the command `close`, made into inlines by `f`.
 *
 * @see Text.Pandoc.Readers.LaTeX.inlineCommands
 * @param {string} close
 * @param {(t: string, start: number, end: number) => Inlines} f
 * @returns {Command}
 */
function mathUntil(close, f) {
  const p = withMathMode(manyTill(anyTok, controlSeq(close)));
  return (ctx, start) => {
    const toks = p(ctx);
    return toks === FAIL ? FAIL : f(untokenize(toks), start, ctx.state.at);
  };
}

/**
 * Block commands, by name.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @see Text.Pandoc.Readers.LaTeX.latexEnv
 * @type {Map<string, BlockCommand>}
 */
const BLOCK_COMMANDS = new Map([
  [
    'newcolumntype',
    packageDefinition(
      'newcolumntype',
      inTurn(definitionArg, skipopts, definitionArg),
    ),
  ],
  .../** @type {typeof TEXT_FONTS} */ ([
    ['texttt', code],
    ['underline', B.underline],
    ...TEXT_FONTS,
  ]).map(
    /** @returns {[string, BlockCommand]} */ ([name, f]) => [
      name,
      fontBlocks(f),
    ],
  ),
  ...['tcolorbox', 'tcbox', 'tcblisting', 'tcbinputlisting']
    .flatMap((box) => [`new${box}`, `renew${box}`])
    .map(
      /** @returns {[string, BlockCommand]} */ (name) => [
        name,
        packageDefinition(name, tcolorboxDefinition),
      ],
    ),
  ['par', (ctx) => (skipopts(ctx) === FAIL ? FAIL : [])],
  ['addtocounter', addtocounter],
  ['parbox', parbox],
  [
    'vbox',
    (ctx) =>
      notFollowedBy(vboxInlines)(ctx) === FAIL ? FAIL : hboxBlocks(ctx),
  ],
  ['hbox', hboxBlocks],
  ['mbox', hboxBlocks],
  ...BOXES.map(
    /** @returns {[string, BlockCommand]} */ ([name, args]) => [
      name,
      boxed(args, boxBlocks),
    ],
  ),
  ['title', metaTokOr('title', groupedInlines)],
  ['subtitle', metaTok('subtitle')],
  ['author', skipping(authors)],
  // `\and` separates institutes, as in the aa and llncs classes.
  ['institute', skipping(andList('institute'))],
  // -- in letter class, temp. store address & sig as title, author
  // `\and` may separate its affiliations, and it may hold blocks.
  ['address', metaTokOr('address', tokWith(alt(inline, andBreak)))],
  ['signature', skipping(authors)],
  ['date', metaTokOr('date', tok)],
  ['newtheorem', newtheorem(true)],
  ['newtheorem*', newtheorem(false)],
  ['theoremstyle', theoremstyle],
  // KOMA-Script metadata commands
  ['extratitle', metaTok('extratitle')],
  ['frontispiece', metaTok('frontispiece')],
  ['titlehead', metaTok('titlehead')],
  ['subject', metaTok('subject')],
  ['publishers', metaTok('publishers')],
  ['uppertitleback', metaTok('uppertitleback')],
  ['lowertitleback', metaTok('lowertitleback')],
  ['dedication', metaTok('dedication')],
  // sectioning
  ['part', section(nullAttr, -1)],
  ['part*', section(UNNUMBERED, -1)],
  ['chapter', section(nullAttr, 0)],
  ['chapter*', section(UNNUMBERED, 0)],
  ['section', section(nullAttr, 1)],
  ['section*', section(UNNUMBERED, 1)],
  ['subsection', section(nullAttr, 2)],
  ['subsection*', section(UNNUMBERED, 2)],
  ['subsubsection', section(nullAttr, 3)],
  ['subsubsection*', section(UNNUMBERED, 3)],
  ['paragraph', section(nullAttr, 4)],
  ['paragraph*', section(UNNUMBERED, 4)],
  ['subparagraph', section(nullAttr, 5)],
  ['subparagraph*', section(UNNUMBERED, 5)],
  ['minisec', section(['', ['unnumbered', 'unlisted'], []], 6)], // from KOMA
  // beamer slides
  ['frametitle', section(nullAttr, 3)],
  ['framesubtitle', section(nullAttr, 4)],
  // letters
  ['opening', centered],
  [
    'closing',
    (ctx, start) => (skipopts(ctx) === FAIL ? FAIL : closing(ctx, start)),
  ],
  // memoir
  ['plainbreak', bracedRule(1)],
  ['plainbreak*', bracedRule(1)],
  ['fancybreak', bracedRule(1)],
  ['fancybreak*', bracedRule(1)],
  ['plainfancybreak', bracedRule(3)],
  ['plainfancybreak*', bracedRule(3)],
  ['pfbreak', bracedRule(0)],
  ['pfbreak*', bracedRule(0)],
  //
  [
    'hrule',
    (ctx, start) =>
      ruleSpecs(ctx) === FAIL ? FAIL : B.horizontalRule(start, ctx.state.at),
  ],
  ['rule', rule],
  ['item', looseItem],
  [
    'documentclass',
    (ctx) =>
      skipopts(ctx) === FAIL || braced(ctx) === FAIL ? FAIL : preamble(ctx),
  ],
  ['centerline', centerline],
  [
    'caption',
    discarding(
      setCaption(
        (ctx) => block(ctx),
        (ctx) => inline(ctx),
      ),
    ),
  ],
  ['bibliography', bibliography],
  ['addbibresource', bibliography],
  ['endinput', skipSameFileToks],
  // includes
  ['lstinputlisting', inputListing],
  ['inputminted', inputMinted],
  ['graphicspath', graphicsPath],
  // polyglossia
  ['setdefaultlanguage', setDefaultLanguage],
  ['setmainlanguage', setDefaultLanguage],
  // hyperlink
  ['hypertarget', hypertargetBlock],
  // LaTeX colors
  ['textcolor', coloredBlock('color')],
  ['colorbox', coloredBlock('background-color')],
  // csquotes
  ['blockquote', blockquote(false, null)],
  ['blockcquote', blockquote(true, null)],
  ['foreignblockquote', foreignBlockquote(false)],
  ['foreignblockcquote', foreignBlockquote(true)],
  ['hyphenblockquote', foreignBlockquote(false)],
  ['hyphenblockcquote', foreignBlockquote(true)],
  // include
  ['include', rawBlockOr('include', include('include'))],
  ['input', rawBlockOr('input', include('input'))],
  ['expandableinput', rawBlockOr('expandableinput', include('input'))],
  ['subfile', rawBlockOr('subfile', doSubfile)],
  ['usepackage', rawBlockOr('usepackage', usepackage)],
  // LaTeX3 conveniences, parsed and ignored:
  ['ExplSyntaxOn', () => []],
  ['ExplSyntaxOff', () => []],
  ['ShowCommand', discarding(withVerbatimMode(spacesThenControlSeq))],
  ['ShowEnvironment', discarding(braced)],
  ['DeclareKeys', discarding(optsThenBraced)],
  ['DeclareUnknownKeyHandler', discarding(optsThenBraced)],
  ['ProcessKeyOptions', discarding(skipopts)],
  ['SetKeys', discarding(optsThenBraced)],
  // LaTeX3 case changing
  ['DeclareUppercaseExclusions', declareCaseExclusions('upper')],
  ['DeclareLowercaseExclusions', declareCaseExclusions('lower')],
  ['DeclareTitlecaseExclusions', declareCaseExclusions('title')],
  ['AddToNoCaseChangeList', discarding(braced)],
  [
    'DeclareCaseChangeEquivalent',
    discarding((ctx) =>
      withVerbatimMode(spacesThenControlSeq)(ctx) === FAIL ? FAIL : braced(ctx),
    ),
  ],
  ['DeclareUppercaseMapping', discarding(optsThenTwoBraced)],
  ['DeclareLowercaseMapping', discarding(optsThenTwoBraced)],
  ['DeclareTitlecaseMapping', discarding(optsThenTwoBraced)],
  // epigraph package
  ['epigraph', epigraph],
  // alignment
  ['raggedright', () => []],
  // etoolbox
  ['newtoggle', newToggle],
  ['toggletrue', setToggle(true)],
  ['togglefalse', setToggle(false)],
  ['iftoggle', attempt((ctx) => (ifToggle(ctx) === FAIL ? FAIL : block(ctx)))],
]);

/**
 * Environments, by name: each reads what follows `\begin{name}`, which starts
 * at `start`.
 *
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @see Text.Pandoc.Readers.LaTeX.latexEnv
 * @type {Map<string, BlockCommand>}
 */
const ENVIRONMENTS = new Map([
  ['document', documentEnv],
  ['abstract', abstractEnv],
  ['sloppypar', envOf('sloppypar', (ils) => ils)],
  ['letter', (ctx) => env('letter', letterContents)(ctx)],
  ['minipage', minipage],
  ['adjustbox', adjustbox],
  ['figure', (ctx, start) => figureEnv('figure', false)(ctx, start)],
  ['figure*', (ctx, start) => figureEnv('figure*', false)(ctx, start)],
  ['subfigure', (ctx, start) => figureEnv('subfigure', true)(ctx, start)],
  [
    'center',
    envOf('center', (bs, start, end) =>
      B.divWith(['', ['center'], []], bs, start, end),
    ),
  ],
  ['quote', envOf('quote', B.blockQuote)],
  ['quotation', envOf('quotation', B.blockQuote)],
  ['verse', envOf('verse', B.blockQuote)],
  [
    'itemize',
    (ctx, start) => listOf('itemize', B.bulletList, item)(ctx, start),
  ],
  [
    'description',
    (ctx, start) =>
      listOf('description', B.definitionList, descItem)(ctx, start),
  ],
  ['enumerate', (ctx, start) => orderedListEnv(ctx, start)],
  ['alltt', envOf('alltt', (bs) => alltt(bs))],
  [
    'code',
    (ctx, start) => {
      if (!enabled(ctx, 'literate_haskell')) return FAIL;
      const code = verbEnv('code')(ctx);
      if (code === FAIL) return FAIL;
      /** @type {Attr} */
      const attr = ['', ['haskell', 'literate'], []];
      return B.codeBlockWith(attr, code, start, ctx.state.at);
    },
  ],
  ['comment', (ctx) => (verbEnv('comment')(ctx) === FAIL ? FAIL : [])],
  [
    'verbatim',
    (ctx, start) => {
      const code = verbEnv('verbatim')(ctx);
      return code === FAIL ? FAIL : B.codeBlock(code, start, ctx.state.at);
    },
  ],
  ['Verbatim', (ctx, start) => fancyverbEnv('Verbatim')(ctx, start)],
  ['BVerbatim', (ctx, start) => fancyverbEnv('BVerbatim')(ctx, start)],
  ['lstlisting', (ctx, start) => lstlisting(ctx, start)],
  ['minted', (ctx, start) => minted(ctx, start)],
  ['obeylines', (ctx, start) => obeylines(ctx, start)],
  ['tikzpicture', (ctx, start) => rawVerbEnv('tikzpicture', start)(ctx)],
  ['tikzcd', (ctx, start) => rawVerbEnv('tikzcd', start)(ctx)],
  ['lilypond', (ctx, start) => rawVerbEnv('lilypond', start)(ctx)],
  ['ly', (ctx, start) => rawVerbEnv('ly', start)(ctx)],
  // amsthm
  ['proof', proof(blocks, opt)],
  // other
  [
    'CSLReferences',
    (ctx) =>
      braced(ctx) === FAIL || braced(ctx) === FAIL
        ? FAIL
        : env('CSLReferences', blocks)(ctx),
  ],
  ['otherlanguage', otherlanguageEnv],
  // Haskell's `M.union` keeps the table environments' entries.
  ...tableEnvironments(
    (ctx) => block(ctx),
    (ctx) => inline(ctx),
  ),
]);

/**
 * A metadata command: its argument's inlines, as `p` reads them, into the
 * metadata at `field`, else its blocks.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @param {string} field
 * @param {Parser<Inlines>} p
 * @returns {Parser<[]>}
 */
function metaTokOr(field, p) {
  return alt(
    /** @type {Parser<[]>} */ (ctx) => {
      if (skipopts(ctx) === FAIL) return FAIL;
      const ils = p(ctx);
      if (ils === FAIL) return FAIL;
      addMeta(ctx, field, B.metaInlines(ils));
      return [];
    },
    /** @type {Parser<[]>} */ (ctx) => {
      const bs = groupedBlock(ctx);
      if (bs === FAIL) return FAIL;
      addMeta(ctx, field, B.metaBlocks(bs));
      return [];
    },
  );
}

/**
 * A package's definition command: raw where `raw_tex` is on, else nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.packageDefinition
 * @param {string} name
 * @param {Parser<unknown>} args
 * @returns {BlockCommand}
 */
function packageDefinition(name, args) {
  return (ctx, start) => {
    const r = withRaw(args)(ctx);
    if (r === FAIL) return FAIL;
    if (!enabled(ctx, 'raw_tex')) return [];
    const raw = `\\${name}${untokenize(r[1])}`;
    return B.rawBlock('latex', raw, start, ctx.state.at);
  };
}

/**
 * A definition's braced argument, spaces before it.
 *
 * @see Text.Pandoc.Readers.LaTeX.definitionArg
 * @type {Parser<Tok[]>}
 */
function definitionArg(ctx) {
  return spaces(ctx) === FAIL ? FAIL : braced(ctx);
}

/**
 * The arguments of `\newtcolorbox` and its kin:
 * `[init options]{name}[number of arguments][default]{options}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.tcolorboxDefinition
 * @type {Parser<undefined>}
 */
function tcolorboxDefinition(ctx) {
  return inTurn(skipopts, definitionArg, skipopts, definitionArg)(ctx);
}

/**
 * `\centerline{…}`: a centered div of its blocks, or a paragraph.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function centerline(ctx, start) {
  if (skipopts(ctx) === FAIL) return FAIL;
  return alt(
    (/** @type {Context} */ c) => {
      const bs = hboxBlocks(c);
      if (bs === FAIL) return FAIL;
      return B.divWith(['', ['center'], []], bs, start, c.state.at);
    },
    (/** @type {Context} */ c) => centered(c, start),
  )(ctx);
}

/**
 * A metadata command: its argument's inlines into the metadata at `field`.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @param {string} field
 * @returns {Parser<[]>}
 */
function metaTok(field) {
  return (ctx) => {
    if (skipopts(ctx) === FAIL) return FAIL;
    const ils = tok(ctx);
    if (ils === FAIL) return FAIL;
    addMeta(ctx, field, B.metaInlines(ils));
    return [];
  };
}

/**
 * `\and` as a line break.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @type {Parser<Inlines>}
 */
function andBreak(ctx) {
  const t = controlSeq('and')(ctx);
  return t === FAIL ? FAIL : B.linebreak(t.start, t.end);
}

/**
 * `\author{A \and B}`: the authors into the metadata.
 *
 * @see Text.Pandoc.Readers.LaTeX.authors
 * @type {Parser<[]>}
 */
function authors(ctx) {
  return andList('author')(ctx);
}

/**
 * A group's parts between `\and`s, each one's blocks squashed into inlines,
 * into the metadata at `field` as a list.
 *
 * @see Text.Pandoc.Readers.LaTeX.andList
 * @param {string} field
 * @returns {Parser<[]>}
 */
function andList(field) {
  const and = controlSeq('and');
  const notAnd = notFollowedBy(and);
  const partBlocks = many1((/** @type {Context} */ ctx) =>
    notAnd(ctx) === FAIL ? FAIL : block(ctx),
  );
  const onePart = (ctx) => {
    const bs = partBlocks(ctx);
    return bs === FAIL ? FAIL : blocksToInlines(bs.flat());
  };
  return attempt((ctx) => {
    if (bgroup(ctx) === FAIL) return FAIL;
    const parts = sepBy(onePart, and)(ctx);
    if (parts === FAIL || egroup(ctx) === FAIL) return FAIL;
    const value = {
      t: 'MetaList',
      c: parts.map((p) => B.metaInlines(B.trimInlines(p))),
    };
    addMeta(ctx, field, value);
    return [];
  });
}

/**
 * An item outside a list: nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.looseItem
 * @type {Parser<[]>}
 */
function looseItem(ctx) {
  if (ctx.state.s.inListItem) return FAIL;
  return skipopts(ctx) === FAIL ? FAIL : [];
}

/**
 * `\epigraph{quote}{source}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.epigraph
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function epigraph(ctx, start) {
  const p1 = groupedBlock(ctx);
  if (p1 === FAIL) return FAIL;
  const p2 = groupedBlock(ctx);
  if (p2 === FAIL) return FAIL;
  return B.divWith(['', ['epigraph'], []], [...p1, ...p2], start, ctx.state.at);
}

/**
 * A `\label` right after a heading: its name.
 *
 * @see Text.Pandoc.Readers.LaTeX.section
 * @type {Parser<string>}
 */
const sectionLabel = attempt((ctx) => {
  if (spaces(ctx) === FAIL || controlSeq('label')(ctx) === FAIL) return FAIL;
  if (skipopts(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
  const t = braced(ctx);
  return t === FAIL ? FAIL : untokenize(t);
});

/**
 * A sectioning command at level `lvl`: numbered unless `unnumbered`, its number
 * the label's text, which follows it or is its identifier.
 *
 * @see Text.Pandoc.Readers.LaTeX.section
 * @param {Attr} attr
 * @param {number} lvl
 * @returns {BlockCommand}
 */
function section([ident, classes, kvs], lvl) {
  return (ctx, start) => {
    if (skipopts(ctx) === FAIL) return FAIL;
    const contents = groupedInlines(ctx);
    if (contents === FAIL) return FAIL;
    const lab = option(ident, sectionLabel)(ctx);
    if (lab === FAIL) return FAIL;
    if (lvl === 0) updateLaTeXState(ctx, { hasChapters: true });
    if (!classes.includes('unnumbered')) {
      const { lastHeaderNum, hasChapters, labels } = ctx.state.s;
      const num = incrementDottedNum(
        lvl + (hasChapters ? 1 : 0),
        lastHeaderNum,
      );
      updateLaTeXState(ctx, {
        lastHeaderNum: num,
        labels: new Map(labels).set(
          lab,
          B.str(renderDottedNum(num), start, start),
        ),
      });
    }
    const attr = registerHeader(ctx, [lab, classes, kvs], contents);
    return B.headerWith(attr, lvl, contents, start, ctx.state.at);
  };
}

/**
 * A paragraph of an argument, trimmed.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function centered(ctx, start) {
  if (skipopts(ctx) === FAIL) return FAIL;
  const ils = tok(ctx);
  if (ils === FAIL) return FAIL;
  return B.para(B.trimInlines(ils), start, ctx.state.at);
}

/**
 * An author's inlines, where they are blocks of one paragraph; else none.
 *
 * @see Text.Pandoc.Readers.LaTeX.extractInlines
 * @param {{t: string, c: Node[]}} value A `MetaValue`.
 * @returns {Inlines}
 */
function extractInlines(value) {
  if (value.t !== 'MetaBlocks' || value.c.length !== 1) return [];
  const [b] = value.c;
  return b.t === 'Plain' || b.t === 'Para' ? b.c : [];
}

/**
 * A letter's `\closing{…}`, the authors' signatures after it.
 *
 * @see Text.Pandoc.Readers.LaTeX.closing
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function closing(ctx, start) {
  const contents = tok(ctx);
  if (contents === FAIL) return FAIL;
  const end = ctx.state.at;
  const author = ctx.state.s.meta.author;
  let sigs = [];
  if (author?.t === 'MetaList') {
    const lines = author.c
      .map(extractInlines)
      .flatMap((x, k) =>
        k === 0 ? x : [new Node('LineBreak', undefined, end, end), ...x],
      );
    // Made from the metadata: no text here.
    sigs = mapSpans(
      B.para(B.trimInlines(lines), end, end),
      () => end,
      () => end,
    );
  }
  return [...B.para(B.trimInlines(contents), start, end), ...sigs];
}

/**
 * `\parbox[pos]{width}{…}`: its blocks, read as outside a table cell.
 *
 * @see Text.Pandoc.Readers.LaTeX.parbox
 * @type {Parser<Blocks>}
 */
function parbox(ctx) {
  return attempt((/** @type {Context} */ c) =>
    optsThenBraced(c) === FAIL ? FAIL : blockGroup(c),
  )(ctx);
}

/**
 * `\rule[raise]{width}{thickness}`: a horizontal rule, but of width 0,
 * which fixes spacing.
 *
 * @see Text.Pandoc.Readers.LaTeX.rule
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function rule(ctx, start) {
  if (skipopts(ctx) === FAIL) return FAIL;
  const w = tok(ctx);
  if (w === FAIL) return FAIL;
  const width = (/^[0-9.]*/.exec(stringify(w)) ?? [''])[0];
  if (tok(ctx) === FAIL) return FAIL;
  // 0-width rules are used to fix spacing issues: Haskell's `read` of a
  // `Double`.
  const zero = /^[0-9]+(\.[0-9]+)?$/.test(width) && Number(width) === 0;
  return zero ? [] : B.horizontalRule(start, ctx.state.at);
}

/**
 * A horizontal rule after `n` braced arguments: memoir's breaks.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @param {number} n
 * @returns {BlockCommand}
 */
function bracedRule(n) {
  return (ctx, start) => {
    for (let k = 0; k < n; k++) if (braced(ctx) === FAIL) return FAIL;
    return B.horizontalRule(start, ctx.state.at);
  };
}

/**
 * A file name with `ext` in place of its extension, or added where it has none.
 *
 * @see System.FilePath.Posix.replaceExtension
 * @param {string} path
 * @param {string} ext Without its dot.
 * @returns {string}
 */
function replaceExtension(path, ext) {
  const slash = path.lastIndexOf('/');
  const dot = path.lastIndexOf('.');
  const base = dot > slash ? path.slice(0, dot) : path;
  return `${base}.${ext}`;
}

/**
 * The bibliography files `t` lists between commas, each as `.bib`.
 *
 * @see Text.Pandoc.Readers.LaTeX.splitBibs
 * @param {string} t
 * @returns {Inlines[]}
 */
const splitBibs = (t) =>
  splitTextBy((c) => c === ',', t).map((x) =>
    B.str(replaceExtension(trim(x), 'bib')),
  );

/**
 * `\bibliography{a,b}` and `\addbibresource{…}`: the files in the metadata.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @type {Parser<[]>}
 */
function bibliography(ctx) {
  if (skipopts(ctx) === FAIL) return FAIL;
  const t = braced(ctx);
  if (t === FAIL) return FAIL;
  const bibs = splitBibs(untokenize(t)).map((x) => B.metaInlines(x));
  addMeta(ctx, 'bibliography', { t: 'MetaList', c: bibs });
  return [];
}

/**
 * `\endinput`: the rest of the file it is in skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.skipSameFileToks
 * @type {Parser<[]>}
 */
function skipSameFileToks(ctx) {
  const source = ctx.state.input?.tok.source;
  const infile = satisfyTok((t) => t.source === source);
  return skipMany(infile)(ctx) === FAIL ? FAIL : [];
}

/**
 * `\hypertarget{name}{…}`: a div with the name for identifier, or the
 * section it holds, named so already.
 *
 * @see Text.Pandoc.Readers.LaTeX.hypertargetBlock
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function hypertargetBlock(ctx, start) {
  return attempt((/** @type {Context} */ c) => {
    const ref = braced(c);
    if (ref === FAIL) return FAIL;
    const name = untokenize(ref);
    const bs = groupedBlock(c);
    if (bs === FAIL) return FAIL;
    const [h] = bs;
    if (
      bs.length === 1 &&
      h.t === 'Header' &&
      h.c[0] === 1 &&
      h.c[1][0] === name
    ) {
      return bs;
    }
    return B.divWith([name, [], []], bs, start, c.state.at);
  })(ctx);
}

/**
 * A div styled `stylename: color`, its argument blocks, not inlines.
 *
 * @see Text.Pandoc.Readers.LaTeX.coloredBlock
 * @param {string} stylename
 * @returns {BlockCommand}
 */
function coloredBlock(stylename) {
  const notInlines = notFollowedBy(groupedInlines);
  return (ctx, start) =>
    attempt((/** @type {Context} */ c) => {
      if (skipopts(c) === FAIL) return FAIL;
      const color = braced(c);
      if (color === FAIL || notInlines(c) === FAIL) return FAIL;
      const bs = groupedBlock(c);
      if (bs === FAIL) return FAIL;
      /** @type {Attr} */
      const attr = ['', [], [['style', `${stylename}: ${untokenize(color)}`]]];
      return B.divWith(attr, bs, start, c.state.at);
    })(ctx);
}

/**
 * Fail before `\begin{document}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.preamble
 * @type {Parser<undefined>}
 */
const notDocument = notFollowedBy(begin_('document'));

/**
 * What precedes `\begin{document}`: macro definitions, and file contents,
 * read; the rest skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.preamble
 * @type {Parser<Blocks>}
 */
function preamble(ctx) {
  const preambleBlock = alt(
    (c) => (spaces1(c) === FAIL ? FAIL : []),
    macroDef((t, start, end) => B.rawBlock('latex', t, start, end)),
    filecontents,
    (c) => (blockCommand(c) === FAIL ? FAIL : []),
    // A group left open runs on into the document: its brace is skipped.
    discarding(attempt(braced)),
    (c) => (notDocument(c) === FAIL || anyTok(c) === FAIL ? FAIL : []),
  );
  const bs = many(preambleBlock)(ctx);
  return bs === FAIL ? FAIL : bs.flat();
}

/**
 * `\begin{filecontents}{name}…`: the file's text, kept for `\input`.
 *
 * @see Text.Pandoc.Readers.LaTeX.filecontents
 * @type {Parser<[]>}
 */
function filecontents(ctx) {
  return attempt((/** @type {Context} */ c) => {
    if (controlSeq('begin')(c) === FAIL) return FAIL;
    const nameToks = braced(c);
    if (nameToks === FAIL) return FAIL;
    const name = untokenize(nameToks);
    if (name !== 'filecontents' && name !== 'filecontents*') return FAIL;
    if (skipopts(c) === FAIL) return FAIL;
    const fp = braced(c);
    if (fp === FAIL) return FAIL;
    const txt = verbEnv(name)(c);
    if (txt === FAIL) return FAIL;
    const fileContents = new Map(c.state.s.fileContents).set(
      untokenize(fp),
      txt,
    );
    updateLaTeXState(c, { fileContents });
    return /** @type {[]} */ ([]);
  })(ctx);
}

/**
 * Inlines in brackets, joined.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockquote
 * @type {Parser<Inlines>}
 */
const bracketedInlines = bracketed((ctx) => inline(ctx), B.concat);

/**
 * The punctuation after a block quote, if any.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockquote
 * @type {Parser<undefined>}
 */
const closingPunct = optional(symbolIn('.:;?!'));

/**
 * csquotes' block quote: its blocks, then its citation; in the language
 * `mblang` names where babel knows it.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockquote
 * @param {boolean} cvariant Whether its citation is a cite, not text.
 * @param {string | null} mblang
 * @returns {BlockCommand}
 */
function blockquote(cvariant, mblang) {
  const citation = cites((ctx) => inline(ctx), { t: 'NormalCitation' }, false);
  const optionalText = option(null, (/** @type {Context} */ c) =>
    bracketedInlines(c),
  );
  return (ctx, start) => {
    const from = ctx.state.at;
    let citepar = [];
    if (cvariant) {
      const xs = citation(ctx);
      if (xs === FAIL) return FAIL;
      const to = ctx.state.at;
      citepar = B.para(B.cite(xs, [], from, to), from, to);
    } else {
      const ils = optionalText(ctx);
      if (ils === FAIL) return FAIL;
      if (ils !== null) citepar = B.para(ils, from, ctx.state.at);
    }
    const l = mblang === null ? null : babelLangToBCP47(mblang);
    // The closing punctuation is read and ignored, as Pandoc does.
    if (optionalText(ctx) === FAIL) return FAIL;
    const bs = groupedBlock(ctx);
    if (bs === FAIL || closingPunct(ctx) === FAIL) return FAIL;
    const end = ctx.state.at;
    const inner = [...bs, ...citepar];
    const quoted =
      l === null ? inner : B.divWith(langAttr(l), inner, start, end);
    return B.blockQuote(quoted, start, end);
  };
}

/**
 * A block quote in the language its braced argument names.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommands
 * @param {boolean} cvariant Whether its citation is a cite, not text.
 * @returns {BlockCommand}
 */
function foreignBlockquote(cvariant) {
  return (ctx, start) => {
    const name = braced(ctx);
    if (name === FAIL) return FAIL;
    return blockquote(cvariant, untokenize(name))(ctx, start);
  };
}

/**
 * Whether the command `s` may be a block: read as one, or raw.
 *
 * @see Text.Pandoc.Readers.LaTeX.isBlockCommand
 * @param {string} s
 * @returns {boolean}
 */
const isBlockCommand = (s) => BLOCK_COMMANDS.has(s) || TREAT_AS_BLOCK.has(s);

/**
 * Commands Pandoc does not read, raw as blocks.
 *
 * @see Text.Pandoc.Readers.LaTeX.treatAsBlock
 * @type {Set<string>}
 */
const TREAT_AS_BLOCK = new Set([
  'special',
  'pdfannot',
  'pdfstringdef',
  'bibliographystyle',
  'maketitle',
  'makeindex',
  'makeglossary',
  'addcontentsline',
  'addtocontents',
  // \ignore{} is used conventionally in literate haskell for definitions
  // that are to be processed by the compiler but not printed.
  'ignore',
  'hyperdef',
  'markboth',
  'markright',
  'markleft',
  'hspace',
  'vspace',
  'newpage',
  'clearpage',
  'pagebreak',
  'titleformat',
  'listoffigures',
  'listoftables',
  'write',
]);

/**
 * Whether the command `s` may be an inline: read as one, or raw.
 *
 * @see Text.Pandoc.Readers.LaTeX.isInlineCommand
 * @param {string} s
 * @returns {boolean}
 */
const isInlineCommand = (s) => INLINE_COMMANDS.has(s) || TREAT_AS_INLINE.has(s);

/**
 * Commands Pandoc does not read, raw as inlines, blocks or not.
 *
 * @see Text.Pandoc.Readers.LaTeX.treatAsInline
 * @type {Set<string>}
 */
const TREAT_AS_INLINE = new Set([
  'index',
  'hspace',
  'vspace',
  'noindent',
  'newpage',
  'clearpage',
  'pagebreak',
  'markboth',
  'markright',
  'markleft',
]);

/**
 * The first of `names` `table` holds, else `d`.
 *
 * @see Text.Pandoc.Readers.LaTeX.lookupListDefault
 * @template V, D
 * @param {D} d
 * @param {string[]} names
 * @param {Map<string, V>} table
 * @returns {V | D}
 */
function lookupListDefault(d, names, table) {
  for (const name of names) {
    const p = table.get(name);
    if (p !== undefined) return p;
  }
  return d;
}

/**
 * The star after an inline command's name, or an empty string.
 *
 * @see [Text.Pandoc.Readers.LaTeX.inlineCommand']
 * @type {Parser<string>}
 */
const starAfter = option('', (ctx) =>
  symbol('*')(ctx) === FAIL || sp(ctx) === FAIL ? FAIL : '*',
);

/**
 * A beamer overlay specification after a command, or an empty string.
 *
 * @see [Text.Pandoc.Readers.LaTeX.inlineCommand']
 * @type {Parser<string>}
 */
const overlay = option('', overlaySpecification);

/**
 * The names a command is looked up by: as written, then plain.
 *
 * @see [Text.Pandoc.Readers.LaTeX.inlineCommand']
 * @see Text.Pandoc.Readers.LaTeX.blockCommand
 * @param {string} name
 * @param {string} written With its star, and an inline command's overlay.
 * @returns {string[]}
 */
const namesOf = (name, written) =>
  written === name ? [name] : [written, name];

/**
 * A command not `\begin`, `\end`, `\and` or a group's delimiter: by the table
 * where it has an entry; else, unless it is only a block command, raw where
 * `raw_tex` is on and nothing where it is off.
 *
 * @see [Text.Pandoc.Readers.LaTeX.inlineCommand']
 * @type {Parser<Inlines>}
 */
const inlineCommandPrime = attempt((ctx) => {
  const start = ctx.state.at;
  const cs = anyControlSeq(ctx);
  if (cs === FAIL) return FAIL;
  const { name, text: cmd } = cs;
  if (name === 'begin' || name === 'end' || name === 'and') return FAIL;
  if (isGroupDelimiter(name)) return FAIL;
  const star = [...name].every(isAlphaNum) ? starAfter(ctx) : '';
  if (star === FAIL) return FAIL;
  const ov = overlay(ctx);
  if (ov === FAIL) return FAIL;
  const raw = (c) => {
    if (!(isInlineCommand(name) || !isBlockCommand(name))) return FAIL;
    const rawcommand = getRawCommand(name, cmd + star)(c);
    if (rawcommand === FAIL) return FAIL;
    if (enabled(c, 'raw_tex')) {
      return B.rawInline('latex', rawcommand, start, c.state.at);
    }
    return ignore(c, rawcommand, start);
  };
  const p = lookupListDefault(
    null,
    namesOf(name, name + star + ov),
    INLINE_COMMANDS,
  );
  return p === null ? raw(ctx) : p(ctx, start);
});

/**
 * Commands that open a group.
 *
 * @see Text.Pandoc.Readers.LaTeX.isGroupOpener
 * @type {Set<string>}
 */
const GROUP_OPENERS = new Set(['begingroup', 'bgroup']);

/**
 * Commands that close a group.
 *
 * @see Text.Pandoc.Readers.LaTeX.isGroupCloser
 * @type {Set<string>}
 */
const GROUP_CLOSERS = new Set(['endgroup', 'egroup']);

/**
 * Whether `name` is a command `grouped` reads: skipped as unknown, an opener
 * would leave its closer to end the group around it.
 *
 * @see Text.Pandoc.Readers.LaTeX.isGroupDelimiter
 * @param {string} name
 * @returns {boolean}
 */
const isGroupDelimiter = (name) =>
  GROUP_OPENERS.has(name) || GROUP_CLOSERS.has(name);

/**
 * The name in `{name}`, its tokens next in the input; null where they are not.
 *
 * @see Text.Pandoc.Readers.LaTeX.closedGroupAhead
 * @param {TokList} list
 * @returns {string | null}
 */
function nameInBraces(list) {
  const word = list?.tok.text === '{' ? tail(list) : null;
  const close = word?.tok.type === 'Word' ? tail(word) : null;
  return word !== null && close?.tok.text === '}' ? word.tok.text : null;
}

/**
 * Fail on a `\begingroup` or `\bgroup` nothing closes: the rest of the
 * document would be read again for each. The input is not expanded yet, so
 * an environment that is a macro, a group once expanded, counts as one.
 *
 * @see Text.Pandoc.Readers.LaTeX.closedGroupAhead
 * @type {Parser<undefined>}
 */
function closedGroupAhead(ctx) {
  const first = ctx.state.input;
  if (first?.tok.type !== 'CtrlSeq' || !GROUP_OPENERS.has(first.tok.name)) {
    return undefined;
  }
  const [macros] = ctx.state.s.macros;
  const isMacroEnv = (name) =>
    name !== null && macros.has(name) && macros.has(`end${name}`);
  let open = 1;
  for (let cell = tail(first); cell !== null; cell = tail(cell)) {
    if (cell.tok.type !== 'CtrlSeq') continue;
    const { name } = cell.tok;
    if (GROUP_OPENERS.has(name)) open++;
    else if (GROUP_CLOSERS.has(name)) open--;
    else if (name === 'begin' || name === 'end') {
      if (isMacroEnv(nameInBraces(tail(cell)))) open += name === 'end' ? -1 : 1;
    }
    if (open === 0) return undefined;
  }
  return FAIL;
}

/**
 * A group's delimiter `grouped` could not pair, skipped: TeX reports it and
 * goes on.
 *
 * @see Text.Pandoc.Readers.LaTeX.unmatchedGroupDelimiter
 * @type {Parser<[]>}
 */
const unmatchedGroupDelimiter = discarding(
  satisfyTok((t) => t.type === 'CtrlSeq' && isGroupDelimiter(t.name)),
);

/**
 * A `\start…` command: it may start a raw ConTeXt environment.
 *
 * @see Text.Pandoc.Readers.LaTeX.startCommand
 * @type {Parser<Tok>}
 */
const startCommand = attempt((ctx) => {
  const t = anyControlSeq(ctx);
  return t === FAIL || !t.name.startsWith('start') ? FAIL : t;
});

/**
 * Fail before a `\start…`.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommand
 * @type {Parser<undefined>}
 */
const notStart = notFollowedBy(startCommand);

/**
 * The block commands next, to a `\start…`.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommand
 * @type {Parser<Blocks[]>}
 */
const moreBlockCommands = many((ctx) =>
  notStart(ctx) === FAIL ? FAIL : blockCommand(ctx),
);

/**
 * Succeed before a blank line or a `\start…`: the commands before it are
 * blocks.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommand
 * @type {Parser<Tok | undefined>}
 */
const blockEnds = lookAhead(alt(blankline, startCommand));

/**
 * The star after a block command's name, or an empty string.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommand
 * @type {Parser<string>}
 */
const blockStar = option('', (ctx) =>
  symbol('*')(ctx) === FAIL || sp(ctx) === FAIL ? FAIL : '*',
);

/**
 * A command not `\begin`, `\end` or a group's delimiter, as a block: by the
 * table where it has an entry; else raw where it is a block command, or where
 * it is no inline command and block commands follow it to a blank line or a
 * `\start…` (raw ConTeXt). What is raw is nothing where `raw_tex` is off.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockCommand
 * @type {Parser<Blocks>}
 */
export const blockCommand = attempt((ctx) => {
  const start = ctx.state.at;
  const cs = anyControlSeq(ctx);
  if (cs === FAIL) return FAIL;
  const { name, text: txt } = cs;
  if (name === 'begin' || name === 'end' || isGroupDelimiter(name)) return FAIL;
  const star = blockStar(ctx);
  if (star === FAIL) return FAIL;
  const rawContents = (c) => {
    const rawcontents = getRawCommand(name, txt + star)(c);
    if (rawcontents === FAIL) return FAIL;
    if (enabled(c, 'raw_tex')) {
      return B.rawBlock('latex', rawcontents, start, c.state.at);
    }
    return ignore(c, rawcontents, start);
  };
  const rawDefiniteBlock = (c) =>
    isBlockCommand(name) ? rawContents(c) : FAIL;
  const rawMaybeBlock = attempt((/** @type {Context} */ c) => {
    if (isInlineCommand(name)) return FAIL;
    const curr = rawContents(c);
    if (curr === FAIL) return FAIL;
    const rest = moreBlockCommands(c);
    if (rest === FAIL || blockEnds(c) === FAIL) return FAIL;
    return [...curr, ...rest.flat()];
  });
  const p = lookupListDefault(null, namesOf(name, name + star), BLOCK_COMMANDS);
  return p === null ? alt(rawDefiniteBlock, rawMaybeBlock)(ctx) : p(ctx, start);
});

// ---------------------------------------------------------------------
// Environments

/**
 * An environment's `\begin`, without its name.
 *
 * @see Text.Pandoc.Readers.LaTeX.environment
 * @type {Parser<Tok>}
 */
const begin = controlSeq('begin');

/**
 * `\begin{name}` to `\end{name}`: by the table, else a babel language's or a
 * theorem's, else raw where `raw_tex` is on and a div where it is off; an
 * inline environment is no block.
 *
 * @see Text.Pandoc.Readers.LaTeX.environment
 * @type {Parser<Blocks>}
 */
export const environment = attempt((ctx) => {
  const start = ctx.state.at;
  if (begin(ctx) === FAIL) return FAIL;
  const nameToks = braced(ctx);
  if (nameToks === FAIL) return FAIL;
  const name = untokenize(nameToks);
  const known = ENVIRONMENTS.get(name);
  return alt(
    (c) => (known === undefined ? FAIL : known(c, start)),
    langEnvironment(name, start),
    theoremEnvironment(blocks, inlines, opt, name, start),
    (c) =>
      INLINE_ENVIRONMENTS.has(name)
        ? FAIL
        : alt(attempt(rawEnv(name, start)), rawVerbEnv(name, start))(c),
  )(ctx);
});

/**
 * An environment's blocks made into others by `f`, spanning it all.
 *
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @param {string} name
 * @param {(bs: Blocks, start: number, end: number) => Blocks} f
 * @returns {BlockCommand}
 */
function envOf(name, f) {
  return (ctx, start) => {
    const bs = env(name, blocks)(ctx);
    return bs === FAIL ? FAIL : f(bs, start, ctx.state.at);
  };
}

/**
 * `document`: its blocks; what follows it skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @type {Parser<Blocks>}
 */
function documentEnv(ctx) {
  const bs = env('document', blocks)(ctx);
  return bs === FAIL || skipMany(anyTok)(ctx) === FAIL ? FAIL : bs;
}

/**
 * `abstract`: its blocks into the metadata.
 *
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @type {Parser<[]>}
 */
function abstractEnv(ctx) {
  const bs = env('abstract', blocks)(ctx);
  if (bs === FAIL) return FAIL;
  addMeta(ctx, 'abstract', B.metaBlocks(bs));
  return [];
}

/**
 * `minipage[pos]{width}`: a div of its blocks.
 *
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function minipage(ctx, start) {
  const bs = env('minipage', (c) => {
    if (skipopts(c) === FAIL || spaces(c) === FAIL) return FAIL;
    if (optional(braced)(c) === FAIL || spaces(c) === FAIL) return FAIL;
    return blocks(c);
  })(ctx);
  if (bs === FAIL) return FAIL;
  return B.divWith(['', ['minipage'], []], bs, start, ctx.state.at);
}

/**
 * `adjustbox{options}`: a div of its blocks.
 *
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function adjustbox(ctx, start) {
  const bs = env('adjustbox', boxed([braced], blocks))(ctx);
  if (bs === FAIL) return FAIL;
  return B.divWith(['', ['adjustbox'], []], bs, start, ctx.state.at);
}

/**
 * A letter's blocks, its address before them; the signature comes with
 * `\closing`.
 *
 * @see Text.Pandoc.Readers.LaTeX.letterContents
 * @type {Parser<Blocks>}
 */
function letterContents(ctx) {
  const start = ctx.state.at;
  const bs = blocks(ctx);
  if (bs === FAIL) return FAIL;
  // add signature (author) and address (title)
  const address = ctx.state.s.meta.address;
  const given = address?.t === 'MetaBlocks' ? address.c : [];
  const [b] = given;
  const addr = mapSpans(
    given.length === 1 && b.t === 'Plain' ? B.para(B.trimInlines(b.c)) : given,
    () => start,
    () => start,
  );
  return [...addr, ...bs];
}

/**
 * A figure's image without the caption `image`, a placeholder, and as plain
 * text: the figure has the caption. Any other block as it is.
 *
 * @see [Text.Pandoc.Readers.LaTeX.figure']
 * @param {Node} x
 * @returns {Node}
 */
const dropImageCaption = (x) => {
  if (x.t !== 'Para' || x.c.length !== 1) return x;
  const [img] = x.c;
  if (img.t !== 'Image') return x;
  const [attr, alt, target] = img.c;
  if (alt.length !== 1 || alt[0].t !== 'Str' || alt[0].c !== 'image') return x;
  const image = new Node('Image', [attr, [], target], img.start, img.end);
  return new Node('Plain', [image], x.start, x.end);
};

/**
 * A figure's blocks, each one's own list; null for a label.
 *
 * @see [Text.Pandoc.Readers.LaTeX.figure']
 * @type {Parser<(Blocks | null)[]>}
 */
const figureContent = many(
  alt(
    attempt((/** @type {Context} */ ctx) =>
      label(ctx) === FAIL ? FAIL : null,
    ),
    (ctx) => block(ctx),
  ),
);

/**
 * A figure environment: its blocks, the caption and label they set, the
 * label numbered; a subfigure after its options and width.
 *
 * @see [Text.Pandoc.Readers.LaTeX.figure']
 * @param {string} name
 * @param {boolean} sub
 * @returns {BlockCommand}
 */
function figureEnv(name, sub) {
  const figure = attempt((/** @type {Context} */ ctx) => {
    const hint = option('', (/** @type {Context} */ c) => {
      const t = bracketedToks(c);
      return t === FAIL ? FAIL : untokenize(t);
    })(ctx);
    if (hint === FAIL || sp(ctx) === FAIL) return FAIL;
    resetCaption(ctx);
    const inner = figureContent(ctx);
    if (inner === FAIL) return FAIL;
    const content = walk(
      { block: dropImageCaption },
      inner.filter((x) => x !== null).flat(),
    );
    const { caption, lastLabel, labels } = ctx.state.s;
    if (lastLabel !== null) {
      const num = getNextNumber((s) => s.lastFigureNum)(ctx);
      const at = ctx.state.at;
      updateLaTeXState(ctx, {
        lastFigureNum: num,
        labels: new Map(labels).set(
          lastLabel,
          B.str(renderDottedNum(num), at, at),
        ),
      });
    }
    /** @type {KeyVals} */
    const kvs = hint === '' ? [] : [['latex-placement', hint]];
    return /** @type {[Attr, Caption, Blocks]} */ ([
      [lastLabel ?? '', [], kvs],
      caption ?? B.emptyCaption,
      content,
    ]);
  });
  const body = sub
    ? (ctx) =>
        skipopts(ctx) === FAIL || tok(ctx) === FAIL ? FAIL : figure(ctx)
    : figure;
  return (ctx, start) => {
    const r = env(name, body)(ctx);
    if (r === FAIL) return FAIL;
    const [attr, capt, content] = r;
    return B.figureWith(attr, capt, content, start, ctx.state.at);
  };
}

/**
 * The `alltt` environment's text as code: spaces raw, line breaks hard.
 *
 * @see Text.Pandoc.Readers.LaTeX.alltt
 * @param {Blocks} bs
 * @returns {Blocks}
 */
function alltt(bs) {
  return walk(
    {
      inline: (x) => {
        if (x.t === 'Str')
          return new Node('Code', [nullAttr, x.c], x.start, x.end);
        if (x.t === 'Space') {
          return new Node('RawInline', ['latex', '\\ '], x.start, x.end);
        }
        if (x.t === 'SoftBreak')
          return new Node('LineBreak', undefined, x.start, x.end);
        return x;
      },
    },
    bs,
  );
}

/**
 * Options as attributes: `firstnumber` as `startFrom`.
 *
 * @see Text.Pandoc.Readers.LaTeX.fancyverbEnv
 * @see Text.Pandoc.Readers.LaTeX.mintedAttr
 * @see Text.Pandoc.Readers.LaTeX.parseListingsOptions
 * @param {KeyVals} options
 * @returns {KeyVals}
 */
const renamedKvs = (options) =>
  options.map(([k, v]) => [k === 'firstnumber' ? 'startFrom' : k, v]);

/**
 * Options of code, none by default.
 *
 * @see Text.Pandoc.Readers.LaTeX.fancyverbEnv
 * @see Text.Pandoc.Readers.LaTeX.mintedAttr
 * @see Text.Pandoc.Readers.LaTeX.inputListing
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @type {Parser<KeyVals>}
 */
const optionalKeyvals = option([], keyvals);

/**
 * fancyvrb's verbatim: code, its lines numbered on the left where asked.
 *
 * @see Text.Pandoc.Readers.LaTeX.fancyverbEnv
 * @param {string} name
 * @returns {BlockCommand}
 */
function fancyverbEnv(name) {
  return (ctx, start) => {
    const options = optionalKeyvals(ctx);
    if (options === FAIL) return FAIL;
    const numbered = options.find(([k]) => k === 'numbers')?.[1] === 'left';
    /** @type {Attr} */
    const attr = ['', numbered ? ['numberLines'] : [], renamedKvs(options)];
    const code = verbEnv(name)(ctx);
    return code === FAIL
      ? FAIL
      : B.codeBlockWith(attr, code, start, ctx.state.at);
  };
}

/**
 * listings' options as attributes: its label, line numbers and language.
 *
 * @see Text.Pandoc.Readers.LaTeX.parseListingsOptions
 * @param {KeyVals} options
 * @returns {Attr}
 */
function parseListingsOptions(options) {
  const classes = [];
  if (options.find(([k]) => k === 'numbers')?.[1] === 'left') {
    classes.push('numberLines');
  }
  const language = listingsLanguage(options);
  if (language !== null) classes.push(language);
  const ident = options.find(([k]) => k === 'label')?.[1] ?? '';
  return [ident, classes, renamedKvs(options)];
}

/**
 * `lstlisting`: code with listings' options.
 *
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function lstlisting(ctx, start) {
  const options = optionalKeyvals(ctx);
  if (options === FAIL) return FAIL;
  const code = verbEnv('lstlisting')(ctx);
  if (code === FAIL) return FAIL;
  return B.codeBlockWith(
    parseListingsOptions(options),
    code,
    start,
    ctx.state.at,
  );
}

/**
 * minted's options and language as attributes.
 *
 * @see Text.Pandoc.Readers.LaTeX.mintedAttr
 * @type {Parser<Attr>}
 */
function mintedAttr(ctx) {
  const options = optionalKeyvals(ctx);
  if (options === FAIL) return FAIL;
  const lang = braced(ctx);
  if (lang === FAIL) return FAIL;
  const l = untokenize(lang);
  const classes = l === '' ? [] : [l];
  if (options.find(([k]) => k === 'linenos')?.[1] === 'true') {
    classes.push('numberLines');
  }
  return ['', classes, renamedKvs(options)];
}

/**
 * `minted[options]{language}`: code.
 *
 * @see Text.Pandoc.Readers.LaTeX.minted
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function minted(ctx, start) {
  const attr = mintedAttr(ctx);
  if (attr === FAIL) return FAIL;
  const code = verbEnv('minted')(ctx);
  return code === FAIL
    ? FAIL
    : B.codeBlockWith(attr, code, start, ctx.state.at);
}

/**
 * `obeylines`: a paragraph, its line breaks hard, none at either end.
 *
 * @see Text.Pandoc.Readers.LaTeX.obeylines
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function obeylines(ctx, start) {
  const ils = env('obeylines', inlines)(ctx);
  if (ils === FAIL) return FAIL;
  const hard = walkInlines(
    {
      inline: (x) =>
        x.t === 'SoftBreak'
          ? new Node('LineBreak', undefined, x.start, x.end)
          : x,
    },
    ils,
  );
  let [from, to] = [0, hard.length];
  while (from < to && hard[from].t === 'LineBreak') from++;
  while (to > from && hard[to - 1].t === 'LineBreak') to--;
  return B.para(hard.slice(from, to), start, ctx.state.at);
}

/**
 * An item of a list: what precedes `\item` dropped.
 *
 * @see Text.Pandoc.Readers.LaTeX.item
 * @type {Parser<Blocks>}
 */
function item(ctx) {
  if (blocks(ctx) === FAIL || controlSeq('item')(ctx) === FAIL) return FAIL;
  return skipopts(ctx) === FAIL ? FAIL : blocks(ctx);
}

/**
 * An item of a description: its term in brackets, its blocks.
 *
 * @see Text.Pandoc.Readers.LaTeX.descItem
 * @type {Parser<[Inlines, Blocks[]]>}
 */
function descItem(ctx) {
  if (optional(spaces1)(ctx) === FAIL) return FAIL;
  if (controlSeq('item')(ctx) === FAIL) return FAIL;
  const ils = opt(ctx);
  if (ils === FAIL) return FAIL;
  const bs = blocks(ctx);
  return bs === FAIL ? FAIL : [ils, [bs]];
}

/**
 * A list environment, its items read as in a list item.
 *
 * @see Text.Pandoc.Readers.LaTeX.listenv
 * @template T
 * @param {string} name
 * @param {Parser<T>} p
 * @returns {Parser<T>}
 */
function listenv(name, p) {
  return attempt((ctx) => {
    const old = ctx.state.s.inListItem;
    updateLaTeXState(ctx, { inListItem: true });
    const res = env(name, p)(ctx);
    if (res === FAIL) return FAIL;
    updateLaTeXState(ctx, { inListItem: old });
    return res;
  });
}

/**
 * A list environment: its items, each read by `itemParser`, made a list by `f`.
 *
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @template T
 * @param {string} name
 * @param {(items: T[], start: number, end: number) => Blocks} f
 * @param {Parser<T>} itemParser
 * @returns {BlockCommand}
 */
function listOf(name, f, itemParser) {
  const items = listenv(name, many(itemParser));
  return (ctx, start) => {
    const xs = items(ctx);
    return xs === FAIL ? FAIL : f(xs, start, ctx.state.at);
  };
}

/**
 * A list's marker as an option gives it, such as `[(a)]`: its attributes; the
 * default ones where it is no marker, logged as skipped.
 *
 * @see [Text.Pandoc.Readers.LaTeX.orderedList']
 * @type {Parser<ListAttributes>}
 */
const markerSpec = (ctx) => {
  const from = ctx.state.at;
  if (symbol('[')(ctx) === FAIL) return FAIL;
  const ts = manyTill(anyTok, symbol(']'))(ctx);
  if (ts === FAIL) return FAIL;
  const text = untokenize(ts);
  const state = defaultParserState(readerOptions());
  const { value } = parse(anyOrderedListMarker, text, state);
  if (value !== FAIL) return value;
  skipped(ctx, `[${text}]`, from);
  return [1, DefaultStyle, DefaultDelim];
};

/**
 * A `\setlength{\itemindent}{…}` before a list's items, if any.
 *
 * @see [Text.Pandoc.Readers.LaTeX.orderedList']
 * @type {Parser<undefined>}
 */
const itemindent = optional(
  attempt((ctx) => {
    if (controlSeq('setlength')(ctx) === FAIL) return FAIL;
    const g = grouped(count(1, controlSeq('itemindent')), (xs) => xs.flat())(
      ctx,
    );
    return g === FAIL ? FAIL : braced(ctx);
  }),
);

/**
 * A list's first number, one past what `\setcounter{enumi}{…}` sets: 1 without
 * one, and where it sets no number, logged as skipped.
 *
 * @see [Text.Pandoc.Readers.LaTeX.orderedList']
 * @type {Parser<number>}
 */
const setcounter = option(
  1,
  attempt((ctx) => {
    const from = ctx.state.at;
    if (controlSeq('setcounter')(ctx) === FAIL) return FAIL;
    const ctrToks = braced(ctx);
    if (ctrToks === FAIL) return FAIL;
    const ctr = untokenize(ctrToks);
    if (!ctr.startsWith('enum')) return FAIL;
    if (![...ctr.slice(4)].every((c) => c === 'i' || c === 'v')) return FAIL;
    const num = braced(ctx);
    if (num === FAIL) return FAIL;
    // Haskell's `read` of an `Int`.
    const n = untokenize(num);
    const t = n.trim();
    if (/^-?[0-9]+$/.test(t)) return Number(BigInt.asIntN(64, BigInt(t))) + 1;
    skipped(ctx, `\\setcounter{${ctr}}{${n}}`, from, from);
    return 1;
  }),
);

/**
 * An `enumerate`'s items, to its `\end`.
 *
 * @see [Text.Pandoc.Readers.LaTeX.orderedList']
 * @type {Parser<Blocks[]>}
 */
const enumerateItems = listenv('enumerate', many(item));

/**
 * `enumerate`: its marker's style from an option, its start from
 * `\setcounter`.
 *
 * @see [Text.Pandoc.Readers.LaTeX.orderedList']
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function orderedListEnv(ctx, start) {
  return attempt((/** @type {Context} */ c) => {
    if (spaces(c) === FAIL) return FAIL;
    const marker = option(
      /** @type {ListAttributes} */ ([1, DefaultStyle, DefaultDelim]),
      markerSpec,
    )(c);
    if (marker === FAIL || spaces(c) === FAIL) return FAIL;
    if (itemindent(c) === FAIL || spaces(c) === FAIL) return FAIL;
    const first = setcounter(c);
    if (first === FAIL) return FAIL;
    const bs = enumerateItems(c);
    if (bs === FAIL) return FAIL;
    const [, style, delim] = marker;
    return B.orderedListWith([first, style, delim], bs, start, c.state.at);
  })(ctx);
}

/**
 * A div's attributes for the language `l`.
 *
 * @see Text.Pandoc.Readers.LaTeX.blockquote
 * @see Text.Pandoc.Readers.LaTeX.otherlanguageEnv
 * @see Text.Pandoc.Readers.LaTeX.langEnvironment
 * @param {Lang} l
 * @returns {Attr}
 */
const langAttr = (l) => ['', [], [['lang', renderLang(l)]]];

/**
 * An `otherlanguage`'s language, null where babel does not know it, and its
 * blocks, to its `\end`.
 *
 * @see Text.Pandoc.Readers.LaTeX.otherlanguageEnv
 * @see Text.Pandoc.Readers.LaTeX.environments
 * @type {Parser<[Lang | null, Blocks]>}
 */
const otherlanguageBody = env('otherlanguage', (ctx) => {
  if (skipopts(ctx) === FAIL) return FAIL;
  const name = braced(ctx);
  if (name === FAIL) return FAIL;
  const bs = blocks(ctx);
  return bs === FAIL ? FAIL : [babelLangToBCP47(untokenize(name)), bs];
});

/**
 * `otherlanguage`: a div in the language where babel knows it.
 *
 * @see Text.Pandoc.Readers.LaTeX.otherlanguageEnv
 * @param {Context} ctx
 * @param {number} start
 * @returns {Blocks | typeof FAIL}
 */
function otherlanguageEnv(ctx, start) {
  const read = otherlanguageBody(ctx);
  if (read === FAIL) return FAIL;
  const [l, bs] = read;
  return l === null ? bs : B.divWith(langAttr(l), bs, start, ctx.state.at);
}

/**
 * An environment named for a babel language: a div in that language.
 *
 * @see Text.Pandoc.Readers.LaTeX.langEnvironment
 * @param {string} name
 * @param {number} start
 * @returns {Parser<Blocks>}
 */
function langEnvironment(name, start) {
  const l = babelLangToBCP47(name);
  if (l === null) return () => FAIL;
  const body = env(name, blocks);
  return (ctx) => {
    const bs = body(ctx);
    return bs === FAIL ? FAIL : B.divWith(langAttr(l), bs, start, ctx.state.at);
  };
}

/**
 * An environment's options, each as written.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawEnv
 * @type {Parser<string[]>}
 */
const rawopts = many(rawopt);

/**
 * An environment Pandoc does not know: raw where `raw_tex` is on, else a
 * div of its blocks, classed by its name.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawEnv
 * @param {string} name
 * @param {number} start
 * @returns {Parser<Blocks>}
 */
function rawEnv(name, start) {
  const body = env(name, blocks);
  const rawBody = withRaw(body);
  return (ctx) => {
    const opts = rawopts(ctx);
    if (opts === FAIL) return FAIL;
    const beginCommand = `\\begin{${name}}${opts.join('')}`;
    const pos1 = ctx.state.at;
    if (enabled(ctx, 'raw_tex')) {
      const read = rawBody(ctx);
      if (read === FAIL) return FAIL;
      const raw = beginCommand + untokenize(read[1]);
      return B.rawBlock('latex', raw, start, ctx.state.at);
    }
    const bs = body(ctx);
    if (bs === FAIL) return FAIL;
    skipped(ctx, beginCommand, start, pos1);
    skipped(ctx, `\\end{${name}}`, ctx.state.at);
    return B.divWith(['', [name], []], bs, start, ctx.state.at);
  };
}

/**
 * An environment read verbatim to its end, one of its name in it whole: raw
 * where `raw_tex` is on, else nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.rawVerbEnv
 * @param {string} name
 * @param {number} start
 * @returns {Parser<Blocks>}
 */
function rawVerbEnv(name, start) {
  const nested = begin_(name);
  const body = manyTill(
    alt((ctx) => (nested(ctx) === FAIL ? FAIL : body(ctx)), anyTok),
    end_(name),
  );
  const read = withRaw(withVerbatimMode(body));
  return (ctx) => {
    const pos = ctx.state.at;
    const r = read(ctx);
    if (r === FAIL) return FAIL;
    const raw = `\\begin{${name}}${untokenize(r[1])}`;
    if (enabled(ctx, 'raw_tex')) {
      return B.rawBlock('latex', raw, start, ctx.state.at);
    }
    skipped(ctx, raw, start, pos);
    return [];
  };
}

// ---------------------------------------------------------------------
// Blocks

/**
 * One or more inlines, each one's own list.
 *
 * @see Text.Pandoc.Readers.LaTeX.paragraph
 * @type {Parser<Inlines[]>}
 */
const someInlines = many1(inline);

/**
 * Inlines to a paragraph; none where they are only space.
 *
 * @see Text.Pandoc.Readers.LaTeX.paragraph
 * @type {Parser<Blocks>}
 */
function paragraph(ctx) {
  const ils = someInlines(ctx);
  if (ils === FAIL) return FAIL;
  const x = B.trimInlines(B.concat(ils));
  return x.length === 0 ? [] : B.para(x, x[0].start, x[x.length - 1].end);
}

/**
 * Spaces, newlines and comments: nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.block
 * @type {Parser<[]>}
 */
const skipSpaces = (ctx) => (spaces1(ctx) === FAIL ? FAIL : []);

/**
 * What a control sequence but `\begin` starts among blocks.
 *
 * @see Text.Pandoc.Readers.LaTeX.block
 * @type {Parser<Blocks>}
 */
const ctrlSeqBlock = alt(
  macroDef((t, start, end) => B.rawBlock('latex', t, start, end)),
  blockCommand,
);

/**
 * A block, by its first token; else a paragraph or a group of blocks.
 *
 * @see Text.Pandoc.Readers.LaTeX.block
 * @type {Parser<Blocks>}
 */
export function block(ctx) {
  const tk = peekTok(ctx);
  if (tk === FAIL) return FAIL;
  /** @type {Parser<Blocks>} */
  let first;
  switch (tk.type) {
    case 'Newline':
    case 'Spaces':
    case 'Comment':
      first = skipSpaces;
      break;
    case 'Word':
      first = paragraph;
      break;
    case 'CtrlSeq':
      first = tk.name === 'begin' ? environment : ctrlSeqBlock;
      break;
    default:
      first = () => FAIL;
  }
  return alt(
    first,
    paragraph,
    (/** @type {Context} */ c) =>
      closedGroupAhead(c) === FAIL ? FAIL : groupedBlocks(c),
    unmatchedGroupDelimiter,
  )(ctx);
}

/**
 * Succeed before `\end{document}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.endOfDocument
 * @type {Parser<undefined>}
 */
const endOfDocument = lookAhead(end_('document'));

/**
 * A group's end, or the document's, the group's macro table popped.
 *
 * @see Text.Pandoc.Readers.LaTeX.groupedBlocks
 * @type {Parser<Tok | undefined>}
 */
const groupEnd = alt(egroup, (ctx) => {
  if (endOfDocument(ctx) === FAIL) return FAIL;
  popGroupMacros(ctx);
  return undefined;
});

/**
 * The blocks to a group's end, each one's own list.
 *
 * @see Text.Pandoc.Readers.LaTeX.groupedBlocks
 * @type {Parser<Blocks[]>}
 */
const toGroupEnd = manyTill(block, groupEnd);

/**
 * A group's blocks; one still open at `\end{document}` ends there, as in
 * TeX.
 *
 * @see Text.Pandoc.Readers.LaTeX.groupedBlocks
 * @type {Parser<Blocks>}
 */
const groupedBlocks = attempt((ctx) => {
  if (bgroup(ctx) === FAIL) return FAIL;
  const bs = toGroupEnd(ctx);
  return bs === FAIL ? FAIL : bs.flat();
});

/**
 * Each block's own list: one may give none, or several.
 *
 * @see Text.Pandoc.Readers.LaTeX.blocks
 * @type {Parser<Blocks[]>}
 */
const manyBlocks = many(block);

/**
 * Zero or more blocks, joined.
 *
 * @see Text.Pandoc.Readers.LaTeX.blocks
 * @type {Parser<Blocks>}
 */
export function blocks(ctx) {
  const bs = manyBlocks(ctx);
  return bs === FAIL ? FAIL : bs.flat();
}
