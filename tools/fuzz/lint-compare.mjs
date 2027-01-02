// Where pandoc-lint's findings differ from those of the version at BASE, a
// baseline worktree: on random openers (`generators/openers.mjs`), and on pieces
// of the corpus (`generators/pieces.mjs`). Exits 1 on a crash alone: a difference
// may be meant.
//
//   BASE=<root> node tools/fuzz/lint-compare.mjs [N] [SEED] [SHOW]

import { corpusOf } from '../lib/corpus.mjs';
import { args, baseRoot, load, ROOT } from '../lib/run.mjs';
import { random, recordOf } from './cases.mjs';
import { compareCheck } from './checks/lint-compare.mjs';
import * as openers from './generators/openers.mjs';
import { piece } from './generators/pieces.mjs';
import { linterOf } from './subject.mjs';

/** @typedef {import('./cases.mjs').Random} Random */

const { n, seed, show } = args({ n: '30000', seed: '1', show: '4' });
const LINT = 'packages/pandoc-lint/src/index.js';
const check = compareCheck(
  linterOf(await load(LINT, baseRoot())),
  linterOf(await load(LINT)),
);
const corpus = corpusOf(ROOT).map(({ text }) => text);

/**
 * What is drawn to lint, by name.
 *
 * @type {Record<string, (r: Random) => {doc: string}>}
 */
const DRAWN = { ...openers, corpus: (r) => piece(corpus, r) };

/**
 * Lint what `draw` gives with both versions.
 *
 * @param {string} name
 * @param {(r: Random) => {doc: string}} draw
 * @returns {boolean} Whether this version crashed.
 */
function compare(name, draw) {
  const r = random(Number(seed));
  const record = recordOf(`lint-compare-${name}`, 'lint', { seed, show });
  for (let k = 0; k < Number(n); k++) {
    const { doc } = draw(r);
    record.add({ doc, tabStop: 4 }, check({ doc }));
  }
  return record.summary('no differences').has('throw');
}

const crashed = Object.entries(DRAWN).map(([name, draw]) =>
  compare(name, draw),
);
process.exitCode = crashed.some(Boolean) ? 1 : 0;
