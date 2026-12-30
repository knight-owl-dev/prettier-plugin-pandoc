// Pipe, simple and multiline tables: a pipe table's cells between pipes,
// the others' columns marked by lines of dashes, each row's lines split
// into cells at the display widths the dashes end at; each cell read again
// as plain blocks; a caption before or after.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`. `blocks.js`
// imports this module, which imports modules that import `blocks.js`: what
// `blocks.js` imports from here is a function declaration, and what this
// reads from those modules, it reads when called.

import * as B from '../ast/builder.js';
import {
  AlignCenter,
  AlignDefault,
  AlignLeft,
  AlignRight,
  nullAttr,
} from '../ast/nodes.js';
import { char, newline, noneOf, oneOf, satisfy, string } from '../char.js';
import {
  alt,
  attempt,
  FAIL,
  lookAhead,
  many,
  many1,
  notFollowedBy,
  option,
  sepBy1,
} from '../core.js';
import {
  anyLine,
  blankline,
  blanklines,
  blockEnd,
  gobbleSpaces,
  nonspaceChar,
  notAhead,
  optionalBlanklines,
  parseFromStringFresh,
  spaceChar,
} from '../parsing/general.js';
import { whenEnabled } from '../parsing/state.js';
import {
  gridTableWith,
  tableWith,
  toTableComponents,
  withDefaultWidths,
} from '../parsing/tables.js';
import { compactifyTable, splitTextByIndices } from '../shared.js';
import { SourceText } from '../source-text.js';
import { realLength } from '../text-width.js';
import { attributes } from './attributes.js';
import { parseBlocks, plain } from './blocks.js';
import { skipNonindentSpaces } from './common.js';
import { divFenceEnd, inDiv } from './divs.js';
import { code, escapedChar, inline, inlines1, math } from './inlines.js';
import { rawHtmlInline } from './raw-html.js';
import { rawLaTeXInlinePrime } from './raw-tex.js';

/** @typedef {import('../core.js').Context} Context */
/** @typedef {import('../parsing/tables.js').RawRow} RawRow */
/** @typedef {import('../parsing/tables.js').Header} Header */
/** @typedef {import('../parsing/tables.js').TableComponents} TableComponents */
/** @typedef {import('../parsing/state.js').Attr} Attr */
/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */

/**
 * A line read: where it starts, and its text, its newline left out.
 *
 * @typedef {{from: number, line: string}} Line
 */

/**
 * A caption: its inlines, and the table's attributes after them.
 *
 * @typedef {{inlines: Inlines, attr: Attr}} Caption
 */

/**
 * Whether Pandoc's `trim` drops `c`: a space, tab, carriage return or line
 * feed.
 *
 * @see Text.Pandoc.Shared.isWS
 * @param {string} c
 * @returns {boolean}
 */
const isWS = (c) => c === ' ' || c === '\t' || c === '\r' || c === '\n';

/**
 * `text` from `start` to `end`, what `trim` drops at either end left out: the
 * span left.
 *
 * @see Text.Pandoc.Shared.trim
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @returns {[number, number]}
 */
function trimmed(text, start, end) {
  while (start < end && isWS(text[start])) start++;
  while (end > start && isWS(text[end - 1])) end--;
  return [start, end];
}

/**
 * `source` with what `trim` drops at either end left out.
 *
 * @see Text.Pandoc.Shared.trim
 * @param {SourceText} source
 * @returns {SourceText}
 */
const trimSource = (source) =>
  source.cut(...trimmed(source.text, 0, source.text.length));

/**
 * Spaces, or none.
 *
 * @see Text.Pandoc.Readers.Markdown.dashedLine
 * @see Text.Pandoc.Readers.Markdown.pipeTableRow
 * @see Text.Pandoc.Readers.Markdown.pipeTableHeaderPart
 * @type {import('../core.js').Parser<string[]>}
 */
const spaceChars = many(spaceChar);

/**
 * Dashes and the spaces after them: how many dashes, and how many of both.
 *
 * @see Text.Pandoc.Readers.Markdown.dashedLine
 * @type {import('../core.js').Parser<[number, number]>}
 */
const dashedLine = (ctx) => {
  const from = ctx.pos;
  while (ctx.text[ctx.pos] === '-') ctx.pos++;
  const dashes = ctx.pos - from;
  if (dashes === 0) return FAIL;
  spaceChars(ctx);
  return [dashes, ctx.pos - from];
};

/**
 * The dashes over or under a table's columns, a run for each.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @see Text.Pandoc.Readers.Markdown.tableFooter
 * @see Text.Pandoc.Readers.Markdown.tableSep
 * @type {import('../core.js').Parser<[number, number][]>}
 */
const dashedLines = many1(dashedLine);

/**
 * Where columns of the dashes end, by display width: from the indentation's,
 * each dashed line and its spaces after the one before.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @param {number} indent
 * @param {[number, number][]} dashes
 * @returns {number[]}
 */
function indicesOf(indent, dashes) {
  const indices = [indent];
  for (const [, width] of dashes) {
    indices.push(indices[indices.length - 1] + width);
  }
  return indices;
}

/**
 * The columns of `line`, split at `indices` but the last, the piece before the
 * first left out: each one's span in the line.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @see Text.Pandoc.Readers.Markdown.rawTableLine
 * @param {string} line
 * @param {number[]} indices
 * @returns {[number, number][]}
 */
const columnSpans = (line, indices) =>
  splitTextByIndices(indices.slice(0, -1), line).slice(1);

/**
 * The cells of the line at `from`: each one's span in `text`, trimmed.
 *
 * @see Text.Pandoc.Readers.Markdown.rawTableLine
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @param {string} text
 * @param {number} from
 * @param {string} line
 * @param {number[]} indices
 * @returns {[number, number][]}
 */
const cellSpans = (text, from, line, indices) =>
  columnSpans(line, indices).map(([start, end]) =>
    trimmed(text, from + start, from + end),
  );

/**
 * The text of each column of `line`, as written.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @param {string} line
 * @param {number[]} indices
 * @returns {string[]}
 */
const columnTexts = (line, indices) =>
  columnSpans(line, indices).map(([start, end]) => line.slice(start, end));

/**
 * A column's alignment from its header's lines and its dashes' length:
 * by its shortest line, right where it starts with a space, left where it
 * is shorter than the dashes, centered where both, else the default.
 *
 * @see Text.Pandoc.Readers.Markdown.alignType
 * @param {string[]} lines
 * @param {number} length
 * @returns {{t: string}}
 */
function alignType(lines, length) {
  const nonempty = lines
    .map((l) => l.replace(/[ \t\r\n]+$/, ''))
    .filter(Boolean);
  if (nonempty.length === 0) return AlignDefault;
  const codePoints = (s) => [...s].length;
  const shortest = nonempty.reduce((a, b) =>
    codePoints(b) < codePoints(a) ? b : a,
  );
  const left = shortest[0] === ' ' || shortest[0] === '\t';
  const right = realLength(shortest) < length;
  if (left) return right ? AlignCenter : AlignRight;
  return right ? AlignLeft : AlignDefault;
}

/**
 * A cell's plain blocks, a list for each.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @see Text.Pandoc.Readers.Markdown.tableLine
 * @see Text.Pandoc.Readers.Markdown.multilineRow
 * @type {import('../core.js').Parser<Blocks[]>}
 */
const plains = many((ctx) => plain(ctx));

/**
 * A cell's text read again as plain blocks.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @see Text.Pandoc.Readers.Markdown.tableLine
 * @see Text.Pandoc.Readers.Markdown.multilineRow
 * @param {Context} ctx
 * @param {SourceText} source
 * @returns {Blocks | typeof FAIL}
 */
function cellBlocks(ctx, source) {
  const read = parseFromStringFresh(ctx, plains, source);
  return read === FAIL ? FAIL : read.flat();
}

/**
 * Each of `sources` read as a cell; `FAIL` where one fails.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @see Text.Pandoc.Readers.Markdown.tableLine
 * @see Text.Pandoc.Readers.Markdown.multilineRow
 * @param {Context} ctx
 * @param {SourceText[]} sources
 * @returns {Blocks[] | typeof FAIL}
 */
function cellsOf(ctx, sources) {
  const cells = [];
  for (const source of sources) {
    const blocks = cellBlocks(ctx, source);
    if (blocks === FAIL) return FAIL;
    cells.push(blocks);
  }
  return cells;
}

/**
 * The text at each of `spans`, as extracted text.
 *
 * @see none: Pandoc's cells are text, not spans
 * @param {string} text
 * @param {[number, number][]} spans
 * @returns {SourceText[]}
 */
const slices = (text, spans) =>
  spans.map(([start, end]) => SourceText.slice(text, start, end));

/**
 * The line ahead, nothing read: a headless table's first row.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @param {Context} ctx
 * @returns {Line | typeof FAIL}
 */
function peekLine(ctx) {
  const from = ctx.pos;
  const line = anyLine(ctx);
  ctx.pos = from;
  return line === FAIL ? FAIL : { from, line };
}

/**
 * A line, read.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @see Text.Pandoc.Readers.Markdown.rawTableLine
 * @param {Context} ctx
 * @returns {Line | typeof FAIL}
 */
function readLine(ctx) {
  const from = ctx.pos;
  const line = anyLine(ctx);
  return line === FAIL ? FAIL : { from, line };
}

/**
 * A simple table's header: a line of text unless `headless`, then dashed
 * lines. A headless table aligns its columns by its first row.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTableHeader
 * @param {boolean} headless
 * @returns {import('../core.js').Parser<Header>}
 */
function simpleTableHeader(headless) {
  return attempt((ctx) => {
    const content = headless ? null : readLine(ctx);
    if (content === FAIL) return FAIL;
    const indent = skipNonindentSpaces(ctx);
    if (indent === FAIL) return FAIL;
    const dashes = dashedLines(ctx);
    if (dashes === FAIL || newline(ctx) === FAIL) return FAIL;
    const indices = indicesOf(indent, dashes);
    const source = content ?? peekLine(ctx);
    if (source === FAIL) return FAIL;
    const aligns = columnTexts(source.line, indices).map((column, i) =>
      alignType([column], dashes[i][0]),
    );
    if (headless) return { heads: [], aligns, indices };
    const { text } = ctx;
    const trimmedSpans = cellSpans(text, source.from, source.line, indices);
    const cells = cellsOf(ctx, slices(text, trimmedSpans));
    if (cells === FAIL) return FAIL;
    const end = source.from + source.line.length;
    return { heads: [{ cells, start: source.from, end }], aligns, indices };
  });
}

/**
 * A div's closing fence ahead.
 *
 * @see [Text.Pandoc.Readers.Markdown.blanklines']
 * @type {import('../core.js').Parser<string[]>}
 */
const closerAhead = lookAhead(divFenceEnd);

/**
 * Blank lines, or none before an open div's closing fence.
 *
 * @see [Text.Pandoc.Readers.Markdown.blanklines']
 * @type {import('../core.js').Parser<string[]>}
 */
const blanklinesOrCloser = alt(blanklines, (ctx) =>
  inDiv(ctx) ? closerAhead(ctx) : FAIL,
);

/**
 * A table's last line: dashed lines, then blank lines.
 *
 * @see Text.Pandoc.Readers.Markdown.tableFooter
 * @type {import('../core.js').Parser<string[]>}
 */
const tableFooter = attempt((ctx) =>
  skipNonindentSpaces(ctx) === FAIL || dashedLines(ctx) === FAIL
    ? FAIL
    : blanklinesOrCloser(ctx),
);

/**
 * A multiline table's dashed line above its header.
 *
 * @see Text.Pandoc.Readers.Markdown.tableSep
 * @type {import('../core.js').Parser<string>}
 */
const tableSep = attempt((ctx) =>
  skipNonindentSpaces(ctx) === FAIL || dashedLines(ctx) === FAIL
    ? FAIL
    : newline(ctx),
);

/**
 * Nothing that ends a table's rows here. Pandoc's `notFollowedBy'`: a closer
 * ahead reads nothing, yet ends them.
 *
 * @see Text.Pandoc.Readers.Markdown.rawTableLine
 * @type {import('../core.js').Parser<undefined>}
 */
const noRowEnd = notAhead(alt(blanklinesOrCloser, tableFooter));

/**
 * A row's line: where it starts, its text, and its cells' trimmed spans.
 *
 * @see Text.Pandoc.Readers.Markdown.rawTableLine
 * @param {Context} ctx
 * @param {number[]} indices
 * @returns {(Line & {spans: [number, number][]}) | typeof FAIL}
 */
function rawTableLine(ctx, indices) {
  if (noRowEnd(ctx) === FAIL) return FAIL;
  const read = readLine(ctx);
  if (read === FAIL) return FAIL;
  return { ...read, spans: cellSpans(ctx.text, read.from, read.line, indices) };
}

/**
 * A simple table's row: one line.
 *
 * @see Text.Pandoc.Readers.Markdown.tableLine
 * @param {number[]} indices
 * @returns {import('../core.js').Parser<RawRow>}
 */
const tableLine = (indices) => (ctx) => {
  const raw = rawTableLine(ctx, indices);
  if (raw === FAIL) return FAIL;
  const cells = cellsOf(ctx, slices(ctx.text, raw.spans));
  if (cells === FAIL) return FAIL;
  return { cells, start: raw.from, end: raw.from + raw.line.length };
};

/**
 * Each column of `lines`' cells as one text: the cells, each line's newline
 * after it standing for the line break, at the cell's end.
 *
 * @see Text.Pandoc.Readers.Markdown.multilineRow
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @param {string} text
 * @param {{spans: [number, number][]}[]} lines
 * @returns {SourceText[]}
 */
function columns(text, lines) {
  return lines[0].spans.map((_, k) =>
    SourceText.concat(
      lines.flatMap(({ spans }) => {
        const [start, end] = spans[k];
        return [
          SourceText.slice(text, start, end),
          SourceText.synth('\n', end, end),
        ];
      }),
    ),
  );
}

/**
 * A multiline table's row: lines up to a blank line, each column of their
 * cells one cell.
 *
 * @see Text.Pandoc.Readers.Markdown.multilineRow
 * @param {number[]} indices
 * @returns {import('../core.js').Parser<RawRow>}
 */
const multilineRow = (indices) => {
  const rowLines = many1((ctx) => rawTableLine(ctx, indices));
  return (ctx) => {
    const lines = rowLines(ctx);
    if (lines === FAIL) return FAIL;
    const cells = cellsOf(ctx, columns(ctx.text, lines));
    if (cells === FAIL) return FAIL;
    const last = lines[lines.length - 1];
    return { cells, start: lines[0].from, end: last.from + last.line.length };
  };
};

/**
 * No blank line here.
 *
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @type {import('../core.js').Parser<undefined>}
 */
const notBlankline = notFollowedBy(blankline);

/**
 * No dashed line here.
 *
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @type {import('../core.js').Parser<undefined>}
 */
const notTableSep = notFollowedBy(tableSep);

/**
 * The lines of a multiline table's header, up to the dashes under it.
 *
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @type {import('../core.js').Parser<Line[]>}
 */
const headerLines = many1((ctx) =>
  notTableSep(ctx) === FAIL ? FAIL : readLine(ctx),
);

/**
 * A multiline table's header: unless `headless`, a dashed line, then lines
 * of text; then dashed lines. Its last column runs a space further, the
 * space between columns the others count.
 *
 * @see Text.Pandoc.Readers.Markdown.multilineTableHeader
 * @param {boolean} headless
 * @returns {import('../core.js').Parser<Header>}
 */
function multilineTableHeader(headless) {
  return attempt((ctx) => {
    if (!headless && (tableSep(ctx) === FAIL || notBlankline(ctx) === FAIL)) {
      return FAIL;
    }
    const content = headless ? [] : headerLines(ctx);
    if (content === FAIL) return FAIL;
    const indent = skipNonindentSpaces(ctx);
    if (indent === FAIL) return FAIL;
    const dashes = dashedLines(ctx);
    if (dashes === FAIL || newline(ctx) === FAIL) return FAIL;
    const indices = indicesOf(indent, dashes);
    indices[indices.length - 1]++;
    const next = headless ? peekLine(ctx) : null;
    if (next === FAIL) return FAIL;
    const split = (next === null ? content : [next]).map(({ line }) =>
      columnTexts(line, indices),
    );
    const aligns = dashes.map(([length], k) =>
      alignType(
        split.map((pieces) => pieces[k]),
        length,
      ),
    );
    if (headless) return { heads: [], aligns, indices };
    const { text } = ctx;
    const withSpans = content.map((l) => ({
      spans: cellSpans(text, l.from, l.line, indices),
    }));
    const cells = cellsOf(ctx, columns(text, withSpans).map(trimSource));
    if (cells === FAIL) return FAIL;
    const last = content[content.length - 1];
    const end = last.from + last.line.length;
    return { heads: [{ cells, start: content[0].from, end }], aligns, indices };
  });
}

/**
 * What separates a simple table's rows: nothing, one following another.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTable
 * @type {import('../core.js').Parser<undefined>}
 */
const nothing = () => undefined;

/**
 * A simple table, its columns' widths the default. Blank lines end one with a
 * header; a headless one needs its footer.
 *
 * @see Text.Pandoc.Readers.Markdown.simpleTable
 * @param {boolean} headless
 * @returns {import('../core.js').Parser<TableComponents>}
 */
const simpleTable = (headless) => {
  const footer = headless ? tableFooter : alt(tableFooter, blanklinesOrCloser);
  const parse = tableWith(
    simpleTableHeader(headless),
    tableLine,
    nothing,
    footer,
  );
  return (ctx) => {
    const components = parse(ctx);
    return components === FAIL ? FAIL : withDefaultWidths(components);
  };
};

/**
 * A multiline table: rows separated by blank lines, then its footer.
 *
 * @see Text.Pandoc.Readers.Markdown.multilineTable
 * @param {boolean} headless
 * @returns {import('../core.js').Parser<TableComponents>}
 */
const multilineTable = (headless) =>
  tableWith(
    multilineTableHeader(headless),
    multilineRow,
    blanklines,
    tableFooter,
  );

/**
 * A pipe or plus between header parts, no blank line after it.
 *
 * @see Text.Pandoc.Readers.Markdown.sepPipe
 * @type {import('../core.js').Parser<undefined>}
 */
const sepPipe = attempt((ctx) => {
  if (alt(char('|'), char('+'))(ctx) === FAIL) return FAIL;
  return notFollowedBy(blankline)(ctx);
});

/**
 * What separates a pipe table's cells.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTableRow
 * @see Text.Pandoc.Readers.Markdown.pipeBreak
 * @type {import('../core.js').Parser<string>}
 */
const pipe = char('|');

/**
 * Whether a line opens or closes with a pipe, read where it does.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTableRow
 * @see Text.Pandoc.Readers.Markdown.pipeBreak
 * @type {import('../core.js').Parser<boolean>}
 */
const openOrClose = option(false, (ctx) => (pipe(ctx) === FAIL ? FAIL : true));

/**
 * Whether a header part's dashes have a colon at this end, read where they do.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTableHeaderPart
 * @type {import('../core.js').Parser<boolean>}
 */
const colonMark = option(false, (ctx) =>
  char(':')(ctx) === FAIL ? FAIL : true,
);

/**
 * A header part's dashes.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTableHeaderPart
 * @type {import('../core.js').Parser<string[]>}
 */
const dashes = many1(char('-'));

/**
 * A header part: dashes, colons marking its alignment; and its length.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTableHeaderPart
 * @type {import('../core.js').Parser<[{t: string}, number]>}
 */
const pipeTableHeaderPart = attempt((ctx) => {
  if (spaceChars(ctx) === FAIL) return FAIL;
  const left = colonMark(ctx);
  const ds = dashes(ctx);
  if (ds === FAIL) return FAIL;
  const right = colonMark(ctx);
  if (spaceChars(ctx) === FAIL) return FAIL;
  const len = ds.length + (left ? 1 : 0) + (right ? 1 : 0);
  const align =
    left && right
      ? AlignCenter
      : left
        ? AlignLeft
        : right
          ? AlignRight
          : AlignDefault;
  return [align, len];
});

/**
 * The header parts after the first.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeBreak
 * @type {import('../core.js').Parser<[{t: string}, number][]>}
 */
const moreHeaderParts = many((ctx) =>
  sepPipe(ctx) === FAIL ? FAIL : pipeTableHeaderPart(ctx),
);

/**
 * The line under a pipe table's header: each column's alignment and the
 * length of its dashes.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeBreak
 * @type {import('../core.js').Parser<[{t: string}[], number[]]>}
 */
const pipeBreak = attempt((ctx) => {
  if (skipNonindentSpaces(ctx) === FAIL) return FAIL;
  const openPipe = openOrClose(ctx);
  const first = pipeTableHeaderPart(ctx);
  if (first === FAIL) return FAIL;
  const rest = moreHeaderParts(ctx);
  if (rest === FAIL) return FAIL;
  const closePipe = openOrClose(ctx);
  // at least one pipe needed for a one-column table:
  if (rest.length === 0 && !(openPipe || closePipe)) return FAIL;
  if (blankline(ctx) === FAIL) return FAIL;
  const parts = [first, ...rest];
  return [parts.map(([a]) => a), parts.map(([, n]) => n)];
});

/**
 * A piece of a cell: one that may hold a pipe and end no cell by it, or a
 * character.
 *
 * @see Text.Pandoc.Readers.Markdown.chunk
 * @type {import('../core.js').Parser<unknown>}
 */
const chunk = alt(
  (ctx) => code(ctx),
  (ctx) => math(ctx),
  (ctx) => rawHtmlInline(ctx),
  (ctx) => escapedChar(ctx),
  (ctx) => rawLaTeXInlinePrime(ctx),
  noneOf('|\n\r'),
);

/**
 * A cell's text, as written: its span.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTableRow
 * @type {import('../core.js').Parser<[number, number]>}
 */
const cellText = (ctx) => {
  const start = ctx.pos;
  return many(chunk)(ctx) === FAIL ? FAIL : [start, ctx.pos];
};

/**
 * A row's cells between its opening and closing pipes: their spans.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTableRow
 * @type {import('../core.js').Parser<[number, number][]>}
 */
const cellTexts = sepBy1(cellText, pipe);

/**
 * A pipe table's row: its cells' spans, as written; its line's.
 *
 * @typedef {{cells: [number, number][], start: number, end: number}} PipeRow
 */

/**
 * A row of cells between pipes, its line's last newline read.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTableRow
 * @type {import('../core.js').Parser<PipeRow>}
 */
const pipeTableRow = attempt((ctx) => {
  if (scanForPipe(ctx) === FAIL) return FAIL;
  const start = ctx.pos;
  if (spaceChars(ctx) === FAIL) return FAIL;
  const openPipe = openOrClose(ctx);
  const cells = cellTexts(ctx);
  if (cells === FAIL) return FAIL;
  const closePipe = openOrClose(ctx);
  // at least one pipe needed for a one-column table:
  if (cells.length === 1 && !(openPipe || closePipe)) return FAIL;
  const end = ctx.pos;
  if (blankline(ctx) === FAIL) return FAIL;
  return { cells, start, end };
});

/**
 * A pipe table's rows under its dashes.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTable
 * @type {import('../core.js').Parser<PipeRow[]>}
 */
const pipeTableRows = many(pipeTableRow);

/**
 * A cell's inlines as a plain block; nothing for none.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTableCell
 * @param {Context} ctx
 * @returns {Blocks}
 */
function pipeTableCell(ctx) {
  const ils = inlines1(ctx);
  if (ils === FAIL) return [];
  return B.plain(ils, ils[0]?.start, ils.at(-1)?.end);
}

/**
 * Succeed where the line holds a pipe, reading nothing.
 *
 * @see Text.Pandoc.Readers.Markdown.scanForPipe
 * @param {Context} ctx
 * @returns {undefined | typeof FAIL}
 */
function scanForPipe(ctx) {
  for (let i = ctx.pos; i < ctx.text.length; i++) {
    const c = ctx.text[i];
    if (c === '|') return undefined;
    if (c === '\n') return FAIL;
  }
  return FAIL;
}

/**
 * A pipe table: a header row, the line of dashes under it, and rows; its
 * columns' widths those of the dashes where a line is wider than the text.
 *
 * @see Text.Pandoc.Readers.Markdown.pipeTable
 * @type {import('../core.js').Parser<TableComponents>}
 */
const pipeTable = attempt((ctx) => {
  if (skipNonindentSpaces(ctx) === FAIL) return FAIL;
  if (lookAhead(nonspaceChar)(ctx) === FAIL) return FAIL;
  const heads = pipeTableRow(ctx);
  if (heads === FAIL) return FAIL;
  const brk = pipeBreak(ctx);
  if (brk === FAIL) return FAIL;
  const [aligns, seplengths] = brk;
  const numcols = aligns.length;
  const lines = pipeTableRows(ctx);
  if (lines === FAIL) return FAIL;
  const rows = [heads, ...lines].map((r) => ({
    ...r,
    cells: r.cells.slice(0, numcols),
  }));
  const text = ctx.text;
  const lineWidths = rows.map((r) =>
    r.cells.reduce((sum, [s, e]) => sum + realLength(text.slice(s, e)), 0),
  );
  const total = seplengths.reduce((sum, n) => sum + n, 0);
  // add numcols + 1 for the pipes themselves
  const wide =
    Math.max(total, ...lineWidths) + (numcols + 1) > ctx.state.options.columns;
  const widths = wide ? seplengths.map((n) => n / total) : aligns.map(() => 0);
  const cellContents = ([s, e]) => {
    const [from, to] = trimmed(text, s, e);
    return parseFromStringFresh(
      ctx,
      pipeTableCell,
      SourceText.slice(text, from, to),
    );
  };
  const parsed = [];
  for (const r of rows) {
    const cells = [];
    for (const span of r.cells) {
      const bs = cellContents(span);
      if (bs === FAIL) return FAIL;
      cells.push(bs);
    }
    parsed.push({ cells, start: r.start, end: r.end });
  }
  const [head, ...body] = parsed;
  return toTableComponents(aligns, widths, [head], body);
});

/**
 * A caption's mark.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<string>}
 */
const colon = char(':');

/**
 * No punctuation here: a colon before some marks no caption.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<undefined>}
 */
const notPunctuation = notFollowedBy(satisfy((c) => /^\p{P}$/u.test(c)));

/**
 * The first letter of `Table:`, of either case.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<string>}
 */
const initial = oneOf('Tt');

/**
 * The rest of `Table:`.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<string>}
 */
const able = string('able:');

/**
 * What opens a caption: `:` or `Table:`.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<string | undefined>}
 */
const captionStart = alt(
  (ctx) => (colon(ctx) === FAIL ? FAIL : notPunctuation(ctx)),
  (ctx) => (initial(ctx) === FAIL ? FAIL : able(ctx)),
);

/**
 * A table's attributes, after its caption.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<Attr>}
 */
const tableAttributes = whenEnabled('table_attributes', attributes);

/**
 * No attributes that end a caption here.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<undefined>}
 */
const attributesEnd = notFollowedBy(
  attempt((ctx) => (tableAttributes(ctx) === FAIL ? FAIL : blanklines(ctx))),
);

/**
 * A caption's inlines, up to the attributes that end it.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<Inlines[]>}
 */
const captionInlines = many((ctx) =>
  attributesEnd(ctx) === FAIL ? FAIL : inline(ctx),
);

/**
 * The attributes that end a caption; empty for none.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<Attr>}
 */
const captionAttr = option(nullAttr, tableAttributes);

/**
 * A caption: `:` or `Table:`, then inlines, attributes after them, and
 * blank lines.
 *
 * @see Text.Pandoc.Readers.Markdown.tableCaption
 * @type {import('../core.js').Parser<Caption>}
 */
const tableCaption = whenEnabled(
  'table_captions',
  attempt((ctx) => {
    if (skipNonindentSpaces(ctx) === FAIL || captionStart(ctx) === FAIL) {
      return FAIL;
    }
    const read = captionInlines(ctx);
    if (read === FAIL) return FAIL;
    const attr = captionAttr(ctx);
    if (attr === FAIL || blanklines(ctx) === FAIL) return FAIL;
    return { inlines: B.trimInlines(B.concat(read)), attr };
  }),
);

/**
 * A caption; null for none.
 *
 * @see Text.Pandoc.Readers.Markdown.table
 * @type {import('../core.js').Parser<Caption | null>}
 */
const maybeCaption = option(null, tableCaption);

/**
 * A grid table at the left margin.
 *
 * @see Text.Pandoc.Readers.Markdown.gridTable
 * @type {import('../core.js').Parser<TableComponents>}
 */
const gridTableAt = gridTableWith((ctx) => parseBlocks(ctx));

/**
 * What `gridLines` built, by indentation.
 *
 * @type {Map<number, import('../core.js').Parser<SourceText[]>>}
 */
const gridLinesByIndent = new Map();

/**
 * The lines of a grid table indented by `indent`, each from its `+` or `|`.
 *
 * @see Text.Pandoc.Readers.Markdown.gridTable
 * @param {number} indent
 * @returns {import('../core.js').Parser<SourceText[]>}
 */
function gridLines(indent) {
  let lines = gridLinesByIndent.get(indent);
  if (lines === undefined) {
    lines = many1(
      attempt((ctx) => {
        if (gobbleSpaces(ctx, indent) === FAIL) return FAIL;
        const start = ctx.pos;
        const c = ctx.text[start];
        if ((c !== '+' && c !== '|') || anyLine(ctx) === FAIL) return FAIL;
        return SourceText.slice(ctx.text, start, ctx.pos);
      }),
    );
    gridLinesByIndent.set(indent, lines);
  }
  return lines;
}

/**
 * A grid table, its indentation of up to a tab stop less one stripped from
 * every line first, where it has some.
 *
 * @see Text.Pandoc.Readers.Markdown.gridTable
 * @type {import('../core.js').Parser<TableComponents>}
 */
const gridTable = attempt((ctx) => {
  const { pos } = ctx;
  const indent = skipNonindentSpaces(ctx);
  ctx.pos = pos;
  if (indent === FAIL) return FAIL;
  if (indent === 0) return gridTableAt(ctx);
  const lines = gridLines(indent)(ctx);
  if (lines === FAIL) return FAIL;
  return parseFromStringFresh(ctx, gridTableAt, SourceText.concat(lines));
});

/**
 * A table of any kind, its caption aside.
 *
 * @see Text.Pandoc.Readers.Markdown.table
 * @type {import('../core.js').Parser<TableComponents>}
 */
const tableKinds = alt(
  whenEnabled(
    'pipe_tables',
    attempt((ctx) => (scanForPipe(ctx) === FAIL ? FAIL : pipeTable(ctx))),
  ),
  whenEnabled('multiline_tables', multilineTable(false)),
  whenEnabled('simple_tables', alt(simpleTable(true), simpleTable(false))),
  whenEnabled('multiline_tables', multilineTable(true)),
  whenEnabled('grid_tables', gridTable),
);

/**
 * A table, a caption before it or after it.
 *
 * @see Text.Pandoc.Readers.Markdown.table
 * @param {Context} ctx
 * @returns {Blocks | typeof FAIL}
 */
export function table(ctx) {
  return tableAt(ctx);
}

/**
 * The parser `table` runs.
 *
 * @see Text.Pandoc.Readers.Markdown.table
 * @type {import('../core.js').Parser<Blocks>}
 */
const tableAt = attempt((ctx) => {
  const start = ctx.pos;
  const front = maybeCaption(ctx);
  if (front === FAIL) return FAIL;
  const parts = tableKinds(ctx);
  if (parts === FAIL || optionalBlanklines(ctx) === FAIL) return FAIL;
  const caption = front ?? maybeCaption(ctx);
  if (caption === FAIL) return FAIL;
  const ils = caption?.inlines ?? [];
  const captionBlocks = B.plain(ils, ils[0]?.start, ils.at(-1)?.end);
  const { specs, head, bodies, foot } = parts;
  const end = blockEnd(ctx.text, start, ctx.pos, []);
  return compactifyTable(
    B.tableWith(
      caption?.attr ?? nullAttr,
      B.simpleCaption(captionBlocks),
      specs,
      head,
      bodies,
      foot,
      start,
      end,
    ),
  );
});
