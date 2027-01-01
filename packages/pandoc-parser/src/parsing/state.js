// Pandoc's parser state, the fields the port reads so far, and the parsers
// that read and write them.
//
// Ported from Pandoc's `Text.Pandoc.Parsing.State` and
// `Text.Pandoc.Parsing.Capabilities`. The state is never mutated: a write
// replaces it, so a choice point restores it by reference.

import { FAIL } from '../core.js';
import { EMPTY_MAP } from '../persistent-map.js';
import { positions } from '../position.js';
import { toLower, words } from '../shared.js';
import { lastStarting } from '../source-text.js';

/** @typedef {import('../core.js').Context} Context */
/** @template T @typedef {import('../core.js').Parser<T>} Parser */
/** @typedef {import('../ast/nodes.js').Attr} Attr */
/** @typedef {import('../options.js').ReaderOptions} ReaderOptions */

/**
 * The parser's state: Pandoc's fields the port reads, and the port's own
 * records for its consumers.
 *
 * @see Text.Pandoc.Parsing.State.ParserState
 * @typedef {object} ParserState
 * @property {ReaderOptions} options
 * @property {'NullState' | 'ListItemState'} parserContext
 * @property {'NoQuote' | 'InSingleQuote' | 'InDoubleQuote'} quoteContext
 * @property {boolean} allowLineBreaks
 * @property {boolean} allowLinks Whether a link may open: not in a link's
 *   text.
 * @property {StrEnd | null} lastStrPos Where the last `str` ended.
 * @property {PersistentMap<true>} identifiers Header identifiers used.
 * @property {PersistentMap<[[string, string], Attr]>} keys Each reference
 *   key's target and attributes.
 * @property {PersistentMap<[[string, string], Attr]>} headerKeys Each
 *   header's reference key: its target and attributes.
 * @property {PersistentMap<unknown[]>} notes Each note's contents, by its
 *   label.
 * @property {number} noteNumber How many note references and inline notes
 *   were read: a citation's note number.
 * @property {string | null} inHtmlBlock The tag of the HTML block being
 *   read, whose closing tag ends what is inside it.
 * @property {boolean} inNote Whether a note's contents are being read,
 *   whose citations take its reference's number.
 * @property {number} nextExample The next example list item's number.
 * @property {PersistentMap<number>} examples Each example label's number.
 * @property {number} fencedDivLevel How many fenced divs are open.
 * @property {Definitions | null} definitions The reference definitions read
 *   so far, the last first: where each part is, for a consumer to print or
 *   check.
 * @property {Held<{key: string, start: number, end: number}> | null}
 *   noteDefinitions Each note definition read: its label and span.
 * @property {PersistentMap<boolean>} noteRefs The note labels referred to.
 * @property {Held<import('../logging.js').LogMessage> | null} logMessages
 *   Messages held to report once reading ends.
 * @property {Held<Unresolved> | null} unresolved Each reference looked up
 *   and not found.
 * @property {Held<{kind: 'yaml' | 'title', start: number, end: number}> | null}
 *   metadataBlocks Each metadata block read: its kind and span.
 * @property {import('../html.js').UnclosedHtml | null} unclosedHtml The
 *   HTML elements the text being read is known to leave unclosed.
 * @property {Map<string, import('../latex/parsing.js').Macro>} macros The
 *   TeX macros defined so far.
 * @property {Record<string, import('../metadata.js').MetaValue>} meta The document's metadata so far.
 * @property {Sources | null} sources The files the document joins, where
 *   it joins several.
 */

/**
 * A reference definition: its key, its label's text, and its spans: the whole,
 * from its label's bracket to its last part, and each part; a title or
 * attributes it lacks null. In metadata, every span is the block's start.
 *
 * @typedef {object} Definition
 * @property {string} key The label as references look it up, whatever its case
 *   and spacing.
 * @property {string} raw The label in its brackets, as Pandoc reads it: what
 *   `DuplicateLinkReference` has for `contents`.
 * @property {number} start
 * @property {number} end
 * @property {[number, number]} label `[label]:`, its colon included.
 * @property {[number, number]} url
 * @property {[number, number] | null} title With its quotes.
 * @property {[number, number] | null} attributes With their braces.
 */

/**
 * A reference looked up and not found: what it is, how it is written, its
 * label and its span.
 *
 * @typedef {object} Unresolved
 * @property {'link' | 'image' | 'note'} kind
 * @property {'full' | 'collapsed' | 'shortcut'} form
 * @property {string} label
 * @property {number} start
 * @property {number} end
 */

/**
 * A list held in the parser's state, the last first.
 *
 * @template T
 * @typedef {{item: T, next: Held<T> | null}} Held
 */
/** @typedef {Held<Definition>} Definitions */

/**
 * A place in text read: its depth in text parsed again, the text, and an
 * offset into it.
 *
 * @typedef {{depth: number, text: string, offset: number}} StrEnd
 */

/**
 * A line and a column in it, both from 1.
 *
 * @see Text.Parsec.Pos.SourcePos
 * @typedef {{line: number, column: number}} Place
 */

/** @template V @typedef {import('../persistent-map.js').PersistentMap<V>} PersistentMap */

/**
 * The state a parse starts in.
 *
 * @see Text.Pandoc.Parsing.State.defaultParserState
 * @param {ReaderOptions} options
 * @returns {ParserState}
 */
export const defaultParserState = (options) => ({
  options,
  parserContext: 'NullState',
  quoteContext: 'NoQuote',
  allowLineBreaks: true,
  allowLinks: true,
  lastStrPos: null,
  identifiers: EMPTY_MAP,
  keys: EMPTY_MAP,
  headerKeys: EMPTY_MAP,
  notes: EMPTY_MAP,
  noteNumber: 0,
  inNote: false,
  macros: new Map(),
  meta: {},
  inHtmlBlock: null,
  nextExample: 1,
  examples: EMPTY_MAP,
  fencedDivLevel: 0,
  definitions: null,
  noteDefinitions: null,
  noteRefs: EMPTY_MAP,
  logMessages: null,
  unresolved: null,
  metadataBlocks: null,
  unclosedHtml: null,
  sources: null,
});

/**
 * Replace the state with `fields` changed.
 *
 * @see Text.Parsec.Prim.updateState
 * @param {Context} ctx
 * @param {Partial<ParserState>} fields
 */
export function updateState(ctx, fields) {
  ctx.state = { ...ctx.state, ...fields };
}

/**
 * Whether extension `name` is on.
 *
 * @see Text.Pandoc.Extensions.extensionEnabled
 * @param {Context} ctx
 * @param {string} name
 * @returns {boolean}
 */
export const enabled = (ctx, name) => ctx.state.options.extensions.has(name);

/**
 * `p` where extension `name` is on: Haskell's `guardEnabled name >> p`.
 *
 * @see Text.Pandoc.Parsing.Capabilities.guardEnabled
 * @template T
 * @param {string} name
 * @param {Parser<T>} p
 * @returns {Parser<T>}
 */
export const whenEnabled = (name, p) => (ctx) =>
  enabled(ctx, name) ? p(ctx) : FAIL;

/**
 * Record that a `str` ends here.
 *
 * @see Text.Pandoc.Parsing.Capabilities.updateLastStrPos
 * @param {Context} ctx
 * @returns {void}
 */
export const updateLastStrPos = (ctx) =>
  updateState(ctx, {
    lastStrPos: { depth: ctx.depth ?? 0, text: ctx.text, offset: ctx.pos },
  });

/**
 * Whether the position is not right after a `str`. Positions compare as
 * Parsec's do: text parsed again at the same depth shares a source name and
 * starts at line 1, so a `str` ending in one such text can stand right
 * before a place in another, at the same line and column.
 *
 * @see Text.Pandoc.Parsing.Capabilities.notAfterString
 * @param {Context} ctx
 * @returns {boolean}
 */
export function notAfterString(ctx) {
  const last = ctx.state.lastStrPos;
  if (last === null || last.depth !== (ctx.depth ?? 0)) return true;
  if (last.text === ctx.text) return last.offset !== ctx.pos;
  const [a, b] = [placeOf(last), placeHere(ctx)];
  return a.line !== b.line || a.column !== b.column;
}

/**
 * Each `str` end's line and column, worked out once: weakly held, so none
 * outlives its end.
 *
 * @type {WeakMap<StrEnd, Place>}
 */
const places = new WeakMap();

/**
 * Each parse's positions of each text it reads, kept across a re-read that
 * swaps its text and back: weakly held, so none outlives its parse.
 *
 * @type {WeakMap<Context, Map<string, import('../position.js').Positions>>}
 */
const reading = new WeakMap();

/**
 * The line and column of the place a `str` ended.
 *
 * @see Text.Parsec.Prim.getPosition
 * @param {StrEnd} end
 * @returns {Place}
 */
function placeOf(end) {
  let place = places.get(end);
  if (place === undefined) {
    place = positions(end.text).locate(end.offset);
    places.set(end, place);
  }
  return place;
}

/**
 * The files a document joins: where each starts and ends in the text the
 * reader parses, and its name.
 *
 * @typedef {{text: string, files: SourceFile[]}} Sources
 * @typedef {{path: string | undefined, at: number, end: number}} SourceFile
 */

/**
 * The files of the text `ctx` reads: those its document joins, else the
 * text as one file. A container's contents are a text of their own, as in
 * Pandoc.
 *
 * @see Text.Pandoc.Sources.Sources
 * @param {{text: string, state: {sources?: Sources | null}}} ctx
 * @returns {SourceFile[]}
 */
export function filesOf(ctx) {
  const sources = ctx.state.sources;
  if (sources?.text === ctx.text) return sources.files;
  return [{ path: undefined, at: 0, end: ctx.text.length }];
}

/**
 * The file of `files` that `offset` is in.
 *
 * @see Text.Pandoc.Sources.updateSourcePos
 * @param {SourceFile[]} files In order, one at least.
 * @param {number} offset
 * @returns {SourceFile}
 */
export const fileAt = (files, offset) =>
  files[Math.max(0, lastStarting(files, offset, true))];

/**
 * Where a parse is, as Pandoc's input counts it: the line and column in
 * its file, and the file's name (`source`) in a document of several.
 *
 * @see Text.Parsec.Prim.getPosition
 * @see Text.Pandoc.Sources.updateSourcePos
 * @param {Context} ctx
 * @param {number} [offset] Another offset in the text it reads.
 * @returns {{source?: string, line: number, column: number}}
 */
export function getPosition(ctx, offset = ctx.pos) {
  const at = placeHere({ ...ctx, pos: offset }, ctx);
  const file = fileAt(filesOf(ctx), offset);
  if (file.path === undefined) return at;
  const first = placeHere({ ...ctx, pos: file.at }, ctx).line;
  return { source: file.path, line: at.line - first + 1, column: at.column };
}

/**
 * The line and column of `ctx.pos` in the text `ctx` reads, its file aside.
 *
 * @see Text.Parsec.Prim.getPosition
 * @param {Context} ctx
 * @param {Context} [key] The parse to keep the text's positions under, where
 *   `ctx` is a copy.
 * @returns {Place}
 */
function placeHere(ctx, key = ctx) {
  let texts = reading.get(key);
  if (texts === undefined) {
    texts = new Map();
    reading.set(key, texts);
  }
  let found = texts.get(ctx.text);
  if (found === undefined) {
    found = positions(ctx.text);
    texts.set(ctx.text, found);
  }
  return found.locate(ctx.pos);
}

/**
 * `p` in quote context `context`, the old context put back after it.
 *
 * @see Text.Pandoc.Parsing.Capabilities.withQuoteContext
 * @template T
 * @param {ParserState['quoteContext']} context
 * @param {Parser<T>} p
 * @returns {Parser<T>}
 */
export const withQuoteContext = (context, p) => (ctx) => {
  const outer = ctx.state.quoteContext;
  updateState(ctx, { quoteContext: context });
  const x = p(ctx);
  if (x !== FAIL) updateState(ctx, { quoteContext: outer });
  return x;
};

/**
 * Fail where already in quote context `context`.
 *
 * @see Text.Pandoc.Parsing.Capabilities.failIfInQuoteContext
 * @param {ParserState['quoteContext']} context
 * @returns {Parser<undefined>}
 */
export const failIfInQuoteContext = (context) => (ctx) =>
  ctx.state.quoteContext === context ? FAIL : undefined;

/**
 * The key a reference label is looked up by: brackets dropped, spaces
 * collapsed, lowercased.
 *
 * @see Text.Pandoc.Parsing.State.toKey
 * @param {string} label
 * @returns {string}
 */
export function toKey(label) {
  const inner =
    label.startsWith('[') && label.endsWith(']') && label.length >= 2
      ? label.slice(1, -1)
      : label;
  return toLower(words(inner).join(' '));
}
