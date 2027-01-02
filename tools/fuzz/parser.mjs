// Fuzz pandoc-parser against Pandoc: random documents of one kind
// (`generators/documents.mjs`), each read by both. `checks/parser.mjs` says what
// must hold.
//
//   node tools/fuzz/parser.mjs [KIND] [N] [SEED] [SHOW] [EXT]
//
// KIND: markdown, containers, raw-tex, yaml, yaml-keys, yaml-chars (Markdown, at
// random tab stops), latex or latex-tables (EXT: extensions, as
// `+raw_tex-latex_macros`).

import { args } from '../lib/run.mjs';
import { random, recordOf } from './cases.mjs';
import { checkOf } from './checks/index.mjs';
import * as documents from './generators/documents.mjs';

const { kind, n, seed, show, ext } = args({
  kind: 'markdown',
  n: '1500',
  seed: '1',
  show: '4',
  ext: '',
});

const GENERATORS = {
  markdown: documents.markdown,
  containers: documents.containers,
  'raw-tex': documents.rawTex,
  yaml: documents.yaml,
  'yaml-keys': documents.yamlKeys,
  'yaml-chars': documents.yamlChars,
  latex: documents.latex,
  'latex-tables': documents.latexTables,
};
const generate = GENERATORS[kind];
if (generate === undefined) {
  console.error(`KIND is one of ${Object.keys(GENERATORS).join(', ')}`);
  process.exit(2);
}
const isLaTeX = kind.startsWith('latex');

const r = random(Number(seed));
const cases = Array.from({ length: Number(n) }, () => ({
  doc: generate(r),
  format: isLaTeX ? `latex${ext}` : 'markdown',
  tabStop: isLaTeX ? 4 : r.pick([2, 4, 8]),
}));

const check = await checkOf('parser');
const record = recordOf(`parser-${kind}`, 'parser', { seed, show });
for (const [k, verdict] of (await check(cases)).entries()) {
  record.add(cases[k], verdict);
}
process.exitCode = record.summary().size > 0 ? 1 : 0;
