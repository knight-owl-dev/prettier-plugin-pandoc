// The checks of the version at ROOT that a document alone is enough for, by the
// name a failure is kept under, for `shrink.mjs` to ask again. `lint.mjs` has
// others, for openers drawn with what they mean.

import { load } from '../../lib/run.mjs';
import { linterOf, printerOf, readerOf } from '../subject.mjs';
import { crashCheck } from './lint.mjs';
import { parserCheck } from './parser.mjs';
import { printCheck } from './print.mjs';
import { verdictsOn } from './verdict.mjs';

/**
 * A check on many cases, a verdict for each.
 *
 * @typedef {(cases: import('../cases.mjs').Case[]) => Promise<import('./verdict.mjs').Verdict[]>} CheckAll
 */

/**
 * How each check is made.
 *
 * @type {Record<string, () => Promise<CheckAll>>}
 */
const CHECKS = {
  async print() {
    const plugin = await load('packages/prettier-plugin-pandoc/src/index.js');
    const check = await printCheck(printerOf(plugin.default));
    return (cases) => verdictsOn(check, cases);
  },
  async parser() {
    const parser = await load('packages/pandoc-parser/src/index.js');
    const check = parserCheck(readerOf(parser), {
      ...(await load('packages/pandoc-parser/test/helpers/spans.js')),
      ...(await load('packages/pandoc-parser/test/helpers/log.js')),
    });
    return (cases) => verdictsOn(check, cases);
  },
  async lint() {
    const check = crashCheck(
      linterOf(await load('packages/pandoc-lint/src/index.js')),
    );
    return async (cases) => cases.map(check);
  },
};

/**
 * The check named `name`.
 *
 * @param {string} name
 * @returns {Promise<CheckAll>}
 */
export const checkOf = (name) => CHECKS[name]();
