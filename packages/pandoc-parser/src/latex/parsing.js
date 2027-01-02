// The LaTeX reader's parsing toolkit: TeX tokenized, and tokens written
// back as text.
//
// Ported from Pandoc's `Text.Pandoc.Readers.LaTeX.Parsing`.

import * as B from '../ast/builder.js';
import { Node } from '../ast/nodes.js';
import { walk } from '../ast/walk.js';
import { characterAt, codePoint, codePointLength } from '../code-points.js';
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
  skipMany,
  skipMany1,
} from '../core.js';
import { isAlphaNum, isAlpha as isLetter } from '../data-char.js';
import { PandocMacroLoop, PandocParseError } from '../error.js';
import { logOf, message, report } from '../logging.js';
import { readInt } from '../parsing/lists.js';
import { fileAt, filesOf, getPosition } from '../parsing/state.js';
import { addMetaField, safeReadInt, strip, uniqueIdent } from '../shared.js';
import { evalFpeval, evalInteval } from './eval.js';

/** @typedef {import('../tex.js').Tok} Tok */
/** @typedef {import('../tex.js').CtrlSeqTok} CtrlSeqTok */
/** @typedef {import('../ast/nodes.js').Caption} Caption */
/** @typedef {import('../metadata.js').MetaValue} MetaValue */
/** @template T @typedef {import('../core.js').Parser<T>} TextParser */
/** @typedef {import('../common-state.js').CommonState} CommonState */
/** @typedef {import('../options.js').ReaderOptions} ReaderOptions */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */
/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../parsing/state.js').Attr} Attr */
/** @typedef {import('./math.js').TheoremSpec} TheoremSpec */

/**
 * A position as Pandoc counts it; `source` the file, where it is not the
 * document.
 *
 * @see Text.Parsec.Pos.SourcePos
 * @typedef {{source?: string, line: number, column: number}} SourcePos
 */

/**
 * Where a token stands: Pandoc's position, and the true offset it stands
 * for.
 *
 * @see none: offsets are the port's own
 * @typedef {SourcePos & {start: number}} Place
 */

/**
 * A space or a tab.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isSpaceOrTab
 * @param {string} c
 * @returns {boolean}
 */
const isSpaceOrTab = (c) => c === ' ' || c === '\t';

/**
 * A letter in a control word: `@` where `\makeatletter` made it one, `:`
 * and `_` where `\ExplSyntaxOn` did.
 *
 * @see [Text.Pandoc.Readers.LaTeX.Parsing.isLetter']
 * @param {{atIsLetter: boolean, explSyntax: boolean}} st
 * @param {string} c
 * @returns {boolean}
 */
function isLetterIn(st, c) {
  if (c === '@') return st.atIsLetter;
  if (c === ':' || c === '_') return st.explSyntax;
  return isLetter(c);
}

/**
 * A letter, or the `@` of a package's own names.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isLetterOrAt
 * @param {string} c
 * @returns {boolean}
 */
const isLetterOrAt = (c) => isLetter(c) || c === '@';

/**
 * A hexadecimal digit, lowercase as TeX's `^^` takes it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isLowerHex
 * @param {string} c
 * @returns {boolean}
 */
const isLowerHex = (c) => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');

/**
 * An ASCII digit.
 *
 * @see Data.Char.isDigit
 * @param {string} c
 * @returns {boolean}
 */
const isDigit = (c) => c >= '0' && c <= '9';

/**
 * The tokens of `text` from `from` to `to`, the first at Pandoc's position
 * `start`, each in its file `source` where it has one. They are made on
 * demand: a consumer of the first ones tokenizes no further. Positions
 * move as Pandoc's do, drifts and all: `^^` before a newline leaves later
 * positions behind the text.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.tokenize
 * @param {string} text
 * @param {number} [from]
 * @param {SourcePos} [start]
 * @param {number} [to]
 * @returns {Generator<Tok>}
 */
export function* tokenize(
  text,
  from = 0,
  start = { line: 1, column: 1 },
  to = text.length,
) {
  let { line, column } = start;
  const { source } = start;
  let at = from;
  const st = { atIsLetter: false, explSyntax: false };
  // The code point at `i`; null at the end.
  const charAt = (i) => (i < to ? characterAt(text, i) : null);
  // Where the run of characters `test` holds of ends, and how many.
  const span = (i, test) => {
    let n = 0;
    for (let c = charAt(i); c !== null && test(c); c = charAt(i)) {
      i += c.length;
      n++;
    }
    return [i, n];
  };
  const tok = (type, s, e, extra) => ({
    type,
    text: text.slice(s, e),
    ...extra,
    ...(source !== undefined && { source }),
    line,
    column,
    start: s,
    end: e,
  });

  while (at < to) {
    const c = characterAt(text, at);
    const rest = at + c.length;
    if (c === '\n') {
      yield tok('Newline', at, rest);
      [line, column, at] = [line + 1, 1, rest];
    } else if (isSpaceOrTab(c)) {
      const [end, n] = span(at, isSpaceOrTab);
      yield tok('Spaces', at, end);
      [column, at] = [column + n, end];
    } else if (isAlphaNum(c)) {
      const [end, n] = span(at, isAlphaNum);
      yield tok('Word', at, end);
      [column, at] = [column + n, end];
    } else if (c === '%') {
      const nl = text.indexOf('\n', rest);
      const end = nl === -1 || nl > to ? to : nl;
      yield tok('Comment', at, end);
      [column, at] = [column + 1 + codePoints(text, rest, end), end];
    } else if (c === '\\') {
      const d = charAt(rest);
      if (d === null) {
        yield tok('CtrlSeq', at, rest, { name: ' ' });
        return;
      }
      if (isLetterIn(st, d)) {
        const [wordEnd, wn] = span(rest, (x) => isLetterIn(st, x));
        const [end, sn] = span(wordEnd, isSpaceOrTab);
        const name = text.slice(rest, wordEnd);
        yield tok('CtrlSeq', at, end, { name });
        if (name === 'makeatletter') st.atIsLetter = true;
        else if (name === 'makeatother') st.atIsLetter = false;
        else if (name === 'ExplSyntaxOn') st.explSyntax = true;
        else if (name === 'ExplSyntaxOff') st.explSyntax = false;
        [column, at] = [column + 1 + wn + sn, end];
      } else if (isSpaceOrTab(d) || d === '\n') {
        // A control space: `\`, spaces, a newline and the next line's
        // leading spaces. Before a blank line, `\` and its spaces alone.
        const [r1, n1] = span(rest, isSpaceOrTab);
        let [r3, n2, n3] = [r1, 0, 0];
        if (charAt(r1) === '\n') {
          [r3, n3] = span(r1 + 1, isSpaceOrTab);
          n2 = 1;
        }
        if (charAt(r3) === '\n') {
          yield tok('CtrlSeq', at, r1, { name: ' ' });
          [column, at] = [column + 1 + n1, r1];
        } else {
          yield tok('CtrlSeq', at, r3, { name: ' ' });
          [line, column] = n2 ? [line + 1, 1 + n3] : [line, column + 1 + n1];
          at = r3;
        }
      } else {
        const end = rest + d.length;
        yield tok('CtrlSeq', at, end, { name: d });
        [column, at] = [column + 2, end];
      }
    } else if (c === '#') {
      if (charAt(rest) === '#') {
        const [end, n] = span(rest + 1, isDigit);
        if (n > 0) {
          const arg = readInt(text.slice(rest + 1, end));
          yield tok('DeferredArg', at, end, { arg });
          [column, at] = [column + 2 + n, end];
        } else {
          yield tok('Symbol', at, rest);
          column++;
          yield tok('Symbol', rest, rest + 1);
          [column, at] = [column + 1, rest + 1];
        }
      } else {
        const [end, n] = span(rest, isDigit);
        if (n > 0) {
          const arg = readInt(text.slice(rest, end));
          yield tok('Arg', at, end, { arg });
          [column, at] = [column + 1 + n, end];
        } else {
          yield tok('Symbol', at, rest);
          [column, at] = [column + 1, rest];
        }
      }
    } else if (c === '^') {
      const d = charAt(rest) === '^' ? charAt(rest + 1) : null;
      if (charAt(rest) !== '^') {
        yield tok('Symbol', at, rest);
        [column, at] = [column + 1, rest];
      } else if (
        d !== null &&
        isLowerHex(d) &&
        isLowerHex(charAt(rest + 2) ?? '')
      ) {
        yield tok('Esc2', at, rest + 3);
        [column, at] = [column + 4, rest + 3];
      } else if (d !== null && (isLowerHex(d) || codePoint(d) < 0x80)) {
        // `^^` and a newline too: Pandoc's position misses it.
        const end = rest + 1 + d.length;
        yield tok('Esc1', at, end);
        [column, at] = [column + 3, end];
      } else {
        yield tok('Symbol', at, rest);
        column++;
        yield tok('Symbol', rest, rest + 1);
        [column, at] = [column + 1, rest + 1];
      }
    } else {
      yield tok('Symbol', at, rest);
      [column, at] = [column + 1, rest];
    }
  }
}

/**
 * How many code points `text` has from `start` to `end`: what a column counts.
 *
 * @see Data.Text.length
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @returns {number}
 */
function codePoints(text, start, end) {
  let n = 0;
  for (let i = start; i < end; i++) {
    const code = text.charCodeAt(i);
    if (code < 0xdc00 || code > 0xdfff) n++;
  }
  return n;
}

/**
 * Tokens as text: a space after a control word before a letter, where
 * writing them together would make one control word (Pandoc's #5836).
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.untokenize
 * @param {Iterable<Tok>} toks
 * @returns {string}
 */
export function untokenize(toks) {
  const list = Array.isArray(toks) ? toks : [...toks];
  let out = '';
  for (let k = 0; k < list.length; k++) {
    const { type, text } = list[k];
    out += text;
    if (
      type === 'CtrlSeq' &&
      text !== '' &&
      isLetter(lastChar(text)) &&
      nextStartsWithLetter(list, k + 1)
    ) {
      out += ' ';
    }
  }
  return out;
}

/**
 * The last code point of a text that is not empty.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.untokenize
 * @param {string} t
 * @returns {string}
 */
const lastChar = (t) => {
  const code = t.charCodeAt(t.length - 1);
  return code >= 0xdc00 && code <= 0xdfff && t.length > 1
    ? t.slice(-2)
    : t.slice(-1);
};

/**
 * Whether the first text from `list[k]` on starts with a letter, tokens of no
 * text passed over.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.nextStartsWithLetter
 * @param {Tok[]} list
 * @param {number} k
 * @returns {boolean}
 */
function nextStartsWithLetter(list, k) {
  for (; k < list.length; k++) {
    const { text } = list[k];
    if (text !== '') return isLetter(characterAt(text, 0));
  }
  return false;
}

/**
 * One token as text.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.untoken
 * @param {Tok} tok
 * @returns {string}
 */
export const untoken = (tok) => tok.text;

// ---------------------------------------------------------------------
// The token stream and the parser state

/**
 * A token stream: a token and the stream after it, made on demand; null
 * at the end. Persistent: macro expansion conses tokens onto a tail, and
 * every stream that shares the tail sees the same tokens.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.TokStream
 * @typedef {{tok: Tok, next: TokList | null | (() => TokList | null)}} TokCell
 * @typedef {TokCell | null} TokList
 */

/**
 * The stream after `cell`'s token, made once.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.unconsTokStream
 * @param {TokCell} cell
 * @returns {TokList}
 */
export function tail(cell) {
  if (typeof cell.next === 'function') cell.next = cell.next();
  return cell.next;
}

/**
 * The stream of an iterator's tokens, read as they are asked for.
 *
 * @see none: a Haskell list is lazy already
 * @param {Iterator<Tok>} tokens
 * @returns {TokList}
 */
export function streamOf(tokens) {
  const next = tokens.next();
  return next.done ? null : { tok: next.value, next: () => streamOf(tokens) };
}

/**
 * `toks` before `rest`.
 *
 * @see none: stands in for GHC's `++`
 * @param {Tok[]} toks
 * @param {TokList} rest
 * @returns {TokList}
 */
export const prepend = (toks, rest) =>
  toks.reduceRight((list, tok) => ({ tok, next: list }), rest);

/**
 * `toks` `n` times before `rest`, each time made as it is reached.
 *
 * @see none: Haskell's `replicate` is lazy already
 * @param {number} n
 * @param {Tok[]} toks
 * @param {TokList} rest
 * @returns {TokList}
 */
export function prependTimes(n, toks, rest) {
  const last = toks.at(-1);
  if (n < 1 || last === undefined) return rest;
  const next = () => prependTimes(n - 1, toks, rest);
  return prepend(toks.slice(0, -1), { tok: last, next });
}

/**
 * The stream's tokens, every one of them.
 *
 * @see none: Haskell's stream holds a list already
 * @param {TokList} list
 * @returns {Tok[]}
 */
export function tokensOf(list) {
  const out = [];
  for (let cell = list; cell !== null; cell = tail(cell)) out.push(cell.tok);
  return out;
}

/**
 * A number as a heading or a figure shows it: `1.2`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.renderDottedNum
 * @param {number[]} ns
 * @returns {string}
 */
export const renderDottedNum = (ns) => ns.join('.');

/**
 * The number after `ns` at `level`, the levels below dropped; empty at level 0.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.incrementDottedNum
 * @param {number} level
 * @param {number[]} ns
 * @returns {number[]}
 */
export function incrementDottedNum(level, ns) {
  const kept = [...ns, ...Array(Math.max(0, level - ns.length)).fill(0)].slice(
    0,
    level,
  );
  if (kept.length === 0) return [];
  kept[kept.length - 1]++;
  return kept;
}

/**
 * The LaTeX reader's state.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.LaTeXState
 * @typedef {object} LaTeXState
 * @property {ReaderOptions} options
 * @property {Record<string, MetaValue>} meta
 * @property {'NoQuote' | 'InSingleQuote' | 'InDoubleQuote'} quoteContext
 * @property {Map<string, Macro>[]} macros A table per open group, innermost
 *   first.
 * @property {string[]} containers The files being included, the latest first.
 * @property {Set<string>} identifiers Those headings have taken.
 * @property {boolean} verbatimMode Whether macros are left unexpanded.
 * @property {boolean} mathMode
 * @property {Caption | null} caption The last `\caption`.
 * @property {boolean} inListItem
 * @property {boolean} inTableCell
 * @property {number[]} lastHeaderNum
 * @property {number[]} lastFigureNum
 * @property {number[]} lastTableNum
 * @property {number} lastNoteNum
 * @property {Map<string, Blocks>} footnoteTexts By number for
 *   `\footnotetext`, by a `pandoc:` identifier for `\pandocfootnotetext`.
 * @property {Map<string, TheoremSpec>} theoremMap By environment.
 * @property {TheoremSpec['style']} lastTheoremStyle
 * @property {string | null} lastLabel
 * @property {Map<string, Inlines>} labels What a reference to each label
 *   shows.
 * @property {boolean} hasChapters
 * @property {Map<string, boolean>} toggles etoolbox's, by name.
 * @property {Map<string, string>} fileContents The files the document itself
 *   holds, by name.
 * @property {boolean} enableWithRaw Whether `withRaw` records what is read.
 * @property {boolean} ligatures
 * @property {Map<string, Set<string>>} caseExclusions The words each change
 *   of case leaves alone, by `upper`, `lower` or `title`.
 * @property {(SourcePos & {name: string, count: number}) | null} lastExpansion
 *   The last macro expanded, where, and how many times in a row there: many
 *   are a loop.
 */

/**
 * The state a read starts in.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.defaultLaTeXState
 * @param {ReaderOptions} options
 * @returns {LaTeXState}
 */
export const defaultLaTeXState = (options) => ({
  options,
  meta: {},
  quoteContext: 'NoQuote',
  macros: [new Map()],
  containers: [],
  identifiers: new Set(),
  verbatimMode: false,
  mathMode: false,
  caption: null,
  inListItem: false,
  inTableCell: false,
  lastHeaderNum: [],
  lastFigureNum: [],
  lastTableNum: [],
  lastNoteNum: 0,
  footnoteTexts: new Map(),
  theoremMap: new Map(),
  lastTheoremStyle: 'PlainStyle',
  lastLabel: null,
  labels: new Map(),
  hasChapters: false,
  toggles: new Map(),
  fileContents: new Map(),
  enableWithRaw: true,
  ligatures: true,
  caseExclusions: new Map(),
  lastExpansion: null,
});

/**
 * The state of a parse over tokens: the input with the reader's state, so
 * backtracking puts back what macro expansion rewrote, as Parsec's
 * `setInput` is undone.
 *
 * @see Text.Parsec.Prim.State
 * @see Text.Pandoc.Readers.LaTeX.Parsing.TokStream
 * @typedef {object} LPState
 * @property {TokList} input
 * @property {boolean} expanded Whether macros are expanded at the input's
 *   head.
 * @property {string} [source] With `line` and `column`, Pandoc's position.
 * @property {number} line
 * @property {number} column
 * @property {number} at The true offset the position stands for.
 * @property {number | undefined} end Where the input ends, for `at` there.
 * @property {TokList} rawToks The tokens read while `withRaw`s are open,
 *   latest first.
 * @property {number} rawCount How many `rawToks` holds.
 * @property {number} rawScopes How many `withRaw`s are open.
 * @property {LaTeXState} s
 */

/**
 * A parse's context over tokens: what a LaTeX parser takes where the other
 * readers' take `core.js`'s, over text.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.LP
 * @typedef {object} LPContext
 * @property {number} pos How many tokens are read, which is how Parsec tells
 *   consuming from not.
 * @property {LPState} state
 * @property {CommonState} common The run's state, which backtracking
 *   leaves alone.
 */

/**
 * A parser over tokens: `core.js`'s, on this reader's context.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.LP
 * @template T
 * @typedef {(ctx: LPContext) => T | typeof FAIL} Parser
 */

// No `withRaw` open.
const NO_RAW = { rawToks: null, rawCount: 0, rawScopes: 0 };

/**
 * A context reading `input` in state `s`, at its first token's position;
 * `end` where the input ends, else its last token's end. `common` is the
 * run's state, which backtracking leaves alone.
 *
 * @see Text.Parsec.Prim.runParserT
 * @param {TokList} input
 * @param {LaTeXState} s
 * @param {number | undefined} end
 * @param {CommonState} common
 * @returns {LPContext}
 */
export function lpContext(input, s, end, common) {
  const first = input?.tok;
  return {
    pos: 0,
    state: {
      input,
      expanded: false,
      source: first?.source,
      line: first?.line ?? 1,
      column: first?.column ?? 1,
      at: first?.start ?? end ?? 0,
      end,
      ...NO_RAW,
      s,
    },
    common,
  };
}

/**
 * Replace the reader's state with `fields` changed.
 *
 * @see Text.Parsec.Prim.updateState
 * @param {LPContext} ctx
 * @param {Partial<LaTeXState>} fields
 * @returns {undefined}
 */
export function updateLaTeXState(ctx, fields) {
  ctx.state = { ...ctx.state, s: { ...ctx.state.s, ...fields } };
}

/**
 * Replace the input: no token read.
 *
 * @see Text.Parsec.Prim.setInput
 * @param {LPContext} ctx
 * @param {TokList} input
 * @param {boolean} expanded Whether macros are expanded at its head.
 */
export const setInput = (ctx, input, expanded) => {
  ctx.state = { ...ctx.state, input, expanded };
};

/**
 * The next token where `f` holds of it, macros at the input's head
 * expanded first; the position moved to the token after it, or past it at
 * the end; the token recorded by every open `withRaw`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.satisfyTok
 * @template {Tok} [T=Tok]
 * @param {((tok: Tok) => tok is T) | ((tok: Tok) => boolean)} f
 * @returns {Parser<NoInfer<T>>} A plain test tells nothing of the token.
 */
export function satisfyTok(f) {
  return (ctx) => {
    doMacros(ctx);
    const cell = ctx.state.input;
    if (cell === null || !f(cell.tok)) return FAIL;
    const tok = /** @type {T} */ (cell.tok); // `f` holds of it
    const rest = tail(cell);
    const after = rest?.tok;
    const st = ctx.state;
    ctx.state = {
      ...st,
      input: rest,
      expanded: false,
      source: after ? after.source : st.source,
      line: after ? after.line : st.line,
      column: after
        ? after.column
        : st.column + codePoints(tok.text, 0, tok.text.length),
      at: after ? after.start : (st.end ?? tok.end),
      ...(st.rawScopes > 0 &&
        st.s.enableWithRaw && {
          rawToks: { tok, next: st.rawToks },
          rawCount: st.rawCount + 1,
        }),
    };
    ctx.pos++;
    return tok;
  };
}

/**
 * The next token, left in the input, macros at its head expanded.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.peekTok
 * @type {Parser<Tok>}
 */
export const peekTok = (ctx) => {
  doMacros(ctx);
  return ctx.state.input?.tok ?? FAIL;
};

/**
 * `parser` run on `toks`, at the first one's position, the open
 * `withRaw`s set aside; the input and position put back after.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.parseFromToks
 * @template T
 * @param {Parser<T>} parser
 * @param {Tok[]} toks
 * @returns {Parser<T>}
 */
export const parseFromToks = (parser, toks) => (ctx) => {
  const outer = ctx.state;
  const first = toks[0];
  ctx.state = {
    ...outer,
    input: prepend(toks, null),
    expanded: false,
    ...(first && {
      source: first.source,
      line: first.line,
      column: first.column,
      at: first.start,
    }),
    end: toks.at(-1)?.end,
    ...NO_RAW,
  };
  const result = parser(ctx);
  ctx.state = {
    ...ctx.state,
    input: outer.input,
    expanded: outer.expanded,
    source: outer.source,
    line: outer.line,
    column: outer.column,
    at: outer.at,
    end: outer.end,
    rawToks: outer.rawToks,
    rawCount: outer.rawCount,
    rawScopes: outer.rawScopes,
  };
  return result;
};

/**
 * `parser` with `withRaw` recording nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.disablingWithRaw
 * @template T
 * @param {Parser<T>} parser
 * @returns {Parser<T>}
 */
export const disablingWithRaw = (parser) => (ctx) => {
  const outer = ctx.state.s.enableWithRaw;
  updateLaTeXState(ctx, { enableWithRaw: false });
  const result = parser(ctx);
  if (result !== FAIL) updateLaTeXState(ctx, { enableWithRaw: outer });
  return result;
};

/**
 * `parser` in quote context `context`, the old context put back after it:
 * the LaTeX state's instance of `HasQuoteContext`.
 *
 * @see Text.Pandoc.Parsing.Capabilities.withQuoteContext
 * @template T
 * @param {'NoQuote' | 'InSingleQuote' | 'InDoubleQuote'} context
 * @param {Parser<T>} parser
 * @returns {Parser<T>}
 */
export const withQuoteContext = (context, parser) => (ctx) => {
  const outer = ctx.state.s.quoteContext;
  updateLaTeXState(ctx, { quoteContext: context });
  const result = parser(ctx);
  if (result !== FAIL) updateLaTeXState(ctx, { quoteContext: outer });
  return result;
};

/**
 * `parser` with macros left unexpanded: TeX read as written.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.withVerbatimMode
 * @template T
 * @param {Parser<T>} parser
 * @returns {Parser<T>}
 */
export const withVerbatimMode = (parser) => (ctx) => {
  const outer = ctx.state.s.verbatimMode;
  updateLaTeXState(ctx, { verbatimMode: true });
  const result = parser(ctx);
  if (result !== FAIL) updateLaTeXState(ctx, { verbatimMode: outer });
  return result;
};

/**
 * `parser`'s value, and the tokens it read.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.withRaw
 * @template T
 * @param {Parser<T>} parser
 * @returns {Parser<[T, Tok[]]>}
 */
export const withRaw = (parser) => (ctx) => {
  const startCount = ctx.state.rawCount;
  ctx.state = { ...ctx.state, rawScopes: ctx.state.rawScopes + 1 };
  const result = parser(ctx);
  if (result === FAIL) return FAIL;
  const st = ctx.state;
  const raw = [];
  let cell = st.rawToks;
  for (let k = st.rawCount - startCount; k > 0 && cell !== null; k--) {
    raw.push(cell.tok);
    cell = tail(cell);
  }
  ctx.state =
    st.rawScopes <= 1
      ? { ...st, ...NO_RAW }
      : { ...st, rawScopes: st.rawScopes - 1 };
  return [result, raw.reverse()];
};

// ---------------------------------------------------------------------
// Macros

/**
 * A macro: its scope, when its body expands, its arguments, the default
 * of an optional first argument, and its body.
 *
 * @see Text.Pandoc.TeX.Macro
 * @typedef {object} Macro
 * @property {'GlobalScope' | 'GroupScope'} scope
 * @property {'ExpandWhenDefined' | 'ExpandWhenUsed'} expansionPoint
 * @property {ArgSpec[]} argspecs
 * @property {Tok[] | null} optarg
 * @property {Tok[]} body
 */

/**
 * A macro's argument: numbered, or tokens to match; xparse's kinds bind
 * the next number. `skipSp` false and `trim` false are the `!` modifier.
 *
 * @see Text.Pandoc.TeX.ArgSpec
 * @typedef {{kind: 'ArgNum', num: number}
 *   | {kind: 'Pattern', toks: Tok[]}
 *   | {kind: 'BoolArg', skipSp: boolean, tok: Tok}
 *   | {kind: 'DelimArg', skipSp: boolean, open: Tok, close: Tok, dflt: Tok[] | null}
 *   | {kind: 'VerbArg'}
 *   | {kind: 'EmbellishArg', embs: [Tok, Tok[] | null][]}
 *   | {kind: 'ProcessedArg', procs: Tok[][], spec: ArgSpec}
 *   | {kind: 'BodyArg', trim: boolean, num: number}
 *   | {kind: 'VerbBodyArg', trim: boolean, num: number}} ArgSpec
 */

/**
 * A token at the place `at`: its text is no text of the source, so it spans
 * nothing there.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.setpos
 * @template {{type: import('../tex.js').TokType, text: string}} T
 * @param {Place} at
 * @param {T} tok
 * @returns {T & import('../tex.js').TokText}
 */
const setpos = (at, tok) => ({
  ...tok,
  source: at.source,
  line: at.line,
  column: at.column,
  start: at.start,
  end: at.start,
});

/**
 * Macros at the input's head expanded, unless the head is no control
 * sequence, is expanded already, or the reader is in verbatim mode.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.doMacros
 * @param {LPContext} ctx
 */
export function doMacros(ctx) {
  const { input, expanded, s } = ctx.state;
  if (expanded || input?.tok.type !== 'CtrlSeq' || s.verbatimMode) return;
  setInput(ctx, doMacrosOn(ctx, 1, input), true);
}

/**
 * The `n`th expansion of the macro at the head of `input`: its tokens
 * before the rest, or `input` itself where there is none.
 *
 * @see [Text.Pandoc.Readers.LaTeX.Parsing.doMacros']
 * @param {LPContext} ctx
 * @param {number} n Past 20, a loop: it throws.
 * @param {TokList} input
 * @returns {TokList}
 */
function doMacrosOn(ctx, n, input) {
  if (input?.tok.type !== 'CtrlSeq') return input;
  const t = input.tok;
  if (t.name === 'expandafter') {
    const next = tail(input);
    if (next !== null) {
      const ts = tail(next);
      // As in TeX, `\expandafter\def\csname name\endcsname` expands
      // `\csname` once, to `\name`, and not `\name` itself.
      const named =
        ts?.tok.type === 'CtrlSeq' && ts.tok.name === 'csname'
          ? trySpecialMacro(ctx, 'csname', tail(ts))
          : FAIL;
      const after = named === FAIL ? doMacrosOn(ctx, n, ts) : named;
      return combineTok(next.tok, after);
    }
  }
  if (t.name === 'begin' || t.name === 'end') {
    const [open, word, close, rest] = take3(input);
    if (
      open?.type === 'Symbol' &&
      open.text === '{' &&
      word?.type === 'Word' &&
      close?.type === 'Symbol' &&
      close.text === '}'
    ) {
      const expand = t.name === 'begin' ? handleMacros : endOfMacroEnvironment;
      return orInput(expand(ctx, n, t, word.text, rest), input);
    }
  }
  return orInput(handleMacros(ctx, n, t, t.name, tail(input)), input);
}

/**
 * `\end{name}` where `name` is a macro, which `\begin{name}` expanded:
 * `\endname`'s expansion, or nothing where it is no macro, as in LaTeX.
 * `FAIL` where the environment is no macro's.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.endOfMacroEnvironment
 * @param {LPContext} ctx
 * @param {number} n The expansion it is, as `doMacrosOn` counts.
 * @param {Tok} at The `\end`.
 * @param {string} name
 * @param {TokList} rest
 * @returns {TokList | typeof FAIL}
 */
function endOfMacroEnvironment(ctx, n, at, name, rest) {
  const [macros] = ctx.state.s.macros;
  if (!macros.has(name)) return FAIL;
  return macros.has(`end${name}`)
    ? handleMacros(ctx, n, at, `end${name}`, rest)
    : doMacrosOn(ctx, n, rest);
}

/**
 * An expansion, else `input`: Haskell's `<|> return inp`. An expansion to
 * nothing is the empty list, null, still an expansion.
 *
 * @see [Text.Pandoc.Readers.LaTeX.Parsing.doMacros']
 * @param {TokList | typeof FAIL} expansion
 * @param {TokList} input
 * @returns {TokList}
 */
const orInput = (expansion, input) => (expansion === FAIL ? input : expansion);

/**
 * The three tokens after the head, undefined past the end, and the stream
 * after them.
 *
 * @see [Text.Pandoc.Readers.LaTeX.Parsing.doMacros']
 * @param {TokCell} input
 * @returns {[Tok | undefined, Tok | undefined, Tok | undefined, TokList]}
 */
function take3(input) {
  const toks = [];
  let cell = tail(input);
  for (let k = 0; k < 3 && cell !== null; k++) {
    toks.push(cell.tok);
    cell = tail(cell);
  }
  return [toks[0], toks[1], toks[2], cell];
}

/**
 * `\expandafter`'s token before the expansion after it: a control word
 * joined with a word of letters that follows, its spaces kept after.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.combineTok
 * @param {Tok} t
 * @param {TokList} list
 * @returns {TokCell}
 */
function combineTok(t, list) {
  const w = list?.tok;
  if (
    t.type === 'CtrlSeq' &&
    list !== null &&
    w?.type === 'Word' &&
    [...w.text].every(isLetterOrAt)
  ) {
    const space = t.text.search(/[ \t]/);
    const [x1, x2] =
      space === -1
        ? [t.text, '']
        : [t.text.slice(0, space), t.text.slice(space)];
    const tok = { ...t, name: t.name + w.text, text: x1 + w.text + x2 };
    return { tok, next: tail(list) };
  }
  return { tok: t, next: list };
}

/**
 * `f`'s value, of TeX read from `tokens`. A macro loop it throws spans the
 * token it began at: what a macro expands to spans nothing of its own.
 *
 * @see none: spans are the port's own
 * @template T
 * @param {TokList} tokens
 * @param {() => T} f
 * @returns {T}
 */
function loopsAtTheirUse(tokens, f) {
  try {
    return f();
  } catch (e) {
    if (!(e instanceof PandocMacroLoop)) throw e;
    let cell = tokens;
    while (cell !== null && cell.tok.start !== e.start) cell = tail(cell);
    if (cell === null) throw e;
    // A control word's token takes the spaces after it.
    throw e.spanning(e.start, e.start + cell.tok.text.trimEnd().length);
  }
}

/**
 * The expansion of macro `name` at `at`, its arguments read from `rest`;
 * `FAIL` where it is no macro or its arguments do not parse. Throws where
 * macros expand without end.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.handleMacros
 * @param {LPContext} ctx
 * @param {number} n The expansion it is, as `doMacrosOn` counts.
 * @param {Tok} at
 * @param {string} name
 * @param {TokList} rest
 * @returns {TokList | typeof FAIL}
 */
function handleMacros(ctx, n, at, name, rest) {
  if (n > 20) throw new PandocMacroLoop(name, at.start, at.end);
  const macro = ctx.state.s.macros[0].get(name);
  if (macro === undefined) {
    // What a special macro gives may begin with a macro.
    const special = trySpecialMacro(ctx, name, rest);
    return special === FAIL ? FAIL : doMacrosOn(ctx, n + 1, special);
  }
  // A macro expanding to itself after an unknown command expands again at
  // the same position, each time in a fresh `doMacros` (Pandoc's #11088).
  const last = ctx.state.s.lastExpansion;
  const count =
    last?.name === name &&
    last.source === at.source &&
    last.line === at.line &&
    last.column === at.column
      ? last.count + 1
      : 1;
  if (count > 1000) throw new PandocMacroLoop(name, at.start, at.end);
  const { source, line, column } = at;
  const lastExpansion = { name, source, line, column, count };
  const read = (c) => {
    const args =
      macro.optarg === null
        ? getargs(1, new Map(), macro.argspecs)(c)
        : (() => {
            const x = option(macro.optarg, bracketedToks)(c);
            return x === FAIL
              ? FAIL
              : getargs(2, new Map([[1, x]]), macro.argspecs.slice(1))(c);
          })();
    return args;
  };
  const sub = {
    pos: 0,
    state: { ...ctx.state, input: rest, expanded: false },
    common: ctx.common,
  };
  const args =
    macro.expansionPoint === 'ExpandWhenUsed'
      ? withVerbatimMode(read)(sub)
      : read(sub);
  if (args === FAIL) return FAIL;
  updateLaTeXState(ctx, { lastExpansion });
  const after = sub.state.input;
  let result = after;
  const body = trailingNewlineAsSpace(macro.body, after);
  for (let k = body.length - 1; k >= 0; k--) {
    result = addTok(args, at, body[k], result);
  }
  return macro.expansionPoint === 'ExpandWhenUsed'
    ? doMacrosOn(ctx, n + 1, result)
    : result;
}

/**
 * A macro's argument. A processor makes its tokens as they are read:
 * `\SplitArgument` can ask for any number.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getargs
 * @typedef {Iterable<Tok>} Arg
 */

/**
 * An argument `f` makes the tokens of, once they are read.
 *
 * @see none: Haskell makes a value when it is used
 * @param {() => Iterable<Tok>} f
 * @returns {Arg}
 */
const lazily = (f) => ({ [Symbol.iterator]: () => f()[Symbol.iterator]() });

/**
 * An argument's tokens, the arguments it names, as a default may (`O{#2}`),
 * substituted; one naming itself, through others or not, left as written.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.handleMacros
 * @param {Map<number, Arg>} args
 * @param {Arg} x
 * @param {number[]} visited The arguments `x` is in, its own the first.
 * @returns {Generator<Tok, void>}
 */
function* resolveArg(args, x, visited) {
  for (const t of x) {
    if (isArgTok(t) && !visited.includes(t.arg)) {
      const named = args.get(t.arg);
      if (named !== undefined) {
        yield* resolveArg(args, named, [t.arg, ...visited]);
        continue;
      }
    }
    yield t;
  }
}

/**
 * A body's one final newline a space where a newline follows the use, as
 * TeX reads it: no blank line.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.handleMacros
 * @param {Tok[]} body
 * @param {TokList} after
 * @returns {Tok[]}
 */
function trailingNewlineAsSpace(body, after) {
  const [last, prev] = [body.at(-1), body.at(-2)];
  if (last?.type !== 'Newline' || prev?.type === 'Newline') return body;
  let cell = after;
  while (cell?.tok.type === 'Spaces' || cell?.tok.type === 'Comment') {
    cell = tail(cell);
  }
  if (cell?.tok.type !== 'Newline') return body;
  return [...body.slice(0, -1), { ...last, type: 'Spaces', text: ' ' }];
}

/**
 * A token of the same type and text, wherever it is.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.matchTok
 * @param {Tok} tok
 * @returns {Parser<Tok>}
 */
const matchTok = ({ type, text }) =>
  satisfyTok((t) => t.type === type && t.text === text);

/**
 * A pattern's tokens in turn, each as `matchPatternTok` reads it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.matchPattern
 * @param {Tok[]} toks
 * @returns {Parser<undefined>}
 */
const matchPattern = (toks) => {
  const ps = toks.map(matchPatternTok);
  return attempt((ctx) => {
    for (const p of ps) if (p(ctx) === FAIL) return FAIL;
    return undefined;
  });
};

/**
 * A line end before no blank line, and the spaces after it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.matchPatternTok
 * @type {Parser<undefined>}
 */
const lineEndSpaces = (ctx) =>
  endline(ctx) === FAIL ? FAIL : skipMany(whitespace)(ctx);

/**
 * A run of spaces with at most one line end in it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.matchPatternTok
 * @type {Parser<undefined>}
 */
const spaceRun = alt(
  (ctx) =>
    skipMany1(whitespace)(ctx) === FAIL ? FAIL : optional(lineEndSpaces)(ctx),
  lineEndSpaces,
);

/**
 * A token of a `\def`'s parameter text, as TeX matches it: a space a run of
 * them with at most one line end, a control sequence whatever spaces follow
 * it, `\par` a blank line too, and letters part of a word.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.matchPatternTok
 * @param {Tok} t
 * @returns {Parser<unknown>}
 */
function matchPatternTok(t) {
  if (t.type === 'Spaces') return spaceRun;
  if (t.type === 'CtrlSeq') {
    const same = controlSeq(t.name);
    return t.name === 'par' ? alt(same, parArg) : same;
  }
  return t.type === 'Word' ? matchWord(t.text) : matchTok(t);
}

/**
 * The letters `w`, in one word or several: what follows them in the last is
 * put back.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.matchWord
 * @param {string} w
 * @returns {Parser<undefined>}
 */
const matchWord = (w) => (ctx) => {
  const t = satisfyTok(
    ({ type, text }) =>
      type === 'Word' &&
      text !== '' &&
      (text.startsWith(w) || w.startsWith(text)),
  )(ctx);
  if (t === FAIL) return FAIL;
  if (t.text.length > w.length) pushBack(ctx, splitWord(t, w)[1]);
  else if (t.text !== w) return matchWord(w.slice(t.text.length))(ctx);
  return undefined;
};

/**
 * Put a token back before the input.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.pushBack
 * @param {LPContext} ctx
 * @param {Tok} t
 * @returns {void}
 */
const pushBack = (ctx, t) =>
  setInput(ctx, { tok: t, next: ctx.state.input }, ctx.state.expanded);

/**
 * A word's token as two, the first of the text `head` it starts with. A
 * token from an expansion spans nothing; its pieces neither.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.matchWord
 * @see Text.Pandoc.Readers.LaTeX.Parsing.argTok
 * @see Text.Pandoc.Readers.LaTeX.Parsing.ruleSpecs
 * @param {Tok} t
 * @param {string} head
 * @returns {[Tok, Tok]}
 */
function splitWord(t, head) {
  const at = t.start === t.end ? t.start : t.start + head.length;
  return [
    { ...t, text: head, end: at },
    {
      ...t,
      text: t.text.slice(head.length),
      column: t.column + codePoints(head, 0, head.length),
      start: at,
    },
  ];
}

/**
 * A token of an argument `toks` delimits: a letter of a word at a time where
 * they start with one, so they are found inside it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.argTok
 * @param {Tok[]} toks
 * @returns {Parser<Tok>}
 */
const argTok = (toks) => (ctx) => {
  const t = anyTok(ctx);
  if (toks[0]?.type !== 'Word' || t === FAIL || t.type !== 'Word') return t;
  const letter = characterAt(t.text, 0);
  if (letter === t.text) return t;
  const [head, rest] = splitWord(t, letter);
  pushBack(ctx, rest);
  return head;
};

/**
 * The letters of a word read one at a time joined again.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.joinWords
 * @param {Tok[]} ts
 * @returns {Tok[]}
 */
function joinWords(ts) {
  const out = [];
  for (const t of ts) {
    const last = out.at(-1);
    if (t.type === 'Word' && last?.type === 'Word') {
      out[out.length - 1] = { ...last, text: last.text + t.text, end: t.end };
    } else out.push(t);
  }
  return out;
}

/**
 * The control sequence `name`, at the place `at`.
 *
 * @see none: Haskell writes each token out
 * @param {Place} at
 * @param {string} name
 * @returns {Tok}
 */
const ctrlSeqAt = (at, name) =>
  setpos(at, { type: 'CtrlSeq', name, text: `\\${name} ` });

/**
 * An environment's body up to `pattern`, groups in it as written.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getargs
 * @param {Tok[]} pattern
 * @returns {Parser<Tok[]>}
 */
const upTo = (pattern) =>
  attempt((ctx) => {
    const parts = manyTill(groupOrTok, matchPattern(pattern))(ctx);
    return parts === FAIL ? FAIL : parts.flat();
  });

/**
 * A macro's argument up to `pattern`: as in TeX, the braces around the whole
 * of it go, not those of a group in it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getargs
 * @param {Tok[]} pattern
 * @returns {Parser<Tok[]>}
 */
const delimitedArg = (pattern) => {
  const part = alt(
    rawGroup,
    /** @type {Parser<[null, Tok[]]>} */ (ctx) => {
      const t = argTok(pattern)(ctx);
      return t === FAIL ? FAIL : [null, [t]];
    },
  );
  return attempt((ctx) => {
    const parts = manyTill(part, matchPattern(pattern))(ctx);
    if (parts === FAIL) return FAIL;
    const [[inner] = [null]] = parts;
    if (parts.length === 1 && inner !== null) return inner;
    return joinWords(parts.flatMap(([, ts]) => ts));
  });
};

/**
 * An argument nothing delimits, spaces before it skipped: a group, a token,
 * or a blank line's `\par`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getargs
 * @type {Parser<Tok[]>}
 */
const spacedArg = attempt((ctx) =>
  sp(ctx) === FAIL ? FAIL : alt(bracedOrToken, parArg)(ctx),
);

/**
 * `p` after `sp`, or with no spaces skipped where `skipSp` is false (`!`).
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getargs
 * @template T
 * @param {boolean} skipSp
 * @param {Parser<T>} p
 * @returns {Parser<T>}
 */
const afterSp = (skipSp, p) =>
  attempt((ctx) => (skipSp && sp(ctx) === FAIL ? FAIL : p(ctx)));

/**
 * A macro's arguments by their specs, added to those of `argmap`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getargs
 * @param {number} num The number the next one binds where its spec carries
 *   none.
 * @param {Map<number, Arg>} argmap
 * @param {ArgSpec[]} specs
 * @returns {Parser<Map<number, Arg>>}
 */
function getargs(num, argmap, specs) {
  return (ctx) => {
    const map = new Map(argmap);
    for (let k = 0; k < specs.length; k++) {
      const spec = specs[k];
      const next = specs[k + 1];
      switch (spec.kind) {
        case 'Pattern':
          if (matchPattern(spec.toks)(ctx) === FAIL) return FAIL;
          break;
        case 'ArgNum':
        case 'BodyArg':
        case 'VerbBodyArg': {
          let x;
          if (next?.kind === 'Pattern') {
            const upToNext = spec.kind === 'ArgNum' ? delimitedArg : upTo;
            x = upToNext(next.toks)(ctx);
            if (x === FAIL) return FAIL;
            if (spec.kind === 'BodyArg' && spec.trim) x = trimSpaceToks(x);
            if (spec.kind === 'VerbBodyArg') x = verbatimBodyToks(spec.trim, x);
            k++;
          } else {
            x = spacedArg(ctx);
            if (x === FAIL) return FAIL;
          }
          map.set(spec.num, x);
          num = spec.num + 1;
          break;
        }
        case 'BoolArg': {
          const yes = option(false, (/** @type {LPContext} */ c) =>
            afterSp(spec.skipSp, matchTok(spec.tok))(c) === FAIL ? FAIL : true,
          )(ctx);
          const value = yes ? 'BooleanTrue' : 'BooleanFalse';
          map.set(num++, [ctrlSeqAt(spec.tok, value)]);
          break;
        }
        case 'DelimArg': {
          const missing = spec.dflt ?? [ctrlSeqAt(spec.open, 'NoValue')];
          const delimited = delimitedToks(spec.open, spec.close);
          const x = option(missing, afterSp(spec.skipSp, delimited))(ctx);
          if (x === FAIL) return FAIL;
          map.set(num++, x);
          break;
        }
        case 'VerbArg': {
          const x = verbatimArg(ctx);
          if (x === FAIL) return FAIL;
          map.set(num++, x);
          break;
        }
        case 'EmbellishArg': {
          const seen = grabEmbellishments(spec.embs)(ctx);
          spec.embs.forEach(([t, dflt], i) => {
            map.set(num + i, seen.get(i) ?? dflt ?? [ctrlSeqAt(t, 'NoValue')]);
          });
          num += spec.embs.length;
          break;
        }
        case 'ProcessedArg': {
          const newargs = getargs(num, new Map(), [spec.spec])(ctx);
          if (newargs === FAIL) return FAIL;
          for (const [i, x] of newargs) {
            const y = applyArgProcessors(ctx, spec.procs, x);
            map.set(i, y);
          }
          num += newargs.size;
          break;
        }
      }
    }
    return map;
  };
}

/**
 * Embellishments, in any order, each once: their arguments by index in
 * `embs`, those not there left out.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getargs
 * @param {[Tok, Tok[] | null][]} embs Each one's token and default.
 * @returns {(ctx: LPContext) => Map<number, Tok[]>} A parser that never fails.
 */
function grabEmbellishments(embs) {
  return (ctx) => {
    const seen = new Map();
    while (seen.size < embs.length) {
      const got = attempt((/** @type {LPContext} */ c) => {
        if (sp(c) === FAIL) return FAIL;
        const i = alt(
          ...embs
            .map(/** @returns {[Tok, number]} */ ([t], j) => [t, j])
            .filter(([, j]) => !seen.has(j))
            .map(
              ([t, j]) =>
                (d) =>
                  matchTok(t)(d) === FAIL ? FAIL : j,
            ),
        )(c);
        if (i === FAIL) return FAIL;
        const x = bracedOrOne(c);
        return x === FAIL ? FAIL : [i, x];
      })(ctx);
      if (got === FAIL) break;
      seen.set(got[0], got[1]);
    }
    return seen;
  };
}

/**
 * A macro body's token before `acc`, at the macro's position: an argument
 * replaced by its tokens, a deferred one made an argument. An argument the
 * macro does not have gives null: what follows is dropped too.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.addTok
 * @param {Map<number, Arg>} args
 * @param {Tok} at
 * @param {Tok} t
 * @param {TokList} acc
 * @returns {TokList}
 */
function addTok(args, at, t, acc) {
  if (t.type === 'DeferredArg') {
    return { tok: setpos(at, { ...t, type: 'Arg' }), next: acc };
  }
  if (t.type === 'Arg') {
    const x = args.get(t.arg);
    // Haskell's `mzero` in the list: nothing, what follows dropped too.
    if (x === undefined) return null;
    return addArg(at, streamOf(resolveArg(args, x, [t.arg])), acc);
  }
  return { tok: placed(at, t, acc), next: acc };
}

/**
 * An argument's tokens before `acc`, each made as it is read: a `#1` in them
 * stays.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.addTok
 * @param {Tok} at
 * @param {TokList} xs
 * @param {TokList} acc
 * @returns {TokList}
 */
function addArg(at, xs, acc) {
  if (xs === null) return acc;
  const rest = tail(xs);
  return {
    tok: placed(at, xs.tok, rest ?? acc),
    next: () => addArg(at, rest, acc),
  };
}

/**
 * A token at the macro's position, a control word before a word spaced from
 * it (Pandoc's #4007).
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.addTok
 * @param {Tok} at
 * @param {Tok} t
 * @param {TokList} after
 * @returns {Tok}
 */
function placed(at, t, after) {
  const spaced =
    t.type === 'CtrlSeq' &&
    after?.tok.type === 'Word' &&
    t.text !== '' &&
    isLetter([...t.text].at(-1) ?? '');
  return setpos(at, spaced ? { ...t, text: `${t.text} ` } : t);
}

/**
 * The expansion of a macro Pandoc handles itself, low-level TeX its macro
 * type cannot hold: `\xspace`, `\csname`, the conditionals `doIf` takes,
 * `\ifstrequal`, xparse's own commands and LaTeX3's evaluators. `FAIL` for
 * any other.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.trySpecialMacro
 * @param {LPContext} ctx
 * @param {string} name
 * @param {TokList} rest
 * @returns {TokList | typeof FAIL}
 */
function trySpecialMacro(ctx, name, rest) {
  switch (name) {
    case 'xspace': {
      const expanded = doMacrosOn(ctx, 1, rest);
      const w = expanded?.tok;
      if (w?.type === 'Word' && isAlphaNum([...w.text][0] ?? '')) {
        /** @type {Tok} */
        const space = { ...w, type: 'Spaces', text: ' ', end: w.start };
        return { tok: space, next: expanded };
      }
      return expanded;
    }
    case 'csname':
      return handleIf(ctx, csnameParser, rest);
    case 'iftrue':
      return doIf(ctx, true, rest);
    case 'iffalse':
      return doIf(ctx, false, rest);
    case 'ifmmode':
      return doIf(ctx, ctx.state.s.mathMode, rest);
    case 'ifstrequal':
      return handleIf(ctx, ifStrequalParser, rest);
    case 'ProcessList':
      return handleIf(ctx, processListParser, rest);
    case 'UseName':
      return handleIf(ctx, useNameParser, rest);
    case 'ExpandArgs':
      return handleIf(ctx, expandArgsParser, rest);
    case 'inteval':
      return handleEval(ctx, evalInteval, rest);
    case 'fpeval':
      return handleEval(ctx, evalFpeval, rest);
    // Dimensions are not evaluated: the expression in their place.
    case 'dimeval':
    case 'skipeval':
      return handleEval(ctx, strip, rest);
    default: {
      const xparseIf = XPARSE_IFS.get(name);
      return xparseIf === undefined ? FAIL : handleIf(ctx, xparseIf, rest);
    }
  }
}

/**
 * What a conditional leaves of `rest`, read in a fresh state; `FAIL` where
 * it does not parse.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.handleIf
 * @param {LPContext} ctx
 * @param {Parser<TokList>} parser
 * @param {TokList} rest
 * @returns {TokList | typeof FAIL}
 */
function handleIf(ctx, parser, rest) {
  const { options } = ctx.state.s;
  const sub = lpContext(
    rest,
    defaultLaTeXState(options),
    undefined,
    ctx.common,
  );
  return parser(sub);
}

/**
 * What opens a conditional in TeX itself, a `\fi` to close it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.primitiveConditionalNames
 * @type {Set<string>}
 */
const PRIMITIVE_CONDITIONALS = new Set([
  'if',
  'ifcase',
  'ifcat',
  'ifcsname',
  'ifdefined',
  'ifdim',
  'ifeof',
  'iffalse',
  'iffontchar',
  'ifhbox',
  'ifhmode',
  'ifincsname',
  'ifinner',
  'ifmmode',
  'ifnum',
  'ifodd',
  'iftrue',
  'ifvbox',
  'ifvmode',
  'ifvoid',
  'ifx',
]);

/**
 * A conditional's branch `b` takes, before what follows its `\fi`; the
 * other skipped unexpanded, as TeX skips it. A macro that is one primitive
 * conditional, as `\newif` makes, nests as one. `FAIL` where no `\fi`
 * ends it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.doIf
 * @param {LPContext} ctx
 * @param {boolean} b
 * @param {TokList} rest
 * @returns {TokList | typeof FAIL}
 */
function doIf(ctx, b, rest) {
  const conditionals = new Set(PRIMITIVE_CONDITIONALS);
  for (const table of ctx.state.s.macros) {
    for (const [name, m] of table) {
      if (
        m.argspecs.length === 0 &&
        m.optarg === null &&
        m.body.length === 1 &&
        m.body[0].type === 'CtrlSeq' &&
        PRIMITIVE_CONDITIONALS.has(m.body[0].name)
      ) {
        conditionals.add(name);
      }
    }
  }
  const split = splitConditional(conditionals, rest);
  if (split === FAIL) return FAIL;
  const [ifToks, elseToks, after] = split;
  return prepend(b ? ifToks : elseToks, after);
}

/**
 * A conditional's tokens before its `\else` or `\fi`, those of its
 * `\else` branch, and the stream after its `\fi`; `FAIL` where no `\fi`
 * ends it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.splitConditional
 * @param {Set<string>} conditionals
 * @param {TokList} list
 * @returns {[Tok[], Tok[], TokList] | typeof FAIL}
 */
function splitConditional(conditionals, list) {
  /** @type {Tok[][]} */
  const branches = [[]];
  let depth = 0;
  for (let cell = list; cell !== null; cell = tail(cell)) {
    const t = cell.tok;
    if (t.type === 'CtrlSeq') {
      if (t.name === 'fi' && depth === 0) {
        return [branches[0], branches[1] ?? [], tail(cell)];
      }
      if (t.name === 'else' && depth === 0 && branches.length === 1) {
        branches.push([]);
        continue;
      }
      if (t.name === 'fi') depth--;
      else if (conditionals.has(t.name)) depth++;
    }
    branches[branches.length - 1].push(t);
  }
  return FAIL;
}

/**
 * A braced argument's tokens, or one token of any kind.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.ifStrequalParser
 * @see Text.Pandoc.Readers.LaTeX.Parsing.xparseIf
 * @type {Parser<Tok[]>}
 */
const bracedOrOne = alt(
  (ctx) => braced(ctx),
  (ctx) => {
    const t = anyTok(ctx);
    return t === FAIL ? FAIL : [t];
  },
);

/**
 * `\ifstrequal{a}{b}{yes}{no}`: the branch the strings' equality takes.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.ifStrequalParser
 * @type {Parser<TokList>}
 */
function ifStrequalParser(ctx) {
  const str1 = bracedOrOne(ctx);
  if (str1 === FAIL) return FAIL;
  const str2 = bracedOrOne(ctx);
  if (str2 === FAIL) return FAIL;
  const yes = withVerbatimMode(bracedOrOne)(ctx);
  if (yes === FAIL) return FAIL;
  const no = withVerbatimMode(bracedOrOne)(ctx);
  if (no === FAIL) return FAIL;
  const equal = untokenize(str1) === untokenize(str2);
  return prepend(equal ? yes : no, ctx.state.input);
}

/**
 * Where the parse is: Pandoc's `getPosition`, as a token's place.
 *
 * @see Text.Parsec.Prim.getPosition
 * @param {LPContext} ctx
 * @returns {Place}
 */
const here = (ctx) => ({
  source: ctx.state.source,
  line: ctx.state.line,
  column: ctx.state.column,
  start: ctx.state.at,
});

/**
 * `ts` in braces, the braces at the place `at`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.processListParser
 * @see Text.Pandoc.Readers.LaTeX.Parsing.applyArgProcessor
 * @param {Place} at
 * @param {Tok[]} ts
 * @returns {Tok[]}
 */
const braceGroupAt = (at, ts) => [
  setpos(at, { type: 'Symbol', text: '{' }),
  ...ts,
  setpos(at, { type: 'Symbol', text: '}' }),
];

/**
 * Whether a token is spaces, a newline or a comment.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.applyArgProcessor
 * @param {Tok} t
 * @returns {boolean}
 */
const isSpaceLike = (t) =>
  t.type === 'Spaces' || t.type === 'Newline' || t.type === 'Comment';

/**
 * Tokens without the spaces, newlines and comments among them.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isNoValueArg
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isBooleanTrueArg
 * @param {Tok[]} ts
 * @returns {Tok[]}
 */
const nonSpace = (ts) => ts.filter((t) => !isSpaceLike(t));

/**
 * An xparse conditional, `\IfNoValueTF` and its kin: the branch the test
 * of its first argument takes; `hasTrue` and `hasFalse` whether it has a
 * true and a false branch.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.xparseIf
 * @param {(arg: Tok[]) => boolean} test
 * @param {boolean} hasTrue
 * @param {boolean} hasFalse
 * @returns {Parser<TokList>}
 */
function xparseIf(test, hasTrue, hasFalse) {
  // Spaces and comments may come between the arguments.
  const grabArg = withVerbatimMode((ctx) =>
    spaces(ctx) === FAIL ? FAIL : bracedOrOne(ctx),
  );
  const branch = (has) => (has ? grabArg : () => []);
  const [yes, no] = [branch(hasTrue), branch(hasFalse)];
  return (ctx) => {
    const arg = grabArg(ctx);
    if (arg === FAIL) return FAIL;
    const trueToks = yes(ctx);
    if (trueToks === FAIL) return FAIL;
    const falseToks = no(ctx);
    if (falseToks === FAIL) return FAIL;
    return prepend(test(arg) ? trueToks : falseToks, ctx.state.input);
  };
}

/**
 * Whether an argument is what xparse binds to one not given: `\NoValue`, or
 * `-NoValue-` as text.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isNoValueArg
 * @param {Tok[]} toks
 * @returns {boolean}
 */
function isNoValueArg(toks) {
  const ts = nonSpace(toks);
  if (ts.length === 1)
    return ts[0].type === 'CtrlSeq' && ts[0].name === 'NoValue';
  return (
    ts.length === 3 &&
    ts[0].type === 'Symbol' &&
    ts[0].text === '-' &&
    ts[1].type === 'Word' &&
    ts[1].text === 'NoValue' &&
    ts[2].type === 'Symbol' &&
    ts[2].text === '-'
  );
}

/**
 * Whether an argument is what xparse binds to a star given: `\BooleanTrue`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isBooleanTrueArg
 * @param {Tok[]} toks
 * @returns {boolean}
 */
function isBooleanTrueArg(toks) {
  const ts = nonSpace(toks);
  return (
    ts.length === 1 && ts[0].type === 'CtrlSeq' && ts[0].name === 'BooleanTrue'
  );
}

/**
 * Whether an argument is empty or blanks only, as `\IfBlankTF` tests.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isBlankArg
 * @param {Tok[]} toks
 * @returns {boolean}
 */
const isBlankArg = (toks) => toks.every(isSpaceLike);

/**
 * xparse's conditionals, by name: `IfNoValueTF` and its kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.trySpecialMacro
 * @type {Map<string, Parser<TokList>>}
 */
const XPARSE_IFS = new Map(
  /** @type {[string, (toks: Tok[]) => boolean][]} */ ([
    ['NoValue', isNoValueArg],
    ['Value', (ts) => !isNoValueArg(ts)],
    ['Boolean', isBooleanTrueArg],
    ['Blank', isBlankArg],
  ]).flatMap(
    /** @returns {[string, Parser<TokList>][]} */ ([kind, test]) => [
      [`If${kind}TF`, xparseIf(test, true, true)],
      [`If${kind}T`, xparseIf(test, true, false)],
      [`If${kind}F`, xparseIf(test, false, true)],
    ],
  ),
);

/**
 * `\ProcessList{list}{tokens}`: the tokens before each item of the list,
 * braced.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.processListParser
 * @type {Parser<TokList>}
 */
const processListParser = withVerbatimMode((ctx) => {
  const pos = here(ctx);
  if (spaces(ctx) === FAIL) return FAIL;
  const list = bracedOrOne(ctx);
  if (list === FAIL || spaces(ctx) === FAIL) return FAIL;
  const fn = bracedOrOne(ctx);
  if (fn === FAIL) return FAIL;
  const out = [];
  for (let g = tokGroup(list); g !== null; g = tokGroup(g[1])) {
    out.push(...fn, ...braceGroupAt(pos, g[0]));
  }
  return prepend(out, ctx.state.input);
});

/**
 * `\UseName{string}`: the control sequence the string names.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.useNameParser
 * @type {Parser<TokList>}
 */
function useNameParser(ctx) {
  const pos = here(ctx);
  const name = withVerbatimMode(spacedBraced)(ctx);
  if (name === FAIL) return FAIL;
  return { tok: ctrlSeqAt(pos, untokenize(name)), next: ctx.state.input };
}

/**
 * A braced argument after any spaces, blank lines among them.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.useNameParser
 * @see Text.Pandoc.Readers.LaTeX.Parsing.expandArgsParser
 * @type {Parser<Tok[]>}
 */
const spacedBraced = (ctx) => (spaces(ctx) === FAIL ? FAIL : braced(ctx));

/**
 * A token a control sequence's name may hold: characters, but no brace.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.csnameParser
 * @type {Parser<Tok>}
 */
const nameTok = satisfyTok(
  (t) =>
    t.type === 'Word' ||
    t.type === 'Spaces' ||
    (t.type === 'Symbol' && t.text !== '{' && t.text !== '}'),
);

/**
 * `\csname name\endcsname`: the control sequence `name` names, its text as
 * written; a name of characters only, as nothing in it is expanded.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.csnameParser
 * @type {Parser<TokList>}
 */
const csnameParser = withVerbatimMode((ctx) => {
  const pos = here(ctx);
  const nameToks = many(nameTok)(ctx);
  if (nameToks === FAIL) return FAIL;
  const end = controlSeq('endcsname')(ctx);
  const name = untokenize(nameToks);
  if (end === FAIL || name === '') return FAIL;
  const text = `\\csname ${name}${end.text}`;
  return {
    tok: setpos(pos, { type: 'CtrlSeq', name, text }),
    next: ctx.state.input,
  };
});

/**
 * What `\ExpandArgs` makes of an argument, by its letter of the spec.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.expandArgsParser
 * @type {Record<string, Parser<Tok[]>>}
 */
const EXPAND_ARG = {
  // a string made a control sequence
  c: (ctx) => {
    const pos = here(ctx);
    const name = spacedBraced(ctx);
    return name === FAIL ? FAIL : [ctrlSeqAt(pos, untokenize(name))];
  },
  // a braced argument as it is
  n: (ctx) => {
    const pos = here(ctx);
    const toks = spacedBraced(ctx);
    return toks === FAIL ? FAIL : braceGroupAt(pos, toks);
  },
  // a single token as it is
  N: (ctx) => {
    if (spaces(ctx) === FAIL) return FAIL;
    const t = anyTok(ctx);
    return t === FAIL ? FAIL : [t];
  },
};

/**
 * `\ExpandArgs{spec}\cmd{arg1}…`: the command before its arguments, each
 * made as its letter of the spec says.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.expandArgsParser
 * @type {Parser<TokList>}
 */
const expandArgsParser = withVerbatimMode((ctx) => {
  const spec = spacedBraced(ctx);
  if (spec === FAIL || spaces(ctx) === FAIL) return FAIL;
  const cmd = anyTok(ctx);
  if (cmd === FAIL) return FAIL;
  const args = [];
  for (const c of untokenize(spec)) {
    const transform = EXPAND_ARG[c];
    const x = transform === undefined ? FAIL : transform(ctx);
    if (x === FAIL) return FAIL;
    args.push(...x);
  }
  return { tok: cmd, next: prepend(args, ctx.state.input) };
});

/**
 * A LaTeX3 evaluator, `\inteval` and its kin: its braced argument, macros
 * in it expanded as it is read, evaluated in its place; where it will not
 * evaluate, its text, logged as skipped. `FAIL` where it has no argument.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.handleEval
 * @param {LPContext} ctx
 * @param {(arg: string) => string | null} evaluator
 * @param {TokList} rest
 * @returns {TokList | typeof FAIL}
 */
function handleEval(ctx, evaluator, rest) {
  const sub = {
    pos: 0,
    state: { ...ctx.state, input: rest, expanded: false },
    common: ctx.common,
  };
  const { at } = sub.state;
  const toks = braced(sub);
  if (toks === FAIL) return FAIL;
  const arg = untokenize(toks);
  let result = evaluator(arg);
  if (result === null) {
    const fields = { contents: `evaluation of ${arg}`, pos: at };
    report(ctx, message('SkippedContent', at, sub.state.at, fields));
    result = arg;
  }
  // Pandoc evaluates in a parse of its own, named `eval`.
  const made = [...tokenize(result, 0, { line: 1, column: 1 })].map((t) => ({
    ...t,
    source: 'eval',
    start: at,
    end: at,
  }));
  return prepend(made, sub.state.input);
}

// ---------------------------------------------------------------------
// Tokens and arguments

/**
 * Whether a token is a control sequence.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isCtrlSeq
 * @param {Tok} t
 * @returns {t is CtrlSeqTok}
 */
const isCtrlSeq = (t) => t.type === 'CtrlSeq';

/**
 * Whether a token is a symbol.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isSymbolTok
 * @param {Tok} t
 * @returns {boolean}
 */
const isSymbolTok = (t) => t.type === 'Symbol';

/**
 * Whether a token is a newline.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isNewlineTok
 * @param {Tok} t
 * @returns {boolean}
 */
export const isNewlineTok = (t) => t.type === 'Newline';

/**
 * Whether a token is a word: letters and digits.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isWordTok
 * @param {Tok} t
 * @returns {boolean}
 */
export const isWordTok = (t) => t.type === 'Word';

/**
 * Whether a token is a macro's argument, `#1`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isArgTok
 * @param {Tok} t
 * @returns {t is import('../tex.js').ArgTok & {type: 'Arg'}}
 */
export const isArgTok = (t) => t.type === 'Arg';

/**
 * Whether a token is spaces and tabs.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isSpaceTok
 * @param {Tok} t
 * @returns {boolean}
 */
const isSpaceTok = (t) => t.type === 'Spaces';

/**
 * Whether a token is a comment.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isCommentTok
 * @param {Tok} t
 * @returns {boolean}
 */
const isCommentTok = (t) => t.type === 'Comment';

/**
 * Any control sequence.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.anyControlSeq
 * @type {Parser<CtrlSeqTok>}
 */
export const anyControlSeq = satisfyTok(isCtrlSeq);

/**
 * Any symbol.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.anySymbol
 * @type {Parser<Tok>}
 */
export const anySymbol = satisfyTok(isSymbolTok);

/**
 * Any token.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.anyTok
 * @type {Parser<Tok>}
 */
export const anyTok = satisfyTok(() => true);

/**
 * Whether a token is of one of `types`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.tokTypeIn
 * @param {import('../tex.js').TokType[]} types
 * @returns {(t: Tok) => boolean}
 */
export const tokTypeIn = (types) => (t) => types.includes(t.type);

/**
 * A token of spaces, a newline or a comment.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.spaces
 * @type {Parser<Tok>}
 */
const spaceLike = satisfyTok(tokTypeIn(['Comment', 'Spaces', 'Newline']));

/**
 * Spaces, newlines and comments, if any: blank lines too.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.spaces
 * @type {Parser<undefined>}
 */
export const spaces = skipMany(spaceLike);

/**
 * `spaces`, one token of them at least.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.spaces1
 * @type {Parser<undefined>}
 */
export const spaces1 = skipMany1(spaceLike);

/**
 * The parsers `controlSeq` has made, by name.
 *
 * @type {Map<string, Parser<CtrlSeqTok>>}
 */
const controlSeqs = new Map();

/**
 * The control sequence `name`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.controlSeq
 * @param {string} name
 * @returns {Parser<CtrlSeqTok>}
 */
export function controlSeq(name) {
  let p = controlSeqs.get(name);
  if (p === undefined) {
    p = satisfyTok(
      /** @returns {t is CtrlSeqTok} */ (t) =>
        t.type === 'CtrlSeq' && t.name === name,
    );
    controlSeqs.set(name, p);
  }
  return p;
}

/**
 * The parsers `symbol` has made, by character.
 *
 * @type {Map<string, Parser<Tok>>}
 */
const symbols = new Map();

/**
 * A symbol starting with `c`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.symbol
 * @param {string} c
 * @returns {Parser<Tok>}
 */
export function symbol(c) {
  let p = symbols.get(c);
  if (p === undefined) {
    p = satisfyTok((t) => t.type === 'Symbol' && t.text[0] === c);
    symbols.set(c, p);
  }
  return p;
}

/**
 * A symbol starting with one of `cs`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.symbolIn
 * @param {string} cs
 * @returns {Parser<Tok>}
 */
export const symbolIn = (cs) =>
  satisfyTok(
    (t) => t.type === 'Symbol' && t.text !== '' && cs.includes(t.text[0]),
  );

/**
 * Spaces and tabs, as their token.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.whitespace
 * @type {Parser<Tok>}
 */
const spaceToken = satisfyTok(isSpaceTok);

/**
 * Spaces and tabs.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.whitespace
 * @type {Parser<undefined>}
 */
export const whitespace = (ctx) =>
  spaceToken(ctx) === FAIL ? FAIL : undefined;

/**
 * A newline, as its token.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.newlineTok
 * @type {Parser<Tok>}
 */
const newlineToken = satisfyTok(isNewlineTok);

/**
 * A newline.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.newlineTok
 * @type {Parser<undefined>}
 */
export const newlineTok = (ctx) =>
  newlineToken(ctx) === FAIL ? FAIL : undefined;

/**
 * A comment, as its token.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.comment
 * @type {Parser<Tok>}
 */
const commentToken = satisfyTok(isCommentTok);

/**
 * A comment, without the newline that ends it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.comment
 * @type {Parser<undefined>}
 */
export const comment = (ctx) => (commentToken(ctx) === FAIL ? FAIL : undefined);

/**
 * Blank space: spaces and tabs, then a newline.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.blankline
 * @type {Parser<undefined>}
 */
export const blankline = attempt((ctx) =>
  skipMany(whitespace)(ctx) === FAIL ? FAIL : newlineTok(ctx),
);

/**
 * No blank line here; nothing is read.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.endline
 * @type {Parser<undefined>}
 */
const notBlankline = notFollowedBy(blankline);

/**
 * A newline before more input that is no blank line.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.endline
 * @type {Parser<undefined>}
 */
export const endline = attempt((ctx) => {
  if (newlineTok(ctx) === FAIL || lookAhead(anyTok)(ctx) === FAIL) return FAIL;
  return notBlankline(ctx);
});

/**
 * Spaces and comments, if any, on one line.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.sp
 * @type {Parser<undefined>}
 */
const spacesOrComments = skipMany(alt(whitespace, comment));

/**
 * Spaces and comments, then at most one newline and more of them: no blank
 * line.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.sp
 * @type {Parser<undefined>}
 */
export const sp = (ctx) => {
  if (optional(spacesOrComments)(ctx) === FAIL) return FAIL;
  return optional((/** @type {LPContext} */ c) =>
    endline(c) === FAIL ? FAIL : spacesOrComments(c),
  )(ctx);
};

/**
 * The characters TeX gives a meaning of their own.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.specialChars
 * @type {Set<string>}
 */
export const SPECIAL_CHARS = new Set('#$%&~_^\\{}');

/**
 * A word of one character, or a symbol not special.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.singleCharTok
 * @type {Parser<Tok>}
 */
const singleCharTok = satisfyTok(
  (t) =>
    (t.type === 'Word' && [...t.text].length === 1) ||
    (t.type === 'Symbol' && ![...t.text].some((c) => SPECIAL_CHARS.has(c))),
);

/**
 * A one-character word or a symbol not special; else a word's first
 * character, the rest of it put back.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.singleChar
 * @type {Parser<Tok>}
 */
export const singleChar = alt(singleCharTok, (ctx) => {
  const t = disablingWithRaw(satisfyTok(isWordTok))(ctx);
  if (t === FAIL) return FAIL;
  const first = characterAt(t.text, 0);
  const split = t.start + first.length;
  /** @type {Tok} */
  const head = { ...t, text: first, end: split };
  /** @type {Tok} */
  const rest = {
    ...t,
    text: t.text.slice(first.length),
    column: t.column + 1,
    start: split,
  };
  setInput(ctx, prepend([head, rest], ctx.state.input), ctx.state.expanded);
  return anyTok(ctx);
});

/**
 * A `^^` escape's character.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.primEscape
 * @type {Parser<string>}
 */
export function primEscape(ctx) {
  const t = satisfyTok(tokTypeIn(['Esc1', 'Esc2']))(ctx);
  if (t === FAIL) return FAIL;
  if (t.type === 'Esc1') {
    const code = codePoint(characterAt(t.text, 2));
    return String.fromCodePoint(
      code >= 64 && code <= 127 ? code - 64 : code + 64,
    );
  }
  return String.fromCodePoint(Number.parseInt(t.text.slice(2), 16));
}

/**
 * A copy of the macro table pushed, for a group to change.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bgroup
 * @see Text.Pandoc.Readers.LaTeX.Parsing.env
 * @param {LPContext} ctx
 */
const pushGroup = (ctx) => {
  const { macros } = ctx.state.s;
  updateLaTeXState(ctx, { macros: [macros[0], ...macros] });
};

/**
 * The innermost group's macro table dropped, but never the last one.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.popGroupMacros
 * @param {LPContext} ctx
 */
export const popGroupMacros = (ctx) => {
  const { macros } = ctx.state.s;
  if (macros.length > 1) updateLaTeXState(ctx, { macros: macros.slice(1) });
};

/**
 * What opens a group: `{`, `\bgroup` or `\begingroup`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bgroup
 * @type {Parser<Tok>}
 */
const openGroup = alt(
  symbol('{'),
  controlSeq('bgroup'),
  controlSeq('begingroup'),
);

/**
 * What closes a group: `}`, `\egroup` or `\endgroup`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.egroup
 * @type {Parser<Tok>}
 */
const closeGroup = alt(
  symbol('}'),
  controlSeq('egroup'),
  controlSeq('endgroup'),
);

/**
 * A group's opening, a copy of the macro table pushed for it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bgroup
 * @type {Parser<Tok>}
 */
export const bgroup = attempt((ctx) => {
  if (optional(sp)(ctx) === FAIL) return FAIL;
  const t = openGroup(ctx);
  if (t === FAIL) return FAIL;
  pushGroup(ctx);
  return t;
});

/**
 * A group's closing, its macro table popped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.egroup
 * @type {Parser<Tok>}
 */
export const egroup = (ctx) => {
  const t = closeGroup(ctx);
  if (t === FAIL) return FAIL;
  popGroupMacros(ctx);
  return t;
};

/**
 * `parser`'s values in a group, joined by `mconcat`; `{{a}}` read as
 * `{a}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.grouped
 * @template T
 * @param {Parser<T>} parser
 * @param {(xs: T[]) => T} mconcat
 * @returns {Parser<T>}
 */
export function grouped(parser, mconcat) {
  const body = manyTill(parser, egroup);
  const self = attempt((/** @type {LPContext} */ ctx) => {
    if (bgroup(ctx) === FAIL) return FAIL;
    const inner = attempt((/** @type {LPContext} */ c) => {
      const x = self(c);
      return x === FAIL || egroup(c) === FAIL ? FAIL : x;
    })(ctx);
    if (inner !== FAIL) return inner;
    const xs = body(ctx);
    return xs === FAIL ? FAIL : mconcat(xs);
  });
  return self;
}

/**
 * A braced argument's tokens, nested braces kept, each read by `getTok`:
 * as in TeX, spaces, comments and one newline may precede it.
 *
 * @see [Text.Pandoc.Readers.LaTeX.Parsing.braced']
 * @param {Parser<Tok>} getTok
 * @returns {Parser<Tok[]>}
 */
export const bracedWith = (getTok) =>
  bracedAfter(
    attempt((ctx) => (sp(ctx) === FAIL ? FAIL : symbol('{')(ctx))),
    getTok,
  );

/**
 * The tokens after `open` to the brace that closes it, nested braces kept,
 * each read by `getTok`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracedContents
 * @param {Parser<Tok>} open The opening brace.
 * @param {Parser<Tok>} getTok
 * @returns {Parser<Tok[]>}
 */
function bracedAfter(open, getTok) {
  return (ctx) => {
    if (open(ctx) === FAIL) return FAIL;
    const out = [];
    for (let depth = 1; ; ) {
      const t = getTok(ctx);
      if (t === FAIL) return FAIL;
      if (t.type === 'Symbol' && t.text === '}') {
        if (depth === 1) return out;
        depth--;
      } else if (t.type === 'Symbol' && t.text === '{') {
        depth++;
      }
      out.push(t);
    }
  };
}

/**
 * A braced argument's tokens, without its braces.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.braced
 * @type {Parser<Tok[]>}
 */
export const braced = bracedWith(anyTok);

/**
 * `braced` with no spaces before it: for tokens whose spaces count.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracedNoSp
 * @type {Parser<Tok[]>}
 */
export const bracedNoSp = bracedAfter(symbol('{'), anyTok);

/**
 * A blank line where an argument goes, as TeX reads it: a `\par`, and one
 * after it for the blank lines that follow.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.parArg
 * @type {Parser<Tok[]>}
 */
const parArg = attempt((ctx) => {
  const par = ctrlSeqAt(here(ctx), 'par');
  if (newlineTok(ctx) === FAIL || blankline(ctx) === FAIL) return FAIL;
  const further = many(blankline)(ctx);
  if (further === FAIL) return FAIL;
  if (further.length > 0) pushBack(ctx, par);
  return [par];
});

/**
 * A comment in a URL re-read as text: `%`, then its text tokenized again
 * (Pandoc's #5844). Nothing where no comment is next.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.retokenizeComment
 * @type {Parser<undefined>}
 */
function retokenizeComment(ctx) {
  const at = ctx.pos;
  const t = satisfyTok(isCommentTok)(ctx);
  if (t === FAIL) return ctx.pos === at ? undefined : FAIL;
  const shifted = [
    ...tokenize(t.text, 1, { line: t.line, column: t.column + 1 }),
  ].map((x) => ({ ...x, start: t.start + x.start, end: t.start + x.end }));
  /** @type {Tok} */
  const percent = { ...t, type: 'Symbol', text: '%', end: t.start + 1 };
  setInput(
    ctx,
    prepend([percent, ...shifted], ctx.state.input),
    ctx.state.expanded,
  );
  return undefined;
}

/**
 * A URL in braces: a `%` in it is no comment.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracedUrl
 * @type {Parser<Tok[]>}
 */
export const bracedUrl = bracedWith((ctx) =>
  retokenizeComment(ctx) === FAIL ? FAIL : anyTok(ctx),
);

/**
 * A brace group's tokens, or a control sequence or single character.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracedOrToken
 * @type {Parser<Tok[]>}
 */
export const bracedOrToken = alt(braced, (ctx) => {
  const t = alt(anyControlSeq, singleChar)(ctx);
  return t === FAIL ? FAIL : [t];
});

/**
 * `parser`'s values in brackets, joined by `mconcat`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracketed
 * @template T
 * @param {Parser<T>} parser
 * @param {(xs: T[]) => T} mconcat
 * @returns {Parser<T>}
 */
export function bracketed(parser, mconcat) {
  const [open, close] = [symbol('['), symbol(']')];
  const body = manyTill(parser, close);
  return attempt((ctx) => {
    if (sp(ctx) === FAIL || open(ctx) === FAIL) return FAIL;
    const xs = body(ctx);
    return xs === FAIL ? FAIL : mconcat(xs);
  });
}

/**
 * A group's tokens, and the same with its braces.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getargs
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracketedToks
 * @see Text.Pandoc.Readers.LaTeX.Parsing.delimitedToks
 * @type {Parser<[Tok[], Tok[]]>}
 */
const rawGroup = withRaw(attempt(bracedNoSp));

/**
 * A group as written, braces and all, or a token.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getargs
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracketedToks
 * @type {Parser<Tok[]>}
 */
const groupOrTok = alt(
  (ctx) => {
    const r = rawGroup(ctx);
    return r === FAIL ? FAIL : r[1];
  },
  (ctx) => {
    const t = anyTok(ctx);
    return t === FAIL ? FAIL : [t];
  },
);

/**
 * An option's groups and tokens, to its closing bracket.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracketedToks
 * @type {Parser<Tok[][]>}
 */
const bracketParts = manyTill(groupOrTok, symbol(']'));

/**
 * An option's opening bracket, after spaces and one newline.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracketedToks
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyvals
 * @type {Parser<Tok>}
 */
const openBracket = attempt((ctx) =>
  sp(ctx) === FAIL ? FAIL : symbol('[')(ctx),
);

/**
 * A bracketed option's tokens, braces in it kept whole; as `braced`, after
 * spaces and one newline.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.bracketedToks
 * @type {Parser<Tok[]>}
 */
export function bracketedToks(ctx) {
  if (openBracket(ctx) === FAIL) return FAIL;
  const parts = bracketParts(ctx);
  return parts === FAIL ? FAIL : parts.flat();
}

/**
 * The next token, cut at `stopchar` where it holds one: the rest put back,
 * the stop character a symbol of its own and what follows tokenized
 * again.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.verbTok
 * @param {string} stopchar
 * @returns {Parser<Tok>}
 */
export const verbTok = (stopchar) => (ctx) => {
  const t = anyTok(ctx);
  if (t === FAIL) return FAIL;
  const chars = [...t.text];
  const i = chars.indexOf(stopchar);
  if (i === -1) return t;
  const t1 = chars.slice(0, i).join('');
  const t2 = chars.slice(i + 1).join('');
  // A token from an expansion spans nothing; its pieces neither.
  const at = (k) => (t.end === t.start ? t.start : t.start + k);
  const stopAt = at(t1.length);
  /** @type {Tok} */
  const stop = {
    type: 'Symbol',
    text: stopchar,
    line: t.line,
    column: t.column + i,
    start: stopAt,
    end: at(t1.length + stopchar.length),
  };
  const restAt = at(t1.length + stopchar.length);
  const rest = [
    ...tokenize(t2, 0, { line: t.line, column: t.column + i + 1 }),
  ].map((x) => ({
    ...x,
    start: t.end === t.start ? t.start : restAt + x.start,
    end: t.end === t.start ? t.start : restAt + x.end,
  }));
  setInput(ctx, prepend([stop, ...rest], ctx.state.input), ctx.state.expanded);
  return { ...t, text: t1, end: stopAt };
};

/**
 * The tokens between `open` and `close`, delimiters nested in them
 * balanced and groups kept whole; tokens matched by type and text.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.delimitedToks
 * @param {Tok} open
 * @param {Tok} close
 * @returns {Parser<Tok[]>}
 */
function delimitedToks(open, close) {
  const [opening, closing] = [matchTok(open), matchTok(close)];
  // A part and how it moves the depth.
  const part = alt(
    /** @type {Parser<[number, Tok[]]>} */ (ctx) => {
      const r = rawGroup(ctx);
      return r === FAIL ? FAIL : [0, r[1]];
    },
    /** @type {Parser<[number, Tok[]]>} */ (ctx) => {
      const t = closing(ctx);
      return t === FAIL ? FAIL : [-1, [t]];
    },
    /** @type {Parser<[number, Tok[]]>} */ (ctx) => {
      const t = opening(ctx);
      return t === FAIL ? FAIL : [1, [t]];
    },
    /** @type {Parser<[number, Tok[]]>} */ (ctx) => {
      const t = anyTok(ctx);
      return t === FAIL ? FAIL : [0, [t]];
    },
  );
  return (ctx) => {
    if (opening(ctx) === FAIL) return FAIL;
    const out = [];
    for (let n = 1; ; ) {
      const r = part(ctx);
      if (r === FAIL) return FAIL;
      if (r[0] === -1 && n === 1) return out;
      n += r[0];
      out.push(...r[1]);
    }
  };
}

/**
 * No newline here; nothing is read.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.verbatimArg
 * @type {Parser<undefined>}
 */
const notNewline = notFollowedBy(newlineTok);

/**
 * A verbatim argument, xparse's `v`: braced, or between two of one
 * character; one word of its text, so nothing in it is read again.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.verbatimArg
 * @type {Parser<Tok[]>}
 */
const verbatimArg = attempt((ctx) => {
  if (optional(sp)(ctx) === FAIL) return FAIL;
  const toks = alt(braced, verbDelimited)(ctx);
  if (toks === FAIL) return FAIL;
  if (toks.length === 0) return [];
  const [first, last] = [toks[0], toks[toks.length - 1]];
  const text = untokenize(toks);
  return [{ ...setpos(first, { type: 'Word', text }), end: last.end }];
});

/**
 * A verbatim argument's tokens between two of one character, on one line.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.verbatimArg
 * @type {Parser<Tok[]>}
 */
function verbDelimited(ctx) {
  const t = anySymbol(ctx);
  if (t === FAIL) return FAIL;
  const marker = [...t.text];
  if (marker.length !== 1) return FAIL;
  const tok = verbTok(marker[0]);
  return manyTill(
    (c) => (notNewline(c) === FAIL ? FAIL : tok(c)),
    symbol(marker[0]),
  )(ctx);
}

/**
 * A verbatim body, xparse's `c`, as LaTeX typesets it: a word per line,
 * spaces made visible (U+2423), lines joined by `\\`; blank lines at
 * either end dropped where `doTrim`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.verbatimBodyToks
 * @param {boolean} doTrim
 * @param {Tok[]} toks
 * @returns {Tok[]}
 */
function verbatimBodyToks(doTrim, toks) {
  if (toks.length === 0) return [];
  const at = toks[0];
  let ls = lines(untokenize(toks));
  if (doTrim) {
    const isBlank = (l) => /^[ \t]*$/.test(l);
    let [from, to] = [0, ls.length];
    while (from < to && isBlank(ls[from])) from++;
    while (to > from && isBlank(ls[to - 1])) to--;
    ls = ls.slice(from, to);
  }
  const out = [];
  ls.forEach((l, k) => {
    if (k > 0)
      out.push(setpos(at, { type: 'CtrlSeq', name: '\\', text: '\\\\' }));
    if (l !== '') {
      out.push(setpos(at, { type: 'Word', text: l.replaceAll(' ', '␣') }));
    }
  });
  return out;
}

/**
 * A text's lines: none after a final newline, and none in an empty text.
 *
 * @see Data.Text.lines
 * @param {string} t
 * @returns {string[]}
 */
const lines = (t) => {
  if (t === '') return [];
  const ls = t.split('\n');
  return t.endsWith('\n') ? ls.slice(0, -1) : ls;
};

/**
 * An argument through xparse's processors, the one nearest its spec
 * first.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.applyArgProcessors
 * @param {LPContext} ctx
 * @param {Tok[][]} procs As written, left to right.
 * @param {Arg} x
 * @returns {Arg}
 */
function applyArgProcessors(ctx, procs, x) {
  let y = x;
  for (let k = procs.length - 1; k >= 0; k--) {
    y = applyArgProcessor(ctx, procs[k], y);
  }
  return y;
}

/**
 * An argument through one processor: `\TrimSpaces`, `\ReverseBoolean`,
 * `\SplitArgument` or `\SplitList`; any other logged as skipped, the
 * argument kept.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.applyArgProcessor
 * @param {LPContext} ctx
 * @param {Tok[]} proc
 * @param {Arg} x
 * @returns {Arg}
 */
function applyArgProcessor(ctx, proc, x) {
  const k = proc.findIndex((t) => !isSpaceLike(t));
  if (k === -1) return x;
  const [p, ts] = [proc[k], proc.slice(k + 1)];
  const missing = () => [ctrlSeqAt(p, 'NoValue')];
  const delimOf = (g) => g?.[0].find((t) => !isSpaceLike(t));
  if (p.type === 'CtrlSeq') {
    switch (p.name) {
      case 'TrimSpaces':
        return lazily(() => trimSpaceToks([...x]));
      case 'ReverseBoolean':
        return lazily(() => {
          const xs = [...x];
          const bs = xs.filter((t) => !isSpaceLike(t));
          const b =
            bs.length === 1 && bs[0].type === 'CtrlSeq' ? bs[0].name : '';
          if (b === 'BooleanTrue') return [ctrlSeqAt(p, 'BooleanFalse')];
          if (b === 'BooleanFalse') return [ctrlSeqAt(p, 'BooleanTrue')];
          return xs;
        });
      case 'SplitArgument': {
        const num = tokGroup(ts);
        const count = num && safeReadInt(untokenize(num[0]), 1n);
        const d = num && delimOf(tokGroup(num[1]));
        if (count !== null && d !== undefined) {
          return lazily(function* () {
            const pieces = splitToksOn(d, [...x]).map(trimSpaceToks);
            for (let i = 0; i < count; i++) {
              yield* braceGroupAt(p, pieces[i] ?? missing());
            }
          });
        }
        break;
      }
      case 'SplitList': {
        const d = delimOf(tokGroup(ts));
        if (d !== undefined) {
          return lazily(() =>
            splitToksOn(d, [...x]).flatMap((piece) =>
              braceGroupAt(p, trimSpaceToks(piece)),
            ),
          );
        }
        break;
      }
    }
  }
  // An unknown or malformed processor: the argument as it is.
  const fields = { contents: `processor ${untokenize(proc)}`, pos: p.start };
  report(ctx, message('SkippedContent', p.start, p.end, fields));
  return x;
}

/**
 * Tokens without the spaces and newlines at either end.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.trimSpaceToks
 * @param {Tok[]} ts
 * @returns {Tok[]}
 */
function trimSpaceToks(ts) {
  const isSp = (t) => t.type === 'Spaces' || t.type === 'Newline';
  let [from, to] = [0, ts.length];
  while (from < to && isSp(ts[from])) from++;
  while (to > from && isSp(ts[to - 1])) to--;
  return ts.slice(from, to);
}

/**
 * The first group of a token list, its spaces before skipped: a brace
 * group's contents or a single token, and the tokens after it; null where
 * there is none.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.tokGroup
 * @param {Tok[]} ts
 * @returns {[Tok[], Tok[]] | null}
 */
function tokGroup(ts) {
  const k = ts.findIndex((t) => !isSpaceLike(t));
  if (k === -1) return null;
  if (!isSym(ts[k], '{')) return [[ts[k]], ts.slice(k + 1)];
  for (let j = k + 1, depth = 1; j < ts.length; j++) {
    if (isSym(ts[j], '{')) depth++;
    else if (isSym(ts[j], '}') && --depth === 0) {
      return [ts.slice(k + 1, j), ts.slice(j + 1)];
    }
  }
  return null;
}

/**
 * Whether a token is the symbol `s`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isSym
 * @param {Tok} t
 * @param {string} s
 * @returns {boolean}
 */
const isSym = (t, s) => t.type === 'Symbol' && t.text === s;

/**
 * A token list split at each `d` outside braces, matched by type and text.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.splitToksOn
 * @param {Tok} d
 * @param {Tok[]} ts
 * @returns {Tok[][]}
 */
function splitToksOn(d, ts) {
  /** @type {Tok[][]} */
  const out = [[]];
  let depth = 0;
  for (const t of ts) {
    if (depth === 0 && t.type === d.type && t.text === d.text) {
      out.push([]);
      continue;
    }
    if (isSym(t, '{')) depth++;
    else if (isSym(t, '}')) depth = Math.max(0, depth - 1);
    out[out.length - 1].push(t);
  }
  return out;
}

/**
 * `parser`'s values in parentheses, joined by `mconcat`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.parenWrapped
 * @template T
 * @param {Parser<T>} parser
 * @param {(xs: T[]) => T} mconcat
 * @returns {Parser<T>}
 */
export function parenWrapped(parser, mconcat) {
  const [open, close] = [symbol('('), symbol(')')];
  const body = manyTill(parser, close);
  return attempt((ctx) => {
    if (open(ctx) === FAIL) return FAIL;
    const xs = body(ctx);
    return xs === FAIL ? FAIL : mconcat(xs);
  });
}

const DIMENSION_UNITS = new Set([
  'pt',
  'pc',
  'in',
  'bp',
  'cm',
  'mm',
  'dd',
  'cc',
  'sp',
  'ex',
  'em',
  'mu',
  'px',
]);

/**
 * Any word.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.dimenarg
 * @see Text.Pandoc.Readers.LaTeX.Parsing.ruleSpecs
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyval
 * @type {Parser<Tok>}
 */
const wordTok = satisfyTok(isWordTok);

/**
 * The text of a word that starts with a digit, a unit it may end with
 * included: `12pt`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.dimenarg
 * @type {Parser<string>}
 */
const digitWord = attempt((ctx) => {
  const t = wordTok(ctx);
  return t === FAIL || !/^[0-9]/.test(t.text) ? FAIL : t.text;
});

/**
 * A decimal point and the word after it: `.5pt`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.dimenarg
 * @type {Parser<string>}
 */
const decimals = attempt((ctx) => {
  if (symbol('.')(ctx) === FAIL) return FAIL;
  const t = wordTok(ctx);
  return t === FAIL ? FAIL : `.${t.text}`;
});

/**
 * Any number of signs, as in TeX, spaces before each skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.dimenarg
 * @type {Parser<Tok[]>}
 */
const signs = many(
  attempt((ctx) =>
    optional(sp)(ctx) === FAIL ? FAIL : alt(symbol('-'), symbol('+'))(ctx),
  ),
);

/**
 * The unit after `true`, in its word or the next one.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.trueUnit
 * @param {LPContext} ctx
 * @param {string} u What follows `true` in its word.
 * @returns {undefined | typeof FAIL}
 */
function trueUnit(ctx, u) {
  if (u !== '') return DIMENSION_UNITS.has(u) ? undefined : FAIL;
  if (optional(sp)(ctx) === FAIL) return FAIL;
  const t = wordTok(ctx);
  return t !== FAIL && DIMENSION_UNITS.has(t.text) ? undefined : FAIL;
}

/**
 * `true` and its unit in a word after the number, if there.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.dimenarg
 * @type {Parser<undefined>}
 */
const nextTrueUnit = optional(
  attempt((ctx) => {
    if (optional(sp)(ctx) === FAIL) return FAIL;
    const t = wordTok(ctx);
    if (t === FAIL || !t.text.startsWith('true')) return FAIL;
    return trueUnit(ctx, t.text.slice(4));
  }),
);

/**
 * A dimension: `=`?, signs, a number and a unit, if it has one, `true` before
 * it or not. Its text, the signs made one; a unit in a word of its own is
 * left out.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.dimenarg
 * @type {Parser<string>}
 */
export const dimenarg = attempt((ctx) => {
  if (optional(sp)(ctx) === FAIL) return FAIL;
  const eq = option(false, (/** @type {LPContext} */ c) =>
    symbol('=')(c) === FAIL ? FAIL : true,
  )(ctx);
  const signed = signs(ctx);
  if (signed === FAIL) return FAIL;
  if (signed.length > 0 && optional(sp)(ctx) === FAIL) return FAIL;
  const minuses = signed.filter((t) => t.text === '-').length;
  const minus = minuses % 2 === 1 ? '-' : '';
  const s1 = option('', digitWord)(ctx);
  const s2 = option('', decimals)(ctx);
  if (eq === FAIL || s1 === FAIL || s2 === FAIL) return FAIL;
  const s = s1 + s2;
  const [, num, rest] = /** @type {RegExpExecArray} */ (
    /^([0-9.]*)(.*)$/s.exec(s) // matches any text
  );
  if (num.length === 0) return FAIL;
  if (rest.startsWith('true')) {
    if (trueUnit(ctx, rest.slice(4)) === FAIL) return FAIL;
  } else if (rest === '') {
    if (nextTrueUnit(ctx) === FAIL) return FAIL;
  } else if (!DIMENSION_UNITS.has(rest)) return FAIL;
  return (eq ? '=' : '') + minus + s;
});

/**
 * The digits and point of a factor, `0.5` or `.5`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.skiparg
 * @type {Parser<undefined>}
 */
const factorToks = skipMany(
  satisfyTok(
    (t) =>
      (t.type === 'Word' && /^[0-9]*$/.test(t.text)) ||
      (t.type === 'Symbol' && t.text === '.'),
  ),
);

/**
 * A length register, such as `\baselineskip`: `=`, a sign and a factor may
 * come before it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.dimenRegister
 * @type {Parser<Tok>}
 */
const dimenRegister = attempt((ctx) => {
  for (const p of [sp, symbol('='), sp, symbol('-')]) {
    if (optional(p)(ctx) === FAIL) return FAIL;
  }
  return factorToks(ctx) === FAIL ? FAIL : anyControlSeq(ctx);
});

/**
 * The amount of a skip: a dimension, or a length register, signed and with
 * a factor or not.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.skiparg
 * @type {Parser<Tok | string>}
 */
export const skiparg = alt(dimenRegister, dimenarg);

/**
 * The rule specifications after `\hrule` or `\vrule`: `height 1ex
 * width0.6pt`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.ruleSpecs
 * @type {Parser<undefined>}
 */
export const ruleSpecs = skipMany(
  attempt((ctx) => {
    if (optional(sp)(ctx) === FAIL) return FAIL;
    const t = wordTok(ctx);
    if (t === FAIL) return FAIL;
    const keyword = (/^\p{L}*/u.exec(t.text) ?? [''])[0];
    if (!['width', 'height', 'depth'].includes(keyword)) return FAIL;
    // The dimension may begin in the same word.
    if (keyword !== t.text) pushBack(ctx, splitWord(t, keyword)[1]);
    return dimenarg(ctx) === FAIL ? FAIL : sp(ctx);
  }),
);

/**
 * A token of a key: `-`, `_` or a word.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyval
 * @type {Parser<Tok>}
 */
const keyChar = alt(symbol('-'), symbol('_'), wordTok);

/**
 * No `=` here; nothing is read.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyval
 * @type {Parser<undefined>}
 */
const notEquals = notFollowedBy(symbol('='));

/**
 * A key's tokens.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyval
 * @type {Parser<Tok[]>}
 */
const keyToks = many1((ctx) => (notEquals(ctx) === FAIL ? FAIL : keyChar(ctx)));

/**
 * A token of a value outside braces: no comma, bracket or brace.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyval
 * @type {Parser<Tok>}
 */
const valueTok = satisfyTok(
  (t) => !(t.type === 'Symbol' && [']', ',', '{', '}'].includes(t.text)),
);

/**
 * A part of a value: a group, braces and all, or the tokens to the next one.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyval
 * @type {Parser<string>}
 */
const valuePart = alt(
  (ctx) => {
    const r = withRaw(braced)(ctx);
    return r === FAIL ? FAIL : untokenize(r[1]);
  },
  (ctx) => {
    const ts = many1(valueTok)(ctx);
    return ts === FAIL ? FAIL : untokenize(ts);
  },
);

/**
 * What ends a value, a comma or the list's bracket; nothing is read.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.valueEnd
 * @type {Parser<Tok>}
 */
const valueEnd = lookAhead((ctx) =>
  sp(ctx) === FAIL ? FAIL : alt(symbol(','), symbol(']'))(ctx),
);

/**
 * A key's value. As with the keyval package, braces go only from around the
 * whole of it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyval
 * @type {Parser<string>}
 */
const value = alt(
  attempt((/** @type {LPContext} */ ctx) => {
    const ts = braced(ctx);
    return ts === FAIL || valueEnd(ctx) === FAIL ? FAIL : untokenize(ts);
  }),
  (ctx) => {
    const parts = many(valuePart)(ctx);
    return parts === FAIL ? FAIL : parts.join('');
  },
);

/**
 * The comma after an entry, and those of empty entries, as in `[a,,b]`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyval
 * @type {Parser<undefined>}
 */
const commas = skipMany((ctx) => (symbol(',')(ctx) === FAIL ? FAIL : sp(ctx)));

/**
 * A `key=value` of a key-value list, its comma read; the value empty where
 * the key has none.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyval
 * @type {Parser<[string, string]>}
 */
const keyval = attempt((ctx) => {
  if (sp(ctx) === FAIL) return FAIL;
  const key = keyToks(ctx);
  if (key === FAIL || sp(ctx) === FAIL) return FAIL;
  const val = option('', (/** @type {LPContext} */ c) => {
    if (symbol('=')(c) === FAIL || sp(c) === FAIL) return FAIL;
    return value(c);
  })(ctx);
  if (val === FAIL || sp(ctx) === FAIL) return FAIL;
  if (commas(ctx) === FAIL) return FAIL;
  return [untokenize(key), strip(val)];
});

/**
 * The commas of empty entries before a list's first.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyvals
 * @type {Parser<undefined>}
 */
const leadingCommas = skipMany(
  attempt((ctx) => (sp(ctx) === FAIL ? FAIL : symbol(',')(ctx))),
);

/**
 * Key-value pairs in brackets.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.keyvals
 * @type {Parser<[string, string][]>}
 */
export const keyvals = attempt((ctx) => {
  if (openBracket(ctx) === FAIL || leadingCommas(ctx) === FAIL) return FAIL;
  const kvs = manyTill(keyval, symbol(']'))(ctx);
  return kvs === FAIL || sp(ctx) === FAIL ? FAIL : kvs;
});

/**
 * Text without its final newline and the spaces after it, where it ends
 * with those.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.stripTrailingNewline
 * @param {string} t
 * @returns {string}
 */
function stripTrailingNewline(t) {
  const nl = t.lastIndexOf('\n');
  if (!/^ *$/.test(t.slice(nl + 1))) return t;
  return nl === -1 ? '' : t.slice(0, nl);
}

/**
 * A verbatim environment's text to `\end{name}`, as written.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.verbEnv
 * @param {string} name
 * @returns {Parser<string>}
 */
export const verbEnv = (name) =>
  withVerbatimMode((ctx) => {
    if (optional(blankline)(ctx) === FAIL) return FAIL;
    const res = manyTill(anyTok, end_(name))(ctx);
    return res === FAIL ? FAIL : stripTrailingNewline(untokenize(res));
  });

/**
 * A maker of parsers of `\begin{name}` or `\end{name}`, as `cs` says, by
 * name.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.begin_
 * @see Text.Pandoc.Readers.LaTeX.Parsing.end_
 * @param {'begin' | 'end'} cs
 * @returns {(name: string) => Parser<undefined>}
 */
const envName = (cs) => (name) =>
  attempt((ctx) => {
    if (controlSeq(cs)(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
    const txt = braced(ctx);
    return txt === FAIL || untokenize(txt) !== name ? FAIL : undefined;
  });

/**
 * `\begin{name}`, for the name given.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.begin_
 * @type {(name: string) => Parser<undefined>}
 */
export const begin_ = envName('begin');

/**
 * `\end{name}`, for the name given.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.end_
 * @type {(name: string) => Parser<undefined>}
 */
export const end_ = envName('end');

const FONT_SIZES = new Set([
  'tiny',
  'scriptsize',
  'footnotesize',
  'small',
  'normalsize',
  'large',
  'Large',
  'LARGE',
  'huge',
  'Huge',
]);

/**
 * Whether the command `name` sets the font's size, as `\small` does.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isFontSizeCommand
 * @param {string} name
 * @returns {boolean}
 */
export const isFontSizeCommand = (name) => FONT_SIZES.has(name);

/**
 * A word of digits alone.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isDigitTok
 * @type {Parser<Tok>}
 */
const digitsTok = satisfyTok(
  (t) => t.type === 'Word' && /^[0-9]*$/.test(t.text),
);

/**
 * The word `pre`, which `\vadjust` may take (Pandoc's #7531).
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isPreTok
 * @type {Parser<Tok>}
 */
const preTok = satisfyTok((t) => t.type === 'Word' && t.text === 'pre');

/**
 * The word `plus` or `minus`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getRawCommand
 * @type {Parser<Tok>}
 */
const plusMinus = satisfyTok(
  (t) => t.type === 'Word' && (t.text === 'plus' || t.text === 'minus'),
);

/**
 * How far a skip may stretch and shrink: `plus 1pt minus 1pt`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getRawCommand
 * @type {Parser<undefined>}
 */
const glue = skipMany(
  attempt((ctx) => {
    if (sp(ctx) === FAIL || plusMinus(ctx) === FAIL) return FAIL;
    return dimenarg(ctx);
  }),
);

/**
 * Everything to the end of the next braced group.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getRawCommand
 * @type {Parser<undefined>}
 */
const untilBraced = (ctx) => {
  const r = manyTill(anyTok, braced)(ctx);
  return r === FAIL ? FAIL : undefined;
};

/**
 * What an unknown command takes after its name, by name; each is given the
 * command's text too.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getRawCommand
 * @type {Map<string, (ctx: LPContext, txt: string) => unknown>}
 */
const RAW_ARGS = new Map(
  /** @type {[string, (ctx: LPContext, txt: string) => unknown][]} */ ([
    [
      'write',
      // The stream: a number, or a register such as `\@auxout`.
      (ctx) => {
        if (optional(sp)(ctx) === FAIL) return FAIL;
        if (alt(anyControlSeq, skipMany(digitsTok))(ctx) === FAIL) return FAIL;
        return braced(ctx);
      },
    ],
    [
      'titleformat',
      // titlesec: `\titleformat*{cmd}{format}`, or
      // `\titleformat{cmd}[shape]{format}{label}{sep}{before}[after]`.
      (ctx, txt) => {
        if (txt.endsWith('*')) return count(2, braced)(ctx);
        if (braced(ctx) === FAIL || skipopts(ctx) === FAIL) return FAIL;
        return count(4, braced)(ctx) === FAIL ? FAIL : skipopts(ctx);
      },
    ],
    ['pagebreak', (ctx) => skipopts(ctx)],
    ['def', untilBraced],
    ['vadjust', alt(untilBraced, preTok)],
  ]),
);
const NO_ARGS = new Set([
  'hfil',
  'hfill',
  'vfil',
  'vfill',
  'hfilneg',
  'vfilneg',
  'noindent',
  'newpage',
  'clearpage',
]);
const SKIPS = new Set(['hskip', 'vskip', 'mskip']);

/**
 * Braced groups, if any. How many arguments the command takes is unknown, so
 * a group on the next line is none of its, nor one never closed.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getRawCommand
 * @type {Parser<Tok[][]>}
 */
const bracedArgs = many(attempt(bracedNoSp));

/**
 * What a command of no rule of its own takes: options, a dimension and
 * braced groups, each if there.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getRawCommand
 * @type {Parser<Tok[][]>}
 */
const otherArgs = (ctx) => {
  if (skipopts(ctx) === FAIL) return FAIL;
  if (option('', attempt(dimenarg))(ctx) === FAIL) return FAIL;
  return bracedArgs(ctx);
};

/**
 * A command Pandoc does not know, raw: its text `txt` and its arguments,
 * as its name says they go; most take options, a dimension and braced
 * groups.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getRawCommand
 * @param {string} name
 * @param {string} txt
 * @returns {Parser<string>}
 */
export const getRawCommand = (name, txt) => (ctx) => {
  const args = (() => {
    const known = RAW_ARGS.get(name);
    if (known !== undefined) return known;
    if (isFontSizeCommand(name) || NO_ARGS.has(name)) return () => undefined;
    if (SKIPS.has(name)) return (c) => (skiparg(c) === FAIL ? FAIL : glue(c));
    return otherArgs;
  })();
  const read = withRaw((c) => args(c, txt))(ctx);
  return read === FAIL ? FAIL : txt + untokenize(read[1]);
};

/**
 * A token of an overlay specification.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.overlayTok
 * @type {Parser<Tok>}
 */
const overlayTok = satisfyTok(
  (t) =>
    t.type === 'Word' ||
    t.type === 'Spaces' ||
    (t.type === 'Symbol' && ['-', '+', '@', '|', ':', ','].includes(t.text)),
);
const OVERLAY_WORDS = new Set([
  'beamer',
  'presentation',
  'trans',
  'handout',
  'article',
  'second',
]);

/**
 * A beamer overlay specification, `<…>`: not letters alone, but for its
 * mode names (Pandoc's #3368).
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.overlaySpecification
 * @type {Parser<string>}
 */
export const overlaySpecification = attempt((ctx) => {
  if (symbol('<')(ctx) === FAIL) return FAIL;
  const ts = manyTill(overlayTok, symbol('>'))(ctx);
  if (ts === FAIL) return FAIL;
  const t = untokenize(ts);
  if ([...t].every((c) => isLetter(c)) && !OVERLAY_WORDS.has(t)) return FAIL;
  return `<${t}>`;
});

/**
 * An option in brackets, as written.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.rawopt
 * @type {Parser<string>}
 */
export const rawopt = attempt((ctx) => {
  const inner = bracketedToks(ctx);
  if (inner === FAIL || sp(ctx) === FAIL) return FAIL;
  return `[${untokenize(inner)}]`;
});

/**
 * Options and overlay specifications, skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.skipopts
 * @type {Parser<undefined>}
 */
export const skipopts = skipMany(alt(overlaySpecification, rawopt));

/**
 * The next number of a figure, table or theorem: its chapter's, where the
 * document has chapters.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getNextNumber
 * @param {(s: LaTeXState) => number[]} current The last number given.
 * @returns {(ctx: LPContext) => number[]} A parser that never fails.
 */
export const getNextNumber = (current) => (ctx) => {
  const s = ctx.state.s;
  const chapnum =
    s.hasChapters && s.lastHeaderNum.length > 0 ? s.lastHeaderNum[0] : null;
  const ns = current(s);
  if (ns.length === 2) {
    const [m, n] = ns;
    if (chapnum === null) return [1];
    return chapnum === m ? [m, n + 1] : [chapnum, 1];
  }
  if (ns.length === 1) return chapnum === null ? [ns[0] + 1] : [chapnum, 1];
  return chapnum === null ? [1] : [chapnum, 1];
};

/**
 * `\label{…}`, recorded as the last label.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.label
 * @type {Parser<undefined>}
 */
export function label(ctx) {
  if (controlSeq('label')(ctx) === FAIL) return FAIL;
  // cleveref's `\label[type]{key}`.
  if (skipopts(ctx) === FAIL) return FAIL;
  const t = braced(ctx);
  if (t === FAIL) return FAIL;
  updateLaTeXState(ctx, { lastLabel: untokenize(t) });
  return undefined;
}

/**
 * An environment's body by `p`, in a group of its own as macros go, then
 * `\end{name}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.env
 * @template T
 * @param {string} name
 * @param {Parser<T>} p
 * @returns {Parser<T>}
 */
export const env = (name, p) => {
  const end = end_(name);
  return (ctx) => {
    pushGroup(ctx);
    const result = p(ctx);
    if (result === FAIL) return FAIL;
    popGroupMacros(ctx);
    return end(ctx) === FAIL ? FAIL : result;
  };
};

/**
 * `val`, a metadata value, added to the document's metadata at `field`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.addMeta
 * @param {LPContext} ctx
 * @param {string} field
 * @param {MetaValue} val
 */
export function addMeta(ctx, field, val) {
  updateLaTeXState(ctx, { meta: addMetaField(field, val, ctx.state.s.meta) });
}

/**
 * A caption, its short form in brackets, then a label it may have: blocks
 * where it cannot be read as inlines, as with a paragraph break in it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.setCaption
 * @param {Parser<Blocks>} block
 * @param {Parser<Inlines>} inline
 * @returns {Parser<undefined>}
 */
export function setCaption(block, inline) {
  const short = option(null, bracketed(inline, B.concat));
  const ofInlines = tokWith(inline);
  const ofBlocks = grouped(block, (xs) => xs.flat());
  const long = alt(
    (/** @type {LPContext} */ ctx) => {
      const from = ctx.state.at;
      const ils = ofInlines(ctx);
      if (ils === FAIL) return FAIL;
      // Pandoc's `Plain` itself, not the builder's: a plain of nothing too.
      return [new Node('Plain', ils, from, ctx.state.at)];
    },
    (/** @type {LPContext} */ ctx) =>
      spaces(ctx) === FAIL ? FAIL : ofBlocks(ctx),
  );
  const trailingLabel = optional(
    attempt((/** @type {LPContext} */ ctx) =>
      spaces(ctx) === FAIL ? FAIL : label(ctx),
    ),
  );
  return attempt((ctx) => {
    const mbshort = short(ctx);
    if (mbshort === FAIL) return FAIL;
    const bs = long(ctx);
    if (bs === FAIL || trailingLabel(ctx) === FAIL) return FAIL;
    updateLaTeXState(ctx, { caption: B.caption(mbshort, bs) });
    return undefined;
  });
}

/**
 * The attributes of a heading of `inlines`: with `auto_identifiers`, an
 * identifier made from its text where it has none; either way recorded as
 * used. The LaTeX state's instance of `HasIdentifierList`.
 *
 * Pandoc's logs nothing of an identifier used again: its LaTeX reader
 * reports no message it holds.
 *
 * Not ported yet: `ascii_identifiers`.
 *
 * @see Text.Pandoc.Parsing.General.registerHeader
 * @param {LPContext} ctx
 * @param {Attr} attr
 * @param {Inlines} inlines
 * @returns {Attr}
 */
export function registerHeader(ctx, [ident, classes, kvs], inlines) {
  const used = ctx.state.s.identifiers;
  const auto = ctx.state.s.options.extensions.has('auto_identifiers');
  const id = ident === '' && auto ? uniqueIdent(inlines, used) : ident;
  if (id !== '') updateLaTeXState(ctx, { identifiers: new Set(used).add(id) });
  return [id, classes, kvs];
}

/**
 * The caption and last label forgotten.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.resetCaption
 * @type {Parser<undefined>}
 */
export const resetCaption = (ctx) =>
  updateLaTeXState(ctx, { caption: null, lastLabel: null });

/**
 * One argument read by `inlineParser`: a group, a command, or a single
 * character.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.tokWith
 * @param {Parser<Inlines>} inlineParser
 * @returns {Parser<Inlines>}
 */
export function tokWith(inlineParser) {
  const argument = alt(
    grouped(inlineParser, B.concat),
    (/** @type {LPContext} */ ctx) =>
      lookAhead(anyControlSeq)(ctx) === FAIL ? FAIL : inlineParser(ctx),
    (/** @type {LPContext} */ ctx) => {
      const t = singleChar(ctx);
      return t === FAIL ? FAIL : B.str(t.text, t.start, t.end);
    },
  );
  return attempt((ctx) => (spaces(ctx) === FAIL ? FAIL : argument(ctx)));
}

/**
 * Whether an inline is a space or a soft break.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.isSpaceOrSoftBreak
 * @param {Node} x
 * @returns {boolean}
 */
const isSpaceOrSoftBreak = (x) => x.t === 'Space' || x.t === 'SoftBreak';

/**
 * `value` without the spans labeled `lbl`, nor the spaces after them.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.removeLabel
 * @template {Node | Node[]} T
 * @param {string} lbl
 * @param {T} value
 * @returns {T}
 */
export function removeLabel(lbl, value) {
  const go = (xs) => {
    const out = [];
    for (let k = 0; k < xs.length; k++) {
      const x = xs[k];
      if (
        x.t === 'Span' &&
        x.c[0][2].find(([key]) => key === 'label')?.[1] === lbl
      ) {
        while (k + 1 < xs.length && isSpaceOrSoftBreak(xs[k + 1])) k++;
      } else {
        out.push(x);
      }
    }
    return out;
  };
  return walk({ inlines: go }, value);
}

// ---------------------------------------------------------------------
// Raw TeX in other formats

/**
 * The tokens of what a parse of another format has left to read: the rest
 * of its file from where it is, then each later file from its own start,
 * so a drift stays in the file it happens in.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.getInputTokens
 * @see Text.Pandoc.Readers.LaTeX.Parsing.tokenizeSources
 * @param {import('../core.js').Context} ctx
 * @returns {TokList}
 */
export function getInputTokens(ctx) {
  if (ctx.pos >= ctx.text.length) return null;
  const files = filesOf(ctx);
  const k = files.indexOf(fileAt(files, ctx.pos));
  function* sources() {
    yield* tokenize(ctx.text, ctx.pos, getPosition(ctx), files[k].end);
    for (const { path, at, end } of files.slice(k + 1)) {
      const start = { source: path, line: 1, column: 1 };
      yield* tokenize(ctx.text, at, start, end);
    }
  }
  return streamOf(sources());
}

/**
 * Whether `a` is short of `b`: in another file, or before it in its own.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.rawLaTeXParser
 * @param {SourcePos} a
 * @param {SourcePos} b
 * @returns {boolean}
 */
const shortOf = (a, b) =>
  (a.source ?? '') !== (b.source ?? '') ||
  a.line < b.line ||
  (a.line === b.line && a.column < b.column);

// Parsec's error where `many` repeats a parser that reads nothing.
const MANY_EMPTY =
  "Text.ParserCombinators.Parsec.Prim.many: combinator 'many' is applied to a parser that accepts an empty string.";

/**
 * Raw TeX in another format's parse: `parser`'s extent of `toks`, read
 * with no macros, then `valParser`'s value of the tokens it took, read
 * with the parse's macros, which take those it defines. The parse reads
 * on to where the extent ends, as Pandoc's positions map it back,
 * tokenizer drifts included: the text it reads, or with `latex_macros` the
 * tokens' text, macros expanded. `FAIL` where either parse fails.
 *
 * Its host reads no files: the other format's parse has none. What it
 * reports goes to that parse's log.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.rawLaTeXParser
 * @template A
 * @param {TokList} toks
 * @param {Parser<unknown>} parser
 * @param {Parser<A>} valParser
 * @returns {TextParser<[A, string]>}
 */
export const rawLaTeXParser = (toks, parser, valParser) => (ctx) => {
  const pstate = ctx.state;
  const common = { ...commonState(), log: logOf(ctx) };
  const lstate = defaultLaTeXState(pstate.options);
  const extent = lpContext(toks, lstate, undefined, common);
  const first = loopsAtTheirUse(toks, () =>
    withRaw((c) =>
      parser(c) === FAIL
        ? FAIL
        : {
            source: c.state.source,
            line: c.state.line,
            column: c.state.column,
          },
    )(extent),
  );
  if (first === FAIL) return FAIL;
  const [endpos, toks2] = first;
  const lstate2 = { ...lstate, macros: [pstate.macros] };
  const value = lpContext(
    prepend(toks2, null),
    lstate2,
    toks2.at(-1)?.end,
    common,
  );
  const second = loopsAtTheirUse(toks, () => withRaw(valParser)(value));
  if (second === FAIL) return FAIL;
  const [val, raw] = second;
  const macros = new Map([...pstate.macros, ...value.state.s.macros[0]]);
  ctx.state = { ...ctx.state, macros };
  const from = ctx.pos;
  while (ctx.pos < ctx.text.length && shortOf(getPosition(ctx), endpos)) {
    ctx.pos += codePointLength(ctx.text, ctx.pos);
  }
  // An extent that ends early in a file of the same name, read again, lies
  // behind the parse. The TeX then reads nothing, and the `many` around it
  // fails Pandoc.
  if (ctx.pos === from && toks2.length > 0) {
    const files = filesOf(ctx);
    const [here, into] = [from, toks2[toks2.length - 1].start].map((o) =>
      fileAt(files, o),
    );
    const detail =
      into === here ? undefined : { file: here.path, into: into.path };
    throw new PandocParseError(MANY_EMPTY, from, from, detail);
  }
  let result = pstate.options.extensions.has('latex_macros')
    ? untokenize(raw)
    : ctx.text.slice(from, ctx.pos);
  // ensure we end with space if input did, see Pandoc's #4442
  const last = toks2.at(-1);
  if (
    last?.type === 'CtrlSeq' &&
    last.text.endsWith(' ') &&
    !result.endsWith(' ')
  ) {
    result += ' ';
  }
  return [val, result];
};

/**
 * Math with the parse's macros applied, where `latex_macros` is on.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.applyMacros
 * @param {{state: {options: ReaderOptions, macros: Map<string, Macro>}}} ctx
 * @param {string} s
 * @returns {string}
 */
export function applyMacros(ctx, s) {
  const { options, macros } = ctx.state;
  if (!options.extensions.has('latex_macros')) return s;
  const lstate = { ...defaultLaTeXState(options), macros: [macros] };
  const input = streamOf(tokenize(s));
  const math = lpContext(input, lstate, s.length, commonState());
  const toks = loopsAtTheirUse(
    input,
    () => /** @type {Tok[]} */ (many(anyTok)(math)), // never fails
  );
  return untokenize(toks);
}
