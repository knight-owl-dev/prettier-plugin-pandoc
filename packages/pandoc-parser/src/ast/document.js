// A whole document, and its JSON as `pandoc -t json` writes it.
//
// Ported from pandoc-types' `Text.Pandoc.Builder` and `Text.Pandoc.Definition`.

import { DEFAULT_TAB_STOP } from '../options.js';
import { sourceRanges } from '../sources.js';
import { API_VERSION, Node } from './nodes.js';

/** @typedef {import('../metadata.js').MetaValue} MetaValue */

/**
 * A document, as `pandoc -t json` writes it but for its nodes' spans.
 *
 * @see Text.Pandoc.Definition.Pandoc
 * @typedef {{'pandoc-api-version': readonly number[], meta: Record<string, MetaValue>, blocks: Node[]}} Pandoc
 */

/**
 * A block or inline in plain JSON, without a span.
 *
 * @typedef {{t: string, c?: unknown}} JsonNode
 */

/**
 * A document of `blocks`, with `meta` as Aeson encodes Pandoc's `Meta`: a
 * map of `MetaValue`s, in the order each was first set.
 *
 * @see Text.Pandoc.Builder.doc
 * @see Text.Pandoc.Definition.Pandoc
 * @param {Node[]} blocks
 * @param {Record<string, MetaValue>} [meta]
 * @returns {Pandoc}
 */
export const doc = (blocks, meta = {}) => ({
  'pandoc-api-version': API_VERSION,
  meta,
  blocks,
});

/**
 * `value` as plain JSON with every node's span left out: what Pandoc's JSON
 * holds.
 *
 * @see none: spans are the port's own
 * @param {unknown} value
 * @returns {import('./nodes.js').Content}
 */
export function withoutSpans(value) {
  return JSON.parse(
    JSON.stringify(value, function (key, v) {
      const span = (key === 'start' || key === 'end') && this instanceof Node;
      return span ? undefined : v;
    }),
  );
}

// Where each constructor with attributes holds them.
const ATTR_AT = {
  Code: 0,
  CodeBlock: 0,
  Div: 0,
  Figure: 0,
  Header: 1,
  Image: 0,
  Link: 0,
  Span: 0,
  Table: 0,
};

/**
 * `doc`, read from `files` joined by `toSources`, as Pandoc's JSON with each
 * block's and inline's source range in its attributes, where it has any: the
 * last of them, in place of one so named. As Pandoc's `sourcepos` does,
 * metadata goes without.
 *
 * @see none: Pandoc's Markdown reader has no `sourcepos`
 * @param {Pandoc} doc
 * @param {{path: string, text: string}[]} files
 * @param {{tabStop?: number, attribute?: string}} [options]
 * @returns {Omit<Pandoc, 'blocks'> & {blocks: JsonNode[]}}
 */
export function withPositions(
  doc,
  files,
  { tabStop = DEFAULT_TAB_STOP, attribute = 'data-pos' } = {},
) {
  const range = sourceRanges(files, tabStop);
  const node = ({ t, c, start, end }) => {
    if (c === undefined) return { t };
    const at = ATTR_AT[t];
    if (at === undefined) return { t, c: positioned(c) };
    const [id, classes, attributes] = c[at];
    const others = attributes.filter(([name]) => name !== attribute);
    const attr = [id, classes, [...others, [attribute, range(start, end)]]];
    return { t, c: positioned(c.with(at, attr)) };
  };
  // By hand: `JSON.stringify`'s replacer runs out of stack at a nesting the
  // reader takes.
  const positioned = (value) => {
    if (value instanceof Node) return node(value);
    if (Array.isArray(value)) return value.map(positioned);
    if (value === null || typeof value !== 'object') return value;
    if (value.toJSON) return positioned(value.toJSON());
    const entries = Object.entries(value);
    return Object.fromEntries(entries.map(([k, v]) => [k, positioned(v)]));
  };
  return {
    ...doc,
    meta: /** @type {Pandoc['meta']} */ (withoutSpans(doc.meta)),
    blocks: positioned(doc.blocks),
  };
}
