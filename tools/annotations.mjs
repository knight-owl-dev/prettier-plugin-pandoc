// pandoc-annotations' own annotations, `annotations.md`, as the module it loads: a
// standalone binary carries modules alone.
//
//   node tools/annotations.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib/run.mjs';

const SRC = join(ROOT, 'packages/pandoc-annotations/src/pandoc');

const text = readFileSync(join(SRC, 'annotations.md'), 'utf8');
const escaped = text.replace(/[`\\]|\$(?=\{)/g, '\\$&');
writeFileSync(
  join(SRC, 'source.js'),
  `// annotations.md, written here by \`make annotations\`.

// cspell:disable

export const SOURCE = \`${escaped}\`;
`,
);
