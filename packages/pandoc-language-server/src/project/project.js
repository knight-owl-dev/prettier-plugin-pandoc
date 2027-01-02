// A project: the folder its config is in, the manuscripts there to read, and the
// mistakes in its own files.

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { chaptersIn } from './chapters.js';
import { CONFIG, readConfig } from './config.js';
import { otherCaseOnDisk } from './on-disk.js';

/** @typedef {import('./config.js').Config} Config */
/** @typedef {import('./config.js').Mistake} Mistake */
/** @typedef {import('./config.js').Named} Named */
/** @typedef {import('./texts.js').ReadText} ReadText */

/**
 * A file of a manuscript: its path, absolute, and its text.
 *
 * @typedef {{path: string, text: string, notUtf8?: number}} Chapter
 */

/**
 * One of the project's own files, which a mistake in it is added to.
 *
 * @typedef {{path: string, text: string, mistakes: Mistake[]}} OwnFile
 */

/**
 * A project as it is now.
 *
 * @typedef {object} Project
 * @property {string} root
 * @property {Chapter[][]} manuscripts Each read as one document.
 * @property {Config['exclude']} exclude
 * @property {Config['diagnostics']} diagnostics
 * @property {OwnFile[]} own The config, and the file that lists the chapters.
 */

/**
 * The root of the project the file at `path` is in: the nearest folder above it
 * with a config. Null where none has one.
 *
 * @param {string} path
 * @returns {string | null}
 */
export function rootOf(path) {
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    if (hasConfig(folder)) return folder;
    if (folder === dirname(folder)) return null;
  }
}

/**
 * Whether a folder has a config on disk. One deleted may still be open.
 *
 * @param {string} folder
 * @returns {boolean}
 */
const hasConfig = (folder) => existsSync(join(folder, CONFIG));

/**
 * The project at `root`, read; null where it has no config to read.
 *
 * @param {string} root
 * @param {ReadText} readText
 * @param {string[]} open The Markdown files open in it, which stand alone where
 *   the config names no chapters.
 * @returns {Project | null}
 */
export function readProject(root, readText, open) {
  if (!hasConfig(root)) return null;
  const path = join(root, CONFIG);
  const reading = readText(path);
  if ('problem' in reading) return null;
  const { files, exclude, diagnostics, mistakes } = readConfig(reading.text);
  const config = { path, text: reading.text, mistakes };
  const rest = { root, exclude, diagnostics };
  if (files === null) {
    const manuscripts = open.map((file) => chapterAt(file, readText));
    return { ...rest, manuscripts, own: [config] };
  }
  const list = Array.isArray(files)
    ? { file: config, names: files }
    : listAt(files, config, readText);
  return {
    ...rest,
    manuscripts: [chaptersOf(list, readText)],
    own: list.file === config ? [config] : [config, list.file],
  };
}

/**
 * The chapters' names, and the file that has them.
 *
 * @typedef {{file: OwnFile, names: Named[]}} List
 */

/**
 * The list in the file `named` names; no names where it can't be read, which is a
 * mistake in the config.
 *
 * @param {Named} named
 * @param {OwnFile} config
 * @param {ReadText} readText
 * @returns {List}
 */
function listAt(named, config, readText) {
  const file = fileNamed(named, config, readText);
  if (!file) return { file: config, names: [] };
  const { path, text } = file;
  return { file: { path, text, mistakes: [] }, names: chaptersIn(text) };
}

/**
 * The chapters a list names, those that can be read.
 *
 * @param {List} list
 * @param {ReadText} readText
 * @returns {Chapter[]}
 */
const chaptersOf = ({ file, names }, readText) =>
  names.flatMap((named) => fileNamed(named, file, readText) ?? []);

/**
 * The file that `named` names in `file`; null where it can't be read, which is a
 * mistake in `file`. In another letter case than the disk's it can't be, as on
 * Linux: the editor has the file under its own name.
 *
 * @param {Named} named
 * @param {OwnFile} file
 * @param {ReadText} readText
 * @returns {Chapter | null}
 */
function fileNamed(named, file, readText) {
  const folder = dirname(file.path);
  const path = resolve(folder, named.path);
  // Read whatever its letter case: a path that was read is watched, for when the
  // file is there.
  const reading = readText(path);
  const onDisk = otherCaseOnDisk(folder, named.path);
  if (onDisk !== null) {
    file.mistakes.push(missing(named, `on disk this is ${onDisk}`));
    return null;
  }
  if ('problem' in reading) {
    file.mistakes.push(missing(named, reading.problem));
    return null;
  }
  return { path, ...reading };
}

/**
 * The file at `path` as a manuscript of its own; an empty one where it can't be
 * read.
 *
 * @param {string} path
 * @param {ReadText} readText
 * @returns {Chapter[]}
 */
function chapterAt(path, readText) {
  const reading = readText(path);
  return 'problem' in reading ? [] : [{ path, ...reading }];
}

/**
 * The mistake of naming a file that can't be read.
 *
 * @param {Named} named
 * @param {string} problem
 * @returns {Mistake}
 */
const missing = ({ path, start, end }, problem) => ({
  start,
  end,
  message: `cannot read ${path}: ${problem}`,
  severity: 'error',
});
