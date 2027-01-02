// The comments in a text, by line, each line with where it is in the source.

import { markdownComments } from './comments/markdown.js';
import { yamlComments } from './comments/yaml.js';

/**
 * A line of a comment, without the marks that make it one, and the offset of
 * its first character in the source. `isBesideMark` where it starts after `<!--`,
 * not at an indent of its own.
 *
 * @typedef {{text: string, at: number, isBesideMark?: boolean}} Line
 */

/**
 * A comment: its lines, and where it is when they have no place of their own, as
 * in metadata, which Pandoc reads apart from the source.
 *
 * @typedef {{lines: Line[], at?: number}} Comment
 */

/**
 * The comments in `text`, in order. Throws `pandoc-parser`'s `PandocParseError`
 * where Pandoc can't read the Markdown.
 *
 * @param {string} text
 * @param {{format?: 'markdown' | 'yaml', tabStop?: number}} [options]
 * @returns {Comment[]}
 */
export const readComments = (text, { format = 'markdown', tabStop } = {}) =>
  format === 'yaml' ? yamlComments(text) : markdownComments(text, { tabStop });
