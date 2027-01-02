// Fuzz the plugin against Pandoc: random Markdown
// (`generators/documents.mjs`) at random tab stops, tab widths, widths and
// `proseWrap`. `checks/print.mjs` says what must hold.
//
//   node tools/fuzz/print.mjs [N] [SEED] [SHOW]

import { args } from '../lib/run.mjs';
import { random, recordOf } from './cases.mjs';
import { checkOf } from './checks/index.mjs';
import { markdown } from './generators/documents.mjs';

const { n, seed, show } = args({ n: '1500', seed: '1', show: '4' });
const r = random(Number(seed));
/** @type {import('./cases.mjs').Case[]} */
const cases = Array.from({ length: Number(n) }, () => {
  const { pick } = r;
  return {
    doc: markdown(r),
    tabStop: pick([2, 4, 8]),
    tabWidth: pick([2, 4, 8]),
    proseWrap: pick(['always', 'always', 'never', 'preserve']),
    printWidth: pick([10, 20, 40, 80]),
    embeddedLanguageFormatting: pick(['auto', 'off']),
  };
});

const check = await checkOf('print');
const record = recordOf('print', 'print', { seed, show });
for (const [k, verdict] of (await check(cases)).entries()) {
  record.add(cases[k], verdict);
}
process.exitCode = record.summary().size > 0 ? 1 : 0;
