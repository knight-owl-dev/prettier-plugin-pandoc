// The files a run reads, and the one it writes its tree to. They are told
// apart once open: links, letter case and `/dev/stdin` spell one file many
// ways.

// @ts-nocheck

import {
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  openSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { decode } from '../encoding.js';
import { CliError } from './error.js';

/**
 * A file read, and its identity, to tell the tree's file from it.
 *
 * @typedef {object} Input
 * @property {string} path
 * @property {string} text
 * @property {number} [notUtf8] As `decode` gives it.
 * @property {import('node:fs').BigIntStats} stat
 */

/**
 * The file at `path`, read. A `CliError` where it cannot be, or is binary.
 *
 * @param {string} path
 * @returns {Input}
 */
export function readInput(path) {
  return attempt('read', path, () => {
    const fd = openSync(path, 'r');
    try {
      return { path, ...decode(readFileSync(fd)), stat: statOf(fd) };
    } finally {
      closeSync(fd);
    }
  });
}

/**
 * Open the file at `path` for the tree of `inputs`, and empty it: an earlier
 * run's tree would pass for this run's. A `CliError`, the file as it was,
 * where writing it would lose an input or mix with the messages.
 *
 * @param {string} path
 * @param {Input[]} inputs
 * @returns {(tree: import('../index.js').Tree) => void} Writes the tree there.
 */
export function openTree(path, inputs) {
  const refuseInput = (file) => {
    if (inputs.some(({ stat }) => isSame(file, stat))) {
      throw new CliError('--tree names an input');
    }
  };
  // Before it is opened too: opened to write, a hard link in a Docker image's
  // layer becomes a file of its own.
  const found = attempt('write', path, () =>
    statSync(path, { bigint: true, throwIfNoEntry: false }),
  );
  if (found) refuseInput(found);
  const fd = attempt('write', path, () =>
    openSync(path, constants.O_WRONLY | constants.O_CREAT),
  );
  const file = statOf(fd);
  if ([1, 2].some((stream) => isSame(file, statOf(stream)))) {
    throw new CliError(
      '--tree names standard output or error, where messages go',
    );
  }
  refuseInput(file);
  if (file.isFile()) attempt('write', path, () => ftruncateSync(fd));
  return (tree) =>
    attempt('write', path, () =>
      writeFileSync(fd, `${JSON.stringify(tree)}\n`),
    );
}

/**
 * An open file's identity, its numbers exact.
 *
 * @param {number} fd
 * @returns {import('node:fs').BigIntStats}
 */
const statOf = (fd) => fstatSync(fd, { bigint: true });

/**
 * Whether two are one file.
 *
 * @param {import('node:fs').BigIntStats} a
 * @param {import('node:fs').BigIntStats} b
 * @returns {boolean}
 */
const isSame = (a, b) => a.dev === b.dev && a.ino === b.ino;

/**
 * What `act` gives, a step in reading or writing the file at `path`; a
 * `CliError` where it throws.
 *
 * @template T
 * @param {'read' | 'write'} what
 * @param {string} path
 * @param {() => T} act
 * @returns {T}
 */
function attempt(what, path, act) {
  try {
    return act();
  } catch (e) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (e);
    throw new CliError(`cannot ${what} ${path}: ${code ?? message}`);
  }
}
