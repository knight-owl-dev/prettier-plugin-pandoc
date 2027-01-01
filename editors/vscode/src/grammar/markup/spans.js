// A span's brackets, and what has brackets like one: TeX's arguments.

import { pattern } from '../pattern.js';
import { START } from './attributes.js';
import { CLOSES_BRACKET, ESCAPE } from './escapes.js';
import { MARK } from './notes.js';
import { inMarkdown } from './where.js';

/** @typedef {import('../types.js').Grammar} Grammar */
/** @typedef {import('../types.js').Rule} Rule */

// A block of text VS Code has started. One that starts with HTML is none to it.
const IN_TEXT = 'meta.paragraph | markup.heading | markup.table';

// Arguments of a TeX command.
const OPTION = String.raw`\[[^\[\]]{0,200}\]`;
const ARGUMENT = String.raw`\{[^{}]{0,200}\}`;
const DEFINITION = String.raw`\\(?:(?:re)?new|provide|declare)[a-z]{0,40}\*?`;

/**
 * A TeX command up to the braces after an optional argument, which hold another
 * argument: `\cite[p. 1]{smith}`, or a definition, `\newcommand{\x}[1]{#1}`. It has
 * no color: with it matched, those braces aren't taken for attributes. After any
 * other command's braces Pandoc reads a span: `\index{a}[a]{.term}`.
 *
 * @type {Rule}
 */
const TEX = {
  match: pattern`
    (?:
      \\[A-Za-z]{1,40}\*?(?:${OPTION}){1,9}
      |(?i:${DEFINITION})(?:${ARGUMENT}|${OPTION}){1,9}(?<=\])
    )\{
  `,
};

// Text in brackets, with other brackets in it three deep.
const PLAIN = String.raw`[^\[\]\\]|\\.`;
const TEXT = [1, 2, 3].reduce(
  (inner) => pattern`(?:${PLAIN}|\[${inner}\])*+`,
  pattern`(?:${PLAIN})*+`,
);

/**
 * A span's brackets, and TeX's, which are no span's. VS Code takes a span of one
 * word for a link; with its bracket matched here, the text is text. Only in a block
 * VS Code has started: its rule for a paragraph needs the line's start, which a
 * bracket matched there would take. So a line that starts with HTML, which is no
 * paragraph to it, keeps VS Code's.
 *
 * @type {Grammar}
 */
export const SPANS = {
  scopeName: 'span.pandoc.injection',
  injectionSelector: inMarkdown({
    scope: `(${IN_TEXT})`,
  }),
  patterns: [
    TEX,
    {
      match: pattern`\[(?!${MARK}\])(?=${TEXT}\]${START})(?<!${ESCAPE}\[)`,
      name: 'punctuation.definition.span.begin.pandoc',
    },
    // What is ahead goes first: most brackets end there, and looking behind is slow.
    {
      match: pattern`\](?=${START})${CLOSES_BRACKET}`,
      name: 'punctuation.definition.span.end.pandoc',
    },
  ],
};
