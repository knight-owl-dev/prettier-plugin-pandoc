// Parsing: Pandoc's read of the document, at the tab stop it is built with.

import {
  editorPositions,
  PandocParseError,
  readMarkdown,
} from '@knight-owl-llc/pandoc-parser';

/**
 * The document as prettier prints it: Pandoc's read, its reference definitions,
 * and the span of the whole text.
 *
 * @typedef {object} Root
 * @property {Record<string, unknown>} meta
 * @property {import('./wrap.js').Node[]} blocks
 * @property {import('./references.js').Definition[]} definitions
 * @property {number} start
 * @property {number} end
 */

/**
 * The document as Pandoc reads it, spanning the whole text. Where Pandoc
 * fails to read it, the error carries prettier's `loc`, which prettier
 * frames.
 *
 * @param {string} text
 * @param {{pandocTabStop: number}} options
 * @returns {Root}
 */
export function parse(text, options) {
  let read;
  try {
    read = readMarkdown(text, { tabStop: options.pandocTabStop });
  } catch (e) {
    if (e instanceof PandocParseError) {
      const at = editorPositions(text);
      Object.assign(e, { loc: { start: at(e.start), end: at(e.end) } });
    }
    throw e;
  }
  // A spread leaves out what the read keeps from Pandoc's JSON.
  return { ...read, definitions: read.definitions, start: 0, end: text.length };
}
