// Shrink a fuzzer's failure to the smallest document that still fails the same
// way, by the check that found it.
//
//   node tools/fuzz/shrink.mjs CASES [LINE]
//
// CASES is a `.jsonl` file the fuzzers write; LINE picks its case (1 by
// default). Prints the shrunk case, a line `make shrink` takes again, and
// what fails.

import { readFileSync } from 'node:fs';
import { args } from '../lib/run.mjs';
import { checkOf } from './checks/index.mjs';
import { smallest } from './smallest.mjs';

const { file, line } = args({ file: '', line: '1' });
if (file === '') {
  console.error('usage: shrink.mjs CASES [LINE]');
  process.exit(2);
}
/** @type {import('./cases.mjs').Case & {kind: string, check: string}} */
const found = JSON.parse(
  readFileSync(file, 'utf8').split('\n').filter(Boolean)[Number(line) - 1],
);
// A hang takes 30 seconds a try. What a lint's opener was drawn to mean, or the
// version it is compared with, is not in its document.
const isLint = found.check === 'lint';
if (found.kind === 'hang' || (isLint && found.kind !== 'throw')) {
  console.error(`a ${found.kind} doesn't shrink: cut it by hand`);
  process.exit(2);
}
const check = await checkOf(found.check);
const shrunk = await smallest(
  found,
  async (c) => (await check([c]))[0].failures,
);
if (shrunk === null) {
  console.log('the case no longer fails');
} else {
  const { doc, failure } = shrunk;
  console.log(JSON.stringify({ ...found, doc }));
  console.log(`source  ${JSON.stringify(doc)}\n${failure.detail}`);
}
