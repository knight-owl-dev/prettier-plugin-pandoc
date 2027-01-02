// A div's fences. Pandoc takes none that is indented, and VS Code's grammar leaves
// some of a list's own indent on the line: so there are two grammars, one for the
// lines in a list, a footnote or a definition, which may have up to three spaces.

import { pattern } from '../pattern.js';
import {
  ATTRIBUTES,
  attributes,
  BEGIN,
  CLOSED,
  END,
  MORE,
  OPEN,
} from './attributes.js';
import { IN_NOTES } from './notes.js';
import { inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */
/** @typedef {import('../types.js').Rule} Rule */

const COLONS = ':{3,}';
const BARE_CLASS = String.raw`[^\s{}:][^\s{}]*`;

// Where a line starts, which in a list or a quote is past its marks, at `\G`: with
// no indent, but for that of a list with a sample of Markdown in it, and with what a
// list may leave. After a footnote's mark, a fence is text, but for one four spaces
// on.
const MARGIN = String.raw`(?:^|\G(?<=>|>[ ]|^[ \t]{1,40}))`;
const INSIDE_MARGIN = String.raw`(?:^|\G(?<!\]:|\]:[ ]{0,3}\t))[ ]{0,3}`;

const INSIDE = ['markup.list', ...IN_NOTES];

// The last scope colors it: a theme may have one for any punctuation.
const FENCE = 'punctuation.definition.div.pandoc keyword.control.div.pandoc';

/**
 * A fence on one line: `:::` alone, or with a class or attributes, and maybe more
 * colons. Any other text after it makes the line no fence.
 *
 * @param {string} start
 * @returns {Rule}
 */
const fence = (start) => ({
  name: 'meta.div.fence.pandoc',
  begin: pattern`
    ${start}
    (?=
      ${COLONS}[ \t]*
      (?:(?:${CLOSED}|${BARE_CLASS})[ \t]*:*[ \t]*)?
      $
    )
  `,
  end: '$',
  patterns: [
    { match: COLONS, name: FENCE },
    attributes(String.raw`\{`),
    { match: BARE_CLASS, name: 'entity.name.type.class.pandoc' },
  ],
});

/**
 * A fence whose attributes go on in the lines under it, or aren't typed to the end.
 *
 * @param {string} start
 * @returns {Rule}
 */
const openFence = (start) => ({
  name: 'meta.div.fence.pandoc',
  begin: pattern`${start}(${COLONS})[ \t]*(?=${OPEN})(\{)`,
  beginCaptures: { 1: { name: FENCE }, 2: { name: BEGIN } },
  // The closing brace, or a line that is no more of the list.
  end: pattern`(\})[ \t]*(:*)[ \t]*$|(?:^|\G)(?<!\{)(?!${MORE})`,
  endCaptures: { 1: { name: END }, 2: { name: FENCE } },
  patterns: ATTRIBUTES,
});

/** @type {Grammar} */
export const DIVS = {
  scopeName: 'div.pandoc.injection',
  injectionSelector: inMarkdown({ except: ['meta.paragraph', ...INSIDE] }),
  patterns: [fence(MARGIN), openFence(MARGIN)],
};

/** @type {Grammar} */
export const DIVS_INSIDE = {
  scopeName: 'div.inside.pandoc.injection',
  injectionSelector: inMarkdown({
    scopes: INSIDE,
    except: ['meta.paragraph'],
  }),
  patterns: [fence(INSIDE_MARGIN), openFence(INSIDE_MARGIN)],
};
