// A file that lists a project's chapters, one path to a line.

/** @typedef {import('./config.js').Named} Named */

/**
 * The paths in `text`, in order: blank lines and lines starting with `#` are
 * skipped.
 *
 * @param {string} text
 * @returns {Named[]}
 */
export function chaptersIn(text) {
  return [...text.matchAll(/^.*$/gm)].flatMap(({ 0: line, index }) => {
    const path = line.trim();
    if (path === '' || path.startsWith('#')) return [];
    const start = index + line.indexOf(path);
    return [{ path, start, end: start + path.length }];
  });
}
