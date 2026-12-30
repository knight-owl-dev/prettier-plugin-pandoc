// What Pandoc's reader defers until its parse ends: a reference's target,
// looked up in tables the whole document fills. Pandoc builds `F` values,
// evaluated against the final state; the port reads the document again
// instead, the second time with the first read's final tables, where the
// first looked anything up. Every parse decision is Pandoc's either way:
// none waits on a lookup.
//
// The tables and the record of lookups ride on the context, not in the
// parser state, which backtracking and Pandoc's own `setState`s put back:
// a lookup in a link's text, whose state `link` drops, still happened.
//
// Ported from Pandoc's `Text.Pandoc.Parsing.Future` and
// `Text.Pandoc.Readers.Markdown`.

import { Node, Row } from '../ast/nodes.js';
import { keepContents } from '../ast/spans.js';
import { updateState } from '../parsing/state.js';
import { EMPTY_MAP } from '../persistent-map.js';
import { compactifyTable } from '../shared.js';

/** @typedef {import('../ast/nodes.js').Content} Content */
/** @typedef {import('../core.js').Context} Context */
/** @typedef {import('../parsing/state.js').ParserState} ParserState */
/** @template T @typedef {import('../core.js').Parser<T>} Parser */

/**
 * The tables references resolve against.
 *
 * @typedef {object} Tables
 * @property {ParserState['keys']} keys
 *   Each reference key's target and attributes.
 * @property {ParserState['headerKeys']} headerKeys
 *   Each heading's implicit reference key, its target and attributes.
 * @property {ParserState['notes']} notes
 *   Each note's contents, by its label.
 * @property {ParserState['examples']} examples
 *   Each example's number, by its label.
 */

/**
 * What `runF` evaluates with `defaultParserState`: no references.
 *
 * @type {Tables}
 */
const EMPTY_TABLES = Object.freeze({
  keys: EMPTY_MAP,
  headerKeys: EMPTY_MAP,
  notes: EMPTY_MAP,
  examples: EMPTY_MAP,
});

/**
 * A reader context's references: the tables of the read before, none in
 * the first, how many lookups this read made, and whether notes are
 * hidden from them, in a note's contents.
 *
 * @typedef {{tables: Tables | null, lookups: number, noNotes?: boolean}} References
 */

/**
 * A context's references, given it where it has none.
 *
 * @see none: Pandoc defers its lookups
 * @param {Context & {references?: References}} ctx
 * @returns {References}
 */
const referencesOf = (ctx) => (ctx.references ??= { tables: null, lookups: 0 });

/**
 * The tables to resolve a reference against, the lookup recorded: the
 * final ones of the read before, or none in the first read.
 *
 * @see Text.Pandoc.Parsing.Future.asksF
 * @param {Context} ctx
 * @returns {Tables}
 */
export function lookupTables(ctx) {
  const references = referencesOf(ctx);
  references.lookups++;
  return references.tables ?? EMPTY_TABLES;
}

/**
 * How many lookups this read has made.
 *
 * @see none: Pandoc defers its lookups
 * @param {Context} ctx
 * @returns {number}
 */
export const lookupCount = (ctx) => referencesOf(ctx).lookups;

/**
 * `p` run with no tables to resolve against: what `runF` with
 * `defaultParserState` evaluates.
 *
 * @see Text.Pandoc.Parsing.Future.runF
 * @template T
 * @param {Context} ctx
 * @param {Parser<T>} p
 * @returns {T | typeof import('../core.js').FAIL}
 */
export function withoutTables(ctx, p) {
  const references = referencesOf(ctx);
  const { tables } = references;
  references.tables = null;
  try {
    return p(ctx);
  } finally {
    references.tables = tables;
  }
}

/**
 * `p` run with no notes to resolve against, the other tables kept: a
 * note's contents, which Pandoc evaluates with an empty note table.
 *
 * @see Text.Pandoc.Readers.Markdown.note
 * @template T
 * @param {Context} ctx
 * @param {Parser<T>} p
 * @returns {T | typeof import('../core.js').FAIL}
 */
export function withoutNotes(ctx, p) {
  const references = referencesOf(ctx);
  const { tables, noNotes } = references;
  references.tables = tables && { ...tables, notes: EMPTY_MAP };
  references.noNotes = true;
  try {
    return p(ctx);
  } finally {
    references.tables = tables;
    references.noNotes = noNotes;
  }
}

/**
 * Record a lookup that found nothing, where the read is. A note looked up in a
 * note's contents is none: notes are hidden there.
 *
 * @see none: Pandoc records no failed lookup
 * @param {Context} ctx
 * @param {import('../parsing/state.js').Unresolved} item
 */
export function unresolved(ctx, item) {
  if (item.kind === 'note' && referencesOf(ctx).noNotes) return;
  updateState(ctx, { unresolved: { item, next: ctx.state.unresolved } });
}

/**
 * What stands for a note's contents until the read ends: its label, and the
 * note number its citations take.
 *
 * @typedef {Readonly<{pendingNote: string, noteNum: number}>} PendingNote
 */

/**
 * A note whose contents the read fills once it ends.
 *
 * @see Text.Pandoc.Readers.Markdown.note
 * @param {string} label
 * @param {number} noteNum
 * @returns {PendingNote}
 */
export const pendingNote = (label, noteNum) =>
  Object.freeze({ pendingNote: label, noteNum });

/**
 * `value` with each citation in it numbered `noteNum`: a note's, where
 * its reference is.
 *
 * @see Text.Pandoc.Readers.Markdown.note
 * @param {Content} value
 * @param {number} noteNum
 * @returns {Content}
 */
function numberCitations(value, noteNum) {
  if (value instanceof Node) {
    const c = numberCitations(value.c, noteNum);
    const numbered =
      value.t === 'Cite'
        ? [c[0].map((cit) => ({ ...cit, citationNoteNum: noteNum })), c[1]]
        : c;
    return new Node(value.t, numbered, value.start, value.end);
  }
  if (value instanceof Row) {
    const cells = numberCitations(value.cells, noteNum);
    return new Row(value.attr, cells, value.start, value.end);
  }
  if (Array.isArray(value)) {
    return keepContents(
      value,
      value.map((v) => numberCitations(v, noteNum)),
    );
  }
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, numberCitations(v, noteNum)]),
  );
}

/**
 * `value` with each pending note's contents filled from `notes`.
 *
 * @see Text.Pandoc.Readers.Markdown.note
 * @see Text.Pandoc.Readers.Markdown.table
 * @param {Content} value
 * @param {Tables['notes']} notes
 * @returns {Content}
 */
function fillNotes(value, notes) {
  if (value instanceof Node) {
    const pending = value.c?.pendingNote === undefined ? undefined : value.c;
    const c =
      pending === undefined
        ? fillNotes(value.c, notes)
        : numberCitations(notes.get(pending.pendingNote), pending.noteNum);
    if (c === value.c) return value;
    const filled = new Node(value.t, c, value.start, value.end);
    // Pandoc compacts a table once its notes resolve.
    return value.t === 'Table' ? compactifyTable(filled) : filled;
  }
  if (value instanceof Row) {
    const cells = fillNotes(value.cells, notes);
    if (cells === value.cells) return value;
    return new Row(value.attr, cells, value.start, value.end);
  }
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  if (!Array.isArray(value)) {
    // Metadata's values: plain objects.
    const entries = Object.entries(value);
    const filled = entries.map(([k, v]) => [k, fillNotes(v, notes)]);
    return filled.every(([, v], i) => v === entries[i][1])
      ? value
      : Object.fromEntries(filled);
  }
  const filled = value.map((v) => fillNotes(v, notes));
  return filled.every((v, i) => v === value[i])
    ? value
    : keepContents(value, filled);
}

/**
 * The value of `read`, a whole document's parse, its references resolved: read
 * again with the first read's final tables where it looked one up and the
 * document has any, its notes then filled from the second read's.
 *
 * @see Text.Pandoc.Readers.Markdown.parseMarkdown
 * @see Text.Pandoc.Parsing.Future.runF
 * @template T
 * @param {(references: References) => {value: T, state: Tables}} read
 * @returns {T}
 */
export function readResolved(read) {
  const first = { tables: null, lookups: 0 };
  const { value, state } = read(first);
  const { keys, headerKeys, notes, examples } = state;
  const tables = { keys, headerKeys, notes, examples };
  const entries = keys.size + headerKeys.size + notes.size + examples.size;
  if (first.lookups === 0 || entries === 0) return value;
  const second = read({ tables, lookups: 0 });
  return /** @type {T} */ (fillNotes(second.value, second.state.notes));
}
