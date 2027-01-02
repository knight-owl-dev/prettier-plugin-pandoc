// The package's public API: annotations read from a text, and the layers of a
// project's resolved into the classes it has. The syntax is SPEC.md's.

/** @typedef {import('./read/annotations.js').Annotations} Annotations */
/** @typedef {import('./read/declarations.js').Attribute} Attribute */
/** @typedef {import('./read/declarations.js').ClassDeclaration} ClassDeclaration */
/** @typedef {import('./read/comments.js').Comment} Comment */
/** @typedef {import('./read/declarations.js').ElementDeclaration} ElementDeclaration */
/** @typedef {import('./read/declarations.js').TypeDeclaration} TypeDeclaration */
/** @typedef {import('./read/annotations.js').Warning} Warning */
/** @typedef {import('./resolve/annotations.js').Resolved} Resolved */
/** @typedef {import('./resolve/layers.js').ResolvedClass} ResolvedClass */
/** @typedef {import('./types.js').Type} Type */

export { PANDOC } from './pandoc/annotations.js';
export { readAnnotations } from './read/annotations.js';
export { readComments } from './read/comments.js';
export { resolveAnnotations } from './resolve/annotations.js';
export { accepts } from './types.js';
