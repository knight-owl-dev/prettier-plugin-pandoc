// Skylighting's syntaxes looked up by file name.
//
// Ported from skylighting-core's `Skylighting.Core`: the lookups by
// extension. The syntaxes are `syntaxes.js`.

import { SYNTAXES } from './syntaxes.js';

/**
 * The names of the syntaxes for a file extension, its dot optional and its
 * case ignored, in the syntax map's order: those with `*.ext` itself among
 * their globs, as Skylighting indexes them.
 *
 * @see Skylighting.Core.syntaxesByExtension
 * @param {string} ext
 * @returns {string[]}
 */
export function syntaxesByExtension(ext) {
  const glob = (ext.startsWith('.') ? `*${ext}` : `*.${ext}`).toLowerCase();
  return SYNTAXES.filter(([, globs]) => globs.includes(glob)).map(
    ([name]) => name,
  );
}
