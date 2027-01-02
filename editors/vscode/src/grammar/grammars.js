// The extension's grammars, each a file VS Code adds to one it has already.

import { IN_MARKDOWN, IN_YAML } from './annotations.js';
import { CODE_BLOCKS } from './markup/code-blocks.js';
import { DIVS, DIVS_INSIDE } from './markup/divs.js';
import { CLOSED_HEADINGS, HEADINGS } from './markup/headings.js';
import { HTML, HTML_CODE } from './markup/html.js';
import { INLINE } from './markup/inline.js';
import { NOTES } from './markup/notes.js';
import { RAW_BLOCKS } from './markup/raw.js';
import { TEXT } from './markup/text.js';

/** @typedef {import('./types.js').Grammar} Grammar */

/**
 * Each grammar by the name of its file, and the grammars it adds to.
 *
 * @type {Record<string, {grammar: Grammar, into: string[]}>}
 */
export const GRAMMARS = {
  divs: { grammar: DIVS, into: ['text.html.markdown'] },
  'divs-inside': { grammar: DIVS_INSIDE, into: ['text.html.markdown'] },
  'code-blocks': { grammar: CODE_BLOCKS, into: ['text.html.markdown'] },
  'closed-headings': { grammar: CLOSED_HEADINGS, into: ['text.html.markdown'] },
  headings: { grammar: HEADINGS, into: ['text.html.markdown'] },
  notes: { grammar: NOTES, into: ['text.html.markdown'] },
  inline: { grammar: INLINE, into: ['text.html.markdown'] },
  html: { grammar: HTML, into: ['text.html.markdown'] },
  'html-code': { grammar: HTML_CODE, into: ['text.html.markdown'] },
  'raw-blocks': { grammar: RAW_BLOCKS, into: ['text.html.markdown'] },
  text: { grammar: TEXT, into: ['text.html.markdown'] },
  'annotations-markdown': {
    grammar: IN_MARKDOWN,
    into: ['text.html.markdown'],
  },
  'annotations-yaml': {
    grammar: IN_YAML,
    into: ['source.yaml', 'text.html.markdown'],
  },
};
