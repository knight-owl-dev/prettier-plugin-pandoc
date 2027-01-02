// A span's brackets.

import { between, pattern } from '../pattern.js';
import { START } from './attributes.js';
import { CLOSES_BRACKET, ESCAPE } from './escapes.js';
import { MARK } from './notes.js';

/** @typedef {import('../types.js').Rule} Rule */

/**
 * A span's brackets. VS Code takes a span of one word for a link; with its bracket
 * matched here, the text is text.
 *
 * @type {Rule[]}
 */
export const SPANS = [
  {
    match: pattern`\[(?!${MARK}\])(?=${between('[', ']')}\]${START})(?<!${ESCAPE}\[)`,
    name: 'punctuation.definition.span.begin.pandoc',
  },
  // What is ahead goes first: most brackets end there, and looking behind is slow.
  {
    match: pattern`\](?=${START})${CLOSES_BRACKET}`,
    name: 'punctuation.definition.span.end.pandoc',
  },
];
