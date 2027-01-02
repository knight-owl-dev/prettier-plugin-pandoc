// What every tool shares: its arguments, and the repo it runs against.

import { resolve } from 'node:path';

/**
 * The repo a tool reads code from: `ROOT` for a baseline worktree, else the
 * one it runs in.
 */
export const ROOT = resolve(
  process.env.ROOT ?? new URL('../..', import.meta.url).pathname,
);

/**
 * The root of the version a tool compares with: `BASE`, a baseline worktree.
 * Ends the tool where none is given.
 *
 * @returns {string}
 */
export function baseRoot() {
  const { BASE } = process.env;
  if (BASE === undefined) {
    console.error('BASE is the root of the version to compare with');
    process.exit(2);
  }
  return BASE;
}

/**
 * The modules the tools take from the repo under test, by path from its root.
 *
 * @typedef {{
 *   'packages/pandoc-lint/src/index.js': typeof import('../../packages/pandoc-lint/src/index.js'),
 *   'packages/pandoc-lint/src/misreads.js': typeof import('../../packages/pandoc-lint/src/misreads.js'),
 *   'packages/pandoc-parser/src/char.js': typeof import('../../packages/pandoc-parser/src/char.js'),
 *   'packages/pandoc-parser/src/core.js': typeof import('../../packages/pandoc-parser/src/core.js'),
 *   'packages/pandoc-parser/src/index.js': typeof import('../../packages/pandoc-parser/src/index.js'),
 *   'packages/pandoc-parser/test/helpers/log.js': typeof import('../../packages/pandoc-parser/test/helpers/log.js'),
 *   'packages/pandoc-parser/test/helpers/oracle.js': typeof import('../../packages/pandoc-parser/test/helpers/oracle.js'),
 *   'packages/pandoc-parser/test/helpers/spans.js': typeof import('../../packages/pandoc-parser/test/helpers/spans.js'),
 *   'packages/prettier-plugin-pandoc/src/index.js': typeof import('../../packages/prettier-plugin-pandoc/src/index.js'),
 * }} Modules
 */

/**
 * A module of the repo at `root`, the one under test by default.
 *
 * @template {keyof Modules} P
 * @param {P} path
 * @param {string} [root]
 * @returns {Promise<Modules[P]>}
 */
export const load = (path, root = ROOT) => import(resolve(root, path));

/**
 * The tool's positional arguments by name, each with its default.
 *
 * @param {Record<string, string>} defaults
 * @returns {Record<string, string>}
 */
export function args(defaults) {
  const given = process.argv.slice(2);
  return Object.fromEntries(
    Object.entries(defaults).map(([name, value], k) => [
      name,
      given[k] === undefined || given[k] === '' ? value : given[k],
    ]),
  );
}
