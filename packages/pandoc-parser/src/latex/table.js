// Tables in LaTeX: `tabular` and its kin, their column specs, rules,
// multirow and multicolumn cells, and the `table` float's caption.
//
// Ported from Pandoc's `Text.Pandoc.Readers.LaTeX.Table`. Each
// environment reads what follows `\begin{name}`, which starts at `start`;
// a table spans to its `\end`.

// @ts-nocheck

import * as B from '../ast/builder.js';
import {
  AlignCenter,
  AlignDefault,
  AlignLeft,
  AlignRight,
  ColWidthDefault,
  colWidth,
  Node,
  nullAttr,
  Row,
} from '../ast/nodes.js';
import { walk } from '../ast/walk.js';
import {
  alt,
  attempt,
  count,
  FAIL,
  lookAhead,
  many,
  many1,
  notFollowedBy,
  option,
  optional,
  sepEndBy,
  skipMany,
} from '../core.js';
import { message, report } from '../logging.js';
import { compactifyTable, trim } from '../shared.js';
import {
  anyTok,
  bgroup,
  braced,
  bracedOrToken,
  bracketedToks,
  controlSeq,
  egroup,
  end_,
  env,
  getNextNumber,
  label,
  parenWrapped,
  parseFromToks,
  prepend,
  rawopt,
  removeLabel,
  renderDottedNum,
  resetCaption,
  satisfyTok,
  setCaption,
  setInput,
  singleChar,
  skipopts,
  sp,
  spaces,
  symbol,
  tail,
  tokWith,
  untoken,
  untokenize,
  updateLaTeXState,
  withRaw,
} from './parsing.js';

/** @typedef {import('./parsing.js').LPContext} Context */
/** @template T @typedef {import('./parsing.js').Parser<T>} Parser */
/** @typedef {import('../tex.js').Tok} Tok */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */
/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../ast/tables.js').Cell} Cell */
/** @typedef {{t: string}} Alignment */
/** @typedef {{t: string, c?: number}} ColWidth */

/**
 * What reads an environment after its `\begin{name}`, which is at `start`.
 *
 * @typedef {(ctx: Context, start: number) => Blocks | typeof FAIL} Environment
 */

/**
 * A head or foot section of a longtable: the command that ends it, its rows,
 * and the caption and label set when it ends.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.TableSection
 * @typedef {object} TableSection
 * @property {string} kind
 * @property {Row[]} rows
 * @property {ReturnType<typeof B.caption> | null} caption
 * @property {string | null} lastLabel
 */

/**
 * What a cell above covers of a row: the columns it spans and the rows it has
 * left; null for a free column.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.fixTableRow
 * @typedef {[number, number] | null} Overhang
 */

/**
 * A table environment's blocks, its one table spanning to the `\end`.
 *
 * @see none: spans are the port's own
 * @param {Environment} p
 * @returns {Environment}
 */
const toEnd = (p) => (ctx, start) => {
  const bs = p(ctx, start);
  if (bs === FAIL) return FAIL;
  const [t] = bs;
  if (bs.length !== 1 || t.t !== 'Table' || t.start !== start) return bs;
  return [new Node('Table', t.c, t.start, ctx.state.at)];
};

/**
 * The table environments, reading cells by `block` and `inline`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.tableEnvironments
 * @param {Parser<Blocks>} block
 * @param {Parser<Inlines>} inline
 * @returns {Map<string, Environment>}
 */
export function tableEnvironments(block, inline) {
  const blocks = (ctx) => {
    const bs = many(block)(ctx);
    return bs === FAIL ? FAIL : bs.flat();
  };
  const captioned = (name, hasWidth) =>
    toEnd((ctx, start) =>
      env(name, (c) => {
        resetCaption(c);
        const bs = simpTable(block, inline, name, hasWidth)(c, start);
        return bs === FAIL ? FAIL : addTableCaption(c, bs);
      })(ctx),
    );
  const simple = (name, hasWidth) => (ctx, start) =>
    env(name, (c) => simpTable(block, inline, name, hasWidth)(c, start))(ctx);
  return new Map([
    ['longtable', captioned('longtable', false)],
    [
      'table',
      (ctx) =>
        env('table', (c) => {
          if (skipopts(c) === FAIL) return FAIL;
          resetCaption(c);
          const bs = blocks(c);
          return bs === FAIL ? FAIL : addTableCaption(c, bs);
        })(ctx),
    ],
    ['tabular*', toEnd(simple('tabular*', true))],
    ['tabularx', toEnd(simple('tabularx', true))],
    ['tabular', toEnd(simple('tabular', false))],
    ['xltabular', captioned('xltabular', true)],
    ['supertabular', toEnd(simple('supertabular', false))],
    ['supertabular*', toEnd(simple('supertabular*', false))],
  ]);
}

/**
 * The rules, and whether each may have an argument in parentheses.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.hline
 * @type {[string, boolean][]}
 */
const RULES = [
  ['hline', false],
  ['cline', false],
  ['cmidrule', true],
  // booktabs rules:
  ['toprule', true],
  ['bottomrule', true],
  ['midrule', true],
];

/**
 * A rule's command: whether it may have an argument in parentheses.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.hline
 * @type {Parser<boolean>}
 */
const ruleCommand = alt(
  (ctx) => {
    if (controlSeq('noalign')(ctx) === FAIL) return FAIL;
    return spaces(ctx) === FAIL || braced(ctx) === FAIL ? FAIL : false;
  },
  ...RULES.map(
    ([name, paren]) =>
      (ctx) =>
        controlSeq(name)(ctx) === FAIL ? FAIL : paren,
  ),
);

/**
 * A rule's argument in parentheses, `(lr)`, skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.hline
 * @type {Parser<undefined>}
 */
const parenArg = optional(
  parenWrapped(
    (ctx) => (singleChar(ctx) === FAIL ? FAIL : undefined),
    () => undefined,
  ),
);

/**
 * A rule between rows: `\hline`, booktabs' rules and their kin.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.hline
 * @type {Parser<undefined>}
 */
const hline = attempt((ctx) => {
  if (spaces(ctx) === FAIL) return FAIL;
  const hasParenArg = ruleCommand(ctx);
  if (hasParenArg === FAIL || optional(rawopt)(ctx) === FAIL) return FAIL;
  return hasParenArg ? parenArg(ctx) : undefined;
});

/**
 * The commands that end a longtable's head and foot sections.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.sectionEnd
 * @type {string[]}
 */
const SECTION_ENDS = ['endfirsthead', 'endhead', 'endfoot', 'endlastfoot'];

/**
 * The end of a longtable's part before its body, by its command: the first
 * head's, the head's of later pages, the foot's, or the last foot's.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.sectionEnd
 * @type {Parser<string>}
 */
const sectionEnd = alt(
  ...SECTION_ENDS.map(
    (name) => (ctx) => (controlSeq(name)(ctx) === FAIL ? FAIL : name),
  ),
);

/**
 * No section's end next.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.tableSection
 * @type {Parser<undefined>}
 */
const notSectionEnd = notFollowedBy(sectionEnd);

/**
 * Whether a section ends before `\end{envname}`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.hasSections
 * @param {string} envname
 * @param {import('./parsing.js').TokList} list
 * @returns {boolean}
 */
function hasSections(envname, list) {
  for (let cell = list; cell !== null; cell = tail(cell)) {
    if (cell.tok.type !== 'CtrlSeq') continue;
    const { name } = cell.tok;
    if (SECTION_ENDS.includes(name)) return true;
    if (name !== 'end') continue;
    let next = tail(cell);
    if (next?.tok.type !== 'Symbol' || next.tok.text !== '{') continue;
    const inner = [];
    for (next = tail(next); next !== null; next = tail(next)) {
      if (next.tok.type === 'Symbol' && next.tok.text === '}') break;
      inner.push(next.tok);
    }
    if (untokenize(inner) === envname) return false;
  }
  return false;
}

/**
 * A head or foot section: its end's command, its rows, and the caption and
 * label set when it ends. Rules and empty lines in it are skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.tableSection
 * @param {Parser<Blocks>} block
 * @param {Parser<Inlines>} inline
 * @param {Parser<Row>} row
 * @returns {Parser<TableSection>}
 */
function tableSection(block, inline, row) {
  const setSectionCaption = setCaption(block, inline);
  const captionLine = attempt((/** @type {Context} */ ctx) => {
    if (spaces(ctx) === FAIL || controlSeq('caption')(ctx) === FAIL) {
      return FAIL;
    }
    if (setSectionCaption(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
    if (optionalLabel(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
    return optionalLbreak(ctx);
  });
  const emptyLine = attempt((/** @type {Context} */ ctx) =>
    spaces(ctx) === FAIL ? FAIL : lbreak(ctx),
  );
  const rowLine = attempt((/** @type {Context} */ ctx) => {
    if (spaces(ctx) === FAIL || notSectionEnd(ctx) === FAIL) return FAIL;
    const r = row(ctx);
    return r === FAIL || lbreak(ctx) === FAIL ? FAIL : r;
  });
  const none = (p) => (ctx) => (p(ctx) === FAIL ? FAIL : null);
  const items = many(
    alt(none(captionLine), none(hline), none(emptyLine), rowLine),
  );
  return attempt((ctx) => {
    const read = items(ctx);
    if (read === FAIL || spaces(ctx) === FAIL) return FAIL;
    const kind = sectionEnd(ctx);
    if (kind === FAIL) return FAIL;
    const { caption, lastLabel } = ctx.state.s;
    return { kind, rows: read.filter((r) => r !== null), caption, lastLabel };
  });
}

/**
 * `\\` or `\tabularnewline`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.lbreak
 * @type {Parser<Tok>}
 */
const lineEnd = alt(controlSeq('\\'), controlSeq('tabularnewline'));

/**
 * A row end's `[length]`, skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.lbreak
 * @type {Parser<undefined>}
 */
const optRawopt = optional(rawopt);

/**
 * The end of a row, `\\` or `\tabularnewline`, and the spaces after it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.lbreak
 * @type {Parser<Tok>}
 */
function lbreak(ctx) {
  const t = lineEnd(ctx);
  if (t === FAIL || optRawopt(ctx) === FAIL || spaces(ctx) === FAIL) {
    return FAIL;
  }
  return t;
}

/**
 * The separator of a row's cells.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.amp
 * @type {Parser<Tok>}
 */
const amp = symbol('&');

/**
 * A word next in the input split into symbols, one per character, for
 * the column spec.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.splitWordTok
 * @param {Context} ctx
 * @returns {undefined}
 */
function splitWordTok(ctx) {
  const cell = ctx.state.input;
  const t = cell?.tok;
  if (cell === null || t?.type !== 'Word') return undefined;
  /** @type {Tok[]} */
  const syms = [];
  let at = 0;
  for (const c of t.text) {
    // A token from an expansion spans nothing; its pieces neither.
    const [from, to] =
      t.start === t.end
        ? [t.start, t.start]
        : [t.start + at, t.start + at + c.length];
    syms.push({ ...t, type: 'Symbol', text: c, start: from, end: to });
    at += c.length;
  }
  setInput(ctx, prepend(syms, tail(cell)), ctx.state.expanded);
  return undefined;
}

/**
 * The column types, and how each aligns its cells.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {[string, Alignment][]}
 */
const ALIGNS = [
  ['c', AlignCenter],
  ['l', AlignLeft],
  ['r', AlignRight],
  ['p', AlignLeft],
  // aligns from tabularx
  ['X', AlignLeft],
  ['m', AlignLeft],
  ['b', AlignLeft],
];

/**
 * A column type's symbol, as an alignment.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<Alignment>}
 */
const alignByChar = alt(
  ...ALIGNS.map(
    ([c, a]) =>
      (ctx) =>
        symbol(c)(ctx) === FAIL ? FAIL : a,
  ),
);

/**
 * A column type, as an alignment: the next one where a word, `lcr`, holds
 * several.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<Alignment>}
 */
const alignChar = (ctx) =>
  splitWordTok(ctx) === FAIL ? FAIL : alignByChar(ctx);

/**
 * Rules and `@{…}` between columns, skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<undefined>}
 */
const maybeBar = skipMany(
  attempt((ctx) => {
    if (sp(ctx) === FAIL) return FAIL;
    return alt(
      (/** @type {Context} */ c) =>
        symbol('|')(c) === FAIL ? FAIL : undefined,
      (/** @type {Context} */ c) =>
        symbol('@')(c) === FAIL || braced(c) === FAIL ? FAIL : undefined,
    )(ctx);
  }),
);

/**
 * The tokens in braces after `c`; none without it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @param {string} c
 * @returns {Parser<Tok[]>}
 */
const affix = (c) =>
  option([], (ctx) => (symbol(c)(ctx) === FAIL ? FAIL : braced(ctx)));

/**
 * `>{…}`: the tokens before each of a column's cells.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<Tok[]>}
 */
const alignPrefix = affix('>');

/**
 * `<{…}`: the tokens after each of a column's cells.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<Tok[]>}
 */
const alignSuffix = affix('<');

/**
 * Haskell's `read` of a `Double`; null where it fails.
 *
 * @see Text.Pandoc.Shared.safeRead
 * @param {string} s
 * @returns {number | null}
 */
const readDouble = (s) =>
  /^-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$/.test(s) ? Number(s) : null;

/**
 * Haskell's `read` of an `Int`, which wraps at 64 bits; null where it fails.
 *
 * @see Text.Pandoc.Shared.safeRead
 * @param {string} s
 * @returns {number | null}
 */
const readInt = (s) =>
  /^\s*-?[0-9]+\s*$/.test(s)
    ? Number(BigInt.asIntN(64, BigInt(s.trim())))
    : null;

/**
 * A column's width in braces, a fraction of `\linewidth`; null for any other.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<number | null>}
 */
const colWidthOf = attempt((ctx) => {
  const ts = braced(ctx);
  if (ts === FAIL) return FAIL;
  const i = ts.findIndex((t) => t.type === 'CtrlSeq' && t.name === 'linewidth');
  return i === -1 ? null : readDouble(trim(untokenize(ts.slice(0, i))));
});

/**
 * A width `colWidthOf` fails on, logged as skipped; null with or without one.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<null>}
 */
const skippedWidth = option(null, (ctx) => {
  const start = ctx.state.at;
  const s = braced(ctx);
  if (s === FAIL) return FAIL;
  const contents = untokenize(s);
  report(
    ctx,
    message('SkippedContent', start, ctx.state.at, {
      contents,
      pos: ctx.state.at,
    }),
  );
  return null;
});

/**
 * A column's alignment, its width where given, and the tokens before and after
 * its cells.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<[Alignment, number | null, [Tok[], Tok[]]]>}
 */
function alignSpec(ctx) {
  const pref = alignPrefix(ctx);
  if (pref === FAIL || spaces(ctx) === FAIL) return FAIL;
  const al = alignChar(ctx);
  if (al === FAIL) return FAIL;
  const width = alt(colWidthOf, skippedWidth)(ctx);
  if (width === FAIL || spaces(ctx) === FAIL) return FAIL;
  const suff = alignSuffix(ctx);
  return suff === FAIL ? FAIL : [al, width, [pref, suff]];
}

/**
 * `*{2}{r}` as `rr`, put back in the input: expanded like a macro.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<undefined>}
 */
function starAlign(ctx) {
  if (symbol('*')(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
  const ds = bracedOrToken(ctx);
  if (ds === FAIL || spaces(ctx) === FAIL) return FAIL;
  const spec = bracedOrToken(ctx);
  if (spec === FAIL) return FAIL;
  const n = readInt(trim(untokenize(ds)));
  // Could not parse it as number.
  if (n === null) return FAIL;
  const repeated = [];
  for (let k = 0; k < n; k++) repeated.push(...spec);
  setInput(ctx, prepend(repeated, ctx.state.input), false);
  return undefined;
}

/**
 * A column's spec, a `*{n}{…}` before it expanded.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<[Alignment, number | null, [Tok[], Tok[]]]>}
 */
const alignEntry = attempt((ctx) => {
  if (spaces(ctx) === FAIL || optional(starAlign)(ctx) === FAIL) return FAIL;
  const a = alignSpec(ctx);
  return a === FAIL || maybeBar(ctx) === FAIL ? FAIL : a;
});

/**
 * Every column's spec.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<[Alignment, number | null, [Tok[], Tok[]]][]>}
 */
const alignEntries = many(alignEntry);

/**
 * The column spec: each column's alignment, width and the tokens before
 * and after its cells.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseAligns
 * @type {Parser<[Alignment, ColWidth, [Tok[], Tok[]]][]>}
 */
const parseAligns = attempt((ctx) => {
  if (bgroup(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
  if (maybeBar(ctx) === FAIL) return FAIL;
  const aligns = alignEntries(ctx);
  if (aligns === FAIL || spaces(ctx) === FAIL) return FAIL;
  if (egroup(ctx) === FAIL || spaces(ctx) === FAIL) return FAIL;
  return aligns.map(([a, w, ps]) => [
    a,
    w !== null && w > 0 ? colWidth(w) : ColWidthDefault,
    ps,
  ]);
});

/**
 * Whether a token starts what may hold a `&` that is no column separator.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseTableRow
 * @param {Tok} t
 * @returns {boolean}
 */
const canContainAmp = (t) =>
  t.type === 'CtrlSeq' &&
  ['begin', 'verb', 'Verb', 'url', 'href', 'nolinkurl'].includes(t.name);

/**
 * Tokens moved to where the input is, spanning nothing there.
 *
 * @see Text.Pandoc.Readers.LaTeX.Parsing.setpos
 * @param {Context} ctx
 * @returns {(t: Tok) => Tok}
 */
const setposAt = (ctx) => (t) => ({
  ...t,
  source: ctx.state.source,
  line: ctx.state.line,
  column: ctx.state.column,
  start: ctx.state.at,
  end: ctx.state.at,
});

/**
 * A row: each column's cell tokens, its prefix and suffix around them,
 * read as a cell. It may hold empty cells where a multirow cell above
 * reaches: `fixTableRows`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseTableRow
 * @param {Parser<Blocks>} block
 * @param {Parser<Inlines>} inline
 * @param {string} envname
 * @param {[Tok[], Tok[]][]} prefsufs
 * @returns {Parser<Row>}
 */
function parseTableRow(block, inline, envname, prefsufs) {
  const atEnd = notFollowedBy((/** @type {Context} */ ctx) =>
    spaces(ctx) === FAIL ? FAIL : end_(envname)(ctx),
  );
  const ahead = (/** @type {Parser<unknown>} */ p) => lookAhead(p);
  const embedded = withRaw(
    alt(
      (ctx) => (ahead(controlSeq('parbox'))(ctx) === FAIL ? FAIL : block(ctx)), // #5711
      (ctx) =>
        ahead(satisfyTok(canContainAmp))(ctx) === FAIL ? FAIL : inline(ctx),
      (ctx) => (ahead(controlSeq('begin'))(ctx) === FAIL ? FAIL : block(ctx)), // #4746
      (ctx) => (ahead(symbol('$'))(ctx) === FAIL ? FAIL : inline(ctx)),
    ),
  );
  const stop = notFollowedBy(
    alt(
      (ctx) => (amp(ctx) === FAIL ? FAIL : undefined),
      (ctx) => (lbreak(ctx) === FAIL ? FAIL : undefined),
      end_(envname),
    ),
  );
  const piece = alt(
    (/** @type {Context} */ ctx) => {
      const r = embedded(ctx);
      return r === FAIL ? FAIL : r[1];
    },
    (/** @type {Context} */ ctx) =>
      stop(ctx) === FAIL ? FAIL : count(1, anyTok)(ctx),
  );
  const contentsOf = many(piece);
  const celltoks =
    ([pref, suff]) =>
    (ctx) => {
      const prefToks = pref.map(setposAt(ctx));
      const contents = contentsOf(ctx);
      if (contents === FAIL) return FAIL;
      const suffToks = suff.map(setposAt(ctx));
      if (option([], count(1, amp))(ctx) === FAIL) return FAIL;
      return [...prefToks, ...contents.flat(), ...suffToks];
    };
  const cell = parseTableCell(block);
  return (ctx) => {
    const start = ctx.state.at;
    if (atEnd(ctx) === FAIL) return FAIL;
    const rawcells = [];
    for (const ps of prefsufs) {
      const toks = celltoks(ps)(ctx);
      if (toks === FAIL) return FAIL;
      rawcells.push(toks);
    }
    const cells = [];
    for (const toks of rawcells) {
      const c = parseFromToks(cell, toks)(ctx);
      if (c === FAIL) return FAIL;
      cells.push(c);
    }
    const end = ctx.state.at;
    if (spaces(ctx) === FAIL) return FAIL;
    return new Row(nullAttr, cells, start, end);
  };
}

/**
 * A cell of nothing.
 *
 * @see Text.Pandoc.Builder.emptyCell
 * @returns {Cell}
 */
const emptyCell = () => B.cell(AlignDefault, 1, 1, []);

/**
 * A cell's contents: a multicolumn or multirow cell, its blocks, or
 * nothing.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.parseTableCell
 * @param {Parser<Blocks>} block
 * @returns {Parser<Cell>}
 */
function parseTableCell(block) {
  const blocks = (ctx) => {
    const bs = many(block)(ctx);
    return bs === FAIL ? FAIL : bs.flat();
  };
  const parseSimpleCell = (ctx) => {
    const bs = blocks(ctx);
    return bs === FAIL ? FAIL : B.cell(AlignDefault, 1, 1, bs);
  };
  // The parsing of empty cells is important in LaTeX, especially when
  // dealing with multirow/multicolumn. See #6603.
  const parseEmptyCell = (ctx) => (spaces(ctx) === FAIL ? FAIL : emptyCell());
  const content = alt(
    multicolumnCell(block),
    multirowCell(block),
    parseSimpleCell,
    parseEmptyCell,
  );
  return (ctx) => {
    if (spaces(ctx) === FAIL) return FAIL;
    updateLaTeXState(ctx, { inTableCell: true });
    const c = content(ctx);
    if (c === FAIL) return FAIL;
    updateLaTeXState(ctx, { inTableCell: false });
    return spaces(ctx) === FAIL ? FAIL : c;
  };
}

/**
 * What takes an argument in braces around a column's type.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.cellAlignment
 * @type {Parser<Tok>}
 */
const decorated = alt(symbol('@'), symbol('!'), symbol('>'), symbol('<'));

/**
 * Rules, and `@{…}` and its kin, around a column's type, skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.cellAlignment
 * @type {Parser<undefined>}
 */
const decorations = skipMany(
  attempt((ctx) => {
    if (spaces(ctx) === FAIL) return FAIL;
    return alt(symbol('|'), (c) =>
      decorated(c) === FAIL || spaces(c) === FAIL ? FAIL : braced(c),
    )(ctx);
  }),
);

/**
 * A column type's argument, as in `p{3cm}`, ignored.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.cellAlignment
 * @type {Parser<undefined>}
 */
const alignmentArg = optional(braced); // ignore args

/**
 * A cell's alignment, as `\multicolumn` gives it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.cellAlignment
 * @type {Parser<Alignment>}
 */
function cellAlignment(ctx) {
  if (decorations(ctx) === FAIL) return FAIL;
  const t = singleChar(ctx);
  if (t === FAIL || alignmentArg(ctx) === FAIL) return FAIL;
  if (decorations(ctx) === FAIL) return FAIL;
  const c = untoken(t);
  return c === 'l'
    ? AlignLeft
    : c === 'r'
      ? AlignRight
      : c === 'c'
        ? AlignCenter
        : AlignDefault;
}

/**
 * The opening delimiter of an argument, after spaces and one newline, as in
 * TeX.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.argOpen
 * @param {string} c
 * @returns {Parser<Tok>}
 */
const argOpen = (c) =>
  attempt((ctx) => (sp(ctx) === FAIL ? FAIL : symbol(c)(ctx)));

/**
 * What makes a parser of an argument, from `open` to `close`, of a parser of
 * what it holds.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.multirowCell
 * @see Text.Pandoc.Readers.LaTeX.Table.multicolumnCell
 * @param {string} open
 * @param {string} close
 * @returns {<T>(p: Parser<T>) => Parser<T>}
 */
const argIn = (open, close) => (p) => (ctx) => {
  if (argOpen(open)(ctx) === FAIL) return FAIL;
  const x = p(ctx);
  return x === FAIL || symbol(close)(ctx) === FAIL ? FAIL : x;
};

/**
 * `p` in brackets.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.multirowCell
 * @type {<T>(p: Parser<T>) => Parser<T>}
 */
const inBrackets = argIn('[', ']');

/**
 * `p` in braces.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.multirowCell
 * @see Text.Pandoc.Readers.LaTeX.Table.multicolumnCell
 * @type {<T>(p: Parser<T>) => Parser<T>}
 */
const inBraces = argIn('{', '}');

/**
 * An argument in brackets, skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.multirowCell
 * @type {Parser<undefined>}
 */
const skipBracketed = optional(bracketedToks);

/**
 * How many rows or columns a cell's argument gives: 1 where it is no number.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.multirowCell
 * @see Text.Pandoc.Readers.LaTeX.Table.multicolumnCell
 * @type {Parser<number>}
 */
const spanOf = (ctx) => {
  const t = braced(ctx);
  return t === FAIL ? FAIL : (readInt(untokenize(t)) ?? 1);
};

/**
 * `\multirow[vpos]{nrows}[bigstruts]{width}[vmove]{text}`: a cell over
 * rows. All but its rows and text mean nothing in Pandoc's AST.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.multirowCell
 * @param {Parser<Blocks>} block
 * @returns {Parser<Cell>}
 */
function multirowCell(block) {
  const contents = inBraces((ctx) => {
    const bs = many(block)(ctx);
    return bs === FAIL ? FAIL : bs.flat();
  });
  return (ctx) => {
    if (controlSeq('multirow')(ctx) === FAIL) return FAIL;
    // vertical position
    if (optional(inBrackets(cellAlignment))(ctx) === FAIL) return FAIL;
    const nrows = spanOf(ctx);
    if (nrows === FAIL) return FAIL;
    if (skipBracketed(ctx) === FAIL) return FAIL; // bigstrut-related
    if (braced(ctx) === FAIL) return FAIL; // Cell width
    if (skipBracketed(ctx) === FAIL) return FAIL; // fine-tuning
    const content = contents(ctx);
    if (content === FAIL) return FAIL;
    return B.cell(AlignDefault, nrows, 1, content);
  };
}

/**
 * `\multicolumn{n}{align}{text}`: a cell over columns, its text a
 * `\multirow` cell or blocks. A `\multirow` cell can be nested in a
 * `\multicolumn`, but not the other way around (#6603).
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.multicolumnCell
 * @param {Parser<Blocks>} block
 * @returns {Parser<Cell>}
 */
function multicolumnCell(block) {
  const multirow = multirowCell(block);
  return (ctx) => {
    if (controlSeq('multicolumn')(ctx) === FAIL) return FAIL;
    const span = spanOf(ctx);
    if (span === FAIL) return FAIL;
    const alignment = inBraces(cellAlignment)(ctx);
    if (alignment === FAIL) return FAIL;
    const singleCell = (c) => {
      const bs = many(block)(c);
      if (bs === FAIL) return FAIL;
      return B.cell(alignment, 1, span, bs.flat());
    };
    const nestedCell = (c) => {
      const inner = multirow(c);
      if (inner === FAIL) return FAIL;
      return B.cell(alignment, inner[2], span, inner[4]);
    };
    return inBraces(alt(nestedCell, singleCell))(ctx);
  };
}

/**
 * Rows with the empty cells under multirow cells dropped: LaTeX stores
 * them, padding the grid spaces those cells take (#6603). Nothing else of
 * a malformed table is fixed: the table builder does.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.fixTableRows
 * @see Text.Pandoc.Readers.LaTeX.Table.fixTableHead
 * @see Text.Pandoc.Readers.LaTeX.Table.fixTableBody
 * @param {Row[]} rows
 * @returns {Row[]}
 */
function fixTableRows(rows) {
  let hang = [];
  return rows.map((row) => {
    const [newHang, cells] = fixTableRow(hang, row.cells);
    hang = newHang;
    return new Row(row.attr, cells, row.start, row.end);
  });
}

/**
 * What a cell `c` columns wide with `r` rows left covers of the next row:
 * itself, or where it is done, free columns.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.fixTableRow
 * @param {number} c
 * @param {number} r
 * @returns {Overhang[]}
 */
const toHang = (c, r) => (r > 1 ? [[c, r]] : Array(Math.max(0, c)).fill(null));

/**
 * List items dropped until their widths reach `n`.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.fixTableRow
 * @template T
 * @param {(x: T) => number} wproj An item's width.
 * @param {number} n
 * @param {T[]} l
 * @returns {T[]}
 */
function dropToWidth(wproj, n, l) {
  let k = 0;
  for (let left = n; left >= 1 && k < l.length; k++) left -= wproj(l[k]);
  return l.slice(k);
}

/**
 * A row's cells with those under an overhang dropped, and the overhang it
 * leaves. A row is free past the end of its overhang.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.fixTableRow
 * @param {Overhang[]} oldHang
 * @param {Cell[]} cells
 * @returns {[Overhang[], Cell[]]}
 */
function fixTableRow(oldHang, cells) {
  // If there's overhang, drop cells until their total width meets the
  // width of the occupied grid spaces (or we run out).
  let n = 0;
  let i = 0;
  const prefHang = [];
  for (; i < oldHang.length; i++) {
    const hang = oldHang[i];
    if (hang === null) break;
    const [c, r] = hang;
    n += c;
    prefHang.push(...toHang(c, r - 1));
  }
  if (n > 0) {
    const rest = dropToWidth((c) => c[3], n, cells);
    const [restHang, fixed] = fixTableRow(oldHang.slice(i), rest);
    return [[...prefHang, ...restHang], fixed];
  }
  // Otherwise record the overhang of a pending cell and fix the rest of
  // the row.
  if (cells.length > 0) {
    const [c, ...rest] = cells;
    const h = Math.max(1, c[2]);
    const w = Math.max(1, c[3]);
    const hang = dropToWidth((x) => (x === null ? 1 : x[0]), w, oldHang);
    const [newHang, fixed] = fixTableRow(hang, rest);
    return [
      [...toHang(w, h), ...newHang],
      [c, ...fixed],
    ];
  }
  return [oldHang, []];
}

/**
 * A `\caption` before or after the rows, recorded as the table's.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.simpTable
 * @param {Parser<Blocks>} block
 * @param {Parser<Inlines>} inline
 * @returns {Parser<undefined>}
 */
const optionalCaption = (block, inline) =>
  optional((ctx) =>
    controlSeq('caption')(ctx) === FAIL ? FAIL : setCaption(block, inline)(ctx),
  );

/**
 * A `\label`, recorded as the table's.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.simpTable
 * @see Text.Pandoc.Readers.LaTeX.Table.tableSection
 * @type {Parser<undefined>}
 */
const optionalLabel = optional(label);

/**
 * The row end a caption may have after it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.simpTable
 * @see Text.Pandoc.Readers.LaTeX.Table.tableSection
 * @type {Parser<undefined>}
 */
const optionalLbreak = optional(lbreak);

/**
 * Rules between rows, skipped.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.simpTable
 * @type {Parser<undefined>}
 */
const hlines = skipMany(hline);

/**
 * The rules that make the row before them a head: one or more.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.simpTable
 * @type {Parser<undefined[]>}
 */
const ruleRows = many1(hline);

/**
 * A tabular: its width where it has one, column spec and rows, up to its
 * `\end`. Its head is a longtable's, else its first row where rules follow it.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.simpTable
 * @param {Parser<Blocks>} block
 * @param {Parser<Inlines>} inline
 * @param {string} envname
 * @param {boolean} hasWidthParameter
 * @returns {Environment}
 */
function simpTable(block, inline, envname, hasWidthParameter) {
  const width = tokWith(inline);
  const caption = optionalCaption(block, inline);
  const atEnd = lookAhead(controlSeq('end')); // make sure we're at end
  return (ctx, start) =>
    attempt((/** @type {Context} */ c) => {
      if (hasWidthParameter && width(c) === FAIL) return FAIL;
      if (skipopts(c) === FAIL) return FAIL;
      const colspecs = parseAligns(c);
      if (colspecs === FAIL) return FAIL;
      const prefsufs = colspecs.map(([, , ps]) => ps);
      const row = parseTableRow(block, inline, envname, prefsufs);
      const tail = [
        caption,
        spaces,
        optionalLabel,
        spaces,
        optionalLbreak,
        spaces,
      ];
      for (const p of tail) if (p(c) === FAIL) return FAIL;
      if (hlines(c) === FAIL || spaces(c) === FAIL) return FAIL;
      let { caption: capt, lastLabel } = c.state.s;
      const sections = hasSections(envname, c.state.input)
        ? many(tableSection(block, inline, row))(c)
        : [];
      if (sections === FAIL) return FAIL;
      const section = (kind) => sections.find((x) => x.kind === kind);
      // The first head's caption is the table's; another section's repeats
      // it.
      const firstHead = section('endfirsthead');
      if (firstHead !== undefined) {
        ({ caption: capt, lastLabel } = firstHead);
      } else {
        for (const x of sections) {
          capt ??= x.caption;
          lastLabel ??= x.lastLabel;
        }
      }
      updateLaTeXState(c, { caption: capt, lastLabel });
      const head = firstHead ?? section('endhead');
      const foot = section('endlastfoot') ?? section('endfoot');
      if (spaces(c) === FAIL) return FAIL;
      const firstRow = option(
        [],
        attempt((/** @type {Context} */ d) => {
          const r = row(d);
          if (r === FAIL || lbreak(d) === FAIL || ruleRows(d) === FAIL) {
            return FAIL;
          }
          return [r];
        }),
      );
      const header = head === undefined ? firstRow(c) : head.rows;
      if (header === FAIL || spaces(c) === FAIL) return FAIL;
      const rowSep = (d) => (lbreak(d) === FAIL ? FAIL : optional(hlines)(d));
      const rows = sepEndBy(row, rowSep)(c);
      if (rows === FAIL) return FAIL;
      for (const p of [spaces, ...tail]) if (p(c) === FAIL) return FAIL;
      if (atEnd(c) === FAIL) return FAIL;
      const specs = colspecs.map(
        /** @returns {import('../ast/nodes.js').ColSpec} */ ([a, w]) => [a, w],
      );
      return compactifyTable(
        B.tableWith(
          nullAttr,
          B.emptyCaption,
          specs,
          [nullAttr, fixTableRows(header)],
          [[nullAttr, 0, [], fixTableRows(rows)]],
          [nullAttr, fixTableRows(foot?.rows ?? [])],
          start,
          c.state.at,
        ),
      );
    })(ctx);
}

/**
 * A float's tables with the caption and label it gave, the label numbered
 * and dropped from the caption.
 *
 * @see Text.Pandoc.Readers.LaTeX.Table.addTableCaption
 * @param {Context} ctx
 * @param {Blocks} bs
 * @returns {Blocks}
 */
function addTableCaption(ctx, bs) {
  return walk(
    {
      block: (x) => {
        if (x.t !== 'Table') return x;
        const [attr, c, ...rest] = x.c;
        const { caption, lastLabel } = ctx.state.s;
        const capt = caption ?? c;
        if (lastLabel !== null) {
          const num = getNextNumber((s) => s.lastTableNum)(ctx);
          const labels = new Map(ctx.state.s.labels).set(
            lastLabel,
            B.str(renderDottedNum(num), x.start, x.start),
          );
          updateLaTeXState(ctx, { lastTableNum: num, labels });
        }
        // add num to caption?
        const attr2 = lastLabel === null ? attr : [lastLabel, attr[1], attr[2]];
        const table = new Node('Table', [attr2, capt, ...rest], x.start, x.end);
        return lastLabel === null ? table : removeLabel(lastLabel, table);
      },
    },
    bs,
  );
}
