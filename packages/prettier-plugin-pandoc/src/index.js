// A prettier plugin that formats Pandoc markdown without changing what Pandoc
// reads.
//
// @knight-owl-llc/pandoc-parser reads the document as Pandoc does; the
// printer takes structure from that AST and text from the source each node
// spans, so the author's syntax survives what the AST drops. The output is
// read again, and what reads differently prints as written (check.js).

// @ts-nocheck

import { DEFAULT_TAB_STOP } from '@knight-owl-llc/pandoc-parser';
import { parse } from './parse.js';
import { embed, print } from './print.js';

/** @typedef {import('./wrap.js').Node} Node */
/** @typedef {import('./parse.js').Root} Root */

/**
 * What prettier runs a plugin with: its own options and the plugin's, which its
 * types leave out.
 *
 * @typedef {import('./wrap.js').Options} Options
 */

const AST_FORMAT = 'pandoc';

/**
 * Match what the documents are built with: every indentation rule follows it.
 *
 * @type {import('prettier').SupportOptions}
 */
export const options = {
  pandocTabStop: {
    type: 'int',
    category: 'Pandoc',
    default: DEFAULT_TAB_STOP,
    description:
      "Pandoc's --tab-stop: the columns a tab advances to, and the indentation that makes code.",
    range: { start: 1, end: Number.POSITIVE_INFINITY, step: 1 },
  },
};

/**
 * Where a node starts in the source, for prettier.
 *
 * @param {Node | Root} node
 * @returns {number}
 */
const locStart = (node) => node.start;

/**
 * Where a node ends in the source, for prettier.
 *
 * @param {Node | Root} node
 * @returns {number}
 */
const locEnd = (node) => node.end;

/**
 * The plugin's parser: prettier's own name for Markdown, so it takes its place.
 *
 * @type {Record<string, import('prettier').Parser>}
 */
export const parsers = {
  markdown: {
    parse: (text, options) => parse(text, /** @type {Options} */ (options)),
    astFormat: AST_FORMAT,
    locStart,
    locEnd,
  },
};

/**
 * The plugin's printer, by the format its parser names.
 *
 * @type {Record<string, import('prettier').Printer>}
 */
export const printers = {
  [AST_FORMAT]: {
    print,
    embed: (path, options) => embed(path, /** @type {Options} */ (options)),
    getVisitorKeys: () => [],
  },
};

export default { options, parsers, printers };
