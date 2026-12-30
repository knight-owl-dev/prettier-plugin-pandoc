// Definitions, notes' and references': no block of the AST, so text between
// blocks to the printer, spliced in printed wherever they stand, at the top
// level or in a container's contents.

// @ts-nocheck

import { definitionsOf, printDefinition } from './notes.js';
import { printReference } from './references.js';

/** @typedef {import('./wrap.js').View} View */
/** @typedef {import('./wrap.js').Context} Context */
/** @typedef {import('./wrap.js').Node} Node */
/** @typedef {import('./wrap.js').Options} Options */

/**
 * A definition: where it is in the source, and its printer, null where it
 * prints as written.
 *
 * @typedef {object} Definition
 * @property {number} start
 * @property {number} end
 * @property {(view: View, context: Context, options: Options) => string | null} print
 */

/**
 * The notes' and references' definitions in `root`, in source order.
 *
 * @param {{blocks: Node[], definitions?: import('./references.js').Definition[]}} root
 * @param {string} text The source, which notes print from; a reference
 *   prints from its container's view.
 * @returns {Definition[]}
 */
export function definitionsIn(root, text) {
  const notes = definitionsOf(root.blocks, text).map((note) => ({
    start: note.start,
    end: note.end,
    print: (_view, context, options) => printDefinition(note, context, options),
  }));
  const references = (root.definitions ?? []).map((reference) => ({
    start: reference.start,
    end: reference.end,
    print: (view) => printReference(reference, view),
  }));
  return [...notes, ...references].sort((a, b) => a.start - b.start);
}

/**
 * `view`'s text from `from` to `to`, each definition inside it printed:
 * `options.pandocDefinitions`, none while the self-check holds a block.
 *
 * @param {View} view
 * @param {number} from
 * @param {number} to
 * @param {Context} context
 * @param {Options} options
 * @returns {string}
 */
export function withDefinitions(view, from, to, context, options) {
  const { text } = view;
  let out = '';
  let at = from;
  for (const definition of options.pandocDefinitions ?? []) {
    if (!view.contains(definition.start)) continue;
    const start = view.start(definition.start);
    const end = view.end(definition.end);
    if (start < at || end > to || start >= end) continue;
    const printed = definition.print(view, context, options);
    if (printed === null) continue;
    out += text.slice(at, start) + printed;
    at = end;
  }
  return out + text.slice(at, to);
}
