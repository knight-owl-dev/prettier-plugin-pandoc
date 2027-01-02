// A heading's attributes. Those of a heading underlined on the next line stay
// plain, as a grammar sees one line at a time.

import { pattern } from '../pattern.js';
import { attributes, BRACE, CLOSED, ON_LINE, OPEN } from './attributes.js';
import { ESCAPE } from './escapes.js';
import { inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */

const CLOSED_HEADING = 'meta.heading.closed.pandoc';

/**
 * A heading with braces before its closing `#`s, where they are text. VS Code's
 * rule cuts the line before the `#`s, so what is inside can't see them: this marks
 * the heading first.
 *
 * @type {Grammar}
 */
export const CLOSED_HEADINGS = {
  scopeName: 'heading.closed.pandoc.injection',
  injectionSelector: inMarkdown({
    except: ['markup.heading', 'meta.paragraph', CLOSED_HEADING],
  }),
  patterns: [
    {
      name: CLOSED_HEADING,
      begin: String.raw`(?:^|\G)(?=[ ]{0,3}#{1,6}[ \t].*\}[ \t]+#+[ \t]*$)`,
      end: '$',
      patterns: [{ include: 'text.html.markdown#heading' }],
    },
  ],
};

// What VS Code colors as a text of its own, whose end looks like the line's.
const PIECES = ['meta.link', 'meta.image', 'markup.strikethrough'];

/**
 * A heading's attributes, the last thing on its line.
 *
 * @type {Grammar}
 */
export const HEADINGS = {
  scopeName: 'heading.pandoc.injection',
  injectionSelector: inMarkdown({
    scopes: ['markup.heading'],
    except: [CLOSED_HEADING, ...PIECES],
  }),
  patterns: [
    attributes(
      pattern`(?<!${ESCAPE})(?=${CLOSED}\s*$|${OPEN})${BRACE}`,
      ON_LINE,
    ),
  ],
};
