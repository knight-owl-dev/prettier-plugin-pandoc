// Text and AST utilities Pandoc's readers share, and the `Data.Text`
// functions they call that JS strings lack.
//
// Ported from Pandoc's `Text.Pandoc.Shared` and text's `Data.Text`.

import { concat, trimInlines } from './ast/inlines.js';
import { Node } from './ast/nodes.js';
import { keepContents } from './ast/spans.js';
import { walk, walkInlines } from './ast/walk.js';
import { isAlpha, isAlphaNum, isSpace } from './char.js';
import { characterAt } from './code-points.js';
import { charWidth } from './text-width.js';

/** @typedef {import('./metadata.js').MetaValue} MetaValue */

/** A non-breaking space, U+00A0: a formatter writes the escape as the character. */
export const NBSP = String.fromCodePoint(0xa0);

/**
 * `s` lowercased a code point at a time, as Haskell's `T.toLower`: unlike
 * `toLowerCase`, with no regard to context (a final sigma stays `σ`).
 *
 * @see Data.Text.toLower
 * @param {string} s
 * @returns {string}
 */
export const toLower = (s) => [...s].map((c) => c.toLowerCase()).join('');

/**
 * `s` without the spaces at either end, as GHC's `isSpace` has them.
 *
 * @see Data.Text.strip
 * @param {string} s
 * @returns {string}
 */
export function strip(s) {
  const cs = [...s];
  let [from, to] = [0, cs.length];
  while (from < to && isSpace(cs[from])) from++;
  while (to > from && isSpace(cs[to - 1])) to--;
  return cs.slice(from, to).join('');
}

// A Haskell integer literal: decimal, or `0x` or `0o` and its digits.
const INT_LITERAL = /^(?:0[xX][0-9a-fA-F]+|0[oO][0-7]+|[0-9]+)(?![0-9a-zA-Z.])/;
// A `Double`'s: an integer's, a decimal with a fraction or an exponent, `NaN`
// or `Infinity`.
const DOUBLE_LITERAL =
  /^(?:0[xX][0-9a-fA-F]+|0[oO][0-7]+|[0-9]+(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?|NaN|Infinity)(?![0-9a-zA-Z.])/;
// What Haskell's lexer runs into one symbol with `-`.
const SYMBOL = /^[!#$%&*+./<=>?@\\^|~:-]$/;

/**
 * The number in `s` as Haskell's `reads` finds one: what `literal` matches,
 * `-` before it, parentheses around, spaces anywhere between and after; null
 * where there is none, or text after it.
 *
 * @see Text.Pandoc.Shared.safeStrRead
 * @param {string} s
 * @param {RegExp} literal
 * @returns {{negative: boolean, digits: string} | null}
 */
function readNumber(s, literal) {
  const cs = [...s];
  let i = 0;
  const spaces = () => {
    while (i < cs.length && isSpace(cs[i])) i++;
  };
  let open = 0;
  for (spaces(); cs[i] === '('; spaces()) {
    i++;
    open++;
  }
  const negative = cs[i] === '-' && !SYMBOL.test(cs[i + 1] ?? '');
  if (negative) {
    i++;
    spaces();
  }
  const m = literal.exec(cs.slice(i).join(''));
  if (m === null) return null;
  i += m[0].length;
  for (spaces(); open > 0; spaces()) {
    if (cs[i] !== ')') return null;
    i++;
    open--;
  }
  return i < cs.length ? null : { negative, digits: m[0] };
}

/**
 * `s` read as an `Int`, plus `add`, wrapped to 64 bits; null where it is none.
 *
 * @see Text.Pandoc.Shared.safeRead
 * @param {string} s
 * @param {bigint} [add]
 * @returns {number | null}
 */
export function safeReadInt(s, add = 0n) {
  const v = readNumber(s, INT_LITERAL);
  if (v === null) return null;
  const n = BigInt(v.digits);
  return Number(BigInt.asIntN(64, (v.negative ? -n : n) + add));
}

/**
 * `s` read as a `Double`; null where it is none.
 *
 * @see Text.Pandoc.Shared.safeRead
 * @param {string} s
 * @returns {number | null}
 */
export function safeReadDouble(s) {
  const v = readNumber(s, DOUBLE_LITERAL);
  if (v === null) return null;
  return v.negative ? -Number(v.digits) : Number(v.digits);
}

/**
 * The runs of `s` between its spaces, as GHC's `isSpace` has them.
 *
 * @see Data.Text.words
 * @param {string} s
 * @returns {string[]}
 */
export function words(s) {
  const out = [];
  let word = '';
  for (const c of s) {
    if (!isSpace(c)) word += c;
    else if (word !== '') {
      out.push(word);
      word = '';
    }
  }
  if (word !== '') out.push(word);
  return out;
}

/**
 * `s` without spaces, tabs or line breaks at either end.
 *
 * @see Text.Pandoc.Shared.trim
 * @param {string} s
 * @returns {string}
 */
export const trim = (s) => s.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');

/**
 * Where `text` from `from` reaches display width `n`: the offset after
 * the characters it takes.
 *
 * @see Text.Pandoc.Shared.splitAtWidth
 * @param {number} n
 * @param {string} text
 * @param {number} from
 * @returns {number}
 */
function splitAtWidth(n, text, from) {
  let [at, width] = [from, 0];
  while (width < n && at < text.length) {
    const c = characterAt(text, at);
    width += charWidth(c);
    at += c.length;
  }
  return at;
}

/**
 * `text` split at display widths `indices`, each from the line's start:
 * each piece's `[start, end)`, one more than the indices.
 *
 * @see Text.Pandoc.Shared.splitTextByIndices
 * @param {number[]} indices
 * @param {string} text
 * @returns {[number, number][]}
 */
export function splitTextByIndices(indices, text) {
  /** @type {[number, number][]} */
  const pieces = [];
  let [start, previous] = [0, 0];
  for (const index of indices) {
    const end = splitAtWidth(index - previous, text, start);
    pieces.push([start, end]);
    [start, previous] = [end, index];
  }
  pieces.push([start, text.length]);
  return pieces;
}

/**
 * Math text without spaces or tabs at either end, the line breaks there one
 * line feed; a space after a backslash ending it: an escaped space.
 *
 * @see Text.Pandoc.Shared.trimMath
 * @param {string} s
 * @returns {string}
 */
export function trimMath(s) {
  const isSpaceOrTab = (c) => c === ' ' || c === '\t';
  const isWS = (c) => isSpaceOrTab(c) || c === '\r' || c === '\n';
  let end = s.length;
  while (end > 0 && isSpaceOrTab(s[end - 1])) end--;
  if (s[end - 1] === '\n') {
    while (end > 0 && isWS(s[end - 1])) end--;
    s = `${s.slice(0, end)}\n`;
  } else s = s.slice(0, end);
  if (s.endsWith('\\')) s += ' ';
  let start = 0;
  while (isSpaceOrTab(s[start])) start++;
  if (s[start] !== '\n') return s.slice(start);
  while (start < s.length && isWS(s[start])) start++;
  return `\n${s.slice(start)}`;
}

/**
 * `f` of `is` with no space or soft break at either end, the space or soft
 * break it had there kept outside. `f` makes a node from `start` to `end`;
 * a space kept outside it spans nothing, at its edge.
 *
 * @see Text.Pandoc.Shared.extractSpaces
 * @param {(ils: Node[], start: number, end: number) => Node[]} f
 * @param {Node[]} is
 * @param {number} start
 * @param {number} end
 * @returns {Node[]}
 */
export function extractSpaces(f, is, start, end) {
  /**
   * @param {Node | undefined} x
   * @returns {x is Node}
   */
  const isBreak = (x) => x?.t === 'Space' || x?.t === 'SoftBreak';
  const [first, last] = [is.at(0), is.at(-1)];
  const left = isBreak(first)
    ? [new Node(first.t, undefined, start, start)]
    : [];
  const right = isBreak(last) ? [new Node(last.t, undefined, end, end)] : [];
  return concat([left, f(trimInlines(is), start, end), right]);
}

/**
 * `x` in Roman numerals; `?` from 4000 on or below 0.
 *
 * @see Text.Pandoc.Shared.toRomanNumeral
 * @param {number} x
 * @returns {string}
 */
export function toRomanNumeral(x) {
  if (x >= 4000 || x < 0) return '?';
  /** @type {[number, string][]} */
  const digits = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let out = '';
  let n = x;
  for (const [value, numeral] of digits) {
    while (n >= value) {
      out += numeral;
      n -= value;
    }
  }
  return out;
}

/**
 * Whether `x` is plain text: what `formatCode` makes code of.
 *
 * @see Text.Pandoc.Shared.formatCode
 * @param {Node} x
 * @returns {boolean}
 */
const isPlaintext = (x) =>
  x.t === 'Str' || x.t === 'Space' || x.t === 'SoftBreak' || x.t === 'Quoted';

/**
 * Each run of plain text among `ils`, nested ones too, as code with
 * `attr`.
 *
 * @see Text.Pandoc.Shared.formatCode
 * @param {unknown} attr
 * @param {Node[]} ils
 * @returns {Node[]}
 */
export function formatCode(attr, ils) {
  const fmt = (xs) => {
    const out = [];
    for (let k = 0; k < xs.length; ) {
      if (!isPlaintext(xs[k])) {
        out.push(xs[k++]);
        continue;
      }
      const from = k;
      while (k < xs.length && isPlaintext(xs[k])) k++;
      const run = xs.slice(from, k);
      const { start } = run[0];
      out.push(new Node('Code', [attr, stringify(run)], start, run.at(-1).end));
    }
    return out;
  };
  return walkInlines({ inlines: fmt }, ils);
}

/**
 * `meta` with `val` added at `key`: a list of the values there and it.
 *
 * @see Text.Pandoc.Shared.addMetaField
 * @param {string} key
 * @param {MetaValue} val
 * @param {Record<string, MetaValue>} meta
 * @returns {Record<string, MetaValue>}
 */
export function addMetaField(key, val, meta) {
  if (!Object.hasOwn(meta, key)) return { ...meta, [key]: val };
  const old = meta[key];
  const tolist = (y) => (y.t === 'MetaList' ? y.c : [y]);
  const combined =
    old.t === 'MetaList'
      ? { t: 'MetaList', c: [...old.c, ...tolist(val)] }
      : { t: 'MetaList', c: [old, val] };
  return { ...meta, [key]: combined };
}

/**
 * `t` split at runs of characters `isSep` holds of; none for no text.
 *
 * @see Text.Pandoc.Shared.splitTextBy
 * @param {(c: string) => boolean} isSep
 * @param {string} t
 * @returns {string[]}
 */
export function splitTextBy(isSep, t) {
  const out = [];
  const cs = [...t];
  for (let k = 0; k < cs.length; ) {
    let piece = '';
    while (k < cs.length && !isSep(cs[k])) piece += cs[k++];
    out.push(piece);
    while (k < cs.length && isSep(cs[k])) k++;
  }
  return out;
}

/**
 * A line break between blocks squashed into inlines, spanning nothing at
 * the end of the block before it.
 *
 * @see Text.Pandoc.Shared.defaultBlocksSeparator
 * @param {Node} b The block before it.
 * @returns {Node[]}
 */
const separatorAfter = (b) => [new Node('LineBreak', undefined, b.end, b.end)];

/**
 * A block's inlines: its own, or its blocks', squashed.
 *
 * @see Text.Pandoc.Shared.blockToInlines
 * @param {Node} b
 * @returns {Node[]}
 */
function blockToInlines(b) {
  const { t, c } = b;
  switch (t) {
    case 'Plain':
    case 'Para':
    case 'Header':
      return t === 'Header' ? c[2] : c;
    case 'LineBlock':
      return c.flatMap((line, k) =>
        k === 0
          ? line
          : [new Node('LineBreak', undefined, b.start, b.start), ...line],
      );
    case 'CodeBlock':
      return [new Node('Code', c, b.start, b.end)];
    case 'RawBlock':
      return [new Node('RawInline', c, b.start, b.end)];
    case 'BlockQuote':
      return blocksToInlines(c);
    case 'OrderedList':
      return concat(c[1].map(blocksToInlines));
    case 'BulletList':
      return concat(c.map(blocksToInlines));
    case 'DefinitionList':
      return concat(
        c.map(([term, defs]) => {
          const at = term.at(-1)?.end ?? b.start;
          return concat([
            term,
            [
              new Node('Str', ':', at, at),
              new Node('Space', undefined, at, at),
            ],
            ...defs.map(blocksToInlines),
          ]);
        }),
      );
    case 'Table': {
      const [, , , head, bodies, foot] = c;
      const rows = [
        ...head[1],
        ...bodies.flatMap(([, , hd, bd]) => [...hd, ...bd]),
        ...foot[1],
      ];
      return concat(
        rows.flatMap((row, k) => {
          const line = concat(
            row.cells.map((cell) => blocksToInlines(cell[4])),
          );
          if (k === 0) return [line];
          return [
            [new Node('LineBreak', undefined, row.start, row.start)],
            line,
          ];
        }),
      );
    }
    case 'Div':
      return blocksToInlines(c[1]);
    case 'Figure':
      return blocksToInlines(c[2]);
    default:
      return [];
  }
}

/**
 * Blocks squashed into inlines, a line break between each two.
 *
 * @see [Text.Pandoc.Shared.blocksToInlines']
 * @see Text.Pandoc.Shared.blocksToInlinesWithSep
 * @param {Node[]} bs
 * @returns {Node[]}
 */
export function blocksToInlines(bs) {
  return concat(
    bs.flatMap((b, k) =>
      k === 0
        ? [blockToInlines(b)]
        : [separatorAfter(bs[k - 1]), blockToInlines(b)],
    ),
  );
}

/**
 * `s` without line breaks at its end.
 *
 * @see Text.Pandoc.Shared.stripTrailingNewlines
 * @param {string} s
 * @returns {string}
 */
export const stripTrailingNewlines = (s) => s.replace(/\n+$/, '');

/**
 * The inlines a node holds, for those that hold any; none for a note.
 *
 * @see Text.Pandoc.Shared.stringify
 * @param {Node} x
 * @returns {Node[]}
 */
const childrenOf = (x) => {
  switch (x.t) {
    case 'Quoted':
    case 'Cite':
    case 'Link':
    case 'Image':
    case 'Span':
      return x.c[1];
    case 'Emph':
    case 'Underline':
    case 'Strong':
    case 'Strikeout':
    case 'Superscript':
    case 'Subscript':
    case 'SmallCaps':
      return x.c;
    default:
      return [];
  }
};

const QUOTES = {
  SingleQuote: ['‘', '’'],
  DoubleQuote: ['“', '”'],
};

/**
 * The text of one inline and all it holds.
 *
 * @see Text.Pandoc.Shared.stringify
 * @param {Node} x
 * @returns {string}
 */
function textOf(x) {
  switch (x.t) {
    case 'Str':
      return x.c;
    case 'Space':
    case 'SoftBreak':
    case 'LineBreak':
      return ' ';
    case 'Code':
    case 'Math':
      return x.c[1];
    case 'RawInline':
      return x.c[0].toLowerCase() === 'html' && x.c[1].startsWith('<br')
        ? ' '
        : '';
    case 'Quoted': {
      const [open, close] = QUOTES[x.c[0].t];
      return open + stringify(x.c[1]) + close;
    }
    default:
      return stringify(childrenOf(x));
  }
}

/**
 * The text of inlines, formatting left out: a note's contents and a
 * citation's own prefix and suffix too; quotes as curly quotes.
 *
 * @see Text.Pandoc.Shared.stringify
 * @see Text.Pandoc.Shared.stringifyInlines
 * @param {Node[]} inlines
 * @returns {string}
 */
export function stringify(inlines) {
  let out = '';
  for (const x of inlines) out += textOf(x);
  return out;
}

/**
 * Whether an identifier keeps the punctuation character `c`.
 *
 * @see Text.Pandoc.Shared.textToIdentifier
 * @param {string} c
 * @returns {boolean}
 */
const keptPunctuation = (c) => c === '_' || c === '-' || c === '.';

/**
 * Text as an identifier: lowercased, letters, digits, spaces and `_-.`
 * kept, words joined by `-`, from the first letter on.
 *
 * Not ported yet: `gfm_auto_identifiers` and `ascii_identifiers`, both off
 * by default.
 *
 * @see Text.Pandoc.Shared.textToIdentifier
 * @param {string} text
 * @returns {string}
 */
export function textToIdentifier(text) {
  const kept = [...toLower(text)]
    .filter((c) => isSpace(c) || isAlphaNum(c) || keptPunctuation(c))
    .join('');
  const ident = words(kept).join('-');
  const first = [...ident].findIndex(isAlpha);
  return first === -1 ? '' : [...ident].slice(first).join('');
}

/**
 * Inlines as an identifier.
 *
 * @see Text.Pandoc.Shared.inlineListToIdentifier
 * @param {Node[]} inlines
 * @returns {string}
 */
export const inlineListToIdentifier = (inlines) =>
  textToIdentifier(stringify(inlines));

// Past this, Pandoc lets an identifier repeat.
const MOST_NUMBERED = 60000;

/**
 * An identifier for inlines not among `used`: `section` for none, numbered
 * `-1`, `-2`… where taken.
 *
 * @see Text.Pandoc.Shared.uniqueIdent
 * @param {Node[]} inlines
 * @param {{has: (id: string) => boolean}} used
 * @returns {string}
 */
export function uniqueIdent(inlines, used) {
  const base = inlineListToIdentifier(inlines) || 'section';
  if (!used.has(base)) return base;
  for (let n = 1; n <= MOST_NUMBERED; n++) {
    if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
  }
  return base;
}

/**
 * Whether `b` is a paragraph.
 *
 * @see Text.Pandoc.Shared.isPara
 * @param {Node} b
 * @returns {boolean}
 */
const isPara = (b) => b.t === 'Para';

/**
 * `b` as a block of type `t`, its contents and span kept.
 *
 * @see Text.Pandoc.Shared.paraToPlain
 * @see Text.Pandoc.Shared.compactify
 * @param {Node} b
 * @param {'Para' | 'Plain'} t
 * @returns {Node}
 */
const withType = (b, t) => new Node(t, b.c, b.start, b.end);

/**
 * A paragraph as a plain block, any other block as it is.
 *
 * @see Text.Pandoc.Shared.paraToPlain
 * @param {Node} block
 * @returns {Node}
 */
export const paraToPlain = (block) =>
  isPara(block) ? withType(block, 'Plain') : block;

/**
 * A table with each paragraph plain where every list of blocks in it is
 * empty or one paragraph or plain block; its notes keep their paragraphs.
 * A note still pending its contents leaves the table as it is, until they
 * are filled.
 *
 * @see Text.Pandoc.Shared.compactifyTable
 * @template {Node | Node[]} T
 * @param {T} table A table, or blocks: each of them.
 * @returns {T}
 */
export function compactifyTable(table) {
  if (Array.isArray(table)) {
    return /** @type {T} */ (
      keepContents(
        table,
        table.map((b) => compactifyTable(b)),
      )
    );
  }
  let simple = true;
  walk(
    {
      blocks: (bs) => {
        simple &&= bs.length === 0 || (bs.length === 1 && isParaOrPlain(bs[0]));
        return bs;
      },
      inline: (x) => {
        if (x.t === 'Note' && !Array.isArray(x.c)) simple = false;
        return x;
      },
    },
    table,
  );
  if (!simple) return table;
  const fixNote = (x) =>
    x.t === 'Note' && x.c.length === 1 && x.c[0].t === 'Plain'
      ? new Node(
          'Note',
          keepContents(x.c, [withType(x.c[0], 'Para')]),
          x.start,
          x.end,
        )
      : x;
  return walk({ inline: fixNote }, walk({ block: paraToPlain }, table));
}

/**
 * Whether `b` is a paragraph or a plain block.
 *
 * @see Text.Pandoc.Shared.compactifyTable
 * @param {Node} b
 * @returns {boolean}
 */
const isParaOrPlain = (b) => b.t === 'Para' || b.t === 'Plain';

/**
 * List items made tight or loose as a whole: where only the last item ends
 * in a paragraph, that paragraph is plain; where any other has one, every
 * plain block is a paragraph.
 *
 * @see Text.Pandoc.Shared.compactify
 * @param {Node[][]} items Each item's blocks.
 * @returns {Node[][]}
 */
export function compactify(items) {
  if (items.length === 0) return items;
  const others = items.slice(0, -1);
  const final = items[items.length - 1];
  const last = final.at(-1);
  const otherParas = others.some((item) => item.some(isPara));
  if (last?.t === 'Para' && !final.slice(0, -1).some(isPara) && !otherParas) {
    const plain = [...final.slice(0, -1), withType(last, 'Plain')];
    return [...others, keepContents(final, plain)];
  }
  if (!items.some((item) => item.some(isPara))) return items;
  return items.map((item) =>
    keepContents(
      item,
      item.map((b) => (b.t === 'Plain' ? withType(b, 'Para') : b)),
    ),
  );
}

// Ballot boxes, U+2610 and U+2612.
const EMPTY_BOX = '\u2610';
const CHECKED_BOX = '\u2612';
const SPACE = null;

/**
 * Pandoc's patterns in its order: the inlines a box replaces (a string a
 * `Str`, `SPACE` a `Space`), what must follow (a `Space`, kept, or
 * nothing), and the box. `[ ]` as one `Str`, a space inside, no `Str` holds.
 *
 * @see Text.Pandoc.Shared.taskListItemFromAscii
 * @type {[(string | null)[], 'space' | 'end', string][]}
 */
const TASKS = [
  [['[', SPACE, ']'], 'space', EMPTY_BOX],
  [['[ ]'], 'space', EMPTY_BOX],
  [['[x]'], 'space', CHECKED_BOX],
  [['[X]'], 'space', CHECKED_BOX],
  [['[', SPACE, ']'], 'end', EMPTY_BOX],
  [['[ ]'], 'end', EMPTY_BOX],
  [['[x]'], 'end', CHECKED_BOX],
  [['[X]'], 'end', CHECKED_BOX],
];

/**
 * Whether `x` is what a task's pattern wants: a `Space` or a `Str`.
 *
 * @see Text.Pandoc.Shared.taskListItemFromAscii
 * @param {Node | undefined} x
 * @param {string | null} want The `Str`'s text; null for a `Space`.
 * @returns {boolean}
 */
const matches = (x, want) =>
  want === SPACE ? x?.t === 'Space' : x?.t === 'Str' && x.c === want;

/**
 * The box `xs` opens with and how many of them it replaces, or null.
 *
 * @see Text.Pandoc.Shared.taskListItemFromAscii
 * @param {Node[]} xs
 * @returns {[string, number] | null}
 */
function taskBox(xs) {
  for (const [nodes, then, box] of TASKS) {
    if (!nodes.every((want, n) => matches(xs[n], want))) continue;
    const next = xs[nodes.length];
    if (then === 'space' ? next?.t === 'Space' : next === undefined) {
      return [box, nodes.length];
    }
  }
  return null;
}

/**
 * A task list item's first block with `[ ]` or `[x]` at its start as a
 * ballot box, `task_lists` on.
 *
 * @see Text.Pandoc.Shared.taskListItemFromAscii
 * @param {boolean} on Whether `task_lists` is.
 * @param {Node[]} blocks
 * @returns {Node[]}
 */
export function taskListItemFromAscii(on, blocks) {
  const [first, ...rest] = blocks;
  if (!on || (first?.t !== 'Plain' && first?.t !== 'Para')) return blocks;
  const box = taskBox(first.c);
  if (box === null) return blocks;
  const [mark, taken] = box;
  const boxNode = new Node(
    'Str',
    mark,
    first.c[0].start,
    first.c[taken - 1].end,
  );
  const inlines = [boxNode, ...first.c.slice(taken)];
  const boxed = [new Node(first.t, inlines, first.start, first.end), ...rest];
  return keepContents(blocks, boxed);
}
