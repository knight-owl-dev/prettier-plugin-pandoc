// Fuzz pandoc-lint's reading of a div's opener against pandoc-parser's: random
// openers (`generators/openers.mjs`), each kind held to one thing, which
// `checks/lint.mjs` says.
//
//   node tools/fuzz/lint.mjs [KIND] [N] [SEED] [SHOW]
//
// KIND: fragments, slips, swallowed, quotes, blocks, or all (default).

import { args, load } from '../lib/run.mjs';
import { random, recordOf } from './cases.mjs';
import { LintChecks } from './checks/lint.mjs';
import * as openers from './generators/openers.mjs';
import { finderOf, linterOf, readerOf } from './subject.mjs';

/** @typedef {keyof typeof openers} Kind */

const { kind, n, seed, show } = args({
  kind: 'all',
  n: '30000',
  seed: '1',
  show: '4',
});
const KINDS = { ...openers };
const names = /** @type {Kind[]} */ (Object.keys(KINDS));
const kinds = names.filter((name) => kind === 'all' || kind === name);
if (kinds.length === 0) {
  console.error(`KIND is one of ${names.join(', ')}, all`);
  process.exit(2);
}

const parser = await load('packages/pandoc-parser/src/index.js');
const module = await load('packages/pandoc-lint/src/index.js');
const misreads = await load('packages/pandoc-lint/src/misreads.js');
const reader = readerOf(parser);
const checks = new LintChecks({
  ...reader,
  ...linterOf(module),
  ...finderOf(misreads, reader),
  RULES: module.RULES,
  attributesEnd: parser.attributesEnd,
});

/**
 * Run a kind's cases.
 *
 * @param {Kind} name
 * @returns {boolean} Whether any failed.
 */
function run(name) {
  const r = random(Number(seed));
  const record = recordOf(`lint-${name}`, 'lint', { seed, show });
  for (let k = 0; k < Number(n); k++) {
    const opener = KINDS[name](r);
    record.add({ doc: opener.doc, tabStop: 4 }, checks.verdict(name, opener));
  }
  return record.summary().size > 0;
}

process.exitCode = kinds.map(run).some(Boolean) ? 1 : 0;
