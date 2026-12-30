// The port's `@see` tags: which Haskell definition each function ports.

import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { files } from './haskell.mjs';
import { ROOT } from './run.mjs';

export const PORT = join(ROOT, 'packages/pandoc-parser');

/**
 * An `@see` tag: where it is, and what follows it on its line.
 *
 * @typedef {{where: string, target: string}} Citation
 */

/**
 * The port's `@see` tags.
 *
 * @returns {Citation[]}
 */
export const citations = () =>
  files(join(PORT, 'src'), ['.js']).flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line, k) => {
        const target = /^\s*(?:\/\*)?\*+\s*@see\s+(.*?)\s*(?:\*\/)?$/.exec(
          line,
        );
        const where = `${relative(ROOT, path)}:${k + 1}`;
        return target === null ? [] : [{ where, target: target[1] }];
      }),
  );

/**
 * What a target names: in brackets where TypeScript would misread it,
 * `[renderTags']`.
 *
 * @param {string} target
 * @returns {string}
 */
export const citedIn = (target) =>
  target.split(/\s/)[0].replace(/^\[(.*)\]$/, '$1');

/**
 * A cited name's module and the name in it; null where it has none.
 *
 * @param {string} cited
 * @returns {[string, string] | null}
 */
export function splitCited(cited) {
  const m = /^((?:[A-Z]\w*\.)*[A-Z]\w*)\.(\S+)$/.exec(cited);
  return m && [m[1], m[2]];
}
