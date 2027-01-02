// Where Pandoc's markup may be in Markdown: the selector its grammars share.

import { inMarkdownBut } from '../selector.js';

/** The scope of a `<pre>` or the like: what is in it is text. */
export const HTML_VERBATIM = 'meta.html.verbatim.pandoc';

/** A block of text VS Code has started. One that starts with HTML is none to it. */
export const IN_TEXT = ['meta.paragraph', 'markup.heading', 'markup.table'];

// What holds no markup of Pandoc's, or has been colored already.
const NOT_MARKUP = [
  HTML_VERBATIM,
  'comment',
  'markup.fenced_code',
  'markup.inline.raw',
  'markup.math',
  'markup.raw',
  'meta.attributes.pandoc',
  'meta.div.fence.pandoc',
  'meta.embedded',
  'meta.tag',
];

/**
 * Where there may be markup: anywhere in Markdown, or in one of `scopes`, but for
 * `except`.
 *
 * @param {{scopes?: string[], except?: string[]}} [where]
 * @returns {string}
 */
export const inMarkdown = ({ scopes, except = [] } = {}) =>
  inMarkdownBut({ scopes, except: [...except, ...NOT_MARKUP] });
