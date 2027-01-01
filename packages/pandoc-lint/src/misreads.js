// What Pandoc reads other than as written, and logs nothing of: a block
// a paragraph swallows, a div's opening line read as text or as another class, a
// quote read in an attribute's value, and a div's closing fence that pairs with
// another opener than its length shows. Found in the parser's read, so Pandoc's rules decide, not a pattern.

import { fencedCodeEnd, readMarkdown } from '@knight-owl-llc/pandoc-parser';
import {
  openerLength,
  openingOf,
  readAsClass,
  readAsText,
  unclosedQuotes,
} from './openers.js';

/** @typedef {import('@knight-owl-llc/pandoc-parser').Content} Content */
/** @typedef {import('@knight-owl-llc/pandoc-parser').Node} Node */
/** @typedef {import('./openers.js').ReadOptions} ReadOptions */

/**
 * A misread, as the log's messages are: its type, span and fields.
 *
 * @typedef {import('./rules.js').Message} Misread
 */

/**
 * The text a block list was read from, and offsets mapped in from the source
 * and back out.
 *
 * @typedef {{text: string, inner: (offset: number) => number, outer: (offset: number) => number}} View
 */

/**
 * A line of a paragraph: its text; the text after it, through the paragraph's
 * last line; where it starts in the view's text; and whether it is the first.
 *
 * @typedef {{line: string, after: string, from: number, first: boolean}} Line
 */

/**
 * A paragraph's line that might open a block: its text and span.
 *
 * @typedef {{line: string, start: number, end: number}} Candidate
 */

/**
 * A fenced div's opening fence: its colons, where it is, and the lengths of the
 * openers in its outermost fenced div.
 *
 * @typedef {{colons: number, start: number, end: number, nest: Set<number>}} Fence
 */

/**
 * What a walk of the read collects: the misreads found, and the lines to read
 * alone; where the divs never closed start; the text, and how it was read; the
 * lines of the last block reported that open nothing of their own, as a swallowed
 * fence's code; and whether the walk is in a table's caption.
 *
 * @typedef {{out: Misread[], unclosed: Set<number>, candidates: Candidate[], options: ReadOptions, text: string, own: {start: number, end: number}, caption?: boolean}} Found
 */

/**
 * What the problem calls a div's fence, and the marker of the line `s` opening
 * with one, escaped.
 *
 * @param {string} s
 * @returns {[string, string]}
 */
const fenceMarker = (s) => ['div fence', s.replace(/^(:+).*/s, '\\$1')];

/**
 * The blocks a paragraph swallows: the name the problem gives each, and the
 * marker of the line `s` opening it, escaped. A fence's every character takes a
 * backslash, as two tildes make a subscript; an ordered list's period or
 * parenthesis takes it, as one before a digit or letter stays a backslash.
 *
 * @type {Record<string, (s: string) => [string, string] | undefined>}
 */
const SWALLOWED = {
  Div: (s) => (s.startsWith(':') ? fenceMarker(s) : ['div', '\\<']),
  CodeBlock: (s) => {
    const fence = /^(`{3,}|~{3,})/.exec(s)?.[0];
    if (fence === undefined) return undefined;
    return ['code fence', fence.replace(/./g, '\\$&')];
  },
  Header: (s) => ['heading', s.replace(/^(#*).*/s, '\\$1')],
  BlockQuote: () => ['block quote', '\\>'],
  BulletList: (s) => ['list', `\\${s[0]}`],
  OrderedList: (s) => ['list', s.split(/[ \t]/)[0].replace(/[.)]/, '\\$&')],
};

// What a line any of those blocks opens starts with: its marker or fence,
// a list's number or letter. A line that starts otherwise is not read.
const OPENS = /^\s*(?:[:~#>*+\-(<@]|\d|[A-Za-z]{1,4}[.)])/;

// A note's label, and the space after it.
const LABEL = /\[\^[^\]\s]+\]:[ \t]*$/;

// Inlines a line may start inside of without being one.
const FLAT = new Set(['Str', 'Space', 'SoftBreak', 'LineBreak']);

/**
 * The misreads in the read `doc` of `text`.
 *
 * @param {{blocks: Node[], log: {type: string, start: number}[]}} doc
 * @param {string} text
 * @param {ReadOptions} options
 * @returns {Misread[]}
 */
export function misreads(doc, text, options) {
  const out = [];
  const unclosed = new Set(
    doc.log.filter((m) => m.type === 'UnclosedDiv').map((m) => m.start),
  );
  const top = {
    text,
    inner: (offset) => offset,
    outer: (offset) => offset,
  };
  const candidates = [];
  const own = { start: 0, end: 0 };
  const found = { out, unclosed, candidates, options, text, own };
  visit(doc.blocks, top, [], found);
  out.push(...readAlone(candidates, options));
  return out;
}

// What Pandoc reads alone between paragraphs, after a blank line: Div
// openers closed and HTML divs ended after each, so one candidate's block
// holds no other's. All lines are read at once but fences, whose code
// ends at their closer, read with the text after them.
const APART = '\n\n:::\n\n</div>\n\n';

/**
 * The candidates that open a block a paragraph swallows, each read as after a
 * blank line.
 *
 * @param {Candidate[]} candidates
 * @param {ReadOptions} options
 * @returns {Misread[]}
 */
function readAlone(candidates, options) {
  const out = [];
  const starts = [];
  let joined = '';
  for (const { line } of candidates) {
    starts.push(joined.length + line.search(/\S/));
    joined += line + APART;
  }
  if (joined === '') return out;
  const firsts = new Map();
  outermost(readMarkdown(joined, options).blocks, firsts);
  candidates.forEach((c, i) => {
    const block = firsts.get(starts[i]);
    if (block !== undefined) report(out, c, block.t);
  });
  return out;
}

/**
 * Add each block in `value` by where it starts, the outermost first.
 *
 * @param {unknown} value
 * @param {Map<number, Node>} firsts Where they go.
 */
function outermost(value, firsts) {
  if (!Array.isArray(value)) return;
  for (const v of value) {
    if (v?.t !== undefined && !firsts.has(v.start)) firsts.set(v.start, v);
    if (v?.t !== undefined) outermost(v.c, firsts);
    else outermost(v, firsts);
  }
}

/**
 * Add a candidate that opens a block of type `type`, where it is one a paragraph
 * swallows.
 *
 * @param {Misread[]} out Where it goes.
 * @param {Candidate} c
 * @param {string} type
 */
function report(out, c, type) {
  const marker = SWALLOWED[type]?.(c.line.trimStart());
  if (marker === undefined) return;
  const [block, escaped] = marker;
  const { start, end } = c;
  out.push({ type: 'BlockInParagraph', start, end, block, escaped });
}

/**
 * Collect from a block list read in `view`, the fenced divs open around it in
 * `open`.
 *
 * @param {Node[]} blocks
 * @param {View} view
 * @param {Fence[]} open The outermost first.
 * @param {Found} at
 */
function visit(blocks, view, open, at) {
  for (const block of blocks) {
    if (block?.t === undefined) continue;
    inLines(block, view, at);
    const fence = block.t === 'Div' ? fenceOf(block, view, open) : null;
    if (fence !== null && !isOwned(block.start, at)) {
      openerAsClass(block, fence, view, at);
      quotesInValues(block, fence, view, at);
      closerOf(block, fence, view, at);
    }
    descend(block, view, fence === null ? open : [...open, fence], at);
  }
}

/**
 * Collect the misreads in the lines of a paragraph or heading.
 *
 * @param {Node} block
 * @param {View} view
 * @param {Found} at
 */
function inLines(block, view, at) {
  if (block.t === 'Para' || block.t === 'Plain') {
    for (const line of linesOf(block, view)) {
      if (isOwned(view.outer(line.from), at)) continue;
      const reported = openerAsText(block, line, view, at);
      if (!line.first && !reported) swallowed(line, view, at);
    }
  } else if (block.t === 'Header') {
    // A line under an opener's makes a heading of it.
    const [line] = linesOf(block, view);
    if (line === undefined || isOwned(view.outer(line.from), at)) return;
    openerAsText(block, line, view, at);
  }
}

/**
 * Whether `offset` is in the lines of a reported block that open nothing.
 *
 * @param {number} offset
 * @param {Found} at
 * @returns {boolean}
 */
const isOwned = (offset, { own }) => own.start <= offset && offset < own.end;

/**
 * Visit what a block holds.
 *
 * @param {Node} block
 * @param {View} view
 * @param {Fence[]} open
 * @param {Found} at
 */
function descend(block, view, open, at) {
  if (block.t === 'Note' && isInline(block, view)) {
    // Its lines open no block, and no blank line fits there; a footnote in it
    // has lines of its own.
    for (const para of block.c) children(para.c, view, open, at);
  } else if (block.t === 'Note') {
    children(block.c, view, open, { ...at, caption: false });
  } else if (block.t === 'Figure') {
    // A lone image's figure: its caption is the alt text, read inside
    // the image, where its body reads it.
    children(block.c[2], view, open, at);
  } else if (block.t === 'Table') {
    // Only its caption is walked, which holds no div.
    children(block.c, view, open, { ...at, caption: true });
  } else {
    children(block.c, view, open, at);
  }
}

/**
 * Whether a note is written in the text, `^[note]`.
 *
 * @param {Node} note
 * @param {View} view
 * @returns {boolean}
 */
const isInline = (note, view) => view.text[view.inner(note.start)] === '^';

/**
 * Visit each block list among `value`'s, in its contents' view where it has
 * them.
 *
 * @param {unknown} value A block's content, or a part of it.
 * @param {View} view
 * @param {Fence[]} open
 * @param {Found} at
 */
function children(value, view, open, at) {
  if (!Array.isArray(value)) return;
  if (value.some((v) => v?.t !== undefined)) {
    const { contents } = /** @type {Content} */ (value);
    const inner =
      contents === undefined
        ? view
        : {
            text: contents.text,
            inner: (offset) => contents.toInnerStart(offset),
            outer: (offset) => contents.toOuterStart(offset),
          };
    visit(value, inner, open, at);
    return;
  }
  for (const v of value) children(v, view, open, at);
}

/**
 * The lines of a paragraph, each whole though the paragraph may end within it,
 * but those that start inside an inline.
 *
 * @param {Node} para
 * @param {View} view
 * @returns {Line[]}
 */
function linesOf(para, view) {
  const start = view.inner(para.start);
  const to = view.inner(para.end);
  const spans = inlineSpans(para.c);
  const nl = view.text.indexOf('\n', to - 1);
  const last = nl === -1 ? view.text.length : nl;
  const lines = [];
  for (let from = start; from < to; ) {
    const nl = view.text.indexOf('\n', from);
    const lineEnd = nl === -1 ? to : nl;
    const at = view.outer(from);
    if (from === start || !spans.some(([s, e]) => s < at && at < e)) {
      const line = view.text.slice(from, lineEnd);
      const after = view.text.slice(lineEnd, last);
      lines.push({ line, after, from, first: from === start });
    }
    from = lineEnd + 1;
  }
  return lines;
}

/**
 * Collect a line that might open a block, for `readAlone` to read as a blank
 * line before it would have it read; or report one that opens a block over
 * lines, read by itself, as those would run on into the other candidates.
 *
 * @param {Line} at A line past its paragraph's first.
 * @param {View} view
 * @param {Found} found
 */
function swallowed(at, view, { out, candidates, options, own }) {
  const { line, from } = at;
  if (!OPENS.test(line)) return;
  const [start, end] = [view.outer(from), view.outer(from + line.length)];
  const candidate = { line, start, end };
  const block = overLines(at, view, options);
  if (block === null) candidates.push(candidate);
  if (block === null || block.length === null) return;
  report(out, candidate, block.type);
  Object.assign(own, { start, end: view.outer(from + block.length) });
}

/**
 * The block a line opens over the lines after it, a blank line before it: fenced
 * code, or a div whose braces run over lines, and how much is its own, a div's
 * contents aside. Its length is null where none opens after all, as at a fence
 * never closed; null for a line to read alone.
 *
 * @param {Line} at
 * @param {View} view
 * @param {ReadOptions} options
 * @returns {{type: string, length: number | null} | null}
 */
function overLines({ line, after, from }, view, options) {
  if (isCodeFence(line)) {
    const length = fencedCodeEnd(view.text.slice(from), options);
    return { type: 'CodeBlock', length };
  }
  if (!isDivFence(line)) return null;
  const opening = openingOf(line, after, options);
  if (opening === line) return null;
  return { type: 'Div', length: openerLength(line, opening, options) };
}

/**
 * Whether a line starts as a code fence does.
 *
 * @param {string} line
 * @returns {boolean}
 */
const isCodeFence = (line) => /^\s*(?:~{3}|`{3})/.test(line);

/**
 * Whether a line starts as a div's fence does.
 *
 * @param {string} line
 * @returns {boolean}
 */
const isDivFence = (line) => /^\s*:{3}/.test(line);

/**
 * What is before `offset` on its line.
 *
 * @param {string} text
 * @param {number} offset
 * @returns {string}
 */
const lineBefore = (text, offset) =>
  text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset);

/**
 * Collect a line meant to open a div that opens none, even after a blank line.
 *
 * @param {Node} para
 * @param {Line} at
 * @param {View} view
 * @param {Found} found
 * @returns {boolean} Whether it did.
 */
function openerAsText(para, at, view, found) {
  if (!mayOpenDiv(para, at, view, found)) return false;
  const { line, from, first } = at;
  const after = view.text.slice(from + line.length, view.inner(para.end));
  const opening = indentOf(view.text, from) + line;
  const below = view.text.slice(from + line.length);
  const repair = readAsText(opening, after, below, found.options);
  if (repair === null) return false;
  const [start, end] = spanOf(line, from, view);
  const [, escaped] = fenceMarker(line.trimStart());
  const type = 'DivOpenerAsText';
  found.out.push({ type, start, end, escaped, first, repair });
  return true;
}

/**
 * Whether a div could open on a line: not in a table's caption, on the line of
 * a note's label, or on one that goes on past the paragraph, as to an HTML tag.
 *
 * @param {Node} para
 * @param {Line} at
 * @param {View} view
 * @param {Found} found
 * @returns {boolean}
 */
function mayOpenDiv(para, { line, from }, view, { text, caption }) {
  const [start] = spanOf(line, from, view);
  const past = line.slice(view.inner(para.end) - from);
  return !caption && !LABEL.test(lineBefore(text, start)) && past.trim() === '';
}

/**
 * The indent before `offset`; empty where other text is before it.
 *
 * @param {string} text
 * @param {number} offset
 * @returns {string}
 */
function indentOf(text, offset) {
  const before = lineBefore(text, offset);
  return before.trim() === '' ? before : '';
}

/**
 * Collect a div whose bare class was meant as attributes.
 *
 * @param {Node} div
 * @param {Fence} fence
 * @param {View} view
 * @param {Found} found
 */
function openerAsClass(div, fence, view, { out, options }) {
  const { line, after, at } = openerOf(div, fence, view);
  const misread = readAsClass(line, after, div.c[0], options);
  if (misread !== null)
    out.push({ type: 'DivOpenerAsClass', ...at, ...misread });
}

/**
 * Collect the values of a div's attributes that have a quote never closed.
 *
 * @param {Node} div
 * @param {Fence} fence
 * @param {View} view
 * @param {Found} found
 */
function quotesInValues(div, fence, view, { out, options }) {
  const { line, after, at } = openerOf(div, fence, view);
  const opening = openingOf(line, after, options);
  for (const pair of unclosedQuotes(opening, div.c[0])) {
    out.push({ type: 'DivAttributeQuote', ...at, ...pair });
  }
}

/**
 * A div's opening line, the text after it in the div, short of a blank line as no
 * braces run past one, and what a misread of it has: its span, and its fence
 * written as text.
 *
 * @param {Node} div
 * @param {Fence} fence
 * @param {View} view
 * @returns {{line: string, after: string, at: {start: number, end: number, escaped: string}}}
 */
function openerOf(div, fence, view) {
  const from = view.inner(div.start);
  const line = view.text.slice(from, view.inner(fence.end));
  const inside = view.text.slice(view.inner(fence.end), view.inner(div.end));
  const [after] = inside.split(/\n\s*\n/, 1);
  const [start, end] = spanOf(line, from, view);
  const [, escaped] = fenceMarker(line);
  return { line, after, at: { start, end, escaped } };
}

/**
 * Where a line's text is in the source, the space around it aside.
 *
 * @param {string} line
 * @param {number} from Where the line starts, in the view's text.
 * @param {View} view
 * @returns {[number, number]}
 */
const spanOf = (line, from, view) => [
  view.outer(from + line.search(/\S/)),
  view.outer(from + line.trimEnd().length),
];

/**
 * The spans of inlines a line may not start inside of.
 *
 * @param {Node[]} inlines
 * @param {[number, number][]} [out] Where they go.
 * @returns {[number, number][]} `out`.
 */
function inlineSpans(inlines, out = []) {
  for (const node of inlines) {
    if (node?.t === undefined) continue;
    if (!FLAT.has(node.t)) out.push([node.start, node.end]);
    if (Array.isArray(node.c)) inlineSpans(node.c.flat(2), out);
  }
  return out;
}

/**
 * A div's opening fence; null for a div of HTML.
 *
 * @param {Node} div
 * @param {View} view
 * @param {Fence[]} open The fenced divs around it, the outermost first.
 * @returns {Fence | null}
 */
function fenceOf(div, view, open) {
  const colons = colonsAt(view, view.inner(div.start));
  if (colons === null) return null;
  const from = view.inner(div.start);
  const lineEnd = view.text.indexOf('\n', from);
  const end = view.outer(lineEnd === -1 ? view.text.length : lineEnd);
  const nest = open[0]?.nest ?? openers(div, view, new Set());
  return { colons, start: div.start, end, nest };
}

/**
 * The colons opening the line at `from`, null where it opens with none.
 *
 * @param {View} view
 * @param {number} from In the view's text.
 * @returns {number | null}
 */
function colonsAt(view, from) {
  return /^:{3,}/.exec(view.text.slice(from, from + 64))?.[0].length ?? null;
}

/**
 * Add the lengths of the openers of `div` and the fenced divs in it.
 *
 * @param {Node} div
 * @param {View} view
 * @param {Set<number>} lengths Where they go.
 * @returns {Set<number>} `lengths`.
 */
function openers(div, view, lengths) {
  const colons = colonsAt(view, view.inner(div.start));
  if (colons !== null) lengths.add(colons);
  for (const block of div.c[1]) {
    if (block?.t === 'Div') openers(block, view, lengths);
  }
  return lengths;
}

/**
 * Collect a closing fence whose length is not its opener's, in a nest whose
 * openers differ in length: the pairing the lengths show is not Pandoc's.
 *
 * @param {Node} div
 * @param {Fence} fence
 * @param {View} view
 * @param {Found} at
 */
function closerOf(div, fence, view, { out, unclosed }) {
  if (unclosed.has(div.start) || fence.nest.size < 2) return;
  const to = view.inner(div.end);
  const lineStart = view.text.lastIndexOf('\n', to - 1) + 1;
  const line = view.text.slice(lineStart, to);
  const closer = /^\s*(:{3,})\s*$/.exec(line);
  if (closer === null || lineStart <= view.inner(div.start)) return;
  const colons = closer[1].length;
  if (colons === fence.colons) return;
  out.push({
    type: 'DivFenceLength',
    start: view.outer(lineStart),
    end: div.end,
    colons,
    opener: { colons: fence.colons, start: fence.start, end: fence.end },
  });
}
