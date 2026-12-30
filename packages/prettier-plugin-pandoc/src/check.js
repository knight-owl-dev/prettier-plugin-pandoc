// The self-check: the output read again must read as the source does, soft
// breaks as spaces — where a line wraps is the one thing formatting may
// change. Where it reads differently, those blocks print as written; if it
// still does, the source is the output.

// @ts-nocheck

import {
  PandocParseError,
  readMarkdown,
  withoutSpans,
} from '@knight-owl-llc/pandoc-parser';
import { languageOf, parserFor } from './code.js';

/** @typedef {import('./wrap.js').Node} Node */
/** @typedef {import('./wrap.js').Options} Options */
/** @typedef {{meta: Record<string, unknown>, blocks: Node[]}} Read */

const SPACE = { t: 'Space' };

/**
 * What gives a block's or metadata's read as text to compare, spans left out: a
 * formatted sample by its attributes alone, prettier's to lay out, as the
 * oracle compares it.
 *
 * @param {Options} options
 * @returns {(node: unknown) => string}
 */
const readerOf = (options) => {
  const formats = (options.pandocSamples?.size ?? 0) > 0;
  return (node) =>
    JSON.stringify(withoutSpans(node), (_, v) => {
      if (v?.t === 'SoftBreak') return SPACE;
      if (
        formats &&
        v?.t === 'CodeBlock' &&
        parserFor(languageOf(v), options)
      ) {
        return { t: 'CodeBlock', c: [v.c[0]] };
      }
      return v;
    });
};

/**
 * The source's blocks that read differently, by index: those between the reads'
 * common start and end, or the one before and after where none is. Null where
 * the reads are the same.
 *
 * @param {Read} source
 * @param {Read | null} output Null where it fails to read.
 * @param {(node: unknown) => string} readAs `readerOf`'s.
 * @returns {number[] | null}
 */
function differing(source, output, readAs) {
  const all = source.blocks.map((_, k) => k);
  if (output === null) return all;
  const a = source.blocks.map(readAs);
  const b = output.blocks.map(readAs);
  const n = a.length;
  if (readAs(source.meta) !== readAs(output.meta)) return all;
  let i = 0;
  while (i < n && i < b.length && a[i] === b[i]) i++;
  if (i === n && i === b.length) return null;
  let j = 0;
  while (j < n - i && j < b.length - i && a[n - 1 - j] === b[b.length - 1 - j])
    j++;
  // None of the source's differs where the output has one more: the gaps
  // around it made it.
  const [from, to] = i < n - j ? [i, n - j] : [i - 1, i + 1];
  return all.slice(Math.max(0, from), Math.min(n, to));
}

// Rounds of holding what reads differently before the source is the output.
const ROUNDS = 5;

/** Held: every definition between blocks prints as written. */
export const DEFINITIONS = 'definitions';

/**
 * What `render` prints holding the blocks that read differently, or the
 * source where that still does. Each round holds what the last left
 * differing, and its neighbors where that was held already: holding no
 * more than needs it, a second format holds the same.
 *
 * @param {Read} root The source's.
 * @param {Options} options
 * @param {(held: Set<number | typeof DEFINITIONS>) => string} render
 * @returns {string}
 */
export function heldBlocks(root, options, render) {
  const readAs = readerOf(options);
  // Text that fails to read — YAML that is none — reads differently.
  const read = (text) => {
    try {
      return readMarkdown(text, { tabStop: options.pandocTabStop });
    } catch (e) {
      if (e instanceof PandocParseError) return null;
      throw e;
    }
  };
  const held = new Set();
  for (let round = 0; round < ROUNDS; round++) {
    const out = render(held);
    const diff = differing(root, read(out), readAs);
    if (diff === null) return out;
    const size = held.size;
    for (const k of diff) held.add(k);
    // Holding the blocks that differ settled nothing: the definitions
    // between them next, which a note's contents read from, then the
    // neighbors.
    if (held.size === size && !held.has(DEFINITIONS)) held.add(DEFINITIONS);
    else if (held.size === size) {
      for (const k of diff) held.add(k - 1).add(k + 1);
    }
  }
  return options.originalText;
}
