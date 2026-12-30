// Checks that a change to the repo's JavaScript is to its comments alone: each
// file that differs from REF parses to the same syntax tree, comments and
// positions aside. Prints the files that don't and exits 1. Runs in the
// ci-tools image.
//
//   node tools/comments-only.mjs [REF]

// @ts-nocheck

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { args } from './lib/run.mjs';
import { parse } from './lib/syntax.mjs';

const { ref } = args({ ref: 'main' });
// What a node holds besides the code: where it is, how it was written, and
// the comments beside it.
const ASIDE = new Set([
  '__contentEnd',
  'comments',
  'end',
  'errors',
  'extra',
  'innerComments',
  'leadingComments',
  'loc',
  'range',
  'start',
  'tokens',
  'trailingComments',
]);

/**
 * What Git prints for `args`, whoever owns the checkout: in the image on Linux,
 * another user.
 *
 * @param {string[]} args
 * @returns {string}
 */
const git = (args) =>
  execFileSync('git', ['-c', 'safe.directory=*', ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/**
 * A file's code as text that two files share when only comments and layout
 * tell them apart: its `#!` line, which the parser takes for a comment, and its
 * tree, without the parentheses it keeps only under a cast.
 *
 * @param {string} text
 * @param {string} path
 * @returns {string}
 */
const codeOf = (text, path) =>
  (text.match(/^#!.*/)?.[0] ?? '') +
  JSON.stringify(parse(text, path).program, (key, value) => {
    if (ASIDE.has(key)) return undefined;
    let node = value;
    while (node?.type === 'ParenthesizedExpression') node = node.expression;
    return typeof node === 'bigint' ? `${node}n` : node;
  });

const base = git(['merge-base', ref, 'HEAD']).trim();
// Git's diff leaves out a file not added yet.
const untracked = git(['ls-files', '-z', '--others', '--exclude-standard'])
  .split('\0')
  .map((path) => ['A', path]);
const changed = git(['diff', '-z', '--name-status', '--no-renames', base])
  .matchAll(/([A-Z])\0([^\0]+)\0/g)
  .map(([, status, path]) => [status, path])
  .toArray()
  .concat(untracked)
  .filter(([, path]) => /\.m?js$/.test(path));
let found = 0;
for (const [status, path] of changed) {
  const isSame =
    status === 'M' &&
    existsSync(path) &&
    codeOf(git(['show', `${base}:${path}`]), path) ===
      codeOf(readFileSync(path, 'utf8'), path);
  if (isSame) continue;
  found++;
  const why = { A: 'added', D: 'deleted' }[status] ?? 'its code changed';
  console.log(`${path}: ${why}`);
}
console.log(`${changed.length} files changed, ${found} in more than comments`);
process.exitCode = found > 0 ? 1 : 0;
