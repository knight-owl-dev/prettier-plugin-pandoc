// The package's public API, for others to build on: what is exported here is a
// promise, kept when Pandoc changes. Export the least its users need, and list
// it in the README. The ported parsers are internal, as they change with Pandoc:
// what a user needs of one is a function of our own around it, in
// `markdown/queries.js`.

/** @typedef {import('./ast/nodes.js').Attr} Attr */
/** @typedef {import('./ast/nodes.js').Content} Content */
/** @typedef {import('./ast/nodes.js').Node} Node */

export { withoutSpans, withPositions } from './ast/document.js';
export { PandocError, PandocMacroLoop, PandocParseError } from './error.js';
export { readLaTeX } from './latex/reader.js';
export { readMarkdown } from './markdown/index.js';
export {
  attributesEnd,
  continuesParagraph,
  editorPositions,
  fencedCodeEnd,
} from './markdown/queries.js';
export { DEFAULT_TAB_STOP } from './options.js';
export { toSources } from './sources.js';
