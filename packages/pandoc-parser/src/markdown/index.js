// Pandoc's markdown reader: the source to Pandoc's AST, each block and
// inline with the span of the source it was read from.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown.readMarkdown`,
// reading what Pandoc's CLI hands it: `input.js`.

import { doc } from '../ast/document.js';
import { mapSpans } from '../ast/spans.js';
import { FAIL, optional } from '../core.js';
import { PandocParseError } from '../error.js';
import { readerInput } from '../input.js';
import { readerOptions } from '../options.js';
import { mapItemSpans } from '../parsing/general.js';
import { defaultParserState } from '../parsing/state.js';
import { parseBlocks } from './blocks.js';
import { endline, inline } from './inlines.js';
import { titleBlock } from './metadata.js';
import { checkNotes } from './notes.js';
import { readResolved } from './references.js';

/** @typedef {import('../logging.js').LogMessage} LogMessage */
/** @typedef {import('../parsing/state.js').Definition} Definition */
/** @typedef {import('../parsing/state.js').Unresolved} Unresolved */

/**
 * What a read gives past Pandoc's document, none of it in the document's
 * JSON.
 *
 * @typedef {object} Reading
 * @property {Definition[]} definitions The reference definitions.
 * @property {LogMessage[]} log What Pandoc would log, in its order.
 * @property {Unresolved[]} unresolved The references and notes not found.
 * @property {{kind: 'yaml' | 'title', start: number, end: number}[]}
 *   metadataBlocks
 * @property {{key: string, start: number, end: number}[]} notes The note
 *   definitions.
 */

/**
 * `f`'s value; a parse error it throws spanning the source.
 *
 * @see none: source offsets are the port's own
 * @template T
 * @param {(offset: number) => number} toSource
 * @param {() => T} f
 * @returns {T}
 */
function inSource(toSource, f) {
  try {
    return f();
  } catch (e) {
    throw e instanceof PandocParseError ? e.map(toSource, toSource) : e;
  }
}

/**
 * The files `text` joins, their offsets mapped into it through `input`;
 * null for a single file.
 *
 * @see Text.Pandoc.Sources.toSources
 * @param {{path: string, at: number}[] | undefined} sources
 * @param {string} text
 * @param {import('../source-text.js').SourceText} input
 * @returns {import('../parsing/state.js').Sources | null}
 */
function joined(sources, text, input) {
  if (sources === undefined || sources.length < 2) return null;
  const starts = sources.map((s) => input.toInnerStart(s.at));
  return {
    text,
    files: sources.map((s, k) => ({
      path: s.path,
      at: starts[k],
      end: starts[k + 1] ?? text.length,
    })),
  };
}

/**
 * Read `source` as Pandoc's markdown: a `PandocParseError` where Pandoc
 * fails to.
 *
 * @see Text.Pandoc.Readers.Markdown.readMarkdown
 * @see Text.Pandoc.Readers.Markdown.parseMarkdown
 * @param {string} source
 * @param {{tabStop?: number, extensions?: string[], sources?: {path: string, at: number}[]}} [options]
 *   `sources` are the files `source` joins, as `toSources` gives them.
 * @returns {ReturnType<typeof doc> & Reading}
 */
export function readMarkdown(source, options) {
  const opts = readerOptions(options);
  const { text, toSource, input } = readerInput(source, opts.tabStop);
  const sources = joined(options?.sources, text, input);
  const { blocks, meta, definitions, log, missed, metadataBlocks, notes } =
    inSource(toSource, () =>
      readResolved((references) => {
        const state = { ...defaultParserState(opts), sources };
        /** @type {import('../logging.js').LogMessage[]} */
        const log = [];
        const ctx = { text, pos: 0, state, references, log };
        optional(titleBlock)(ctx);
        const value = parseBlocks(ctx);
        if (value === FAIL) throw new Error('the markdown reader failed');
        checkNotes(ctx);
        const held = inOrder(ctx.state.logMessages);
        const read = {
          blocks: value,
          meta: ctx.state.meta,
          definitions: inOrder(ctx.state.definitions),
          log: [...log, ...held],
          missed: inOrder(ctx.state.unresolved),
          metadataBlocks: inOrder(ctx.state.metadataBlocks),
          notes: inOrder(ctx.state.noteDefinitions),
        };
        return { value: read, state: ctx.state };
      }),
    );
  const result = doc(
    mapSpans(blocks, toSource, toSource, input),
    mapSpans(meta, toSource, toSource, input),
  );
  // The reference definitions read, in source order: no node, so out of
  // Pandoc's JSON.
  const span = (s) => (s === null ? null : [toSource(s[0]), toSource(s[1])]);
  const located = definitions.map((d) => ({
    start: toSource(d.start),
    end: toSource(d.end),
    label: span(d.label),
    url: span(d.url),
    title: span(d.title),
    attributes: span(d.attributes),
  }));
  Object.defineProperty(result, 'definitions', { value: located });
  // What Pandoc would log reading it, in its order.
  const logged = log.map((m) => mapItemSpans(m, toSource, toSource));
  Object.defineProperty(result, 'log', { value: logged });
  // The references and notes looked up and not found, in source order.
  const misses = missed.map((m) => mapItemSpans(m, toSource, toSource));
  Object.defineProperty(result, 'unresolved', { value: misses });
  // Where each metadata block is: a YAML block or Pandoc's title block.
  const metadata = metadataBlocks.map((m) =>
    mapItemSpans(m, toSource, toSource),
  );
  Object.defineProperty(result, 'metadataBlocks', { value: metadata });
  // Each note definition, in source order: Pandoc keeps no node of one.
  const noteSpans = notes.map(({ key, start, end }) => ({
    key,
    start: toSource(start),
    end: toSource(end),
  }));
  Object.defineProperty(result, 'notes', { value: noteSpans });
  return /** @type {typeof result & Reading} */ (result);
}

/**
 * A list the last first, as an array in order.
 *
 * @see Text.Pandoc.Parsing.State.getLogMessages
 * @template T
 * @param {import('../parsing/state.js').Held<T> | null} list
 * @returns {T[]}
 */
function inOrder(list) {
  const out = [];
  for (let at = list; at !== null; at = at.next) out.push(at.item);
  return out.reverse();
}

/**
 * Whether a paragraph goes on past the end of a line when `next` follows
 * it: Pandoc's `endline` there, and an inline after it — a block's closing
 * tag or raw TeX is none. `inListItem`, `divLevel` and `inHtmlBlock` give
 * the paragraph's context: in a list item, a list start ends it; in a div,
 * a closing fence; in an HTML block, the tag closing it (`div`).
 *
 * @see Text.Pandoc.Readers.Markdown.endline
 * @see Text.Pandoc.Readers.Markdown.inlines1
 * @param {string} next
 * @param {{tabStop?: number, inListItem?: boolean, divLevel?: number, inHtmlBlock?: string | null}} [options]
 * @returns {boolean}
 */
export function continuesParagraph(next, options = {}) {
  const opts = readerOptions(options);
  const { text } = readerInput(`\n${next}`, opts.tabStop);
  /** @type {import('../parsing/state.js').ParserState} */
  const state = {
    ...defaultParserState(opts),
    parserContext: options.inListItem ? 'ListItemState' : 'NullState',
    fencedDivLevel: options.divLevel ?? 0,
    inHtmlBlock: options.inHtmlBlock ?? null,
  };
  const ctx = { text, pos: 0, state };
  if (endline(ctx) === FAIL) return false;
  return ctx.pos === text.length || inline(ctx) !== FAIL;
}
