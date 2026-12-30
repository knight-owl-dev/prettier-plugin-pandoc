// Note definitions: no block of the AST, so text between blocks to the
// printer, but each note referring to one holds its contents, which locate
// it and print it.

// @ts-nocheck

import { contentsView, lineStart, prefixed, printIn } from './blocks.js';

/** @typedef {import('./wrap.js').Context} Context */
/** @typedef {import('./wrap.js').Node} Node */
/** @typedef {import('./wrap.js').Options} Options */

/**
 * A note's definition.
 *
 * @typedef {object} Definition
 * @property {number} start Where its marker starts in the source.
 * @property {number} end Where its contents end.
 * @property {string} marker `[^label]:`, as written.
 * @property {import('./blocks.js').Contained & {contents: import('./blocks.js').Contents}} blocks
 */

const MARKER = /^\[\^[^\]\s]+\]:$/;

/**
 * Each Note under `value` whose blocks carry their contents: a definition's,
 * where an inline note's carry none.
 *
 * @param {import('./wrap.js').Content} value
 * @param {Node[]} [out] Where they go.
 * @returns {Node[]} `out`.
 */
function notesIn(value, out = []) {
  if (Array.isArray(value)) {
    for (const v of value) notesIn(v, out);
  } else if (value !== null && typeof value === 'object') {
    if (value.t === 'Note' && value.c.contents !== undefined) out.push(value);
    for (const v of Object.values(value)) notesIn(v, out);
  }
  return out;
}

/**
 * The definitions of the notes `blocks` refer to, in source order, each
 * once. One whose contents start on a line of their own is left out: it
 * prints as written.
 *
 * @param {Node[]} blocks
 * @param {string} text The source.
 * @returns {Definition[]}
 */
export function definitionsOf(blocks, text) {
  const found = new Map();
  for (const note of notesIn(blocks)) {
    const { contents } = note.c;
    const first = contents.pieces[0];
    if (first === undefined || note.c.length === 0) continue;
    // The marker, back from its contents on their line: past a container's
    // prefix there.
    const start = text.lastIndexOf('[^', first.from);
    const marker = text.slice(start, first.from);
    if (start < lineStart(text, first.from) || !MARKER.test(marker)) continue;
    if (/^[ \t]*\n/.test(contents.text)) continue;
    // Where its contents end, past text no block of it spans, or where its
    // last block does, past spaces its contents end in.
    const end = Math.max(
      contents.toOuterEnd(contents.text.trimEnd().length),
      ...note.c.map((b) => b.end),
    );
    found.set(start, { start, end, marker, blocks: note.c });
  }
  return [...found.values()].sort((a, b) => a.start - b.start);
}

/**
 * A definition printed: its marker as written, its first paragraph on that
 * line, every other line indented one tab stop, as far as Pandoc strips.
 * Null where it prints as written, as where it starts with another block.
 *
 * @param {Definition} definition
 * @param {Context} context
 * @param {Options} options
 * @returns {string | null}
 */
export function printDefinition(definition, context, options) {
  const { blocks, marker } = definition;
  // Only a paragraph goes on the marker's line.
  if (blocks[0].t !== 'Para' && blocks[0].t !== 'Plain') return null;
  const inner = contentsView(blocks.contents);
  const indent = options.pandocTabStop;
  // The first line's text follows the marker and a space.
  const within = {
    ...context,
    width: context.width - indent,
    column: Math.max(0, marker.length + 1 - indent),
  };
  const body = printIn(blocks, inner, 0, inner.text.length, within, options);
  if (body === null) return null;
  const rest = ' '.repeat(indent);
  const [head, ...tail] = body.split('\n');
  const first = /^\s/.test(head) ? head : ` ${head}`;
  const opening = marker + first;
  if (tail.length === 0) return opening;
  return `${opening}\n${prefixed(tail.join('\n'), rest, rest)}`;
}
