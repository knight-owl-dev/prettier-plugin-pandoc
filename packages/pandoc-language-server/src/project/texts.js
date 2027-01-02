// The texts of files: an open one's as the editor has it, saved or not, any
// other's as it is on disk.

import { readFileSync, statSync } from 'node:fs';
import { decode } from '@knight-owl-llc/pandoc-lint';

/**
 * A file's text, and where its bytes stop being UTF-8, as `decode` says; or why
 * there is none.
 *
 * @typedef {{text: string, notUtf8?: number} | {problem: string}} Reading
 */

/**
 * Reads the text of the file at a path.
 *
 * @typedef {(path: string) => Reading} ReadText
 */

/**
 * A reader of files that takes an open one's text from the editor.
 *
 * @param {(path: string) => string | undefined} openText
 * @returns {ReadText}
 */
export const textsOver = (openText) => (path) => {
  const text = openText(path);
  return text === undefined ? onDisk(path) : { text, ...flawOf(path, text) };
};

/**
 * `readText`, and the paths it has been asked for.
 *
 * @param {ReadText} readText
 * @returns {{readText: ReadText, reads: Set<string>}}
 */
export function noting(readText) {
  /** @type {Set<string>} */
  const reads = new Set();
  return {
    reads,
    readText(path) {
      reads.add(path);
      return readText(path);
    },
  };
}

// What an editor shows for a byte that is not UTF-8.
const REPLACEMENT = '\ufffd';

/**
 * Where an open file, as it was last saved, stops being UTF-8: the first byte the
 * editor replaced, or, as it may read another encoding, the file's start.
 *
 * @param {string} path
 * @param {string} text In the editor.
 * @returns {{notUtf8?: number}}
 */
function flawOf(path, text) {
  const saved = onDisk(path);
  if ('problem' in saved || saved.notUtf8 === undefined) return {};
  return { notUtf8: Math.max(text.indexOf(REPLACEMENT), 0) };
}

/**
 * The text of a file on disk, a byte order mark left out, as an editor's offsets
 * leave it.
 *
 * @param {string} path
 * @returns {Reading}
 */
function onDisk(path) {
  try {
    // A device may never end.
    if (!statSync(path).isFile()) return { problem: 'not a file' };
    const { text, notUtf8 } = decode(readFileSync(path));
    return { text: text.replace(/^\ufeff/, ''), notUtf8 };
  } catch (e) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (e);
    return { problem: code === 'ENOENT' ? 'no such file' : message };
  }
}
