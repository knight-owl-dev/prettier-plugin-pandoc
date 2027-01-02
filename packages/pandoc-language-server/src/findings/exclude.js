// The config's `exclude`: paths, folders and globs, from the project's root.

import { posix } from 'node:path';

/**
 * Whether `path` is one of `exclude`'s: a path, a folder or a glob.
 *
 * @param {string} path
 * @param {string[]} exclude
 * @returns {boolean}
 */
export const isExcluded = (path, exclude) =>
  exclude.some((pattern) => {
    const written = posix.normalize(pattern).replace(/\/$/, '');
    if (written === '.') return true;
    // As written first: a name may have a glob's brackets.
    if (`${path}/`.startsWith(`${written}/`)) return true;
    return (
      isMatch(path, written) || isMatch(withoutDots(path), withoutDots(written))
    );
  });

/**
 * Whether a glob matches `path`, or a folder it is in.
 *
 * @param {string} path
 * @param {string} glob
 * @returns {boolean}
 */
const isMatch = (path, glob) =>
  posix.matchesGlob(path, glob) || posix.matchesGlob(path, `${glob}/**`);

/**
 * A path or a glob with another character for the dot a name starts with, which
 * `*` and `**` would pass over, as in `.github/` or `../`.
 *
 * @param {string} path
 * @returns {string}
 */
const withoutDots = (path) => path.replace(/(?<=^|\/)\./g, '\0');
