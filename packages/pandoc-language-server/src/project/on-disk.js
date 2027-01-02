// How a path is spelled on disk. macOS and Windows find a file by its name in any
// letter case, where Linux, often a build's, doesn't.

import { readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

/**
 * The path `written` in a file of `folder` as its folders list it, where that
 * differs in letter case alone; null where it doesn't, or where there is no such
 * file. A link counts by its own name.
 *
 * @param {string} folder
 * @param {string} written
 * @returns {string | null}
 */
export function otherCaseOnDisk(folder, written) {
  const names = relative(folder, resolve(folder, written)).split(sep);
  /** @type {string[]} */
  const listed = [];
  for (const name of names) {
    const found = nameIn(join(folder, ...listed), name);
    if (found === null) return null;
    listed.push(found);
  }
  return listed.join(sep) === names.join(sep) ? null : listed.join('/');
}

/**
 * `name` as `folder` lists it: as written if it is there, or in another letter
 * case; null where it is in neither.
 *
 * @param {string} folder
 * @param {string} name
 * @returns {string | null}
 */
function nameIn(folder, name) {
  if (name === '..') return name;
  const names = namesIn(folder);
  if (names.includes(name)) return name;
  const lower = name.toLowerCase();
  return names.find((other) => other.toLowerCase() === lower) ?? null;
}

/**
 * The names in a folder; none where it can't be read.
 *
 * @param {string} folder
 * @returns {string[]}
 */
function namesIn(folder) {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}
