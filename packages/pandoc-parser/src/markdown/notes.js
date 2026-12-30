// Notes: a reference `[^label]` to contents defined anywhere by
// `[^label]:` and an indented block, or contents written in place, `^[…]`.
//
// Ported from Pandoc's `Text.Pandoc.Readers.Markdown`. `blocks.js`
// and `inlines.js` import this module, which imports them: what they
// import from here is a function declaration, and what this reads from
// them, it reads when called.

import * as B from '../ast/builder.js';
import { Node } from '../ast/nodes.js';
import { char } from '../char.js';
import { byCodePoint } from '../code-points.js';
import { alt, attempt, FAIL, many, notFollowedBy, optional } from '../core.js';
import { logMessage, message, report } from '../logging.js';
import {
  anyLine,
  blankline,
  blanklines,
  lastLineEnd,
  notAhead,
  parseFromStringFresh,
} from '../parsing/general.js';
import {
  enabled,
  updateState,
  whenEnabled,
  withQuoteContext,
} from '../parsing/state.js';
import { SourceText } from '../source-text.js';
import { attributes } from './attributes.js';
import { parseBlocks } from './blocks.js';
import { indentSpaces, skipNonindentSpaces } from './common.js';
import { notFollowedByDivCloser } from './divs.js';
import { inBalancedBrackets, noteMarker } from './links.js';
import {
  lookupTables,
  pendingNote,
  unresolved,
  withoutNotes,
} from './references.js';

/** @typedef {import('../core.js').Context} Context */
/** @template T @typedef {import('../core.js').Parser<T>} Parser */
/** @typedef {import('../ast/builder.js').Blocks} Blocks */
/** @typedef {import('../ast/builder.js').Inlines} Inlines */

/**
 * Count a note's reference: the citations in the note take its number.
 *
 * @see Text.Pandoc.Readers.Markdown.note
 * @param {Context} ctx
 * @returns {void}
 */
const countNote = (ctx) =>
  updateState(ctx, { noteNumber: ctx.state.noteNumber + 1 });

/**
 * A note's reference: its note where one is defined, filled once the read
 * ends, else the reference as written.
 *
 * @see Text.Pandoc.Readers.Markdown.note
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function note(ctx) {
  return enabled(ctx, 'footnotes') ? noteAt(ctx) : FAIL;
}

/**
 * What `note` runs where notes are on.
 *
 * @see Text.Pandoc.Readers.Markdown.note
 * @type {Parser<Inlines>}
 */
const noteAt = attempt((ctx) => {
  const start = ctx.pos;
  const label = noteMarker(ctx);
  if (label === FAIL) return FAIL;
  countNote(ctx);
  updateState(ctx, { noteRefs: ctx.state.noteRefs.set(label, true) });
  if (!lookupTables(ctx).notes.has(label)) {
    const item = { kind: 'note', form: 'full', label, start, end: ctx.pos };
    unresolved(ctx, /** @type {const} */ (item));
    return B.str(`[^${label}]`, start, ctx.pos);
  }
  const pending = pendingNote(label, ctx.state.noteNumber);
  return [new Node('Note', pending, start, ctx.pos)];
});

/**
 * What an inline note opens with.
 *
 * @see Text.Pandoc.Readers.Markdown.inlineNote
 * @type {Parser<string>}
 */
const caret = char('^');

/**
 * An inline note's contents, the quotes around the note no part of them.
 *
 * @see Text.Pandoc.Readers.Markdown.inlineNote
 * @type {Parser<Inlines>}
 */
const contentsInBrackets = withQuoteContext('NoQuote', inBalancedBrackets);

/**
 * No target, reference or attributes here: `^[a](b)^` is a superscript link.
 *
 * @see Text.Pandoc.Readers.Markdown.inlineNote
 * @type {Parser<undefined>}
 */
const noLinkAfter = notFollowedBy(
  alt(char('('), char('['), (ctx) => attributes(ctx)),
);

/**
 * `^`, then inlines in brackets: a note of one paragraph. Not before a
 * target, a reference or attributes, which make it a superscript's.
 *
 * @see Text.Pandoc.Readers.Markdown.inlineNote
 * @param {Context} ctx
 * @returns {Inlines | typeof FAIL}
 */
export function inlineNote(ctx) {
  return inlineNoteAt(ctx);
}

/**
 * What `inlineNote` runs, built once.
 *
 * @see Text.Pandoc.Readers.Markdown.inlineNote
 * @type {Parser<Inlines>}
 */
const inlineNoteAt = whenEnabled(
  'inline_notes',
  attempt((ctx) => {
    const start = ctx.pos;
    if (caret(ctx) === FAIL) return FAIL;
    updateState(ctx, { inNote: true, noteNumber: ctx.state.noteNumber + 1 });
    const from = ctx.pos + 1;
    const contents = contentsInBrackets(ctx);
    if (contents === FAIL || noLinkAfter(ctx) === FAIL) return FAIL;
    updateState(ctx, { inNote: false });
    const para = B.para(contents, from, ctx.pos - 1);
    return B.note(para, start, ctx.pos);
  }),
);

/**
 * No blank line here.
 *
 * @see Text.Pandoc.Readers.Markdown.rawLine
 * @type {Parser<undefined>}
 */
const noBlankline = notFollowedBy(blankline);

/**
 * No note's marker here, indented less than a tab stop: another note's
 * definition.
 *
 * @see Text.Pandoc.Readers.Markdown.rawLine
 * @type {Parser<undefined>}
 */
const noMarker = notAhead(
  attempt((ctx) =>
    skipNonindentSpaces(ctx) === FAIL ? FAIL : noteMarker(ctx),
  ),
);

/**
 * A tab stop of indentation, or nothing.
 *
 * @see Text.Pandoc.Readers.Markdown.rawLine
 * @see Text.Pandoc.Readers.Markdown.noteBlock
 * @type {Parser<undefined>}
 */
const maybeIndent = optional(indentSpaces);

/**
 * A note's line after its first: not blank, no open div's closing fence,
 * no note's marker; a tab stop of indentation dropped. The line, its
 * newline kept.
 *
 * @see Text.Pandoc.Readers.Markdown.rawLine
 * @type {Parser<SourceText>}
 */
const rawLine = attempt((ctx) => {
  if (noBlankline(ctx) === FAIL || notFollowedByDivCloser(ctx) === FAIL) {
    return FAIL;
  }
  if (noMarker(ctx) === FAIL) return FAIL;
  maybeIndent(ctx);
  return lineRead(ctx);
});

/**
 * The lines after a line of a note, up to a blank one.
 *
 * @see Text.Pandoc.Readers.Markdown.rawLines
 * @type {Parser<SourceText[]>}
 */
const rawLineRest = many(rawLine);

/**
 * A line read, its newline kept, as extracted text.
 *
 * @see Text.Pandoc.Readers.Markdown.rawLine
 * @see Text.Pandoc.Readers.Markdown.rawLines
 * @param {Context} ctx
 * @returns {SourceText | typeof FAIL}
 */
function lineRead(ctx) {
  const from = ctx.pos;
  return anyLine(ctx) === FAIL
    ? FAIL
    : SourceText.slice(ctx.text, from, ctx.pos);
}

/**
 * A line, and the lines after it up to a blank line.
 *
 * @see Text.Pandoc.Readers.Markdown.rawLines
 * @param {Context} ctx
 * @returns {SourceText | typeof FAIL}
 */
function rawLines(ctx) {
  const first = lineRead(ctx);
  if (first === FAIL) return FAIL;
  const rest = rawLineRest(ctx);
  return rest === FAIL ? FAIL : SourceText.concat([first, ...rest]);
}

/**
 * What follows the marker of a note's definition.
 *
 * @see Text.Pandoc.Readers.Markdown.noteBlock
 * @type {Parser<string>}
 */
const colon = char(':');

/**
 * A blank line, or nothing: a definition may start on its marker's next line.
 *
 * @see Text.Pandoc.Readers.Markdown.noteBlock
 * @type {Parser<undefined>}
 */
const maybeBlankline = optional(blankline);

/**
 * The blank lines after a definition, or nothing.
 *
 * @see Text.Pandoc.Readers.Markdown.noteBlock
 * @type {Parser<undefined>}
 */
const maybeBlanklines = optional(blanklines);

/**
 * The rest of a definition: each chunk of lines indented after blank lines.
 *
 * @see Text.Pandoc.Readers.Markdown.noteBlock
 * @type {Parser<SourceText[]>}
 */
const moreLines = many(
  attempt((ctx) =>
    blanklines(ctx) === FAIL || indentSpaces(ctx) === FAIL
      ? FAIL
      : rawLines(ctx),
  ),
);

/**
 * Each of `chunks`, a newline after it where the blank lines after it were:
 * Haskell's `T.unlines`.
 *
 * @see Text.Pandoc.Readers.Markdown.noteBlock
 * @param {SourceText[]} chunks
 * @returns {SourceText}
 */
const unlined = (chunks) =>
  SourceText.concat(
    chunks.flatMap((chunk) => {
      const end = chunk.pieces.at(-1)?.to ?? 0;
      return [chunk, SourceText.synth('\n', end, end)];
    }),
  );

/**
 * A note's definition: its marker, `:`, then lines, more after blank lines
 * where indented, read again as blocks with no notes resolved. Recorded,
 * the last of a label's definitions its contents; no block. A label
 * defined again is logged.
 *
 * @see Text.Pandoc.Readers.Markdown.noteBlock
 * @param {Context} ctx
 * @returns {Blocks | typeof FAIL}
 */
export function noteBlock(ctx) {
  return enabled(ctx, 'footnotes') ? noteBlockAt(ctx) : FAIL;
}

/**
 * What `noteBlock` runs where notes are on.
 *
 * @see Text.Pandoc.Readers.Markdown.noteBlock
 * @type {Parser<Blocks>}
 */
const noteBlockAt = attempt((ctx) => {
  const pos = ctx.pos;
  if (skipNonindentSpaces(ctx) === FAIL) return FAIL;
  const start = ctx.pos;
  const label = noteMarker(ctx);
  if (label === FAIL || colon(ctx) === FAIL) return FAIL;
  maybeBlankline(ctx);
  maybeIndent(ctx);
  updateState(ctx, { inNote: true });
  const first = rawLines(ctx);
  if (first === FAIL) return FAIL;
  const rest = moreLines(ctx);
  if (rest === FAIL) return FAIL;
  const lines = unlined([first, ...rest]);
  const end = lines.pieces.at(-1)?.to ?? ctx.pos;
  const text = SourceText.concat([lines, SourceText.synth('\n', end, end)]);
  maybeBlanklines(ctx);
  const contents = withoutNotes(ctx, (c) =>
    parseFromStringFresh(c, parseBlocks, text),
  );
  if (contents === FAIL) return FAIL;
  const defined = {
    key: label,
    start,
    end: lastLineEnd(ctx.text, start, end),
    pos,
  };
  if (ctx.state.notes.has(label)) {
    const fields = { contents: label, pos };
    const msg = message('DuplicateNoteReference', start, defined.end, fields);
    logMessage(ctx, msg);
  }
  updateState(ctx, {
    notes: ctx.state.notes.set(label, contents),
    noteDefinitions: { item: defined, next: ctx.state.noteDefinitions },
    inNote: false,
  });
  // A read of extracted text maps it out (parseFromString).
  ctx.notesDefined?.push([label, contents]);
  return [];
});

/**
 * Log each note defined and never referred to, at its last definition, in
 * the order of their labels.
 *
 * @see Text.Pandoc.Readers.Markdown.checkNotes
 * @param {Context} ctx
 */
export function checkNotes(ctx) {
  const last = new Map();
  for (let at = ctx.state.noteDefinitions; at !== null; at = at.next) {
    if (!last.has(at.item.key)) last.set(at.item.key, at.item);
  }
  const unused = [...last.values()].filter(
    (d) => !ctx.state.noteRefs.has(d.key),
  );
  for (const { key, start, end, pos } of unused.sort(byLabel)) {
    report(ctx, message('NoteDefinedButNotUsed', start, end, { key, pos }));
  }
}

/**
 * Orders definitions by their labels, as Haskell's `Map` does.
 *
 * @see Text.Pandoc.Readers.Markdown.checkNotes
 * @param {{key: string}} a
 * @param {{key: string}} b
 * @returns {number}
 */
const byLabel = (a, b) => byCodePoint(a.key, b.key);
