// What is in a block of text: one grammar, as each that VS Code adds costs time on
// every line.

import { RAW_INLINE } from './raw.js';
import { SPANS } from './spans.js';
import { IN_TEXT, inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */

/**
 * Raw TeX and code, and spans. Only in a block VS Code has started: its rule for a
 * paragraph needs the line's start, which a bracket matched there would take. So a
 * line that starts with HTML, which is no paragraph to it, keeps VS Code's.
 *
 * @type {Grammar}
 */
export const TEXT = {
  scopeName: 'text.pandoc.injection',
  injectionSelector: inMarkdown({ scopes: IN_TEXT }),
  patterns: [...RAW_INLINE, ...SPANS],
};
