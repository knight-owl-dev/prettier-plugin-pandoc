// What Pandoc reads other than as written, and logs nothing of: a block
// a paragraph swallows, and a div's closing fence that pairs with another
// opener than its length shows. Found in the parser's read, so Pandoc's
// rules decide, not a pattern.

// @ts-nocheck

import { readMarkdown } from '@knight-owl-llc/pandoc-parser';

/** @typedef {import('@knight-owl-llc/pandoc-parser').Content} Content */
/** @typedef {import('@knight-owl-llc/pandoc-parser').Node} Node */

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
 * A paragraph's line that might open a block: its text and span, and for a
 * fence the text through its closer, else null.
 *
 * @typedef {{line: string, start: number, end: number, rest: string | null}} Candidate
 */

/**
 * A fenced div's opening fence: its colons, where it is, and the lengths of the
 * openers in its outermost fenced div.
 *
 * @typedef {{colons: number, start: number, end: number, nest: Set<number>}} Fence
 */

/**
 * What a walk of the read collects: the misreads found, and the lines to read
 * alone; and where the divs never closed start.
 *
 * @typedef {{out: Misread[], unclosed: Set<number>, candidates: Candidate[]}} Found
 */

/**
 * The blocks a paragraph swallows: the name the problem gives each, and the
 * marker of the line `s` opening it, escaped. A fence's every character takes a
 * backslash, as two tildes make a subscript; an ordered list's period or
 * parenthesis takes it, as one before a digit or letter stays a backslash.
 *
 * @type {Record<string, (s: string) => [string, string] | undefined>}
 */
const SWALLOWED = {
  Div: (s) =>
    s.startsWith(':')
      ? ['div fence', s.replace(/^(:+).*/s, '\\$1')]
      : ['div', '\\<'],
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

// Inlines a line may start inside of without being one.
const FLAT = new Set(['Str', 'Space', 'SoftBreak', 'LineBreak']);

/**
 * The misreads in the read `doc` of `text`.
 *
 * @param {{blocks: Node[], log: {type: string, start: number}[]}} doc
 * @param {string} text
 * @param {{tabStop?: number, extensions?: string[]}} options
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
  visit(doc.blocks, top, [], { out, unclosed, candidates });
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
 * @param {{tabStop?: number, extensions?: string[]}} options
 * @returns {Misread[]}
 */
function readAlone(candidates, options) {
  const out = [];
  const batch = [];
  let joined = '';
  for (const c of candidates) {
    if (c.rest !== null) {
      const [first] = readMarkdown(c.rest, options).blocks;
      if (first?.start === 0) report(out, c, first);
      continue;
    }
    batch.push({ ...c, at: joined.length });
    joined += c.line + APART;
  }
  if (batch.length === 0) return out;
  const firsts = new Map();
  outermost(readMarkdown(joined, options).blocks, firsts);
  for (const c of batch) {
    const block = firsts.get(c.at + c.line.search(/\S/));
    if (block !== undefined) report(out, c, block);
  }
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
 * Add a candidate the block `block` starts at, where it is one a paragraph
 * swallows.
 *
 * @param {Misread[]} out Where it goes.
 * @param {Candidate} c
 * @param {Node} block
 */
function report(out, c, block) {
  const marker = SWALLOWED[block.t]?.(c.line.trimStart());
  if (marker === undefined) return;
  const [name, escaped] = marker;
  const { start, end } = c;
  out.push({ type: 'BlockInParagraph', start, end, block: name, escaped });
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
    if (block?.t === 'Para' || block?.t === 'Plain') swallowed(block, view, at);
    if (block?.t === 'Div') {
      const fence = fenceOf(block, view, open);
      if (fence !== null) closerOf(block, fence, view, at);
      const inside = fence === null ? open : [...open, fence];
      children(block.c, view, inside, at);
    } else if (block?.t === 'Figure') {
      // A lone image's figure: its caption is the alt text, read inside
      // the image, where its body reads it.
      children(block.c[2], view, open, at);
    } else if (block?.t !== undefined) {
      children(block.c, view, open, at);
    }
  }
}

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
 * Collect each line of a paragraph after its first that might open a block, for
 * `readAlone` to read as a blank line before it would have it read.
 *
 * @param {Node} para
 * @param {View} view
 * @param {Found} at
 */
function swallowed(para, view, { candidates }) {
  const from = view.inner(para.start);
  const to = view.inner(para.end);
  const spans = inlineSpans(para.c);
  for (
    let nl = view.text.indexOf('\n', from);
    nl !== -1 && nl + 1 < to;
    nl = view.text.indexOf('\n', nl + 1)
  ) {
    const lineStart = nl + 1;
    const start = view.outer(lineStart);
    if (spans.some(([s, e]) => s < start && start < e)) continue;
    const lineEnd = view.text.indexOf('\n', lineStart);
    const line = view.text.slice(lineStart, lineEnd === -1 ? to : lineEnd);
    if (!OPENS.test(line)) continue;
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    const rest =
      fence === undefined ? null : fenced(view.text, lineStart, fence);
    // An unclosed fence is paragraph text after a blank line too.
    if (rest === '') continue;
    candidates.push({
      line,
      start,
      end: view.outer(lineStart + line.length),
      rest,
    });
  }
}

/**
 * The text from a fence at `from` through the line closing it, a fence of its
 * character at least as long; empty where none closes it.
 *
 * @param {string} text
 * @param {number} from
 * @param {string} fence
 * @returns {string}
 */
function fenced(text, from, fence) {
  const closer = new RegExp(
    `\\n[ \\t]*${fence[0]}{${fence.length},}[ \\t]*(?:\\n|$)`,
    'g',
  );
  closer.lastIndex = text.indexOf('\n', from);
  if (closer.lastIndex === -1) return '';
  const m = closer.exec(text);
  return m === null ? '' : text.slice(from, m.index + m[0].length);
}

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
