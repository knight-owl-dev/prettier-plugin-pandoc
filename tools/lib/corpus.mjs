// The plugin's corpus, which several tools read.

import { readdirSync, readFileSync } from 'node:fs';

/**
 * The documents in the corpus of the repo at `root`, each named by its path in
 * the corpus. A README there is about the corpus, and not in it.
 *
 * @param {string} root
 * @returns {{name: string, text: string}[]}
 */
export function corpusOf(root) {
  const dir = `${root}/packages/prettier-plugin-pandoc/test/corpus`;
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md') && !name.endsWith('README.md'))
    .map((name) => ({ name, text: readFileSync(`${dir}/${name}`, 'utf8') }));
}
