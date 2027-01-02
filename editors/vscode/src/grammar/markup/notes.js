// Footnotes and definitions. VS Code's grammar knows neither, so it takes a line in
// one, which has four spaces, for code, and a footnote of one word for a link's
// address.

import { inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */
/** @typedef {import('../types.js').Rule} Rule */

/** A footnote's mark, in its brackets: `^1`. */
export const MARK = String.raw`\^[^\[\]\s^]{1,100}`;

/** The scopes of both. */
export const IN_NOTES = ['meta.footnote.pandoc', 'meta.definition.pandoc'];

// Their lines: indented, or empty. They are read as VS Code reads a list's.
/** @type {Pick<Rule, 'while' | 'patterns'>} */
const LINES = {
  while: String.raw`(?:^|\G)(?:[ ]{4}|[ ]{0,3}\t|(?=[ \t]*$))`,
  patterns: [{ include: 'text.html.markdown#block' }],
};

/**
 * Footnotes, the mark colored as VS Code colors it, and definitions. None starts in
 * a table's cell, or in a paragraph, and there the rules would slow down a line of many links. The mark
 * takes the indent after it, or VS Code takes the text there for code.
 *
 * @type {Grammar}
 */
export const NOTES = {
  scopeName: 'note.pandoc.injection',
  injectionSelector: inMarkdown({ except: ['meta.paragraph', 'markup.table'] }),
  patterns: [
    {
      name: 'meta.footnote.pandoc',
      begin: String.raw`(?:^|\G)[ ]{0,3}((\[)(${MARK})(\])):(?:[ ]{4}|[ ]{0,3}\t)?`,
      beginCaptures: {
        1: { name: 'meta.link.reference.markdown' },
        2: { name: 'punctuation.definition.link.title.begin.markdown' },
        3: { name: 'string.other.link.title.markdown' },
        4: { name: 'punctuation.definition.link.title.end.markdown' },
      },
      ...LINES,
    },
    {
      name: 'meta.definition.pandoc',
      begin: String.raw`(?:^|\G)[ ]{0,3}[:~](?:[ ]{3}|[ ]{0,2}\t|[ ]{1,2})(?=[ \t]*\S)`,
      ...LINES,
    },
  ],
};
