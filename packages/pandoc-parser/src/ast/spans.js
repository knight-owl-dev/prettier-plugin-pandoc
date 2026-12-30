// Spans moved from one text's offsets to another's.

import { Node, Row } from './nodes.js';

/** @typedef {import('../source-text.js').SourceText} SourceText */

/**
 * What a list may carry besides its items: the text it was read from, and the
 * columns its continuation lines were stripped of.
 *
 * @typedef {{contents?: SourceText, indent?: number}} ReadFrom
 */

/**
 * Give a list read again from extracted text that text, as it was read,
 * and for a list item's or definition's the columns its continuation lines
 * were stripped of: properties JSON leaves out. A frozen list goes without.
 *
 * @see none: Pandoc keeps no text a list was read from
 * @template {unknown[]} T
 * @param {T} list
 * @param {SourceText} contents
 * @param {number} [indent]
 * @returns {T} `list` itself.
 */
export function withContents(list, contents, indent) {
  if (Object.isFrozen(list)) return list;
  Object.defineProperty(list, 'contents', { value: contents });
  if (indent !== undefined) {
    Object.defineProperty(list, 'indent', { value: indent });
  }
  return list;
}

/**
 * Give a list item's blocks the columns its continuation lines were
 * stripped of. A frozen list goes without.
 *
 * @see none: Pandoc keeps no text a list was read from
 * @template {unknown[]} T
 * @param {T} list
 * @param {number} indent
 * @returns {T} `list` itself.
 */
export function withIndent(list, indent) {
  if (Object.isFrozen(list)) return list;
  Object.defineProperty(list, 'indent', { value: indent });
  return list;
}

/**
 * `to`, a list rebuilt from `from`, given the text `from` was read from.
 *
 * @see none: Pandoc keeps no text a list was read from
 * @template {unknown[]} T
 * @param {unknown[] & ReadFrom} from
 * @param {T} to
 * @returns {T}
 */
export const keepContents = (from, to) =>
  from.contents === undefined
    ? to
    : withContents(to, from.contents, from.indent);

/**
 * `value` rebuilt with each node's and row's span mapped, built values never
 * mutated: a start through `toStart`, an end through `toEnd`; an empty span
 * through `toStart` alone, so it stays empty. Frozen values hold no nodes.
 * A list's `contents` maps on through `outer`, where there is one.
 *
 * @see none: spans are the port's own
 * @template T
 * @param {T} value
 * @param {(offset: number) => number} toStart
 * @param {(offset: number) => number} toEnd
 * @param {SourceText} [outer]
 * @returns {T}
 */
export function mapSpans(value, toStart, toEnd, outer) {
  if (value instanceof Node) {
    const c = mapSpans(value.c, toStart, toEnd, outer);
    const [start, end] = mapSpan(value, toStart, toEnd);
    return /** @type {T} */ (new Node(value.t, c, start, end));
  }
  if (value instanceof Row) {
    const cells = mapSpans(value.cells, toStart, toEnd, outer);
    const [start, end] = mapSpan(value, toStart, toEnd);
    return /** @type {T} */ (new Row(value.attr, cells, start, end));
  }
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    const list = value.map((v) => mapSpans(v, toStart, toEnd, outer));
    const { contents, indent } = /** @type {ReadFrom} */ (value);
    if (outer !== undefined && contents !== undefined) {
      withContents(list, contents.through(outer), indent);
    }
    return /** @type {T} */ (list);
  }
  const mapped = Object.entries(value).map(([k, v]) => [
    k,
    mapSpans(v, toStart, toEnd, outer),
  ]);
  return /** @type {T} */ (Object.fromEntries(mapped));
}

/**
 * A node's or row's span mapped: an empty one through `toStart` alone, so it
 * stays empty.
 *
 * @see none: spans are the port's own
 * @param {Node | Row} value
 * @param {(offset: number) => number} toStart
 * @param {(offset: number) => number} toEnd
 * @returns {[number, number]}
 */
function mapSpan({ start, end }, toStart, toEnd) {
  const from = toStart(start);
  return [from, end === start ? from : toEnd(end)];
}
